import { visibleTo } from './visibility';
import type { AttendanceForm, LeaveForm, ProofFormType, ProofPhoto } from '../domain/types';
import type { Viewer } from './auth';
import { AppError } from './errors';
import { reviewerOf } from './forms';
import type { AuditEntry, Deps, PhotoStore, StoredPhoto } from './ports';
import { loadRules } from './rules';

// 證明照片 (plan §10 point 17): 0–3 photos per 出勤異常申請 or 請假單. The
// applicant may add or remove them until the 店長 approves (and again while a
// returned form is being fixed); then they are locked. Files sit in the
// owner's private Drive folder (PhotoStore) and are handed out only through
// the API: to the applicant, the 店長 and the 主管. They are deleted after the
// Rules 證明照片保存（年）; the form and the photo rows stay.

export const MAX_PROOFS = 3;

/** Base64 characters per photo: ~3 MB of bytes; the PWA sends ~1600 px JPEGs well under that. */
export const MAX_BASE64 = 4_000_000;

const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** A 代填 form stays open for photos this long after filing, so the filer can attach them. */
const PROXY_WINDOW_MS = 30 * 60_000;

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';

/** A photo as the pages list it (no bytes). */
export interface ProofInfo {
  id: string;
  uploadedAt: string;
  /** Deleted after the retention period: the form says a photo was there. */
  expired: boolean;
}

type AnyForm = (AttendanceForm | LeaveForm) & { managerApprovedAt?: string | null };

/** The applicant may still change the photos: nobody approved it yet, or it was returned for fixing. */
export function proofsOpen(type: ProofFormType, form: AnyForm): boolean {
  if (form.status === 'returned') return true;
  const pending = form.status === 'managerPending' || form.status === 'ownerPending';
  return type === 'leave' ? pending && !form.managerApprovedAt : pending;
}

/**
 * Whether `viewer` may add or remove photos of `form` now: the applicant (or
 * the 店長 / 主管) while it is open, and the 店長 / 主管 for a 代填 form during
 * the first 30 minutes after filing (it is approved at once).
 */
export function canAttachProof(viewer: Viewer, type: ProofFormType, form: AnyForm, nowMs: number): boolean {
  const reviewer = !!reviewerOf(viewer);
  if (proofsOpen(type, form)) return viewer.staffId === form.staffId || reviewer;
  return reviewer && form.proxy && Date.parse(form.submittedAt) + PROXY_WINDOW_MS > nowMs;
}

const lockedText = (type: ProofFormType) => `${type === 'leave' ? '店長' : ''}核准後照片就鎖住了，不能再補傳或刪除`;

const live = (p: ProofPhoto) => !p.deletedAt;

/** Photos by form id (removed ones left out, expired ones kept as such), oldest first. */
export function proofsByForm(deps: Deps): Map<string, ProofInfo[]> {
  const out = new Map<string, ProofInfo[]>();
  const rows = deps.repo
    .listProofs()
    .filter((p) => p.deletedReason !== 'removed')
    .sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt));
  for (const p of rows) {
    out.set(p.formId, [...(out.get(p.formId) ?? []), { id: p.id, uploadedAt: p.uploadedAt, expired: !!p.deletedAt }]);
  }
  return out;
}

function store(deps: Deps): PhotoStore {
  if (!deps.photos) throw new AppError('INTERNAL', '照片儲存空間沒有設定');
  return deps.photos;
}

/** The checked bytes of an uploaded photo. */
export function checkPhoto(input: { mimeType?: string; data?: string }): StoredPhoto {
  const mimeType = (input.mimeType ?? '').trim();
  const base64 = (input.data ?? '').trim();
  if (!TYPES.includes(mimeType)) throw new AppError('INVALID_INPUT', '只能上傳照片（JPEG、PNG、WebP）');
  if (!base64 || !/^[A-Za-z0-9+/]+=*$/.test(base64)) throw new AppError('INVALID_INPUT', '照片內容不對');
  if (base64.length > MAX_BASE64) throw new AppError('INVALID_INPUT', '照片太大，請重新選擇');
  return { mimeType, base64 };
}

/** Saves the file in the private folder and adds its ProofPhotos row. */
export function storePhoto(deps: Deps, viewer: Viewer, of: Pick<ProofPhoto, 'id' | 'formType' | 'formId' | 'staffId'>, photo: StoredPhoto): ProofPhoto {
  const ext = photo.mimeType === 'image/png' ? 'png' : photo.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const row: ProofPhoto = {
    ...of,
    fileId: store(deps).save(`${of.id}.${ext}`, photo),
    uploadedAt: isoSeconds(deps.clock.now()),
    uploadedBy: viewer.email,
    deletedAt: null,
    deletedReason: null,
  };
  deps.repo.addProofs([row]);
  return row;
}

function findForm(deps: Deps, type: ProofFormType, id: string | undefined): AnyForm {
  if (type !== 'attendance' && type !== 'leave') throw new AppError('INVALID_INPUT', '表單類型不對');
  if (!id) throw new AppError('INVALID_INPUT', '缺少表單 id');
  const all: AnyForm[] =
    type === 'attendance' ? deps.repo.listAttendance('0000-01-01', '9999-12-31') : deps.repo.listLeaveForms('0000-01-01', '9999-12-31');
  const form = all.find((f) => f.id === id);
  if (!form) throw new AppError('NOT_FOUND', '找不到這張單');
  return form;
}

/** Keeps the form's 證明文件 mark in step with its photos. */
function markForm(deps: Deps, type: ProofFormType, form: AnyForm, hasProof: boolean, now: string): void {
  if (form.hasProof === hasProof) return;
  if (type === 'attendance') deps.repo.updateAttendance([{ ...(form as AttendanceForm), hasProof, updatedAt: now }]);
  else deps.repo.updateLeaveForms([{ ...(form as LeaveForm), hasProof, updatedAt: now }]);
}

const LABEL: Record<ProofPhoto['formType'], string> = { attendance: '出勤異常', leave: '請假單', issue: '問題回報' };

function audit(at: string, actor: string, action: string, p: ProofPhoto): AuditEntry {
  return { at, actor, action, target: p.formId, detail: `${p.staffId} ${LABEL[p.formType]} 照片 ${p.id}` };
}

export interface ProofInput {
  formType?: string;
  formId?: string;
  /** image/jpeg | image/png | image/webp. */
  mimeType?: string;
  /** Base64 bytes (no data: prefix). */
  data?: string;
}

/** Attaches one photo to a form. */
export function addProof(deps: Deps, viewer: Viewer, input: ProofInput): ProofInfo {
  const type = input.formType as ProofFormType;
  const photo = checkPhoto(input);
  store(deps);
  return deps.repo.runExclusive(() => {
    const form = findForm(deps, type, input.formId);
    if (!visibleTo(deps, viewer, form.date)) throw new AppError('NOT_FOUND', '找不到這張單');
    const nowMs = deps.clock.now();
    if (!canAttachProof(viewer, type, form, nowMs)) {
      if (viewer.staffId !== form.staffId && !reviewerOf(viewer)) throw new AppError('FORBIDDEN', '只能替自己的單附照片');
      throw new AppError('INVALID_INPUT', lockedText(type));
    }
    const rows = deps.repo.listProofs().filter((p) => p.formId === form.id);
    if (rows.filter(live).length >= MAX_PROOFS) throw new AppError('INVALID_INPUT', `每張單最多 ${MAX_PROOFS} 張照片`);
    const now = isoSeconds(nowMs);
    // Sequence number among this form's photos (removed ones included): unique even within one millisecond.
    const id = `pf-${form.id}-${nowMs}-${rows.length + 1}`;
    const row = storePhoto(deps, viewer, { id, formType: type, formId: form.id, staffId: form.staffId }, photo);
    markForm(deps, type, form, true, now);
    deps.repo.appendAudits([audit(now, viewer.email, '證明照片上傳', row)]);
    return { id, uploadedAt: now, expired: false };
  });
}

/** Takes a photo off a form that is still open (the file is deleted). */
export function removeProof(deps: Deps, viewer: Viewer, proofId: string | undefined): void {
  const photos = store(deps);
  deps.repo.runExclusive(() => {
    const row = deps.repo.listProofs().find((p) => p.id === proofId && live(p));
    if (!row || row.formType === 'issue') throw new AppError('NOT_FOUND', '找不到這張照片');
    const form = findForm(deps, row.formType, row.formId);
    if (!visibleTo(deps, viewer, form.date)) throw new AppError('NOT_FOUND', '找不到這張照片');
    const nowMs = deps.clock.now();
    if (!canAttachProof(viewer, row.formType, form, nowMs)) {
      if (viewer.staffId !== form.staffId && !reviewerOf(viewer)) throw new AppError('FORBIDDEN', '只能刪除自己單上的照片');
      throw new AppError('INVALID_INPUT', lockedText(row.formType));
    }
    const now = isoSeconds(nowMs);
    photos.remove(row.fileId);
    const gone: ProofPhoto = { ...row, deletedAt: now, deletedReason: 'removed' };
    deps.repo.updateProofs([gone]);
    const left = deps.repo.listProofs().some((p) => p.formId === form.id && live(p));
    markForm(deps, row.formType, form, left, now);
    deps.repo.appendAudits([audit(now, viewer.email, '證明照片刪除', gone)]);
  });
}

/** The photo itself, for the applicant, the 店長 and the 主管 only. */
export function getProof(deps: Deps, viewer: Viewer, proofId: string | undefined): StoredPhoto {
  const row = deps.repo.listProofs().find((p) => p.id === proofId);
  // Photos of a 問題回報 have their own reader (issues.ts).
  if (!row || row.formType === 'issue') throw new AppError('NOT_FOUND', '找不到這張照片');
  // A colleague gets nothing about a form dated before the Rules cutoffs, not even that it exists.
  if (!viewer.isAdmin && !visibleTo(deps, viewer, findForm(deps, row.formType, row.formId).date)) throw new AppError('NOT_FOUND', '找不到這張照片');
  if (viewer.staffId !== row.staffId && !viewer.isAdmin) throw new AppError('FORBIDDEN', '只有申請人、店長、主管可以看證明照片');
  if (row.deletedAt) throw new AppError('NOT_FOUND', row.deletedReason === 'expired' ? '照片已超過保存年限，已刪除' : '照片已刪除');
  try {
    return store(deps).read(row.fileId);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError('NOT_FOUND', '雲端硬碟找不到這張照片');
  }
}

/** The day `years` after an ISO time, same clock time. */
function yearsAfter(iso: string, years: number): number {
  const d = new Date(iso);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.getTime();
}

/**
 * Deletes every photo uploaded more than Rules 證明照片保存（年） ago. The rows
 * stay (marked expired) and so do the forms. Run by the scheduled trigger.
 */
export function purgeExpiredProofs(deps: Deps): number {
  if (!deps.photos) return 0;
  const photos = deps.photos;
  return deps.repo.runExclusive(() => {
    const years = loadRules(deps.repo).num('證明照片保存（年）');
    if (!(years > 0)) return 0;
    const nowMs = deps.clock.now();
    const due = deps.repo.listProofs().filter((p) => live(p) && yearsAfter(p.uploadedAt, years) <= nowMs);
    if (!due.length) return 0;
    const now = isoSeconds(nowMs);
    const gone = due.map((p): ProofPhoto => {
      photos.remove(p.fileId);
      return { ...p, deletedAt: now, deletedReason: 'expired' };
    });
    deps.repo.updateProofs(gone);
    deps.repo.appendAudits(gone.map((p) => audit(now, 'system', '證明照片到期刪除', p)));
    return gone.length;
  });
}
