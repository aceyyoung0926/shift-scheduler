import type { AnnualFillRecord, RosterEntry, RosterSource, RosterWeekNote, ShiftCode } from '../domain/types';

// The 內容 cell of a RosterSnapshots row: one period's draft as compact JSON (a Sheet cell holds at most 50,000
// characters; a 12-person six-week draft is about 12,000 here). Pure, so it runs under Vitest.

/** Snapshots kept per period (owner 2026-12-21: 「至少保留最近 10 份」). */
export const SNAPSHOT_KEEP = 10;
/** A Sheet cell's limit is 50,000 characters; stay below it. */
export const SNAPSHOT_MAX_CHARS = 49_000;

const SHIFT_CODE: Record<ShiftCode, string> = { early: 'e', late: 'l' };
const SOURCE_CODE: Record<RosterSource, string> = { auto: 'a', manual: 'm', import: 'i', makeup: 'k' };
const SHIFT_OF: Record<string, ShiftCode> = { e: 'early', l: 'late' };
const SOURCE_OF: Record<string, RosterSource> = { a: 'auto', m: 'manual', i: 'import', k: 'makeup' };

type EntryRow = [string, string, string, string, string?, string?];
type NoteRow = [string, string, number, number, string];

/** `fill` goes in a key of its own (`f`): code from before it reads the rest as always. */
export function encodeSnapshot(roster: RosterEntry[], notes: RosterWeekNote[], fill?: AnnualFillRecord): string {
  const r: EntryRow[] = roster.map((e) => {
    const row: EntryRow = [e.date, SHIFT_CODE[e.shift], e.staffId, SOURCE_CODE[e.source]];
    if (e.modifiedAt || e.originalStaffId) row.push(e.modifiedAt ?? '', e.originalStaffId ?? '');
    return row;
  });
  const n: NoteRow[] = notes.map((x) => [x.staffId, x.weekStart, x.days, x.target, x.reason]);
  const f = fill && {
    l: fill.leaves.map((x) => [x.id, x.staffId, x.date]),
    m: fill.marks.map((x) => [x.staffId, x.date, SHIFT_CODE[x.shift]]),
  };
  return JSON.stringify({ v: 1, r, n, ...(f ? { f } : {}) });
}

/** The draft stored in a 內容 cell; null when the text is not a snapshot this code wrote. */
export function decodeSnapshot(periodId: string, text: string): { roster: RosterEntry[]; notes: RosterWeekNote[]; fill?: AnnualFillRecord } | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const d = data as { v?: unknown; r?: unknown; n?: unknown; f?: unknown };
  if (!d || d.v !== 1 || !Array.isArray(d.r) || !Array.isArray(d.n)) return null;
  const roster: RosterEntry[] = [];
  for (const row of d.r as unknown[]) {
    if (!Array.isArray(row)) return null;
    const [date, s, staffId, src, modifiedAt, orig] = row as string[];
    const shift = SHIFT_OF[s];
    const source = SOURCE_OF[src];
    if (typeof date !== 'string' || !shift || typeof staffId !== 'string' || !source) return null;
    roster.push({ periodId, date, shift, staffId, source, modifiedAt: modifiedAt || null, originalStaffId: orig || null });
  }
  const notes: RosterWeekNote[] = [];
  for (const row of d.n as unknown[]) {
    if (!Array.isArray(row)) return null;
    const [staffId, weekStart, days, target, reason] = row as [string, string, number, number, string];
    if (typeof staffId !== 'string' || typeof weekStart !== 'string' || !Number.isInteger(days) || !Number.isInteger(target)) return null;
    notes.push({ periodId, staffId, weekStart, days, target, reason: String(reason ?? '') });
  }
  if (d.f === undefined) return { roster, notes };
  const fill = decodeFill(d.f);
  return fill ? { roster, notes, fill } : null; // unreadable: not a version to go back to, the 年假 would stay behind
}

function decodeFill(data: unknown): AnnualFillRecord | null {
  const f = data as { l?: unknown; m?: unknown } | null;
  const texts = (x: unknown): x is string[][] => Array.isArray(x) && x.every((r) => Array.isArray(r) && r.length === 3 && r.every((v) => typeof v === 'string'));
  if (!f || !texts(f.l) || !texts(f.m) || f.m.some(([, , s]) => !SHIFT_OF[s])) return null;
  return {
    leaves: f.l.map(([id, staffId, date]) => ({ id, staffId, date })),
    marks: f.m.map(([staffId, date, s]) => ({ staffId, date, shift: SHIFT_OF[s] })),
  };
}
