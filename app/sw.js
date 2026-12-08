// Caches the app's own files so it opens fast and can be installed. Data always comes from Google.
const CACHE = 'hz-v66';
const FILES = ['./', 'index.html', 'style.css', 'config.js', 'defaults.js', 'parse.js', 'store.js', 'app.js', 'vendor/xlsx.full.min.js', '../fonts/familjen-grotesk-latin-600-normal.woff2', '../fonts/familjen-grotesk-latin-700-normal.woff2', '../icon-192.png', '../icon-512.png', 'manifest.webmanifest', '../favicon.svg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return;
  // network first, so updates arrive; cache as fallback when offline
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const c = r.clone(); caches.open(CACHE).then(ca => ca.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
