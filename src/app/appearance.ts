import { sanitizeAppearance, type AppearancePatch } from '../domain/appearance';
import type { Viewer } from './auth';
import { AppError } from './errors';
import type { Deps } from './ports';

/** The Rules row that holds the saved colours and grid lines (JSON, written only by saveAppearance). */
export const APPEARANCE_RULE = '顏色與格線設定';
const APPEARANCE_NOTE = '主管在「顏色與格線設定」頁存的顏色與格線（JSON）；請用那一頁修改，空白＝內建預設';
const MAX_JSON = 4000;

export interface AppearanceView {
  /** Only what the 主管 saved; the rest keeps the built-in defaults. Empty = all defaults. */
  settings: AppearancePatch;
}

/** Everyone signed in reads it (every table uses it). A bad or hand-edited value is ignored field by field. */
export function getAppearance(deps: Deps): AppearanceView {
  const raw = (deps.repo.getRules()[APPEARANCE_RULE] ?? '').trim();
  if (!raw) return { settings: {} };
  try {
    return { settings: sanitizeAppearance(JSON.parse(raw)).patch };
  } catch {
    return { settings: {} };
  }
}

/**
 * The 主管 saves (caller already checked the role). `rawJson` blank = restore the defaults.
 * Every colour must be #rrggbb and every choice must be on the allow-list, otherwise nothing is written.
 */
export function saveAppearance(deps: Deps, viewer: Viewer, rawJson: string | undefined): AppearanceView {
  const text = (rawJson ?? '').trim();
  let stored = '';
  if (text) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new AppError('INVALID_INPUT', '設定不是有效的 JSON');
    }
    const { patch, errors } = sanitizeAppearance(parsed);
    if (errors.length) throw new AppError('INVALID_INPUT', errors.join('；'));
    stored = JSON.stringify(patch);
    if (stored.length > MAX_JSON) throw new AppError('INVALID_INPUT', '設定太長');
  }
  deps.repo.runExclusive(() => {
    deps.repo.setRule(APPEARANCE_RULE, stored, APPEARANCE_NOTE);
    deps.repo.appendAudits([
      {
        at: new Date(deps.clock.now()).toISOString(),
        actor: viewer.email,
        action: stored ? '顏色與格線設定' : '顏色與格線還原預設',
        target: APPEARANCE_RULE,
        detail: stored,
      },
    ]);
  });
  return getAppearance(deps);
}
