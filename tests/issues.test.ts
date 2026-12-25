import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryOutbox,
  MemoryPhotoStore,
  MemoryTokenService,
  RecordingMailer,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Banner } from '../src/app/banners';
import { MAX_ISSUE_TEXT, type AdminIssuesView, type MyIssuesView } from '../src/app/issues';
import type { Deps, StoredPhoto } from '../src/app/ports';
import { purgeExpiredProofs, type ProofInfo } from '../src/app/proofs';
import type { Staff } from '../src/domain/types';

const JPEG = 'aGVsbG8=';
const person = (id: string): Staff => ({
  id, name: `同事${id}`, shortName: id[0], role: 'assistant', allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null,
});

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}
function error(res: ApiResponse): string {
  if (res.ok) throw new Error('expected an error');
  return `${res.error.code}: ${res.error.message}`;
}

/** a3 = the 店長's own Staff row; boss / owner = the two accounts. */
function setup(rules: Record<string, string> = {}) {
  const clock = new FixedClock('2026-12-25');
  let now = Date.parse('2026-12-25T09:00:00+08:00');
  clock.at(new Date(now).toISOString());
  const later = (minutes: number) => clock.at(new Date((now += minutes * 60_000)).toISOString());
  const repo = new InMemoryRepository({
    staff: [person('a1'), person('a2'), person('a3')],
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', '店長本人（Staff id）': 'a3', '寄送 Email 通知': '是', ...rules },
  });
  const photos = new MemoryPhotoStore();
  const mailer = new RecordingMailer();
  const outbox = new MemoryOutbox();
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), photos, mailer, outbox };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) tokens.set(who, data<LoginResult>(handleRequest(deps, { action: 'login', idToken: `${who}@example.com` })).token);
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  let n = 0;
  const send = (who: string, text: string, extra: Record<string, string> = {}) =>
    call(who, 'submitIssue', { requestId: `request-${++n}`, category: 'punch', text, page: '休假登記', device: 'iPhone', ...extra });
  const mine = (who: string) => data<MyIssuesView>(call(who, 'myIssues')).items;
  const all = (who = 'boss') => data<AdminIssuesView>(call(who, 'adminIssues')).items;
  const handle = (who: string, issueId: string, status: string, reply = '') =>
    call(who, 'adminHandleIssue', { issueId, status, reply, seenUpdate: repo.listIssues().find((r) => r.id === issueId)?.updatedAt ?? '' });
  const banners = (who: string) => data<Banner[]>(call(who, 'banners')).filter((b) => b.opens === 'issues' || b.opens === 'adminIssues').map((b) => b.text);
  return { clock, later, repo, photos, mailer, outbox, deps, call, send, mine, all, handle, banners };
}

describe('sending a 問題回報', () => {
  it('the name and the time come from the server, whatever the request says', () => {
    const t = setup();
    data(t.send('a1', ' 打不了卡\r\n一直轉圈 ', { name: '別人', staffId: 'a2', reporter: 'a2', submittedAt: '2020-01-01', status: 'done' }));
    expect(t.all()).toMatchObject([
      { name: '同事a1', category: 'punch', text: '打不了卡\n一直轉圈', page: '休假登記', device: 'iPhone', status: 'open', reply: '', submittedAt: '2026-12-25T01:00:00.000Z', updatedAt: null },
    ]);
    expect(t.repo.listIssues()[0].reporter).toBe('a1');
  });

  it('needs a category and a text; long texts are refused, not cut', () => {
    const t = setup();
    expect(error(t.send('a1', '  \n '))).toContain('請寫發生什麼事');
    expect(error(t.send('a1', 'x', { category: 'nope' }))).toContain('請選問題類別');
    expect(error(t.send('a1', 'x', { requestId: '' }))).toContain('重新整理');
    expect(error(t.send('a1', '字'.repeat(MAX_ISSUE_TEXT + 1)))).toContain('最多 1000 字');
    data(t.send('a1', 'ok', { device: 'x'.repeat(5000), page: 'y'.repeat(5000) }));
    expect(t.all()[0].device).toHaveLength(200);
    expect(t.all()[0].page).toHaveLength(40);
  });

  it('a second tap makes no second report: same requestId, or the same text again after a page reload', () => {
    const t = setup();
    const first = data<{ id: string }>(t.send('a1', '壞了', { requestId: 'same-request' }));
    expect(data(t.send('a1', '壞了', { requestId: 'same-request' }))).toEqual(first);
    expect(data(t.send('a1', '壞了', { requestId: 'other-request' }))).toEqual(first);
    expect(t.all()).toHaveLength(1);
    // Somebody else's report, or the same trouble later, is a new one.
    data(t.send('a2', '壞了', { requestId: 'same-request' }));
    t.later(11);
    data(t.send('a1', '壞了'));
    expect(t.all()).toHaveLength(3);
  });

  it('at most 5 in 10 minutes and 20 a day per person', () => {
    const t = setup();
    for (let i = 0; i < 5; i++) data(t.send('a1', `第 ${i}`));
    expect(error(t.send('a1', '第 6'))).toContain('10 分鐘內最多回報 5 筆');
    data(t.send('a2', '別人不受影響'));
    for (let i = 5; i < 20; i++) {
      t.later(10);
      data(t.send('a1', `第 ${i}`));
    }
    t.later(10);
    expect(error(t.send('a1', '第 21'))).toContain('一天最多回報 20 筆');
  });

  it('needs a sign-in; the 店長 and the 主管 may report too', () => {
    const t = setup();
    expect(error(handleRequest(t.deps, { action: 'submitIssue', text: 'x' }))).toContain('UNAUTHENTICATED');
    data(t.send('boss', '店長的'));
    data(t.send('owner', '主管的'));
    expect(t.repo.listIssues().map((r) => r.reporter)).toEqual(['a3', 'owner']);
    expect(t.mine('boss').map((r) => r.text)).toEqual(['店長的']);
    expect(t.mine('owner').map((r) => r.text)).toEqual(['主管的']);
  });

  it('AuditLog says who and which, never the text; nothing is mailed', () => {
    const t = setup();
    const { id } = data<{ id: string }>(t.send('a1', '秘密內容'));
    data(t.handle('boss', id, 'done', '秘密回覆'));
    const log = t.repo.listAuditsOf([id]);
    expect(log.map((a) => [a.actor, a.action])).toEqual([['a1@example.com', '問題回報'], ['boss@example.com', '問題回報處理']]);
    expect(JSON.stringify(log)).not.toContain('秘密');
    expect(t.mailer.sent).toEqual([]);
    expect(t.outbox.list()).toEqual([]);
  });
});

describe('who sees and handles what', () => {
  it('a colleague sees only their own reports and may not open or handle the list', () => {
    const t = setup();
    const { id } = data<{ id: string }>(t.send('a1', 'a1 的'));
    data(t.send('a2', 'a2 的'));
    expect(t.mine('a1').map((r) => r.text)).toEqual(['a1 的']);
    expect(JSON.stringify(t.mine('a2'))).not.toContain('a1');
    expect(error(t.call('a2', 'adminIssues'))).toContain('FORBIDDEN');
    expect(error(t.handle('a1', id, 'done'))).toContain('FORBIDDEN');
    expect(t.repo.listIssues()[0].status).toBe('open');
  });

  it('未處理 first (longest waiting on top), then 處理中, then 已解決', () => {
    const t = setup();
    const ids = ['甲', '乙', '丙', '丁'].map((text) => {
      t.later(1);
      return data<{ id: string }>(t.send('a1', text)).id;
    });
    data(t.handle('boss', ids[0], 'done'));
    data(t.handle('owner', ids[1], 'doing'));
    expect(t.all().map((r) => r.text)).toEqual(['丙', '丁', '乙', '甲']);
  });

  it('the reporter sees status and answer, not who handled it by email', () => {
    const t = setup();
    const { id } = data<{ id: string }>(t.send('a1', '壞了'));
    data(t.handle('boss', id, 'doing', '我看一下'));
    expect(t.mine('a1')).toMatchObject([{ status: 'doing', reply: '我看一下', unread: true }]);
    expect(JSON.stringify(t.mine('a1'))).not.toContain('@');
  });

  it('two people at once: the slower one is told instead of overwriting; the same save twice is fine', () => {
    const t = setup();
    const { id } = data<{ id: string }>(t.send('a1', '壞了'));
    const stale = { issueId: id, status: 'done', reply: '主管的回覆', seenUpdate: '' };
    data(t.call('boss', 'adminHandleIssue', { ...stale, reply: '店長的回覆' }));
    expect(error(t.call('owner', 'adminHandleIssue', stale))).toContain('有人處理過');
    data(t.call('boss', 'adminHandleIssue', { ...stale, reply: '店長的回覆' }));
    expect(t.repo.listIssues()[0].reply).toBe('店長的回覆');
    expect(t.repo.listAuditsOf([id])).toHaveLength(2);
    expect(error(t.handle('boss', id, 'nope'))).toContain('請選狀態');
    expect(error(t.handle('boss', 'iss-0', 'done'))).toContain('NOT_FOUND');
    expect(error(t.handle('boss', id, 'done', '字'.repeat(1001)))).toContain('回覆最多');
  });

  it('變身: no report in someone else\'s name, and looking does not use up their 新回覆', () => {
    const t = setup();
    const { id } = data<{ id: string }>(t.send('a1', '壞了'));
    data(t.handle('boss', id, 'done', '好了'));
    expect(error(t.send('owner', '冒名', { actAs: 'a1' }))).toContain('變身中不能送出');
    const view = data<MyIssuesView>(t.call('owner', 'myIssues', { actAs: 'a1' }));
    expect(view).toMatchObject({ canSend: false, items: [{ unread: true }] });
    data(t.call('owner', 'markIssuesSeen', { actAs: 'a1', upTo: view.items[0].updatedAt! }));
    expect(t.mine('a1')[0].unread).toBe(true);
    expect(error(t.call('owner', 'adminIssues', { actAs: 'a1' }))).toContain('FORBIDDEN');
  });
});

describe('home page reminders', () => {
  it('new report → 店長 and 主管; answer → the reporter until they have opened it', () => {
    const t = setup();
    expect(t.banners('boss')).toEqual([]);
    const { id } = data<{ id: string }>(t.send('a1', '壞了'));
    expect(t.banners('boss')).toEqual(['有 1 筆問題回報未處理']);
    expect(t.banners('owner')).toEqual(['有 1 筆問題回報未處理']);
    expect(t.banners('a1')).toEqual([]);
    data(t.handle('boss', id, 'done', '好了'));
    expect(t.banners('boss')).toEqual([]);
    expect(t.banners('a1')).toEqual(['有 1 筆問題回報有新回覆或新進度']);
    expect(t.banners('a2')).toEqual([]);

    const shown = t.mine('a1')[0].updatedAt!;
    // An answer written after the page was drawn stays news (same millisecond included).
    data(t.handle('boss', id, 'done', '再補充'));
    data(t.call('a1', 'markIssuesSeen', { upTo: shown }));
    expect(t.banners('a1')).toHaveLength(1);
    data(t.call('a1', 'markIssuesSeen', { upTo: t.mine('a1')[0].updatedAt! }));
    expect(t.banners('a1')).toEqual([]);
    expect(t.mine('a1')).toMatchObject([{ reply: '再補充', unread: false }]);
  });

  it('nobody can mark another person\'s answer as seen; handling one\'s own report is no news to oneself', () => {
    const t = setup();
    const { id } = data<{ id: string }>(t.send('a1', '壞了'));
    data(t.handle('boss', id, 'done', '好了'));
    data(t.call('a2', 'markIssuesSeen', { upTo: '9999' }));
    expect(t.banners('a1')).toHaveLength(1);
    const own = data<{ id: string }>(t.send('boss', '自己的')).id;
    data(t.handle('boss', own, 'done', '修好了'));
    expect(t.banners('boss')).toEqual([]);
  });
});

describe('photos', () => {
  const attach = (t: ReturnType<typeof setup>, who: string, issueId: string, extra: Record<string, string> = {}) =>
    t.call(who, 'addIssuePhoto', { issueId, mimeType: 'image/jpeg', data: JPEG, ...extra });

  it('kept in the private photo store; only the reporter, the 店長 and the 主管 can read them', () => {
    const t = setup();
    const { id } = data<{ id: string }>(t.send('a1', '看圖'));
    const p = data<ProofInfo>(attach(t, 'a1', id));
    expect(t.repo.listProofs()).toMatchObject([{ formType: 'issue', formId: id, staffId: 'a1' }]);
    for (const who of ['a1', 'boss', 'owner']) expect(data<StoredPhoto>(t.call(who, 'issuePhoto', { photoId: p.id })).base64).toBe(JPEG);
    expect(error(t.call('a2', 'issuePhoto', { photoId: p.id }))).toContain('NOT_FOUND');
    for (const who of ['a1', 'a2', 'boss']) expect(error(t.call(who, 'proofPhoto', { proofId: p.id }))).toContain('NOT_FOUND');
    expect(error(t.call('boss', 'removeProof', { proofId: p.id }))).toContain('NOT_FOUND');
    expect(t.mine('a1')[0].photos).toHaveLength(1);
    expect(t.all()[0].photos).toHaveLength(1);
  });

  it('the same photo again is stored once; at most 3; only one\'s own, for 30 minutes', () => {
    const t = setup();
    const { id } = data<{ id: string }>(t.send('a1', '看圖'));
    const first = data<ProofInfo>(attach(t, 'a1', id));
    expect(data<ProofInfo>(attach(t, 'a1', id)).id).toBe(first.id);
    expect(t.photos.files.size).toBe(1);
    expect(error(attach(t, 'a2', id, { data: 'YQ==' }))).toContain('NOT_FOUND');
    expect(error(attach(t, 'boss', id, { data: 'YQ==' }))).toContain('只能替自己的回報附照片');
    expect(error(attach(t, 'a1', id, { mimeType: 'image/svg+xml' }))).toContain('只能上傳照片');
    data(attach(t, 'a1', id, { data: 'YQ==' }));
    data(attach(t, 'a1', id, { data: 'Yg==' }));
    expect(error(attach(t, 'a1', id, { data: 'Yw==' }))).toContain('最多 3 張');
    const next = data<{ id: string }>(t.send('a1', '第二筆')).id;
    expect(t.mine('a1').find((r) => r.id === next)!.canAddPhoto).toBe(true);
    t.later(31);
    expect(error(attach(t, 'a1', next))).toContain('30 分鐘');
    expect(t.mine('a1').every((r) => !r.canAddPhoto)).toBe(true);
  });

  it('a photo that shows too much can be deleted for good, also by the 店長; old ones go with 證明照片保存', () => {
    const t = setup();
    const { id } = data<{ id: string }>(t.send('a1', '看圖'));
    const a = data<ProofInfo>(attach(t, 'a1', id));
    const b = data<ProofInfo>(attach(t, 'a1', id, { data: 'YQ==' }));
    expect(error(t.call('a2', 'removeIssuePhoto', { photoId: a.id }))).toContain('NOT_FOUND');
    data(t.call('boss', 'removeIssuePhoto', { photoId: a.id }));
    expect(t.photos.files.size).toBe(1);
    expect(t.mine('a1')[0].photos.map((p) => p.id)).toEqual([b.id]);
    expect(error(t.call('a1', 'issuePhoto', { photoId: a.id }))).toContain('照片已刪除');
    // The same picture may be sent again after a removal.
    expect(data<ProofInfo>(attach(t, 'a1', id)).id).not.toBe(a.id);
    t.later(6 * 366 * 24 * 60);
    expect(purgeExpiredProofs(t.deps)).toBe(2);
    expect(t.photos.files.size).toBe(0);
  });
});
