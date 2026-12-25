import type { IsoDate, Period, PersonalNotice, RosterEntry, ShiftCode } from '../domain/types';
import type { Viewer } from './auth';
import type { Deps } from './ports';

// What the 店長 / the 主管 did to one person's leave, forms or published shifts, kept for that person's home page
// (personalBanners.ts reads it; the PWA shows it once and then under 「公告」). In the app only: nothing is mailed.
// Written inside the write lock of the action itself. Drafts never get here: only a published roster is compared.

export type PersonalChange = Omit<PersonalNotice, 'at' | 'by' | 'formId'> & { formId?: string };

const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };

/** One line per person and day: 早班 → 晚班 → 早班 within one action is no change at all. */
function collapse(items: PersonalChange[]): PersonalChange[] {
  const out = new Map<string, PersonalChange>();
  for (const x of items) {
    const key = `${x.kind}/${x.staffId}/${x.date}/${x.formId ?? ''}`;
    const first = out.get(key);
    out.set(key, first ? { ...x, from: first.from } : x);
  }
  return [...out.values()].filter((x) => (x.kind !== 'leave' && x.kind !== 'shift') || x.from !== x.to);
}

/** Notes the changes for the people concerned, never for the one who made them. Failing to must not undo the action. */
export function tellPeople(deps: Deps, actor: Pick<Viewer, 'staffId' | 'isOwner'>, changes: PersonalChange[]): void {
  const items = collapse(changes).filter((x) => x.staffId !== actor.staffId);
  if (!items.length) return;
  const at = new Date(deps.clock.now()).toISOString();
  try {
    deps.repo.addPersonalNotices(items.map((x) => ({ ...x, at, by: actor.isOwner ? 'owner' : 'manager', formId: x.formId ?? '' })));
  } catch (err) {
    console.warn(`personal notices not written: ${(err as Error).message}`);
  }
}

/** What each person works on each day: 「早班」, 「早班＋晚班」, 「早班（補班）」. */
function dayShifts(roster: RosterEntry[]): Map<string, string> {
  const days = new Map<string, RosterEntry[]>();
  for (const e of roster) days.set(`${e.staffId}/${e.date}`, [...(days.get(`${e.staffId}/${e.date}`) ?? []), e]);
  return new Map(
    [...days].map(([k, list]) => [
      k,
      list.sort((a, b) => a.shift.localeCompare(b.shift)).map((e) => `${SHIFT_NAME[e.shift]}${e.source === 'makeup' ? '（補班）' : ''}`).join('＋'),
    ]),
  );
}

/** Whose shifts differ between two versions of a PUBLISHED roster (who swapped out and who came in alike). */
export function shiftChanges(before: RosterEntry[], after: RosterEntry[]): PersonalChange[] {
  const old = dayShifts(before);
  const now = dayShifts(after);
  return [...new Set([...old.keys(), ...now.keys()])].flatMap((k) => {
    const [staffId, date] = k.split('/') as [string, IsoDate];
    const from = old.get(k) ?? '';
    const to = now.get(k) ?? '';
    return from === to ? [] : [{ staffId, kind: 'shift' as const, date, from, to }];
  });
}

/**
 * Is the period out, as far as colleagues are concerned? `period` was read before the lock; from its due time on the
 * system may have published it meanwhile, so it is then read again (once, only for a draft).
 */
export const isOut = (deps: Deps, period: Period, publishesAt: number): boolean =>
  period.status === 'published' ||
  (deps.clock.now() >= publishesAt && deps.repo.listPeriods().find((p) => p.id === period.id)?.status === 'published');
