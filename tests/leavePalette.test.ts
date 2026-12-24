import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyAppearance, LEAVE_DEFAULTS, LEAVE_FILL, LEAVE_HATCH, LEAVE_KEYS, LEAVE_NAME, LEAVE_PALETTE, LEAVE_SHORT, UNAVAILABLE, leaveInk, leavePaletteCss,
} from '../web/src/leavePalette';
import { cellFace } from '../web/src/preLeaveFace';

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const chroma = (hex: string) => Math.max(...rgb(hex)) - Math.min(...rgb(hex));
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const hue = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};

describe('leave palette', () => {
  it('gives every kind of leave its own solid colour', () => {
    expect(new Set(LEAVE_KEYS.map((k) => LEAVE_FILL[k])).size).toBe(LEAVE_KEYS.length);
    expect(new Set(LEAVE_KEYS.map((k) => LEAVE_NAME[k])).size).toBe(LEAVE_KEYS.length);
  });

  it('特休 and 年假 are plain colours everywhere (owner 2026-12-24), even when an old saved setting has a hatch', () => {
    expect([LEAVE_HATCH.special, LEAVE_HATCH.annual]).toEqual(['none', 'none']);
    applyAppearance({ kinds: { special: { hatch: 'diagonal' }, annual: { hatch: 'cross', fill: '#88cc88' } } });
    expect([LEAVE_HATCH.special, LEAVE_HATCH.annual, LEAVE_FILL.annual]).toEqual(['none', 'none', '#88cc88']);
    const css = leavePaletteCss();
    for (const k of ['special', 'annual']) {
      const images = [...css.matchAll(new RegExp(`td\\.leave\\.lv-${k},[^{]*\\{[^}]*background-image:([^}]*)\\}`, 'g'))].map((m) => m[1]);
      expect(images).toEqual(['none', 'none', 'none', 'none']); // light, dark, both forced previews
    }
    applyAppearance(null);
  });

  it('makes 指定休假 a soft light grey (much lighter than the old #b3b8bd) and every other kind a saturated hue, 60° apart', () => {
    expect(chroma(LEAVE_FILL.designated)).toBeLessThan(25);
    expect(luminance(LEAVE_FILL.designated)).toBeGreaterThan(luminance('#b3b8bd') + 0.15);
    expect(luminance(LEAVE_FILL.designated)).toBeLessThan(0.8); // still clearly visible on a white card
    expect(contrast(LEAVE_FILL.designated, '#ffffff')).toBeGreaterThanOrEqual(1.3);
    const hues = (['special', 'annual', 'unknown'] as const).map((k) => {
      expect(chroma(LEAVE_FILL[k])).toBeGreaterThanOrEqual(45);
      return hue(LEAVE_FILL[k]);
    });
    for (let i = 0; i < hues.length; i++) {
      for (let j = i + 1; j < hues.length; j++) {
        const d = Math.abs(hues[i] - hues[j]);
        expect(Math.min(d, 360 - d)).toBeGreaterThanOrEqual(60);
      }
    }
  });

  it('keeps the ink readable on every default fill, light and dark theme', () => {
    for (const k of LEAVE_KEYS) {
      expect(contrast(LEAVE_FILL[k], leaveInk(k))).toBeGreaterThanOrEqual(7);
      expect(contrast(LEAVE_DEFAULTS.kinds[k].fill, leaveInk(k, 'dark'))).toBeGreaterThanOrEqual(7);
    }
  });

  it('keeps 不排此班 clearly apart from the 指定休假 grey: much lighter, with its own lines', () => {
    expect(contrast(UNAVAILABLE.fill, LEAVE_FILL.designated)).toBeGreaterThanOrEqual(1.2);
    expect(luminance(UNAVAILABLE.fill)).toBeGreaterThan(luminance(LEAVE_FILL.designated));
    expect(luminance(UNAVAILABLE.fill)).toBeGreaterThan(0.85);
    expect(UNAVAILABLE.hatch).not.toBe('none');
    expect(LEAVE_KEYS.map((k) => LEAVE_HATCH[k])).not.toContain(UNAVAILABLE.hatch);
    expect(UNAVAILABLE.darkFill).not.toBe(LEAVE_FILL.designated);
  });

  it('generates the CSS every web table uses', () => {
    const css = leavePaletteCss();
    for (const k of LEAVE_KEYS) {
      expect(css).toContain(`--leave-${k}:${LEAVE_PALETTE[k].fill}`);
      expect(css).toContain(`.grid td.leave.lv-${k}`);
    }
    // dark = the app's own toggle (web/src/theme.ts), default dark, never in print; the system setting is not followed
    expect(css).not.toContain('prefers-color-scheme');
    expect(css).toContain('@media not print{:root:not([data-ui-theme="light"]){');
    for (const k of LEAVE_KEYS) expect(css).toContain(`--leave-ink-${k}:`);
    for (const v of ['--gl-color', '--gl-w', '--gl-vw', '--gl-wk-w', '--gl-gap']) expect(css).toContain(v);
    expect(css).toContain('.force-dark ');
    expect(css).toContain('.pl-cell.pl-blocked'); // 預排休 disabled cells share the 不排此班 look
  });

  it('is the only place a leave colour is written: style.css and the pages carry none of the hex values', () => {
    const files = ['style.css', ...readdirSync('web/src').filter((f) => f.endsWith('.ts') && f !== 'leavePalette.ts')];
    const hexes = [...LEAVE_KEYS.map((k) => LEAVE_FILL[k]), UNAVAILABLE.fill, UNAVAILABLE.darkFill];
    for (const f of files) {
      const text = readFileSync(`web/src/${f}`, 'utf8').toLowerCase();
      for (const h of hexes) expect(text, `${f} repeats ${h}`).not.toContain(h);
    }
    const css = readFileSync('web/src/style.css', 'utf8');
    expect(css).not.toMatch(/--(pick|pending|approved|mine)-/);
  });

  it('labels the 預排休 cells from the palette (休 / 特 / 年)', () => {
    for (const t of ['designated', 'special', 'annual'] as const) {
      const face = cellFace({ kind: 'leave', id: '', type: t, status: 'approved' }, 'early');
      expect(face.text).toBe(LEAVE_SHORT[t]);
      expect(face.cls).toContain(`pl-${t}`);
      expect(face.title).toContain(LEAVE_NAME[t]);
    }
  });
});
