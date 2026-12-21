import { addDays } from '../domain/dates';
import type { IsoDate } from '../domain/types';
import { Board, SHIFTS } from './board';
import { weekTargets } from './score';
import { RosterState } from './state';
import type { Assignment, HardRule, SchedulerInput } from './types';

/** One person-week whose regular days differ from the week's target, with why (owner 2026-12-21). */
export interface WeekNote {
  staffId: string;
  weekStart: IsoDate;
  /** 1-based week of the period. */
  week: number;
  days: number;
  target: number;
  reason: string;
}

const md = (d: IsoDate) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const SHIFT_NAME = { early: '早班', late: '晚班' } as const;
const WHY: Partial<Record<HardRule, string>> = {
  tooManyConsecutiveDays: '會連續上班超過上限',
  tooManyDaysInWeek: '這週已達上限',
  holidayWeekOver: '國定假日那週已達上限',
  periodDaysOver: '整期天數已排滿',
  shiftNotAllowed: '不能上這個班別',
  shiftUnavailable: '這天不排',
  shiftClosed: '這天不開這個班',
};

/** The people-weeks off their target in `assignments`, each with a short reason in the owner's words. */
export function explainWeekDeviations(input: SchedulerInput, assignments: Assignment[]): WeekNote[] {
  const state = new RosterState(input);
  const board = new Board(state);
  const inPeriod = new Set(state.dates);
  for (const a of assignments) if (inPeriod.has(a.date) && state.staffById.has(a.staffId)) board.add(a);
  const fixed = new Set((input.fixed ?? []).map((f) => `${f.date}/${f.staffId}`));

  const targets = weekTargets(state);
  const weekNo = new Map([...new Set(targets.map((t) => t.weekStart))].map((w, i) => [w, i + 1]));
  const regularIn = (staffId: string, weekStart: IsoDate) =>
    Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).filter((d) => !state.isOvertimeDay(d) && state.shiftOn(staffId, d));
  const offTarget = targets
    .map((t) => ({ ...t, days: regularIn(t.staffId, t.weekStart).length }))
    .filter((t) => t.days !== t.target);

  return offTarget.map((t): WeekNote => {
    const week = Array.from({ length: 7 }, (_, i) => addDays(t.weekStart, i));
    const others = offTarget.filter((o) => o.staffId === t.staffId && o.weekStart !== t.weekStart);
    const parts: string[] = [];
    if (week.some((d) => fixed.has(`${d}/${t.staffId}`))) parts.push('手動調整（保留的手動格子）');
    if (t.days < t.target) {
      // Why no more days here: each free regular day that week, first reason found; days with the same reason grouped.
      const person = state.staffById.get(t.staffId)!;
      const free = week.filter((d) => !state.isOvertimeDay(d) && !state.shiftOn(t.staffId, d) && state.isAvailableDay(t.staffId, d));
      const byWhy = new Map<string, IsoDate[]>();
      for (const d of free) {
        const why = SHIFTS.filter((sh) => person.allowedShifts.includes(sh))
          .map((shift) => {
            if (!board.hasRoom(d, shift) || board.count(d, shift, person.role) >= state.need(d, shift, person.role).cap) return `${SHIFT_NAME[shift]}已達人數上限`;
            const b = state.blockers(t.staffId, d, shift).find((x) => WHY[x]);
            if (b) return WHY[b]!;
            // 晚接早 is soft but outranks the exact week (owner 2026-12-21), so it explains a short week too.
            const lateThenEarly =
              (shift === 'early' && state.shiftOn(t.staffId, addDays(d, -1)) === 'late') ||
              (shift === 'late' && state.shiftOn(t.staffId, addDays(d, 1)) === 'early');
            return lateThenEarly ? '避開晚班隔天接早班' : null;
          })
          .find(Boolean);
        if (why) byWhy.set(why, [...(byWhy.get(why) ?? []), d]);
      }
      for (const [why, days] of byWhy) parts.push(`${days.map(md).join('、')} ${why}`);
      const over = others.filter((o) => o.days > o.target).map((o) => `第 ${weekNo.get(o.weekStart)} 週`);
      parts.push(over.length ? `整期天數固定，挪到${over.join('、')}補` : '人手已足，整期天數固定');
    } else {
      // Why more days here: the person's shifts this week that sit at the minimum headcount.
      const role = state.staffById.get(t.staffId)!.role;
      const tight = week.filter((d) => {
        const sh = state.shiftOn(t.staffId, d);
        return sh && !state.isOvertimeDay(d) && board.count(d, sh, role) <= state.need(d, sh, role).min;
      });
      parts.push(tight.length ? `人手不足：${tight.slice(0, 3).map((d) => `${md(d)} ${SHIFT_NAME[state.shiftOn(t.staffId, d)!]}`).join('、')}只剩最少人數` : '人手不足');
      const under = others.filter((o) => o.days < o.target).map((o) => `第 ${weekNo.get(o.weekStart)} 週`);
      if (under.length) parts.push(`補${under.join('、')}少排的天數`);
    }
    return { staffId: t.staffId, weekStart: t.weekStart, week: weekNo.get(t.weekStart)!, days: t.days, target: t.target, reason: parts.join('；') };
  });
}

/** One line of the 下方備註: 「林芸宇　第 2 週（1/18–1/24）排 4 天／目標 5：原因」 (page, print and images). */
export function weekNoteLine(n: Pick<WeekNote, 'week' | 'weekStart' | 'days' | 'target' | 'reason'> & { name: string }): string {
  return `${n.name}　第 ${n.week} 週（${md(n.weekStart)}–${md(addDays(n.weekStart, 6))}）排 ${n.days} 天／目標 ${n.target}：${n.reason}`;
}

/**
 * The notes to show for the roster as it is now: a deviation that the last 自動排班 explained (same person, week,
 * days and target) keeps that reason; any other deviation came from a later hand change ("手動調整").
 */
export function currentWeekNotes(
  input: SchedulerInput,
  assignments: Assignment[],
  saved: readonly Pick<WeekNote, 'staffId' | 'weekStart' | 'days' | 'target' | 'reason'>[],
): (WeekNote & { name: string })[] {
  const key = (n: Pick<WeekNote, 'staffId' | 'weekStart' | 'days' | 'target'>) => `${n.staffId}/${n.weekStart}/${n.days}/${n.target}`;
  const stored = new Map(saved.map((n) => [key(n), n.reason]));
  const state = new RosterState(input);
  const inPeriod = new Set(state.dates);
  for (const a of assignments) if (inPeriod.has(a.date) && state.staffById.has(a.staffId)) state.assign(a);
  const targets = weekTargets(state);
  const weekNo = new Map([...new Set(targets.map((t) => t.weekStart))].map((w, i) => [w, i + 1]));
  return targets.flatMap((t) => {
    const days = Array.from({ length: 7 }, (_, i) => addDays(t.weekStart, i)).filter((d) => !state.isOvertimeDay(d) && state.shiftOn(t.staffId, d)).length;
    if (days === t.target) return [];
    const n = { staffId: t.staffId, name: state.staffById.get(t.staffId)?.name ?? t.staffId, weekStart: t.weekStart, week: weekNo.get(t.weekStart)!, days, target: t.target };
    return [{ ...n, reason: stored.get(key(n)) ?? '手動調整' }];
  });
}
