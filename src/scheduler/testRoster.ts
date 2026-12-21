import { addDays } from '../domain/dates';
import type { IsoDate, Role, ShiftCode } from '../domain/types';
import { Board, ROLES, SHIFTS } from './board';
import { reviewRoster } from './review';
import { scoringContext, shiftCounts, weekendShares } from './score';
import { RosterState } from './state';
import type { Assignment, HardRule, SchedulerInput, Violation } from './types';
import { currentWeekNotes, type WeekNote } from './weekNotes';

// 測試排班 (owner 2026-12-21): the roster as it is now (hand moves, staged drags included) run through the very
// rules 自動排班 plans with — `reviewRoster` (gaps, the checker's hard rules, soft flags), the score's soft terms and
// the 每週目標 notes — and turned into one list per kind, each line with the cell to jump to and a way to fix it.
// Nothing here decides a rule of its own; it only reads what the scheduler's modules report.

export type FindingLevel = 'violation' | 'gap' | 'reminder';

export interface Finding {
  level: FindingLevel;
  /** A HardRule, or 'gap' / 'lateThenEarly' / 'weekTarget' / 'idealShortfall' / 'weekendFairness' / 'shiftBalance' / 'pendingLeave'. */
  rule: string;
  /** The rule in the owner's words (每週上班上限, 休假衝突, …). */
  ruleName: string;
  date: IsoDate;
  shift?: ShiftCode;
  staffId?: string;
  name?: string;
  role?: Role;
  /** What is wrong (no date prefix: the page shows date, shift and person itself). */
  message: string;
  /** How to fix it. */
  fix: string;
  /** The cell to jump to: a person's cell when `staffId` is set, else the shift's 人數 cell of that day. */
  at: { date: IsoDate; shift: ShiftCode; staffId?: string };
}

export interface RosterTest {
  violations: Finding[];
  gaps: Finding[];
  reminders: Finding[];
}

const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const ROLE_NAME: Record<Role, string> = { pharmacist: '藥師', assistant: '助理' };
const md = (d: IsoDate) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
/** How many replacement / add candidates a suggestion names. */
const MAX_NAMES = 3;

/** The hard rules by name, and what to do about each one (shared by the 違反規則 list). */
const RULE_NAME: Record<HardRule, string> = {
  unknownStaff: '名單上沒有這個人',
  notEmployed: '不在職期間',
  shiftNotAllowed: '只上早班／只上晚班',
  onLeave: '休假衝突',
  shiftUnavailable: '不排此班',
  twoShiftsInADay: '同一天排兩班',
  tooManyDaysInWeek: '每週上班上限',
  tooManyConsecutiveDays: '連續上班上限（每七天至少休一天）',
  shiftClosed: '只開早班的日子',
  notSignedUp: '加班日只排報名的人',
  lateOverCap: '晚班人數上限',
  weekendOverCap: '週末人數上限',
  holidayWeekOver: '國定假日那週正規班上限',
  periodDaysOver: '整期正規班總數',
  periodDaysUnder: '整期正規班總數',
  weekDaysUnder: '每週上班下限',
  roleOverCap: '特殊日只排最少人數',
};

const FIX: Partial<Record<HardRule, string>> = {
  unknownStaff: '移除這一格。',
  notEmployed: '移除這一格，改排在職的人。',
  shiftNotAllowed: '這個人不能上這個班別：換一位能上的人，或把他移到另一班。',
  onLeave: '這天已核准休假：移除這一格或換人；如果休假不該核准，先到休假管理處理。',
  shiftUnavailable: '這天登記不排此班：換人，或改到他可以上的班別。',
  twoShiftsInADay: '移除其中一班。',
  tooManyDaysInWeek: '把這週其中一天拖到別週的空白日，或這天換人。',
  tooManyConsecutiveDays: '在這段連續上班中間空出一天（拖到別週），或這天換人。',
  shiftClosed: '這天只開早班：移除這一格。',
  notSignedUp: '加班日只排報名的人：移除這一格，或請他先報名加班。',
  lateOverCap: '把一個人移到早班或人少的日子。',
  weekendOverCap: '把一個人移到人少的日子。',
  holidayWeekOver: '國定假日那週正規班較少：把這週其中一天拖到別週。',
  periodDaysOver: '整期多排了：移除一天（挑人數多於最少人數的日子），或拖給少排的人。',
  roleOverCap: '國定假日／只開早班的日子只排最少人數：移除多出來的人。',
};

/** Rules where the person sits on a slot they should not: removing them may leave a gap, so name who could take it. */
const REPLACEABLE: readonly HardRule[] = [
  'onLeave', 'shiftNotAllowed', 'shiftUnavailable', 'notEmployed', 'tooManyDaysInWeek', 'tooManyConsecutiveDays', 'holidayWeekOver', 'periodDaysOver',
];

/**
 * Checks `assignments` (regular cells only) against every rule the scheduler uses and lists the findings by kind:
 * 違反規則 (hard rules: must fix), 缺口 (below the minimum headcount) and 提醒 (soft rules the scheduler only
 * prefers). `savedWeekNotes` = the RosterNotes rows, so a week the last 自動排班 explained keeps its reason and any
 * other deviation reads 「手動調整」. An empty result is 全部符合.
 */
export function testRoster(input: SchedulerInput, assignments: Assignment[], savedWeekNotes: readonly Pick<WeekNote, 'staffId' | 'weekStart' | 'days' | 'target' | 'reason'>[] = []): RosterTest {
  const review = reviewRoster(input, assignments);
  const state = new RosterState(input);
  const board = new Board(state);
  const inPeriod = new Set(state.dates);
  const seen = new Set<string>();
  for (const a of assignments) {
    // As the checker does: the first shift of a day counts, a second one is its own violation.
    if (!inPeriod.has(a.date) || !state.staffById.has(a.staffId) || seen.has(`${a.date}/${a.staffId}`)) continue;
    seen.add(`${a.date}/${a.staffId}`);
    board.add(a);
  }
  const nameOf = (id: string) => state.staffById.get(id)?.name ?? id;
  const roleOf = (id: string) => state.staffById.get(id)?.role;

  /** People of `role` who could take this shift without breaking a hard rule (fewest days first), as text. */
  const candidates = (date: IsoDate, shift: ShiftCode, role: Role, adding: boolean, except?: string): string[] => {
    if (adding && (!board.hasRoom(date, shift) || board.count(date, shift, role) >= state.need(date, shift, role).cap)) return [];
    return input.staff
      .filter((s) => s.role === role && s.id !== except && !state.shiftOn(s.id, date) && state.canAssign(s.id, date, shift))
      .sort((a, b) => Number(state.belowPeriodTarget(b.id)) - Number(state.belowPeriodTarget(a.id)) || state.regularDaysInWeek(a.id, date) - state.regularDaysInWeek(b.id, date))
      .slice(0, MAX_NAMES)
      .map((s) => s.name);
  };
  const could = (names: string[]) => (names.length ? `可以排：${names.join('、')}（不違反規則）。` : '');

  // ---- 違反規則 (hard) ----
  const violations: Finding[] = [];
  const reminders: Finding[] = [];
  for (const v of review.violations) {
    if (v.rule === 'weekDaysUnder') continue; // the weekly band is soft: shown with the week's 提醒 below
    violations.push(violationFinding(v));
  }

  function violationFinding(v: Violation): Finding {
    const message = v.message.replace(/^\d{4}-\d{2}-\d{2} /, '').replace(new RegExp(`^${escapeRe(nameOf(v.staffId))}：`), '');
    const base = { level: 'violation' as const, rule: v.rule, ruleName: RULE_NAME[v.rule], date: v.date, shift: v.shift, message };
    if (!v.staffId) return { ...base, role: v.role, fix: FIX[v.rule] ?? '', at: { date: v.date, shift: v.shift ?? 'early' } };
    const role = roleOf(v.staffId);
    const person = { staffId: v.staffId, name: nameOf(v.staffId), role };
    if (v.rule === 'periodDaysUnder') {
      const t = state.periodTarget(v.staffId) ?? 0;
      const short = t - state.regularDays(v.staffId);
      const days = role ? openDays(v.staffId, role) : [];
      const fix = `整期少排 ${short} 天：再排 ${short} 天${days.length ? `，可以排在 ${days.map((d) => `${md(d.date)} ${SHIFT_NAME[d.shift]}`).join('、')}（人手較缺、不違反規則）` : ''}；或從多排的人挪過來。`;
      const first = days[0];
      return { ...base, ...person, fix, at: first ? { date: first.date, shift: first.shift, staffId: v.staffId } : { date: v.date, shift: personShift(v.staffId), staffId: v.staffId } };
    }
    const shift = v.shift ?? personShift(v.staffId);
    const subs = v.shift && role && REPLACEABLE.includes(v.rule) ? candidates(v.date, v.shift, role, false, v.staffId) : [];
    return { ...base, ...person, fix: `${FIX[v.rule] ?? ''}${subs.length ? `換人${could(subs).replace('可以排：', '可以換成：')}` : ''}`, at: { date: v.date, shift, staffId: v.staffId } };
  }

  /** Days the person could still work (no hard rule broken), the shifts short of people first. */
  function openDays(staffId: string, role: Role): { date: IsoDate; shift: ShiftCode }[] {
    const out: { date: IsoDate; shift: ShiftCode; short: number }[] = [];
    for (const date of state.dates) {
      if (state.shiftOn(staffId, date)) continue;
      for (const shift of SHIFTS) {
        if (!state.canAssign(staffId, date, shift) || !board.hasRoom(date, shift) || board.count(date, shift, role) >= state.need(date, shift, role).cap) continue;
        const need = state.need(date, shift, role);
        out.push({ date, shift, short: Math.max(0, need.min - board.count(date, shift, role)) * 10 + Math.max(0, need.ideal - board.count(date, shift, role)) });
      }
    }
    return out.sort((a, b) => b.short - a.short || a.date.localeCompare(b.date)).slice(0, MAX_NAMES);
  }

  /** The row to jump to for a person-level finding: their first allowed shift. */
  function personShift(staffId: string): ShiftCode {
    return state.staffById.get(staffId)?.allowedShifts[0] ?? 'early';
  }

  // ---- 缺口 ----
  const gaps: Finding[] = review.gaps.map((g) => {
    const names = candidates(g.date, g.shift, g.role, true);
    return {
      level: 'gap',
      rule: 'gap',
      ruleName: g.role === 'pharmacist' ? '藥師最少人數' : '每班最少人數',
      date: g.date,
      shift: g.shift,
      role: g.role,
      message: `${ROLE_NAME[g.role]}差 ${g.missing} 人（最少 ${state.need(g.date, g.shift, g.role).min} 人，現在 ${board.count(g.date, g.shift, g.role)} 人）`,
      fix: names.length
        ? `${could(names)}點姓名那一列這天的空格「排上」，或從人多的日子拖過來。`
        : `沒有人能直接排上而不違反規則：從同一天另一班或人多的日子調一位${ROLE_NAME[g.role]}過來，或重新檢查休假。`,
      at: { date: g.date, shift: g.shift },
    };
  });

  // ---- 提醒 (soft rules) ----
  for (const f of review.flags) {
    if (f.kind !== 'lateThenEarly') continue;
    reminders.push({
      level: 'reminder',
      rule: 'lateThenEarly',
      ruleName: '晚班隔天接早班',
      date: f.date,
      shift: 'early',
      staffId: f.staffId,
      name: nameOf(f.staffId),
      role: roleOf(f.staffId),
      message: `${md(addDays(f.date, -1))} 晚班，隔天 ${md(f.date)} 早班`,
      fix: '把前一天的晚班改早班，或這天的早班換人。',
      at: { date: f.date, shift: 'early', staffId: f.staffId },
    });
  }

  // 每週目標 (5 less 特休／年假／國定假日): one line per person-week off target, with the reason the last
  // 自動排班 stored, or 「手動調整」 for a deviation a hand change made since.
  const below = new Set(review.flags.flatMap((f) => (f.kind === 'weekDays' ? [`${f.staffId}/${f.weekStart}`] : [])));
  const bandUnder = new Map(review.violations.filter((v) => v.rule === 'weekDaysUnder').map((v) => [`${v.staffId}/${addDays(v.date, -6)}`, v]));
  for (const n of currentWeekNotes(input, assignments, savedWeekNotes)) {
    const k = `${n.staffId}/${n.weekStart}`;
    const tooFew = n.days < n.target;
    const firstDay = Array.from({ length: 7 }, (_, i) => addDays(n.weekStart, i)).find((d) => inPeriod.has(d)) ?? n.weekStart;
    reminders.push({
      level: 'reminder',
      rule: 'weekTarget',
      ruleName: bandUnder.has(k) || below.has(k) ? '每週上班下限' : '每週目標天數',
      date: n.weekStart,
      staffId: n.staffId,
      name: n.name,
      role: roleOf(n.staffId),
      message: `第 ${n.week} 週（${md(n.weekStart)}–${md(addDays(n.weekStart, 6))}）排 ${n.days} 天／目標 ${n.target}${bandUnder.has(k) || below.has(k) ? '（低於下限）' : ''}：${n.reason}`,
      fix: tooFew ? '從多排的週挪一天過來（整期總數不變）。' : '挪一天到少排的週（整期總數不變）。',
      at: { date: firstDay, shift: personShift(n.staffId), staffId: n.staffId },
    });
  }

  // 理想人數: one line per role (a list of every shift below its ideal would bury the rest).
  for (const role of ROLES) {
    const short = state.dates.flatMap((date) => SHIFTS.filter((shift) => {
      const need = state.need(date, shift, role);
      const have = board.count(date, shift, role);
      return have >= need.min && have < need.ideal;
    }).map((shift) => ({ date, shift })));
    if (!short.length) continue;
    reminders.push({
      level: 'reminder',
      rule: 'idealShortfall',
      ruleName: '理想人數',
      date: short[0].date,
      shift: short[0].shift,
      role,
      message: `${ROLE_NAME[role]}有 ${short.length} 班達到最少、未達理想人數：${short.slice(0, 6).map((x) => `${md(x.date)} ${SHIFT_NAME[x.shift]}`).join('、')}${short.length > 6 ? '…' : ''}`,
      fix: '人手允許時再排一位（不影響整期天數的話）。',
      at: { date: short[0].date, shift: short[0].shift },
    });
  }

  // 週末公平: someone a whole weekend day or more off their share (a move of one weekend day brings them closer).
  const ctx = scoringContext(state);
  for (const role of ROLES) {
    const off = weekendShares(state, ctx).filter((w) => w.role === role && Math.abs(w.worked - w.expected) >= 1);
    if (!off.length) continue;
    const over = off.filter((w) => w.worked > w.expected).map((w) => `${nameOf(w.staffId)} 多 ${round1(w.worked - w.expected)}`);
    const under = off.filter((w) => w.worked < w.expected).map((w) => `${nameOf(w.staffId)} 少 ${round1(w.expected - w.worked)}`);
    const firstWeekend = ctx.weekendDates[0] ?? state.dates[0];
    reminders.push({
      level: 'reminder',
      rule: 'weekendFairness',
      ruleName: '週末輪流',
      date: firstWeekend,
      role,
      message: `${ROLE_NAME[role]}週末天數不平均：${[...over, ...under].join('、')} 天（依可上週末的天數比例）`,
      fix: '把多的人的一個週末日和少的人的平日對調。',
      at: { date: firstWeekend, shift: 'early' },
    });
  }

  // 早晚班平衡: people who may work both and whose early / late days differ by 2 or more (one swap evens them).
  // One line per role, so 藥師排班 / 助理排班 each see their own.
  for (const role of ROLES) {
    const uneven = shiftCounts(state).filter((b) => roleOf(b.staffId) === role && Math.abs(b.early - b.late) >= 2);
    if (!uneven.length) continue;
    reminders.push({
      level: 'reminder',
      rule: 'shiftBalance',
      ruleName: '早晚班平衡',
      date: state.dates[0],
      role,
      message: `${ROLE_NAME[role]}早晚班相差 2 天以上：${uneven.map((b) => `${nameOf(b.staffId)} 早 ${b.early}／晚 ${b.late}`).join('、')}`,
      fix: '把多的那一班的一天改成另一班（同一天換班別）。',
      at: { date: state.dates[0], shift: 'early', staffId: uneven[0].staffId },
    });
  }

  // 待核准休假: the scheduler treats pending leave as no leave; working that day becomes a conflict once approved.
  for (const l of input.leaves) {
    if (l.status !== 'pending' || !inPeriod.has(l.date)) continue;
    const shift = state.shiftOn(l.staffId, l.date);
    if (!shift) continue;
    reminders.push({
      level: 'reminder',
      rule: 'pendingLeave',
      ruleName: '休假待核准',
      date: l.date,
      shift,
      staffId: l.staffId,
      name: nameOf(l.staffId),
      role: roleOf(l.staffId),
      message: '這天有待核准的休假，卻排了班',
      fix: '先到休假管理核准或駁回；核准後這一格就是休假衝突。',
      at: { date: l.date, shift, staffId: l.staffId },
    });
  }

  const byDate = (a: Finding, b: Finding) => a.date.localeCompare(b.date) || (a.shift ?? '').localeCompare(b.shift ?? '') || (a.name ?? '').localeCompare(b.name ?? '');
  return { violations: violations.sort(byDate), gaps: gaps.sort(byDate), reminders: reminders.sort(byDate) };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Nothing to fix and nothing to look at. */
export const allPass = (t: RosterTest): boolean => !t.violations.length && !t.gaps.length && !t.reminders.length;

/** 藥師 / 助理 / 共同 (both roles together: the total-people caps of a shift). */
export type FindingGroup = Role | 'common';

/** Which block of the 測試排班 result a finding belongs to (owner 2026-12-21: 藥師 and 助理 apart). */
export const findingGroup = (f: Pick<Finding, 'role'>): FindingGroup => f.role ?? 'common';

/** The test result split into 藥師 / 助理 / 共同, each with the same three lists. */
export function splitByGroup(t: RosterTest): Record<FindingGroup, RosterTest> {
  const pick = (g: FindingGroup): RosterTest => ({
    violations: t.violations.filter((f) => findingGroup(f) === g),
    gaps: t.gaps.filter((f) => findingGroup(f) === g),
    reminders: t.reminders.filter((f) => findingGroup(f) === g),
  });
  return { pharmacist: pick('pharmacist'), assistant: pick('assistant'), common: pick('common') };
}
