// Service worker: makes the app installable and keeps the app shell
// available offline. Roster data is cached by the app itself (localStorage,
// web/src/offline.ts) because API calls are POSTs to another origin, which
// this worker does not intercept.
//
// - install: caches the page and every built asset it references, so the
//   very first visit is enough to open the app later in airplane mode.
// - assets/ (content-hashed file names): cache first, they never change.
// - faq/ (常見問題) and faq/manager/ (店長、主管說明), each one file that is replaced as
//   a whole: always asks the server whether it changed (no-cache), cached copy after
//   4 s or offline.
// - everything else same-origin: network first, cache after 4 s or offline.
const CACHE = 'shell-v2';
const NETWORK_WAIT_MS = 4000;
const FAQ = './faq/index.html';
const MANAGER_FAQ = './faq/manager/index.html';

async function precache() {
  const cache = await caches.open(CACHE);
  const res = await fetch('./', { cache: 'no-cache' });
  const html = await res.clone().text();
  await cache.put('./', res);
  const assets = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((u) => !/^(https?:|data:|#)/.test(u));
  await cache.addAll([...new Set(['./manifest.webmanifest', ...assets])]);
  await cache.addAll([FAQ, MANAGER_FAQ].map((u) => new Request(u, { cache: 'no-cache' })));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function put(req, res) {
  if (res.ok) {
    const copy = res.clone();
    void caches.open(CACHE).then((c) => c.put(req, copy));
  }
  return res;
}

async function networkFirst(req) {
  // An address with a query (the link in a 協調 mail) is the same page: do not keep a copy per link.
  const linked = req.mode === 'navigate' && new URL(req.url).search !== '';
  const network = fetch(req).then((res) => (linked ? res : put(req, res)));
  network.catch(() => {}); // a late failure after the timeout is not an error
  const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_WAIT_MS));
  try {
    const res = await Promise.race([network, timeout]);
    if (res) return res;
  } catch {
    // offline: fall through to the cache
  }
  const hit = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
  if (hit) return hit;
  if (req.mode === 'navigate') {
    const shell = await caches.match('./');
    if (shell) return shell;
  }
  return network; // nothing cached: wait for the network after all
}

async function cacheFirst(req) {
  const hit = await caches.match(req);
  return hit || fetch(req).then((res) => put(req, res));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const faq = /\/faq\/(manager\/)?(index\.html)?$/.exec(url.pathname);
  if (faq) {
    // One cache entry per document whatever the address looks like (faq/, ?query).
    event.respondWith(networkFirst(new Request(faq[1] ? MANAGER_FAQ : FAQ, { cache: 'no-cache' })));
    return;
  }
  event.respondWith(url.pathname.includes('/assets/') ? cacheFirst(req) : networkFirst(req));
});
