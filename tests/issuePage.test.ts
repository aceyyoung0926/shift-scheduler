import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminIssue, MyIssue } from '../src/app/issues';
import { deviceSummary } from '../web/src/deviceSummary';
import { ISSUE_RULE, adminIssueHtml, myIssueHtml, showIssuePage, type IssueApi } from '../web/src/issuePage';

const base = {
  id: 'iss-1', category: 'punch', text: '<img src=x onerror=alert(1)>\n第二行', page: '首頁', device: '<b>x</b>', status: 'open', reply: '',
  submittedAt: '2026-12-25T01:00:00.000Z', updatedAt: null, photos: [], canAddPhoto: false,
} as const;
const mine = (o: Partial<MyIssue> = {}): MyIssue => ({ ...base, photos: [], unread: false, ...o });
const admin = (o: Partial<AdminIssue> = {}): AdminIssue => ({ ...base, photos: [], name: '<i>甲</i>', ...o });

describe('問題回報 as HTML', () => {
  it('typed text never becomes markup', () => {
    const html = myIssueHtml(mine({ reply: '<script>', updatedAt: base.submittedAt }), true) + adminIssueHtml(admin(), { id: 'iss-1', status: 'open', reply: '</textarea><script>' });
    expect(html).not.toMatch(/<img|<script|<b>|<i>|<\/textarea><script/);
  });

  it('the reporter sees status, answer and what is new', () => {
    const html = myIssueHtml(mine({ status: 'doing', reply: '我看一下', updatedAt: '2026-12-25T02:00:00.000Z', unread: true }), true);
    expect(html).toContain('處理中');
    expect(html).toContain('新回覆');
    expect(html).toContain('我看一下');
    expect(myIssueHtml(mine({ status: 'done', updatedAt: '2026-12-25T02:00:00.000Z', unread: true }), true)).toContain('新進度');
  });

  it('adding a photo is offered only to the reporter while it is allowed; the 店長 may delete', () => {
    const photos = [{ id: 'ph-1', uploadedAt: '', expired: false }];
    expect(myIssueHtml(mine({ canAddPhoto: true }), true)).toContain('data-proof-add');
    expect(myIssueHtml(mine({ canAddPhoto: true, photos }), false)).not.toMatch(/data-proof-(add|remove)/);
    expect(adminIssueHtml(admin({ photos }), null)).toContain('data-proof-remove="ph-1"');
    expect(adminIssueHtml(admin({ photos }), null)).not.toContain('data-proof-add');
  });
});

describe('shrinking a screenshot', () => {
  const size = (w: number, h: number) => [w, h].map((n) => Math.round(n * ISSUE_RULE.scale(w, h)));

  it('keeps ordinary phone and computer screenshots as they are', () => {
    for (const [w, h] of [[1170, 2532], [1920, 1080], [2560, 1440]]) expect(size(w, h)).toEqual([w, h]);
  });

  it('keeps a long one wide enough to read and within the pixel limit', () => {
    for (const [w, h] of [[1170, 7800], [1080, 15000]]) {
      const [sw, sh] = size(w, h);
      expect(sw).toBeGreaterThan(700); // about two pixels per CSS pixel of a phone
      expect(sw * sh).toBeLessThan(8_020_000);
    }
  });

  it('makes a camera photo smaller', () => expect(size(4032, 3024)).toEqual([1920, 1440]));
});

describe('phone and browser', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1', { standalone: true, size: '390×844' }, 'iPhone・iOS 18.2・Safari 18.2・主畫面 App・390×844'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', { touchPoints: 5 }, 'iPad・Safari 18.1'],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', { model: 'Pixel 8', platformVersion: '15.0.0' }, 'Android 手機 Pixel 8・Android 15・Chrome 131'],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', {}, 'Android 手機・Android 10・Chrome 131'],
    ['Mozilla/5.0 (Linux; Android 13; SM-S901B Build/TP1A.1) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/110.0.0.0 Mobile Safari/537.36 Line/13.1.0', {}, 'Android 手機 SM-S901B・Android 13・LINE 內建瀏覽器 13.1.0'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', {}, 'Windows 電腦・Edge 131'],
    ['', {}, '其他裝置'],
  ])('%s', (ua, hints, text) => expect(deviceSummary(ua, hints)).toBe(text));
});

describe('the red line about something missing', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Just enough of an element: what was drawn, the listeners, and taking the message out. */
  async function open() {
    vi.stubGlobal('window', { scrollTo: () => {} });
    vi.stubGlobal('document', { documentElement: {}, body: {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const on: Record<string, ((e: unknown) => void)[]> = {};
    let draws = 0;
    let html = '';
    const app = {
      get innerHTML() { return html; },
      set innerHTML(v: string) { html = v; draws++; },
      addEventListener: (type: string, fn: (e: unknown) => void) => (on[type] ??= []).push(fn),
      querySelector: (sel: string) =>
        sel === '.panel.result' && html.includes('panel result')
          ? { remove: () => (html = html.replace(/<section class="panel result">.*?<\/section>/s, '')) }
          : null,
    };
    const api = { mine: async () => ({ items: [], canSend: true }) } as unknown as IssueApi;
    showIssuePage(app as unknown as HTMLElement, api, () => {}, { from: '', device: Promise.resolve('iPhone') }, () => {});
    await new Promise((r) => setTimeout(r));
    const fire = (type: string, attr: string, props: object) => {
      const el = { dataset: {}, hasAttribute: (a: string) => a === attr, ...props };
      for (const fn of on[type]) fn({ target: { ...el, closest: () => el } });
    };
    return {
      html: () => html,
      draws: () => draws,
      category: () => fire('click', 'data-category', { dataset: { category: 'punch' } }),
      send: () => fire('click', 'data-send', {}),
      type: (value: string) => fire('input', 'data-text', { value }),
    };
  }

  it('goes away with the first typed character, without drawing the page again', async () => {
    const page = await open();
    page.category();
    page.send();
    expect(page.html()).toContain('請寫發生什麼事');
    const before = page.draws();
    page.type('打');
    expect(page.html()).not.toContain('請寫發生什麼事');
    expect(page.draws()).toBe(before);
    page.category(); // a later redraw does not bring it back, and keeps the text
    expect(page.html()).not.toContain('請寫發生什麼事');
    expect(page.html()).toContain('>打</textarea>');
  });

  it('goes away when a category is chosen', async () => {
    const page = await open();
    page.send();
    expect(page.html()).toContain('請選問題類別');
    page.category();
    expect(page.html()).not.toContain('請選問題類別');
  });
});
