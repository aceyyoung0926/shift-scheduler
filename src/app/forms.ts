import type { FormStatus, Reviewer } from '../domain/types';
import type { Viewer } from './auth';
import { AppError } from './errors';
import type { Rules } from './rules';

// The "fill in → review → record" workflow shared by v2 forms (出勤異常申請
// now, 請假單 later). A form waits for one reviewer at a time:
//   colleague submits → 待店長核准 (or 待主管核准 when it is the 店長本人's own)
//   (出勤異常申請: 待店長核准 may be decided by the 店長 or the 主管, see refuseAttendanceReview)
//   reviewer: 核准 (final) / 退回修改 (applicant fixes and resends to the same reviewer) / 駁回
//   applicant may withdraw until it is approved; after that the reviewer may edit or void it.

export const FORM_STATUS_LABEL: Record<FormStatus, string> = {
  managerPending: '待店長核准',
  ownerPending: '待主管核准',
  returned: '退回修改',
  approved: '已核准',
  rejected: '已駁回',
  withdrawn: '已撤回',
  voided: '已作廢',
};

/** 出勤異常申請: a colleague's form waits for the 店長 or the 主管 (owner 2026-12-25). The Sheet keeps 待店長核准. */
export const ATTENDANCE_STATUS_LABEL: Record<FormStatus, string> = { ...FORM_STATUS_LABEL, managerPending: '待店長或主管核准' };

export const REVIEWER_LABEL: Record<Reviewer, string> = { manager: '店長', owner: '主管' };

/** Still waiting for a decision. */
export const isPending = (s: FormStatus): boolean => s === 'managerPending' || s === 'ownerPending';

/** Counts as a filed form (blocks a duplicate); withdrawn / rejected / voided do not. */
export const isLive = (s: FormStatus): boolean => isPending(s) || s === 'returned' || s === 'approved';

/** The Staff id of the 店長 in person (Rules), whose own forms the 主管 decides. */
export function managerStaffId(rules: Rules): string {
  return rules.text('店長本人（Staff id）').trim();
}

/**
 * Who decides a form of `staffId`: the 主管 for the 店長本人, otherwise the
 * 店長. Also who may edit or void it once approved.
 */
export function authorityFor(rules: Rules, staffId: string): Reviewer {
  const own = managerStaffId(rules);
  return own && own === staffId ? 'owner' : 'manager';
}

export const pendingStatusFor = (reviewer: Reviewer): FormStatus => (reviewer === 'owner' ? 'ownerPending' : 'managerPending');

/** The reviewer a pending form waits for, or null when it waits for nobody. */
export function waitingFor(status: FormStatus): Reviewer | null {
  return status === 'managerPending' ? 'manager' : status === 'ownerPending' ? 'owner' : null;
}

/** The viewer's reviewing role: 店長, 主管, or none (a colleague). */
export function reviewerOf(viewer: Viewer): Reviewer | null {
  if (!viewer.isAdmin) return null;
  return viewer.isOwner ? 'owner' : 'manager';
}

/** Throws unless the viewer is `who`. */
export function requireReviewer(viewer: Viewer, who: Reviewer, what: string): void {
  if (reviewerOf(viewer) !== who) throw new AppError('FORBIDDEN', `這張單要由${REVIEWER_LABEL[who]}${what}`);
}

/**
 * 出勤異常申請: why the viewer may not decide, edit or void this form, or null. A colleague's: the 店長 or the 主管,
 * whoever is first. The 店長本人's: the 主管 only. Never one's own.
 */
export function refuseAttendanceReview(viewer: Viewer, rules: Rules, form: { staffId: string; status: FormStatus }): string | null {
  const me = reviewerOf(viewer);
  if (!me) return '只有店長或主管可以審核';
  const ownerOnly = waitingFor(form.status) === 'owner' || authorityFor(rules, form.staffId) === 'owner';
  if (ownerOnly && me !== 'owner') return '店長本人的單要由主管審核';
  return viewer.staffId === form.staffId ? '不能審核自己的單' : null;
}

export type Decision = 'approve' | 'return' | 'reject';

export function parseDecision(raw: string | undefined): Decision {
  if (raw === 'approve' || raw === 'return' || raw === 'reject') return raw;
  throw new AppError('INVALID_INPUT', '請選擇核准、退回或駁回');
}

export const DECISION_LABEL: Record<Decision, string> = { approve: '核准', return: '退回修改', reject: '駁回' };

/** Status after a reviewer's decision. */
export function statusAfter(decision: Decision): FormStatus {
  return decision === 'approve' ? 'approved' : decision === 'return' ? 'returned' : 'rejected';
}

/** Overdue when sent more than `hours` after the exception started (marked, never refused). */
export function isOverdue(startMs: number, submittedMs: number, hours: number): boolean {
  return submittedMs > startMs + hours * 3_600_000;
}
