const CACHE_NAME = 'khalid-market-shell-v10';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/css/styles.css?v=10',
  '/js/config.js',
  '/js/storefront.js?v=10',
  '/manifest.webmanifest?v=2',
  '/pwa-192x192.png?v=2',
  '/pwa-512x512.png?v=2',
  '/apple-touch-icon.png?v=2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Strictly bypass APIs, admin routes, WhatsApp relay routes, and sw.js
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/887chef999') ||
    url.pathname.startsWith('/887med-link999') ||
    url.pathname === '/sw.js'
  ) {
    return;
  }

  // Network-first for HTML navigation, JS, and CSS so client/HTML versions never mismatch
  const isCodeOrDoc =
    request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css');

  if (isCodeOrDoc) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(request).then((m) => m || (request.mode === 'navigate' ? caches.match('/index.html') : undefined))),
    );
    return;
  }

  // Stale-while-revalidate for static images/icons/manifest
  event.respondWith(
    caches.match(request).then((cached) => {
      const fetchPromise = fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    }),
  );
});
