// Ma'ak patient app service worker.
// Network first (the server is the source of truth). When the network is gone,
// serve the last copy: the app shell, and the signed-in patient's last-seen record.
const SHELL_CACHE = 'maak-shell-v2';
const DATA_CACHE = 'maak-data-v2';
const SHELL = [
  '/patient/', '/patient/patient.js', '/patient/patient.css', '/patient/manifest.webmanifest',
  '/patient/icons/icon-192.png', '/patient/icons/icon-512.png',
  '/shared.js', '/shared.css',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Signing out wipes the saved record from this phone.
self.addEventListener('message', (e) => {
  if (e.data === 'signed-out') e.waitUntil(caches.delete(DATA_CACHE));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const isPage = e.request.mode === 'navigate';
  const isData = url.pathname === '/api/me/record' || url.pathname === '/api/me/access' || url.pathname === '/api/auth/me';
  const isShell = isPage || SHELL.includes(url.pathname) || url.pathname.startsWith('/vendor/');
  if (!isData && !isShell) return; // everything else: straight to the network
  e.respondWith((async () => {
    const cache = await caches.open(isData ? DATA_CACHE : SHELL_CACHE);
    const key = isPage ? '/patient/' : url.pathname;
    try {
      const res = await fetch(e.request);
      if (res.ok) cache.put(key, res.clone());
      return res;
    } catch {
      const hit = await cache.match(key);
      if (!hit) throw new Error('offline and not cached');
      if (!isData) return hit;
      const headers = new Headers(hit.headers);
      headers.set('x-maak-offline', '1');
      return new Response(await hit.blob(), { status: hit.status, headers });
    }
  })());
});
