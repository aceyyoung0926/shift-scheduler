import { addDays } from './dates';
import type { IsoDate, SpecialDay } from './types';

/**
 * 年假季: the stretch around 初一 in which the 年假 days are handed out. Season = 初一 − N1 weeks … 初一 + N2
 * weeks (both ends inclusive). Each person has `ANNUAL_PER_SEASON` distributable days per season (4 per year,
 * 2 of which are consumed by the default 初一 / 初二 holiday).
 */
export const ANNUAL_PER_SEASON = 2;

export interface AnnualSeason {
  /** The 初一 date the season is centred on. */
  chuyi: IsoDate;
  startDate: IsoDate;
  endDate: IsoDate;
  /** Key used in the AnnualQuota tab's 期別 column. */
  key: string;
}

export const annualSeasonKey = (chuyi: IsoDate): string => `年假季:${chuyi}`;

export function seasonAround(chuyi: IsoDate, weeksBefore: number, weeksAfter: number): AnnualSeason {
  return { chuyi, startDate: addDays(chuyi, -7 * weeksBefore), endDate: addDays(chuyi, 7 * weeksAfter), key: annualSeasonKey(chuyi) };
}

/** The SpecialDays row that is 初一 (說明 ends in 初一, e.g. 初一 / 春節初一). */
export const isChuyi = (d: Pick<SpecialDay, 'note'>): boolean => /初一$/.test(d.note.trim());
export const isChuer = (d: Pick<SpecialDay, 'note'>): boolean => /初二$/.test(d.note.trim());

/** The season (if any) that overlaps [from, to], given the SpecialDays found in the surrounding window. */
export function seasonOverlapping(specials: SpecialDay[], weeksBefore: number, weeksAfter: number, from: IsoDate, to: IsoDate): AnnualSeason | null {
  return (
    specials
      .filter(isChuyi)
      .map((d) => seasonAround(d.date, weeksBefore, weeksAfter))
      .sort((a, b) => a.chuyi.localeCompare(b.chuyi))
      .find((s) => s.startDate <= to && s.endDate >= from) ?? null
  );
}

/** Dates of the period that lie inside the season. */
export const inSeason = (season: AnnualSeason, date: IsoDate): boolean => date >= season.startDate && date <= season.endDate;
