import { describe, expect, it } from 'vitest';
import { capsOn, countFlag } from '../src/scheduler/days';
import { PLAN_REQUIREMENTS } from './scheduler/fixtures';

const MIN = { pharmacist: 1, assistant: 2 };

describe('countFlag (abnormal 人數)', () => {
  it('is normal at or above the minimum when there is no ceiling', () => {
    expect(countFlag({ pharmacist: 1, assistant: 2 }, MIN, { pharmacist: null, assistant: null })).toBeNull();
    expect(countFlag({ pharmacist: 2, assistant: 5 }, MIN, null)).toBeNull();
  });

  it('is short when a role is below its minimum (the red 缺口), including no pharmacist', () => {
    expect(countFlag({ pharmacist: 1, assistant: 1 }, MIN, null)).toBe('short');
    expect(countFlag({ pharmacist: 0, assistant: 4 }, MIN, null)).toBe('short');
  });

  it('is over when a role exceeds its ceiling', () => {
    expect(countFlag({ pharmacist: 1, assistant: 3 }, MIN, { pharmacist: 1, assistant: 2 })).toBe('over');
    expect(countFlag({ pharmacist: 1, assistant: 2 }, MIN, { pharmacist: 1, assistant: 2 })).toBeNull();
  });

  it('without minimums (non-manager / old cache) still flags people but no pharmacist', () => {
    expect(countFlag({ pharmacist: 0, assistant: 2 }, null, undefined)).toBe('short');
    expect(countFlag({ pharmacist: 0, assistant: 0 }, null, undefined)).toBeNull();
    expect(countFlag({ pharmacist: 1, assistant: 0 }, null, undefined)).toBeNull();
  });
});

describe('capsOn', () => {
  const day = '2027-03-02'; // Tuesday
  it('has no ceiling on an ordinary day', () => {
    expect(capsOn(PLAN_REQUIREMENTS, undefined, day, 'early')).toEqual({ pharmacist: null, assistant: null });
  });
  it('holiday: no more than the minimum; early-only: no late shift; overtime: never over (sign-ups only)', () => {
    const min = PLAN_REQUIREMENTS.weekday.early;
    expect(capsOn(PLAN_REQUIREMENTS, { date: day, kind: 'holiday', note: '', overtimeQuota: 0 }, day, 'early')).toEqual({ pharmacist: min.pharmacist.min, assistant: min.assistant.min });
    expect(capsOn(PLAN_REQUIREMENTS, { date: day, kind: 'earlyOnly', note: '除夕', overtimeQuota: 0 }, day, 'late')).toEqual({ pharmacist: 0, assistant: 0 });
    expect(capsOn(PLAN_REQUIREMENTS, { date: day, kind: 'overtime', note: '', overtimeQuota: 2 }, day, 'early')).toEqual({ pharmacist: null, assistant: null });
  });
});

describe('晚班人數上限 (total ceiling of the late shift)', () => {
  const NONE = { pharmacist: null, assistant: null };
  it('capsOn carries the total only for the late shift', () => {
    const day = '2027-03-02';
    expect(capsOn(PLAN_REQUIREMENTS, undefined, day, 'late', 4)).toEqual({ ...NONE, total: 4 });
    expect(capsOn(PLAN_REQUIREMENTS, undefined, day, 'early', 4)).toEqual(NONE);
    expect(capsOn(PLAN_REQUIREMENTS, { date: day, kind: 'overtime', note: '', overtimeQuota: 2 }, day, 'late', 4)).toEqual({ ...NONE, total: 4 });
  });
  it('is over when both roles together exceed it, even if each role is within its own ceiling', () => {
    expect(countFlag({ pharmacist: 1, assistant: 4 }, MIN, { ...NONE, total: 4 })).toBe('over');
    expect(countFlag({ pharmacist: 1, assistant: 3 }, MIN, { ...NONE, total: 4 })).toBeNull();
  });
  it('is still short (not over) when a role is below its minimum', () => {
    expect(countFlag({ pharmacist: 0, assistant: 5 }, MIN, { ...NONE, total: 4 })).toBe('short');
  });
  it('is normal without a total', () => {
    expect(countFlag({ pharmacist: 2, assistant: 6 }, MIN, NONE)).toBeNull();
  });
});

describe('週末早／晚班人數上限 (capsOn)', () => {
  const NONE = { pharmacist: null, assistant: null };
  const caps = { late: 4, weekendEarly: 4, weekendLate: 3 };
  const sat = '2027-03-06';
  const sun = '2027-03-07';
  const tue = '2027-03-02';
  it('weekend early / late carry the weekend totals; the weekend late cap replaces the 晚班人數上限', () => {
    expect(capsOn(PLAN_REQUIREMENTS, undefined, sat, 'early', caps)).toEqual({ ...NONE, total: 4 });
    expect(capsOn(PLAN_REQUIREMENTS, undefined, sun, 'late', caps)).toEqual({ ...NONE, total: 3 });
  });
  it('weekdays: no early total, the late total stays the 晚班人數上限', () => {
    expect(capsOn(PLAN_REQUIREMENTS, undefined, tue, 'early', caps)).toEqual(NONE);
    expect(capsOn(PLAN_REQUIREMENTS, undefined, tue, 'late', caps)).toEqual({ ...NONE, total: 4 });
  });
  it('a holiday on a weekday is not a weekend; a holiday on Saturday is', () => {
    expect(capsOn(PLAN_REQUIREMENTS, { date: tue, kind: 'holiday', note: '', overtimeQuota: 0 }, tue, 'early', caps).total).toBeUndefined();
    expect(capsOn(PLAN_REQUIREMENTS, { date: sat, kind: 'holiday', note: '', overtimeQuota: 0 }, sat, 'early', caps).total).toBe(4);
  });
  it('a weekend day over the caps is abnormal (red), at the cap is not', () => {
    const MIN = { pharmacist: 1, assistant: 2 };
    const max = capsOn(PLAN_REQUIREMENTS, undefined, sat, 'early', caps);
    expect(countFlag({ pharmacist: 1, assistant: 4 }, MIN, max)).toBe('over');
    expect(countFlag({ pharmacist: 1, assistant: 3 }, MIN, max)).toBeNull();
  });
});
