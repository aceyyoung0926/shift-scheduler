import type { IsoDate, LeaveType, ShiftCode } from '../domain/types';
import { weekdayIndex } from '../domain/dates';
import { ROLES, SHIFTS } from './board';
import { RosterState } from './state';
import { testRoster, type Finding } from './testRoster';
import type { Assignment, HardRule, SchedulerInput } from './types';

// The safety check before a roster is published by itself at 預定公佈 (owner 2026-12-24). It decides nothing about
// the rules: it runs 測試排班 on the saved roster and sorts what that reports into "stops the publishing" and
// "published anyway, shown as a reminder". To change the owner's decision, change AUTO_PUBLISH_EFFECT.
// Pure: the trigger, the home banner and the 排班 page all call it, and it is tested on its own.

/** Per hard rule: does breaking it stop the automatic publishing? (A new rule does not compile until it is listed.) */
export const AUTO_PUBLISH_EFFECT: Record<HardRule, 'block' | 'remind'> = {
  // Someone who was promised the day off would read that they work: the only broken rule that stops it.
  onLeave: 'block',
  // 休早班 / 休晚班: a reminder until the owner confirms.
  shiftUnavailable: 'remind',
  unknownStaff: 'remind',
  notEmployed: 'remind',
  shiftNotAllowed: 'remind',
  twoShiftsInADay: 'remind',
  tooManyDaysInWeek: 'remind',
  tooManyConsecutiveDays: 'remind',
  shiftClosed: 'remind',
  notSignedUp: 'remind',
  lateOverCap: 'remind',
  weekendOverCap: 'remind',
  holidayWeekOver: 'remind',
  periodDaysOver: 'remind',
  periodDaysUnder: 'remind',
  weekDaysUnder: 'remind',
  roleOverCap: 'remind',
};

export interface AutoPublishCheck {
  /** Why it is not published, one line each (who and which day); empty = it may be published. */
  reasons: string[];
  /** Open shifts without any 藥師 (never stops the publishing). */
  noPharmacist: { date: IsoDate; shift: ShiftCode }[];
  /** Someone on the very shift they are marked off (休早班 / 休晚班), one line each. */
  shiftOff: string[];
  /** Everything else 測試排班 lists as 違反規則 / 缺口: counted only, the page has the full list. */
  otherViolations: number;
  gaps: number;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const LEAVE_NAME: Record<LeaveType, string> = { designated: '指定休假', special: '特休', annual: '年假' };

/** "1/16（六）早班". */
export const slotText = (date: IsoDate, shift?: ShiftCode): string =>
  `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}（${WEEKDAYS[weekdayIndex(date)]}）${shift ? SHIFT_NAME[shift] : ''}`;

export const NO_ROSTER = '這一期還沒有排任何班';

/** Checks a saved roster (`assignments` = its regular cells, 補班 left out as in 測試排班). */
export function autoPublishCheck(input: SchedulerInput, assignments: Assignment[]): AutoPublishCheck {
  if (!assignments.length) return { reasons: [NO_ROSTER], noPharmacist: [], shiftOff: [], otherViolations: 0, gaps: 0 };
  const test = testRoster(input, assignments);
  const state = new RosterState(input);
  const who = (f: Finding) => `${f.name ?? ''} ${slotText(f.date, f.shift)}`.trim();
  const reasonOf = (f: Finding): string => {
    const type = f.staffId ? state.leaveOn(f.staffId, f.date) : undefined;
    return f.rule === 'onLeave' ? `${who(f)}：這天已登記${type ? LEAVE_NAME[type] : '休假'}` : `${who(f)}：${f.message}`;
  };
  const blocks = (f: Finding) => AUTO_PUBLISH_EFFECT[f.rule as HardRule] === 'block';
  const reminders = test.violations.filter((f) => !blocks(f));

  const count = new Map<string, number>();
  for (const a of assignments) {
    const role = state.staffById.get(a.staffId)?.role;
    if (role) count.set(`${a.date}/${a.shift}/${role}`, (count.get(`${a.date}/${a.shift}/${role}`) ?? 0) + 1);
  }
  const on = (date: IsoDate, shift: ShiftCode, role: (typeof ROLES)[number]) => count.get(`${date}/${shift}/${role}`) ?? 0;
  return {
    reasons: test.violations.filter(blocks).map(reasonOf),
    // A 加班日 has no minimum, so 測試排班 lists no 缺口 there: people without a 藥師 still count here.
    noPharmacist: state.dates.flatMap((date) =>
      SHIFTS.filter((shift) => !on(date, shift, 'pharmacist') && (on(date, shift, 'assistant') > 0 || state.need(date, shift, 'pharmacist').min > 0)).map((shift) => ({ date, shift })),
    ),
    shiftOff: reminders.filter((f) => f.rule === 'shiftUnavailable').map(who),
    otherViolations: reminders.filter((f) => f.rule !== 'shiftUnavailable').length,
    gaps: test.gaps.length,
  };
}
