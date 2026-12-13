/* Swipe service worker. Keeps the app shell and your tickets available offline.
   Built asset names carry a content hash, so cached copies never go stale. */
const SHELL = 'swipe-shell-v3';
const RUNTIME = 'swipe-runtime-v3';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => ![SHELL, RUNTIME].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const put = (name, req, res) => { if (res && res.ok) { const copy = res.clone(); caches.open(name).then(c => c.put(req, copy)); } return res; };

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET') return;
  const sameOrigin = url.origin === self.location.origin;

  // Pages: the saved app shell opens at once (so a sleeping server never leaves a blank screen) and a fresh copy is fetched behind the
  // scenes for next time. The shell only points at hashed files, so an older copy still works after a deploy.
  if (req.mode === 'navigate') {
    const fresh = fetch(req).then(res => { if (sameOrigin && res.ok && !url.pathname.startsWith('/e/')) put(SHELL, '/index.html', res.clone()); return res; }).catch(() => null);
    e.respondWith(caches.match('/index.html').then(hit => (hit && !url.pathname.startsWith('/e/') ? (e.waitUntil(fresh), hit) : fresh.then(r => r || new Response('You are offline.', { status: 503 })))));
    return;
  }
  // Tickets (API may be on another origin): network first, remembered so a QR code still opens with no signal.
  if (url.pathname.startsWith('/api/tickets')) {
    e.respondWith(fetch(req).then(res => put(RUNTIME, req, res))
      .catch(() => caches.match(req).then(r => r || new Response(JSON.stringify({ error: 'You are offline and this ticket has not been saved yet.' }), { status: 503, headers: { 'Content-Type': 'application/json' } }))));
    return;
  }
  if (url.pathname.startsWith('/api/')) return; // everything else in the API is live data: never cache
  // Event images never change once uploaded.
  if (url.pathname.startsWith('/img/')) {
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => put(RUNTIME, req, res))));
    return;
  }
  if (!sameOrigin) return;
  // Built files (hashed, immutable): cache first. Everything else (icons, manifest): serve cached, refresh behind the scenes.
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => put(SHELL, req, res))));
    return;
  }
  e.respondWith(caches.open(SHELL).then(cache => cache.match(req).then(hit => {
    const net = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  })));
});
