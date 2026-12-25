import { handleRequest, type ApiRequest, type ApiResponse } from '../app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE } from '../app/auth';

import { RULE_DEFAULTS, RULE_NOTES, type RuleName } from '../app/rules';
import type { Clock, Deps, Mailer } from '../app/ports';
import { buildDemoData } from '../demo/seed';
import { defaultRequirementRows, loadRequirements, missingWeekRows } from '../app/requirements';
import {
  DAY_TYPE,
  PERIOD_STATUS,
  ROLE,
  ROSTER_SOURCE,
  SHEETS,
  SHIFT,
  SHIFT_ROWS,
  formatAllowedShifts,
} from './schema';
import { ADMIN_EMAIL_SEED, APP_URL, GOOGLE_CLIENT_ID } from './config';
import { GasMailer } from './GasMailer';
import { namedMailer, titleNames } from '../app/titleNames';
import { DrivePhotoStore } from './DrivePhotoStore';
import { PropertiesOutbox } from './PropertiesOutbox';
import { noteNextDue, publishDueRosters, runIfNoted, type DueNote } from '../app/autoPublish';
import { settleCoordinations } from '../app/coordination';
import { flushOutbox as flushOutboxService } from '../app/formNotices';
import { purgeExpiredProofs } from '../app/proofs';
import { runSchedule as runScheduleService, sendTestNotice } from '../app/notify';
import { GoogleIdentityVerifier, HmacTokenService } from './googleAuth';
import { SheetRepository, type ReadStats } from './SheetRepository';
import { TabCache, forgetTab } from './tabCache';

const MANAGER_EMAIL_NOTE = '這個 Google 帳號登入後有店長權限（休假管理、手動改班表、匯入、核准；不能自動排班與發佈）';
const OWNER_EMAIL_NOTE = '這個 Google 帳號登入後是主管：自動排班與發佈班表只有主管能做，店長能做的其他事（改班表、休假、匯入）也都能做';

// Apps Script entry points. scripts/build-gas.mjs bundles this module and
// exposes doGet / doPost / setupSheets as global functions.

function spreadsheet(): GoogleAppsScript.Spreadsheet.Spreadsheet {
  // The script is bound to the private Sheet, so no Sheet ID is needed and the
  // "currentonly" scope keeps it from touching any other spreadsheet.
  return SpreadsheetApp.getActiveSpreadsheet();
}

function timeZone(): string {
  return Session.getScriptTimeZone() || 'Asia/Taipei';
}

const gasClock: Clock = {
  today: () => Utilities.formatDate(new Date(), timeZone(), 'yyyy-MM-dd'),
  now: () => Date.now(),
};

/** Mail says the 店長's / 主管's names instead of the titles (read when sending). */
function mailer(repo: Deps['repo']): Mailer {
  return namedMailer(new GasMailer(), () => titleNames(repo));
}

const ALL_TABS = Object.values(SHEETS).map((d) => d.name);

/** Tab values shared between requests (see tabCache.ts). */
function tabCache(): TabCache {
  return new TabCache(CacheService.getScriptCache(), ALL_TABS);
}

function deps(): Deps {
  const repo = new SheetRepository(spreadsheet(), timeZone(), tabCache());
  return {
    repo,
    clock: gasClock,
    identity: new GoogleIdentityVerifier(GOOGLE_CLIENT_ID),
    tokens: new HmacTokenService(),
    mailer: mailer(repo),
    appUrl: APP_URL,
    photos: new DrivePhotoStore(),
    outbox: new PropertiesOutbox(),
  };
}

function json(res: ApiResponse): GoogleAppsScript.Content.TextOutput {
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}

/** Health check only: data is served via doPost so session tokens never sit in URLs. */
export function doGet(): GoogleAppsScript.Content.TextOutput {
  return json({ ok: true, data: 'shift-scheduler api' });
}

/** Body is JSON sent as text/plain (avoids a CORS preflight): { action, token, ...params }. */
export function doPost(e: GoogleAppsScript.Events.DoPost): GoogleAppsScript.Content.TextOutput {
  let body: ApiRequest = {};
  try {
    const parsed = JSON.parse(e?.postData?.contents || '{}');
    if (parsed && typeof parsed === 'object') {
      body = Object.fromEntries(
        Object.entries(parsed).filter(([, v]) => typeof v === 'string'),
      ) as ApiRequest;
    }
  } catch {
    // fall through: handleRequest rejects the missing action
  }
  const started = Date.now();
  const d = deps();
  const res = handleRequest(d, body);
  logRequest(body.action, res, Date.now() - started, d.repo);
  return json(res);
}

/**
 * One line per request in the Apps Script execution log, to see where time
 * goes: action, total ms, and per tab the Sheet reads, their ms and cache hits.
 * Never parameters or data (they may hold personal details).
 */
function logRequest(action: string | undefined, res: ApiResponse, ms: number, repo: Deps['repo']): void {
  const tabs = repo instanceof SheetRepository ? repo.readStats() : {};
  const reads = Object.values(tabs).reduce((n, t) => n + t.reads, 0);
  const readMs = Object.values(tabs).reduce((n, t) => n + t.ms, 0);
  const hits = Object.values(tabs).reduce((n, t) => n + t.hits, 0);
  const shared = Object.values(tabs).reduce((n, t) => n + t.shared, 0);
  const sharedMs = Object.values(tabs).reduce((n, t) => n + t.sharedMs, 0);
  const line = JSON.stringify({ perf: action ?? '', ok: res.ok, ms, reads, readMs, shared, sharedMs, hits, tabs, at: new Date().toISOString() });
  console.log(line);
  rememberPerf(line);
}

const PERF_KEY = 'perfLog';
const PERF_KEEP = 150;

/**
 * The execution log hides console output of web-app requests made by other
 * people, so the last request timings are also kept in the script cache (6 h)
 * for showPerfLog. Concurrent requests may drop a line; that is fine here.
 */
function rememberPerf(line: string): void {
  try {
    const cache = CacheService.getScriptCache();
    const lines = JSON.parse(cache.get(PERF_KEY) ?? '[]') as string[];
    lines.push(line);
    cache.put(PERF_KEY, JSON.stringify(lines.slice(-PERF_KEEP)), 21600);
  } catch {
    // timing is best effort
  }
}

type PerfLine = {
  perf: string; ok: boolean; ms: number; reads: number; readMs: number; shared?: number; sharedMs?: number; hits: number; tabs: ReadStats; at: string;
};

/**
 * Run by hand from the editor: per action, the average request time and, per
 * tab, how often it came from the Sheet / the shared cache / this request.
 * Only lines written since the shared cache exists (they carry `shared`).
 * Compact on purpose: the editor log cuts long output.
 */
export function showPerfLog(): string {
  const all = (JSON.parse(CacheService.getScriptCache().get(PERF_KEY) ?? '[]') as string[]).map((l) => JSON.parse(l) as PerfLine);
  const lines = all.filter((l) => l.shared !== undefined);
  const by = new Map<string, PerfLine[]>();
  for (const l of lines) by.set(l.perf, [...(by.get(l.perf) ?? []), l]);
  const avg = (ls: PerfLine[], f: (l: PerfLine) => number) => Math.round(ls.reduce((n, l) => n + f(l), 0) / ls.length);
  const table = [...by.entries()].map(([action, ls]) => {
    const tabs: Record<string, { reads: number; shared: number; ms: number }> = {};
    for (const l of ls) {
      for (const [t, s] of Object.entries(l.tabs)) {
        const a = (tabs[t] ??= { reads: 0, shared: 0, ms: 0 });
        a.reads += s.reads;
        a.shared += s.shared ?? 0;
        a.ms += s.ms;
      }
    }
    const perTab = Object.entries(tabs)
      .sort((a, b) => b[1].ms - a[1].ms)
      .map(([t, a]) => `${t} ${a.reads}/${a.shared}`)
      .join(' ');
    return `${action} ×${ls.length}: ${avg(ls, (l) => l.ms)} ms (sheet ${avg(ls, (l) => l.readMs)}, cache ${avg(ls, (l) => l.sharedMs ?? 0)}) | sheet/cache: ${perTab}`;
  });
  const recent = lines.slice(-25).map((l) => {
    const from = (pick: (s: ReadStats[string]) => number) =>
      Object.entries(l.tabs).filter(([, s]) => pick(s) > 0).map(([t]) => t).join(',');
    return `${l.at.slice(11, 19)} ${l.perf} ${l.ms}ms S[${from((s) => s.reads)}] C[${from((s) => s.shared ?? 0)}]`;
  });
  const message = [`${lines.length} of ${all.length} requests since the shared cache`, ...table, '--- last 25 (S = Sheet, C = cache) ---', ...recent].join('\n');
  console.log(message);
  return message;
}

/**
 * One-time setup, run by hand from the Apps Script editor. Creates missing
 * tabs with headers, and seeds the fictional demo period only when the Staff
 * tab is empty. Never overwrites existing rows.
 */
export function setupSheets(): string {
  const ss = spreadsheet();
  const log: string[] = [];

  // plain: format the columns as text. Off for Punches, whose IMPORTRANGE values
  // (dates, times) must keep their own types.
  const ensure = (def: { name: string; headers: readonly string[] }, plain = true) => {
    let sheet = ss.getSheetByName(def.name);
    if (!sheet) {
      sheet = ss.insertSheet(def.name);
      log.push(`created ${def.name}`);
    }
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, def.headers.length).setValues([[...def.headers]]).setFontWeight('bold');
      sheet.setFrozenRows(1);
      // Plain text everywhere so dates stay YYYY-MM-DD and ids stay strings.
      if (plain) sheet.getRange(1, 1, sheet.getMaxRows(), def.headers.length).setNumberFormat('@');
    } else {
      // Existing tab: append header columns added in later versions; data stays as is.
      const width = sheet.getLastColumn();
      const have = sheet.getRange(1, 1, 1, width).getValues()[0].map((h) => String(h).trim());
      const missing = def.headers.filter((h) => !have.includes(h));
      if (missing.length) {
        sheet.getRange(1, width + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
        if (plain) sheet.getRange(1, width + 1, sheet.getMaxRows(), missing.length).setNumberFormat('@');
        log.push(`added columns to ${def.name}: ${missing.join(', ')}`);
      }
    }
    return sheet;
  };

  const append = (sheet: GoogleAppsScript.Spreadsheet.Sheet, rows: string[][]) => {
    if (rows.length) sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  };

  const staffSheet = ensure(SHEETS.staff);
  const shiftsSheet = ensure(SHEETS.shifts);
  const periodsSheet = ensure(SHEETS.periods);
  const rosterSheet = ensure(SHEETS.roster);
  const rulesSheet = ensure(SHEETS.rules);
  const requirementsSheet = ensure(SHEETS.requirements);
  ensure(SHEETS.leaves);
  ensure(SHEETS.coordinations);
  ensure(SHEETS.annualQuota);
  ensure(SHEETS.rosterNotes);
  ensure(SHEETS.rosterSnapshots);
  ensure(SHEETS.unavailability);
  ensure(SHEETS.audit);
  ensure(SHEETS.notices);
  ensure(SHEETS.specialDays);
  ensure(SHEETS.overtime);
  ensure(SHEETS.attendance);
  ensure(SHEETS.leaveForms);
  ensure(SHEETS.leavePayroll);
  ensure(SHEETS.punches, false);
  ensure(SHEETS.timeBank);
  ensure(SHEETS.proofs);
  ensure(SHEETS.ownerAway);
  // IMPORTRANGE values (ISO text, ids) must keep their own types: no text format.
  ensure(SHEETS.bindingRequests, false);
  ensure(SHEETS.bindingDecisions);
  ensure(SHEETS.boundDevices, false);
  ensure(SHEETS.deviceRevocations);

  const ruleNames = rulesSheet.getLastRow() > 1
    ? rulesSheet.getRange(2, 1, rulesSheet.getLastRow() - 1, 1).getValues().map((r) => String(r[0]).trim())
    : [];
  // A v1 sheet keeps its old 「主管 email」 row, which still means the 店長; the
  // manager renames it to 「店長 email」 by hand before adding the 主管 account.
  if (!ruleNames.includes(MANAGER_EMAIL_RULE) && !ruleNames.includes(OWNER_EMAIL_RULE)) {
    append(rulesSheet, [
      [MANAGER_EMAIL_RULE, ADMIN_EMAIL_SEED, MANAGER_EMAIL_NOTE],
      [OWNER_EMAIL_RULE, '', OWNER_EMAIL_NOTE],
    ]);
    log.push('added 店長 / 主管 email rules');
  } else if (ruleNames.includes(MANAGER_EMAIL_RULE) && !ruleNames.includes(OWNER_EMAIL_RULE)) {
    append(rulesSheet, [[OWNER_EMAIL_RULE, '', OWNER_EMAIL_NOTE]]);
    log.push('added 主管 email rule');
  }
  const missingRules = (Object.keys(RULE_DEFAULTS) as RuleName[]).filter((n) => !ruleNames.includes(n));
  if (missingRules.length) {
    append(rulesSheet, missingRules.map((n) => [n, String(RULE_DEFAULTS[n]), RULE_NOTES[n]]));
    log.push(`added rules: ${missingRules.join(', ')}`);
  }

  if (shiftsSheet.getLastRow() === 1) append(shiftsSheet, SHIFT_ROWS);
  if (requirementsSheet.getLastRow() === 1) {
    append(
      requirementsSheet,
      defaultRequirementRows().map((r) => [DAY_TYPE.label(r.dayType), SHIFT.label(r.shift), ROLE.label(r.role), String(r.min), String(r.ideal)]),
    );
    log.push('seeded Requirements');
  } else {
    // An older tab (平日 / 週六 / 週日): add the 週一…週日 rows it lacks, each with the value that slot has
    // today, so nothing changes until the manager edits them. Existing rows are never touched.
    const raw = requirementsSheet.getRange(2, 1, requirementsSheet.getLastRow() - 1, 3).getValues();
    const present = raw.flatMap((r) => {
      const dayType = DAY_TYPE.parse(String(r[0]));
      const shift = SHIFT.parse(String(r[1]));
      const role = ROLE.parse(String(r[2]));
      return dayType && shift && role ? [{ dayType, shift, role }] : [];
    });
    const current = loadRequirements(new SheetRepository(ss, timeZone()));
    const rows = missingWeekRows(current, present);
    if (rows.length) {
      append(requirementsSheet, rows.map((r) => [DAY_TYPE.label(r.dayType), SHIFT.label(r.shift), ROLE.label(r.role), String(r.min), String(r.ideal)]));
      log.push(`added ${rows.length} Requirements rows (週一…週日, current values)`);
    }
  }

  if (staffSheet.getLastRow() === 1) {
    const demo = buildDemoData(gasClock.today());
    append(
      staffSheet,
      demo.staff.map((s) => [
        s.id, s.name, s.shortName, ROLE.label(s.role), formatAllowedShifts(s.allowedShifts), s.email, '', '',
      ]),
    );
    append(
      periodsSheet,
      demo.periods.map((p) => [p.id, p.startDate, p.endDate, '', '', '', PERIOD_STATUS.label(p.status), '']),
    );
    append(
      rosterSheet,
      demo.roster.map((r) => [r.periodId, r.date, SHIFT.label(r.shift), r.staffId, ROSTER_SOURCE.label(r.source), '', '']),
    );
    log.push(`seeded demo: ${demo.staff.length} staff, ${demo.roster.length} roster rows`);
  }

  // setupSheets writes around the repository: no request may keep old values.
  const cache = CacheService.getScriptCache();
  for (const tab of ALL_TABS) forgetTab(cache, tab);

  const message = log.length ? log.join('; ') : 'nothing to do';
  console.log(message);
  return message;
}

/**
 * Simple trigger: a hand edit in the Sheet (e.g. a Rules value) reaches the
 * app at once instead of after the shared cache expires. Edits the trigger
 * does not see (deleting rows, sorting) show within TTL_SECONDS.
 */
export function onEdit(e: GoogleAppsScript.Events.SheetsOnEdit): void {
  try {
    forgetTab(CacheService.getScriptCache(), e.range.getSheet().getName());
  } catch {
    // never block an edit
  }
}

/** The coming 預定公佈 instant, kept in a Script Property (the properties the outbox already uses: no new scope). */
const dueNote: DueNote = {
  get: () => PropertiesService.getScriptProperties().getProperty('autoPublishAt'),
  set: (v) => void PropertiesService.getScriptProperties().setProperty('autoPublishAt', v),
  clear: () => void PropertiesService.getScriptProperties().deleteProperty('autoPublishAt'),
};

/** Runs one job of a trigger. A failure is logged and tried again by a later run; it never stops the rest of the trigger. */
function guarded(what: string, work: () => unknown): string {
  try {
    return JSON.stringify(work()) ?? '';
  } catch (err) {
    const message = `${what} failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`;
    console.error(message);
    return message;
  }
}

/**
 * Time-driven trigger handler (see installTriggers): publishes a roster whose
 * 預定公佈 has come (see autoPublish.ts), moves period statuses
 * forward and sends due notices. Emails go out only when the Rules row
 * 寄送 Email 通知 is 是; otherwise this is a dry run that logs them.
 */
export function runSchedule(): string {
  const d = deps();
  flushOutboxService(d); // backup for the every-minute flushOutbox trigger
  const published = guarded('auto publish', () => {
    const done = publishDueRosters(d);
    noteNextDue(d, dueNote);
    return done;
  });
  // After publishing, which ends the 協調需求 of that period.
  const coordinations = guarded('coordination', () => settleCoordinations(d));
  const report = runScheduleService(d, mailer(d.repo), { appUrl: APP_URL });
  // Proof photos past Rules 證明照片保存（年） are deleted (the forms stay).
  const expiredProofs = purgeExpiredProofs(d);
  const message = JSON.stringify({ ...report, expiredProofs, published, coordinations });
  console.log(message);
  return message;
}

const TRIGGER_MINUTES = 10;
const OUTBOX_MINUTES = 1;

/**
 * Time-driven trigger handler (every minute, see installTriggers): sends the
 * form notices requests queued. Opens nothing else when the queue is empty,
 * except at 預定公佈 (noted by runSchedule): then it publishes, so the roster is
 * out within about a minute instead of up to ten.
 */
export function flushOutbox(): string {
  guarded('auto publish', () =>
    runIfNoted(dueNote, Date.now(), () => {
      console.log(JSON.stringify(publishDueRosters(deps())));
    }),
  );
  if (!new PropertiesOutbox().list().length) return 'outbox empty';
  const message = JSON.stringify(flushOutboxService(deps()));
  console.log(message);
  return message;
}

/**
 * Run once by hand from the editor (it asks for the mail and trigger
 * permissions). Adds missing tabs and rules, then (re)creates the
 * runSchedule and flushOutbox triggers. Does not send anything by itself.
 */
export function installTriggers(): string {
  const setup = setupSheets();
  for (const t of ScriptApp.getProjectTriggers()) {
    if (['runSchedule', 'flushOutbox'].includes(t.getHandlerFunction())) ScriptApp.deleteTrigger(t);
  }
  ScriptApp.newTrigger('runSchedule').timeBased().everyMinutes(TRIGGER_MINUTES).create();
  ScriptApp.newTrigger('flushOutbox').timeBased().everyMinutes(OUTBOX_MINUTES).create();
  const message = `${setup}; runSchedule trigger every ${TRIGGER_MINUTES} min; flushOutbox every ${OUTBOX_MINUTES} min`;
  console.log(message);
  return message;
}

/** Run by hand: sends a sample opening notice to the manager only. */
export function sendTestEmail(): string {
  const d = deps();
  const mail = sendTestNotice(d, mailer(d.repo), { appUrl: APP_URL });
  const message = `sent "${mail.subject}" to the manager`;
  console.log(message);
  return message;
}

/**
 * Run by hand from the editor: saves, reads back and deletes a 1-pixel photo
 * in the proof folder, logging each step, to check Drive access after a
 * scope or API change. Leaves nothing behind.
 */
export function testProofStorage(): string {
  const store = new DrivePhotoStore();
  // 1×1 white PNG.
  const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
  const steps: string[] = [];
  try {
    const id = store.save('test-proof.png', { mimeType: 'image/png', base64 });
    steps.push(`saved ${id}`);
    const back = store.read(id);
    steps.push(`read ${back.mimeType} ${back.base64.length} chars`);
    store.remove(id);
    steps.push('removed');
  } catch (err) {
    steps.push(`FAILED: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
  }
  const message = steps.join('; ');
  console.log(message);
  return message;
}
