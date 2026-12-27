import type { AuditEntry, NoticeRecord, Repository, RequirementRow, ShiftTime } from '../app/ports';
import { DEFAULT_OVERTIME_QUOTA } from '../app/overtime';
import { AUTO_ANNUAL_SOURCE } from '../domain/types';
import { decodeSnapshot, encodeSnapshot } from '../app/rosterSnapshot';
import type {
  AttendanceForm,
  Coordination,
  CoordinationAsk,
  IsoDate,
  LeaveForm,
  LeaveFormDay,
  LeavePayrollRow,
  OwnerAway,
  AnnualQuota,
  RosterWeekNote,
  PersonalNotice,
  RosterSnapshot,
  BindingRequest,
  BindingDecision,
  BoundDevice,
  DeviceRevocation,
  IssueReport,
  LeaveRequest,
  OvertimeSignup,
  Period,
  ProofPhoto,
  Punch,
  RosterEntry,
  ShiftUnavailability,
  PaidHoliday,
  SpecialDay,
  Staff,
  TimeBankAdjustment,
} from '../domain/types';
import {
  COORDINATION_REASON,
  COORDINATION_STATUS,
  DAY_TYPE,
  FORM_STATUS,
  ISSUE_CATEGORY,
  ISSUE_STATUS,
  LEAVE_KIND,
  LEAVE_PAY,
  LEAVE_STATUS,
  LEAVE_TYPE,
  OVERTIME_STATUS,
  PERIOD_STATUS,
  PERSONAL_NOTICE_KIND,
  PROOF_DELETED,
  PROOF_FORM,
  REASON,
  REVIEWER,
  ROSTER_SOURCE,
  ROLE,
  SHEETS,
  SHIFT,
  PAID_HOLIDAY_LABEL,
  SPECIAL_KIND,
  parseAllowedShifts,
} from './schema';
import type { TabCache } from './tabCache';

type Row = Record<string, unknown>;

/** 日期明細 cell: "2027-01-12 早→s03, 2027-01-13 早晚" (→ the 職務代理人). */
export function formatLeaveDays(days: LeaveFormDay[]): string {
  return days.map((d) => `${d.date} ${d.shifts.map((s) => SHIFT.label(s)).join('')}${d.substitute ? `→${d.substitute}` : ''}`).join(', ');
}

export function parseLeaveDays(cell: string): LeaveFormDay[] {
  return [...cell.matchAll(/(\d{4}-\d{2}-\d{2})\s*([早晚]*)(?:\s*→\s*([^,\s]+))?/g)].map((m) => ({
    date: m[1],
    shifts: (['early', 'late'] as const).filter((s) => m[2].includes(SHIFT.label(s))),
    substitute: m[3] ?? null,
  }));
}

const ANSWERS: readonly string[] = ['waiting', 'agreed', 'refused', 'gone', 'expired', 'closed'];

/** 詢問對象 cell; null when it cannot be read (the row is then skipped, never guessed). */
function parseAsks(cell: string): CoordinationAsk[] | null {
  try {
    const value: unknown = JSON.parse(cell || '[]');
    const ok = (a: Partial<CoordinationAsk> | null) => !!a && typeof a.staffId === 'string' && typeof a.leaveId === 'string' && ANSWERS.includes(a.answer ?? '');
    return Array.isArray(value) && value.every(ok) ? (value as CoordinationAsk[]).map((a) => ({ ...a, at: a.at ?? null })) : null;
  } catch {
    return null;
  }
}

type SheetDef = { name: string; headers: readonly string[] };

function toRows(values: unknown[][]): Row[] {
  if (values.length < 2) return [];
  const [header, ...body] = values;
  const keys = header.map((h) => String(h).trim());
  return body.map((cells) => Object.fromEntries(keys.map((k, i) => [k, cells[i]])));
}

/**
 * Free text typed by staff, safe to write: setValues turns a leading = into a formula whatever the cell's format,
 * and + - @ are formulas for whoever opens an export in Excel. The apostrophe is the Sheet's own "this is text"
 * mark; it is taken off again when reading, whether or not the Sheet kept it.
 */
export const plainText = (s: string): string => (/^'*\s*[=+\-@＝＋－＠]/.test(s) ? `'${s}` : s);
export const readPlainText = (s: string): string => (/^'+\s*[=+\-@＝＋－＠]/.test(s) ? s.slice(1) : s);

/**
 * Per-tab read counters for the request log: reads that went to the Sheet and
 * their ms, reads served by the shared cache (other requests) and their ms,
 * and repeats served within this execution.
 */
export type ReadStats = Record<string, { reads: number; ms: number; shared: number; sharedMs: number; hits: number }>;

/** Repository over the private Spreadsheet. Only this file reads or writes the Sheet. */
export class SheetRepository implements Repository {
  /**
   * Tabs already read in this execution (one execution = one request or one
   * trigger run). A write to a tab drops its entry; taking the script lock
   * drops all, so reads under the lock always see other requests' writes.
   */
  private readonly cache = new Map<string, Row[]>();
  private readonly stats: ReadStats = {};
  /** Inside runExclusive: reads go to the Sheet, never to the shared cache. */
  private locked = false;

  constructor(
    private readonly ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
    private readonly timeZone: string,
    /** Tab values shared between requests (see tabCache.ts); none = always read the Sheet. */
    private readonly shared?: TabCache,
  ) {}

  readStats(): ReadStats {
    return this.stats;
  }

  listStaff(): Staff[] {
    return this.rows(SHEETS.staff.name)
      .filter((r) => this.text(r['id']))
      .map((r) => ({
        id: this.text(r['id']),
        name: this.text(r['姓名']),
        shortName: this.text(r['單字代稱']),
        role: ROLE.parse(this.text(r['職務'])) ?? 'assistant',
        allowedShifts: parseAllowedShifts(this.text(r['可上班別'])),
        email: this.text(r['Google email']).toLowerCase(),
        startDate: this.date(r['到職日']),
        endDate: this.date(r['離職日']),
        timeGroup: this.text(r['時段組']),
        timeBank: this.text(r['預存時數']) === '是',
        rostered: this.text(r['參與排班']) !== '否',
      }));
  }

  listPeriods(): Period[] {
    return this.rows(SHEETS.periods.name).flatMap((r) => {
      const id = this.text(r['id']);
      const startDate = this.date(r['開始日']);
      const endDate = this.date(r['結束日']);
      const status = PERIOD_STATUS.parse(this.text(r['狀態']));
      const publishedAt = this.text(r['發佈時間']) || null;
      return id && startDate && endDate && status ? [{ id, startDate, endDate, status, publishedAt }] : [];
    });
  }

  listRoster(from: IsoDate, to: IsoDate): RosterEntry[] {
    return this.rows(SHEETS.roster.name).flatMap((r) => {
      const date = this.date(r['日期']);
      const shift = SHIFT.parse(this.text(r['班別']));
      const staffId = this.text(r['人員']);
      if (!date || date < from || date > to || !shift || !staffId) return [];
      return [
        {
          periodId: this.text(r['期別']),
          date,
          shift,
          staffId,
          source: ROSTER_SOURCE.parse(this.text(r['來源'])) ?? 'manual',
          modifiedAt: this.text(r['修改時間']) || null,
          originalStaffId: this.text(r['原人員']) || null,
        },
      ];
    });
  }

  listLeaves(from: IsoDate, to: IsoDate): LeaveRequest[] {
    return this.rows(SHEETS.leaves.name).flatMap((r) => {
      const date = this.date(r['日期']);
      const type = LEAVE_TYPE.parse(this.text(r['假別']));
      const status = LEAVE_STATUS.parse(this.text(r['狀態']));
      const staffId = this.text(r['人員']);
      if (!date || date < from || date > to || !type || !status || !staffId) return [];
      return [
        {
          id: this.text(r['id']),
          periodId: this.text(r['期別']),
          staffId,
          date,
          type,
          status,
          submittedAt: this.text(r['送出時間']),
          cancelledAt: this.text(r['取消時間']) || null,
          ...(this.text(r['來源']) === AUTO_ANNUAL_SOURCE ? { auto: true } : {}),
        },
      ];
    });
  }

  listCoordinations(): Coordination[] {
    return this.rows(SHEETS.coordinations.name).flatMap((r) => {
      const id = this.text(r['id']);
      const staffId = this.text(r['人員']);
      const date = this.date(r['日期']);
      const type = LEAVE_TYPE.parse(this.text(r['假別']));
      const status = COORDINATION_STATUS.parse(this.text(r['狀態']));
      const asks = parseAsks(this.text(r['詢問對象']));
      const expiresAt = this.isoStamp(r['回覆期限']);
      if (!id || !staffId || !date || !type || !status || !asks || !Number.isFinite(Date.parse(expiresAt))) return [];
      return [
        {
          id,
          periodId: this.text(r['期別']),
          staffId,
          date,
          type,
          message: this.text(r['留言']),
          status,
          reason: COORDINATION_REASON.parse(this.text(r['原因'])) ?? null,
          submittedAt: this.isoStamp(r['送出時間']),
          expiresAt,
          asks,
          decidedBy: this.text(r['處理人']) || null,
          decidedAt: this.isoStamp(r['處理時間']) || null,
        },
      ];
    });
  }

  addCoordination(item: Coordination): void {
    this.appendRows(SHEETS.coordinations, [this.coordinationRow(item)]);
  }

  updateCoordinations(items: Coordination[]): void {
    this.updateById(SHEETS.coordinations, items.map((c) => ({ id: c.id, row: this.coordinationRow(c) })));
  }

  private coordinationRow(c: Coordination): Row {
    return {
      id: c.id,
      期別: c.periodId,
      人員: c.staffId,
      日期: c.date,
      假別: LEAVE_TYPE.label(c.type),
      留言: c.message,
      狀態: COORDINATION_STATUS.label(c.status),
      原因: c.reason ? COORDINATION_REASON.label(c.reason) : '',
      送出時間: c.submittedAt,
      回覆期限: c.expiresAt,
      詢問對象: JSON.stringify(c.asks),
      處理人: c.decidedBy ?? '',
      處理時間: c.decidedAt ?? '',
    };
  }

  listRosterNotes(periodId: string): RosterWeekNote[] {
    return this.rows(SHEETS.rosterNotes.name).flatMap((r) => {
      const staffId = this.text(r['人員']);
      const weekStart = this.date(r['週']);
      const days = Number(this.text(r['天數']));
      const target = Number(this.text(r['目標']));
      if (this.text(r['期別']) !== periodId || !staffId || !weekStart || !Number.isInteger(days) || !Number.isInteger(target)) return [];
      return [{ periodId, staffId, weekStart, days, target, reason: this.text(r['原因']) }];
    });
  }

  replaceRosterNotes(periodId: string, notes: RosterWeekNote[]): void {
    this.replaceWhere(
      SHEETS.rosterNotes,
      (r) => this.text(r['期別']) === periodId,
      notes.map((n) => ({ 期別: n.periodId, 人員: n.staffId, 週: n.weekStart, 天數: n.days, 目標: n.target, 原因: n.reason })),
    );
  }

  listPersonalNotices(staffId: string): PersonalNotice[] {
    return this.rows(SHEETS.personalNotices.name).flatMap((r) => {
      if (this.text(r['人員']) !== staffId) return [];
      const at = this.isoStamp(r['時間']);
      const kind = PERSONAL_NOTICE_KIND.parse(this.text(r['種類']));
      const date = this.date(r['日期']);
      if (!at || !kind || !date) return [];
      return [{ at, staffId, kind, date, from: this.text(r['原本']), to: this.text(r['改成']), by: this.text(r['操作者']) === '主管' ? 'owner' as const : 'manager' as const, formId: this.text(r['單號']) }];
    });
  }

  addPersonalNotices(items: PersonalNotice[]): void {
    this.appendRows(
      SHEETS.personalNotices,
      items.map((n) => ({ 時間: n.at, 人員: n.staffId, 種類: PERSONAL_NOTICE_KIND.label(n.kind), 日期: n.date, 原本: n.from, 改成: n.to, 操作者: n.by === 'owner' ? '主管' : '店長', 單號: n.formId })),
    );
  }

  listRosterSnapshots(periodId: string): RosterSnapshot[] {
    return this.rows(SHEETS.rosterSnapshots.name).flatMap((r) => {
      if (this.text(r['期別']) !== periodId) return [];
      const at = this.isoStamp(r['快照時間']);
      const body = decodeSnapshot(periodId, this.text(r['內容']));
      if (!at || !body) return [];
      return [{ periodId, at, action: this.text(r['動作']), actor: this.text(r['操作人']), ...body }];
    });
  }

  addRosterSnapshot(snapshot: RosterSnapshot, keep: number): void {
    this.appendRows(SHEETS.rosterSnapshots, [
      { 期別: snapshot.periodId, 快照時間: snapshot.at, 動作: snapshot.action, 操作人: snapshot.actor, 內容: encodeSnapshot(snapshot.roster, snapshot.notes, snapshot.fill) },
    ]);
    // Rows are appended in time order: the period's first rows are its oldest.
    const mine = this.rows(SHEETS.rosterSnapshots.name)
      .map((r, i) => ({ period: this.text(r['期別']), row: i + 2 }))
      .filter((x) => x.period === snapshot.periodId);
    this.deleteSheetRows(SHEETS.rosterSnapshots, mine.slice(0, Math.max(0, mine.length - keep)).map((x) => x.row));
  }

  removeRosterSnapshots(periodId: string, at?: string): void {
    const rows = this.rows(SHEETS.rosterSnapshots.name)
      .map((r, i) => ({ r, row: i + 2 }))
      .filter((x) => this.text(x.r['期別']) === periodId && (at === undefined || this.isoStamp(x.r['快照時間']) === at))
      .map((x) => x.row);
    this.deleteSheetRows(SHEETS.rosterSnapshots, rows);
  }

  /** Deletes whole sheet rows (1-based numbers), bottom first so the others keep their numbers. */
  private deleteSheetRows(def: SheetDef, rows: number[]): void {
    if (!rows.length) return;
    const sheet = this.ensureSheet(def);
    for (const row of [...rows].sort((a, b) => b - a)) {
      // A sheet must keep one row below the frozen header: the last one is emptied instead.
      if (sheet.getMaxRows() > sheet.getFrozenRows() + 1) sheet.deleteRow(row);
      else sheet.getRange(row, 1, 1, sheet.getLastColumn()).clearContent();
    }
    this.wrote(def.name);
  }

  listAnnualQuota(season: string): AnnualQuota[] {
    return this.rows(SHEETS.annualQuota.name).flatMap((r) => {
      const staffId = this.text(r['人員']);
      const raw = this.text(r['天數']);
      const days = raw === '' ? 0 : Number(raw);
      if (this.text(r['期別']) !== season || !staffId || !Number.isInteger(days)) return [];
      return [{ season, staffId, days, reserve: this.text(r['本季保留']) === '是' }];
    });
  }

  listAnnualQuotaKeys(): string[] {
    return this.rows(SHEETS.annualQuota.name)
      .filter((r) => this.text(r['人員']) || this.text(r['期別']))
      .map((r) => this.text(r['期別']));
  }

  replaceSeasonAnnualQuota(season: string, items: AnnualQuota[]): void {
    this.replaceWhere(
      SHEETS.annualQuota,
      (r) => this.text(r['期別']) === season,
      items.map((q) => ({ 期別: q.season, 人員: q.staffId, 天數: q.days, 本季保留: q.reserve ? '是' : '' })),
    );
  }

  listUnavailability(from: IsoDate, to: IsoDate): ShiftUnavailability[] {
    return this.rows(SHEETS.unavailability.name).flatMap((r) => {
      const date = this.date(r['日期']);
      const shift = SHIFT.parse(this.text(r['班別']));
      const staffId = this.text(r['人員']);
      if (!date || date < from || date > to || !shift || !staffId) return [];
      return [{ periodId: this.text(r['期別']), staffId, date, shift }];
    });
  }

  listPaidHolidays(from: IsoDate, to: IsoDate): PaidHoliday[] {
    return this.rows(SHEETS.specialDays.name).flatMap((r) => {
      const date = this.date(r['日期']);
      if (!date || date < from || date > to || this.text(r['類型']) !== PAID_HOLIDAY_LABEL) return [];
      return [{ date, note: this.text(r['說明']) }];
    });
  }

  listSpecialDays(from: IsoDate, to: IsoDate): SpecialDay[] {
    const quota = (raw: unknown) => {
      const t = this.text(raw);
      const n = Number(t);
      return t !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n) : DEFAULT_OVERTIME_QUOTA;
    };
    return this.rows(SHEETS.specialDays.name).flatMap((r) => {
      const date = this.date(r['日期']);
      const kind = SPECIAL_KIND.parse(this.text(r['類型']));
      if (!date || date < from || date > to || !kind) return [];
      return [
        {
          date,
          kind,
          note: this.text(r['說明']),
          overtimeQuota: quota(r['加班每班名額']),
        },
      ];
    });
  }

  listOvertime(from: IsoDate, to: IsoDate): OvertimeSignup[] {
    return this.rows(SHEETS.overtime.name).flatMap((r) => {
      const date = this.date(r['日期']);
      const shift = SHIFT.parse(this.text(r['班別']));
      const status = OVERTIME_STATUS.parse(this.text(r['狀態']));
      const staffId = this.text(r['人員']);
      if (!date || date < from || date > to || !shift || !status || !staffId) return [];
      return [
        {
          id: this.text(r['id']),
          periodId: this.text(r['期別']),
          staffId,
          date,
          shift,
          status,
          submittedAt: this.text(r['送出時間']),
          cancelledAt: this.text(r['取消時間']) || null,
        },
      ];
    });
  }

  listShiftTimes(): ShiftTime[] {
    return this.rows(SHEETS.shifts.name).flatMap((r) => {
      const shift = SHIFT.parse(this.text(r['代碼']));
      const start = this.time(r['開始']);
      const end = this.time(r['結束']);
      return shift && start && end ? [{ group: this.text(r['時段組']), shift, start, end }] : [];
    });
  }

  listAttendance(from: IsoDate, to: IsoDate): AttendanceForm[] {
    const num = (v: unknown) => Math.max(0, Math.round(Number(this.text(v)) || 0));
    const yes = (v: unknown) => this.text(v) === '是' || this.text(v) === '有';
    return this.rows(SHEETS.attendance.name).flatMap((r) => {
      const id = this.text(r['id']);
      const date = this.date(r['日期']);
      const staffId = this.text(r['人員']);
      const status = FORM_STATUS.parse(this.text(r['狀態']));
      if (!id || !date || date < from || date > to || !staffId || !status) return [];
      const shiftCell = this.text(r['班別']);
      return [
        {
          id,
          staffId,
          date,
          shifts: (['early', 'late'] as const).filter((s) => shiftCell.includes(SHIFT.label(s))),
          shiftStart: this.time(r['表定上班']),
          shiftEnd: this.time(r['表定下班']),
          lateArrival: this.time(r['遲到到達']),
          lateMinutes: num(r['遲到分鐘']),
          earlyLeave: this.time(r['早退離開']),
          earlyMinutes: num(r['早退分鐘']),
          makeupDate: this.date(r['補時數日期']),
          makeupFrom: this.time(r['補時數開始']),
          makeupTo: this.time(r['補時數結束']),
          makeupMinutes: num(r['補時數分鐘']),
          reasonKind: REASON.parse(this.text(r['事由類別'])) ?? 'other',
          reason: this.text(r['事由']),
          hasProof: yes(r['證明文件']),
          proofSeen: yes(r['已看過證明']),
          status,
          returnedBy: REVIEWER.parse(this.text(r['退回者'])) ?? null,
          overdue: yes(r['逾期申請']),
          proxy: yes(r['由店長代填']),
          submittedAt: this.text(r['送出時間']),
          updatedAt: this.text(r['更新時間']),
          decidedBy: this.text(r['處理人']) || null,
          decidedAt: this.text(r['處理時間']) || null,
          note: this.text(r['原因']),
        },
      ];
    });
  }

  listLeaveForms(from: IsoDate, to: IsoDate): LeaveForm[] {
    const yes = (v: unknown) => this.text(v) === '是' || this.text(v) === '有';
    return this.rows(SHEETS.leaveForms.name).flatMap((r) => {
      const id = this.text(r['id']);
      const staffId = this.text(r['人員']);
      const kind = LEAVE_KIND.parse(this.text(r['假別']));
      const status = FORM_STATUS.parse(this.text(r['狀態']));
      const days = parseLeaveDays(this.text(r['日期明細']));
      if (!id || !staffId || !kind || !status || !days.length) return [];
      if (!days.some((d) => d.date >= from && d.date <= to)) return [];
      let rosterChanges: LeaveForm['rosterChanges'] = [];
      try {
        const raw = this.text(r['班表變更']);
        if (raw) rosterChanges = JSON.parse(raw);
      } catch {
        rosterChanges = [];
      }
      return [
        {
          id,
          staffId,
          kind,
          date: days[0].date,
          days,
          from: this.time(r['請假開始']),
          to: this.time(r['請假結束']),
          hours: Number(this.text(r['時數'])) || 0,
          dayCount: Number(this.text(r['天數'])) || 0,
          reason: this.text(r['事由']),
          hasProof: yes(r['證明文件']),
          proofSeen: yes(r['已看過證明']),
          status,
          returnedBy: REVIEWER.parse(this.text(r['退回者'])) ?? null,
          overdue: yes(r['逾期申請']),
          proxy: yes(r['由店長代填']),
          submittedAt: this.text(r['送出時間']),
          updatedAt: this.text(r['更新時間']),
          decidedBy: this.text(r['處理人']) || null,
          decidedAt: this.text(r['處理時間']) || null,
          note: this.text(r['原因']),
          managerApprovedBy: this.text(r['店長核准人']) || null,
          managerApprovedAt: this.text(r['店長核准時間']) || null,
          rosterChanges,
          splitFrom: this.text(r['拆自']) || null,
          pay: LEAVE_PAY.parse(this.text(r['工資給付'])) ?? null,
          deductAttendance: this.text(r['全勤']) === '扣' ? true : this.text(r['全勤']) === '不扣' ? false : null,
          ownerApprovedBy: this.text(r['主管核准人']) || null,
          ownerApprovedAt: this.text(r['主管最後核准時間']) || null,
        },
      ];
    });
  }

  addLeaveForms(forms: LeaveForm[]): void {
    this.appendRows(SHEETS.leaveForms, forms.map((f) => this.leaveFormRow(f)));
  }

  updateLeaveForms(forms: LeaveForm[]): void {
    this.updateById(SHEETS.leaveForms, forms.map((f) => ({ id: f.id, row: this.leaveFormRow(f) })));
  }

  private leaveFormRow(f: LeaveForm): Row {
    return {
      id: f.id,
      人員: f.staffId,
      假別: LEAVE_KIND.label(f.kind),
      開始日: f.date,
      日期明細: formatLeaveDays(f.days),
      請假開始: f.from ?? '',
      請假結束: f.to ?? '',
      時數: f.hours ? String(f.hours) : '',
      天數: String(f.dayCount),
      事由: f.reason,
      證明文件: f.hasProof ? '有' : '無',
      狀態: FORM_STATUS.label(f.status),
      退回者: f.returnedBy ? REVIEWER.label(f.returnedBy) : '',
      逾期申請: f.overdue ? '是' : '',
      由店長代填: f.proxy ? '是' : '',
      送出時間: f.submittedAt,
      更新時間: f.updatedAt,
      處理人: f.decidedBy ?? '',
      處理時間: f.decidedAt ?? '',
      原因: f.note,
      已看過證明: f.proofSeen ? '是' : '',
      店長核准人: f.managerApprovedBy ?? '',
      店長核准時間: f.managerApprovedAt ?? '',
      班表變更: f.rosterChanges.length ? JSON.stringify(f.rosterChanges) : '',
      拆自: f.splitFrom ?? '',
      工資給付: f.pay ? LEAVE_PAY.label(f.pay) : '',
      全勤: f.deductAttendance == null ? '' : f.deductAttendance ? '扣' : '不扣',
      主管核准人: f.ownerApprovedBy ?? '',
      主管最後核准時間: f.ownerApprovedAt ?? '',
    };
  }

  replaceLeavePayroll(rows: LeavePayrollRow[]): void {
    this.replaceWhere(
      SHEETS.leavePayroll,
      () => true,
      rows.map((r) => ({
        請假單id: r.formId,
        排班人員ID: r.staffId,
        月份: r.month,
        假別: LEAVE_KIND.label(r.kind),
        開始日: r.firstDate,
        結束日: r.lastDate,
        請假開始: r.from ?? '',
        請假結束: r.to ?? '',
        整班天數: String(r.wholeDays),
        時數: String(r.hours),
        天數: String(r.days),
        工資給付: LEAVE_PAY.label(r.pay),
        全勤: r.deductAttendance ? '扣' : '不扣',
        主管最後核准時間: r.ownerApprovedAt,
      })),
    );
  }

  listPunches(from: IsoDate, to: IsoDate): Punch[] {
    return this.rows(SHEETS.punches.name).flatMap((r) => {
      const date = this.date(r['日期']);
      const staffId = this.text(r['人員']);
      if (!date || date < from || date > to || !staffId) return [];
      return [{ staffId, date, clockIn: this.clock(r['上班打卡']), clockOut: this.clock(r['下班打卡']) }];
    });
  }

  listOwnerAway(): OwnerAway[] {
    return this.rows(SHEETS.ownerAway.name).flatMap((r) => {
      const id = this.text(r['id']);
      const date = this.date(r['日期']);
      if (!id || !date) return [];
      const from = this.time(r['開始']);
      const to = this.time(r['結束']);
      const whole = !from || !to;
      return [{ id, date, from: whole ? null : from, to: whole ? null : to, note: this.text(r['備註']), updatedAt: this.text(r['更新時間']) }];
    });
  }

  replaceOwnerAway(items: OwnerAway[]): void {
    this.replaceWhere(
      SHEETS.ownerAway,
      () => true,
      items.map((a) => ({ id: a.id, 日期: a.date, 開始: a.from ?? '', 結束: a.to ?? '', 備註: a.note, 更新時間: a.updatedAt })),
    );
  }

  listBindingRequests(): BindingRequest[] {
    const kinds = ['first', 'change'] as const;
    const statuses = ['pending', 'approved', 'rejected', 'replaced'] as const;
    return this.rows(SHEETS.bindingRequests.name).flatMap((r) => {
      const id = this.text(r['id']);
      const staffId = this.text(r['staffId']);
      const kind = this.text(r['kind']).toLowerCase();
      const status = this.text(r['status']).toLowerCase();
      if (!id || !staffId) return [];
      if (!(kinds as readonly string[]).includes(kind) || !(statuses as readonly string[]).includes(status)) return [];
      return [
        {
          id,
          staffId,
          staffName: this.text(r['staffName']),
          requestedAt: this.isoStamp(r['requestedAt']),
          kind: kind as BindingRequest['kind'],
          device: this.text(r['device']),
          checkCode: this.text(r['checkCode']),
          status: status as BindingRequest['status'],
          decidedBy: this.text(r['decidedBy']) || null,
          decidedAt: this.text(r['decidedAt']) || null,
        },
      ];
    });
  }

  listBindingDecisions(): BindingDecision[] {
    return this.rows(SHEETS.bindingDecisions.name).flatMap((r) => {
      const id = this.text(r['id']);
      const decision = this.text(r['decision']).toLowerCase();
      if (!id || (decision !== 'approved' && decision !== 'rejected')) return [];
      return [{ id, requestedAt: this.isoStamp(r['requestedAt']), decision, decidedBy: this.text(r['decidedBy']), decidedAt: this.text(r['decidedAt']) }];
    });
  }

  /** Append only: a decision row is never changed or removed by this app. */
  appendBindingDecisions(items: BindingDecision[]): void {
    this.appendRows(
      SHEETS.bindingDecisions,
      items.map((d) => ({ id: d.id, requestedAt: d.requestedAt, decision: d.decision, decidedBy: d.decidedBy, decidedAt: d.decidedAt })),
    );
  }

  listBoundDevices(): BoundDevice[] {
    return this.rows(SHEETS.boundDevices.name).flatMap((r) => {
      const deviceId = this.text(r['deviceId']);
      const staffId = this.text(r['staffId']);
      if (!deviceId || !staffId) return [];
      const unlimited = this.text(r['unlimited']).toLowerCase();
      return [
        {
          deviceId,
          staffId,
          staffName: this.text(r['staffName']),
          boundAt: this.isoStamp(r['boundAt']),
          approvedBy: this.text(r['approvedBy']),
          deviceSummary: this.text(r['deviceSummary']),
          unlimited: unlimited === '1' || unlimited === 'true',
          checkCode: this.text(r['checkCode']),
        },
      ];
    });
  }

  listDeviceRevocations(): DeviceRevocation[] {
    return this.rows(SHEETS.deviceRevocations.name).flatMap((r) => {
      const id = this.text(r['id']);
      const deviceId = this.text(r['deviceId']);
      if (!id || !deviceId) return [];
      return [
        {
          id,
          deviceId,
          staffId: this.text(r['staffId']),
          requestedBy: this.text(r['requestedBy']),
          requestedAt: this.isoStamp(r['requestedAt']),
          reason: this.text(r['reason']),
          status: this.text(r['status']),
        },
      ];
    });
  }

  /** Append only: a revocation row is never changed or removed by this app. */
  appendDeviceRevocations(items: DeviceRevocation[]): void {
    this.appendRows(
      SHEETS.deviceRevocations,
      items.map((d) => ({ id: d.id, deviceId: d.deviceId, staffId: d.staffId, requestedBy: d.requestedBy, requestedAt: d.requestedAt, reason: d.reason, status: d.status })),
    );
  }

  listTimeBankAdjustments(): TimeBankAdjustment[] {
    return this.rows(SHEETS.timeBank.name).flatMap((r) => {
      const id = this.text(r['id']);
      const staffId = this.text(r['人員']);
      const date = this.date(r['日期']);
      const minutes = Math.round(Number(this.text(r['分鐘'])));
      if (!id || !staffId || !date || !Number.isFinite(minutes)) return [];
      return [{ id, staffId, date, minutes, reason: this.text(r['原因']), actor: this.text(r['操作者']), at: this.text(r['時間']) }];
    });
  }

  addTimeBankAdjustments(items: TimeBankAdjustment[]): void {
    this.appendRows(
      SHEETS.timeBank,
      items.map((a) => ({ id: a.id, 人員: a.staffId, 日期: a.date, 分鐘: String(a.minutes), 原因: a.reason, 操作者: a.actor, 時間: a.at })),
    );
  }

  addAttendance(forms: AttendanceForm[]): void {
    this.appendRows(SHEETS.attendance, forms.map((f) => this.attendanceRow(f)));
  }

  updateAttendance(forms: AttendanceForm[]): void {
    this.updateById(SHEETS.attendance, forms.map((f) => ({ id: f.id, row: this.attendanceRow(f) })));
  }

  private attendanceRow(f: AttendanceForm): Row {
    const mins = (n: number) => (n ? String(n) : '');
    return {
      id: f.id,
      人員: f.staffId,
      日期: f.date,
      班別: f.shifts.map((s) => SHIFT.label(s)).join(''),
      表定上班: f.shiftStart ?? '',
      表定下班: f.shiftEnd ?? '',
      遲到到達: f.lateArrival ?? '',
      遲到分鐘: mins(f.lateMinutes),
      早退離開: f.earlyLeave ?? '',
      早退分鐘: mins(f.earlyMinutes),
      補時數日期: f.makeupDate ?? '',
      補時數開始: f.makeupFrom ?? '',
      補時數結束: f.makeupTo ?? '',
      補時數分鐘: mins(f.makeupMinutes),
      事由類別: REASON.label(f.reasonKind),
      事由: f.reason,
      證明文件: f.hasProof ? '有' : '無',
      狀態: FORM_STATUS.label(f.status),
      退回者: f.returnedBy ? REVIEWER.label(f.returnedBy) : '',
      逾期申請: f.overdue ? '是' : '',
      由店長代填: f.proxy ? '是' : '',
      送出時間: f.submittedAt,
      更新時間: f.updatedAt,
      處理人: f.decidedBy ?? '',
      處理時間: f.decidedAt ?? '',
      原因: f.note,
      已看過證明: f.proofSeen ? '是' : '',
    };
  }

  listProofs(): ProofPhoto[] {
    return this.rows(SHEETS.proofs.name).flatMap((r) => {
      const id = this.text(r['id']);
      const formType = PROOF_FORM.parse(this.text(r['表單類型']));
      const formId = this.text(r['表單id']);
      const fileId = this.text(r['雲端檔案id']);
      if (!id || !formType || !formId || !fileId) return [];
      return [
        {
          id,
          formType,
          formId,
          staffId: this.text(r['人員']),
          fileId,
          uploadedAt: this.text(r['上傳時間']),
          uploadedBy: this.text(r['上傳者']),
          deletedAt: this.text(r['刪除時間']) || null,
          deletedReason: PROOF_DELETED.parse(this.text(r['刪除原因'])) ?? null,
        },
      ];
    });
  }

  addProofs(items: ProofPhoto[]): void {
    this.appendRows(SHEETS.proofs, items.map((p) => this.proofRow(p)));
  }

  updateProofs(items: ProofPhoto[]): void {
    this.updateById(SHEETS.proofs, items.map((p) => ({ id: p.id, row: this.proofRow(p) })));
  }

  private proofRow(p: ProofPhoto): Row {
    return {
      id: p.id,
      表單類型: PROOF_FORM.label(p.formType),
      表單id: p.formId,
      人員: p.staffId,
      雲端檔案id: p.fileId,
      上傳時間: p.uploadedAt,
      上傳者: p.uploadedBy,
      刪除時間: p.deletedAt ?? '',
      刪除原因: p.deletedReason ? PROOF_DELETED.label(p.deletedReason) : '',
    };
  }

  listIssues(): IssueReport[] {
    const free = (v: unknown) => readPlainText(this.text(v));
    return this.rows(SHEETS.issues.name).flatMap((r) => {
      const id = this.text(r['id']);
      const reporter = this.text(r['人員']);
      if (!id || !reporter) return [];
      return [
        {
          id,
          reporter,
          name: free(r['姓名']),
          // A label changed by hand must not hide the report: it counts as 其他 / 未處理.
          category: ISSUE_CATEGORY.parse(this.text(r['類別'])) ?? 'other',
          text: free(r['內容']),
          page: free(r['當時頁面']),
          device: free(r['裝置']),
          status: ISSUE_STATUS.parse(this.text(r['狀態'])) ?? 'open',
          reply: free(r['回覆']),
          handledBy: this.text(r['處理人']) || null,
          submittedAt: this.isoStamp(r['送出時間']),
          updatedAt: this.isoStamp(r['更新時間']) || null,
          seenAt: this.isoStamp(r['已讀時間']) || null,
          requestId: this.text(r['送出識別']),
        },
      ];
    });
  }

  addIssue(item: IssueReport): void {
    this.appendRows(SHEETS.issues, [this.issueRow(item)]);
  }

  updateIssues(items: IssueReport[]): void {
    this.updateById(SHEETS.issues, items.map((r) => ({ id: r.id, row: this.issueRow(r) })));
  }

  private issueRow(r: IssueReport): Row {
    return {
      id: r.id,
      人員: r.reporter,
      姓名: plainText(r.name),
      類別: ISSUE_CATEGORY.label(r.category),
      內容: plainText(r.text),
      當時頁面: plainText(r.page),
      裝置: plainText(r.device),
      狀態: ISSUE_STATUS.label(r.status),
      回覆: plainText(r.reply),
      處理人: r.handledBy ?? '',
      送出時間: r.submittedAt,
      更新時間: r.updatedAt ?? '',
      已讀時間: r.seenAt ?? '',
      送出識別: r.requestId,
    };
  }

  addOvertime(signups: OvertimeSignup[]): void {
    this.appendRows(SHEETS.overtime, signups.map((o) => this.overtimeRow(o)));
  }

  updateOvertime(signups: OvertimeSignup[]): void {
    this.updateById(SHEETS.overtime, signups.map((o) => ({ id: o.id, row: this.overtimeRow(o) })));
  }

  private overtimeRow(o: OvertimeSignup): Row {
    return {
      id: o.id,
      期別: o.periodId,
      人員: o.staffId,
      日期: o.date,
      班別: SHIFT.label(o.shift),
      狀態: OVERTIME_STATUS.label(o.status),
      送出時間: o.submittedAt,
      取消時間: o.cancelledAt ?? '',
    };
  }

  replacePeriodUnavailability(periodId: string, items: ShiftUnavailability[]): void {
    this.replaceWhere(
      SHEETS.unavailability,
      (r) => this.text(r['期別']) === periodId,
      items.map((u) => ({ 期別: u.periodId, 人員: u.staffId, 日期: u.date, 班別: SHIFT.label(u.shift) })),
    );
  }

  addUnavailability(items: ShiftUnavailability[]): void {
    this.appendRows(
      SHEETS.unavailability,
      items.map((u) => ({ 期別: u.periodId, 人員: u.staffId, 日期: u.date, 班別: SHIFT.label(u.shift) })),
    );
  }

  removeUnavailability(items: ShiftUnavailability[]): void {
    const key = (periodId: string, staffId: string, date: string, shift: string) => [periodId, staffId, date, shift].join('|');
    const gone = new Set(items.map((u) => key(u.periodId, u.staffId, u.date, u.shift)));
    const rows = this.rows(SHEETS.unavailability.name)
      .map((r, i) => ({
        row: i + 2,
        key: key(this.text(r['期別']), this.text(r['人員']), this.date(r['日期']) ?? '', SHIFT.parse(this.text(r['班別'])) ?? ''),
      }))
      .filter((x) => gone.has(x.key))
      .map((x) => x.row);
    this.deleteSheetRows(SHEETS.unavailability, rows);
  }

  savePeriod(period: Period): void {
    const existing = this.rows(SHEETS.periods.name).find((r) => this.text(r['id']) === period.id) ?? {};
    const row: Row = {
      ...existing,
      id: period.id,
      開始日: period.startDate,
      結束日: period.endDate,
      狀態: PERIOD_STATUS.label(period.status),
      ...(period.publishedAt !== undefined ? { 發佈時間: period.publishedAt ?? '' } : {}),
    };
    this.replaceWhere(SHEETS.periods, (r) => this.text(r['id']) === period.id, [row]);
  }

  replacePeriodRoster(periodId: string, entries: RosterEntry[]): void {
    this.replaceWhere(
      SHEETS.roster,
      (r) => this.text(r['期別']) === periodId,
      entries.map((e) => ({
        期別: e.periodId,
        日期: e.date,
        班別: SHIFT.label(e.shift),
        人員: e.staffId,
        來源: ROSTER_SOURCE.label(e.source),
        修改時間: e.modifiedAt ?? '',
        原人員: e.originalStaffId ?? '',
      })),
    );
  }

  addLeaves(leaves: LeaveRequest[]): void {
    this.appendRows(SHEETS.leaves, leaves.map((l) => this.leaveRow(l)));
  }

  updateLeaves(leaves: LeaveRequest[]): void {
    this.updateById(SHEETS.leaves, leaves.map((l) => ({ id: l.id, row: this.leaveRow(l) })));
  }

  /** Overwrites the rows whose id column matches, in place. */
  private updateById(def: SheetDef, items: { id: string; row: Row }[]): void {
    if (!items.length) return;
    const sheet = this.ensureSheet(def);
    const header = this.header(sheet);
    const ids = sheet.getLastRow() > 1 ? sheet.getRange(2, header.indexOf('id') + 1, sheet.getLastRow() - 1, 1).getValues() : [];
    const rowOf = new Map(ids.map((r, i) => [String(r[0]).trim(), i + 2]));
    for (const { id, row } of items) {
      const rowNum = rowOf.get(id);
      if (!rowNum) throw new Error(`${def.name} ${id} not found`);
      const range = sheet.getRange(rowNum, 1, 1, header.length);
      range.setNumberFormat('@');
      range.setValues([header.map((h) => this.cell(row[h]))]);
    }
    this.wrote(def.name);
  }

  appendAudits(entries: AuditEntry[]): void {
    this.appendRows(
      SHEETS.audit,
      entries.map((e) => ({ 時間: e.at, 操作者: e.actor, 動作: e.action, 對象: e.target, 內容: e.detail })),
    );
  }

  listAuditsOf(targets: string[]): AuditEntry[] {
    const wanted = new Set(targets);
    return this.rows(SHEETS.audit.name).flatMap((r) => {
      const target = this.text(r['對象']);
      if (!wanted.has(target)) return [];
      return [{ at: this.text(r['時間']), actor: this.text(r['操作者']), action: this.text(r['動作']), target, detail: this.text(r['內容']) }];
    });
  }

  listNoticeKeys(): string[] {
    return this.rows(SHEETS.notices.name).map((r) => this.text(r['鍵'])).filter(Boolean);
  }

  appendNotices(entries: NoticeRecord[]): void {
    this.appendRows(SHEETS.notices, entries.map((n) => ({ 鍵: n.key, 寄出時間: n.at, 主旨: n.subject })));
  }

  private leaveRow(l: LeaveRequest): Row {
    return {
      id: l.id,
      期別: l.periodId,
      人員: l.staffId,
      日期: l.date,
      假別: LEAVE_TYPE.label(l.type),
      狀態: LEAVE_STATUS.label(l.status),
      送出時間: l.submittedAt,
      取消時間: l.cancelledAt ?? '',
      來源: l.auto ? AUTO_ANNUAL_SOURCE : '',
    };
  }

  private header(sheet: GoogleAppsScript.Spreadsheet.Sheet): string[] {
    return sheet
      .getRange(1, 1, 1, sheet.getLastColumn())
      .getValues()[0]
      .map((h) => String(h).trim());
  }

  private appendRows(def: SheetDef, rows: Row[]): void {
    if (!rows.length) return;
    const sheet = this.ensureSheet(def);
    const header = this.header(sheet);
    const range = sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, header.length);
    range.setNumberFormat('@');
    range.setValues(rows.map((row) => header.map((h) => this.cell(row[h]))));
    this.wrote(def.name);
  }

  replacePeriodLeaves(periodId: string, leaves: LeaveRequest[]): void {
    this.replaceWhere(
      SHEETS.leaves,
      (r) => this.text(r['期別']) === periodId,
      leaves.map((l) => this.leaveRow(l)),
    );
  }

  runExclusive<T>(fn: () => T): T {
    const lock = LockService.getScriptLock();
    lock.waitLock(30_000);
    this.cache.clear();
    this.locked = true;
    try {
      return fn();
    } finally {
      this.locked = false;
      SpreadsheetApp.flush();
      lock.releaseLock();
    }
  }

  listRequirements(): RequirementRow[] {
    return this.rows(SHEETS.requirements.name).flatMap((r) => {
      const dayType = DAY_TYPE.parse(this.text(r['日別']));
      const shift = SHIFT.parse(this.text(r['班別']));
      const role = ROLE.parse(this.text(r['職務']));
      const min = Number(this.text(r['最少']));
      const idealText = this.text(r['理想']);
      const ideal = idealText === '' ? min : Number(idealText);
      if (!dayType || !shift || !role || this.text(r['最少']) === '' || !Number.isFinite(min) || !Number.isFinite(ideal)) return [];
      return [{ dayType, shift, role, min, ideal }];
    });
  }

  getRules(): Record<string, string> {
    const rules: Record<string, string> = {};
    for (const r of this.rows(SHEETS.rules.name)) {
      const name = this.text(r['名稱']);
      if (name) rules[name] = this.text(r['數值']);
    }
    return rules;
  }

  setRule(name: string, value: string, note = ''): void {
    const sheet = this.ensureSheet(SHEETS.rules);
    const header = this.header(sheet);
    const nameCol = header.indexOf('名稱') + 1;
    const valueCol = header.indexOf('數值') + 1;
    const noteCol = header.indexOf('說明') + 1;
    const last = sheet.getLastRow();
    const names = last > 1 ? sheet.getRange(2, nameCol, last - 1, 1).getValues() : [];
    const i = names.findIndex((r) => this.text(r[0]) === name);
    const row = i >= 0 ? i + 2 : last + 1;
    sheet.getRange(row, valueCol, 1, 1).setNumberFormat('@').setValues([[value]]);
    if (i < 0) {
      sheet.getRange(row, nameCol, 1, 1).setValues([[name]]);
      if (noteCol) sheet.getRange(row, noteCol, 1, 1).setValues([[note]]);
    }
    this.wrote(SHEETS.rules.name); // every request reads the new value from now on (generation bump)
  }

  /** The tab's data rows keyed by header. Callers must not mutate them: they are shared. */
  private rows(sheetName: string): Row[] {
    const stat = (this.stats[sheetName] ??= { reads: 0, ms: 0, shared: 0, sharedMs: 0, hits: 0 });
    const cached = this.cache.get(sheetName);
    if (cached) {
      stat.hits++;
      return cached;
    }
    let values: unknown[][] | null = null;
    if (this.shared && !this.locked) {
      const started = Date.now();
      values = this.shared.load(sheetName);
      if (values) {
        stat.shared++;
        stat.sharedMs += Date.now() - started;
      }
    }
    if (!values) {
      const started = Date.now();
      values = this.readValues(sheetName);
      stat.reads++;
      stat.ms += Date.now() - started;
      // Under the lock too: nobody else can write now, so these values are current.
      this.shared?.store(sheetName, values);
    }
    const rows = toRows(values);
    this.cache.set(sheetName, rows);
    return rows;
  }

  /** The tab's values, header row first ([] when the tab is missing). */
  private readValues(sheetName: string): unknown[][] {
    const sheet = this.ss.getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() < 1) return [];
    return sheet.getDataRange().getValues();
  }

  /** After writing a tab: this execution and every later request read it again. */
  private wrote(tab: string): void {
    this.cache.delete(tab);
    this.shared?.forget(tab);
  }

  /**
   * Rewrites a tab's body: rows matching `drop` are removed and `add` appended.
   * Columns are matched by header; unknown columns are left blank.
   */
  private replaceWhere(def: SheetDef, drop: (r: Row) => boolean, add: Row[]): void {
    const sheet = this.ensureSheet(def);
    const header = this.header(sheet);
    const kept = this.rows(def.name).filter((r) => !drop(r));
    const body = [...kept, ...add].map((r) => header.map((h) => this.cell(r[h])));

    const oldRows = sheet.getLastRow() - 1;
    if (oldRows > 0) sheet.getRange(2, 1, oldRows, header.length).clearContent();
    if (body.length) {
      const range = sheet.getRange(2, 1, body.length, header.length);
      range.setNumberFormat('@');
      range.setValues(body);
    }
    this.wrote(def.name);
  }

  private ensureSheet(def: SheetDef): GoogleAppsScript.Spreadsheet.Sheet {
    let sheet = this.ss.getSheetByName(def.name);
    if (!sheet) {
      sheet = this.ss.insertSheet(def.name);
      sheet.getRange(1, 1, 1, def.headers.length).setValues([[...def.headers]]).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
    return sheet;
  }

  /** Cell value for writing: dates read back as Date objects become YYYY-MM-DD text. */
  private cell(v: unknown): string {
    if (v instanceof Date) return Utilities.formatDate(v, this.timeZone, 'yyyy-MM-dd');
    return v == null ? '' : String(v);
  }

  private text(v: unknown): string {
    return v == null ? '' : String(v).trim();
  }

  /**
   * The host's request time, to the millisecond (`2026-12-14T05:44:12.000Z`): text as is;
   * a date-time cell (should the Sheet have converted it) back to the same text.
   */
  private isoStamp(v: unknown): string {
    return v instanceof Date ? v.toISOString() : this.text(v);
  }

  /** "HH:MM" from a text cell ("7:30") or a time-formatted cell (Date); null when blank or malformed. */
  private time(v: unknown): string | null {
    if (v instanceof Date) return Utilities.formatDate(v, this.timeZone, 'HH:mm');
    const m = this.text(v).match(/^(\d{1,2}):(\d{2})/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
  }

  /**
   * Punch time: a time or date-time cell (Date), or text such as "7:55",
   * "07:55:12" or "2027-01-04 07:55". Null when blank or unreadable.
   */
  private clock(v: unknown): string | null {
    if (v instanceof Date) return Utilities.formatDate(v, this.timeZone, 'HH:mm');
    if (typeof v === 'number' && v >= 0 && v < 1) {
      // A time value that reached us as a day fraction.
      const m = Math.round(v * 1440) % 1440;
      return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    }
    const m = this.text(v).match(/(?:^|\s|T)(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
    return `${m[1].padStart(2, '0')}:${m[2]}`;
  }

  /** Sheets may hand back a Date object or text for a date cell. */
  private date(v: unknown): IsoDate | null {
    if (v instanceof Date) return Utilities.formatDate(v, this.timeZone, 'yyyy-MM-dd');
    const s = this.text(v).replace(/\//g, '-');
    const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
  }
}
