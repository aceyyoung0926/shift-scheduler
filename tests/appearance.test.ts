import { afterEach, describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest, type ApiResponse } from '../src/app/api';
import { APPEARANCE_RULE, type AppearanceView } from '../src/app/appearance';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { Deps } from '../src/app/ports';
import type { Staff } from '../src/domain/types';
import { contrastRatio, deriveDark, inkTooWeak, pickInk, sanitizeAppearance } from '../src/domain/appearance';
import {
  LEAVE_DEFAULTS, LEAVE_FILL, LEAVE_HATCH, LEAVE_PALETTE, UNAVAILABLE, appearanceDiff, applyAppearance, leaveInk, leavePaletteCss, mergeAppearance,
} from '../web/src/leavePalette';

const colleague: Staff = {
  id: 't1', name: 'T1', shortName: 'T', role: 'assistant', allowedShifts: ['early', 'late'], email: 't1@example.com', startDate: null, endDate: null,
};

function setup(rules: Record<string, string> = {}) {
  const repo = new InMemoryRepository({
    staff: [colleague], periods: [], roster: [],
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', ...rules },
  });
  const deps: Deps = { repo, clock: new FixedClock('2027-01-08'), identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const call = (who: string, action: string, params: Record<string, string> = {}): ApiResponse => {
    const token = (handleRequest(deps, { action: 'login', idToken: `${who}@example.com` }) as { data: LoginResult }).data.token;
    return handleRequest(deps, { action, token, ...params });
  };
  return { repo, call };
}
const data = <T>(res: ApiResponse): T => {
  if (!res.ok) throw new Error(`${res.error.code}: ${res.error.message}`);
  return res.data as T;
};
const code = (res: ApiResponse) => (res.ok ? 'ok' : res.error.code);

afterEach(() => applyAppearance(null));

describe('pickInk (text colour on a fill)', () => {
  it('uses black on light fills', () => {
    for (const f of ['#ffffff', '#fff176', '#a5d6a7', '#f48fb1', '#d6dade', '#f4f5f7']) expect(pickInk(f)).toBe('#111111');
  });
  it('uses white on dark fills', () => {
    for (const f of ['#000000', '#1e2328', '#252a2f', '#1b5e20', '#0d47a1', '#4b4b4b']) expect(pickInk(f)).toBe('#ffffff');
  });
  it('switches at mid tones: black until black drops under 4.5:1, then the better of black / white', () => {
    for (const f of ['#808080', '#6a7078', '#4a5fc1', '#c0392b', '#2e7d32', '#999999', '#e67e22', '#1f7a5c']) {
      const black = contrastRatio(f, '#111111');
      const white = contrastRatio(f, '#ffffff');
      const ink = pickInk(f);
      if (black >= 4.5) expect(ink).toBe('#111111');
      else expect(ink).toBe(white > black ? '#ffffff' : '#111111');
      expect(contrastRatio(f, ink)).toBeGreaterThanOrEqual(Math.min(black, white));
    }
    expect(pickInk('#b3b8bd')).toBe('#111111'); // the old grey still takes black
    expect(pickInk('#2e7d32')).toBe('#ffffff'); // dark green flips
    expect(pickInk('#c0392b')).toBe('#ffffff'); // red: white (black is 3.7:1)
  });
  it('only warns when neither ink reaches 4.5:1', () => {
    expect(inkTooWeak('#ffffff')).toBe(false);
    expect(inkTooWeak('#000000')).toBe(false);
    expect(inkTooWeak('#2e7d32')).toBe(false);
    const weak = ['#777777', '#767676', '#7a7a7a', '#707070'].filter((f) => inkTooWeak(f));
    expect(weak.length).toBeGreaterThan(0); // some mid-greys fail both inks
    for (const f of weak) expect(Math.max(contrastRatio(f, '#111111'), contrastRatio(f, '#ffffff'))).toBeLessThan(4.5);
  });
});

describe('sanitizeAppearance', () => {
  it('accepts #rrggbb colours and allow-listed choices, lower-casing colours', () => {
    const { patch, errors } = sanitizeAppearance({
      kinds: { designated: { fill: '#AABBCC', darkFill: null, hatch: 'cross' } },
      grid: { color: '#112233', thickness: 'thick', direction: 'rows', weekLine: 'strong', spacing: 'small' },
    });
    expect(errors).toEqual([]);
    expect(patch.kinds?.designated).toEqual({ fill: '#aabbcc', darkFill: null, hatch: 'cross' });
    expect(patch.grid).toMatchObject({ color: '#112233', thickness: 'thick' });
  });
  it('rejects everything else', () => {
    for (const bad of [
      { kinds: { special: { fill: 'red' } } },
      { kinds: { special: { fill: '#fff' } } },
      { kinds: { special: { fill: 'javascript:alert(1)' } } },
      { kinds: { special: { fill: '#fff176; background:url(x)' } } },
      { kinds: { special: { hatch: 'dots' } } },
      { grid: { thickness: 'huge' } },
      { grid: { color: 'rgb(0,0,0)' } },
      { grid: { direction: 'diagonal' } },
    ]) expect(sanitizeAppearance(bad).errors.length).toBeGreaterThan(0);
    expect(sanitizeAppearance('x').errors.length).toBe(1);
  });
});

describe('saving 顏色與格線設定 (server)', () => {
  const patch = { kinds: { designated: { fill: '#eeeeee' } }, grid: { thickness: 'hairline' } };

  it('lets the 主管 save, stores it in the Rules row, audits it, and everyone signed in reads it', () => {
    const { repo, call } = setup();
    expect(data<AppearanceView>(call('t1', 'appearance')).settings).toEqual({});
    const saved = data<AppearanceView>(call('owner', 'saveAppearance', { settings: JSON.stringify(patch) }));
    expect(saved.settings.kinds?.designated?.fill).toBe('#eeeeee');
    expect(JSON.parse(repo.getRules()[APPEARANCE_RULE])).toMatchObject({ grid: { thickness: 'hairline' } });
    for (const who of ['t1', 'boss', 'owner']) expect(data<AppearanceView>(call(who, 'appearance')).settings.grid?.thickness).toBe('hairline');
  });

  it('refuses the 店長 and colleagues, and writes nothing', () => {
    const { repo, call } = setup();
    for (const who of ['boss', 't1']) {
      expect(code(call(who, 'saveAppearance', { settings: JSON.stringify(patch) }))).toBe('FORBIDDEN');
    }
    expect(repo.getRules()[APPEARANCE_RULE]).toBeUndefined();
  });

  it('refuses a bad colour or a choice off the allow-list, keeping what was saved', () => {
    const { repo, call } = setup();
    data(call('owner', 'saveAppearance', { settings: JSON.stringify(patch) }));
    const before = repo.getRules()[APPEARANCE_RULE];
    for (const bad of [{ kinds: { special: { fill: 'yellow' } } }, { kinds: { special: { hatch: 'dots' } } }, { grid: { thickness: 'huge' } }, { kinds: { special: { alpha: 101 } } }, { months: { odd: { alpha: 1.5 } } }]) {
      expect(code(call('owner', 'saveAppearance', { settings: JSON.stringify(bad) }))).toBe('INVALID_INPUT');
    }
    expect(code(call('owner', 'saveAppearance', { settings: 'not json' }))).toBe('INVALID_INPUT');
    expect(repo.getRules()[APPEARANCE_RULE]).toBe(before);
  });

  it('restores the defaults with a blank value', () => {
    const { call } = setup();
    data(call('owner', 'saveAppearance', { settings: JSON.stringify(patch) }));
    expect(data<AppearanceView>(call('owner', 'saveAppearance', { settings: '' })).settings).toEqual({});
    expect(data<AppearanceView>(call('t1', 'appearance')).settings).toEqual({});
  });

  it('ignores a hand-edited, broken Rules cell field by field', () => {
    const { call } = setup({ [APPEARANCE_RULE]: '{"kinds":{"annual":{"fill":"nope"},"special":{"fill":"#123456"}}}' });
    const s = data<AppearanceView>(call('t1', 'appearance')).settings;
    expect(s.kinds?.special?.fill).toBe('#123456');
    expect(s.kinds?.annual).toEqual({});
    const { call: call2 } = setup({ [APPEARANCE_RULE]: '{{{' });
    expect(data<AppearanceView>(call2('t1', 'appearance')).settings).toEqual({});
  });

  it('records an audit line without anything but colours', () => {
    const { repo, call } = setup();
    data(call('owner', 'saveAppearance', { settings: JSON.stringify(patch) }));
    const line = repo.listAudit().find((l) => l.action === '顏色與格線設定');
    expect(line?.actor).toBe('owner@example.com');
    expect(line?.detail).toContain('#eeeeee');
  });
});

describe('the palette with the saved overlay', () => {
  it('lays the saved values over the defaults and rewrites the exported objects in place', () => {
    const fills = LEAVE_FILL;
    const palette = LEAVE_PALETTE;
    applyAppearance({ kinds: { designated: { fill: '#eeeeee' }, unavailable: { fill: '#ffffff', hatch: 'none' } }, grid: { thickness: 'thick' } });
    expect(LEAVE_FILL).toBe(fills); // same objects: every importer sees the change
    expect(LEAVE_PALETTE).toBe(palette);
    expect(LEAVE_FILL.designated).toBe('#eeeeee');
    expect(LEAVE_PALETTE.designated.fill).toBe('#eeeeee');
    expect(LEAVE_FILL.special).toBe(LEAVE_DEFAULTS.kinds.special.fill); // untouched kinds keep the default
    expect(UNAVAILABLE.fill).toBe('#ffffff');
    expect(UNAVAILABLE.hatch).toBe('none');
    expect(LEAVE_HATCH.special).toBe(LEAVE_DEFAULTS.kinds.special.hatch);
    expect(leavePaletteCss()).toContain('--leave-designated:#eeeeee');
    expect(leavePaletteCss()).toContain('--gl-w:2px');
    applyAppearance(null);
    expect(LEAVE_FILL.designated).toBe(LEAVE_DEFAULTS.kinds.designated.fill);
  });

  it('chooses the ink per kind and theme: a dark fill gets white text in the CSS, the legend and the canvases', () => {
    applyAppearance({ kinds: { annual: { fill: '#1b5e20' }, special: { fill: '#fff176', darkFill: '#3e2723' } } });
    expect(leaveInk('annual')).toBe('#ffffff');
    expect(leaveInk('special')).toBe('#111111');
    expect(leaveInk('special', 'dark')).toBe('#ffffff');
    const css = leavePaletteCss();
    expect(css).toContain('--leave-ink-annual:#ffffff');
    expect(css).toContain('--leave-ink-special:#111111');
    expect(css).toContain('--leave-ink-special:#ffffff'); // the dark block
  });

  it('derives the dark twin of 不排此班 and of grid lines automatically (a visible dark colour, not the light one)', () => {
    applyAppearance({ kinds: { unavailable: { fill: '#e8f5e9', darkFill: null } } });
    expect(UNAVAILABLE.darkFill).toBe(deriveDark('#e8f5e9', 'fill'));
    const dark = deriveDark('#e8f5e9', 'fill');
    expect(contrastRatio(dark, '#e8f5e9')).toBeGreaterThan(5);
    expect(contrastRatio(deriveDark('#e4e6e9', 'line'), '#1e2328')).toBeGreaterThan(1.1);
  });

  it('saves only what differs from the defaults', () => {
    expect(appearanceDiff(mergeAppearance(null))).toEqual({});
    const a = mergeAppearance({ kinds: { designated: { hatch: 'cross' }, annual: { hatch: 'cross' } }, grid: { spacing: 'medium' } }); // 年假 is always plain
    expect(appearanceDiff(a)).toEqual({ kinds: { designated: { hatch: 'cross' } }, grid: { spacing: 'medium' } });
  });
});
