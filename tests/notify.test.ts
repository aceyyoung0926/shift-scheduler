import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryTokenService,
  RecordingMailer,
} from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Banner } from '../src/app/banners';
import { runSchedule, sendTestNotice, taipeiDate } from '../src/app/notify';
import type { Deps } from '../src/app/ports';
import type { Staff } from '../src/domain/types';

// Current period 2026-11-30 .. 2027-01-10. Registration for the next one
// (2027-01-11 .. 2027-02-21) opens Mon 12/07 12:00, closes Mon 12/21 12:00,
// roster due Mon 12/28 12:00 (Taipei).
const NEXT = '2027-01-11';
const APP = 'https://example.github.io/shift-scheduler/';

const person = (id: string, role: Staff['role'], extra: Partial<Staff> = {}): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role,
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
  ...extra,
});

function setup(rules: Record<string, string> = { '寄送 Email 通知': '是' }) {
  const clock = new FixedClock('2026-12-01');
  clock.at('2026-12-01T09:00:00+08:00');
  const repo = new InMemoryRepository({
    staff: [
      person('p1', 'pharmacist'),
      person('a1', 'assistant'),
      person('a2', 'assistant'),
      person('a3', 'assistant', { email: '' }), // no email: never mailed
      person('a4', 'assistant', { endDate: '2026-11-30' }), // left: never mailed
    ],
    periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
    roster: [],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', ...rules },
  });
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const mailer = new RecordingMailer();
  const run = () => runSchedule(deps, mailer, { appUrl: APP });
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) {
      const email = who === 'boss' ? 'boss@example.com' : `${who}@example.com`;
      tokens.set(who, (handleRequest(deps, { action: 'login', idToken: email }) as { data: LoginResult }).data.token);
    }
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const register = (who: string, dates: string[], type = 'designated') =>
    data(call(who, 'registerLeaves', { dates: dates.join(','), type }));
  const statusOf = (id: string) => repo.listPeriods().find((p) => p.id === id)?.status;
  const banners = (who: string) => data<Banner[]>(call(who, 'banners'));
  return { clock, repo, deps, mailer, run, register, statusOf, banners };
}

function data<T = unknown>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

const to = (m: RecordingMailer) => m.sent.map((x) => x.to).sort();

describe('period status follows the timetable', () => {
  it('moves the next period to 登記中 at opening and 排班中 at the deadline', () => {
    const { clock, run, statusOf } = setup();
    run();
    expect(statusOf(NEXT)).toBeUndefined();

    clock.at('2026-12-07T11:59:00+08:00');
    run();
    expect(statusOf(NEXT)).toBeUndefined();

    clock.at('2026-12-07T12:00:00+08:00');
    expect(run().statusChanges).toEqual([`${NEXT}: (new) → registering`]);
    expect(statusOf(NEXT)).toBe('registering');

    clock.at('2026-12-21T11:59:00+08:00');
    run();
    expect(statusOf(NEXT)).toBe('registering');

    clock.at('2026-12-21T12:00:00+08:00');
    run();
    expect(statusOf(NEXT)).toBe('scheduling');
    expect(run().statusChanges).toEqual([]);
  });

  it('never moves a published period back', () => {
    const { clock, repo, run, statusOf } = setup();
    repo.savePeriod({ id: NEXT, startDate: NEXT, endDate: '2027-02-21', status: 'published' });
    clock.at('2026-12-22T12:00:00+08:00');
    run();
    expect(statusOf(NEXT)).toBe('published');
  });
});

describe('notifications', () => {
  it('opening notice goes once to every active colleague with an email, with the deadline and link', () => {
    const { clock, mailer, run } = setup();
    clock.at('2026-12-07T12:05:00+08:00');
    run();
    expect(to(mailer)).toEqual(['a1@example.com', 'a2@example.com', 'p1@example.com']);
    const m = mailer.sent[0];
    expect(m.subject).toContain('1/11–2/21');
    expect(m.body).toContain('12/21（一）12:00');
    expect(m.body).toContain(APP);

    clock.at('2026-12-07T12:15:00+08:00');
    run();
    run();
    expect(mailer.sent).toHaveLength(3);
  });

  it('reminds only those who have not registered, from 2 days before the deadline', () => {
    const { clock, mailer, run, register } = setup();
    clock.at('2026-12-08T09:00:00+08:00');
    run();
    register('a1', ['2027-01-13']);
    mailer.sent.length = 0;

    clock.at('2026-12-19T11:50:00+08:00');
    run();
    expect(mailer.sent).toHaveLength(0);

    clock.at('2026-12-19T12:00:00+08:00');
    run();
    run();
    expect(to(mailer)).toEqual(['a2@example.com', 'p1@example.com']);
    expect(mailer.sent[0].body).toContain('12/21（一）12:00');
    expect(mailer.sent[0].body).toContain(APP);
  });

  it('at the deadline the manager gets who has not registered and the full days, once', () => {
    const { clock, mailer, run, register } = setup();
    clock.at('2026-12-08T09:00:00+08:00');
    register('p1', ['2027-01-13']);
    register('a1', ['2027-01-14']);
    register('a2', ['2027-01-14']);
    clock.at('2026-12-21T12:00:00+08:00');
    mailer.sent.length = 0;
    run();
    run();
    const close = mailer.sent.filter((m) => m.subject.includes('已截止'));
    expect(close).toHaveLength(1);
    expect(close[0].to).toBe('boss@example.com');
    expect(close[0].body).toContain('尚未登記（1 人）：A3');
    expect(close[0].body).toContain('1/13（三） 藥師 1/1');
    expect(close[0].body).toContain('1/14（四） 助理 2/2');
    expect(close[0].body).toContain('12/21（一）12:00');
    expect(close[0].body).toContain(APP);
  });

  it('skips a closing summary that is more than a day late', () => {
    const { clock, mailer, run } = setup();
    clock.at('2026-12-22T12:00:00+08:00');
    run();
    expect(mailer.sent.filter((m) => m.subject.includes('已截止'))).toHaveLength(0);
  });

  it('tells the manager about new requests awaiting a decision, each request once', () => {
    const { clock, mailer, run, register } = setup();
    clock.at('2026-12-08T09:00:00+08:00');
    run();
    mailer.sent.length = 0;

    register('a1', ['2027-01-13'], 'special');
    run();
    run();
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: 'boss@example.com', subject: '【藥局排班】有 1 筆休假待核准' });
    expect(mailer.sent[0].body).toContain('A1 1/13（三） 特休');
    expect(mailer.sent[0].body).toContain(APP);

    register('a2', ['2027-01-20'], 'annual');
    run();
    expect(mailer.sent).toHaveLength(2);
    expect(mailer.sent[1].subject).toContain('有 2 筆');
    expect(mailer.sent[1].body).toContain('【新】A2 1/20（三） 年假');
    expect(mailer.sent[1].body).not.toContain('【新】A1');
  });

  it('is a dry run unless 寄送 Email 通知 is 是: statuses move, nothing is sent or recorded', () => {
    const { clock, repo, mailer, run, statusOf } = setup({});
    clock.at('2026-12-07T12:05:00+08:00');
    const report = run();
    expect(report.dryRun).toBe(true);
    expect(report.sent).toHaveLength(3);
    expect(mailer.sent).toHaveLength(0);
    expect(repo.listNoticeKeys()).toEqual([]);
    expect(statusOf(NEXT)).toBe('registering');
  });

  it('defers what the daily quota cannot cover and sends it later without repeats', () => {
    const { clock, mailer, run } = setup();
    mailer.quota = 2;
    clock.at('2026-12-07T12:05:00+08:00');
    expect(run().deferred).toHaveLength(1);
    expect(mailer.sent).toHaveLength(2);

    mailer.quota = 100; // next day
    run();
    run();
    expect(to(mailer)).toEqual(['a1@example.com', 'a2@example.com', 'p1@example.com']);
  });

  it('test email goes to the manager only and is not recorded', () => {
    const { deps, repo, mailer } = setup();
    const mail = sendTestNotice(deps, mailer, { appUrl: APP });
    expect(to(mailer)).toEqual(['boss@example.com']);
    expect(mail.subject).toContain('【測試】');
    expect(mail.body).toContain('12/21（一）12:00');
    expect(mail.body).toContain(APP);
    expect(repo.listNoticeKeys()).toEqual([]);
  });

  it('a whole period with 12 colleagues stays far below the daily quota', () => {
    const clock = new FixedClock('2026-11-30');
    const staff = Array.from({ length: 12 }, (_, i) => person(`s${i}`, i < 3 ? 'pharmacist' : 'assistant'));
    const repo = new InMemoryRepository({
      staff,
      periods: [{ id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' }],
      roster: [],
      rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', '寄送 Email 通知': '是' },
    });
    const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
    const mailer = new RecordingMailer(Infinity);
    const perDay = new Map<string, number>();
    clock.at('2026-11-30T00:00:00+08:00');
    for (let h = 0; h < 42 * 24; h++) {
      const before = mailer.sent.length;
      runSchedule(deps, mailer, { appUrl: APP });
      const day = taipeiDate(clock.now());
      perDay.set(day, (perDay.get(day) ?? 0) + mailer.sent.length - before);
      clock.at(new Date(clock.now() + 3_600_000).toISOString());
    }
    // 12 openings + 12 reminders + 1 closing summary.
    expect(mailer.sent).toHaveLength(25);
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(12);
  });
});

describe('home page banners', () => {
  it('while open: days left until the deadline; the manager also sees pending requests', () => {
    const { clock, register, banners } = setup();
    clock.at('2026-12-08T09:00:00+08:00');
    expect(banners('a1')).toEqual([
      { kind: 'registering', text: '下期（1/11 起）休假登記開放中，剩 13 天截止（12/21（一）12:00）', opens: 'leave' },
    ]);
    register('a1', ['2027-01-13'], 'special');
    expect(banners('boss').map((b) => b.text)).toContain('有 1 筆休假待核准');

    clock.at('2026-12-21T08:00:00+08:00');
    expect(banners('a1')[0].text).toContain('今天截止');
  });

  it('after the deadline: roster being confirmed with its due time; after publishing: next opening', () => {
    const { clock, repo, banners } = setup();
    clock.at('2026-12-22T09:00:00+08:00');
    expect(banners('a1')).toEqual([
      { kind: 'confirming', text: '下期（1/11 起）班表確認中，預計 12/28（一）12:00 公佈', opens: null },
    ]);
    expect(banners('boss')[0]).toEqual({
      kind: 'confirming',
      text: '下期（1/11 起）班表尚未發佈，預定 12/28（一）12:00 公佈',
      opens: 'adminRoster',
    });
    repo.savePeriod({ id: NEXT, startDate: NEXT, endDate: '2027-02-21', status: 'published' });
    expect(banners('a1')).toEqual([
      { kind: 'upcoming', text: '下期（2/22 起）休假登記 1/18（一）12:00 開放', opens: null },
    ]);
  });
});

describe('the 主管 is on the manager-addressed mails', () => {
  const both = { '寄送 Email 通知': '是', [OWNER_EMAIL_RULE]: 'owner@example.com' };

  it('pending-leave digest and closing notice list the 店長 and the 主管 in one To', () => {
    const { clock, mailer, run, register } = setup(both);
    clock.at('2026-12-08T09:00:00+08:00');
    run();
    mailer.sent.length = 0;
    register('a1', ['2027-01-13'], 'special');
    run();
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].to).toBe('boss@example.com,owner@example.com');
    clock.at('2026-12-21T12:05:00+08:00');
    run();
    const close = mailer.sent.filter((m) => m.subject.includes('已截止'));
    expect(close).toHaveLength(1);
    expect(close[0].to).toBe('boss@example.com,owner@example.com');
  });

  it('skips a blank 主管 email and a duplicate of the 店長', () => {
    for (const [owner, expected] of [['', 'boss@example.com'], ['BOSS@example.com ', 'boss@example.com']]) {
      const { clock, mailer, run, register } = setup({ ...both, [OWNER_EMAIL_RULE]: owner });
      clock.at('2026-12-08T09:00:00+08:00');
      register('a1', ['2027-01-13'], 'special');
      run();
      expect(mailer.sent.filter((m) => m.subject.includes('待核准')).map((m) => m.to)).toEqual([expected]);
    }
  });

  it('with 寄送 Email 通知 = 否 nothing is sent to anyone', () => {
    const { clock, mailer, repo, run, register } = setup({ ...both, '寄送 Email 通知': '否' });
    clock.at('2026-12-08T09:00:00+08:00');
    register('a1', ['2027-01-13'], 'special');
    run();
    clock.at('2026-12-21T12:05:00+08:00');
    run();
    expect(mailer.sent).toEqual([]);
    expect(repo.listNoticeKeys()).toEqual([]);
  });
});
