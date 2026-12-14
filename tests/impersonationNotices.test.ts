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
import { flushOutbox } from '../src/app/formNotices';
import { SUPPRESSED_ACTION } from '../src/app/impersonation';
import type { Deps } from '../src/app/ports';
import type { LeaveForm, Staff } from '../src/domain/types';

const PERIOD = '2026-11-30';
const TUE = '2026-12-08';
const WED = '2026-12-09';
const APP = 'https://example.github.io/shift-scheduler/';

const person = (id: string): Staff => ({
  id,
  name: id.toUpperCase(),
  shortName: id[0],
  role: 'assistant',
  allowedShifts: ['early', 'late'],
  email: `${id}@example.com`,
  startDate: null,
  endDate: null,
});

function setup(withOutbox: boolean) {
  const clock = new FixedClock(TUE);
  clock.at(`${TUE}T09:00:00+08:00`);
  const repo = new InMemoryRepository({
    staff: [person('a1'), person('a2'), person('a3')],
    periods: [{ id: PERIOD, startDate: PERIOD, endDate: '2027-01-10', status: 'published' }],
    roster: [
      { periodId: PERIOD, date: WED, shift: 'early', staffId: 'a1', source: 'auto' },
      { periodId: PERIOD, date: '2026-12-10', shift: 'early', staffId: 'a2', source: 'auto' },
    ],
    rules: {
      [MANAGER_EMAIL_RULE]: 'boss@example.com',
      [OWNER_EMAIL_RULE]: 'owner@example.com',
      '店長本人（Staff id）': 'a3',
      '寄送 Email 通知': '是',
    },
  });
  const mailer = new RecordingMailer();
  const outbox = withOutbox ? new MemoryOutbox() : undefined;
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), mailer, appUrl: APP, outbox };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}): ApiResponse => {
    if (!tokens.has(who)) tokens.set(who, (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token);
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const submit = (who: string, extra: Record<string, string> = {}) => {
    const res = call(who, 'submitLeaveForm', { kind: 'sick', dates: WED, proof: 'no', ...extra });
    if (!res.ok) throw new Error(res.error.message);
    return res.data as LeaveForm;
  };
  /** Everything that could have gone out: sent now, or still waiting in the outbox then flushed. */
  const everythingSent = () => {
    flushOutbox(deps);
    return mailer.sent.map((m) => m.to).sort();
  };
  const suppressed = () => repo.listAudit().filter((a) => a.action === SUPPRESSED_ACTION);
  return { repo, mailer, outbox, deps, call, submit, everythingSent, suppressed };
}

describe.each([
  ['with an outbox (Apps Script)', true],
  ['without an outbox (sent in the request)', false],
])('模擬中不寄通知 — %s', (_name, withOutbox) => {
  it('normal behaviour is unchanged when not acting', () => {
    const { submit, everythingSent, suppressed } = setup(withOutbox);
    submit('a1');
    expect(everythingSent()).toEqual(['boss@example.com', 'owner@example.com']);
    expect(suppressed()).toEqual([]);
  });

  it('applicant-side action while acting: saved, no mail, audit notes the suppression', () => {
    const { repo, submit, everythingSent, suppressed, mailer, outbox } = setup(withOutbox);
    const form = submit('owner', { actAs: 'a1' });
    expect(form.staffId).toBe('a1');
    expect(everythingSent()).toEqual([]);
    expect(mailer.sent).toEqual([]);
    expect(outbox?.list() ?? []).toEqual([]);
    expect(suppressed().map((a) => a.target).sort()).toEqual(['boss@example.com', 'owner@example.com']);
    expect(suppressed().every((a) => a.actor === 'owner@example.com 模擬 a1@example.com')).toBe(true);
    // the action's own audit line is still written
    expect(repo.listAudit().some((a) => a.actor === 'owner@example.com 模擬 a1@example.com' && a.action !== SUPPRESSED_ACTION)).toBe(true);
  });

  it('reviewer-side action while acting as the 店長: applicant is not mailed', () => {
    const { call, submit, everythingSent, mailer, suppressed } = setup(withOutbox);
    const form = submit('a1');
    expect(everythingSent()).toHaveLength(2);
    const before = mailer.sent.length;
    const res = call('owner', 'reviewLeaveForm', { formId: form.id, decision: 'return', note: 'x', actAs: 'manager' });
    expect(res.ok).toBe(true);
    expect(everythingSent()).toHaveLength(before);
    expect(suppressed().map((a) => a.target)).toContain('a1@example.com');
  });

  it('a mail suppressed while acting is not recorded as sent, so the real event still mails', () => {
    const { repo, submit, everythingSent } = setup(withOutbox);
    submit('owner', { actAs: 'a1' });
    expect(repo.listNoticeKeys()).toEqual([]);
    submit('a2', { dates: '2026-12-10' });
    expect(everythingSent()).toEqual(['boss@example.com', 'owner@example.com']);
  });
});
