import { isIsoDate } from '../domain/dates';
import type { IsoDate, OwnerAway } from '../domain/types';
import { AppError } from './errors';
import type { Deps } from './ports';
import type { Viewer } from './auth';

/** How many past entries the 主管's page lists (most recent first). */
export const PAST_SHOWN = 20;
const NOTE_MAX = 200;

export interface OwnerAwayView {
  today: string;
  /** Today and later, earliest first. */
  upcoming: OwnerAway[];
  /** Before today, most recent first (at most PAST_SHOWN). */
  past: OwnerAway[];
}

export interface OwnerAwayInput {
  /** Blank = add; otherwise the entry to change. */
  id?: string;
  date?: string;
  /** Both blank = the whole day; otherwise both "HH:MM". */
  from?: string;
  to?: string;
  note?: string;
}

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const byTime = (a: OwnerAway, b: OwnerAway) =>
  a.date.localeCompare(b.date) || (a.from ?? '').localeCompare(b.from ?? '') || a.id.localeCompare(b.id);

/** "整天" or "09:00–12:00". */
export function awaySpan(a: AwaySpan): string {
  return a.from && a.to ? `${a.from}–${a.to}` : '整天';
}

/** What everybody may read of an entry: when, never the note (or the id). Both null = the whole day. */
export type AwaySpan = Pick<OwnerAway, 'from' | 'to'>;

/**
 * The 主管's absences by day, for the rosters everybody opens (owner 2026-12-25). The one way entries leave the
 * 主管's own page: fields are picked one by one so nothing added to an entry later goes out by itself.
 */
export function awaySpansByDate(deps: Deps): Map<IsoDate, AwaySpan[]> {
  const days = new Map<IsoDate, AwaySpan[]>();
  for (const a of deps.repo.listOwnerAway().sort(byTime)) {
    days.set(a.date, [...(days.get(a.date) ?? []), { from: a.from, to: a.to }]);
  }
  return days;
}

/** "HH:MM" (also accepts "9:00"); null when malformed. */
function hhmm(raw: string): string | null {
  const m = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/** Two entries on the same day overlap when either is the whole day or their times cross. */
function overlaps(a: OwnerAway, b: Pick<OwnerAway, 'date' | 'from' | 'to'>): boolean {
  if (a.date !== b.date) return false;
  if (!a.from || !a.to || !b.from || !b.to) return true;
  return a.from < b.to && b.from < a.to;
}

/** The 主管's list of 主管不在 entries. */
export function getOwnerAway(deps: Deps): OwnerAwayView {
  const today = deps.clock.today();
  const all = deps.repo.listOwnerAway().sort(byTime);
  return {
    today,
    upcoming: all.filter((a) => a.date >= today),
    past: all.filter((a) => a.date < today).reverse().slice(0, PAST_SHOWN),
  };
}

/** Adds an entry (no id) or changes one. Refuses times overlapping another entry that day. */
export function saveOwnerAway(deps: Deps, viewer: Viewer, input: OwnerAwayInput): OwnerAwayView {
  const id = (input.id ?? '').trim();
  const date = (input.date ?? '').trim();
  const rawFrom = (input.from ?? '').trim();
  const rawTo = (input.to ?? '').trim();
  const note = (input.note ?? '').trim();
  if (!isIsoDate(date)) throw new AppError('INVALID_DATE', `日期格式不對：${date || '（空白）'}`);
  let from: string | null = null;
  let to: string | null = null;
  if (rawFrom || rawTo) {
    from = hhmm(rawFrom);
    to = hhmm(rawTo);
    if (!from || !to) throw new AppError('INVALID_INPUT', '起訖時間要兩個都填（例 09:00、12:00），整天就兩個都留空');
    if (from >= to) throw new AppError('INVALID_INPUT', '結束時間要晚於開始時間');
  }
  if (note.length > NOTE_MAX) throw new AppError('INVALID_INPUT', `備註最多 ${NOTE_MAX} 字`);

  deps.repo.runExclusive(() => {
    const all = deps.repo.listOwnerAway();
    const old = id ? all.find((a) => a.id === id) : undefined;
    if (id && !old) throw new AppError('NOT_FOUND', '找不到這筆主管不在，可能已被刪除');
    const clash = all.find((a) => a.id !== id && overlaps(a, { date, from, to }));
    if (clash) throw new AppError('INVALID_INPUT', `和已登錄的 ${clash.date} ${awaySpan(clash)} 重疊`);

    const at = isoSeconds(deps.clock.now());
    const entry: OwnerAway = { id: id || nextId(all, date), date, from, to, note, updatedAt: at };
    const rest = all.filter((a) => a.id !== entry.id);
    deps.repo.replaceOwnerAway([...rest, entry].sort(byTime));
    deps.repo.appendAudits([
      {
        at,
        actor: viewer.email,
        action: old ? '主管不在修改' : '主管不在新增',
        target: entry.id,
        detail: `${old ? `${old.date} ${awaySpan(old)} → ` : ''}${date} ${awaySpan(entry)}${note ? `：${note}` : ''}`,
      },
    ]);
  });
  return getOwnerAway(deps);
}

export function deleteOwnerAway(deps: Deps, viewer: Viewer, rawId: string | undefined): OwnerAwayView {
  const id = (rawId ?? '').trim();
  deps.repo.runExclusive(() => {
    const all = deps.repo.listOwnerAway();
    const old = all.find((a) => a.id === id);
    if (!old) throw new AppError('NOT_FOUND', '找不到這筆主管不在，可能已被刪除');
    deps.repo.replaceOwnerAway(all.filter((a) => a.id !== id).sort(byTime));
    deps.repo.appendAudits([
      { at: isoSeconds(deps.clock.now()), actor: viewer.email, action: '主管不在刪除', target: id, detail: `${old.date} ${awaySpan(old)}` },
    ]);
  });
  return getOwnerAway(deps);
}

/** "away-2027-01-12-1": the smallest unused number for that day (ids never reused while the row exists). */
function nextId(all: OwnerAway[], date: string): string {
  const used = new Set(all.map((a) => a.id));
  let n = 1;
  while (used.has(`away-${date}-${n}`)) n++;
  return `away-${date}-${n}`;
}
