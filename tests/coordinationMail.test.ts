import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryOutbox, MemoryTokenService, RecordingMailer } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { CoordinationResult } from '../src/app/coordination';
import { flushOutbox } from '../src/app/formNotices';
import { SUPPRESSED_ACTION } from '../src/app/impersonation';
import type { RegistrationView } from '../src/app/leave';
import { runSchedule } from '../src/app/notify';
import type { Deps, Mail, Mailer } from '../src/app/ports';
import { RULE_DEFAULTS, RULE_NOTES } from '../src/app/rules';
import type { Staff } from '../src/domain/types';
import { askedHtml, mineHtml } from '../web/src/coordinationHtml';
import { splitCoLink } from '../web/src/mailLink';
import { hiding } from './hiding';

// No test here (or anywhere) sends real mail: every Mailer is a fake.

const WED = '2027-01-13';
const APP = 'https://example.com/';

/** Fails for the addresses in `broken`, like MailApp does for one it does not accept. */
class PickyMailer extends RecordingMailer implements Mailer {
  readonly broken = new Set<string>();
  override send(mail: Mail): void {
    if (this.broken.has(mail.to)) throw new Error('Invalid email');
    super.send(mail);
  }
}

function setup(o: { rules?: Record<string, string>; noEmail?: string[]; quota?: number } = {}) {
  const clock = new FixedClock('2026-12-08');
  clock.at('2026-12-08T09:00:00+08:00');
  const person = (id: string): Staff => ({
    id, name: id.toUpperCase(), shortName: id[0], role: 'assistant', allowedShifts: ['early', 'late'],
    email: o.noEmail?.includes(id) ? '' : `${id}@example.com`, startDate: null, endDate: null,
  });
  const repo = new InMemoryRepository({
    staff: ['a1', 'a2', 'a3', 'a4', 'a5'].map(person),
    periods: [
      { id: '2026-11-30', startDate: '2026-11-30', endDate: '2027-01-10', status: 'published' },
      { id: '2027-01-11', startDate: '2027-01-11', endDate: '2027-02-21', status: 'registering' },
    ],
    roster: [],
    leaves: ['a1', 'a2'].map((staffId) => ({
      id: `L-${staffId}`, periodId: '2027-01-11', staffId, date: WED, type: 'designated', status: 'active', submittedAt: '2026-12-07T05:00:00Z', cancelledAt: null,
    })),
    // As live today: the other notices are off, and there is no row for the 協調 mail.
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', '寄送 Email 通知': '否', ...o.rules },
  });
  const mailer = new PickyMailer(o.quota ?? 100);
  const outbox = new MemoryOutbox();
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), mailer, appUrl: APP, outbox };
  const call = (who: string, action: string, params: Record<string, string> = {}): ApiResponse => {
    const token = (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token;
    return handleRequest(deps, { action, token, ...params });
  };
  const ask = (who = 'a3', more: Record<string, string> = {}) => call(who, 'requestCoordination', { date: WED, type: 'special', ...more });
  const mine = (who = 'a3') => (call(who, 'registration') as { data: RegistrationView }).data.coordination!.mine;
  const to = () => mailer.sent.map((m) => m.to).sort();
  const audit = (action: string) => repo.listAudit().filter((a) => a.action === action).map((a) => a.detail);
  return { deps, repo, mailer, outbox, clock, call, ask, mine, to, audit };
}
const result = (res: ApiResponse) => (res as { data: CoordinationResult }).data;
const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);
afterEach(() => vi.restoreAllMocks());

describe('協調詢問信', () => {
  it('goes to every asked colleague and nobody else, though 寄送 Email 通知 is 否', () => {
    const { ask, to, mine, outbox } = setup();
    expect(result(ask())).toEqual({ status: 'asking', asked: 2, unreached: [] });
    expect(to()).toEqual(['a1@example.com', 'a2@example.com']);
    expect(mine()[0].unreached).toEqual([]);
    expect(outbox.list()).toEqual([]);
  });

  it('says who wants which day, until when, and the kind of leave, and links to the request', () => {
    const { ask, mailer, repo } = setup();
    ask('a3', { message: '家裡有事' });
    const mail = mailer.sent[0];
    expect(mail.subject).toBe('【藥局排班】A3 想請你讓出 1/13（三）的休假，請回覆');
    expect(mail.body).toContain('A3 想在 1/13（三）休假');
    expect(mail.body).toContain('A3 說：「家裡有事」');
    expect(mail.body).toContain('請在 12/9（三）09:00 前');
    expect(mail.body).toContain(`${APP}?co=${repo.listCoordinations()[0].id}`);
    expect(mail.body.match(/https?:/g)).toHaveLength(1); // nothing to agree or refuse with outside the app
    expect(mail.body).toContain('\n假別：特休\n');
  });

  it('leaves out a kind that rosters hide from colleagues', () => {
    const { ask, mailer } = setup();
    hiding('special', () => ask('a3'));
    expect(mailer.sent[0].body).toContain('A3 想在 1/13（三）休假');
    expect(mailer.sent[0].body).not.toMatch(/假別|特休|null|undefined/);
  });

  it('answers, results, and the 店長 / 主管 step send no mail', () => {
    const { ask, call, mailer, repo } = setup();
    ask();
    const coordinationId = repo.listCoordinations()[0].id;
    call('a1', 'answerCoordination', { coordinationId, answer: 'refuse' });
    call('a2', 'answerCoordination', { coordinationId, answer: 'refuse' });
    expect(call('boss', 'adminDecideCoordination', { coordinationId, decision: 'approve' }).ok).toBe(true);
    expect(mailer.sent).toHaveLength(2);
  });

  it('leaves every other notice switched off', () => {
    const { deps, ask, mailer, repo } = setup();
    ask();
    expect(runSchedule(deps, mailer, { appUrl: APP }).dryRun).toBe(true);
    flushOutbox(deps);
    expect(mailer.sent).toHaveLength(2);
    expect(repo.listNoticeKeys().every((k) => k.startsWith('co:'))).toBe(true);
  });
});

describe('寄送協調 Email', () => {
  it('is 是 by default and explained in the Rules tab', () => {
    expect(RULE_DEFAULTS['寄送協調 Email']).toBe('是');
    expect(RULE_NOTES['寄送協調 Email']).toContain('寄送 Email 通知');
  });

  it.each(['否', 'no'])('%s: no mail, even with 寄送 Email 通知 = 是; the request stands and names who to remind', (value) => {
    const { ask, mailer, mine, audit, repo } = setup({ rules: { '寄送協調 Email': value, '寄送 Email 通知': '是' } });
    expect(result(ask())).toEqual({ status: 'asking', asked: 2, unreached: ['A1', 'A2'] });
    expect(mailer.sent).toEqual([]);
    expect(repo.listNoticeKeys()).toEqual([]);
    expect(mine()[0].unreached).toEqual(['A1', 'A2']);
    expect(audit('通知（試跑）')).toHaveLength(2);
  });

  it('an empty cell counts as 是', () => {
    const { ask, to } = setup({ rules: { '寄送協調 Email': '' } });
    ask();
    expect(to()).toHaveLength(2);
  });
});

describe('沒寄到', () => {
  it('a colleague without Email: the other is mailed, the applicant reads the name, the request shows in the app', () => {
    const { ask, to, mine, call, audit, repo } = setup({ noEmail: ['a1'] });
    expect(result(ask()).unreached).toEqual(['A1']);
    expect(to()).toEqual(['a2@example.com']);
    expect(audit('協調：Email 沒寄到')[0]).toContain('a1 沒有 Email');
    expect(repo.listCoordinations()[0].asks.map((a) => a.staffId)).toEqual(['a1', 'a2']);
    expect((call('a2', 'registration') as { data: RegistrationView }).data.coordination!.asked).toHaveLength(1);
    expect(mineHtml({ hours: 24, mine: mine(), asked: [] }, false)).toContain('Email 沒有寄到：A1');
  });

  it('a refused address does not stop the next one', () => {
    quiet();
    const { ask, mailer, to } = setup();
    mailer.broken.add('a1@example.com');
    expect(result(ask())).toEqual({ status: 'asking', asked: 2, unreached: ['A1'] });
    expect(to()).toEqual(['a2@example.com']);
  });

  it('the daily quota runs out: only the rest is unreached', () => {
    quiet();
    const { ask, to } = setup({ quota: 1 });
    expect(result(ask()).unreached).toEqual(['A2']);
    expect(to()).toEqual(['a1@example.com']);
  });

  it('a broken mail service or notice log never fails the request', () => {
    quiet();
    const down = setup();
    down.mailer.remainingQuota = () => { throw new Error('service down'); };
    expect(result(down.ask())).toEqual({ status: 'asking', asked: 2, unreached: ['A1', 'A2'] });

    const log = setup();
    vi.spyOn(log.repo, 'appendNotices').mockImplementation(() => { throw new Error('sheet busy'); });
    vi.spyOn(log.repo, 'listNoticeKeys').mockImplementation(() => { throw new Error('sheet busy'); });
    expect(result(log.ask())).toEqual({ status: 'asking', asked: 2 });
    expect(log.repo.listCoordinations()).toHaveLength(1);
  });

  it('stays listed after that colleague answered in the app: the applicant must not learn who refused', () => {
    const { ask, call, mine, repo } = setup({ noEmail: ['a1'] });
    ask();
    const { id, asks } = repo.listCoordinations()[0];
    expect(asks).toHaveLength(2);
    repo.updateCoordinations([{ ...repo.listCoordinations()[0], asks: asks.map((a) => (a.staffId === 'a1' ? { ...a, answer: 'refused' } : a)) }]);
    expect(mine()[0]).toMatchObject({ id, refused: 1, unreached: ['A1'] });
    call('a2', 'answerCoordination', { coordinationId: id, answer: 'refuse' });
    expect(mine()[0]).toMatchObject({ status: 'escalated', unreached: [] }); // nobody to remind any more
  });
});

describe('不重複寄', () => {
  it('a double tap or a retried request mails once', () => {
    const { ask, mailer } = setup();
    expect(ask().ok).toBe(true);
    for (let i = 0; i < 3; i++) expect(ask()).toMatchObject({ ok: false, error: { code: 'ALREADY' } });
    expect(mailer.sent).toHaveLength(2);
  });

  it('a request that is refused mails nobody', () => {
    const { call, mailer } = setup();
    expect(call('a3', 'requestCoordination', { date: '2027-01-14', type: 'designated' }).ok).toBe(false);
    expect(mailer.sent).toEqual([]);
  });

  it('變身: nothing leaves, and the page does not claim it did', () => {
    const { call, mailer, repo, audit } = setup();
    const res = call('owner', 'requestCoordination', { actAs: 'a3', date: WED, type: 'designated' });
    expect(result(res)).toEqual({ status: 'asking', asked: 2, unreached: ['A1', 'A2'] });
    expect(mailer.sent).toEqual([]);
    expect(repo.listNoticeKeys()).toEqual([]);
    expect(audit(SUPPRESSED_ACTION)).toHaveLength(2);
  });
});

describe('信裡的連結', () => {
  it('is taken off the address, the rest of the query stays', () => {
    expect(splitCoLink('?co=CO-1&me=a1')).toEqual({ id: 'CO-1', rest: '?me=a1' });
    expect(splitCoLink('?co=CO-1')).toEqual({ id: 'CO-1', rest: '' });
    expect(splitCoLink('')).toEqual({ id: '', rest: '' });
  });

  it('marks that request among several', () => {
    const one = (id: string) => ({ id, date: WED, name: 'A3', message: '', expiresAt: '2026-12-09T01:00:00Z', free: false });
    const html = askedHtml({ hours: 24, mine: [], asked: [one('CO-1'), one('CO-2')] }, '', false, 'CO-2');
    expect(html.match(/co-linked/g)).toHaveLength(1);
    expect(html.indexOf('co-linked')).toBeGreaterThan(html.indexOf('CO-1'));
  });
});
