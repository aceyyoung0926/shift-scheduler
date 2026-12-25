import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IssueReport } from '../src/domain/types';
import { SheetRepository, plainText, readPlainText } from '../src/gas/SheetRepository';
import { SHEETS } from '../src/gas/schema';

/** One tab; `eatsMark` = the Sheet keeps a leading apostrophe to itself, as Google Sheets does. */
class Tab {
  data: string[][] = [];
  constructor(private readonly eatsMark: boolean) {}
  getLastRow = () => this.data.length;
  getLastColumn = () => this.data[0]?.length ?? 0;
  getDataRange = () => ({ getValues: () => this.data.map((r) => [...r]) });
  setFrozenRows() {}
  getRange(row: number, col: number, rows = 1, cols = 1) {
    const range = {
      getValues: () => Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => this.data[row - 1 + i]?.[col - 1 + j] ?? '')),
      setValues: (v: string[][]) => {
        v.forEach((r, i) => r.forEach((x, j) => {
          if (x.startsWith('=')) throw new Error(`formula: ${x}`);
          (this.data[row - 1 + i] ??= [])[col - 1 + j] = this.eatsMark && x.startsWith("'") ? x.slice(1) : x;
        }));
        return range;
      },
      setNumberFormat: () => range,
      setFontWeight: () => range,
    };
    return range;
  }
}

const report: IssueReport = {
  id: 'iss-1', reporter: 's01', name: '甲', category: 'leave', text: '=IMPORTXML("http://example.com","//a")', page: '首頁', device: '+iPhone',
  status: 'open', reply: '', handledBy: null, submittedAt: '2026-12-25T01:00:00.000Z', updatedAt: null, seenAt: null, requestId: 'request-1',
};

describe.each([['keeps', false], ['eats', true]])('IssueReports tab (the Sheet %s the text mark)', (_name, eats) => {
  let tabs: Map<string, Tab>;
  let repo: SheetRepository;
  beforeEach(() => {
    tabs = new Map();
    const ss = {
      getSheetByName: (n: string) => tabs.get(n) ?? null,
      insertSheet: (n: string) => (tabs.set(n, new Tab(eats)), tabs.get(n)!),
    };
    vi.stubGlobal('SpreadsheetApp', { flush: () => {} });
    repo = new SheetRepository(ss as unknown as GoogleAppsScript.Spreadsheet.Spreadsheet, 'Asia/Taipei');
  });

  it('reading makes no tab; the first report does, with its header, and no text becomes a formula', () => {
    expect(repo.listIssues()).toEqual([]);
    expect(tabs.size).toBe(0);
    repo.addIssue(report);
    expect(tabs.get(SHEETS.issues.name)!.data[0]).toEqual([...SHEETS.issues.headers]);
    expect(repo.listIssues()).toEqual([report]);
  });

  it('an update changes only its own row', () => {
    repo.addIssue(report);
    repo.addIssue({ ...report, id: 'iss-2', text: '其他' });
    const next: IssueReport = { ...report, status: 'done', reply: '-好了\n第二行', handledBy: 'x@example.com', updatedAt: '2026-12-25T02:00:00.000Z', seenAt: '2026-12-25T02:00:00.000Z' };
    repo.updateIssues([next]);
    expect(repo.listIssues()).toEqual([next, { ...report, id: 'iss-2', text: '其他' }]);
  });

  it('a label mistyped by hand does not hide the report', () => {
    repo.addIssue(report);
    const tab = tabs.get(SHEETS.issues.name)!;
    tab.data[1][tab.data[0].indexOf('狀態')] = '好像修好了';
    expect(repo.listIssues()).toMatchObject([{ id: 'iss-1', status: 'open' }]);
  });
});

describe('plainText', () => {
  it('marks what could be read as a formula, leaves the rest alone, and reads back the same', () => {
    for (const s of ['=1', '+1', '-1', '@a', '  =1', '＝1', "'=1"]) {
      expect(plainText(s)).toBe(`'${s}`);
      expect(readPlainText(plainText(s))).toBe(s);
    }
    for (const s of ['', '打不了卡', '1=1', "'引號'"]) {
      expect(plainText(s)).toBe(s);
      expect(readPlainText(s)).toBe(s);
    }
  });
});
