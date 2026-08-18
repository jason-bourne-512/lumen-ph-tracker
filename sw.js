/**
 * Service worker — offline app shell.
 *
 * Strategy: cache-first for the shell (it changes only on deploy), and since
 * the app makes no network requests of its own there is nothing else to cache.
 * Bump CACHE on every release so clients pick up new code.
 */

const CACHE = 'lumen-v1.0.0';

const SHELL = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './js/store.js',
  './js/cycle.js',
  './js/chart.js',
  './manifest.webmanifest',
  './icons/favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  event.respondWith(
    caches.match(request).then(hit => {
      if (hit) return hit;
      return fetch(request)
        .then(res => {
          // Only cache same-origin successes; there are no cross-origin calls.
          if (res.ok && new URL(request.url).origin === self.location.origin) {
            const clone = res.clone();
            caches.open(CACHE).then(c => c.put(request, clone));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
