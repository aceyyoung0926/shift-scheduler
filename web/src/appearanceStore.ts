import type { AppearanceView } from '../../src/app/appearance';
import { sanitizeAppearance, type AppearancePatch } from '../../src/domain/appearance';
import { applyAppearance } from './leavePalette';

// The saved 顏色與格線設定 is kept on this device so the first paint already uses it (no flash of the
// defaults); every start / return to the app asks the server again and re-applies what it says.

const KEY = 'appearance.v1';

export function cachedAppearance(): AppearancePatch | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? sanitizeAppearance(JSON.parse(raw)).patch : null;
  } catch {
    return null;
  }
}

export function rememberAppearance(settings: AppearancePatch): void {
  try {
    if (Object.keys(settings).length) localStorage.setItem(KEY, JSON.stringify(settings));
    else localStorage.removeItem(KEY);
  } catch {
    // private mode: the server copy is fetched on every start anyway
  }
}

/** Applies what the server says (and remembers it). Failures (offline, signed out) keep what is shown. */
export async function syncAppearance(api: { get(): Promise<AppearanceView> }): Promise<void> {
  try {
    const { settings } = await api.get();
    applyAppearance(settings);
    rememberAppearance(settings);
  } catch {
    // keep the copy on this device
  }
}

/** Before the first render: the copy on this device. */
export function bootAppearance(): void {
  applyAppearance(cachedAppearance());
}
