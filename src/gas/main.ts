import { handleRequest, type ApiRequest, type ApiResponse } from '../app/api';
import { ADMIN_EMAIL_RULE } from '../app/auth';
import { RULE_DEFAULTS, RULE_NOTES, type RuleName } from '../app/rules';
import type { Clock, Deps } from '../app/ports';
import { buildDemoData } from '../demo/seed';
import {
  PERIOD_STATUS,
  ROLE,
  ROSTER_SOURCE,
  SHEETS,
  SHIFT,
  SHIFT_ROWS,
  formatAllowedShifts,
} from './schema';
import { ADMIN_EMAIL_SEED, GOOGLE_CLIENT_ID } from './config';
import { GoogleIdentityVerifier, HmacTokenService } from './googleAuth';
import { SheetRepository } from './SheetRepository';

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

function deps(): Deps {
  return {
    repo: new SheetRepository(spreadsheet(), timeZone()),
    clock: gasClock,
    identity: new GoogleIdentityVerifier(GOOGLE_CLIENT_ID),
    tokens: new HmacTokenService(),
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
  return json(handleRequest(deps(), body));
}

/**
 * One-time setup, run by hand from the Apps Script editor. Creates missing
 * tabs with headers, and seeds the fictional demo period only when the Staff
 * tab is empty. Never overwrites existing rows.
 */
export function setupSheets(): string {
  const ss = spreadsheet();
  const log: string[] = [];

  const ensure = (def: { name: string; headers: readonly string[] }) => {
    let sheet = ss.getSheetByName(def.name);
    if (!sheet) {
      sheet = ss.insertSheet(def.name);
      log.push(`created ${def.name}`);
    }
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, def.headers.length).setValues([[...def.headers]]).setFontWeight('bold');
      sheet.setFrozenRows(1);
      // Plain text everywhere so dates stay YYYY-MM-DD and ids stay strings.
      sheet.getRange(1, 1, sheet.getMaxRows(), def.headers.length).setNumberFormat('@');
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
  ensure(SHEETS.leaves);
  ensure(SHEETS.unavailability);
  ensure(SHEETS.audit);

  const ruleNames = rulesSheet.getLastRow() > 1
    ? rulesSheet.getRange(2, 1, rulesSheet.getLastRow() - 1, 1).getValues().map((r) => String(r[0]).trim())
    : [];
  if (!ruleNames.includes(ADMIN_EMAIL_RULE)) {
    append(rulesSheet, [[ADMIN_EMAIL_RULE, ADMIN_EMAIL_SEED, '這個 Google 帳號登入後有主管權限']]);
    log.push('added admin email rule');
  }
  const missingRules = (Object.keys(RULE_DEFAULTS) as RuleName[]).filter((n) => !ruleNames.includes(n));
  if (missingRules.length) {
    append(rulesSheet, missingRules.map((n) => [n, String(RULE_DEFAULTS[n]), RULE_NOTES[n]]));
    log.push(`added rules: ${missingRules.join(', ')}`);
  }

  if (shiftsSheet.getLastRow() === 1) append(shiftsSheet, SHIFT_ROWS);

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

  const message = log.length ? log.join('; ') : 'nothing to do';
  console.log(message);
  return message;
}
