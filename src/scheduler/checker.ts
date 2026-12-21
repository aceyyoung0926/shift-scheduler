import { addDays, weekdayIndex } from '../domain/dates';
import { weekTargets } from './score';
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
  weekendOverCap: '週末人數超過上限',
  holidayWeekOver: '國定假日那週正規班超過上限',
  periodDaysOver: '超過每期上班天數',
  periodDaysUnder: '少於每期上班天數',
  weekDaysUnder: '這週上班少於下限',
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
      const what =
        rule === 'periodDaysOver'
          ? `超過每期 ${state.periodTarget(a.staffId)} 天`
          : rule === 'holidayWeekOver'
            ? `國定假日那週正規班超過 ${state.holidayWeekCap(a.date)} 天`
            : MESSAGES[rule];
      violations.push({ rule, date: a.date, staffId: a.staffId, shift: a.shift, message: `${a.date} ${name}：${what}` });
    }
    // Keep the first shift of a day; a second one was already reported.
    if (!rules.includes('twoShiftsInADay') && !rules.includes('unknownStaff')) state.assign(a);
  }

  violations.push(...periodDaysUnder(state, sorted), ...weekDaysUnder(state, sorted));

  // 晚班人數上限 / 週末早／晚班人數上限: one finding per over-full shift (not per person), so a manual edit only warns when it makes a day newly over.
  const r = state.input.rules;
  if (r.lateShiftCap !== undefined || r.weekendEarlyCap !== undefined || r.weekendLateCap !== undefined) {
    const slots = new Map<string, { date: string; shift: 'early' | 'late'; people: Set<string> }>();
    for (const a of sorted) {
      if (!state.staffById.has(a.staffId)) continue;
      const k = `${a.date}/${a.shift}`;
      const slot = slots.get(k) ?? { date: a.date, shift: a.shift, people: new Set<string>() };
      slot.people.add(a.staffId);
      slots.set(k, slot);
    }
    for (const { date, shift, people } of slots.values()) {
      const cap = state.totalCap(date, shift);
      if (people.size <= cap) continue;
      const weekend = weekdayIndex(date) >= 5;
      violations.push({
        rule: weekend ? 'weekendOverCap' : 'lateOverCap',
        date,
        staffId: '',
        shift,
        message: `${date} ${weekend ? (weekdayIndex(date) === 5 ? '週六' : '週日') : ''}${shift === 'late' ? '晚班' : '早班'}超過 ${cap} 人（現在 ${people.size} 人）`,
      });
    }
    violations.sort((x, y) => x.date.localeCompare(y.date));
  }
  return violations;
}

/**
 * 每期上班天數, the "fewer" side: a person-level finding per rostered person who works fewer regular days than
 * their target, dated the last day of the period. Skipped for an empty roster (nothing planned yet), so a period
 * before its first auto-schedule does not list everybody.
 */
function periodDaysUnder(state: RosterState, sorted: Assignment[]): Violation[] {
  if (!sorted.length || state.input.rules.periodDays === undefined) return [];
  const date = state.dates[state.dates.length - 1];
  const out: Violation[] = [];
  for (const s of state.input.staff) {
    const target = state.periodTarget(s.id)!;
    const days = state.regularDays(s.id);
    if (days < target) out.push({ rule: 'periodDaysUnder', date, staffId: s.id, message: `${s.name}：本期只排 ${days} 天，少於每期 ${target} 天` });
  }
  return out;
}

/**
 * The weekly band's lower bound (outside 每週 4–6 天): one finding per person-week with fewer regular days than
 * the flexible minimum, dated the last day of that week. Only when the input has a band and a roster exists.
 */
function weekDaysUnder(state: RosterState, sorted: Assignment[]): Violation[] {
  if (!sorted.length || state.input.rules.minDaysPerWeek === undefined) return [];
  const out: Violation[] = [];
  for (const t of weekTargets(state)) {
    const week = Array.from({ length: 7 }, (_, i) => addDays(t.weekStart, i));
    const days = week.filter((d) => !state.isOvertimeDay(d) && state.shiftOn(t.staffId, d)).length;
    if (days >= t.min) continue;
    const name = state.staffById.get(t.staffId)?.name ?? t.staffId;
    out.push({ rule: 'weekDaysUnder', date: week[6], staffId: t.staffId, message: `${name}：${t.weekStart} 這週只排 ${days} 天，低於每週下限 ${t.min} 天` });
  }
  return out;
}

/** A per-period count finding is told apart by its message (it carries the counts), so a further change warns again. */
export const violationKey = (v: Violation): string =>
  `${v.rule}/${v.date}/${v.staffId}/${v.shift ?? ''}${v.rule === 'periodDaysUnder' || v.rule === 'weekDaysUnder' ? `/${v.message}` : ''}`;

/** The violations in `after` that `before` did not already have (what a change introduced). */
export function newViolations(before: Violation[], after: Violation[]): Violation[] {
  const seen = new Set(before.map(violationKey));
  return [...new Map(after.filter((v) => !seen.has(violationKey(v))).map((v) => [violationKey(v), v])).values()];
}
