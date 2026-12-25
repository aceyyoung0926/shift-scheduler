import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SheetRepository } from '../src/gas/SheetRepository';
import { SHEETS } from '../src/gas/schema';
import type { Coordination, LeaveRequest } from '../src/domain/types';
import { TabCache, forgetTab, type SharedCache } from '../src/gas/tabCache';

// A minimal in-memory stand-in for the parts of SpreadsheetApp the repository uses.
class FakeSheet {
  constructor(public data: unknown[][]) {}
  getLastRow() {
    return this.data.length;
  }
  getLastColumn() {
    return this.data[0]?.length ?? 0;
  }
  getDataRange() {
    return { getValues: () => this.data.map((r) => [...r]) };
  }
  getRange(row: number, col: number, numRows = 1, numCols = 1) {
    const self = this;
    const range = {
      getValues: () =>
        Array.from({ length: numRows }, (_, i) =>
          Array.from({ length: numCols }, (_, j) => self.data[row - 1 + i]?.[col - 1 + j] ?? ''),
        ),
      setValues: (values: unknown[][]) => {
        values.forEach((r, i) => {
          self.data[row - 1 + i] ??= [];
          r.forEach((v, j) => (self.data[row - 1 + i][col - 1 + j] = v));
        });
        return range;
      },
      clearContent: () => {
        self.data.splice(row - 1, numRows);
        return range;
      },
      setNumberFormat: () => range,
      setFontWeight: () => range,
    };
    return range;
  }
  setFrozenRows() {}
  getFrozenRows() {
    return 1;
  }
  getMaxRows() {
    return 1000;
  }
  deleteRow(row: number) {
    this.data.splice(row - 1, 1);
  }
}

class FakeSpreadsheet {
  sheets = new Map<string, FakeSheet>();
  getSheetByName = vi.fn((name: string) => this.sheets.get(name) ?? null);
  insertSheet(name: string) {
    const s = new FakeSheet([]);
    this.sheets.set(name, s);
    return s;
  }
}

const leave = (id: string, date: string): LeaveRequest => ({
  id,
  periodId: 'P1',
  staffId: 's01',
  date,
  type: 'designated',
  status: 'active',
  submittedAt: '2027-01-01T00:00:00Z',
  cancelledAt: null,
});

describe('SheetRepository read cache', () => {
  let ss: FakeSpreadsheet;
  let repo: SheetRepository;

  beforeEach(() => {
    vi.stubGlobal('LockService', { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) });
    vi.stubGlobal('SpreadsheetApp', { flush: () => {} });
    ss = new FakeSpreadsheet();
    ss.sheets.set(SHEETS.rules.name, new FakeSheet([['名稱', '數值', '說明'], ['A', '1', '']]));
    ss.sheets.set(SHEETS.leaves.name, new FakeSheet([[...SHEETS.leaves.headers]]));
    repo = new SheetRepository(ss as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet, 'Asia/Taipei');
  });

  it('reads a tab from the Sheet once per execution', () => {
    expect(repo.getRules()).toEqual({ A: '1' });
    expect(repo.getRules()).toEqual({ A: '1' });
    expect(repo.readStats()[SHEETS.rules.name]).toMatchObject({ reads: 1, hits: 1 });
  });

  it('sees its own writes: appending drops the tab from the cache', () => {
    repo.addLeaves([leave('L1', '2027-01-12')]);
    expect(repo.listLeaves('2027-01-01', '2027-12-31').map((l) => l.id)).toEqual(['L1']);
    repo.addLeaves([leave('L2', '2027-01-13')]);
    expect(repo.listLeaves('2027-01-01', '2027-12-31').map((l) => l.id)).toEqual(['L1', 'L2']);
  });

  it('sees in-place updates and tab rewrites', () => {
    repo.addLeaves([leave('L1', '2027-01-12'), leave('L2', '2027-01-13')]);
    repo.listLeaves('2027-01-01', '2027-12-31');
    repo.updateLeaves([{ ...leave('L1', '2027-01-12'), status: 'cancelled', cancelledAt: '2027-01-02T00:00:00Z' }]);
    expect(repo.listLeaves('2027-01-01', '2027-12-31').find((l) => l.id === 'L1')?.status).toBe('cancelled');
    repo.replacePeriodLeaves('P1', [leave('L3', '2027-01-14')]);
    expect(repo.listLeaves('2027-01-01', '2027-12-31').map((l) => l.id)).toEqual(['L3']);
  });

  it('協調需求: no tab = none (and none is made by reading); the first one creates it; a row it cannot read is skipped', () => {
    expect(repo.listCoordinations()).toEqual([]);
    expect(ss.sheets.has(SHEETS.coordinations.name)).toBe(false);
    const c: Coordination = {
      id: 'CO-1', periodId: 'P1', staffId: 's01', date: '2027-01-12', type: 'special', message: '拜託', status: 'asking', reason: null,
      submittedAt: '2026-12-20T01:00:00Z', expiresAt: '2026-12-21T01:00:00Z', asks: [{ staffId: 's02', leaveId: 'L1', answer: 'waiting', at: null }], decidedBy: null, decidedAt: null,
    };
    repo.addCoordination(c);
    expect(repo.listCoordinations()).toEqual([c]);
    const next: Coordination = { ...c, status: 'escalated', reason: 'expired', asks: [{ ...c.asks[0], answer: 'expired' }] };
    repo.updateCoordinations([next]);
    expect(repo.listCoordinations()).toEqual([next]);
    const sheet = ss.sheets.get(SHEETS.coordinations.name)!;
    sheet.data.push(sheet.data[1].map((v) => (v === JSON.stringify(next.asks) ? 'oops' : v)));
    expect(repo.listCoordinations()).toEqual([next]);
  });

  it('adds and removes single 不排 rows without rewriting anyone else\'s (a row it cannot read included)', () => {
    const typed = new Date('2027-01-13T00:00:00+08:00');
    vi.stubGlobal('Utilities', { formatDate: (d: Date) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10) });
    const sheet = new FakeSheet([
      ['期別', '人員', '日期', '班別', '備註'],
      ['P1', 's02', '2027-01-13', '早', '手寫'],
      ['P1', 's03', 'typo', '早', ''],
      ['P1', 's01', typed, '早', ''],
    ]);
    ss.sheets.set(SHEETS.unavailability.name, sheet);
    const mine = { periodId: 'P1', staffId: 's01', date: '2027-01-14', shift: 'late' as const };
    repo.addUnavailability([mine]);
    expect(sheet.data).toHaveLength(5);
    expect(sheet.data[1]).toEqual(['P1', 's02', '2027-01-13', '早', '手寫']);
    repo.removeUnavailability([mine, { ...mine, date: '2027-01-13', shift: 'early' }]);
    expect(sheet.data.map((r) => r[1])).toEqual(['人員', 's02', 's03']);
    expect(repo.listUnavailability('2027-01-01', '2027-12-31').map((u) => u.staffId)).toEqual(['s02']);
  });

  it('two requests in turn both keep their 不排 rows: the second one reads under the lock', () => {
    ss.sheets.set(SHEETS.unavailability.name, new FakeSheet([[...SHEETS.unavailability.headers]]));
    const other = new SheetRepository(ss as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet, 'Asia/Taipei');
    const row = (staffId: string) => ({ periodId: 'P1', staffId, date: '2027-01-13', shift: 'early' as const });
    const all = (r: SheetRepository) => r.listUnavailability('2027-01-01', '2027-12-31').map((u) => u.staffId);
    expect(all(other)).toEqual([]); // stale read before the first request writes
    repo.runExclusive(() => repo.addUnavailability([row('s01')]));
    other.runExclusive(() => {
      expect(all(other)).toEqual(['s01']); // so the cap counts it
      other.addUnavailability([row('s02')]);
    });
    expect(all(new SheetRepository(ss as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet, 'Asia/Taipei'))).toEqual(['s01', 's02']);
  });

  it('finds the AuditLog rows of given targets', () => {
    repo.appendAudits([
      { at: 't1', actor: 'x', action: 'A', target: 's01 2027-01-13', detail: 'd' },
      { at: 't2', actor: 'x', action: 'B', target: 's011 2027-01-13', detail: '' },
    ]);
    expect(repo.listAuditsOf(['s01 2027-01-13'])).toEqual([{ at: 't1', actor: 'x', action: 'A', target: 's01 2027-01-13', detail: 'd' }]);
  });

  it('re-reads everything once the script lock is taken (another request may have written)', () => {
    repo.getRules();
    // Someone else changes the Sheet between our first read and our lock.
    ss.sheets.get(SHEETS.rules.name)!.data.push(['B', '2', '']);
    expect(repo.getRules()).toEqual({ A: '1' });
    expect(repo.runExclusive(() => repo.getRules())).toEqual({ A: '1', B: '2' });
  });
});

/** The script cache: one store shared by every execution. */
class FakeCache implements SharedCache {
  store = new Map<string, string>();
  get(key: string) {
    return this.store.get(key) ?? null;
  }
  getAll(keys: string[]) {
    return Object.fromEntries(keys.filter((k) => this.store.has(k)).map((k) => [k, this.store.get(k)!]));
  }
  put(key: string, value: string) {
    this.store.set(key, value);
  }
  putAll(values: Record<string, string>) {
    for (const [k, v] of Object.entries(values)) this.store.set(k, v);
  }
}

describe('SheetRepository shared cache (between requests)', () => {
  const tabs = Object.values(SHEETS).map((d) => d.name);
  let ss: FakeSpreadsheet;
  let cache: FakeCache;
  /** A new repository = a new request. */
  const request = () => new SheetRepository(ss as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet, 'Asia/Taipei', new TabCache(cache, tabs));

  beforeEach(() => {
    vi.stubGlobal('LockService', { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) });
    vi.stubGlobal('SpreadsheetApp', { flush: () => {} });
    ss = new FakeSpreadsheet();
    ss.sheets.set(SHEETS.rules.name, new FakeSheet([['名稱', '數值', '說明'], ['A', '1', '']]));
    ss.sheets.set(SHEETS.leaves.name, new FakeSheet([[...SHEETS.leaves.headers]]));
    cache = new FakeCache();
  });

  it('PersonalNotices: nothing while the tab is missing; the first write makes it, and only the own rows come back', () => {
    const item = { at: '2027-01-11T01:00:00.000Z', staffId: 's01', kind: 'shift' as const, date: '2027-01-12', from: '早班', to: '', by: 'owner' as const, formId: '' };
    expect(request().listPersonalNotices('s01')).toEqual([]);
    expect(ss.sheets.has(SHEETS.personalNotices.name)).toBe(false); // reading creates nothing
    request().addPersonalNotices([item, { ...item, staffId: 's02', kind: 'formRejected', by: 'manager', formId: 'F1' }]);
    expect(ss.sheets.get(SHEETS.personalNotices.name)!.data[0]).toEqual([...SHEETS.personalNotices.headers]);
    expect(request().listPersonalNotices('s01')).toEqual([item]);
    expect(request().listPersonalNotices('s02')).toEqual([{ ...item, staffId: 's02', kind: 'formRejected', by: 'manager', formId: 'F1' }]);
    const att = (['attendanceRejected', 'attendanceVoided'] as const).map((kind) => ({ ...item, staffId: 's03', kind, from: '', to: '', formId: 'A1' }));
    request().addPersonalNotices(att);
    expect(request().listPersonalNotices('s03')).toEqual(att);
  });

  it('a later request reads the tab from the cache, not the Sheet', () => {
    request().getRules();
    const second = request();
    expect(second.getRules()).toEqual({ A: '1' });
    expect(second.readStats()[SHEETS.rules.name]).toMatchObject({ reads: 0, shared: 1 });
  });

  it('a write by one request is seen by the next one', () => {
    const first = request();
    first.listLeaves('2027-01-01', '2027-12-31');
    first.addLeaves([leave('L1', '2027-01-12')]);
    expect(request().listLeaves('2027-01-01', '2027-12-31').map((l) => l.id)).toEqual(['L1']);
  });

  it('old values read before another request wrote are never served after the write', () => {
    const slow = new TabCache(cache, tabs);
    expect(slow.load('Leaves')).toBeNull(); // learns the current generation, then reads the Sheet (old values)…
    forgetTab(cache, 'Leaves'); // …meanwhile another request writes
    slow.store('Leaves', [['id'], ['old']]); // the slow one stores what it read: under the old generation
    expect(new TabCache(cache, tabs).load('Leaves')).toBeNull();
  });

  it('a hand edit (onEdit → forgetTab) reaches the next request', () => {
    request().getRules();
    ss.sheets.get(SHEETS.rules.name)!.data[1][1] = '2';
    expect(request().getRules()).toEqual({ A: '1' }); // no edit event yet: cached
    forgetTab(cache, SHEETS.rules.name);
    expect(request().getRules()).toEqual({ A: '2' });
  });

  it('reads under the script lock always go to the Sheet', () => {
    request().getRules();
    ss.sheets.get(SHEETS.rules.name)!.data.push(['B', '2', '']); // a change the cache missed
    const r = request();
    expect(r.runExclusive(() => r.getRules())).toEqual({ A: '1', B: '2' });
    // …and refresh the cache for the next request.
    expect(request().getRules()).toEqual({ A: '1', B: '2' });
  });

  it('keeps Date cells as Dates and splits a big tab over several entries', () => {
    const tc = new TabCache(cache, tabs);
    const when = new Date('2027-01-12T00:00:00+08:00');
    const big = [['id', '日期', '說明'], ...Array.from({ length: 2000 }, (_, i) => [`r${i}`, when, '說明文字說明文字說明文字'])];
    tc.store('Roster', big);
    expect([...cache.store.keys()].filter((k) => k.startsWith('tab:Roster:')).length).toBeGreaterThan(2);
    const back = new TabCache(cache, tabs).load('Roster')!;
    expect(back).toHaveLength(2001);
    expect(back[5][1]).toBeInstanceOf(Date);
    expect((back[5][1] as Date).getTime()).toBe(when.getTime());
  });

  it('never shares Punches (an IMPORTRANGE changes without edit events)', () => {
    const tc = new TabCache(cache, tabs);
    tc.store('Punches', [['人員'], ['s01']]);
    expect(tc.load('Punches')).toBeNull();
  });
});
