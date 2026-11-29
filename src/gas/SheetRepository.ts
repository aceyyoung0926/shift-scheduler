import type { AuditEntry, NoticeRecord, Repository, RequirementRow } from '../app/ports';
import { DEFAULT_OVERTIME_QUOTA } from '../app/overtime';
import type {
  IsoDate,
  LeaveRequest,
  OvertimeSignup,
  Period,
  Role,
  RosterEntry,
  ShiftUnavailability,
  SpecialDay,
  Staff,
} from '../domain/types';
import {
  DAY_TYPE,
  LEAVE_STATUS,
  LEAVE_TYPE,
  OVERTIME_STATUS,
  PERIOD_STATUS,
  ROSTER_SOURCE,
  ROLE,
  SHEETS,
  SHIFT,
  SPECIAL_KIND,
  parseAllowedShifts,
} from './schema';

type Row = Record<string, unknown>;

type SheetDef = { name: string; headers: readonly string[] };

/** Repository over the private Spreadsheet. Only this file reads or writes the Sheet. */
export class SheetRepository implements Repository {
  constructor(
    private readonly ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
    private readonly timeZone: string,
  ) {}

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
        },
      ];
    });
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

  listSpecialDays(from: IsoDate, to: IsoDate): SpecialDay[] {
    const quota = (raw: unknown, role: Role) => {
      const t = this.text(raw);
      const n = Number(t);
      return t !== '' && Number.isFinite(n) && n >= 0 ? Math.round(n) : DEFAULT_OVERTIME_QUOTA[role];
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
          overtimeQuota: { pharmacist: quota(r['加班藥師名額'], 'pharmacist'), assistant: quota(r['加班助理名額'], 'assistant') },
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
  }

  appendAudits(entries: AuditEntry[]): void {
    this.appendRows(
      SHEETS.audit,
      entries.map((e) => ({ 時間: e.at, 操作者: e.actor, 動作: e.action, 對象: e.target, 內容: e.detail })),
    );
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
    try {
      return fn();
    } finally {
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

  private rows(sheetName: string): Row[] {
    const sheet = this.ss.getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() < 2) return [];
    const [header, ...body] = sheet.getDataRange().getValues();
    const keys = header.map((h) => String(h).trim());
    return body.map((cells) => Object.fromEntries(keys.map((k, i) => [k, cells[i]])));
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

  /** Sheets may hand back a Date object or text for a date cell. */
  private date(v: unknown): IsoDate | null {
    if (v instanceof Date) return Utilities.formatDate(v, this.timeZone, 'yyyy-MM-dd');
    const s = this.text(v).replace(/\//g, '-');
    const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
  }
}
