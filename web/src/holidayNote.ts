// The 「國定假日」 note under every calendar: "1/1 元旦", "2/6–2/7 春節初一、初二" (owner 2026-12-27).
// Dates come only from the SpecialDays tab, so the note never names a day the calendar treats as an ordinary one.
// Display only: no roster or pay rule reads this file.

import type { SpecialDayKind } from '../../src/domain/types';
import type { LegendItem } from './rosterCell';

export interface NoteDay {
  date: string;
  special?: { kind: SpecialDayKind; note: string } | null;
}

/**
 * Names for rows whose 說明 is blank or only says 補假. Source: 行政院人事行政總處, 115 / 116 年政府行政機關辦公日曆表
 * (https://data.gov.tw/dataset/14718), read 2026-12-27. The calendar says only 補假; which holiday it is for is
 * filled in here. Never used to add a day.
 */
const OFFICIAL: Record<string, string> = {
  '2026-12-25': '行憲紀念日',
  '2027-01-01': '元旦',
  '2027-02-04': '小年夜',
  '2027-02-05': '除夕',
  '2027-02-06': '春節初一',
  '2027-02-07': '春節初二',
  '2027-02-08': '春節初三',
  '2027-02-09': '春節補假',
  '2027-02-10': '春節補假',
  '2027-02-28': '和平紀念日',
  '2027-03-01': '和平紀念日補假',
  '2027-04-04': '兒童節',
  '2027-04-05': '清明節',
  '2027-04-06': '兒童節補假',
  '2027-04-30': '勞動節補假',
  '2027-05-01': '勞動節',
  '2027-06-09': '端午節',
  '2027-09-15': '中秋節',
  '2027-09-28': '教師節',
  '2027-10-10': '國慶日',
  '2027-10-11': '國慶日補假',
  '2027-10-25': '臺灣光復節',
  '2027-12-24': '行憲紀念日補假',
  '2027-12-25': '行憲紀念日',
  '2027-12-31': '元旦補假',
};

const LUNAR = /^(?:春節|農曆)?(初[一二三四五六七八九十])$/;
const HOLIDAY_WORD = /除夕|小年夜|春節|元旦|國慶|清明|端午|中秋|補假|紀念日|節$/;

/** The holiday this day is; '' when it is none (只開早班 / 加班日 may also be set on an ordinary day). */
function holidayName(d: NoteDay): string {
  const sp = d.special;
  if (!sp) return '';
  const note = sp.note.trim();
  const name = !note || note === '補假' ? (OFFICIAL[d.date] ?? note) : note;
  if (sp.kind !== 'holiday' && !OFFICIAL[d.date] && !LUNAR.test(name) && !HOLIDAY_WORD.test(name)) return '';
  return name.replace(LUNAR, '春節$1') || '國定假日';
}

const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const DAY_MS = 86_400_000;

/** One text per holiday among `days`; days in a row of the same holiday are one range. Empty without any. */
export function holidayNotes(days: readonly NoteDay[]): string[] {
  const runs: { from: string; to: string; names: string[] }[] = [];
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  for (const d of sorted) {
    const name = holidayName(d);
    if (!name) continue;
    const run = runs[runs.length - 1];
    const last = run?.names[run.names.length - 1];
    const same = last === name || (LUNAR.test(last ?? '') && LUNAR.test(name));
    if (run && same && Date.parse(d.date) - Date.parse(run.to) === DAY_MS) {
      run.to = d.date;
      if (last !== name) run.names.push(name);
    } else {
      runs.push({ from: d.date, to: d.date, names: [name] });
    }
  }
  return runs.map(({ from, to, names }) => {
    const last = names[names.length - 1].replace('春節', '');
    const label = names.length === 1 ? names[0] : `${names[0]}${names.length === 2 ? '、' : '～'}${last}`;
    return `${from === to ? md(from) : `${md(from)}–${md(to)}`} ${label}`;
  });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The note under a calendar on screen; '' without a holiday. */
export function holidayNoteHtml(days: readonly NoteDay[]): string {
  const notes = holidayNotes(days);
  return notes.length ? `<p class="holiday-note"><b>國定假日</b>${notes.map((n) => `<span>${esc(n)}</span>`).join('')}</p>` : '';
}

/** The same note for paper and images, as text-only legend items. */
export const holidayLegend = (days: readonly NoteDay[]): LegendItem[] =>
  holidayNotes(days).map((n, i) => ({ label: i ? n : `國定假日：${n}` }));
