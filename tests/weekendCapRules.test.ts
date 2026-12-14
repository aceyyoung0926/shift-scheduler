import { describe, expect, it } from 'vitest';
import { InMemoryRepository } from '../src/adapters/memory/InMemoryRepository';
import { loadRules, RULE_DEFAULTS, RULE_NOTES, weekendShiftCaps } from '../src/app/rules';

describe('週末早／晚班人數上限 rules', () => {
  it('defaults are 4 early / 3 late and have a note for the manager', () => {
    expect(RULE_DEFAULTS['週末早班人數上限']).toBe(4);
    expect(RULE_DEFAULTS['週末晚班人數上限']).toBe(3);
    expect(RULE_NOTES['週末早班人數上限']).toContain('週六');
    expect(weekendShiftCaps(loadRules(new InMemoryRepository({ staff: [], periods: [], roster: [] })))).toEqual({ early: 4, late: 3 });
  });
  it('reads the sheet value; blank, 0 or junk fall back to the default (never lifts the ceiling)', () => {
    const caps = (rules: Record<string, string>) => weekendShiftCaps(loadRules(new InMemoryRepository({ staff: [], periods: [], roster: [], rules })));
    expect(caps({ '週末早班人數上限': '5', '週末晚班人數上限': '2' })).toEqual({ early: 5, late: 2 });
    expect(caps({ '週末早班人數上限': '', '週末晚班人數上限': '0' })).toEqual({ early: 4, late: 3 });
    expect(caps({ '週末早班人數上限': 'x', '週末晚班人數上限': '2.5' })).toEqual({ early: 4, late: 3 });
  });
});
