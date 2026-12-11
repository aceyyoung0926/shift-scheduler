import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SheetRepository } from '../src/gas/SheetRepository';
import { SHEETS } from '../src/gas/schema';
import type { LeaveRequest } from '../src/domain/types';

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

  it('re-reads everything once the script lock is taken (another request may have written)', () => {
    repo.getRules();
    // Someone else changes the Sheet between our first read and our lock.
    ss.sheets.get(SHEETS.rules.name)!.data.push(['B', '2', '']);
    expect(repo.getRules()).toEqual({ A: '1' });
    expect(repo.runExclusive(() => repo.getRules())).toEqual({ A: '1', B: '2' });
  });
});
