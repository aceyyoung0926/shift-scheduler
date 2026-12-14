import { describe, expect, it } from 'vitest';
import { addDays } from '../src/domain/dates';
import { buildDemoData } from '../src/demo/seed';

describe('buildDemoData', () => {
  const data = buildDemoData('2027-01-13');
  const staff = new Map(data.staff.map((s) => [s.id, s]));

  it('starts on the Monday of the anchor week and spans 6 weeks', () => {
    expect(data.periods[0]).toMatchObject({ startDate: '2027-01-11', endDate: '2027-02-21', status: 'published' });
  });

  it('never gives anyone two shifts a day or a shift they cannot work', () => {
    const seen = new Set<string>();
    for (const e of data.roster.filter((x) => x.source !== 'makeup')) {
      const key = `${e.date}/${e.staffId}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      expect(staff.get(e.staffId)!.allowedShifts).toContain(e.shift);
    }
  });

  it('puts exactly one pharmacist on every shift', () => {
    const count = new Map<string, number>();
    for (const e of data.roster) {
      if (staff.get(e.staffId)!.role !== 'pharmacist') continue;
      if (e.source === 'makeup') continue;
      const key = `${e.date}/${e.shift}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    expect(count.size).toBe(42 * 2);
    expect([...count.values()].every((n) => n === 1)).toBe(true);
  });

  it('seeds every kind of leave (and 不排此班) in this and the next period, so every table shows each colour', () => {
    const [period] = data.periods;
    for (const periodId of [period.id, addDays(period.startDate, 42)]) {
      const kinds = new Set((data.leaves ?? []).filter((l) => l.periodId === periodId).map((l) => l.type));
      expect([...kinds].sort()).toEqual(['annual', 'designated', 'special']);
      expect((data.unavailability ?? []).some((u) => u.periodId === periodId)).toBe(true);
    }
  });
});
