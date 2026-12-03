// Ma'ak patient app service worker.
// Network first (the laptop server is the source of truth); when the network is
// gone, serve the last copy — the app shell and the patient's last-seen record.
const VERSION = 'maak-v1';
const SHELL = [
  '/patient/', '/patient/patient.js', '/patient/patient.css', '/patient/manifest.webmanifest',
  '/patient/icons/icon-192.png', '/patient/icons/icon-512.png',
  '/shared.js', '/shared.css',
  '/vendor/plex/files/ibm-plex-sans-arabic-latin-400-normal.woff2',
  '/vendor/plex/files/ibm-plex-sans-arabic-latin-500-normal.woff2',
  '/vendor/plex/files/ibm-plex-sans-arabic-latin-600-normal.woff2',
  '/vendor/plex/files/ibm-plex-sans-arabic-latin-700-normal.woff2',
  '/vendor/plex/files/ibm-plex-sans-arabic-arabic-400-normal.woff2',
  '/vendor/plex/files/ibm-plex-sans-arabic-arabic-600-normal.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const isApi = url.pathname.startsWith('/api/');
  const isPage = e.request.mode === 'navigate';
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      const res = await fetch(e.request);
      if (res.ok) cache.put(isPage ? '/patient/' : e.request, res.clone());
      return res;
    } catch {
      const hit = await cache.match(isPage ? '/patient/' : e.request, { ignoreSearch: isPage });
      if (!hit) throw new Error('offline and not cached');
      if (!isApi) return hit;
      const headers = new Headers(hit.headers);
      headers.set('x-maak-offline', '1');
      return new Response(await hit.blob(), { status: hit.status, headers });
    }
  })());
});
