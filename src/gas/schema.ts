import type { DayType } from '../scheduler/types';
import type {
  LeaveStatus,
  LeaveType,
  OvertimeStatus,
  PeriodStatus,
  Role,
  RosterSource,
  ShiftCode,
  SpecialDayKind,
} from '../domain/types';

// Sheet tab names and header rows. Headers are in Chinese because the manager
// edits the Sheet directly; code reads columns by header, not by position.

export const SHEETS = {
  staff: { name: 'Staff', headers: ['id', '姓名', '單字代稱', '職務', '可上班別', 'Google email', '到職日', '離職日'] },
  shifts: { name: 'Shifts', headers: ['代碼', '名稱', '開始', '結束'] },
  periods: {
    name: 'Periods',
    headers: ['id', '開始日', '結束日', '登記開放', '登記截止', '預定公佈', '狀態', '發佈時間'],
  },
  roster: { name: 'Roster', headers: ['期別', '日期', '班別', '人員', '來源', '修改時間', '原人員'] },
  leaves: {
    name: 'LeaveRequests',
    headers: ['id', '期別', '人員', '日期', '假別', '狀態', '送出時間', '取消時間'],
  },
  unavailability: { name: 'Unavailable', headers: ['期別', '人員', '日期', '班別'] },
  audit: { name: 'AuditLog', headers: ['時間', '操作者', '動作', '對象', '內容'] },
  requirements: { name: 'Requirements', headers: ['日別', '班別', '職務', '最少', '理想'] },
  specialDays: { name: 'SpecialDays', headers: ['日期', '類型', '說明', '加班藥師名額', '加班助理名額'] },
  overtime: {
    name: 'OvertimeSignups',
    headers: ['id', '期別', '人員', '日期', '班別', '狀態', '送出時間', '取消時間'],
  },
  rules: { name: 'Rules', headers: ['名稱', '數值', '說明'] },
  notices: { name: 'Notifications', headers: ['鍵', '寄出時間', '主旨'] },
} as const;

export const SHIFT_ROWS: [string, string, string, string][] = [
  ['早', '早班', '07:30', '16:30'],
  ['晚', '晚班', '15:00', '23:00'],
];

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
export const SHIFT = codec<ShiftCode>({ early: '早', late: '晚' });
export const PERIOD_STATUS = codec<PeriodStatus>({
  notOpen: '未開放',
  registering: '登記中',
  scheduling: '排班中',
  published: '已發佈',
});
export const DAY_TYPE = codec<DayType>({ weekday: '平日', saturday: '週六', sunday: '週日' });
export const ROSTER_SOURCE = codec<RosterSource>({ auto: '自動', manual: '手動', import: '匯入' });
export const LEAVE_TYPE = codec<LeaveType>({ designated: '指定休假', special: '特休', annual: '年假' });
export const LEAVE_STATUS = codec<LeaveStatus>({
  active: '有效',
  pending: '待核准',
  approved: '已核准',
  rejected: '已退回',
  cancelled: '已取消',
});

export const SPECIAL_KIND = codec<SpecialDayKind>({ holiday: '國定假日', earlyOnly: '只開早班', lateOnly: '只開晚班', overtime: '加班日' });
export const OVERTIME_STATUS = codec<OvertimeStatus>({ active: '有效', cancelled: '已取消' });

/** 可上班別 cell: "早晚" = both, "早" = early only, "晚" = late only. */
export function parseAllowedShifts(cell: string): ShiftCode[] {
  const out = (['early', 'late'] as const).filter((s) => cell.includes(SHIFT.label(s)));
  return out.length ? out : ['early', 'late'];
}

export function formatAllowedShifts(shifts: ShiftCode[]): string {
  return shifts.map((s) => SHIFT.label(s)).join('');
}
