const OFFLINE_CACHE = 'megapolus-offline-v2';
const OFFLINE_URL = '/offline.html';
const THEME_INIT_URL = '/theme-init.js';

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(OFFLINE_CACHE).then(cache => cache.addAll([OFFLINE_URL, THEME_INIT_URL])),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('megapolus-offline-') && key !== OFFLINE_CACHE)
    .map(key => caches.delete(key)))));
});

// Never cache API responses or customer pages: offline navigation shows a generic message.
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname === THEME_INIT_URL) {
    event.respondWith(
      fetch(event.request).catch(async () => (await caches.match(THEME_INIT_URL)) || Response.error()),
    );
    return;
  }

  if (event.request.mode !== 'navigate' || url.pathname.startsWith('/api/')) return;
  event.respondWith(fetch(event.request).catch(async () => (await caches.match(OFFLINE_URL)) || Response.error()));
});
