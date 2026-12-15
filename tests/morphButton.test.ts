import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { actingBarHtml, morphLabel, setMorphProvider, setUserName, userBadge } from '../web/src/ui';

describe('變身 / 還原 label', () => {
  it('exists only for the real 主管', () => {
    expect(morphLabel(false, false)).toBeNull();
    expect(morphLabel(false, true)).toBeNull();
  });
  it('switches 變身 ↔ 還原 with the acting state', () => {
    expect(morphLabel(true, false)).toBe('變身');
    expect(morphLabel(true, true)).toBe('還原');
  });
});

describe('header badge', () => {
  beforeEach(() => {
    setUserName('小明');
    setMorphProvider(() => null);
  });
  it('has no button for 店長 / 員工 (provider says none)', () => {
    expect(userBadge()).not.toContain('data-morph');
    expect(userBadge()).toContain('小明');
  });
  it('shows 變身, then 還原 while acting, left of the name', () => {
    setMorphProvider(() => morphLabel(true, false));
    expect(userBadge()).toMatch(/data-morph[^>]*>變身<\/button><span class="who">/);
    setMorphProvider(() => morphLabel(true, true));
    expect(userBadge()).toMatch(/data-morph[^>]*>還原<\/button>/);
  });
  it('signed out: no button either', () => {
    setUserName('');
    setMorphProvider(() => '變身');
    expect(userBadge()).not.toContain('data-morph');
  });
});

describe('acting bar (always-visible 還原)', () => {
  it('has a 還原 button wired to data-morph and names the target, escaped', () => {
    const html = actingBarHtml('<b>小華</b>');
    expect(html).toMatch(/<button[^>]*\bdata-morph\b[^>]*>還原<\/button>/);
    expect(html).toContain('目前以');
    expect(html).not.toContain('<b><b>小華');
    expect(html).toContain('&#60;b&#62;');
  });
  it('is not part of the title bar, so pages without one still have it', () => {
    expect(actingBarHtml('小明')).not.toContain('<header');
  });
});

describe('acting bar styling', () => {
  const css = readFileSync('web/src/style.css', 'utf8');
  it('is hidden in print', () => {
    expect(css).toMatch(/@media print \{[^}]*#acting-bar \{ display: none !important/);
  });
});
