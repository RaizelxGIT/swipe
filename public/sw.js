/* Swipe service worker. Keeps the app shell and your tickets available offline. */
const VERSION = '__VERSION__';
const SHELL = 'swipe-shell-' + VERSION;
const RUNTIME = 'swipe-runtime-v1';
const PRECACHE = ['/', '/styles.css', '/app.js', '/host.js', '/money.js', '/admin.js', '/favicon.svg', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => Promise.all(PRECACHE.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('swipe-shell-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const isTicketApi = u => u.pathname.startsWith('/api/tickets');
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname === '/sw.js' || url.pathname === '/pay/return') return;

  // Pages: network first so links and previews are always fresh; fall back to the cached shell when offline.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/').then(r => r || new Response('You are offline.', { status: 503 }))));
    return;
  }
  // Tickets: network first, remembered so a QR code still opens with no signal at the door.
  if (isTicketApi(url)) {
    e.respondWith(fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(RUNTIME).then(c => c.put(req, copy)); } return res; })
      .catch(() => caches.match(req).then(r => r || new Response(JSON.stringify({ error: 'You are offline and this ticket has not been saved yet.' }), { status: 503, headers: { 'Content-Type': 'application/json' } }))));
    return;
  }
  if (url.pathname.startsWith('/api/')) return; // everything else in the API is live data: never cache
  // Event images never change once uploaded.
  if (url.pathname.startsWith('/img/')) {
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(RUNTIME).then(c => c.put(req, copy)); } return res; })));
    return;
  }
  // App files: serve the cached copy instantly, refresh it in the background.
  e.respondWith(caches.open(SHELL).then(cache => cache.match(req).then(hit => {
    const net = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  })));
});
