import { RosterState } from './state';
import type { Assignment, HardRule, SchedulerInput, Violation } from './types';

const MESSAGES: Record<HardRule, string> = {
  unknownStaff: '名單上沒有這個人',
  notEmployed: '不在到職～離職期間',
  shiftNotAllowed: '不能上這個班別',
  onLeave: '這天休假',
  shiftUnavailable: '這天不排這個班',
  twoShiftsInADay: '同一天排了兩個班',
  tooManyDaysInWeek: '這週上班超過上限',
  tooManyConsecutiveDays: '連續上班超過上限',
  shiftClosed: '這天不開這個班',
  notSignedUp: '加班日沒有報名這一班',
};

/**
 * Validates any roster against the hard rules, independent of how it was made
 * (scheduler output or manual edits). Assignments are replayed in date order,
 * so a week or streak limit is reported on the day that breaks it.
 */
export function checkRoster(input: SchedulerInput, assignments: Assignment[]): Violation[] {
  const state = new RosterState(input);
  const violations: Violation[] = [];
  const sorted = [...assignments].sort((a, b) => a.date.localeCompare(b.date) || a.shift.localeCompare(b.shift));

  for (const a of sorted) {
    const rules = state.blockers(a.staffId, a.date, a.shift);
    for (const rule of rules) {
      const name = state.staffById.get(a.staffId)?.name ?? a.staffId;
      violations.push({ rule, date: a.date, staffId: a.staffId, shift: a.shift, message: `${a.date} ${name}：${MESSAGES[rule]}` });
    }
    // Keep the first shift of a day; a second one was already reported.
    if (!rules.includes('twoShiftsInADay') && !rules.includes('unknownStaff')) state.assign(a);
  }
  return violations;
}
