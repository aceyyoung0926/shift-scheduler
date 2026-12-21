import { describe, expect, it } from 'vitest';
import { InMemoryRepository } from '../src/adapters/memory/InMemoryRepository';
import type { RequirementRow } from '../src/app/ports';
import { defaultRequirementRows, loadRequirements, missingWeekRows } from '../src/app/requirements';
import { addDays } from '../src/domain/dates';
import { baseNeedOn, capsOn, needOn } from '../src/scheduler/days';
import type { Requirements } from '../src/scheduler/types';

const MON = '2027-01-11';
const day = (i: number) => addDays(MON, i);
const repoOf = (requirements: RequirementRow[]) => new InMemoryRepository({ staff: [], periods: [], roster: [], requirements });
/** Total people (藥師 + 助理) of one shift, min / ideal, Monday → Sunday. */
const totals = (req: Requirements, shift: 'early' | 'late', k: 'min' | 'ideal') =>
  [0, 1, 2, 3, 4, 5, 6].map((i) => baseNeedOn(req, day(i), shift, 'pharmacist')[k] + baseNeedOn(req, day(i), shift, 'assistant')[k]);

describe('Requirements: one row set per day of the week', () => {
  it('defaults are the owner\'s numbers (2026-12-21), one pharmacist on every shift', () => {
    const req = loadRequirements(repoOf([]));
    expect(totals(req, 'early', 'ideal')).toEqual([5, 4, 4, 4, 4, 4, 3]);
    expect(totals(req, 'early', 'min')).toEqual([4, 4, 4, 4, 4, 3, 3]);
    expect(totals(req, 'late', 'ideal')).toEqual([4, 3, 3, 3, 3, 3, 3]);
    expect(totals(req, 'late', 'min')).toEqual([3, 3, 3, 3, 3, 3, 3]);
    for (let i = 0; i < 7; i++) for (const s of ['early', 'late'] as const) expect(baseNeedOn(req, day(i), s, 'pharmacist')).toEqual({ min: 1, ideal: 1 });
  });

  it('seeds 28 rows, 週一 … 週日, and reading them back gives the same numbers', () => {
    const rows = defaultRequirementRows();
    expect(rows).toHaveLength(28);
    expect([...new Set(rows.map((r) => r.dayType))]).toEqual(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
    const req = loadRequirements(repoOf(rows));
    expect(totals(req, 'early', 'ideal')).toEqual([5, 4, 4, 4, 4, 4, 3]);
  });

  it('an old tab (平日 / 週六 / 週日 only) still reads: 平日 covers Monday–Friday, the default Monday does not shadow it', () => {
    const old: RequirementRow[] = [
      { dayType: 'weekday', shift: 'early', role: 'assistant', min: 2, ideal: 5 },
      { dayType: 'weekday', shift: 'early', role: 'pharmacist', min: 1, ideal: 1 },
    ];
    const req = loadRequirements(repoOf(old));
    for (let i = 0; i < 5; i++) expect(baseNeedOn(req, day(i), 'early', 'assistant')).toEqual({ min: 2, ideal: 5 });
    // A slot 平日 does not name keeps the defaults, Monday's own included.
    expect(baseNeedOn(req, MON, 'late', 'assistant')).toEqual({ min: 2, ideal: 3 });
    expect(baseNeedOn(req, day(1), 'late', 'assistant')).toEqual({ min: 2, ideal: 2 });
  });

  it('a 週一 row wins over 平日 whatever the order; the other weekdays keep 平日', () => {
    const rows: RequirementRow[] = [
      { dayType: 'monday', shift: 'early', role: 'assistant', min: 3, ideal: 6 },
      { dayType: 'weekday', shift: 'early', role: 'assistant', min: 2, ideal: 2 },
    ];
    const req = loadRequirements(repoOf(rows));
    expect(baseNeedOn(req, MON, 'early', 'assistant')).toEqual({ min: 3, ideal: 6 });
    expect(baseNeedOn(req, day(7), 'early', 'assistant')).toEqual({ min: 3, ideal: 6 });
    expect(baseNeedOn(req, day(4), 'early', 'assistant')).toEqual({ min: 2, ideal: 2 });
  });

  it('ideal below min keeps min', () => {
    const req = loadRequirements(repoOf([{ dayType: 'tuesday', shift: 'late', role: 'assistant', min: 3, ideal: 1 }]));
    expect(baseNeedOn(req, day(1), 'late', 'assistant')).toEqual({ min: 3, ideal: 3 });
  });

  it('setupSheets adds only the missing 週一…週日 rows, each with the value it has today (no headcount changes)', () => {
    const old: RequirementRow[] = [
      { dayType: 'weekday', shift: 'early', role: 'assistant', min: 2, ideal: 5 },
      { dayType: 'saturday', shift: 'early', role: 'assistant', min: 1, ideal: 1 },
      { dayType: 'tuesday', shift: 'late', role: 'assistant', min: 0, ideal: 0 },
    ];
    const before = loadRequirements(repoOf(old));
    const added = missingWeekRows(before, old);
    expect(added).toHaveLength(28 - 2); // saturday early assistant and tuesday late assistant exist
    expect(added.find((r) => r.dayType === 'wednesday' && r.shift === 'early' && r.role === 'assistant')).toMatchObject({ min: 2, ideal: 5 });
    const after = loadRequirements(repoOf([...old, ...added]));
    for (let i = 0; i < 14; i++)
      for (const s of ['early', 'late'] as const)
        for (const r of ['pharmacist', 'assistant'] as const) expect(baseNeedOn(after, day(i), s, r)).toEqual(baseNeedOn(before, day(i), s, r));
    expect(missingWeekRows(after, [...old, ...added])).toEqual([]);
  });

  it('special days and caps work on the per-day numbers: holiday = min, early-only day has no late shift, Monday early not capped', () => {
    const req = loadRequirements(repoOf(defaultRequirementRows()));
    expect(needOn(req, { date: MON, kind: 'holiday', note: '', overtimeQuota: 0 }, MON, 'early', 'assistant')).toEqual({ min: 3, ideal: 3, cap: 3 });
    expect(needOn(req, { date: MON, kind: 'earlyOnly', note: '', overtimeQuota: 0 }, MON, 'late', 'assistant')).toEqual({ min: 0, ideal: 0, cap: 0 });
    expect(needOn(req, { date: MON, kind: 'overtime', note: '', overtimeQuota: 0 }, MON, 'early', 'assistant').min).toBe(0);
    const caps = { late: 4, weekendEarly: 4, weekendLate: 3 };
    expect(capsOn(req, undefined, MON, 'early', caps).total).toBeUndefined();
    expect(capsOn(req, undefined, MON, 'late', caps).total).toBe(4);
    expect(capsOn(req, undefined, day(5), 'early', caps).total).toBe(4);
    expect(capsOn(req, undefined, day(6), 'late', caps).total).toBe(3);
  });
});
