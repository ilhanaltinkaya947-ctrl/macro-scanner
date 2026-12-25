// Bump this on any deploy that should force a clean cache break. Day to day, the shell
// fetch handler below uses stale-while-revalidate, so updates reach users after one
// reload even without a version bump here.
const VERSION = 'v2';
const SHELL_CACHE = 'macroscan-shell-' + VERSION;
const OFF_CACHE = 'macroscan-off-v1';
const SHELL_FILES = [
  './', './index.html', './style.css', './app.js', './rules.js', './manifest.json',
  './icon-192.png', './icon-512.png',
  'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_FILES)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== OFF_CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const url = event.request.url;

  // Open Food Facts product lookups: cache-first so a re-scan is instant and works offline,
  // network used only to fill the cache the first time.
  if (url.includes('world.openfoodfacts.org/api/')) {
    event.respondWith(
      caches.open(OFF_CACHE).then(async (cache) => {
        const cached = await cache.match(event.request);
        if (cached) return cached;
        try {
          const fresh = await fetch(event.request);
          cache.put(event.request, fresh.clone());
          return fresh;
        } catch (err) {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // App shell + libraries: stale-while-revalidate. Serve the cached copy instantly, but
  // always refetch in the background and update the cache, so a forgotten version bump
  // still self-heals after one reload instead of serving stale code forever.
  event.respondWith(
    caches.open(SHELL_CACHE).then(async (cache) => {
      const cached = await cache.match(event.request);
      const network = fetch(event.request).then((resp) => {
        if (resp && resp.ok) cache.put(event.request, resp.clone());
        return resp;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
