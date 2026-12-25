import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { THEME_ATTR, THEME_KEY } from '../web/src/theme';
import { canOpen, isComingBack, parseRoute } from '../web/src/routeMemory';
import { navItems, navSectionHtml } from '../web/src/navMenu';

// web/public/faq/index.html is written outside this repo and replaced as a whole. These tests catch a new version
// that lost what the app needs from it.
const page = readFileSync(new URL('../web/public/faq/index.html', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../web/public/sw.js', import.meta.url), 'utf8');
const main = readFileSync(new URL('../web/src/main.ts', import.meta.url), 'utf8');

describe('常見問題 file', () => {
  it('has the way back to the app in its title bar', () => {
    expect(page).toContain('data-app aria-label="回到排班系統"');
    expect(page).toContain('${appBtn()}<h1');
    expect(page).toContain("'app' in d) toApp(e)");
  });

  it('shares the light / dark choice with the app', () => {
    expect(page).toContain(`localStorage.getItem('${THEME_KEY}')`);
    expect(page).toContain(`localStorage.setItem('${THEME_KEY}'`);
    expect(page).toContain(`setAttribute('${THEME_ATTR}'`);
  });

  it('is one self-contained file (it must open offline)', () => {
    expect(page).not.toMatch(/<(?:script|img|iframe|source)\b[^>]*\bsrc=|<link\b|@import|url\(\s*["']?https?:/i);
  });

  it('keeps the anchors that were handed out, each only once', () => {
    const json = /<script type="application\/json" id="content">([\s\S]*?)<\/script>/.exec(page)![1];
    const content = JSON.parse(json) as { topics: { id: string }[]; faqs: { id: string }[] };
    const ids = [...content.topics, ...content.faqs].map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(['punch', 'bind', 'leave', 'roster', 'form', 'login', 'q-full']));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('常見問題 in the app', () => {
  it('is in the menu of every role, and is a document, never a remembered page of the app', () => {
    for (const v of [
      { staffId: 's1', isAdmin: false, isOwner: false },
      { staffId: 's2', isAdmin: true, isOwner: false },
      { staffId: null, isAdmin: true, isOwner: true },
    ]) {
      expect(navSectionHtml(navItems(v, false), 'home')).toContain('data-nav="faq">常見問題<');
      expect(canOpen('leave', v, false)).toBe(!!v.staffId);
    }
    expect(parseRoute(JSON.stringify({ owner: 'a', page: 'faq', view: {} }))).toBeNull();
  });

  it('both signed-out screens link to it', () => {
    expect(main.match(/\$\{faqLinkHtml\}/g)).toHaveLength(2);
  });

  it('coming back from it reopens the page the person was on', () => {
    expect(isComingBack('navigate', false, 'https://x.test/shift-scheduler/faq/index.html')).toBe(true);
    expect(isComingBack('navigate', false, 'https://x.test/shift-scheduler/faq/')).toBe(true);
    expect(isComingBack('navigate', false, 'https://accounts.google.com/')).toBe(false);
    expect(isComingBack('navigate')).toBe(false);
  });
});

/** Runs sw.js with fake globals; `net` answers fetches (null = offline). */
function worker(net: { body: string | null }) {
  const store = new Map<string, Response>();
  const base = 'https://x.test/shift-scheduler/';
  const asked: { url: string; cache: string }[] = [];
  class Req {
    url: string;
    method = 'GET';
    mode: string;
    cache: string;
    constructor(u: string | Req, o: { cache?: string; mode?: string } = {}) {
      this.url = new URL(typeof u === 'string' ? u : u.url, base).href;
      this.mode = o.mode ?? 'cors';
      this.cache = o.cache ?? 'default';
    }
  }
  const keyOf = (r: string | Req) => new Req(r).url;
  const fetchFake = async (r: string | Req, o = {}) => {
    const req = typeof r === 'string' ? new Req(r, o) : r;
    asked.push({ url: req.url, cache: req.cache });
    if (net.body === null) throw new TypeError('offline');
    return new Response(req.url.includes('/faq/') ? net.body : 'shell');
  };
  const cache = {
    put: async (r: string | Req, res: Response) => void store.set(keyOf(r), res),
    add: async (r: string | Req) => void store.set(keyOf(r), await fetchFake(r)),
    addAll: async (l: string[]) => void (await Promise.all(l.map(async (r) => store.set(keyOf(r), await fetchFake(r))))),
  };
  const caches = { open: async () => cache, keys: async () => [], match: async (r: string | Req) => store.get(keyOf(r))?.clone() };
  const on: Record<string, (e: unknown) => void> = {};
  const self = { addEventListener: (t: string, f: (e: unknown) => void) => (on[t] = f), skipWaiting() {}, clients: { claim() {} }, location: new URL(base) };
  new Function('self', 'caches', 'fetch', 'Request', sw)(self, caches, fetchFake, Req);
  const run = (type: string, extra = {}) => {
    let p: Promise<Response> | undefined;
    on[type]({ ...extra, waitUntil: (x: Promise<Response>) => (p = x), respondWith: (x: Promise<Response>) => (p = x) });
    return p!;
  };
  return { asked, kept: () => [...store.keys()], install: () => run('install'), open: async (path: string) => (await run('fetch', { request: new Req(path, { mode: 'navigate' }) })).text() };
}

describe('the link of a 協調 mail in the service worker', () => {
  it('leaves no copy of the page per link, and still opens offline', async () => {
    const net = { body: 'v1' as string | null };
    const w = worker(net);
    await w.install();
    const before = w.kept();
    expect(await w.open('?co=CO-1')).toBe('shell');
    expect(w.kept()).toEqual(before);
    net.body = null;
    expect(await w.open('?co=CO-2')).toBe('shell');
  });
});

describe('常見問題 in the service worker', () => {
  it('opens offline right after the first visit of the app, whatever the address looks like', async () => {
    const net = { body: 'v1' as string | null };
    const w = worker(net);
    await w.install();
    net.body = null;
    for (const path of ['faq/index.html', 'faq/', 'faq/?x=1']) expect(await w.open(path)).toBe('v1');
    expect(await w.open('./')).toBe('shell');
  });

  it('a replaced file is shown on the next load and then also offline', async () => {
    const net = { body: 'v1' as string | null };
    const w = worker(net);
    await w.install();
    net.body = 'v2';
    expect(await w.open('faq/index.html')).toBe('v2');
    expect(w.asked.at(-1)!.cache).toBe('no-cache'); // GitHub Pages lets browsers keep a file for 10 minutes
    await new Promise((r) => setTimeout(r));
    net.body = null;
    expect(await w.open('faq/')).toBe('v2');
  });
});
