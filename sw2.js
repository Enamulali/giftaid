// Keeps the app quick and working on a poor signal or none:
// - the app's files (hashed, so they never change) come straight from the phone;
// - the page itself tries the internet for 2.5 seconds for the newest version, then uses the saved copy;
// - everything is saved on the first visit, so the app opens offline from then on;
// - old copies are cleared out when a new version arrives.
const CACHE = 'giftaid-v1';
const SHELL = ['./', './manifest.webmanifest', './icon-192.png', './icon-512.png', './hmrc/R68GAD-template.ods', './favicon-32.png'];

const assetsIn = (html) => [...new Set((html.match(/[\w./-]*assets\/[\w.-]+\.(?:js|css)/g) || []).map((p) => new URL(p, self.registration.scope).href))];

async function saveVersion(cache, html) {
  const wanted = assetsIn(html);
  await Promise.all(wanted.map((u) => cache.match(u).then((m) => m || cache.add(u).catch(() => {}))));
  // drop old app files no longer used by this version
  const keys = await cache.keys();
  await Promise.all(keys.filter((r) => r.url.includes('/assets/') && !wanted.includes(r.url)).map((r) => cache.delete(r)));
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))).catch(() => {});
    const page = await cache.match('./');
    if (page) await saveVersion(cache, await page.text());
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // the server (incl. Xero's return to /api/xero-callback, which redirects) is never touched here
  if (url.pathname.includes('/api/')) return;
  // the app's "is there a newer version?" check (./?v=...) goes straight to the internet and is never saved
  if (url.searchParams.has('v')) return;

  // app files: from the phone first
  if (url.pathname.includes('/assets/')) {
    e.respondWith(caches.match(req).then((m) => m || fetch(req).then((r) => { const c = r.clone(); caches.open(CACHE).then((k) => k.put(req, c)); return r; })));
    return;
  }

  // the page: newest from the internet if it comes within 2.5 seconds, otherwise the saved copy
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      // always ask the server (GitHub would otherwise let the phone reuse an old page for 10 minutes)
      const net = fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' })).then(async (r) => {
        if (r.ok) { await cache.put('./', r.clone()); saveVersion(cache, await r.clone().text()); }
        return r;
      });
      const saved = await cache.match('./');
      if (!saved) return net.catch(() => new Response('Offline', { status: 503 }));
      const timeout = new Promise((resolve) => setTimeout(() => resolve(saved), 2500));
      return Promise.race([net.catch(() => saved), timeout]);
    })());
    return;
  }

  // icons and the like: saved copy straight away, refreshed in the background
  e.respondWith(caches.match(req).then((m) => {
    const net = fetch(req).then((r) => { const c = r.clone(); caches.open(CACHE).then((k) => k.put(req, c)); return r; }).catch(() => m);
    return m || net;
  }));
});
