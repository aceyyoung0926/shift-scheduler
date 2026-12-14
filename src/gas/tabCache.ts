/**
 * Tab values shared between executions (requests) through the Apps Script
 * script cache, so most requests skip the slow Sheet read (150–600 ms a tab).
 *
 * Staleness is handled with a generation per tab: entries are stored under
 * `tab:<name>:<gen>`, and every write to a tab (by this app, or by hand in the
 * Sheet through onEdit) sets a new generation, so older entries are never read
 * again. A request that read old values just before someone else's write
 * stores them under the old generation, where nobody looks. Entries live
 * TTL_SECONDS at most, which bounds staleness for changes onEdit cannot see
 * (row deletes, sorting).
 */

/** The subset of GoogleAppsScript.Cache.Cache used here (the script cache fits it as is). */
export interface SharedCache {
  get(key: string): string | null;
  getAll(keys: string[]): Record<string, string>;
  put(key: string, value: string, expirationInSeconds?: number): void;
  putAll(values: Record<string, string>, expirationInSeconds?: number): void;
}

export const TTL_SECONDS = 600;
const GEN_TTL_SECONDS = 21600; // the cache maximum (6 h)
/** Characters per cache value: a value may hold 100 KB, and a CJK character is 3 bytes in UTF-8. */
const CHUNK_CHARS = 30000;
const MAX_CHUNKS = 30;

/**
 * Tabs never shared: they change without any edit event. Punches is an IMPORTRANGE;
 * PhoneBindings is appended by the punch-clock host through the Sheets API;
 * BindingRequests and BoundDevices are IMPORTRANGEs of the host's tabs.
 */
export const UNSHARED_TABS: readonly string[] = ['Punches', 'PhoneBindings', 'BindingRequests', 'BoundDevices'];

const genKey = (tab: string) => `gen:${tab}`;

/** Marks a tab changed: the next read in any request goes to the Sheet. */
export function forgetTab(cache: SharedCache, tab: string): string {
  const gen = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  cache.put(genKey(tab), gen, GEN_TTL_SECONDS);
  return gen;
}

export class TabCache {
  private gens: Record<string, string> | null = null;

  constructor(
    private readonly cache: SharedCache,
    /** Every tab name, so all generations come in one cache call. */
    private readonly tabs: readonly string[],
  ) {}

  /** The tab's values (header row first), or null when not cached under its current generation. */
  load(tab: string): unknown[][] | null {
    if (UNSHARED_TABS.includes(tab)) return null;
    const base = this.key(tab);
    const count = Number(this.cache.get(base));
    if (!Number.isInteger(count) || count < 1) return null;
    const keys = Array.from({ length: count }, (_, i) => `${base}:${i}`);
    const parts = this.cache.getAll(keys);
    if (keys.some((k) => parts[k] === undefined)) return null; // a chunk was evicted
    try {
      return JSON.parse(keys.map((k) => parts[k]).join(''), revive) as unknown[][];
    } catch {
      return null;
    }
  }

  /** Stores the tab's values under its current generation (skipped when too big). */
  store(tab: string, values: unknown[][]): void {
    if (UNSHARED_TABS.includes(tab)) return;
    const json = JSON.stringify(values, replace);
    const count = Math.ceil(json.length / CHUNK_CHARS) || 1;
    if (count > MAX_CHUNKS) return;
    const base = this.key(tab);
    const entries: Record<string, string> = {};
    for (let i = 0; i < count; i++) entries[`${base}:${i}`] = json.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS);
    try {
      this.cache.putAll(entries, TTL_SECONDS);
      // The count last: a reader never sees it before all chunks are there.
      this.cache.put(base, String(count), TTL_SECONDS);
    } catch {
      // cache full or unavailable: the next request reads the Sheet
    }
  }

  /** After a write to the tab. */
  forget(tab: string): void {
    const gen = forgetTab(this.cache, tab);
    if (this.gens) this.gens[genKey(tab)] = gen;
  }

  private key(tab: string): string {
    this.gens ??= this.cache.getAll(this.tabs.map(genKey));
    // A tab missing from the list (new tab) is looked up on its own.
    if (!this.tabs.includes(tab) && !(genKey(tab) in this.gens)) {
      this.gens[genKey(tab)] = this.cache.get(genKey(tab)) ?? '0';
    }
    return `tab:${tab}:${this.gens[genKey(tab)] ?? '0'}`;
  }
}

// Sheet cells read as Date objects (a date typed by hand) must come back as Dates.
function replace(this: Record<string, unknown>, key: string, value: unknown): unknown {
  const raw = this[key];
  return raw instanceof Date ? { $d: raw.getTime() } : value;
}

function revive(_key: string, value: unknown): unknown {
  return value && typeof value === 'object' && '$d' in value ? new Date((value as { $d: number }).$d) : value;
}
