import { isIsoDate } from '../domain/dates';
import { OFF_NAME, refuseShiftOff } from '../domain/shiftOff';
import { BLOCKING_LEAVE_STATUSES, isRostered, type IsoDate, type ShiftCode, type ShiftUnavailability } from '../domain/types';
import type { Viewer } from './auth';
import { AppError } from './errors';
import { currentWindow, managedWindow, type BatchResult, type RegistrationWindow } from './leave';
import type { AuditEntry, Deps } from './ports';
import { loadRules, shiftOffCaps } from './rules';
import { SHIFT_OFF_ADDED, SHIFT_OFF_REMOVED, ShiftOffMarks, markTarget, selfChosenDays } from './shiftOffMarks';
import { activeOvertime } from './overtime';
import { requireVisibleDate } from './visibility';

// A colleague's own 休早班 / 休晚班 (see domain/shiftOff.ts): effective at once, no approval. Everything is
// read and judged under the write lock, and only the person's own rows are appended / removed: the
// period's other rows are never rewritten from here.

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const MAX_DAYS = 42;

function requireStaff(viewer: Viewer): string {
  if (!viewer.staffId) throw new AppError('FORBIDDEN', '只有同事可以登記或取消自己的休早班、休晚班');
  return viewer.staffId;
}

function parseShift(raw: string | undefined): ShiftCode {
  if (raw === 'early' || raw === 'late') return raw;
  throw new AppError('INVALID_INPUT', '班別要是 early 或 late');
}

const loadMarks = (deps: Deps, w: RegistrationWindow) => {
  const leaves = deps.repo
    .listLeaves(w.startDate, w.endDate)
    .filter((l) => l.periodId === w.periodId && BLOCKING_LEAVE_STATUSES.includes(l.status));
  const rows = deps.repo.listUnavailability(w.startDate, w.endDate).filter((u) => u.periodId === w.periodId);
  return { leaves, marks: new ShiftOffMarks(rows, leaves, deps.repo.listStaff()) };
};

const inWindow = (w: RegistrationWindow, date: string) => isIsoDate(date) && date >= w.startDate && date <= w.endDate;

/** Runs `op` per day; an expected refusal affects only that day. */
function each(dates: string[], op: (date: IsoDate) => void): BatchResult[] {
  return dates.map((date) => {
    try {
      op(date);
      return { date, ok: true };
    } catch (err) {
      if (err instanceof AppError) return { date, ok: false, code: err.code, message: err.message };
      throw err;
    }
  });
}

/** Registers several days of 休早班 (`off` = early) or 休晚班 (late) for the signed-in colleague, earliest first. */
export function registerShiftOffs(deps: Deps, viewer: Viewer, dates: string[], rawOff: string | undefined): BatchResult[] {
  const me = requireStaff(viewer);
  const off = parseShift(rawOff);
  const unique = [...new Set(dates)].sort();
  if (!unique.length) throw new AppError('INVALID_INPUT', '請先選擇日期');
  if (unique.length > MAX_DAYS) throw new AppError('INVALID_INPUT', `一次最多登記 ${MAX_DAYS} 天`);
  return deps.repo.runExclusive(() => {
    const rules = loadRules(deps.repo);
    const w = currentWindow(deps, rules);
    if (w.state !== 'open') throw new AppError('CLOSED', '現在不是登記期間');
    const person = deps.repo.listStaff().find((s) => s.id === me);
    if (!person) throw new AppError('NOT_FOUND', '名單上沒有這個人');
    if (!isRostered(person)) throw new AppError('FORBIDDEN', '這個帳號不參與排班，不用選休早班、休晚班');
    const { leaves, marks } = loadMarks(deps, w);
    const caps = shiftOffCaps(rules);
    const specials = new Map(deps.repo.listSpecialDays(w.startDate, w.endDate).map((d) => [d.date, d]));
    const overtime = new Set(activeOvertime(deps, w).filter((o) => o.staffId === me).map((o) => o.date));
    const at = isoSeconds(deps.clock.now());
    const added: ShiftUnavailability[] = [];
    const audits: AuditEntry[] = [];

    const results = each(unique, (date) => {
      if (!inWindow(w, date)) throw new AppError('INVALID_DATE', `${date} 不在這一期`);
      requireVisibleDate(deps, viewer, date, 'leave');
      const refusal = refuseShiftOff({
        date,
        off,
        allowedShifts: person.allowedShifts,
        special: specials.get(date) ?? null,
        onLeave: leaves.some((l) => l.staffId === me && l.date === date),
        marked: marks.of(me, date),
        overtime: overtime.has(date),
        used: marks.used(me),
        cap: caps.perPeriod,
        taken: marks.taken(person.role, date, off),
        dayCap: caps.perDay[person.role],
      });
      if (refusal) throw new AppError(refusal.code, refusal.message);
      marks.add(me, date, off);
      added.push({ periodId: w.periodId, staffId: me, date, shift: off });
      audits.push({ at, actor: viewer.email, action: SHIFT_OFF_ADDED, target: markTarget(me, date), detail: OFF_NAME[off] });
    });
    if (added.length) {
      deps.repo.addUnavailability(added);
      deps.repo.appendAudits(audits);
    }
    return results;
  });
}

/**
 * Takes back the colleague's own choices. `items` = "YYYY-MM-DD:early|late", the mark as the page showed
 * it, so a day changed by someone else meanwhile is refused instead of cancelled blindly. Uses the most
 * recently opened window: after the deadline the answer is "closed".
 */
export function cancelShiftOffs(deps: Deps, viewer: Viewer, items: string[]): BatchResult[] {
  const me = requireStaff(viewer);
  const wanted = new Map(
    items.map((x) => {
      const [date, shift] = x.split(':');
      return [date, parseShift(shift)] as const;
    }),
  );
  if (!wanted.size) throw new AppError('INVALID_INPUT', '請先選擇要取消的日期');
  return deps.repo.runExclusive(() => {
    const w = managedWindow(deps);
    if (w.state !== 'open') throw new AppError('CLOSED', '現在不是登記期間');
    const { marks } = loadMarks(deps, w);
    const dates = [...wanted.keys()].sort();
    const own = selfChosenDays(deps, me, dates.filter((d) => marks.of(me, d).length), marks);
    const at = isoSeconds(deps.clock.now());
    const removed: ShiftUnavailability[] = [];
    const audits: AuditEntry[] = [];
    const results = each(dates, (date) => {
      const off = wanted.get(date)!;
      const now = marks.of(me, date);
      if (!inWindow(w, date) || !now.includes(off)) throw new AppError('NOT_FOUND', `${md(date)} 找不到${OFF_NAME[off]}的登記`);
      if (!own.has(date)) throw new AppError('FORBIDDEN', `${md(date)} 的${OFF_NAME[off]}不是你自己選的，要取消請找店長`);
      marks.remove(me, date);
      removed.push({ periodId: w.periodId, staffId: me, date, shift: off });
      audits.push({ at, actor: viewer.email, action: SHIFT_OFF_REMOVED, target: markTarget(me, date), detail: OFF_NAME[off] });
    });
    if (removed.length) {
      deps.repo.removeUnavailability(removed);
      deps.repo.appendAudits(audits);
    }
    return results;
  });
}
