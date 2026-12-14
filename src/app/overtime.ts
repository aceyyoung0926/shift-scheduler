import { isIsoDate, weekdayIndex } from '../domain/dates';
import { totalCapOn } from '../scheduler/days';
import {
  BLOCKING_LEAVE_STATUSES,
  isRostered,
  type IsoDate,
  type OvertimeSignup,
  type Role,
  type ShiftCode,
  type SpecialDay,
} from '../domain/types';
import type { Viewer } from './auth';
import { AppError } from './errors';
import { currentWindow, managedWindow, type RegistrationWindow } from './leave';
import type { Deps } from './ports';
import { lateShiftCap, loadRules, weekendShiftCaps } from './rules';
import { requireVisibleDate } from './visibility';

// Overtime sign-up (plan §4.3): on overtime days (SpecialDays 類型 = 加班日)
// nobody is scheduled automatically; colleagues sign up for the 早班, the 晚班
// or both shifts of the day (their 可上班別 does not matter) in the
// same window as leave registration, first come first served, up to the
// day's places per shift (any role: overtime days have no minimum and no
// pharmacist/assistant requirement). The scheduler places exactly the sign-ups.

/** Places per shift when the SpecialDays row leaves it blank (the plan's 1 pharmacist + 2 assistants, now any role). */
export const DEFAULT_OVERTIME_QUOTA = 3;

const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** Active sign-ups of a period. */
export function activeOvertime(deps: Deps, w: Pick<RegistrationWindow, 'periodId' | 'startDate' | 'endDate'>): OvertimeSignup[] {
  const out = new Set(deps.repo.listStaff().filter((s) => !isRostered(s)).map((s) => s.id));
  return deps.repo
    .listOvertime(w.startDate, w.endDate)
    .filter((o) => o.periodId === w.periodId && o.status === 'active' && !out.has(o.staffId));
}

export interface OvertimeEntry {
  name: string;
  role: Role;
  shift: ShiftCode;
  /** Server receipt time, ISO 8601. */
  submittedAt: string;
  isMe: boolean;
}

/** Who signed up for an overtime day of the period being registered, first come first. */
export function getDayOvertime(deps: Deps, viewer: Viewer, date: string | undefined): OvertimeEntry[] {
  const window = currentWindow(deps);
  if (!date || !isIsoDate(date) || date < window.startDate || date > window.endDate) {
    throw new AppError('INVALID_DATE', '日期不在這一期');
  }
  requireVisibleDate(deps, viewer, date, 'leave');
  const staff = new Map(deps.repo.listStaff().map((s) => [s.id, s]));
  return activeOvertime(deps, window)
    .filter((o) => o.date === date)
    .sort((a, b) => a.submittedAt.localeCompare(b.submittedAt))
    .map((o) => ({
      name: staff.get(o.staffId)?.name ?? o.staffId,
      role: staff.get(o.staffId)?.role ?? 'assistant',
      shift: o.shift,
      submittedAt: o.submittedAt,
      isMe: o.staffId === viewer.staffId,
    }));
}

function requireStaff(viewer: Viewer): string {
  if (!viewer.staffId) throw new AppError('FORBIDDEN', '只有同事可以報名或取消加班');
  return viewer.staffId;
}

function overtimeDay(deps: Deps, date: IsoDate): SpecialDay | undefined {
  return deps.repo.listSpecialDays(date, date).find((d) => d.kind === 'overtime');
}

/**
 * Signs the colleague up for one shift of an overtime day. Serialized under
 * the write lock so the quota is first come, first served. Either shift or
 * both of the day (one sign-up per shift; 可上班別 is ignored), never on a day
 * they took leave. A full shift is refused (FULL), unlike the manager's 預排休.
 */
export function signupOvertime(deps: Deps, viewer: Viewer, date: string | undefined, shift: string | undefined): OvertimeSignup {
  const me = requireStaff(viewer);
  return deps.repo.runExclusive(() => {
    const w = currentWindow(deps);
    if (w.state !== 'open') throw new AppError('CLOSED', '現在不是報名期間');
    if (!date || !isIsoDate(date) || date < w.startDate || date > w.endDate) {
      throw new AppError('INVALID_DATE', `${date ?? ''} 不在這一期`);
    }
    requireVisibleDate(deps, viewer, date, 'leave');
    if (shift !== 'early' && shift !== 'late') throw new AppError('INVALID_INPUT', '班別要是 early 或 late');
    const day = overtimeDay(deps, date);
    if (!day) throw new AppError('INVALID_DATE', `${md(date)} 不是加班日`);
    const person = deps.repo.listStaff().find((s) => s.id === me);
    if (!person) throw new AppError('NOT_FOUND', '名單上沒有這個人');
    if (!isRostered(person)) throw new AppError('FORBIDDEN', '這個帳號不參與排班，不能報名加班');
    const quota = day.overtimeQuota;
    if (quota <= 0) throw new AppError('FORBIDDEN', `${md(date)} 沒有加班名額`);

    const active = activeOvertime(deps, w);
    if (active.some((o) => o.staffId === me && o.date === date && o.shift === shift)) {
      throw new AppError('ALREADY', `${md(date)} ${SHIFT_NAME[shift]}已經報名過了`);
    }
    const onLeave = deps.repo
      .listLeaves(date, date)
      .some((l) => l.periodId === w.periodId && l.staffId === me && BLOCKING_LEAVE_STATUSES.includes(l.status));
    if (onLeave) throw new AppError('INVALID_INPUT', `${md(date)} 已登記休假`);
    const taken = active.filter((o) => o.date === date && o.shift === shift).length;
    if (taken >= quota) throw new AppError('FULL', `${md(date)} ${SHIFT_NAME[shift]}已額滿`);
    // 晚班人數上限 / 週末早／晚班人數上限: everyone on that shift counts, sign-ups and anyone already on the roster that day.
    {
      const rules = loadRules(deps.repo);
      const weekend = weekendShiftCaps(rules);
      const cap = totalCapOn({ late: lateShiftCap(rules), weekendEarly: weekend.early, weekendLate: weekend.late }, date, shift);
      if (cap) {
        const onShift = new Set(active.filter((o) => o.date === date && o.shift === shift).map((o) => o.staffId));
        const rostered = new Set(deps.repo.listStaff().filter(isRostered).map((s) => s.id));
        for (const e of deps.repo.listRoster(date, date)) if (e.shift === shift && rostered.has(e.staffId)) onShift.add(e.staffId);
        if (onShift.size >= cap) {
          const day = weekdayIndex(date) >= 5 ? (weekdayIndex(date) === 5 ? '週六' : '週日') : '';
          throw new AppError('FULL', `${md(date)} ${day}${SHIFT_NAME[shift]}已達人數上限 ${cap} 人`);
        }
      }
    }

    const now = deps.clock.now();
    const signup: OvertimeSignup = {
      id: `${w.periodId}-${me}-${date}-${shift}-${now}`,
      periodId: w.periodId,
      staffId: me,
      date,
      shift,
      status: 'active',
      submittedAt: isoSeconds(now),
      cancelledAt: null,
    };
    deps.repo.addOvertime([signup]);
    deps.repo.appendAudits([
      { at: signup.submittedAt, actor: viewer.email, action: '報名加班', target: `${me} ${date}`, detail: SHIFT_NAME[shift] },
    ]);
    return signup;
  });
}

/**
 * Cancels the colleague's own sign-up while the window is open; the place
 * frees at once. Uses the most recently opened window, so after the deadline
 * the answer is "closed" rather than "not found".
 */
export function cancelOvertime(deps: Deps, viewer: Viewer, signupId: string | undefined): OvertimeSignup {
  const me = requireStaff(viewer);
  return deps.repo.runExclusive(() => {
    const w = managedWindow(deps);
    const signup = activeOvertime(deps, w).find((o) => o.id === signupId && o.staffId === me);
    if (!signup) throw new AppError('NOT_FOUND', '找不到這筆加班報名');
    if (w.state !== 'open') throw new AppError('CLOSED', '現在不是報名期間');
    const now = isoSeconds(deps.clock.now());
    const next: OvertimeSignup = { ...signup, status: 'cancelled', cancelledAt: now };
    deps.repo.updateOvertime([next]);
    deps.repo.appendAudits([
      { at: now, actor: viewer.email, action: '取消加班', target: `${me} ${signup.date}`, detail: `${SHIFT_NAME[signup.shift]} ${signup.id}` },
    ]);
    return next;
  });
}
