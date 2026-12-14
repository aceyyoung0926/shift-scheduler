import type { BindingDecision, BindingRequest, BindingRequestKind, BindingRequestStatus } from '../domain/types';
import { OWNER_APPROVER_RULE, type Viewer } from './auth';
import { AppError } from './errors';
import type { Deps } from './ports';

// 手機核准 (docs/binding-approval.md): the punch-clock host writes pending phone
// requests to the BindingRequests tab; an approver decides here and the decision
// is appended to BindingDecisions, which the host reads back. The tabs carry no
// photo and no PIN. Who may decide mirrors the host's own rules (it checks them
// again): a first phone by anyone on Rules 手機核准人 except for their own phone,
// a change of phone by the 主管 only.

/** How many decided requests the page lists (most recent first). */
export const DECIDED_SHOWN = 30;

export interface ApprovalRow {
  id: string;
  staffId: string;
  name: string;
  requestedAt: string;
  kind: BindingRequestKind;
  device: string;
  checkCode: string;
  status: BindingRequestStatus;
  /** Who decided (a name when the id is a Staff row, else the id). */
  decidedBy: string | null;
  decidedAt: string | null;
  /** The viewer may approve or reject it now. */
  canDecide: boolean;
  /** A decision is already written; the host has not applied it yet. */
  sent: boolean;
}

export interface BindingApprovalView {
  /** Waiting requests, oldest first (including ones whose decision was just sent). */
  pending: ApprovalRow[];
  /** Approved or rejected, most recent first (at most DECIDED_SHOWN). */
  decided: ApprovalRow[];
}

const isoMs = (ms: number) => new Date(ms).toISOString();
const keyOf = (id: string, requestedAt: string) => `${id}\u0000${requestedAt}`;

/** The approver id of a viewer allowed to decide; refuses everybody else. */
export function requireApprover(viewer: Viewer): string {
  if (!viewer.approverId) {
    throw new AppError('FORBIDDEN', '只有手機核准人可以處理打卡手機（核准人由主管在 Rules 設定）');
  }
  return viewer.approverId;
}

/** Why `approverId` may not decide `request` (null = may), mirroring the host's rules. */
function refusal(viewer: Viewer, approverId: string, request: BindingRequest): string | null {
  if (request.kind === 'change' && !viewer.isOwner) return '換手機只有主管可以核准';
  if (request.kind === 'first' && request.staffId === approverId) return '不能核准自己的第一支手機，請另一位核准人處理';
  return null;
}

export function getBindingApprovals(deps: Deps, viewer: Viewer): BindingApprovalView {
  const approverId = requireApprover(viewer);
  const nameOf = new Map(deps.repo.listStaff().map((s) => [s.id, s.name]));
  const sentKeys = new Set(deps.repo.listBindingDecisions().map((d) => keyOf(d.id, d.requestedAt)));
  const row = (r: BindingRequest): ApprovalRow => {
    const sent = r.status === 'pending' && sentKeys.has(keyOf(r.id, r.requestedAt));
    return {
      id: r.id,
      staffId: r.staffId,
      name: r.staffName || nameOf.get(r.staffId) || r.staffId,
      requestedAt: r.requestedAt,
      kind: r.kind,
      device: r.device,
      checkCode: r.checkCode,
      status: r.status,
      decidedBy: r.decidedBy ? (nameOf.get(r.decidedBy) ?? r.decidedBy) : null,
      decidedAt: r.decidedAt,
      sent,
      canDecide: r.status === 'pending' && !sent && refusal(viewer, approverId, r) === null,
    };
  };
  const all = deps.repo.listBindingRequests();
  return {
    pending: all
      .filter((r) => r.status === 'pending')
      .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt))
      .map(row),
    decided: all
      .filter((r) => r.status === 'approved' || r.status === 'rejected')
      .sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''))
      .slice(0, DECIDED_SHOWN)
      .map(row),
  };
}

/** Requests the viewer could decide right now (for the reminder banner); 0 for non-approvers. */
export function countApprovable(deps: Deps, viewer: Viewer): number {
  if (!viewer.approverId) return 0;
  return getBindingApprovals(deps, viewer).pending.filter((r) => r.canDecide).length;
}

/** Appends one decision for the pending request (id + requestedAt as the host wrote them). */
export function decideBindingApproval(
  deps: Deps,
  viewer: Viewer,
  input: { id?: string; requestedAt?: string; decision?: string },
): BindingApprovalView {
  const approverId = requireApprover(viewer);
  const id = (input.id ?? '').trim();
  // requestedAt is copied back exactly: the host ignores a decision whose text differs.
  const requestedAt = input.requestedAt ?? '';
  if (input.decision !== 'approve' && input.decision !== 'reject') throw new AppError('INVALID_INPUT', '請選核准或退回');
  const approve = input.decision === 'approve';
  deps.repo.runExclusive(() => {
    const request = deps.repo.listBindingRequests().find((r) => r.id === id && r.requestedAt === requestedAt);
    if (!request) throw new AppError('NOT_FOUND', '找不到這筆綁定申請，可能已被新的申請取代，請重新整理');
    if (request.status !== 'pending') throw new AppError('INVALID_INPUT', '這筆申請已處理');
    if (deps.repo.listBindingDecisions().some((d) => d.id === id && d.requestedAt === requestedAt)) {
      throw new AppError('INVALID_INPUT', '這筆申請已送出決定，等打卡主機處理');
    }
    const why = refusal(viewer, approverId, request);
    if (why) throw new AppError('FORBIDDEN', why);
    const at = isoMs(deps.clock.now());
    const decision: BindingDecision = { id, requestedAt, decision: approve ? 'approved' : 'rejected', decidedBy: approverId, decidedAt: at };
    deps.repo.appendBindingDecisions([decision]);
    deps.repo.appendAudits([
      {
        at,
        actor: viewer.email,
        action: approve ? '手機核准' : '手機退回',
        target: request.staffId,
        detail: `${request.staffName}（${request.kind === 'change' ? '換手機' : '第一支手機'}，${request.device}，申請 ${requestedAt}，編號 ${id}）`,
      },
    ]);
  });
  return getBindingApprovals(deps, viewer);
}

// ---- 已綁定手機 / 移除綁定 (docs/binding-approval.md) ----
// The host writes the approved, non-retired phones to BoundDevices; a removal is a row
// appended to DeviceRevocations that the host verifies and applies (it checks the
// approver lists again). Here: any listed approver may remove a phone, except that a
// phone of the 主管 (Rules 主管打卡 id) only the 主管 may remove, like a change of phone.

export interface BoundDeviceRow {
  deviceId: string;
  staffId: string;
  name: string;
  deviceSummary: string;
  boundAt: string;
  /** Who approved it (a name when the id is a Staff row, 主管 for the 主管打卡 id, else the id). */
  approvedBy: string;
  unlimited: boolean;
  /** A removal is already written; the host has not applied it yet (the row is still in BoundDevices). */
  removing: boolean;
  /** The viewer may remove it now. */
  canRemove: boolean;
}

export interface BoundDevicesView {
  devices: BoundDeviceRow[];
}

/** Why the viewer may not remove a phone of `staffId` (null = may). */
function revokeRefusal(deps: Deps, viewer: Viewer, staffId: string): string | null {
  const ownerId = (deps.repo.getRules()[OWNER_APPROVER_RULE] ?? '').trim();
  if (ownerId && staffId === ownerId && !viewer.isOwner) return '主管的手機只有主管可以移除';
  return null;
}

/** Revocations whose phone is still listed: the removal was asked for but the host has not applied it. */
function pendingRevocations(deps: Deps, devices: { deviceId: string; boundAt: string }[]): Set<string> {
  const revs = deps.repo.listDeviceRevocations();
  const out = new Set<string>();
  for (const d of devices) {
    // A phone bound again after the request (boundAt later) is not the one that was asked to go.
    if (revs.some((r) => r.deviceId === d.deviceId && r.requestedAt >= d.boundAt)) out.add(d.deviceId);
  }
  return out;
}

export function getBoundDevices(deps: Deps, viewer: Viewer): BoundDevicesView {
  requireApprover(viewer);
  const nameOf = new Map(deps.repo.listStaff().map((s) => [s.id, s.name]));
  const ownerId = (deps.repo.getRules()[OWNER_APPROVER_RULE] ?? '').trim();
  const bound = deps.repo.listBoundDevices();
  const removing = pendingRevocations(deps, bound);
  const approver = (id: string) => (id && id === ownerId ? '主管' : (nameOf.get(id) ?? id));
  return {
    devices: bound
      .map((d) => ({
        deviceId: d.deviceId,
        staffId: d.staffId,
        name: d.staffName || nameOf.get(d.staffId) || d.staffId,
        deviceSummary: d.deviceSummary,
        boundAt: d.boundAt,
        approvedBy: approver(d.approvedBy),
        unlimited: d.unlimited,
        removing: removing.has(d.deviceId),
        canRemove: !removing.has(d.deviceId) && revokeRefusal(deps, viewer, d.staffId) === null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-TW') || a.boundAt.localeCompare(b.boundAt)),
  };
}

/** Appends one revocation for a phone that is in BoundDevices (deviceId must belong to staffId). */
export function revokeBoundDevice(
  deps: Deps,
  viewer: Viewer,
  input: { deviceId?: string; staffId?: string; reason?: string },
): BoundDevicesView {
  const approverId = requireApprover(viewer);
  const deviceId = (input.deviceId ?? '').trim();
  const staffId = (input.staffId ?? '').trim();
  const reason = (input.reason ?? '').trim().slice(0, 200);
  if (!deviceId || !staffId) throw new AppError('INVALID_INPUT', '請選要移除的手機');
  deps.repo.runExclusive(() => {
    const device = deps.repo.listBoundDevices().find((d) => d.deviceId === deviceId && d.staffId === staffId);
    if (!device) throw new AppError('NOT_FOUND', '找不到這支手機，可能已被移除，請重新整理');
    const why = revokeRefusal(deps, viewer, device.staffId);
    if (why) throw new AppError('FORBIDDEN', why);
    if (pendingRevocations(deps, [device]).has(deviceId)) throw new AppError('INVALID_INPUT', '這支手機已送出移除，等打卡主機處理');
    const nowMs = deps.clock.now();
    const at = isoMs(nowMs);
    deps.repo.appendDeviceRevocations([{ id: `rev-${deviceId}-${nowMs}`, deviceId, staffId, requestedBy: approverId, requestedAt: at, reason, status: '' }]);
    deps.repo.appendAudits([
      {
        at,
        actor: viewer.email,
        action: '手機移除綁定',
        target: staffId,
        detail: `${device.staffName}（${device.deviceSummary}，綁定 ${device.boundAt}，裝置 ${deviceId}${reason ? `，原因：${reason}` : ''}）`,
      },
    ]);
  });
  return getBoundDevices(deps, viewer);
}
