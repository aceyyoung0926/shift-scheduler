import type { RequirementDay } from '../scheduler/types';
import { DEFAULT_SHIFT_TIMES } from '../app/attendance';
import type {
  AttendanceReason,
  CoordinationReason,
  CoordinationStatus,
  FormStatus,
  IssueCategory,
  IssueStatus,
  LeaveKind,
  LeavePay,
  LeaveStatus,
  LeaveType,
  OvertimeStatus,
  PeriodStatus,
  PersonalNotice,
  Role,
  RosterSource,
  ShiftCode,
  SpecialDayKind,
} from '../domain/types';

// Sheet tab names and header rows. Headers are in Chinese because the manager
// edits the Sheet directly; code reads columns by header, not by position.

export const SHEETS = {
  staff: { name: 'Staff', headers: ['id', '姓名', '單字代稱', '職務', '可上班別', 'Google email', '到職日', '離職日', '時段組', '預存時數', '參與排班'] },
  // New columns go last: setupSheets appends missing columns to existing tabs.
  shifts: { name: 'Shifts', headers: ['代碼', '名稱', '開始', '結束', '時段組'] },
  periods: {
    name: 'Periods',
    headers: ['id', '開始日', '結束日', '登記開放', '登記截止', '預定公佈', '狀態', '發佈時間'],
  },
  roster: { name: 'Roster', headers: ['期別', '日期', '班別', '人員', '來源', '修改時間', '原人員'] },
  leaves: {
    name: 'LeaveRequests',
    headers: ['id', '期別', '人員', '日期', '假別', '狀態', '送出時間', '取消時間', '來源'],
  },

  // 協調需求 on a full day (docs/leave-coordination.md). 詢問對象 = JSON list of who was asked and what they said.
  coordinations: {
    name: 'LeaveCoordination',
    headers: ['id', '期別', '人員', '日期', '假別', '留言', '狀態', '原因', '送出時間', '回覆期限', '詢問對象', '處理人', '處理時間'],
  },
  annualQuota: { name: 'AnnualQuota', headers: ['期別', '人員', '天數', '本季保留'] },
  // Why a person-week is off its target (written by 自動排班; 週 = the Monday).
  rosterNotes: { name: 'RosterNotes', headers: ['期別', '人員', '週', '天數', '目標', '原因'] },
  // A copy of a period's draft taken before each 自動排班 / 手動調整 / 儲存拖曳, for 「退回上一個版本」
  // (at most 10 per period; 內容 = compact JSON, see src/app/rosterSnapshot.ts).
  rosterSnapshots: { name: 'RosterSnapshots', headers: ['期別', '快照時間', '動作', '操作人', '內容'] },
  // What the 店長 / the 主管 changed for one person, for that person's home page (src/app/personalNotices.ts). Created by
  // the first such change. A 請假單's reason is not here: it stays on the form (單號).
  personalNotices: { name: 'PersonalNotices', headers: ['時間', '人員', '種類', '日期', '原本', '改成', '操作者', '單號'] },
  unavailability: { name: 'Unavailable', headers: ['期別', '人員', '日期', '班別'] },
  audit: { name: 'AuditLog', headers: ['時間', '操作者', '動作', '對象', '內容'] },
  requirements: { name: 'Requirements', headers: ['日別', '班別', '職務', '最少', '理想'] },
  specialDays: { name: 'SpecialDays', headers: ['日期', '類型', '說明', '加班每班名額'] },
  overtime: {
    name: 'OvertimeSignups',
    headers: ['id', '期別', '人員', '日期', '班別', '狀態', '送出時間', '取消時間'],
  },
  rules: { name: 'Rules', headers: ['名稱', '數值', '說明'] },
  notices: { name: 'Notifications', headers: ['鍵', '寄出時間', '主旨'] },
  // Filled by the 店長 with IMPORTRANGE from the punch-clock sheet (put it in A2, data rows only).
  punches: { name: 'Punches', headers: ['人員', '日期', '上班打卡', '下班打卡'] },
  timeBank: { name: 'TimeBankAdjustments', headers: ['id', '人員', '日期', '分鐘', '原因', '操作者', '時間'] },
  attendance: {
    name: 'AttendanceForms',
    headers: [
      'id', '人員', '日期', '班別', '表定上班', '表定下班',
      '遲到到達', '遲到分鐘', '早退離開', '早退分鐘',
      '補時數日期', '補時數開始', '補時數結束', '補時數分鐘',
      '事由類別', '事由', '證明文件', '狀態', '退回者', '逾期申請', '由店長代填',
      '送出時間', '更新時間', '處理人', '處理時間', '原因', '已看過證明',
    ],
  },
  leaveForms: {
    name: 'LeaveForms',
    headers: [
      'id', '人員', '假別', '開始日', '日期明細', '請假開始', '請假結束', '時數', '天數',
      '事由', '證明文件', '狀態', '退回者', '逾期申請', '由店長代填',
      '送出時間', '更新時間', '處理人', '處理時間', '原因', '店長核准人', '店長核准時間', '班表變更', '拆自',
      '工資給付', '全勤', '主管核准人', '主管最後核准時間', '已看過證明',
    ],
  },
  // One row per proof photo; the file is in the owner's Drive folder. Rows stay after the file is deleted.
  proofs: {
    name: 'ProofPhotos',
    headers: ['id', '表單類型', '表單id', '人員', '雲端檔案id', '上傳時間', '上傳者', '刪除時間', '刪除原因'],
  },
  // 問題回報 (docs/issue-reports.md). The first report creates the tab: setupSheets is not needed.
  issues: {
    name: 'IssueReports',
    headers: [
      'id', '人員', '姓名', '類別', '內容', '當時頁面', '裝置', '狀態', '回覆', '處理人',
      '送出時間', '更新時間', '已讀時間', '送出識別',
    ],
  },
  // Written by the app on every change of a 主管-approved 請假單; read by payroll-calculator
  // (docs/leave-payroll.md). One row per form per calendar month.
  leavePayroll: {
    name: 'LeavePayroll',
    headers: [
      '請假單id', '排班人員ID', '月份', '假別', '開始日', '結束日', '請假開始', '請假結束',
      '整班天數', '時數', '天數', '工資給付', '全勤', '主管最後核准時間',
    ],
  },
  // 主管不在: written by the 主管's page only; read cross-sheet by other apps (docs/owner-away.md).
  ownerAway: { name: 'OwnerAway', headers: ['id', '日期', '開始', '結束', '備註', '更新時間'] },
  // 手機核准 (docs/binding-approval.md). BindingRequests: the punch-clock host's tab, pulled in with
  // IMPORTRANGE (A2, data rows only, like Punches), read only; BindingDecisions: this app appends,
  // the host reads it back through its own IMPORTRANGE. English headers: that is the host's contract.
  bindingRequests: { name: 'BindingRequests', headers: ['id', 'staffId', 'staffName', 'requestedAt', 'kind', 'device', 'checkCode', 'status', 'decidedBy', 'decidedAt'] },
  // 已綁定手機 / 移除綁定: BoundDevices is the host's tab pulled in with IMPORTRANGE (A2:H, read only);
  // DeviceRevocations is appended here and read by the host with IMPORTRANGE (A2:G). Contract in docs/binding-approval.md.
  boundDevices: { name: 'BoundDevices', headers: ['deviceId', 'staffId', 'staffName', 'boundAt', 'approvedBy', 'deviceSummary', 'unlimited', 'checkCode'] },
  deviceRevocations: { name: 'DeviceRevocations', headers: ['id', 'deviceId', 'staffId', 'requestedBy', 'requestedAt', 'reason', 'status'] },
  bindingDecisions: { name: 'BindingDecisions', headers: ['id', 'requestedAt', 'decision', 'decidedBy', 'decidedAt'] },
} as const;

// Bidirectional maps between Sheet labels and domain codes.
function codec<D extends string>(pairs: Record<D, string>) {
  const toLabel = pairs;
  const fromLabel = Object.fromEntries(Object.entries(pairs).map(([k, v]) => [v, k])) as Record<string, D>;
  return {
    label: (code: D): string => toLabel[code],
    parse: (label: string): D | undefined => fromLabel[label.trim()],
  };
}

export const ROLE = codec<Role>({ pharmacist: '藥師', assistant: '藥師助理' });
export const PERSONAL_NOTICE_KIND = codec<PersonalNotice['kind']>({
  leave: '休假登記',
  leaveRejected: '退回休假',
  shift: '班表',
  formFiled: '請假單代填',
  formRejected: '請假單駁回',
  formCancelled: '取消請假',
  attendanceRejected: '出勤異常駁回',
  attendanceVoided: '出勤異常作廢',
});
export const SHIFT = codec<ShiftCode>({ early: '早', late: '晚' });
export const PERIOD_STATUS = codec<PeriodStatus>({
  notOpen: '未開放',
  registering: '登記中',
  scheduling: '排班中',
  published: '已發佈',
});
export const DAY_TYPE = codec<RequirementDay>({
  weekday: '平日',
  monday: '週一',
  tuesday: '週二',
  wednesday: '週三',
  thursday: '週四',
  friday: '週五',
  saturday: '週六',
  sunday: '週日',
});
export const ROSTER_SOURCE = codec<RosterSource>({ auto: '自動', manual: '手動', import: '匯入', makeup: '補班' });
export const LEAVE_TYPE = codec<LeaveType>({ designated: '指定休假', special: '特休', annual: '年假' });
export const LEAVE_STATUS = codec<LeaveStatus>({
  active: '有效',
  pending: '待核准',
  approved: '已核准',
  rejected: '已退回',
  cancelled: '已取消',
});

export const COORDINATION_STATUS = codec<CoordinationStatus>({
  asking: '詢問同事中',
  escalated: '待店長／主管處理',
  agreed: '同事同意',
  approved: '店長／主管同意',
  declined: '店長／主管不同意',
  withdrawn: '已撤回',
  ended: '已結束',
});
export const COORDINATION_REASON = codec<CoordinationReason>({
  nobody: '沒有可以詢問的同事',
  refused: '同事都不同意',
  expired: '時限內沒有人同意',
  gone: '被詢問的同事已不佔名額',
  registered: '申請人已登記',
  published: '班表已公佈',
  past: '日期已過',
});

export const SPECIAL_KIND = codec<SpecialDayKind>({ holiday: '國定假日', earlyOnly: '只開早班', overtime: '加班日' });
/** The fourth 類型 of SpecialDays: pay only. Not a SpecialDayKind, so no scheduling rule can see it. */
export const PAID_HOLIDAY_LABEL = '計薪假日';
export const OVERTIME_STATUS = codec<OvertimeStatus>({ active: '有效', cancelled: '已取消' });
export const FORM_STATUS = codec<FormStatus>({
  managerPending: '待店長核准',
  ownerPending: '待主管核准',
  returned: '退回修改',
  approved: '已核准',
  rejected: '已駁回',
  withdrawn: '已撤回',
  voided: '已作廢',
});
export const REVIEWER = codec<'manager' | 'owner'>({ manager: '店長', owner: '主管' });

export const PROOF_FORM = codec<'attendance' | 'leave' | 'issue'>({ attendance: '出勤異常', leave: '請假單', issue: '問題回報' });

export const ISSUE_CATEGORY = codec<IssueCategory>({ roster: '排班', punch: '打卡', leave: '請假／休假', login: '登入', other: '其他' });
export const ISSUE_STATUS = codec<IssueStatus>({ open: '未處理', doing: '處理中', done: '已解決' });

export const PROOF_DELETED = codec<'removed' | 'expired'>({ removed: '申請人刪除', expired: '保存期滿' });
export const LEAVE_PAY = codec<LeavePay>({ full: '發給', half: '折半', none: '不給' });
export const REASON = codec<AttendanceReason>({ traffic: '交通', family: '家庭', health: '身體不適', other: '其他' });

export const LEAVE_KIND = codec<LeaveKind>({
  business: '公差',
  official: '公假',
  personal: '事假',
  sick: '病假',
  bereavement: '喪假',
  marriage: '婚假',
  maternity: '產假',
  compTime: '補休',
  special: '特休',
  familyCare: '家庭照顧假',
  menstrual: '生理假',
  occupational: '公傷病假',
  prenatal: '產檢假',
  paternity: '陪產檢及陪產假',
  pregnancyRest: '安胎休養',
  other: '其他',
});

/** 可上班別 cell: "早晚" = both, "早" = early only, "晚" = late only. */
export function parseAllowedShifts(cell: string): ShiftCode[] {
  const out = (['early', 'late'] as const).filter((s) => cell.includes(SHIFT.label(s)));
  return out.length ? out : ['early', 'late'];
}

export function formatAllowedShifts(shifts: ShiftCode[]): string {
  return shifts.map((s) => SHIFT.label(s)).join('');
}

const SHIFT_NAMES: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
export const SHIFT_ROWS: [string, string, string, string][] = DEFAULT_SHIFT_TIMES.map((t) => [
  SHIFT.label(t.shift),
  SHIFT_NAMES[t.shift],
  t.start,
  t.end,
]);
