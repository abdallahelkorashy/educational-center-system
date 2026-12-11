// The check-in page, cached so it opens with no signal.
//
// Only the page itself and the class it was opened for are cached. A check-in
// made offline is never written here: it lives in the page's own queue and is
// sent to /api/attendance/sync when the connection comes back, so the centre
// stays the only place a record exists.

const CACHE = 'ecs-checkin-v1';
const SHELL = ['/checkin.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // The page: serve the cached copy straight away, refresh it in the background.
  if (url.pathname === '/checkin.html') {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match('/checkin.html');
        const network = fetch(request).then((response) => {
          if (response.ok) cache.put('/checkin.html', response.clone());
          return response;
        }).catch(() => null);
        return cached || (await network) || new Response('Offline', { status: 503 });
      }),
    );
    return;
  }

  // The class the QR code points at: keep the last answer, so the page can still
  // say which class this is when the phone has no signal.
  if (url.pathname.startsWith('/api/public/session/')) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        try {
          const response = await fetch(request);
          if (response.ok) cache.put(request, response.clone());
          return response;
        } catch {
          const cached = await cache.match(request);
          if (cached) return cached;
          return new Response(JSON.stringify({ error: 'This phone has no connection.' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }),
    );
  }
});
