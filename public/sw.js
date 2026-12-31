const CACHE_VERSION = 'filesure-shell-v1';
const DATA_CACHE = 'filesure-data-v1';
const PRECACHE_URLS = [
  './',
  './index.html',
  './assets/app.js',
  './assets/app.css',
  './companies.json',
  './manifest.webmanifest',
  './icons/filesure.svg',
  './icons/filesure-192.png',
  './icons/filesure-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const shellCache = await caches.open(CACHE_VERSION);
    const dataCache = await caches.open(DATA_CACHE);
    await Promise.all([
      shellCache.addAll(PRECACHE_URLS.filter((url) => url !== './companies.json')),
      dataCache.add('./companies.json'),
    ]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([CACHE_VERSION, DATA_CACHE]);
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith('filesure-') && !keep.has(key))
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  const datasetUrl = new URL('./companies.json', self.registration.scope);
  if (url.href === datasetUrl.href) {
    event.respondWith((async () => {
      const cache = await caches.open(DATA_CACHE);
      try {
        const response = await fetch(request, { cache: 'no-cache' });
        if (response.ok) {
          await cache.put(request, response.clone());
          return response;
        }
        return (await cache.match(request, { ignoreVary: true })) ?? response;
      } catch (error) {
        const cached = await cache.match(request, { ignoreVary: true });
        if (cached) return cached;
        throw error;
      }
    })());
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_VERSION);
          await cache.put(new URL('./index.html', self.registration.scope), response.clone());
        }
        return response;
      } catch {
        return (await caches.match(new URL('./index.html', self.registration.scope), { ignoreVary: true })) ??
          (await caches.match(new URL('./', self.registration.scope), { ignoreVary: true }));
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request, { ignoreVary: true });
    if (cached) return cached;
    return fetch(request);
  })());
});
