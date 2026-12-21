import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { otherTheme, themeFromStored, themeToggleHtml, withThemeToggle, THEME_ATTR, THEME_KEY } from '../web/src/theme';
import { collapseHeaderTools } from '../web/src/toolsMenu';
import { leavePaletteCss } from '../web/src/leavePalette';

const css = readFileSync(new URL('../web/src/style.css', import.meta.url), 'utf8');
const indexHtml = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');

describe('theme choice', () => {
  it('defaults to dark: nothing stored, unknown values, and the system setting are all dark', () => {
    expect(themeFromStored(null)).toBe('dark');
    expect(themeFromStored(undefined)).toBe('dark');
    expect(themeFromStored('')).toBe('dark');
    expect(themeFromStored('auto')).toBe('dark');
    expect(themeFromStored('dark')).toBe('dark');
    expect(themeFromStored('light')).toBe('light');
  });

  it('flips between the two', () => {
    expect(otherTheme('dark')).toBe('light');
    expect(otherTheme('light')).toBe('dark');
  });

  it('the inline boot script in index.html uses the same key, attribute and default (no white flash)', () => {
    const head = indexHtml.slice(0, indexHtml.indexOf('</head>'));
    const boot = head.slice(head.indexOf('<script>'), head.indexOf('</script>'));
    expect(boot).toContain(`localStorage.getItem('${THEME_KEY}')`);
    expect(boot).toContain(`setAttribute('${THEME_ATTR}', t)`);
    expect(boot).toContain("t === 'light' ? 'light' : 'dark'");
    // runs before the app module (and before any stylesheet the build injects)
    expect(indexHtml.indexOf('<script>')).toBeLessThan(indexHtml.indexOf('type="module"'));
  });
});

describe('toggle button', () => {
  it('has an accessible name and shows the mode it switches to', () => {
    const dark = themeToggleHtml('dark');
    expect(dark).toContain('aria-label="切換淺色／深色（目前深色）"');
    expect(dark).toContain('title="切換成淺色模式"');
    expect(dark).toContain('>☀︎</button>');
    expect(themeToggleHtml('light')).toContain('>☾</button>');
    expect(dark).toContain('type="button"');
    expect(dark).toContain('data-theme-toggle');
    expect(dark).not.toMatch(/data-theme[="]/); // the settings page's preview chips use data-theme
  });

  it('goes right of the name, after the main action and the name', () => {
    const h = '<header><div class="title"><h1>T</h1></div><button class="head-primary" data-primary>排班</button><span class="who">小明</span><button class="nav" data-step="7">▶</button></header>';
    const out = withThemeToggle(h, 'dark');
    const order = ['head-primary', 'class="who"', 'data-theme-toggle', 'data-step="7"'].map((s) => out.indexOf(s));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(out.match(/data-theme-toggle/g)).toHaveLength(1);
  });

  it('takes the place of the empty spacer when nobody is signed in, else ends the bar; never twice', () => {
    const spacer = withThemeToggle('<header><div class="title"><h1>T</h1></div><span class="nav-space"></span></header>', 'light');
    expect(spacer).not.toContain('nav-space');
    expect(spacer).toContain('data-theme-toggle');
    const bare = withThemeToggle('<header class="min-bar"><div class="title"><h1>藥局排班</h1></div></header>', 'dark');
    expect(bare).toMatch(/data-theme-toggle[^>]*>☀︎<\/button><\/header>$/);
    expect(withThemeToggle(bare, 'dark')).toBe(bare);
  });

  it('is not swallowed by the ☰ menu, and the main action still sits left of the name', () => {
    const h = withThemeToggle(
      '<header><button class="nav" data-back>✕</button><div class="title"><h1>T</h1></div><div class="roster-tools" aria-label="x"><button class="primary" data-auto data-primary>自動排班</button><button class="primary" data-print="a4">列印 A4</button></div><span class="who">主管</span></header>',
      'dark',
    );
    const out = collapseHeaderTools(h);
    const panel = out.slice(out.indexOf('menu-panel'), out.indexOf('</div></div>', out.indexOf('menu-panel')));
    expect(panel).not.toContain('data-theme-toggle');
    expect(out.indexOf('head-primary')).toBeLessThan(out.indexOf('class="who"'));
    expect(out.indexOf('class="who"')).toBeLessThan(out.indexOf('data-theme-toggle'));
  });
});

describe('CSS', () => {
  it('no longer follows the system setting; dark is the default and never applies to print', () => {
    expect(css).not.toContain('prefers-color-scheme');
    expect(css).toContain('@media not print {\n  :root:not([data-ui-theme="light"]) {');
    const p = leavePaletteCss();
    expect(p).not.toContain('prefers-color-scheme');
    expect(p).toMatch(/@media not print\{:root:not\(\[data-ui-theme="light"\]\)\{/);
    // dark cell rules keep the old specificity (:where), so the 顏色設定 forced-light preview still wins
    expect(p).toContain(':where(:root:not([data-ui-theme="light"])) .grid td.unavailable');
  });

  it('the toggle is hidden in print, and the corner button only shows on pages without a title bar', () => {
    expect(css).toContain('@media print { .theme-toggle { display: none !important; } }');
    expect(css).toContain('body:has(#app header) .theme-fab { display: none; }');
  });
});
