import type { IsoDate } from '../domain/types';
import type { Repository } from './ports';

/**
 * 計薪假日 of from..to as date → name (說明, may be blank): a 國定假日 for pay only (owner 2026-12-27), an ordinary
 * day for every scheduling rule. So it is never a `SpecialDay`: use it for names and counts on screen, nothing else.
 * One row per date is the convention; if a date also has a scheduling kind, that kind stands.
 */
export function paidHolidayNames(repo: Repository, from: IsoDate, to: IsoDate, specials: ReadonlyMap<IsoDate, unknown>): Map<IsoDate, string> {
  return new Map(repo.listPaidHolidays(from, to).filter((d) => !specials.has(d.date)).map((d) => [d.date, d.note]));
}
