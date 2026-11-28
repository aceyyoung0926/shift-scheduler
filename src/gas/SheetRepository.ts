import type { Repository } from '../app/ports';
import type { IsoDate, Period, RosterEntry, Staff } from '../domain/types';
import { PERIOD_STATUS, ROLE, ROSTER_SOURCE, SHEETS, SHIFT, parseAllowedShifts } from './schema';

type Row = Record<string, unknown>;

/** Repository over the private Spreadsheet. Only this file reads the Sheet. */
export class SheetRepository implements Repository {
  constructor(
    private readonly ss: GoogleAppsScript.Spreadsheet.Spreadsheet,
    private readonly timeZone: string,
  ) {}

  listStaff(): Staff[] {
    return this.rows(SHEETS.staff.name)
      .filter((r) => this.text(r['id']))
      .map((r) => ({
        id: this.text(r['id']),
        name: this.text(r['姓名']),
        shortName: this.text(r['單字代稱']),
        role: ROLE.parse(this.text(r['職務'])) ?? 'assistant',
        allowedShifts: parseAllowedShifts(this.text(r['可上班別'])),
        email: this.text(r['Google email']).toLowerCase(),
        startDate: this.date(r['到職日']),
        endDate: this.date(r['離職日']),
      }));
  }

  listPeriods(): Period[] {
    return this.rows(SHEETS.periods.name).flatMap((r) => {
      const id = this.text(r['id']);
      const startDate = this.date(r['開始日']);
      const endDate = this.date(r['結束日']);
      const status = PERIOD_STATUS.parse(this.text(r['狀態']));
      return id && startDate && endDate && status ? [{ id, startDate, endDate, status }] : [];
    });
  }

  listRoster(from: IsoDate, to: IsoDate): RosterEntry[] {
    return this.rows(SHEETS.roster.name).flatMap((r) => {
      const date = this.date(r['日期']);
      const shift = SHIFT.parse(this.text(r['班別']));
      const staffId = this.text(r['人員']);
      if (!date || date < from || date > to || !shift || !staffId) return [];
      return [
        {
          periodId: this.text(r['期別']),
          date,
          shift,
          staffId,
          source: ROSTER_SOURCE.parse(this.text(r['來源'])) ?? 'manual',
        },
      ];
    });
  }

  getRules(): Record<string, string> {
    const rules: Record<string, string> = {};
    for (const r of this.rows(SHEETS.rules.name)) {
      const name = this.text(r['名稱']);
      if (name) rules[name] = this.text(r['數值']);
    }
    return rules;
  }

  private rows(sheetName: string): Row[] {
    const sheet = this.ss.getSheetByName(sheetName);
    if (!sheet || sheet.getLastRow() < 2) return [];
    const [header, ...body] = sheet.getDataRange().getValues();
    const keys = header.map((h) => String(h).trim());
    return body.map((cells) => Object.fromEntries(keys.map((k, i) => [k, cells[i]])));
  }

  private text(v: unknown): string {
    return v == null ? '' : String(v).trim();
  }

  /** Sheets may hand back a Date object or text for a date cell. */
  private date(v: unknown): IsoDate | null {
    if (v instanceof Date) return Utilities.formatDate(v, this.timeZone, 'yyyy-MM-dd');
    const s = this.text(v).replace(/\//g, '-');
    const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
  }
}
