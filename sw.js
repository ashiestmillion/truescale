// TrueScale service worker: works offline after the first visit. Generated from src/sw.template.js.
const VERSION = '50897337f123';
const CORE = ["./","css/app.css","embed.js","icons/icon-128.png","icons/icon-16.png","icons/icon-180.png","icons/icon-192.png","icons/icon-32.png","icons/icon-48.png","icons/icon-512.png","icons/icon.svg","icons/maskable-512.png","js/bookmarklet.js","js/handmath.js","js/items.js","js/main.js","js/parse.js","js/qr.js","js/refs.js","js/scene3d.js","js/ui.js","js/views/actual.js","js/views/compare.js","js/views/hand.js","js/views/photo.js","js/views/room.js","js/views/words.js","js/words.js","manifest.webmanifest","truescale-extension.zip","vendor/three/addons/controls/OrbitControls.js","vendor/three/addons/libs/fflate.module.js","vendor/three/three.core.min.js","vendor/three/three.module.min.js"];
const CORE_CACHE = 'ts-core-' + VERSION;
const LAZY_CACHE = 'ts-lazy-v1';     // big files (hand tracker, AR viewer): fetched on first use, kept across versions

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CORE_CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('ts-core-') && k !== CORE_CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // pages: network first (fresh), cache when offline. Query strings and #hash carry items, so match the shell.
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) (await caches.open(CORE_CACHE)).put('./', res.clone());
        return res;
      } catch {
        return (await caches.match('./', { ignoreSearch: true })) || new Response('Offline', { status: 503 });
      }
    })());
    return;
  }
  const lazy = /\/(vendor\/mediapipe|vendor\/model-viewer|models)\//.test(url.pathname) || /\/vendor\/three\/addons\/exporters\//.test(url.pathname);
  e.respondWith((async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') {
      const c = await caches.open(lazy ? LAZY_CACHE : CORE_CACHE);
      c.put(req, res.clone()).catch(() => {});
    }
    return res;
  })());
});
