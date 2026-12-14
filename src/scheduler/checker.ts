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
  shiftClosed: '這天不開晚班',
  notSignedUp: '加班日沒有報名這一班',
  lateOverCap: '晚班人數超過上限',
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

  // 晚班人數上限: one finding per over-full late shift (not per person), so a manual edit only warns when it makes a day newly over.
  const cap = state.lateCap;
  if (Number.isFinite(cap)) {
    const late = new Map<string, Set<string>>();
    for (const a of sorted) {
      if (a.shift === 'late' && state.staffById.has(a.staffId)) late.set(a.date, (late.get(a.date) ?? new Set()).add(a.staffId));
    }
    for (const [date, people] of late) {
      if (people.size > cap) {
        violations.push({ rule: 'lateOverCap', date, staffId: '', shift: 'late', message: `${date} 晚班超過 ${cap} 人（現在 ${people.size} 人）` });
      }
    }
    violations.sort((x, y) => x.date.localeCompare(y.date));
  }
  return violations;
}
