import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryOutbox,
  MemoryTokenService,
  RecordingMailer,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Banner } from '../src/app/banners';
import { runSchedule } from '../src/app/notify';
import { flushOutbox } from '../src/app/formNotices';
import type { Deps, Mail, Mailer } from '../src/app/ports';
import type { AttendanceForm, LeaveForm, RosterEntry, Staff } from '../src/domain/types';

const PERIOD = '2026-11-30';
const TUE = '2026-12-08';
const WED = '2026-12-09';
const THU = '2026-12-10';
const APP = 'https://example.github.io/shift-scheduler/';

const person = (id: string, extra: Partial<Staff> = {}): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role: 'assistant',
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
  ...extra,
});

const shift = (staffId: string, date: string, s: RosterEntry['shift']): RosterEntry => ({ periodId: PERIOD, date, shift: s, staffId, source: 'auto' });

function setup(opts: { rules?: Record<string, string>; mailer?: Mailer; outbox?: MemoryOutbox } = {}) {
  const clock = new FixedClock(TUE);
  clock.at(`${TUE}T09:00:00+08:00`);
  const repo = new InMemoryRepository({
    // a3 is the 店長 in person (Rules 店長本人).
    staff: [person('a1'), person('a2'), person('a3'), person('a4'), person('a5', { email: '' })],
    periods: [{ id: PERIOD, startDate: PERIOD, endDate: '2027-01-10', status: 'published' }],
    roster: [shift('a1', TUE, 'early'), shift('a1', WED, 'early'), shift('a1', THU, 'early'), shift('a3', WED, 'late'), shift('a3', TUE, 'early')],
    rules: {
      [MANAGER_EMAIL_RULE]: 'boss@example.com',
      [OWNER_EMAIL_RULE]: 'owner@example.com',
      '店長本人（Staff id）': 'a3',
      '寄送 Email 通知': '是',
      ...opts.rules,
    },
  });
  const mailer = new RecordingMailer();
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), mailer: opts.mailer ?? mailer, appUrl: APP, outbox: opts.outbox };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) tokens.set(who, (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token);
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const leave = (who: string, params: Record<string, string> = {}) =>
    data<LeaveForm>(call(who, 'submitLeaveForm', { kind: 'sick', dates: WED, proof: 'no', ...params }));
  const review = (who: string, formId: string, decision: string, note = '') => data<LeaveForm>(call(who, 'reviewLeaveForm', { formId, decision, note }));
  const late = (who: string) => data<AttendanceForm>(call(who, 'submitAttendance', { date: TUE, late: '07:45', reasonKind: 'traffic', proof: 'no' }));
  /** Recipients of the mail sent since the last call, sorted, with the subject. */
  let seen = 0;
  const fresh = (only?: string) => {
    const out = mailer.sent.slice(seen).filter((m) => !only || m.to === only).map((m) => `${m.to.split('@')[0]} ${m.subject}`).sort();
    seen = mailer.sent.length;
    return out;
  };
  return { clock, repo, deps, mailer, call, leave, review, late, fresh };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

describe('請假單 emails', () => {
  it('tells the 店長 about a new form and again when it comes back fixed', () => {
    const { clock, leave, review, call, fresh, mailer } = setup();
    const f = leave('a1');
    expect(fresh()).toEqual(['boss 【藥局排班】A1 的請假單待審核', 'owner 【藥局排班】A1 的請假單待審核']);
    expect(mailer.sent[0].body).toContain('A1 送出請假單：12/9 病假');
    expect(mailer.sent[0].body).toContain(APP);

    clock.at(`${TUE}T09:01:00+08:00`);
    review('boss', f.id, 'return', '請附診斷證明');
    expect(fresh()).toEqual(['a1 【藥局排班】請假單被退回修改']);
    expect(mailer.sent.at(-1)!.body).toContain('原因：請附診斷證明');

    clock.at(`${TUE}T09:02:00+08:00`);
    data(call('a1', 'resubmitLeaveForm', { formId: f.id, kind: 'sick', dates: WED, reason: '附上了' }));
    expect(fresh()).toEqual(['boss 【藥局排班】A1 的請假單待審核', 'owner 【藥局排班】A1 的請假單待審核']);
  });

  it('店長 approval: the applicant and the 職務代理人; 主管 approval: the applicant only', () => {
    const { leave, review, fresh, mailer } = setup();
    const f = leave('a1', { dates: `${WED},${THU}`, substitutes: `${WED}:a4,${THU}:a4` });
    fresh();
    review('boss', f.id, 'approve');
    expect(fresh()).toEqual(['a1 【藥局排班】請假單店長已核准', 'a4 【藥局排班】你是 A1 請假的職務代理人']);
    const sub = mailer.sent.find((m) => m.to === 'a4@example.com')!;
    expect(sub.body).toContain('・12/9 早班');
    expect(sub.body).toContain('・12/10 早班');

    review('owner', f.id, 'approve');
    expect(fresh()).toEqual(['a1 【藥局排班】請假單已核准']);
  });

  it('a rejection goes to the applicant', () => {
    const { leave, review, fresh } = setup();
    const f = leave('a1');
    fresh();
    review('boss', f.id, 'reject', '人手不足');
    expect(fresh()).toEqual(['a1 【藥局排班】請假單被駁回']);
  });

  it('the 店長本人: nobody is mailed on sending (主管 digest); 主管 approval tells the substitute too', () => {
    const { leave, review, fresh } = setup();
    const f = leave('a3', { substitutes: `${WED}:a2` });
    expect(fresh()).toEqual([]);
    review('owner', f.id, 'approve');
    expect(fresh()).toEqual(['a2 【藥局排班】你是 A3 請假的職務代理人', 'a3 【藥局排班】請假單已核准']);
  });

  it('代填 reads as the 店長 approval; the 店長 is not mailed', () => {
    const { call, fresh } = setup();
    data(call('boss', 'adminFileLeaveForm', { staffId: 'a1', kind: 'personal', dates: WED, substitutes: `${WED}:a4`, proof: 'no' }));
    expect(fresh()).toEqual(['a1 【藥局排班】請假單店長已核准', 'a4 【藥局排班】你是 A1 請假的職務代理人']);
  });

  it('取消請假 tells the applicant and the substitute of the days taken off', () => {
    const { leave, review, call, fresh, mailer } = setup();
    const f = leave('a1', { dates: `${WED},${THU}`, substitutes: `${WED}:a2,${THU}:a4` });
    review('boss', f.id, 'approve');
    fresh();
    data(call('boss', 'adminCancelLeaveForm', { formId: f.id, dates: THU, note: '改上班' }));
    expect(fresh()).toEqual(['a1 【藥局排班】請假已取消', 'a4 【藥局排班】A1 的請假已取消']);
    const mine = mailer.sent.find((m) => m.to === 'a1@example.com' && m.subject.includes('取消'))!;
    expect(mine.body).toContain('12/10');
    expect(mine.body).toContain('其他天（12/9 病假');
  });

  it('skips people without an email', () => {
    const { leave, review, fresh } = setup();
    const f = leave('a1', { substitutes: `${WED}:a5` });
    fresh();
    review('boss', f.id, 'approve');
    expect(fresh()).toEqual(['a1 【藥局排班】請假單店長已核准']);
  });
});

describe('出勤異常 emails', () => {
  it('new and fixed forms to the 店長, decisions to the applicant', () => {
    const { clock, late, call, fresh, mailer } = setup();
    const f = late('a1');
    expect(fresh()).toEqual(['boss 【藥局排班】A1 的出勤異常申請待審核', 'owner 【藥局排班】A1 的出勤異常申請待審核']);
    expect(mailer.sent[0].body).toContain('12/8 遲到 15 分');
    data(call('boss', 'reviewAttendance', { formId: f.id, decision: 'return', note: '時間不對' }));
    expect(fresh()).toEqual(['a1 【藥局排班】出勤異常申請被退回修改']);
    clock.at(`${TUE}T09:05:00+08:00`);
    data(call('a1', 'resubmitAttendance', { formId: f.id, date: TUE, late: '07:40', reasonKind: 'traffic' }));
    expect(fresh()).toEqual(['boss 【藥局排班】A1 的出勤異常申請待審核', 'owner 【藥局排班】A1 的出勤異常申請待審核']);
    data(call('boss', 'reviewAttendance', { formId: f.id, decision: 'approve' }));
    expect(fresh()).toEqual(['a1 【藥局排班】出勤異常申請已核准']);
  });

  it('代填 tells the applicant it is approved', () => {
    const { call, fresh } = setup();
    data(call('boss', 'adminFileAttendance', { staffId: 'a1', date: TUE, late: '07:45', reasonKind: 'traffic', proof: 'no' }));
    expect(fresh()).toEqual(['a1 【藥局排班】出勤異常申請已核准']);
  });
});

describe('the 主管 also gets the manager-addressed notices', () => {
  it('a new form goes to the 店長 and the 主管, each in their own mail', () => {
    const { leave, fresh, mailer } = setup();
    leave('a1');
    expect(mailer.sent.map((m) => m.to).sort()).toEqual(['boss@example.com', 'owner@example.com']);
    expect(mailer.sent.find((m) => m.to === 'owner@example.com')!.body).toMatch(/^主管 你好/);
    fresh();
  });

  it('a blank 主管 email adds nobody; the same address as the 店長 gets one mail', () => {
    const blank = setup({ rules: { [OWNER_EMAIL_RULE]: '  ' } });
    blank.leave('a1');
    expect(blank.mailer.sent.map((m) => m.to)).toEqual(['boss@example.com']);
    const same = setup({ rules: { [OWNER_EMAIL_RULE]: 'BOSS@example.com' } });
    same.leave('a1');
    expect(same.mailer.sent.map((m) => m.to)).toEqual(['boss@example.com']);
  });

  it('with 寄送 Email 通知 = 否 neither of them is mailed', () => {
    const { leave, late, mailer, repo } = setup({ rules: { '寄送 Email 通知': '否' } });
    leave('a1');
    late('a1');
    expect(mailer.sent).toEqual([]);
    expect(repo.listNoticeKeys()).toEqual([]);
  });
});

describe('switch and failures', () => {
  it('寄送 Email 通知 ≠ 是: nothing sent, the AuditLog names who would get what', () => {
    const { leave, repo, mailer } = setup({ rules: { '寄送 Email 通知': '否' } });
    leave('a1');
    expect(mailer.sent).toEqual([]);
    expect(repo.listNoticeKeys()).toEqual([]);
    const dry = repo.listAudit().filter((a) => a.action === '通知（試跑）');
    expect(dry.map((a) => a.detail)).toEqual(['給 店長：【藥局排班】A1 的請假單待審核', '給 主管：【藥局排班】A1 的請假單待審核']);
  });

  it('a failed send does not undo the action', () => {
    const broken: Mailer = { send: (_m: Mail) => { throw new Error('MailApp down'); }, remainingQuota: () => 100 };
    const { leave, repo } = setup({ mailer: broken });
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      const f = leave('a1');
      expect(repo.listLeaveForms(WED, WED).map((x) => x.id)).toEqual([f.id]);
    } finally {
      console.error = original;
    }
    expect(errors.length).toBe(1);
  });

  it('records each email so the same event is not mailed twice', () => {
    const { leave, repo } = setup();
    const f = leave('a1');
    expect(repo.listNoticeKeys()).toEqual([`form:${f.id}:sent-managerPending:${f.updatedAt}:manager`, `form:${f.id}:sent-managerPending:${f.updatedAt}:owner`]);
  });
});

const OWNER = 'owner@example.com';

describe('the 主管 daily digest', () => {
  it('from 08:00, once a day: forms waiting for the 主管 and yesterday’s approved 出勤異常', () => {
    const { clock, deps, leave, review, late, call, fresh, mailer } = setup();
    const f = leave('a1');
    review('boss', f.id, 'approve');
    const a = late('a1');
    data(call('boss', 'reviewAttendance', { formId: a.id, decision: 'approve' }));
    fresh();

    // Same day: the approval was today, but the leave form already waits for the 主管.
    clock.at(`${TUE}T09:10:00+08:00`);
    runSchedule(deps, mailer, { appUrl: APP });
    expect(fresh(OWNER)).toEqual(['owner 【藥局排班】12/8 主管每日摘要：1 張待核准']);

    clock.at(`${TUE}T15:00:00+08:00`);
    runSchedule(deps, mailer, { appUrl: APP });
    expect(fresh(OWNER)).toEqual([]);

    // Next morning, before 08:00: nothing yet; from 08:00 the digest lists both.
    clock.at(`${WED}T07:50:00+08:00`);
    runSchedule(deps, mailer, { appUrl: APP });
    expect(fresh(OWNER)).toEqual([]);
    clock.at(`${WED}T08:00:00+08:00`);
    runSchedule(deps, mailer, { appUrl: APP });
    expect(fresh(OWNER)).toEqual(['owner 【藥局排班】12/9 主管每日摘要：1 張待核准']);
    const body = mailer.sent.at(-1)!.body;
    expect(body).toContain('・A1 12/9 病假');
    expect(body).toContain('店長已核准');
    expect(body).toContain('昨天（12/8）店長核准的出勤異常：1 張');
    expect(body).toContain('・A1 12/8 遲到 15 分');
  });

  it('sends nothing when there is nothing to report', () => {
    const { clock, deps, mailer } = setup();
    clock.at(`${WED}T09:00:00+08:00`);
    runSchedule(deps, mailer, { appUrl: APP });
    expect(mailer.sent.filter((m) => m.to === 'owner@example.com')).toEqual([]);
  });

  it('follows Rules 主管摘要時間', () => {
    const { clock, deps, leave, mailer, fresh } = setup({ rules: { '主管摘要時間': '18:30' } });
    leave('a3');
    fresh();
    clock.at(`${TUE}T18:00:00+08:00`);
    runSchedule(deps, mailer, { appUrl: APP });
    expect(fresh(OWNER)).toEqual([]);
    clock.at(`${TUE}T18:30:00+08:00`);
    runSchedule(deps, mailer, { appUrl: APP });
    expect(fresh(OWNER)).toEqual(['owner 【藥局排班】12/8 主管每日摘要：1 張待核准']);
  });
});

describe('home banners', () => {
  it('the 店長 sees new forms, the 主管 sees forms the 店長 approved, each opening the list', () => {
    const { leave, review, call } = setup();
    const f = leave('a1');
    const boss = data<Banner[]>(call('boss', 'banners')).filter((b) => b.kind === 'pending');
    expect(boss).toEqual([{ kind: 'pending', text: '有 1 張請假單待審核', opens: 'adminLeaveForms' }]);
    review('boss', f.id, 'approve');
    const owner = data<Banner[]>(call('owner', 'banners')).filter((b) => b.kind === 'pending');
    expect(owner).toEqual([{ kind: 'pending', text: '有 1 張請假單待審核', opens: 'adminLeaveForms' }]);
  });
});

describe('outbox (the request does not wait for MailApp)', () => {
  it('queues the mail in the request and sends it on the next flush, once', () => {
    const outbox = new MemoryOutbox();
    const { deps, leave, fresh } = setup({ outbox });
    leave('a1');
    expect(fresh()).toEqual([]); // nothing sent within the request
    expect(outbox.list()).toHaveLength(2);
    expect(flushOutbox(deps)).toEqual({ sent: 2, failed: 0 });
    expect(fresh()).toEqual(['boss 【藥局排班】A1 的請假單待審核', 'owner 【藥局排班】A1 的請假單待審核']);
    expect(outbox.list()).toEqual([]);
    expect(flushOutbox(deps)).toEqual({ sent: 0, failed: 0 });
    expect(fresh()).toEqual([]);
  });

  it('in a dry run the flush writes the AuditLog lines instead of sending', () => {
    const outbox = new MemoryOutbox();
    const { deps, repo, leave, fresh } = setup({ outbox, rules: { '寄送 Email 通知': '否' } });
    leave('a1');
    expect(repo.listAudit().filter((a) => a.action === '通知（試跑）')).toEqual([]);
    flushOutbox(deps);
    expect(fresh()).toEqual([]);
    expect(repo.listAudit().filter((a) => a.action === '通知（試跑）').map((a) => a.detail)).toEqual(['給 店長：【藥局排班】A1 的請假單待審核', '給 主管：【藥局排班】A1 的請假單待審核']);
    expect(outbox.list()).toEqual([]);
  });

  it('keeps what failed for the next flush, without sending twice what did go out', () => {
    const outbox = new MemoryOutbox();
    const flaky = new RecordingMailer(1); // one mail left today, then it throws
    const { deps, leave, review } = setup({ outbox, mailer: flaky, rules: { [OWNER_EMAIL_RULE]: '' } }); // no 主管 email: one mail to the 店長
    const f = leave('a1', { substitutes: `${WED}:a2` });
    flushOutbox(deps); // to the 店長
    review('boss', f.id, 'approve'); // applicant + substitute
    expect(outbox.list()).toHaveLength(2);
    flaky.quota = 1;
    const first = flushOutbox(deps); // one goes, the other is deferred (quota) and stays recorded as not sent
    expect(first.failed + first.sent).toBe(2);
    flaky.quota = 10;
    flushOutbox(deps);
    const toApplicant = flaky.sent.filter((m) => m.to === 'a1@example.com');
    const toSubstitute = flaky.sent.filter((m) => m.to === 'a2@example.com');
    expect([toApplicant.length, toSubstitute.length]).toEqual([1, 1]);
  });
});
