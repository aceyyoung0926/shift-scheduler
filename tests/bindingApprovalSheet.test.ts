import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SheetRepository } from '../src/gas/SheetRepository';
import { SHEETS } from '../src/gas/schema';
import { UNSHARED_TABS } from '../src/gas/tabCache';

// Same minimal SpreadsheetApp stand-in as sheetRepositoryCache.test.ts, only what these tabs touch.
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
      getValues: () => Array.from({ length: numRows }, (_, i) => Array.from({ length: numCols }, (_, j) => self.data[row - 1 + i]?.[col - 1 + j] ?? '')),
      setValues: (values: unknown[][]) => {
        values.forEach((r, i) => {
          self.data[row - 1 + i] ??= [];
          r.forEach((v, j) => (self.data[row - 1 + i][col - 1 + j] = v));
        });
        return range;
      },
      setNumberFormat: () => range,
    };
    return range;
  }
}

class FakeSpreadsheet {
  sheets = new Map<string, FakeSheet>();
  getSheetByName = (name: string) => this.sheets.get(name) ?? null;
}

const AT = '2026-12-14T05:44:12.000Z';

describe('手機核准 tabs in SheetRepository', () => {
  let ss: FakeSpreadsheet;
  let repo: SheetRepository;

  beforeEach(() => {
    vi.stubGlobal('LockService', { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) });
    vi.stubGlobal('SpreadsheetApp', { flush: () => {} });
    ss = new FakeSpreadsheet();
    ss.sheets.set(SHEETS.bindingRequests.name, new FakeSheet([[...SHEETS.bindingRequests.headers]]));
    ss.sheets.set(SHEETS.bindingDecisions.name, new FakeSheet([[...SHEETS.bindingDecisions.headers]]));
    repo = new SheetRepository(ss as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet, 'Asia/Taipei');
  });

  const requests = () => ss.sheets.get('BindingRequests')!;

  it('reads the IMPORTRANGE rows: numeric ids, blank rows and unknown values skipped', () => {
    requests().data.push(
      [12, 's05', '王小明', AT, 'first', 'iPhone · Safari', 4821, 'pending', '', ''],
      ['', '', '', '', '', '', '', '', '', ''],
      [13, 's06', '陳', AT, 'weird', 'x', '1111', 'pending', '', ''],
      [14, 's07', '林', new Date(AT), 'Change', 'Android · Chrome', '0042', 'APPROVED', 'T01', '2026-12-14T05:50:00.000Z'],
    );
    expect(repo.listBindingRequests()).toEqual([
      { id: '12', staffId: 's05', staffName: '王小明', requestedAt: AT, kind: 'first', device: 'iPhone · Safari', checkCode: '4821', status: 'pending', decidedBy: null, decidedAt: null },
      // A date-time cell comes back as the same text, milliseconds included, so a decision still matches.
      { id: '14', staffId: 's07', staffName: '林', requestedAt: AT, kind: 'change', device: 'Android · Chrome', checkCode: '0042', status: 'approved', decidedBy: 'T01', decidedAt: '2026-12-14T05:50:00.000Z' },
    ]);
  });

  it('appends decisions below the existing rows and never touches them', () => {
    repo.appendBindingDecisions([{ id: '12', requestedAt: AT, decision: 'approved', decidedBy: 's06', decidedAt: '2026-12-14T05:46:00.000Z' }]);
    repo.appendBindingDecisions([{ id: '13', requestedAt: AT, decision: 'rejected', decidedBy: 'T01', decidedAt: '2026-12-14T05:47:00.000Z' }]);
    expect(ss.sheets.get('BindingDecisions')!.data).toEqual([
      ['id', 'requestedAt', 'decision', 'decidedBy', 'decidedAt'],
      ['12', AT, 'approved', 's06', '2026-12-14T05:46:00.000Z'],
      ['13', AT, 'rejected', 'T01', '2026-12-14T05:47:00.000Z'],
    ]);
    expect(repo.listBindingDecisions().map((d) => [d.id, d.decision])).toEqual([['12', 'approved'], ['13', 'rejected']]);
  });

  it('never shares BindingRequests through the cache: the host changes it without an edit event', () => {
    expect(UNSHARED_TABS).toContain('BindingRequests');
  });
});
