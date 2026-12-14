import { isIsoDate } from '../domain/dates';
import type { IsoDate } from '../domain/types';
import type { Viewer } from './auth';
import { AppError } from './errors';
import type { Deps } from './ports';
import { loadRules } from './rules';

// Staff may not see anything dated before two cutoffs kept in the Rules tab; the 店長 and the 主管 see
// everything. The two cutoffs are independent:
//   員工可見班表起日  roster: who works when (week roster, period grid, stats, 預存時數 lines, mails of a roster)
//   員工可見請假起日  leave:  休假登記, 請假單, 出勤異常, and the leave / not-this-shift markers in the roster
// A roster day before the leave cutoff therefore shows nobody's leave (the person is simply not on
// shift). Anything that mixes both (a form's own-shift lookup, the 預存時數 ledger, 出勤異常) uses the later one.
// Enforced here on the server; the PWA only shows what it is given.

export interface Cutoffs {
  roster: IsoDate;
  leave: IsoDate;
  /** The later of the two: forms and ledgers that name both a day and the shift worked that day. */
  forms: IsoDate;
}

const DEFAULT_CUTOFF: IsoDate = '2027-01-11';

function cutoff(raw: string): IsoDate {
  return raw.trim().replace(/\//g, '-');
}

/** The two Rules cutoffs, whoever is asking. A blank or unreadable value falls back to the default. */
export function ruleCutoffs(deps: Deps): Cutoffs {
  const rules = loadRules(deps.repo);
  const pick = (name: '員工可見班表起日' | '員工可見請假起日'): IsoDate => {
    const v = cutoff(rules.text(name));
    return isIsoDate(v) ? v : DEFAULT_CUTOFF;
  };
  const roster = pick('員工可見班表起日');
  const leave = pick('員工可見請假起日');
  return { roster, leave, forms: roster > leave ? roster : leave };
}

/** What the viewer is held to: null for the 店長 and the 主管 (no limit). */
export function cutoffsFor(deps: Deps, viewer: Viewer): Cutoffs | null {
  return viewer.isAdmin ? null : ruleCutoffs(deps);
}

/** Refuses a day staff may not look at (a form's or a form lookup's date). */
export function requireVisibleDate(deps: Deps, viewer: Viewer, date: IsoDate, which: keyof Cutoffs = 'forms'): void {
  const c = cutoffsFor(deps, viewer);
  if (c && date < c[which]) throw new AppError('INVALID_DATE', '這個日期不開放查詢');
}

/** Whether `date` may be shown to the viewer. */
export function visibleTo(deps: Deps, viewer: Viewer, date: IsoDate, which: keyof Cutoffs = 'forms'): boolean {
  const c = cutoffsFor(deps, viewer);
  return !c || date >= c[which];
}
