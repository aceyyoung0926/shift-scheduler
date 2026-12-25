import type { IssueCategory, IssueReport, IssueStatus, ProofPhoto } from '../domain/types';
import type { Viewer } from './auth';
import { AppError } from './errors';
import type { AuditEntry, Deps, StoredPhoto } from './ports';
import { MAX_PROOFS, checkPhoto, proofsByForm, storePhoto, type ProofInfo } from './proofs';

// 問題回報 (docs/issue-reports.md): anybody signed in tells the 店長 / 主管 about a problem, follows its
// progress and reads the answer; the 店長 and the 主管 see all of them, set the status and answer.
// Nothing is mailed: both sides learn about news from the home page's reminders (banners.ts).
//
// Who reports is always the signed-in person, never something the page sent. The text may name patients
// although the page asks not to, so AuditLog gets the id and category only, never the text.
// Photos use the same private Drive store and ProofPhotos tab as 證明照片 (proofs.ts), read only through the API.

export const ISSUE_CATEGORIES: readonly IssueCategory[] = ['roster', 'punch', 'leave', 'login', 'other'];
export const ISSUE_STATUSES: readonly IssueStatus[] = ['open', 'doing', 'done'];

export const MAX_ISSUE_TEXT = 1000;
const MAX_PAGE = 40;
const MAX_DEVICE = 200;

/** At most this many reports of one person per span (technical guards, not business rules). */
const LIMITS = [
  { ms: 10 * 60_000, max: 5, text: '10 分鐘內最多回報 5 筆' },
  { ms: 24 * 3600_000, max: 20, text: '一天最多回報 20 筆' },
];
/** The very same text again within this time is the same report (a second tap, a retry after reloading the page). */
const SAME_TEXT_MS = 10 * 60_000;
/** Photos are attached right after sending, or added this long afterwards. */
const PHOTO_WINDOW_MS = 30 * 60_000;

/** How many of their own reports a person sees / how many solved ones the 店長 and the 主管 see (newest first). */
export const MINE_SHOWN = 50;
export const DONE_SHOWN = 100;

export interface IssueView {
  id: string;
  category: IssueCategory;
  text: string;
  /** The page the person was on when they opened 問題回報. */
  page: string;
  device: string;
  status: IssueStatus;
  reply: string;
  submittedAt: string;
  /** The last status change or answer; null = nobody has handled it yet. */
  updatedAt: string | null;
  photos: ProofInfo[];
  canAddPhoto: boolean;
}

export interface MyIssue extends IssueView {
  /** Answer or progress the reporter has not seen yet. */
  unread: boolean;
}

export interface MyIssuesView {
  items: MyIssue[];
  /** False while the 主管 looks at the app as this person: a report always comes from the person themself. */
  canSend: boolean;
}

export interface AdminIssue extends IssueView {
  name: string;
}

export interface AdminIssuesView {
  /** 未處理 first (longest waiting on top), then 處理中, then 已解決 (newest first, at most DONE_SHOWN). */
  items: AdminIssue[];
}

/** Whose report it is: the Staff id; the 店長 without a Staff row and the 主管 have a fixed name of their own. */
export const reporterKey = (viewer: Viewer): string => viewer.staffId ?? (viewer.isOwner ? 'owner' : 'manager');

const isoMs = (ms: number) => new Date(ms).toISOString();

/** Same line ends everywhere, no control characters. */
const clean = (raw: string | undefined) => (raw ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, ' ').trim();
const oneLine = (raw: string | undefined, max: number) => clean(raw).replace(/\s+/g, ' ').slice(0, max);

function checkedText(raw: string | undefined, what: string): string {
  const text = clean(raw);
  if (text.length > MAX_ISSUE_TEXT) throw new AppError('INVALID_INPUT', `${what}最多 ${MAX_ISSUE_TEXT} 字（現在 ${text.length} 字）`);
  return text;
}

const isUnread = (r: IssueReport) => !!r.updatedAt && r.updatedAt > (r.seenAt ?? '');

function viewOf(r: IssueReport, photos: Map<string, ProofInfo[]>, viewer: Viewer, nowMs: number): IssueView {
  const list = photos.get(r.id) ?? [];
  return {
    id: r.id,
    category: r.category,
    text: r.text,
    page: r.page,
    device: r.device,
    status: r.status,
    reply: r.reply,
    submittedAt: r.submittedAt,
    updatedAt: r.updatedAt,
    photos: list,
    canAddPhoto: photoRefusal(viewer, r, list.length, nowMs) === null,
  };
}

function photoRefusal(viewer: Viewer, r: IssueReport, count: number, nowMs: number): string | null {
  if (r.reporter !== reporterKey(viewer) || viewer.actingAs) return '只能替自己的回報附照片';
  if (Date.parse(r.submittedAt) + PHOTO_WINDOW_MS <= nowMs) return '送出超過 30 分鐘，不能再附照片；請另外回報一筆';
  if (count >= MAX_PROOFS) return `每筆回報最多 ${MAX_PROOFS} 張照片`;
  return null;
}

const newestFirst = (a: IssueReport, b: IssueReport) => b.submittedAt.localeCompare(a.submittedAt);

/** The viewer's own reports, newest first. Nobody else's, whoever asks. */
export function getMyIssues(deps: Deps, viewer: Viewer): MyIssuesView {
  const me = reporterKey(viewer);
  const mine = deps.repo.listIssues().filter((r) => r.reporter === me).sort(newestFirst).slice(0, MINE_SHOWN);
  const photos = mine.length ? proofsByForm(deps) : new Map<string, ProofInfo[]>();
  const nowMs = deps.clock.now();
  return { items: mine.map((r) => ({ ...viewOf(r, photos, viewer, nowMs), unread: isUnread(r) })), canSend: !viewer.actingAs };
}

const audit = (deps: Deps, viewer: Viewer, action: string, r: IssueReport, detail: string): AuditEntry => ({
  at: isoMs(deps.clock.now()),
  actor: viewer.email,
  action,
  target: r.id,
  detail,
});

export interface IssueInput {
  /** Made by the page once per report, so sending it twice makes one report. */
  requestId?: string;
  category?: string;
  text?: string;
  page?: string;
  device?: string;
}

/** Sends a report. The same one again (second tap, retry after a lost answer) gives back the first. */
export function submitIssue(deps: Deps, viewer: Viewer, input: IssueInput): { id: string } {
  if (viewer.actingAs) throw new AppError('FORBIDDEN', '變身中不能送出問題回報，請先還原');
  const requestId = (input.requestId ?? '').trim();
  if (!/^[A-Za-z0-9-]{8,64}$/.test(requestId)) throw new AppError('INVALID_INPUT', '送出資料不完整，請重新整理再試');
  const category = input.category as IssueCategory;
  if (!ISSUE_CATEGORIES.includes(category)) throw new AppError('INVALID_INPUT', '請選問題類別');
  const text = checkedText(input.text, '內容');
  if (!text) throw new AppError('INVALID_INPUT', '請寫發生什麼事');
  const me = reporterKey(viewer);
  return deps.repo.runExclusive(() => {
    const all = deps.repo.listIssues();
    const mine = all.filter((r) => r.reporter === me);
    const nowMs = deps.clock.now();
    const age = (r: IssueReport) => nowMs - Date.parse(r.submittedAt);
    const same = mine.find((r) => r.requestId === requestId || (r.category === category && r.text === text && age(r) < SAME_TEXT_MS));
    if (same) return { id: same.id };
    for (const l of LIMITS) {
      if (mine.filter((r) => age(r) < l.ms).length >= l.max) {
        throw new AppError('INVALID_INPUT', `送得太頻繁了：${l.text}，請晚點再送。急事請直接找店長。`);
      }
    }
    const report: IssueReport = {
      id: `iss-${nowMs}-${all.length + 1}`,
      reporter: me,
      name: viewer.name,
      category,
      text,
      page: oneLine(input.page, MAX_PAGE),
      device: oneLine(input.device, MAX_DEVICE),
      status: 'open',
      reply: '',
      handledBy: null,
      submittedAt: isoMs(nowMs),
      updatedAt: null,
      seenAt: null,
      requestId,
    };
    deps.repo.addIssue(report);
    deps.repo.appendAudits([audit(deps, viewer, '問題回報', report, `類別 ${category}`)]);
    return { id: report.id };
  });
}

/** The reporter has seen everything up to `upTo` (the newest updatedAt their page showed). Not while someone acts as them. */
export function markIssuesSeen(deps: Deps, viewer: Viewer, upTo: string | undefined): void {
  if (viewer.actingAs || !upTo) return;
  const me = reporterKey(viewer);
  const due = () => deps.repo.listIssues().filter((r) => r.reporter === me && isUnread(r) && r.updatedAt! <= upTo);
  if (!due().length) return;
  deps.repo.runExclusive(() => deps.repo.updateIssues(due().map((r) => ({ ...r, seenAt: r.updatedAt }))));
}

// ---- 店長 / 主管 ----

function requireHandler(viewer: Viewer): void {
  if (!viewer.isAdmin) throw new AppError('FORBIDDEN', '只有店長或主管可以處理問題回報');
}

export function getAdminIssues(deps: Deps, viewer: Viewer): AdminIssuesView {
  requireHandler(viewer);
  const all = deps.repo.listIssues();
  const of = (s: IssueStatus) => all.filter((r) => r.status === s).sort(newestFirst);
  const list = [...of('open').reverse(), ...of('doing').reverse(), ...of('done').slice(0, DONE_SHOWN)];
  const photos = list.length ? proofsByForm(deps) : new Map<string, ProofInfo[]>();
  const nowMs = deps.clock.now();
  return { items: list.map((r) => ({ ...viewOf(r, photos, viewer, nowMs), name: r.name })) };
}

export interface HandleInput {
  issueId?: string;
  status?: string;
  reply?: string;
  /** updatedAt of the report as the page showed it ('' = never handled): refused when somebody was faster. */
  seenUpdate?: string;
}

/** Sets the status and the answer. */
export function handleIssue(deps: Deps, viewer: Viewer, input: HandleInput): AdminIssuesView {
  requireHandler(viewer);
  const status = input.status as IssueStatus;
  if (!ISSUE_STATUSES.includes(status)) throw new AppError('INVALID_INPUT', '請選狀態');
  const reply = checkedText(input.reply, '回覆');
  deps.repo.runExclusive(() => {
    const report = deps.repo.listIssues().find((r) => r.id === input.issueId);
    if (!report) throw new AppError('NOT_FOUND', '找不到這筆回報，請重新整理');
    if (report.status === status && report.reply === reply) return; // sent twice
    if ((report.updatedAt ?? '') !== (input.seenUpdate ?? '')) {
      throw new AppError('INVALID_INPUT', '這筆回報剛剛有人處理過，請重新整理後再改');
    }
    // Always later than the update before, or the reporter would not be told.
    const at = isoMs(Math.max(deps.clock.now(), report.updatedAt ? Date.parse(report.updatedAt) + 1 : 0));
    const own = report.reporter === reporterKey(viewer);
    const next: IssueReport = { ...report, status, reply, handledBy: viewer.email, updatedAt: at, seenAt: own ? at : report.seenAt };
    deps.repo.updateIssues([next]);
    deps.repo.appendAudits([
      audit(deps, viewer, '問題回報處理', next, `${report.status} → ${status}${reply !== report.reply ? (reply ? '；有回覆' : '；刪除回覆') : ''}`),
    ]);
  });
  return getAdminIssues(deps, viewer);
}

// ---- photos ----

function findVisible(deps: Deps, viewer: Viewer, issueId: string | undefined): IssueReport {
  const report = deps.repo.listIssues().find((r) => r.id === issueId);
  // Somebody else's report is answered like one that does not exist.
  if (!report || (report.reporter !== reporterKey(viewer) && !viewer.isAdmin)) throw new AppError('NOT_FOUND', '找不到這筆回報');
  return report;
}

function findPhoto(deps: Deps, viewer: Viewer, photoId: string | undefined): { row: ProofPhoto; report: IssueReport } {
  const row = deps.repo.listProofs().find((p) => p.id === photoId && p.formType === 'issue');
  if (!row) throw new AppError('NOT_FOUND', '找不到這張照片');
  return { row, report: findVisible(deps, viewer, row.formId) };
}

/** A short name for the bytes: the same photo sent twice (a retry) is stored once. */
function fingerprint(base64: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < base64.length; i++) {
    const c = base64.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

export function addIssuePhoto(deps: Deps, viewer: Viewer, input: { issueId?: string; mimeType?: string; data?: string }): ProofInfo {
  const photo = checkPhoto(input);
  const mark = fingerprint(photo.base64);
  return deps.repo.runExclusive(() => {
    const report = findVisible(deps, viewer, input.issueId);
    const rows = deps.repo.listProofs().filter((p) => p.formId === report.id);
    const live = rows.filter((p) => !p.deletedAt);
    const same = live.find((p) => p.id.endsWith(`-${mark}`));
    if (same) return { id: same.id, uploadedAt: same.uploadedAt, expired: false };
    const why = photoRefusal(viewer, report, live.length, deps.clock.now());
    if (why) throw new AppError('INVALID_INPUT', why);
    const row = storePhoto(deps, viewer, { id: `ph-${report.id}-${rows.length + 1}-${mark}`, formType: 'issue', formId: report.id, staffId: report.reporter }, photo);
    deps.repo.appendAudits([audit(deps, viewer, '問題回報照片上傳', report, row.id)]);
    return { id: row.id, uploadedAt: row.uploadedAt, expired: false };
  });
}

/** The photo itself: the reporter, the 店長 and the 主管 only. */
export function getIssuePhoto(deps: Deps, viewer: Viewer, photoId: string | undefined): StoredPhoto {
  const { row } = findPhoto(deps, viewer, photoId);
  if (row.deletedAt || !deps.photos) throw new AppError('NOT_FOUND', '照片已刪除');
  try {
    return deps.photos.read(row.fileId);
  } catch {
    throw new AppError('NOT_FOUND', '雲端硬碟找不到這張照片');
  }
}

/** Deletes a photo for good, at any time: it may show something it should not (the reporter, the 店長, the 主管). */
export function removeIssuePhoto(deps: Deps, viewer: Viewer, photoId: string | undefined): void {
  deps.repo.runExclusive(() => {
    const { row, report } = findPhoto(deps, viewer, photoId);
    if (row.deletedAt) return;
    if (!deps.photos) throw new AppError('INTERNAL', '照片儲存空間沒有設定');
    deps.photos.remove(row.fileId);
    deps.repo.updateProofs([{ ...row, deletedAt: isoMs(deps.clock.now()), deletedReason: 'removed' }]);
    deps.repo.appendAudits([audit(deps, viewer, '問題回報照片刪除', report, row.id)]);
  });
}

// ---- home page reminders ----

/** toHandle: 未處理 reports (店長 / 主管). answered: own reports with an answer or progress not seen yet. */
export function issueNotices(deps: Deps, viewer: Viewer): { toHandle: number; answered: number } {
  const all = deps.repo.listIssues();
  const me = reporterKey(viewer);
  return {
    toHandle: viewer.isAdmin ? all.filter((r) => r.status === 'open').length : 0,
    answered: all.filter((r) => r.reporter === me && isUnread(r)).length,
  };
}
