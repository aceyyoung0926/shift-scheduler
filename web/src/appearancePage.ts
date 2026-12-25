import { currentTheme } from './theme';
import type { AppearanceView } from '../../src/app/appearance';
import {
  contrastRatio, compositeOver, deriveDark, inkOver, DARK_SURFACE, LIGHT_SURFACE, HATCHES, MONTH_KEYS,
  type Appearance, type AppearancePatch, type Hatch, type KindKey, type MonthKey,
} from '../../src/domain/appearance';
import { type PageHandle } from './refreshPage';
import { pageToolsHtml, type ToolButton } from './rosterTools';
import { sampleGrid, samplePreLeave } from './appearanceSample';
import { rememberAppearance } from './appearanceStore';
import { gridTableHtml, legendHtml } from './grid';
import {
  KIND_ORDER, LEAVE_DEFAULTS, LEAVE_NAME, PLAIN_KINDS, UNAVAILABLE, alertColor, appearanceDiff, applyAppearance, currentAppearance, kindFill, mergeAppearance, monthFill,
} from './leavePalette';
import { preLeaveGridHtml } from './preLeavePage';
import { legendItems } from './rosterCell';
import { userBadge } from './ui';

export interface AppearanceApi {
  get(): Promise<AppearanceView>;
  /** Only what differs from the defaults; null = restore the defaults. */
  save(settings: AppearancePatch | null): Promise<AppearanceView>;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const clone = (a: Appearance): Appearance => JSON.parse(JSON.stringify(a)) as Appearance;

const KIND_LABEL: Record<KindKey, { title: string; note: string }> = {
  designated: { title: LEAVE_NAME.designated, note: '預排休的「休」，平常最多，建議淡一點' },
  special: { title: LEAVE_NAME.special, note: '' },
  annual: { title: LEAVE_NAME.annual, note: '' },
  unknown: { title: '請假單的假', note: '班表上病假、事假等請假單的假：一律這個顏色、不畫紋路，格子裡寫一個字（病、事…）。紋路只用在看不到假別的休假' },
  unavailable: { title: UNAVAILABLE.name, note: '不是請假：這個班不排（淡色加線）' },
};
const HATCH_LABEL: Record<Hatch, string> = { none: '無紋路', diagonal: '斜線', cross: '交叉線', horizontal: '橫線', vertical: '直線' };
const KIND_PRESETS = ['#fff59d', '#c5e1a5', '#f8bbd0', '#90caf9', '#ffcc80', '#ce93d8', '#80deea', '#eceff1', '#cfd8dc', '#b0bec5', '#e3e6e9', '#ef9a9a'];
const MONTH_PRESETS = ['#4584d3', '#f5c040', '#90caf9', '#ffcc80', '#9ccc65', '#ce93d8', '#80deea', '#ef9a9a', '#e3e6e9', '#b0bec5', '#7e9ec9', '#e8a838'];
const MONTH_LABEL: Record<MonthKey, { title: string; note: string }> = {
  odd: { title: '單月日期', note: '1、3、5、7、9、11 月的日期標題' },
  even: { title: '雙月日期', note: '2、4、6、8、10、12 月的日期標題' },
};
const ALERT_PRESETS = ['#c0392b', '#e74c3c', '#d81b60', '#e65100', '#b71c1c', '#8e24aa', '#6a1b9a', '#1565c0', '#2e7d32', '#111111'];
const LINE_PRESETS = ['#f0f1f3', '#d0d4d8', '#b8bec4', '#9aa1a8', '#6b7580', '#2b3138'];
const THICKNESS_LABEL = { none: '無', hairline: '極細', normal: '標準', thick: '粗' } as const;
const DIRECTION_LABEL = { rows: '只有橫線', both: '橫線＋直線' } as const;
const WEEK_LABEL = { none: '不畫', normal: '標準', strong: '加粗' } as const;
const SPACING_LABEL = { none: '無', small: '小', medium: '中' } as const;

const ratio = (a: string, b: string) => contrastRatio(a, b).toFixed(1);

/**
 * 顏色與格線設定 (主管 only): every leave colour, hatch, the grid lines, a live preview drawn by the real
 * renderers (so what is shown is what the tables look like), restore defaults, save. While editing, the
 * page applies the unsaved values to the whole document (the palette module), and puts the saved ones
 * back when it is left without saving.
 */
/** 儲存 / 還原預設 / 取消更動, the page's three actions in the title bar. */
export function appearanceTools(s: { busy: boolean; dirty: boolean; confirmReset: boolean }): ToolButton[] {
  return [
    { attr: 'data-save', label: s.busy ? '儲存中…' : s.dirty ? '儲存' : '沒有更動', disabled: s.busy || !s.dirty, primary: true },
    { attr: 'data-reset-all', label: s.confirmReset ? '再按一次：全部還原預設' : '還原預設', danger: s.confirmReset, disabled: s.busy },
    { attr: 'data-undo', label: '取消更動', disabled: s.busy || !s.dirty },
  ];
}

export function showAppearancePage(app: HTMLElement, api: AppearanceApi, done: () => void): PageHandle {
  let saved: Appearance = currentAppearance();
  let work: Appearance = clone(saved);
  let theme: 'light' | 'dark' = currentTheme(); // preview starts in the mode the app is in
  let notice = '';
  let error = '';
  let busy = false;
  let confirmReset = false;

  const dirty = () => JSON.stringify(work) !== JSON.stringify(saved);
  const live = () => applyAppearance(work);

  // ---- parts ----

  const swatch = (k: KindKey) => `<i class="ap-sw ${k === 'unavailable' ? 'sw unavailable' : `sw lv-${k}`}"></i>`;

  /** The ink / contrast sentence of one fill; the warning only when neither ink reaches 4.5:1. */
  const inkNote = (fillHex: string, alpha: number, theme: 'light' | 'dark', label: string): string => {
    // judged on the colour as seen: the fill laid over the real background (white, or the dark card)
    const seen = compositeOver(fillHex, alpha, theme === 'light' ? LIGHT_SURFACE : DARK_SURFACE);
    const ink = inkOver(fillHex, alpha, theme);
    const r = ratio(seen, ink);
    const weak = contrastRatio(seen, ink) < 4.5;
    return `<span class="${weak ? 'ap-warn' : 'fine'}">${label}文字會用${ink === '#ffffff' ? '白字' : '黑字'}（對比 ${r}:1）${weak ? '　⚠ 黑字白字都不夠清楚（至少要 4.5:1），建議把顏色調深或調淺' : ''}</span>`;
  };

  const inkLines = (k: KindKey): string => {
    const a = work.kinds[k].alpha;
    const light = work.kinds[k].fill;
    const dark = kindFill(work, k, 'dark');
    return `${inkNote(light, a, 'light', '淺色：')}${dark !== light || a < 100 ? `<br>${inkNote(dark, a, 'dark', '深色：')}` : ''}`;
  };

  const slider = (id: string, value: number) =>
    `<div class="ap-row"><label>透明度 <input type="range" min="0" max="100" step="1" value="${value}" data-alpha="${id}"></label><code data-alpha-out="${id}">${value}%</code><span class="fine">100% = 不透明；越低越透出底色</span></div>`;

  const presets = (list: string[], k: string, f: string) =>
    `<span class="ap-presets">${list.map((c) => `<button type="button" class="ap-pre" data-pre="${c}" data-k="${k}" data-f="${f}" style="background:${c}" aria-label="${c}"></button>`).join('')}</span>`;

  const kindCard = (k: KindKey): string => {
    const s = work.kinds[k];
    const auto = s.darkFill === null;
    const darkValue = kindFill(work, k, 'dark');
    return `<section class="panel ap-card" data-card="${k}">
      <h2>${swatch(k)} ${esc(KIND_LABEL[k].title)} <button type="button" class="link small" data-reset-kind="${k}">還原這項</button></h2>
      ${KIND_LABEL[k].note ? `<p class="fine">${esc(KIND_LABEL[k].note)}</p>` : ''}
      <div class="ap-row"><label>顏色 <input type="color" value="${s.fill}" data-k="${k}" data-f="fill"></label><code data-hex="${k}.fill">${s.fill}</code>${presets(KIND_PRESETS, k, 'fill')}</div>
      ${PLAIN_KINDS.includes(k) ? '' : `<div class="ap-row"><label>紋路 <select data-k="${k}" data-f="hatch">${HATCHES.map((h) => `<option value="${h}"${s.hatch === h ? ' selected' : ''}>${HATCH_LABEL[h]}</option>`).join('')}</select></label>
        <span class="fine">黑白列印時靠紋路分辨</span></div>`}
      <div class="ap-row"><label><input type="checkbox" data-k="${k}" data-f="darkAuto"${auto ? ' checked' : ''}> 深色模式自動</label>
        <label>深色 <input type="color" value="${darkValue}" data-k="${k}" data-f="darkFill"${auto ? ' disabled' : ''}></label><code data-hex="${k}.dark">${darkValue}</code></div>
      ${slider(`kind:${k}`, s.alpha)}
      <p data-ink="${k}">${inkLines(k)}</p>
    </section>`;
  };

  const monthInk = (m: MonthKey): string => {
    const a = work.months[m].alpha;
    return `${inkNote(work.months[m].fill, a, 'light', '淺色：')}<br>${inkNote(monthFill(work, m, 'dark'), a, 'dark', '深色：')}`;
  };

  const monthCard = (m: MonthKey): string => {
    const s = work.months[m];
    const auto = s.darkFill === null;
    const darkValue = monthFill(work, m, 'dark');
    return `<section class="panel ap-card" data-card="month-${m}">
      <h2><i class="ap-sw sw mo-${m}"></i> ${esc(MONTH_LABEL[m].title)} <button type="button" class="link small" data-reset-month="${m}">還原這項</button></h2>
      <p class="fine">${esc(MONTH_LABEL[m].note)}（預排休、班表、列印與匯出圖片都一樣）。只有「日期」那一列（幾月幾日）會用這個顏色，「週」那一列不上色，週末只靠下方欄位的淡紅底色分辨；除夕／初一／初二照舊標示。</p>
      <div class="ap-row"><label>顏色 <input type="color" value="${s.fill}" data-month="${m}" data-f="fill"></label><code data-hex="month.${m}.fill">${s.fill}</code>${presets(MONTH_PRESETS, `month:${m}`, 'fill')}</div>
      <div class="ap-row"><label><input type="checkbox" data-month="${m}" data-f="darkAuto"${auto ? ' checked' : ''}> 深色模式自動</label>
        <label>深色 <input type="color" value="${darkValue}" data-month="${m}" data-f="darkFill"${auto ? ' disabled' : ''}></label><code data-hex="month.${m}.dark">${darkValue}</code></div>
      ${slider(`month:${m}`, s.alpha)}
      <p data-month-ink="${m}">${monthInk(m)}</p>
    </section>`;
  };

  /** Contrast of the abnormal-count text against the real background (white / the dark card); warns under 4.5:1. */
  const alertNote = (hex: string, alpha: number, theme: 'light' | 'dark', label: string): string => {
    const bg = theme === 'light' ? LIGHT_SURFACE : DARK_SURFACE;
    const r = contrastRatio(compositeOver(hex, alpha, bg), bg);
    const weak = r < 4.5;
    return `<span class="${weak ? 'ap-warn' : 'fine'}">${label}字與底色的對比 ${r.toFixed(1)}:1${weak ? '　⚠ 不到 4.5:1，可能看不清楚，建議調深（淺色）或調淺（深色）' : ''}</span>`;
  };
  const alertInk = (): string => `${alertNote(work.alert.color, work.alert.alpha, 'light', '淺色：')}<br>${alertNote(alertColor(work, 'dark'), work.alert.alpha, 'dark', '深色：')}`;

  const alertCard = (): string => {
    const s = work.alert;
    const auto = s.darkColor === null;
    const darkValue = alertColor(work, 'dark');
    return `<section class="panel ap-card" data-card="alert">
      <h2><i class="ap-sw sw sw-alert">1+3</i> 異常人數文字 <button type="button" class="link small" data-reset-alert>還原這項</button></h2>
      <p class="fine">人數／休假人數異常時，顯示的「藥師+助理」（例如 1+3）所用的字色。班表、預排休、列印與匯出圖片、圖例都一樣；該格的淡底色會跟著這個顏色自動調（約 15% 濃度），不用另外選。</p>
      <div class="ap-row"><label>顏色 <input type="color" value="${s.color}" data-alert="color"></label><code data-hex="alert.color">${s.color}</code>${presets(ALERT_PRESETS, 'alert', 'color')}</div>
      <div class="ap-row"><label><input type="checkbox" data-alert-auto${auto ? ' checked' : ''}> 深色模式自動</label>
        <label>深色 <input type="color" value="${darkValue}" data-alert="darkColor"${auto ? ' disabled' : ''}></label><code data-hex="alert.dark">${darkValue}</code></div>
      ${slider('alert', s.alpha)}
      <p data-alert-ink>${alertInk()}</p>
    </section>`;
  };

  const chips = <T extends string>(field: string, labels: Record<T, string>, value: T) =>
    `<span class="ap-chips">${(Object.keys(labels) as T[]).map((v) => `<button type="button" class="chip${v === value ? ' on' : ''}" data-grid-field="${field}" data-value="${v}">${labels[v]}</button>`).join('')}</span>`;

  const gridCard = (): string => {
    const g = work.grid;
    const auto = g.darkColor === null;
    const darkValue = g.darkColor ?? deriveDark(g.color, 'line');
    return `<section class="panel ap-card">
      <h2>格線 <button type="button" class="link small" data-reset-grid>還原這項</button></h2>
      <div class="ap-row"><label>顏色 <input type="color" value="${g.color}" data-grid-color="color"></label><code data-hex="grid.color">${g.color}</code>${presets(LINE_PRESETS, 'grid', 'color')}</div>
      <div class="ap-row"><label><input type="checkbox" data-grid-auto${auto ? ' checked' : ''}> 深色模式自動</label>
        <label>深色 <input type="color" value="${darkValue}" data-grid-color="darkColor"${auto ? ' disabled' : ''}></label><code data-hex="grid.dark">${darkValue}</code></div>
      ${slider('grid', g.alpha)}
      <div class="ap-row"><span>粗細</span>${chips('thickness', THICKNESS_LABEL, g.thickness)}</div>
      <div class="ap-row"><span>方向</span>${chips('direction', DIRECTION_LABEL, g.direction)}</div>
      <div class="ap-row"><span>每週起點的線</span>${chips('weekLine', WEEK_LABEL, g.weekLine)}</div>
      <div class="ap-row"><span>格子間距</span>${chips('spacing', SPACING_LABEL, g.spacing)}</div>
    </section>`;
  };

  const previewHtml = (): string => {
    const grid = sampleGrid();
    const view = samplePreLeave();
    return `<section class="panel ap-preview-panel">
      <h2>預覽</h2>
      <p class="fine">用和真正頁面同一套畫面與樣式畫出來（假名字、假資料）。顏色改了立刻看得到；按「儲存」之前只有你這台看到。</p>
      <div class="ap-theme" role="group" aria-label="預覽的色調">
        <button type="button" class="chip${theme === 'light' ? ' on' : ''}" data-theme="light">淺色模式</button>
        <button type="button" class="chip${theme === 'dark' ? ' on' : ''}" data-theme="dark">深色模式</button>
      </div>
      <div class="ap-preview force-${theme}">
        <h3>圖例</h3>
        ${legendHtml(legendItems(grid, { showManual: false }))}
        <h3>預排休（早班、晚班）</h3>
        <div class="pl-scroll ap-pl">${preLeaveGridHtml(view, 'early')}${preLeaveGridHtml(view, 'late')}</div>
        <h3>班表（主管、店長與同事看到的六週班表）</h3>
        ${gridTableHtml(grid)}
      </div>
    </section>`;
  };

  const header = () => `<header><button class="nav" data-back aria-label="返回">✕</button>
      <div class="title"><h1>顏色與格線設定</h1><small>預排休、班表、日曆、列印、匯出圖片都用這一套</small></div>
      ${pageToolsHtml('儲存與還原', appearanceTools({ busy, dirty: dirty(), confirmReset }))}
      ${userBadge()}</header>`;

  function draw(): void {
    const scroll = window.scrollY;
    app.innerHTML = `${header()}<main>
      ${error ? `<p class="error ap-msg">${esc(error)}</p>` : ''}${notice ? `<p class="ok ap-msg">${esc(notice)}</p>` : ''}
      <section class="panel"><p class="fine">改完按「儲存」，所有人（手機、電腦、列印、匯出圖片）就會用新的顏色；其他人下次開啟或回到 App 時更新，最慢不超過幾分鐘。文字顏色自動選黑或白，不用自己挑。</p></section>
      ${previewHtml()}
      ${KIND_ORDER.map(kindCard).join('')}
      ${MONTH_KEYS.map(monthCard).join('')}
      ${alertCard()}
      ${gridCard()}
    </main>`;
    window.scrollTo(0, scroll);
  }

  /** Colour pickers fire continuously: update the document and the little readouts, never the whole page. */
  function liveUpdate(): void {
    live();
    app.querySelectorAll<HTMLElement>('[data-ink]').forEach((el) => (el.innerHTML = inkLines(el.dataset.ink as KindKey)));
    for (const k of KIND_ORDER) {
      const hex = app.querySelector<HTMLElement>(`[data-hex="${k}.fill"]`);
      if (hex) hex.textContent = work.kinds[k].fill;
      const dk = app.querySelector<HTMLElement>(`[data-hex="${k}.dark"]`);
      if (dk) dk.textContent = kindFill(work, k, 'dark');
    }
    app.querySelectorAll<HTMLElement>('[data-month-ink]').forEach((el) => (el.innerHTML = monthInk(el.dataset.monthInk as MonthKey)));
    for (const m of MONTH_KEYS) {
      const hex = app.querySelector<HTMLElement>(`[data-hex="month.${m}.fill"]`);
      if (hex) hex.textContent = work.months[m].fill;
      const dk = app.querySelector<HTMLElement>(`[data-hex="month.${m}.dark"]`);
      if (dk) dk.textContent = monthFill(work, m, 'dark');
    }
    app.querySelectorAll<HTMLElement>('[data-alert-ink]').forEach((el) => (el.innerHTML = alertInk()));
    const ah = app.querySelector<HTMLElement>('[data-hex="alert.color"]');
    if (ah) ah.textContent = work.alert.color;
    const ad = app.querySelector<HTMLElement>('[data-hex="alert.dark"]');
    if (ad) ad.textContent = alertColor(work, 'dark');
    const gh = app.querySelector<HTMLElement>('[data-hex="grid.color"]');
    if (gh) gh.textContent = work.grid.color;
    const save = app.querySelector<HTMLButtonElement>('[data-save]');
    if (save) {
      save.disabled = busy || !dirty();
      save.textContent = dirty() ? '儲存' : '沒有更動';
    }
    app.querySelectorAll<HTMLButtonElement>('[data-undo]').forEach((b) => (b.disabled = busy || !dirty()));
  }

  /** The saved settings from the server; unsaved edits are dropped (main.ts asks first, see `refreshLoses`). */
  async function refresh(): Promise<void> {
    const { settings } = await api.get();
    saved = applyAppearance(settings);
    work = clone(saved);
    live();
    error = '';
    draw();
  }

  const leave = () => {
    applyAppearance(appearanceDiff(saved)); // unsaved edits do not stay on this device
    ac.abort();
    done();
  };

  async function save(): Promise<void> {
    const patch = appearanceDiff(work);
    busy = true;
    error = '';
    notice = '';
    draw();
    try {
      const res = await api.save(Object.keys(patch).length ? patch : null);
      saved = applyAppearance(res.settings);
      rememberAppearance(res.settings);
      work = clone(saved);
      notice = '已儲存。你這台馬上生效；其他人下次開啟或回到 App 時就會更新。';
    } catch (err) {
      error = (err as Error).message;
    }
    busy = false;
    live();
    draw();
  }

  const setKind = (k: KindKey, f: string, value: string | null) => {
    const s = work.kinds[k];
    if (f === 'fill') s.fill = value as string;
    else if (f === 'hatch') s.hatch = value as Hatch;
    else if (f === 'darkFill') s.darkFill = value;
  };

  const setMonth = (m: MonthKey, f: string, value: string | null) => {
    if (f === 'fill') work.months[m].fill = value as string;
    else if (f === 'darkFill') work.months[m].darkFill = value;
  };

  const ac = new AbortController();
  app.addEventListener(
    'input',
    (e) => {
      const t = e.target as HTMLInputElement;
      if (t.type === 'range' && t.dataset.alpha) {
        const [kind, key] = t.dataset.alpha.split(':');
        const v = Math.round(Number(t.value));
        if (kind === 'kind') work.kinds[key as KindKey].alpha = v;
        else if (kind === 'month') work.months[key as MonthKey].alpha = v;
        else if (kind === 'alert') work.alert.alpha = v;
        else work.grid.alpha = v;
        app.querySelectorAll<HTMLElement>('[data-alpha-out]').forEach((o) => { if (o.dataset.alphaOut === t.dataset.alpha) o.textContent = `${v}%`; });
        return liveUpdate();
      }
      if (t.type !== 'color') return;
      if (t.dataset.month) setMonth(t.dataset.month as MonthKey, t.dataset.f!, t.value);
      else if (t.dataset.k) setKind(t.dataset.k as KindKey, t.dataset.f!, t.value);
      else if (t.dataset.alert) (work.alert as unknown as Record<string, unknown>)[t.dataset.alert] = t.value;
      else if (t.dataset.gridColor) (work.grid as unknown as Record<string, unknown>)[t.dataset.gridColor] = t.value;
      else return;
      liveUpdate();
    },
    { signal: ac.signal },
  );
  app.addEventListener(
    'change',
    (e) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      if (t instanceof HTMLInputElement && t.type === 'checkbox' && t.dataset.month && t.dataset.f === 'darkAuto') {
        const m = t.dataset.month as MonthKey;
        setMonth(m, 'darkFill', t.checked ? null : monthFill(work, m, 'dark'));
        live();
        draw();
      } else if (t instanceof HTMLSelectElement && t.dataset.k) {
        setKind(t.dataset.k as KindKey, 'hatch', t.value);
        live();
        draw();
      } else if (t instanceof HTMLInputElement && t.type === 'checkbox' && t.dataset.f === 'darkAuto') {
        const k = t.dataset.k as KindKey;
        setKind(k, 'darkFill', t.checked ? null : kindFill(work, k, 'dark'));
        live();
        draw();
      } else if (t instanceof HTMLInputElement && t.type === 'checkbox' && t.hasAttribute('data-alert-auto')) {
        work.alert.darkColor = t.checked ? null : alertColor(work, 'dark');
        live();
        draw();
      } else if (t instanceof HTMLInputElement && t.type === 'checkbox' && t.hasAttribute('data-grid-auto')) {
        work.grid.darkColor = t.checked ? null : (work.grid.darkColor ?? deriveDark(work.grid.color, 'line'));
        live();
        draw();
      } else if (t instanceof HTMLInputElement && t.type === 'color') {
        draw(); // the picker has closed: bring the rest of the page (chips, notes) up to date
      }
    },
    { signal: ac.signal },
  );
  app.addEventListener(
    'click',
    (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>(
        '[data-back],[data-save],[data-undo],[data-reset-all],[data-reset-kind],[data-reset-month],[data-reset-grid],[data-reset-alert],[data-pre],[data-theme],[data-grid-field]',
      );
      if (!t) return;
      if (!t.hasAttribute('data-reset-all')) confirmReset = false;
      if (t.hasAttribute('data-back')) return leave();
      if (t.hasAttribute('data-save')) return void save();
      notice = '';
      if (t.hasAttribute('data-undo')) work = clone(saved);
      else if (t.hasAttribute('data-theme')) theme = t.dataset.theme as 'light' | 'dark';
      else if (t.hasAttribute('data-reset-all')) {
        if (!confirmReset) {
          confirmReset = true;
          return draw();
        }
        confirmReset = false;
        work = mergeAppearance(null);
        notice = '已換成內建預設值，按「儲存」才會生效。';
      } else if (t.dataset.resetKind) {
        const k = t.dataset.resetKind as KindKey;
        work.kinds[k] = { ...LEAVE_DEFAULTS.kinds[k] };
      } else if (t.dataset.resetMonth) {
        const m = t.dataset.resetMonth as MonthKey;
        work.months[m] = { ...LEAVE_DEFAULTS.months[m] };
      } else if (t.hasAttribute('data-reset-alert')) work.alert = { ...LEAVE_DEFAULTS.alert };
      else if (t.hasAttribute('data-reset-grid')) work.grid = { ...LEAVE_DEFAULTS.grid };
      else if (t.dataset.pre) {
        if (t.dataset.k === 'alert') work.alert.color = t.dataset.pre;
        else if (t.dataset.k === 'grid') work.grid.color = t.dataset.pre;
        else if (t.dataset.k!.startsWith('month:')) setMonth(t.dataset.k!.slice(6) as MonthKey, 'fill', t.dataset.pre);
        else setKind(t.dataset.k as KindKey, 'fill', t.dataset.pre);
      } else if (t.dataset.gridField) (work.grid as unknown as Record<string, string>)[t.dataset.gridField] = t.dataset.value!;
      live();
      draw();
    },
    { signal: ac.signal },
  );

  draw();
  return { refresh, refreshLoses: () => (dirty() ? '有尚未儲存的顏色與格線設定' : ''), unsaved: dirty };
}
