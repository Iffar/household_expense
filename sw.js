// The app used to live at the site root with a service worker here. It moved to app/ (with its own
// service worker), so this one only removes itself and its old caches from browsers that still have it.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => /^hz-v([0-5]?\d)$/.test(k)).map(k => caches.delete(k))))
    .then(() => self.registration.unregister()));
});
