// 顏色與格線設定: the shape of what the 主管 may change about colours and grid lines, how it is
// validated (server AND client use the same code), and the pure colour maths (contrast, ink, dark twin).
// No default value lives here: the defaults are in web/src/leavePalette.ts (the one palette module);
// what is saved in the Rules tab is only an overlay on top of them.

export const HATCHES = ['none', 'diagonal', 'cross', 'horizontal', 'vertical'] as const;
export type Hatch = (typeof HATCHES)[number];

/** Every colour the palette owns: the leave kinds and the 不排此班 look. */
export const KIND_KEYS = ['designated', 'special', 'annual', 'unknown', 'unavailable'] as const;
export type KindKey = (typeof KIND_KEYS)[number];

/** Date header colours alternate by month parity: odd = 單月 (1,3,5,7,9,11), even = 雙月 (2,4,…,12). */
export const MONTH_KEYS = ['odd', 'even'] as const;
export type MonthKey = (typeof MONTH_KEYS)[number];
export const monthParity = (iso: string): MonthKey => (Number(iso.slice(5, 7)) % 2 === 1 ? 'odd' : 'even');

export const THICKNESSES = ['none', 'hairline', 'normal', 'thick'] as const;
export const DIRECTIONS = ['rows', 'both'] as const;
export const WEEK_LINES = ['none', 'normal', 'strong'] as const;
export const SPACINGS = ['none', 'small', 'medium'] as const;

export interface KindSetting {
  /** #rrggbb, light theme (and print, and exported images). */
  fill: string;
  /** #rrggbb for the dark theme; null = derived automatically. */
  darkFill: string | null;
  hatch: Hatch;
  /** Opacity of the fill, integer 0–100 (100 = solid; old saved rows have none = 100). */
  alpha: number;
}

export interface GridSetting {
  color: string;
  darkColor: string | null;
  /** Opacity of the line colour, integer 0–100. */
  alpha: number;
  thickness: (typeof THICKNESSES)[number];
  /** rows = horizontal lines only; both = horizontal and vertical. */
  direction: (typeof DIRECTIONS)[number];
  /** The line at the start of every week (Monday). */
  weekLine: (typeof WEEK_LINES)[number];
  /** Gap between cells. */
  spacing: (typeof SPACINGS)[number];
}

export interface MonthSetting {
  /** #rrggbb, light theme (and print, and exported images). */
  fill: string;
  /** #rrggbb for the dark theme; null = derived automatically. */
  darkFill: string | null;
  /** Opacity of the fill, integer 0–100. */
  alpha: number;
}

/** Text colour of an abnormal head count (the red 藥師+助理 on 人數 / 休假人數 rows). */
export interface AlertSetting {
  /** #rrggbb, light theme (and print, and exported images). */
  color: string;
  /** #rrggbb for the dark theme; null = derived automatically (the light colour, lightened). */
  darkColor: string | null;
  /** Opacity of the text colour, integer 0–100. */
  alpha: number;
}

export interface Appearance {
  kinds: Record<KindKey, KindSetting>;
  /** Fill of the date header cells, by month parity. */
  months: Record<MonthKey, MonthSetting>;
  grid: GridSetting;
  /** Abnormal head-count figures; the cell tint is derived from this colour. */
  alert: AlertSetting;
}

/** What is stored: any subset of the settings (the rest keeps the built-in defaults). */
export interface AppearancePatch {
  kinds?: Partial<Record<KindKey, Partial<KindSetting>>>;
  months?: Partial<Record<MonthKey, Partial<MonthSetting>>>;
  grid?: Partial<GridSetting>;
  alert?: Partial<AlertSetting>;
}

export const isHexColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
export const isAlpha = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100;
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === 'string' && (list as readonly string[]).includes(v);

/**
 * Checks a settings object field by field. `errors` names every bad field; `patch` holds the good ones
 * (colours lower-cased). Unknown keys are ignored. A stored value is read with this too, so a hand-edited
 * Rules cell can never break a page: bad fields are simply dropped.
 */
export function sanitizeAppearance(raw: unknown): { patch: AppearancePatch; errors: string[] } {
  const errors: string[] = [];
  const patch: AppearancePatch = {};
  const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const root = obj(raw);
  if (!root) return { patch, errors: ['設定格式不對'] };

  const kinds = obj(root.kinds);
  if (root.kinds !== undefined && !kinds) errors.push('kinds 格式不對');
  if (kinds) {
    patch.kinds = {};
    for (const key of Object.keys(kinds)) {
      if (!oneOf(KIND_KEYS, key)) continue;
      const k = obj(kinds[key]);
      if (!k) {
        errors.push(`${key} 格式不對`);
        continue;
      }
      const out: Partial<KindSetting> = {};
      if (k.fill !== undefined) isHexColor(k.fill) ? (out.fill = k.fill.toLowerCase()) : errors.push(`${key} 顏色要是 #rrggbb`);
      if (k.darkFill !== undefined) {
        if (k.darkFill === null || k.darkFill === '') out.darkFill = null;
        else isHexColor(k.darkFill) ? (out.darkFill = k.darkFill.toLowerCase()) : errors.push(`${key} 深色顏色要是 #rrggbb`);
      }
      if (k.alpha !== undefined) isAlpha(k.alpha) ? (out.alpha = k.alpha) : errors.push(`${key} 透明度要是 0–100 的整數`);
      if (k.hatch !== undefined) oneOf(HATCHES, k.hatch) ? (out.hatch = k.hatch) : errors.push(`${key} 紋路不在允許的清單`);
      patch.kinds[key] = out;
    }
  }

  const months = obj(root.months);
  if (root.months !== undefined && !months) errors.push('months 格式不對');
  if (months) {
    patch.months = {};
    for (const key of Object.keys(months)) {
      if (!oneOf(MONTH_KEYS, key)) continue;
      const m = obj(months[key]);
      if (!m) {
        errors.push(`${key} 月份顏色格式不對`);
        continue;
      }
      const out: Partial<MonthSetting> = {};
      const name = key === 'odd' ? '單月日期' : '雙月日期';
      if (m.fill !== undefined) isHexColor(m.fill) ? (out.fill = m.fill.toLowerCase()) : errors.push(`${name}顏色要是 #rrggbb`);
      if (m.darkFill !== undefined) {
        if (m.darkFill === null || m.darkFill === '') out.darkFill = null;
        else isHexColor(m.darkFill) ? (out.darkFill = m.darkFill.toLowerCase()) : errors.push(`${name}深色顏色要是 #rrggbb`);
      }
      if (m.alpha !== undefined) isAlpha(m.alpha) ? (out.alpha = m.alpha) : errors.push(`${name}透明度要是 0–100 的整數`);
      patch.months[key] = out;
    }
  }

  const grid = obj(root.grid);
  if (root.grid !== undefined && !grid) errors.push('grid 格式不對');
  if (grid) {
    const out: Partial<GridSetting> = {};
    if (grid.color !== undefined) isHexColor(grid.color) ? (out.color = grid.color.toLowerCase()) : errors.push('格線顏色要是 #rrggbb');
    if (grid.darkColor !== undefined) {
      if (grid.darkColor === null || grid.darkColor === '') out.darkColor = null;
      else isHexColor(grid.darkColor) ? (out.darkColor = grid.darkColor.toLowerCase()) : errors.push('格線深色顏色要是 #rrggbb');
    }
    if (grid.alpha !== undefined) isAlpha(grid.alpha) ? (out.alpha = grid.alpha) : errors.push('格線透明度要是 0–100 的整數');
    if (grid.thickness !== undefined) oneOf(THICKNESSES, grid.thickness) ? (out.thickness = grid.thickness) : errors.push('格線粗細不在允許的清單');
    if (grid.direction !== undefined) oneOf(DIRECTIONS, grid.direction) ? (out.direction = grid.direction) : errors.push('格線方向不在允許的清單');
    if (grid.weekLine !== undefined) oneOf(WEEK_LINES, grid.weekLine) ? (out.weekLine = grid.weekLine) : errors.push('週界線不在允許的清單');
    if (grid.spacing !== undefined) oneOf(SPACINGS, grid.spacing) ? (out.spacing = grid.spacing) : errors.push('格距不在允許的清單');
    patch.grid = out;
  }

  const alert = obj(root.alert);
  if (root.alert !== undefined && !alert) errors.push('alert 格式不對');
  if (alert) {
    const out: Partial<AlertSetting> = {};
    if (alert.color !== undefined) isHexColor(alert.color) ? (out.color = alert.color.toLowerCase()) : errors.push('異常人數文字顏色要是 #rrggbb');
    if (alert.darkColor !== undefined) {
      if (alert.darkColor === null || alert.darkColor === '') out.darkColor = null;
      else isHexColor(alert.darkColor) ? (out.darkColor = alert.darkColor.toLowerCase()) : errors.push('異常人數文字深色顏色要是 #rrggbb');
    }
    if (alert.alpha !== undefined) isAlpha(alert.alpha) ? (out.alpha = alert.alpha) : errors.push('異常人數文字透明度要是 0–100 的整數');
    patch.alert = out;
  }
  return { patch, errors };
}

// ---- colour maths ----

export function rgbOf(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;

/** WCAG relative luminance, 0 (black) … 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two colours, 1 … 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export const INK_DARK = '#111111';
export const INK_LIGHT = '#ffffff';
/** The contrast WCAG asks of normal text. */
export const MIN_CONTRAST = 4.5;

/**
 * The text colour on a fill: black, unless black reads worse than MIN_CONTRAST, then whichever of
 * black / white has the higher contrast. One rule for every table, print, image, legend and preview.
 */
export function pickInk(fill: string): string {
  const dark = contrastRatio(fill, INK_DARK);
  if (dark >= MIN_CONTRAST) return INK_DARK;
  return contrastRatio(fill, INK_LIGHT) > dark ? INK_LIGHT : INK_DARK;
}

/** Reds for 加班 text, the most vivid first: dark ones for light fills, then light ones for dark fills. */
const REDS = ['#c00000', '#b00000', '#a00000', '#8c0000', '#700000', '#ff6b6b', '#ff8a80', '#ffaba3', '#ffcdc8', '#ffe3e0'];

/** The most vivid red that reads on a fill (MIN_CONTRAST); on a mid-tone where none does, the red with the highest contrast. */
export function pickRed(fill: string): string {
  const best = REDS.reduce((a, b) => (contrastRatio(b, fill) > contrastRatio(a, fill) ? b : a));
  return REDS.find((c) => contrastRatio(c, fill) >= MIN_CONTRAST) ?? best;
}

/** True when even the better of the two inks stays under MIN_CONTRAST (a mid-tone): the only case worth a warning. */
export function inkTooWeak(fill: string): boolean {
  return contrastRatio(fill, pickInk(fill)) < MIN_CONTRAST;
}

function hslOf(hex: string): [number, number, number] {
  const [r, g, b] = rgbOf(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
}

/**
 * The dark-theme twin of a light colour: same hue, lightness flipped into the dark range.
 * 'line' keeps a line visible on the dark card (lightness 0.2–0.4); 'fill' stays a muted dark surface.
 */
export function deriveDark(hex: string, role: 'fill' | 'line'): string {
  const [h, s, l] = hslOf(hex);
  const [lo, hi] = role === 'line' ? [0.2, 0.42] : [0.1, 0.32];
  return fromHsl(h, Math.min(s, 0.5), lo + (1 - l) * (hi - lo));
}

/** The page behind a table: white in light theme, print and exported images; the card surface in dark theme. */
export const LIGHT_SURFACE = '#ffffff';
export const DARK_SURFACE = '#1e2328';

/** `hex` at `alpha` % laid over `bg`: the colour the eye actually sees. */
export function compositeOver(hex: string, alpha: number, bg: string): string {
  const t = Math.min(100, Math.max(0, alpha)) / 100;
  return mixColors(bg, hex, t);
}

/** CSS / canvas colour: the plain hex at 100 %, otherwise rgb(r g b / a). */
export function withAlpha(hex: string, alpha: number): string {
  if (alpha >= 100) return hex;
  const [r, g, b] = rgbOf(hex);
  return `rgb(${r} ${g} ${b} / ${Math.max(0, alpha) / 100})`;
}

/** Ink for a fill of this opacity over the surface of a theme. */
export const inkOver = (hex: string, alpha: number, theme: 'light' | 'dark'): string =>
  pickInk(compositeOver(hex, alpha, theme === 'light' ? LIGHT_SURFACE : DARK_SURFACE));

/** `pickRed` for a fill of this opacity over the surface of a theme. */
export const redOver = (hex: string, alpha: number, theme: 'light' | 'dark'): string =>
  pickRed(compositeOver(hex, alpha, theme === 'light' ? LIGHT_SURFACE : DARK_SURFACE));

/** `mix(a, b, t)`: t = 0 is a, t = 1 is b. */
export function mixColors(a: string, b: string, t: number): string {
  const [x, y] = [rgbOf(a), rgbOf(b)];
  return toHex(x.map((v, i) => v + (y[i] - v) * t));
}
