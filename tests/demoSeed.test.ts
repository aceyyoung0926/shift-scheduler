import { describe, expect, it } from 'vitest';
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
});
