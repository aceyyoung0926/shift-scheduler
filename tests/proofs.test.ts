import { describe, expect, it } from 'vitest';
import {
  FakeIdentityVerifier,
  FixedClock,
  InMemoryRepository,
  MemoryPhotoStore,
  MemoryTokenService,
} from '../src/adapters/memory/InMemoryRepository';
import type { AttendanceView } from '../src/app/attendance';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { LeaveFormView } from '../src/app/leaveForms';
import type { Deps, StoredPhoto } from '../src/app/ports';
import { purgeExpiredProofs, type ProofInfo } from '../src/app/proofs';
import type { AttendanceForm, LeaveForm, RosterEntry, Staff } from '../src/domain/types';

const PERIOD = '2026-11-30';
const TUE = '2026-12-08';
const WED = '2026-12-09';
const JPEG = 'aGVsbG8=';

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

const shift = (staffId: string, date: string): RosterEntry => ({ periodId: PERIOD, date, shift: 'early', staffId, source: 'auto' });

function setup(rules: Record<string, string> = {}) {
  const clock = new FixedClock(TUE);
  clock.at(`${TUE}T09:00:00+08:00`);
  const repo = new InMemoryRepository({
    staff: [person('a1'), person('a2'), person('a3')],
    periods: [{ id: PERIOD, startDate: PERIOD, endDate: '2027-01-10', status: 'published' }],
    roster: [shift('a1', TUE), shift('a1', WED), shift('a3', WED)],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', '店長本人（Staff id）': 'a3', ...rules },
  });
  const photos = new MemoryPhotoStore();
  const deps: Deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService(), photos };
  const tokens = new Map<string, string>();
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    if (!tokens.has(who)) {
      tokens.set(who, (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token);
    }
    return handleRequest(deps, { action, token: tokens.get(who)!, ...params });
  };
  const leave = (who = 'a1') => data<LeaveForm>(call(who, 'submitLeaveForm', { kind: 'sick', dates: WED }));
  const late = (who = 'a1') => data<AttendanceForm>(call(who, 'submitAttendance', { date: TUE, late: '07:50', reasonKind: 'traffic' }));
  const attach = (who: string, formType: string, formId: string, extra: Record<string, string> = {}) =>
    call(who, 'addProof', { formType, formId, mimeType: 'image/jpeg', data: JPEG, ...extra });
  /** Sessions last 30 days: sign in again after moving the clock far. */
  const relogin = () => tokens.clear();
  return { clock, repo, photos, deps, call, leave, late, attach, relogin };
}

function data<T>(res: ApiResponse): T {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
}

function error(res: ApiResponse): string {
  if (res.ok) throw new Error('expected an error');
  return `${res.error.code}: ${res.error.message}`;
}

describe('attaching proof photos', () => {
  it('stores up to three photos on either form and marks the form', () => {
    const { call, leave, late, attach, photos } = setup();
    const f = leave();
    expect(f.hasProof).toBe(false);
    // Same instant on purpose: ids must still differ.
    const ids = [0, 1, 2].map(() => data<ProofInfo>(attach('a1', 'leave', f.id)).id);
    expect(new Set(ids).size).toBe(3);
    expect(error(attach('a1', 'leave', f.id))).toMatch('最多 3 張');
    expect(photos.files.size).toBe(3);
    const mine = data<LeaveFormView[]>(call('a1', 'myLeaveForms'));
    expect(mine[0]).toMatchObject({ hasProof: true, can: { proof: true } });
    expect(mine[0].proofs).toHaveLength(3);

    const a = late();
    data<ProofInfo>(attach('a1', 'attendance', a.id));
    const att = data<AttendanceView[]>(call('a1', 'myAttendance'));
    expect(att[0]).toMatchObject({ hasProof: true, can: { proof: true } });
    expect(att[0].proofs).toHaveLength(1);
  });

  it('refuses other people, bad files and unknown forms', () => {
    const { leave, attach } = setup();
    const f = leave();
    expect(error(attach('a2', 'leave', f.id))).toMatch('FORBIDDEN');
    expect(error(attach('a1', 'leave', f.id, { mimeType: 'application/pdf' }))).toMatch('只能上傳照片');
    expect(error(attach('a1', 'leave', f.id, { data: 'not base64!' }))).toMatch('INVALID_INPUT');
    expect(error(attach('a1', 'leave', 'nope'))).toMatch('NOT_FOUND');
    expect(error(attach('a1', 'other', f.id))).toMatch('INVALID_INPUT');
  });

  it('may be removed before approval; the mark follows the photos', () => {
    const { call, leave, attach, photos } = setup();
    const f = leave();
    const p = data<ProofInfo>(attach('a1', 'leave', f.id));
    expect(error(call('a2', 'removeProof', { proofId: p.id }))).toMatch('FORBIDDEN');
    data(call('a1', 'removeProof', { proofId: p.id }));
    expect(photos.files.size).toBe(0);
    const mine = data<LeaveFormView[]>(call('a1', 'myLeaveForms'));
    expect(mine[0]).toMatchObject({ hasProof: false, proofs: [] });
    expect(error(call('a1', 'proofPhoto', { proofId: p.id }))).toMatch('已刪除');
  });

  it('locks the photos once the 店長 approves', () => {
    const { call, leave, late, attach } = setup();
    const f = leave();
    const p = data<ProofInfo>(attach('a1', 'leave', f.id));
    data(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve', proofSeen: 'yes' }));
    expect(error(attach('a1', 'leave', f.id))).toMatch('鎖住');
    expect(error(call('a1', 'removeProof', { proofId: p.id }))).toMatch('鎖住');
    const mine = data<LeaveFormView[]>(call('a1', 'myLeaveForms'));
    expect(mine[0]).toMatchObject({ proofSeen: true, can: { proof: false } });

    const a = late();
    data(call('boss', 'reviewAttendance', { formId: a.id, decision: 'approve' }));
    expect(error(attach('a1', 'attendance', a.id))).toMatch('鎖住');
  });

  it('opens again while a returned form is being fixed', () => {
    const { call, leave, attach } = setup();
    const f = leave();
    data(call('boss', 'reviewLeaveForm', { formId: f.id, decision: 'approve' }));
    data(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'return', note: '請補診斷證明' }));
    data<ProofInfo>(attach('a1', 'leave', f.id));
    data(call('a1', 'resubmitLeaveForm', { formId: f.id, kind: 'sick', dates: WED }));
    expect(error(attach('a1', 'leave', f.id))).toMatch('鎖住');
  });

  it("keeps the 店長本人's own form open until the 主管 decides", () => {
    const { call, leave, attach } = setup();
    const f = leave('a3');
    expect(f.status).toBe('ownerPending');
    data<ProofInfo>(attach('a3', 'leave', f.id));
    data(call('owner', 'reviewLeaveForm', { formId: f.id, decision: 'approve', pay: 'half', deduct: 'yes' }));
    expect(error(attach('a3', 'leave', f.id))).toMatch('鎖住');
  });

  it('lets the 店長 attach to a 代填 form for 30 minutes', () => {
    const { call, attach, clock } = setup();
    const f = data<LeaveForm>(call('boss', 'adminFileLeaveForm', { staffId: 'a1', kind: 'sick', dates: WED }));
    expect(f.status).toBe('ownerPending');
    expect(error(attach('a1', 'leave', f.id))).toMatch('鎖住');
    data<ProofInfo>(attach('boss', 'leave', f.id));
    clock.at(`${TUE}T09:31:00+08:00`);
    expect(error(attach('boss', 'leave', f.id))).toMatch('鎖住');
  });
});

describe('reading proof photos', () => {
  it('serves the applicant, the 店長 and the 主管 only', () => {
    const { call, leave, attach } = setup();
    const f = leave();
    const p = data<ProofInfo>(attach('a1', 'leave', f.id));
    for (const who of ['a1', 'boss', 'owner']) {
      expect(data<StoredPhoto>(call(who, 'proofPhoto', { proofId: p.id }))).toEqual({ mimeType: 'image/jpeg', base64: JPEG });
    }
    expect(error(call('a2', 'proofPhoto', { proofId: p.id }))).toMatch('FORBIDDEN');
    expect(error(call('a2', 'proofPhoto', { proofId: 'nope' }))).toMatch('NOT_FOUND');
    expect(handleRequest(setup().deps, { action: 'proofPhoto', proofId: p.id })).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
  });
});

describe('retention', () => {
  it('deletes photos after the Rules years and keeps the forms', () => {
    const { call, leave, attach, photos, clock, deps, repo, relogin } = setup();
    const f = leave();
    const old = data<ProofInfo>(attach('a1', 'leave', f.id));
    clock.at('2027-06-01T09:00:00+08:00');
    relogin();
    const a = data<AttendanceForm>(call('a1', 'submitAttendance', { date: TUE, early: '15:00', reasonKind: 'health' }));
    const recent = data<ProofInfo>(attach('a1', 'attendance', a.id));

    clock.at('2031-12-08T08:59:59+08:00');
    expect(purgeExpiredProofs(deps)).toBe(0);
    clock.at('2031-12-08T09:00:00+08:00');
    expect(purgeExpiredProofs(deps)).toBe(1);
    expect(photos.files.size).toBe(1);
    relogin();
    expect(error(call('boss', 'proofPhoto', { proofId: old.id }))).toMatch('保存年限');
    expect(data<StoredPhoto>(call('boss', 'proofPhoto', { proofId: recent.id })).base64).toBe(JPEG);
    expect(repo.listLeaveForms('0000-01-01', '9999-12-31').find((x) => x.id === f.id)).toMatchObject({ hasProof: true, kind: 'sick' });
    expect(repo.listProofs().find((p) => p.id === old.id)).toMatchObject({ deletedReason: 'expired' });
    expect(repo.listAudit().map((x) => x.action)).toContain('證明照片到期刪除');
    expect(purgeExpiredProofs(deps)).toBe(0);
  });

  it('follows the Rules row', () => {
    const { leave, attach, clock, deps } = setup({ '證明照片保存（年）': '1' });
    const f = leave();
    data<ProofInfo>(attach('a1', 'leave', f.id));
    clock.at('2027-12-08T09:00:01+08:00');
    expect(purgeExpiredProofs(deps)).toBe(1);
  });
});
