import type { BindingCode, PhoneBinding, Staff } from '../domain/types';
import { sha256Hex } from '../domain/sha256';
import type { Viewer } from './auth';
import { AppError } from './errors';
import { authorityFor } from './forms';
import type { Deps } from './ports';
import { loadRules } from './rules';

// 手機綁定 for punch-clock (#42, docs/phone-binding.md). The 店長 issues a
// one-time binding code for a colleague (only its hash is stored, in
// BindingCodes); the punch-clock host checks the code and appends a request to
// PhoneBindings; the 店長 approves or rejects it here. The 店長本人's own phone
// (Rules 店長本人) is decided by the 主管, never by the 店長.

/** No 0 / O / 1 / I / L: easy to read aloud and type. */
export const BINDING_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
/** How many decided requests the page lists (most recent first). */
export const DECIDED_SHOWN = 30;

export interface PhoneBindingRow extends PhoneBinding {
  name: string;
  /** The viewer may approve or reject it (pending only). */
  canDecide: boolean;
}

export interface LiveCode {
  staffId: string;
  name: string;
  issuedAt: string;
  expiresAt: string;
}

export interface PhoneBindingView {
  /** People the viewer may issue a code for. */
  staff: { id: string; name: string }[];
  /** Codes not yet expired (never the code itself). */
  codes: LiveCode[];
  /** Waiting requests, oldest first. */
  pending: PhoneBindingRow[];
  /** Approved or rejected, most recent first (at most DECIDED_SHOWN). */
  decided: PhoneBindingRow[];
}

export interface BindingCodeIssued {
  /** "XXXX-XXXX": shown once, never stored. */
  code: string;
  staffId: string;
  name: string;
  expiresAt: string;
  view: PhoneBindingView;
}

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';

/** What is hashed: the 8 characters, upper case, without dashes or spaces. */
export function normalizeBindingCode(raw: string): string {
  return raw.replace(/[\s-]/g, '').toUpperCase();
}

/** An unbiased random code (bytes ≥ 248 are dropped so every letter is equally likely). */
function newCode(deps: Deps): string {
  if (!deps.random) throw new AppError('INTERNAL', 'No random source');
  const limit = 256 - (256 % BINDING_ALPHABET.length);
  let out = '';
  while (out.length < CODE_LENGTH) {
    for (const b of deps.random.bytes(CODE_LENGTH * 2)) {
      if (b < limit && out.length < CODE_LENGTH) out += BINDING_ALPHABET[b % BINDING_ALPHABET.length];
    }
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

const isActive = (s: Staff, today: string) => !s.endDate || s.endDate >= today;

/** Who may act for `staffId`: the 主管 for the 店長本人, the 店長 for everyone else. */
function mayAct(deps: Deps, viewer: Viewer, staffId: string): boolean {
  const who = authorityFor(loadRules(deps.repo), staffId);
  return who === 'owner' ? viewer.isOwner : viewer.isAdmin && !viewer.isOwner;
}

export function getPhoneBindings(deps: Deps, viewer: Viewer): PhoneBindingView {
  const today = deps.clock.today();
  const now = isoSeconds(deps.clock.now());
  const staff = deps.repo.listStaff();
  const nameOf = new Map(staff.map((s) => [s.id, s.name]));
  const row = (p: PhoneBinding): PhoneBindingRow => ({
    ...p,
    name: nameOf.get(p.staffId) ?? p.staffId,
    canDecide: p.status === 'pending' && mayAct(deps, viewer, p.staffId),
  });
  const all = deps.repo.listPhoneBindings();
  return {
    staff: staff.filter((s) => isActive(s, today) && mayAct(deps, viewer, s.id)).map((s) => ({ id: s.id, name: s.name })),
    codes: deps.repo
      .listBindingCodes()
      .filter((c) => c.expiresAt > now)
      .sort((a, b) => a.issuedAt.localeCompare(b.issuedAt))
      .map((c) => ({ staffId: c.staffId, name: nameOf.get(c.staffId) ?? c.staffId, issuedAt: c.issuedAt, expiresAt: c.expiresAt })),
    pending: all
      .filter((p) => p.status === 'pending')
      .sort((a, b) => a.requestedAt.localeCompare(b.requestedAt))
      .map(row),
    decided: all
      .filter((p) => p.status !== 'pending')
      .sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''))
      .slice(0, DECIDED_SHOWN)
      .map(row),
  };
}

/** Issues a code for `staffId`; it replaces any earlier code of that person. */
export function issueBindingCode(deps: Deps, viewer: Viewer, rawStaffId: string | undefined): BindingCodeIssued {
  const staffId = (rawStaffId ?? '').trim();
  const person = deps.repo.listStaff().find((s) => s.id === staffId);
  if (!person) throw new AppError('NOT_FOUND', `找不到這位同事：${staffId || '（空白）'}`);
  if (!isActive(person, deps.clock.today())) throw new AppError('INVALID_INPUT', `${person.name}已離職，不能發綁定碼`);
  if (!mayAct(deps, viewer, staffId)) {
    throw new AppError('FORBIDDEN', viewer.isOwner ? '主管只能發店長本人的綁定碼，其他同事由店長發' : '店長本人的綁定碼要由主管發');
  }
  const minutes = loadRules(deps.repo).num('綁定碼有效（分鐘）');
  const code = newCode(deps);
  const now = deps.clock.now();
  const entry: BindingCode = {
    staffId,
    codeHash: sha256Hex(normalizeBindingCode(code)),
    issuedBy: viewer.email,
    issuedAt: isoSeconds(now),
    expiresAt: isoSeconds(now + minutes * 60_000),
  };
  deps.repo.runExclusive(() => {
    const now = entry.issuedAt;
    // Drop this person's earlier codes and anything already expired.
    const kept = deps.repo.listBindingCodes().filter((c) => c.staffId !== staffId && c.expiresAt > now);
    deps.repo.replaceBindingCodes([...kept, entry]);
    deps.repo.appendAudits([
      { at: entry.issuedAt, actor: viewer.email, action: '綁定碼發出', target: staffId, detail: `${person.name}，有效到 ${entry.expiresAt}` },
    ]);
  });
  return { code, staffId, name: person.name, expiresAt: entry.expiresAt, view: getPhoneBindings(deps, viewer) };
}

/** Approves or rejects one pending request (deviceId + requestedAt). */
export function decidePhoneBinding(
  deps: Deps,
  viewer: Viewer,
  input: { deviceId?: string; requestedAt?: string; decision?: string },
): PhoneBindingView {
  const deviceId = (input.deviceId ?? '').trim();
  const requestedAt = (input.requestedAt ?? '').trim();
  if (input.decision !== 'approve' && input.decision !== 'reject') throw new AppError('INVALID_INPUT', '請選核准或退回');
  const approve = input.decision === 'approve';
  deps.repo.runExclusive(() => {
    const req = deps.repo.listPhoneBindings().find((p) => p.deviceId === deviceId && p.requestedAt === requestedAt);
    if (!req) throw new AppError('NOT_FOUND', '找不到這筆綁定申請');
    if (req.status !== 'pending') throw new AppError('INVALID_INPUT', '這筆綁定申請已處理');
    if (!mayAct(deps, viewer, req.staffId)) {
      throw new AppError('FORBIDDEN', viewer.isOwner ? '主管只核准店長本人的手機，其他同事由店長核准' : '店長本人的手機要由主管核准');
    }
    const at = isoSeconds(deps.clock.now());
    deps.repo.updatePhoneBindings([{ ...req, status: approve ? 'approved' : 'rejected', decidedBy: viewer.email, decidedAt: at }]);
    const name = deps.repo.listStaff().find((s) => s.id === req.staffId)?.name ?? req.staffId;
    deps.repo.appendAudits([
      {
        at,
        actor: viewer.email,
        action: approve ? '手機綁定核准' : '手機綁定退回',
        target: req.staffId,
        detail: `${name}：${req.description || '（無說明）'}（裝置 ${deviceId}，申請 ${requestedAt}）`,
      },
    ]);
  });
  return getPhoneBindings(deps, viewer);
}
