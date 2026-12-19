// Keeps the app shell available so the home-screen icon opens even when the
// laptop is off. Anything under /m/api/ always goes to the network.
const CACHE = 'optaq-shell-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  if (e.request.mode === 'navigate') {
    // One entry for the page, so the pairing secret in "?k=" is never a cache key.
    e.respondWith(
      fetch(e.request)
        .then(async (res) => {
          if (res.ok) await (await caches.open(CACHE)).put('/m/', res.clone());
          return res;
        })
        .catch(() => caches.match('/m/').then((hit) => hit ?? Response.error())),
    );
  } else if (/^\/(assets|icons)\/|^\/theme\.js$/.test(url.pathname)) {
    e.respondWith(
      caches.match(e.request).then(
        (hit) =>
          hit ??
          fetch(e.request).then(async (res) => {
            if (res.ok) await (await caches.open(CACHE)).put(e.request, res.clone());
            return res;
          }),
      ),
    );
  }
});
