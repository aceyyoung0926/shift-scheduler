import type { AttendanceForm, LeaveForm, Reviewer, ShiftCode } from '../domain/types';
import { accountEmails } from './auth';
import { authorityFor, DECISION_LABEL, managerStaffId } from './forms';
import type { Deps, ShiftTime } from './ports';
import type { Rules } from './rules';

// What the printed forms (V8) need beyond the form itself: the 電子簽核紀錄
// that replaces the paper signature boxes, and (請假單) the 自…至… times.

/** Which signature box of the paper form an entry goes in. */
export type SignOffLevel = 'applicant' | 'manager' | 'owner';

/** One line of the 電子簽核紀錄: 角色、姓名、時間、動作. */
export interface SignOff {
  level: SignOffLevel;
  /** 申請人 / 店長 / 主管. */
  role: string;
  /** Person's name ('' when unknown, e.g. Rules 主管姓名 blank). */
  name: string;
  /** ISO 8601 time. */
  at: string;
  action: string;
  /** Reason given when returning, rejecting or voiding. */
  note?: string;
}

/** Who is who, to turn the emails stored on a form into 角色 + 姓名. */
export interface SignOffNames {
  managerEmail: string;
  ownerEmail: string;
  /** The 店長本人's Staff id (Rules), '' when unset. */
  managerStaffId: string;
  /** Rules 主管姓名 ('' = print the role only). */
  ownerName: string;
  /** Staff id → name. */
  staff: Map<string, string>;
  /** Lower-cased email → Staff name. */
  byEmail: Map<string, string>;
  /** The email that filled in form `id` for a colleague, from the AuditLog ('' = no such row). Read only when asked. */
  proxyActor: (id: string) => string;
}

/** AuditLog actions of a 代填. */
const PROXY_ACTIONS = ['請假單代填', '出勤異常代填'];

export function signOffNames(deps: Deps, rules: Rules): SignOffNames {
  const { manager, owner } = accountEmails(deps.repo.getRules());
  const list = deps.repo.listStaff();
  return {
    managerEmail: manager,
    ownerEmail: owner,
    managerStaffId: managerStaffId(rules),
    ownerName: rules.text('主管姓名').trim(),
    staff: new Map(list.map((s) => [s.id, s.name])),
    byEmail: new Map(list.filter((s) => s.email).map((s) => [s.email.trim().toLowerCase(), s.name])),
    proxyActor: (id) => deps.repo.listAuditsOf([id]).find((a) => PROXY_ACTIONS.includes(a.action))?.actor ?? '',
  };
}

/** The fields of a form (請假單 or 出勤異常) that tell who filled it in. */
type ProxyForm = Pick<AttendanceForm, 'id' | 'proxy' | 'submittedAt' | 'decidedAt' | 'decidedBy'> &
  Partial<Pick<LeaveForm, 'managerApprovedAt' | 'managerApprovedBy' | 'splitFrom'>>;

/**
 * Who filled in a 代填 form: the 店長 or the 主管 (undefined = not a 代填, or not known: shown as 由店長代填, as before).
 * No column says so. A 代填 is approved the moment it is filed, so whoever approved it at 送出時間 filled it in; a form
 * that skips that approval (店長本人) or has been handled since is looked up in the AuditLog.
 */
export function proxyFiler(n: SignOffNames, f: ProxyForm): Reviewer | undefined {
  if (!f.proxy) return undefined;
  const email =
    f.managerApprovedAt === f.submittedAt
      ? f.managerApprovedBy
      : f.decidedAt === f.submittedAt
        ? f.decidedBy
        : n.proxyActor(f.splitFrom || f.id);
  const e = (email ?? '').trim().toLowerCase();
  if (e && e === n.ownerEmail) return 'owner';
  return e && e === n.managerEmail ? 'manager' : undefined;
}

/** 由主管代填 / 由店長代填 ('manager' or not known). */
export const proxyLabel = (by: Reviewer | undefined): string => `由${by === 'owner' ? '主管' : '店長'}代填`;

/** 角色 + 姓名 of whoever acted with `email`. */
function who(n: SignOffNames, email: string | null): { role: string; name: string } {
  const e = (email ?? '').trim().toLowerCase();
  if (e && e === n.ownerEmail) return { role: '主管', name: n.ownerName };
  if (e && e === n.managerEmail) return { role: '店長', name: n.staff.get(n.managerStaffId) ?? '' };
  return { role: '', name: n.byEmail.get(e) ?? e };
}

const isOwnerEmail = (n: SignOffNames, email: string | null) => !!email && email.trim().toLowerCase() === n.ownerEmail;

/** The applicant's box: 送出申請, or 由店長代填 / 由主管代填. */
function applicantLine(n: SignOffNames, f: ProxyForm & { staffId: string }): SignOff {
  return {
    level: 'applicant',
    role: '申請人',
    name: n.staff.get(f.staffId) ?? f.staffId,
    at: f.submittedAt,
    action: f.proxy ? proxyLabel(proxyFiler(n, f)) : '送出申請',
  };
}

/** The 店長本人's own form skips the 店長's box. */
function selfLine(n: SignOffNames, f: { staffId: string; submittedAt: string }): SignOff {
  return { level: 'manager', role: '店長', name: n.staff.get(f.staffId) ?? '', at: f.submittedAt, action: '本人申請，直送主管' };
}

const OUTCOME: Partial<Record<LeaveForm['status'], string>> = {
  returned: DECISION_LABEL.return,
  rejected: DECISION_LABEL.reject,
  voided: '作廢',
};

/**
 * 請假單 sign-offs in order: applicant; the 店長's level (核准 / 代填, by the
 * 店長 or the 主管 standing in, or 本人申請 for the 店長本人); the 主管's
 * 核准 (latest); then how it ended when it was returned, rejected, voided
 * or withdrawn.
 */
export function leaveTrail(f: LeaveForm, n: SignOffNames, rules: Rules): SignOff[] {
  const out: SignOff[] = [applicantLine(n, f)];
  const selfForm = authorityFor(rules, f.staffId) === 'owner';
  if (f.managerApprovedAt) {
    out.push({ level: 'manager', ...who(n, f.managerApprovedBy), at: f.managerApprovedAt, action: f.proxy ? '代填・核准' : '核准' });
  } else if (selfForm) {
    out.push(selfLine(n, f));
  }
  if (f.ownerApprovedAt) out.push({ level: 'owner', ...who(n, f.ownerApprovedBy), at: f.ownerApprovedAt, action: '核准' });
  const ended = OUTCOME[f.status];
  if (ended && f.decidedAt) {
    // The 主管 acts at the 店長's level too; it is the 主管's box only once the 店長's level is passed.
    const ownerLevel = isOwnerEmail(n, f.decidedBy) && (!!f.managerApprovedAt || selfForm);
    out.push({
      level: ownerLevel ? 'owner' : 'manager',
      ...who(n, f.decidedBy),
      at: f.decidedAt,
      action: f.status === 'voided' ? (f.splitFrom ? '取消請假（拆單）' : '取消請假') : ended,
      ...(f.note ? { note: f.note } : {}),
    });
  }
  if (f.status === 'withdrawn') out.push({ ...applicantLine(n, f), at: f.updatedAt, action: '撤回' });
  return out;
}

/**
 * 出勤異常 sign-offs: applicant; the one decision, in the box of whoever made it
 * (店長 or 主管; the 主管 for the 店長本人's own form), 代填 counting as approved; withdrawn last.
 */
export function attendanceTrail(f: AttendanceForm, n: SignOffNames, rules: Rules): SignOff[] {
  const out: SignOff[] = [applicantLine(n, f)];
  const selfForm = authorityFor(rules, f.staffId) === 'owner';
  if (selfForm) out.push(selfLine(n, f));
  const action = f.status === 'approved' ? (f.proxy ? '代填・核准' : '核准') : OUTCOME[f.status];
  if (action && f.decidedAt) {
    out.push({
      level: isOwnerEmail(n, f.decidedBy) ? 'owner' : 'manager',
      ...who(n, f.decidedBy),
      at: f.decidedAt,
      action,
      ...(f.note && f.status !== 'approved' ? { note: f.note } : {}),
    });
  }
  if (f.status === 'withdrawn') out.push({ ...applicantLine(n, f), at: f.updatedAt, action: '撤回' });
  return out;
}

/**
 * 請假 自…至… ("HH:MM"): the start of the first day's earliest shift to the
 * end of the last day's latest one in the person's 時段組; partial hours as filled in.
 */
export function leaveSpan(f: Pick<LeaveForm, 'days' | 'from' | 'to'>, times: Record<ShiftCode, ShiftTime>): { from: string; to: string } {
  if (f.from && f.to) return { from: f.from, to: f.to };
  const first = f.days[0]?.shifts ?? [];
  const last = f.days[f.days.length - 1]?.shifts ?? [];
  const from = first.map((s) => times[s].start).sort()[0] ?? '';
  const to = last.map((s) => times[s].end).sort().pop() ?? '';
  return { from, to };
}
