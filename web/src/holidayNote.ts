// The 「國定假日」 note under every calendar: "1/1 元旦", "2/6–2/7 春節初一、初二" (owner 2026-12-27).
// Two sources: the SpecialDays tab (its name wins) and, for days it does not have, the government calendar below.
// The latter are words in this note and nothing else (owner 2026-12-27: 「只寫在下方註釋，不影響排班」): no 假 tag, no
// colour, no `special` on the day. Nothing under src/ (roster, statistics, pay, 自動公佈) may import this file.
// 補假 days are never listed, whichever source has them; around 春節 the note has one more line (owner 2026-12-28).

import type { SpecialDayKind } from '../../src/domain/types';
import type { LegendItem } from './rosterCell';

export interface NoteDay {
  date: string;
  special?: { kind: SpecialDayKind; note: string } | null;
  /** 說明 of a 計薪假日 row (SpecialDays): a holiday for pay, an ordinary day on the calendar. */
  paidHoliday?: string;
}

/**
 * Every holiday and 補假 of 2026 and 2027. Source: 行政院人事行政總處, 115 / 116 年政府行政機關辦公日曆表
 * (https://data.gov.tw/dataset/14718), read 2026-12-27. The calendar says only 補假; which holiday it is for is
 * filled in here (Saturday → the workday before, Sunday → the workday after). The note leaves 補假 out, but they stay in
 * this table: a SpecialDays row without 說明 on such a day must not read 國定假日. Add 2028 when it is announced.
 */
export const OFFICIAL: Readonly<Record<string, string>> = {
  '2026-01-01': '元旦',
  '2026-02-15': '小年夜',
  '2026-02-16': '除夕',
  '2026-02-17': '春節初一',
  '2026-02-18': '春節初二',
  '2026-02-19': '春節初三',
  '2026-02-20': '小年夜補假',
  '2026-02-27': '和平紀念日補假',
  '2026-02-28': '和平紀念日',
  '2026-04-03': '兒童節補假',
  '2026-04-04': '兒童節',
  '2026-04-05': '清明節',
  '2026-04-06': '清明節補假',
  '2026-05-01': '勞動節',
  '2026-06-19': '端午節',
  '2026-09-25': '中秋節',
  '2026-09-28': '教師節',
  '2026-10-09': '國慶日補假',
  '2026-10-10': '國慶日',
  '2026-10-25': '臺灣光復節',
  '2026-10-26': '臺灣光復節補假',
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

/**
 * 春節初一 per year, from 2027 on (the owner's rule does not speak of 2026). Not computed: Intl's
 * lunar calendar is a day off when the new moon is minutes from midnight (it says 2027-02-07 and 2030-02-02).
 */
export const NEW_YEAR_DAYS: readonly string[] = [
  '2027-02-06', '2028-01-26', '2029-02-13', '2030-02-03', '2031-01-23', '2032-02-11', '2033-01-31', '2034-02-19', '2035-02-08', '2036-01-28',
];
/** The owner's own words (2026-12-28), to the letter. */
export const NEW_YEAR_RULE = '小年夜、初一初二初三為年假，除夕上班者計加班、休假者計補休';

/** NEW_YEAR_RULE when 小年夜 (初一 − 2 days) to 初三 (初一 + 2 days) touches `days`; otherwise ''. */
export function newYearRule(days: readonly NoteDay[]): string {
  const near = (date: string) => NEW_YEAR_DAYS.some((d) => Math.abs(Date.parse(date) - Date.parse(d)) <= 2 * DAY_MS);
  return days.some((d) => near(d.date)) ? NEW_YEAR_RULE : '';
}

/** The holiday to list for this day; '' when it is none or a 補假 (只開早班 / 加班日 may also be set on an ordinary day). */
function holidayName(d: NoteDay): string {
  const name = nameOf(d);
  return name.includes('補假') ? '' : name;
}

function nameOf(d: NoteDay): string {
  const official = OFFICIAL[d.date] ?? '';
  const sp = d.special;
  if (!sp && d.paidHoliday === undefined) return official;
  const note = (sp ? sp.note : d.paidHoliday!).trim();
  const name = note || official;
  // 盤點 on a 只開早班 day is no holiday name: the day is one only if the government calendar says so.
  if (sp && sp.kind !== 'holiday' && !LUNAR.test(name) && !HOLIDAY_WORD.test(name)) return official;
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
  const rule = newYearRule(days);
  if (!notes.length && !rule) return '';
  return `<p class="holiday-note"><b>國定假日</b>${notes.map((n) => `<span>${esc(n)}</span>`).join('')}${rule && `<span class="new-year-rule">${rule}</span>`}</p>`;
}

/** The same names for paper and images, as text-only legend items (holidayLines adds newYearRule on its own line). */
export const holidayLegend = (days: readonly NoteDay[]): LegendItem[] =>
  holidayNotes(days).map((n, i) => ({ label: i ? n : `國定假日：${n}` }));
