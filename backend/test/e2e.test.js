// End-to-end tests against the real server with the in-memory database and fake Paystack/Google.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { start } = require('../server');
const { createPaystack } = require('../lib/paystack');
const { HttpError } = require('../lib/errors');
const { LEGAL } = require('../lib/legal');

const SECRET = 'sk_test_fake';
const paystackLog = { init: [], verifyStatus: 'success', verifyAmountDelta: 0 };
const fakeFetch = async (url, init) => {
  const body = init.body ? JSON.parse(init.body) : null;
  if (url.endsWith('/transaction/initialize')) {
    paystackLog.init.push(body);
    return { ok: true, status: 200, json: async () => ({ status: true, data: { authorization_url: 'https://checkout.paystack.com/abc', access_code: 'acc', reference: body.reference } }) };
  }
  if (url.includes('/transaction/verify/')) {
    const ref = decodeURIComponent(url.split('/transaction/verify/')[1]);
    const init0 = paystackLog.init.find(i => i.reference === ref);
    if (!init0 || paystackLog.verifyStatus === 'notfound') return { ok: false, status: 404, json: async () => ({ status: false, message: 'Transaction reference not found' }) };
    return { ok: true, status: 200, json: async () => ({ status: true, data: { status: paystackLog.verifyStatus, amount: init0.amount + paystackLog.verifyAmountDelta, currency: 'NGN', reference: ref } }) };
  }
  throw new Error('unexpected fetch ' + url);
};
const fakeGoogle = { enabled: true, verify: async t => { if (t !== 'good.google.token-aaaaaaaaaa') throw new HttpError(401, 'Google sign-in failed. Try again.'); return { sub: 'g-123', email: 'gina@example.com', name: 'Gina G' }; } };

let srv, base;
before(async () => {
  srv = await start({ config: { port: 0, memory: true, appUrl: '' }, env: {}, seed: false, paystack: createPaystack({ secret: SECRET, fetchImpl: fakeFetch }), google: fakeGoogle });
  base = 'http://localhost:' + srv.port;
});
after(async () => { await srv.close(); });

class Client {
  constructor() { this.cookie = ''; }
  async req(method, path, body, headers = {}) {
    const h = { 'x-swipe': '1', ...headers };
    if (body !== undefined) h['content-type'] = 'application/json';
    if (this.cookie) h.cookie = this.cookie;
    const r = await fetch(base + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
    const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
    for (const c of sc) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (/Max-Age=0/i.test(c)) this.cookie = ''; else this.cookie = `${k}=${v}`; }
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : await r.text(), setCookie: sc };
  }
  get(p) { return this.req('GET', p); }
  post(p, b) { return this.req('POST', p, b ?? {}); }
  put(p, b) { return this.req('PUT', p, b); }
  del(p) { return this.req('DELETE', p); }
}
const future = days => { const d = new Date(Date.now() + days * 86400000 + 3600000); return d.toISOString().slice(0, 16); };
const eventBody = (o = {}) => ({ title: 'Lagos Pool Splash', description: 'Fun', category: 'pool-party', venue: 'Wave Resort', city: 'Lagos', startsAt: future(5), publish: true, refund: { enabled: true, cutoffHours: 24 }, tiers: [{ name: 'Basic', price: 5000, capacity: 3 }, { name: 'VIP', price: 20000, capacity: 2, description: 'Table' }, { name: 'Free', price: 0, capacity: 5 }], ...o });
let host;
const PW = 'a-long-secret-phrase';

test('signup, session cookie flags, me, logout', async () => {
  host = new Client();
  const bad = await host.post('/api/auth/signup', { acceptTerms: true, name: 'Ada', email: 'ada@example.com', password: 'short' });
  assert.equal(bad.status, 400);
  const r = await host.post('/api/auth/signup', { acceptTerms: true, name: 'Ada Obi', email: 'Ada@Example.com', password: PW });
  assert.equal(r.status, 201);
  assert.equal(r.body.user.email, 'ada@example.com');
  assert.equal(r.body.user.passwordHash, undefined);
  assert.equal(r.body.user.needsTerms, false); assert.equal(r.body.user.needsOrganiserTerms, true, 'hosting needs the Organiser Terms');
  await host.post('/api/auth/accept-terms', { organiser: LEGAL.organiser });
  await srv.cols.users.updateOne({ email: 'ada@example.com' }, { $set: { tier: 3 } }); // these tests exercise features, not the Starter limits
  const sc = r.setCookie[0];
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Lax/);
  assert.equal((await host.get('/api/auth/me')).body.user.name, 'Ada Obi');
  assert.equal((await host.post('/api/auth/signup', { acceptTerms: true, name: 'Ada Two', email: 'ada@example.com', password: PW })).status, 409);
  const other = new Client();
  assert.equal((await other.get('/api/auth/me')).body.user, null);
  await other.post('/api/auth/login', { email: 'ada@example.com', password: PW });
  await other.post('/api/auth/logout');
  assert.equal((await other.get('/api/auth/me')).body.user, null);
});

test('login: wrong password is generic, account lockout kicks in, correct login works', async () => {
  await new Client().post('/api/auth/signup', { acceptTerms: true, name: 'Lock Me', email: 'lock@example.com', password: PW });
  const c = new Client();
  const a = await c.post('/api/auth/login', { email: 'lock@example.com', password: 'nope-nope-nope' });
  const b = await c.post('/api/auth/login', { email: 'nobody@example.com', password: 'nope-nope-nope' });
  assert.equal(a.status, 401); assert.equal(b.status, 401); assert.equal(a.body.error, b.body.error);
  for (let i = 0; i < 7; i++) await c.post('/api/auth/login', { email: 'lock@example.com', password: 'nope-nope-nope' });
  const locked = await c.post('/api/auth/login', { email: 'lock@example.com', password: PW });
  assert.equal(locked.status, 429);
  assert.ok(locked.headers.get('retry-after'));
});

test('google sign-in creates and reuses an account', async () => {
  const c = new Client();
  assert.ok([400, 401].includes((await c.post('/api/auth/google', { credential: 'bad' })).status));
  const r = await c.post('/api/auth/google', { credential: 'good.google.token-aaaaaaaaaa' });
  assert.equal(r.status, 200); assert.equal(r.body.user.email, 'gina@example.com');
  const again = new Client();
  const r2 = await again.post('/api/auth/google', { credential: 'good.google.token-aaaaaaaaaa' });
  assert.equal(r2.body.user.id, r.body.user.id);
  // password login must not work for a Google-only account
  assert.equal((await new Client().post('/api/auth/login', { email: 'gina@example.com', password: 'anything-at-all' })).status, 401);
});

test('CSRF and request hardening', async () => {
  const c = new Client();
  const noHeader = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(noHeader.status, 403);
  const evil = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-swipe': '1', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(evil.status, 403);
  assert.equal((await c.req('POST', '/api/auth/login', undefined, { 'content-type': 'text/plain' })).status, 400); // empty body, no email
  const notJson = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'text/plain', 'x-swipe': '1' }, body: 'email=a' });
  assert.equal(notJson.status, 415);
  const big = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-swipe': '1' }, body: JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(40000) }) });
  assert.equal(big.status, 413);
  const nosql = await c.post('/api/auth/login', { email: { $ne: '' }, password: { $ne: '' } });
  assert.equal(nosql.status, 400);
  const r = await fetch(base + '/api/health');
  for (const h of ['content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy']) assert.ok(r.headers.get(h), h);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  for (const p of ['/../server.js', '/%2e%2e/server.js', '/..%2fserver.js', '/lib/security.js', '/.env', '/styles.css/../../server.js']) {
    const x = await fetch(base + p); assert.ok([404, 400].includes(x.status), p + ' -> ' + x.status);
    assert.ok(!(await x.text()).includes('require('), p);
  }
});

let eventId, tiers;
test('organiser creates, validates, publishes and edits an event with several ticket types', async () => {
  assert.equal((await new Client().post('/api/host/events', eventBody())).status, 401);
  assert.equal((await host.post('/api/host/events', eventBody({ category: 'nope' }))).status, 400);
  assert.equal((await host.post('/api/host/events', eventBody({ tiers: [] }))).status, 400);
  assert.equal((await host.post('/api/host/events', eventBody({ startsAt: '2020-01-01T10:00' }))).status, 400);
  assert.equal((await host.post('/api/host/events', eventBody({ tiers: [{ name: 'X', price: -5, capacity: 3 }] }))).status, 400);
  assert.equal((await host.post('/api/host/events', eventBody({ title: { $gt: '' } }))).status, 400);
  const r = await host.post('/api/host/events', eventBody());
  assert.equal(r.status, 201); eventId = r.body.id;
  const g = await host.get('/api/host/events/' + eventId);
  assert.equal(g.body.tiers.length, 3); tiers = Object.fromEntries(g.body.tiers.map(t => [t.name, t.id]));
  const pub = await new Client().get('/api/events/' + eventId);
  assert.equal(pub.status, 200); assert.equal(pub.body.tiers.length, 3); assert.equal(pub.body.tiers[0].sold, undefined); assert.equal(pub.body.hostName, 'Ada Obi');
  assert.equal((await host.put('/api/host/events/' + eventId, { ...eventBody(), title: 'Lagos Pool Splash 2' })).status, 200);
  const t = await host.post(`/api/host/events/${eventId}/tiers`, { name: 'Early bird', price: 1000, capacity: 10 });
  assert.equal(t.status, 201);
  assert.equal((await host.del('/api/host/tiers/' + t.body.id)).status, 200);
});

test('discovery: search by text, city, category, dates, free; drafts hidden', async () => {
  const c = new Client();
  const draft = await host.post('/api/host/events', eventBody({ title: 'Secret Draft', publish: false, city: 'Abuja' }));
  const all = (await c.get('/api/events')).body;
  assert.ok(all.events.some(e => e.id === eventId));
  assert.ok(!all.events.some(e => e.id === draft.body.id));
  assert.equal((await c.get('/api/events/' + draft.body.id)).status, 404);
  assert.equal((await host.get('/api/events/' + draft.body.id)).status, 200); // owner can preview
  const q = (s) => c.get('/api/events?' + s).then(r => r.body.events.map(e => e.id));
  assert.ok((await q('q=pool')).includes(eventId));
  assert.ok(!(await q('q=zzzznothing')).includes(eventId));
  assert.ok((await q('q=' + encodeURIComponent('.*'))).length === 0, 'regex chars are escaped');
  assert.ok((await q('city=lagos')).includes(eventId));
  assert.ok(!(await q('city=Abuja')).includes(draft.body.id));
  assert.ok((await q('category=pool-party')).includes(eventId));
  assert.ok(!(await q('category=concert')).includes(eventId));
  const day = future(5).slice(0, 10);
  assert.ok((await q(`from=${day}&to=${day}`)).includes(eventId));
  assert.ok(!(await q(`from=${future(30).slice(0, 10)}`)).includes(eventId));
  assert.ok((await q('free=1')).includes(eventId));
  assert.equal((await c.get('/api/events?category=hack')).status, 400);
  assert.equal((await c.get('/api/events?from=garbage')).status, 400);
});

test('free ticket checkout issues a ticket and a QR-ready code', async () => {
  const c = new Client();
  const r = await c.post('/api/orders', { acceptTerms: true, eventId, tierId: tiers.Free, quantity: 2, name: 'Tola', email: 'tola@example.com' });
  assert.equal(r.status, 200); assert.equal(r.body.tickets.length, 2);
  assert.match(r.body.tickets[0].code, /^SWP-[A-F0-9]{16}$/);
  const t = await c.get('/api/tickets/' + r.body.tickets[0].code);
  assert.equal(t.body.ticket.tierName, 'Free'); assert.equal(t.body.ticket.email, undefined);
  const list = await c.get('/api/tickets?codes=' + r.body.tickets.map(x => x.code).join(','));
  assert.equal(list.body.length, 2);
});

test('paid checkout: hold, Paystack init, verify, idempotency, no overselling', async () => {
  const c = new Client();
  const bad = await c.post('/api/orders', { acceptTerms: true, eventId, tierId: tiers.Basic, quantity: 99, name: 'X Y', email: 'x@y.co' });
  assert.equal(bad.status, 400);
  const o = await c.post('/api/orders', { acceptTerms: true, eventId, tierId: tiers.Basic, quantity: 2, name: 'Bola', email: 'bola@example.com' });
  assert.equal(o.status, 200); assert.ok(o.body.authorizationUrl.startsWith('https://checkout.paystack.com'));
  const init = paystackLog.init.at(-1);
  assert.equal(init.amount, 5000 * 2 * 100); assert.equal(init.currency, 'NGN'); assert.match(init.callback_url, /\/pay\/return$/);
  // capacity is 3, 2 are held -> asking for 2 more must fail while the hold lasts
  const over = await c.post('/api/orders', { acceptTerms: true, eventId, tierId: tiers.Basic, quantity: 2, name: 'Cee Dee', email: 'c@d.co' });
  assert.equal(over.status, 409); assert.match(over.body.error, /Only 1/);
  // unpaid -> verify says not yet
  paystackLog.verifyStatus = 'abandoned';
  assert.equal((await c.post(`/api/orders/${o.body.reference}/verify`)).status, 402);
  paystackLog.verifyStatus = 'success';
  const v = await c.post(`/api/orders/${o.body.reference}/verify`);
  assert.equal(v.status, 200); assert.equal(v.body.tickets.length, 2);
  const v2 = await c.post(`/api/orders/${o.body.reference}/verify`);
  assert.deepEqual(v2.body.tickets.map(t => t.code).sort(), v.body.tickets.map(t => t.code).sort()); // idempotent
  assert.equal((await c.post('/api/orders/not-a-ref/verify')).status, 404);
  const last = await c.post('/api/orders', { acceptTerms: true, eventId, tierId: tiers.Basic, quantity: 1, name: 'Dee Ola', email: 'd@o.co' });
  assert.equal(last.status, 200);
  const soldOut = await c.post('/api/orders', { acceptTerms: true, eventId, tierId: tiers.Basic, quantity: 1, name: 'Eve Ade', email: 'e@a.co' });
  assert.equal(soldOut.status, 409); assert.match(soldOut.body.error, /sold out/);
});

test('amount mismatch is rejected and never issues tickets', async () => {
  const c = new Client();
  const o = await c.post('/api/orders', { acceptTerms: true, eventId, tierId: tiers.VIP, quantity: 1, name: 'Fola Ade', email: 'f@a.co' });
  paystackLog.verifyAmountDelta = -100;
  const v = await c.post(`/api/orders/${o.body.reference}/verify`);
  paystackLog.verifyAmountDelta = 0;
  assert.equal(v.status, 402);
  assert.equal(await srv.cols.tickets.countDocuments({ orderRef: o.body.reference }), 0);
});

test('Paystack webhook: bad signature rejected, valid one fulfils once', async () => {
  const c = new Client();
  const o = await c.post('/api/orders', { acceptTerms: true, eventId, tierId: tiers.VIP, quantity: 1, name: 'Gbenga Ade', email: 'g@a.co' });
  const payload = JSON.stringify({ event: 'charge.success', data: { status: 'success', reference: o.body.reference, amount: 20000 * 100, currency: 'NGN' } });
  const post = sig => fetch(base + '/api/webhooks/paystack', { method: 'POST', headers: { 'content-type': 'application/json', 'x-paystack-signature': sig }, body: payload });
  assert.equal((await post('0'.repeat(128))).status, 401);
  assert.equal((await post('')).status, 401);
  const sig = crypto.createHmac('sha512', SECRET).update(payload).digest('hex');
  assert.equal((await post(sig)).status, 200);
  assert.equal((await post(sig)).status, 200);
  assert.equal(await srv.cols.tickets.countDocuments({ orderRef: o.body.reference }), 1);
});

test('expired holds are released, and late payment after sell-out is flagged for refund', async () => {
  const c = new Client();
  const e2 = (await host.post('/api/host/events', eventBody({ title: 'Tiny Event', tiers: [{ name: 'Only', price: 1000, capacity: 1 }] }))).body.id;
  const tid = (await host.get('/api/host/events/' + e2)).body.tiers[0].id;
  const o1 = await c.post('/api/orders', { acceptTerms: true, eventId: e2, tierId: tid, quantity: 1, name: 'First One', email: 'one@a.co' });
  await srv.cols.orders.updateOne({ ref: o1.body.reference }, { $set: { holdUntil: new Date(Date.now() - 1000) } });
  await srv.core.sweepHolds();
  assert.equal((await srv.cols.tiers.findOne({ id: tid })).sold, 0);
  const o2 = await c.post('/api/orders', { acceptTerms: true, eventId: e2, tierId: tid, quantity: 1, name: 'Second One', email: 'two@a.co' });
  assert.equal(o2.status, 200);
  paystackLog.verifyStatus = 'success';
  const late = await c.post(`/api/orders/${o1.body.reference}/verify`);
  assert.equal(late.status, 409);
  assert.equal((await srv.cols.orders.findOne({ ref: o1.body.reference })).status, 'refund_needed');
  assert.equal((await srv.cols.tiers.findOne({ id: tid })).sold, 1);
});

test('check-in: valid once, then used; other events and unknown codes rejected; non-owners blocked', async () => {
  const c = new Client();
  const bought = await c.post('/api/orders', { acceptTerms: true, eventId, tierId: tiers.Free, quantity: 1, name: 'Hauwa Musa', email: 'h@m.co' });
  const code = bought.body.tickets[0].code;
  const s1 = await host.post(`/api/host/events/${eventId}/scan`, { code });
  assert.equal(s1.body.status, 'valid'); assert.equal(s1.body.ticket.tierName, 'Free');
  const s2 = await host.post(`/api/host/events/${eventId}/scan`, { code: code.toLowerCase() });
  assert.equal(s2.body.status, 'used');
  assert.equal((await host.post(`/api/host/events/${eventId}/scan`, { code: 'SWP-0000000000000000' })).body.status, 'invalid');
  const other = new Client(); await other.post('/api/auth/signup', { acceptTerms: true, name: 'Mallory', email: 'mal@example.com', password: PW }); await other.post('/api/auth/accept-terms', { organiser: LEGAL.organiser });
  for (const [m, p, b] of [['get', `/api/host/events/${eventId}`], ['get', `/api/host/events/${eventId}/dashboard`], ['get', `/api/host/events/${eventId}/attendees`], ['get', `/api/host/events/${eventId}/attendees.csv`], ['post', `/api/host/events/${eventId}/scan`, { code }], ['put', `/api/host/tiers/${tiers.VIP}`, { name: 'Hax', price: 1, capacity: 5 }], ['del', `/api/host/tiers/${tiers.VIP}`], ['del', `/api/host/events/${eventId}`], ['post', `/api/host/events/${eventId}/status`, { status: 'draft' }]]) {
    const r = await other[m](p, b);
    assert.equal(r.status, 404, `${m} ${p} -> ${r.status}`);
  }
  assert.equal((await c.post(`/api/host/events/${eventId}/scan`, { code })).status, 401);
});

test('dashboard, attendees search and CSV (with formula-injection protection)', async () => {
  const evil = await new Client().post('/api/orders', { acceptTerms: true, eventId, tierId: tiers.Free, quantity: 1, name: '=HYPERLINK("http://x")', email: 'evil@example.com' });
  assert.equal(evil.status, 200);
  const d = (await host.get(`/api/host/events/${eventId}/dashboard`)).body;
  assert.ok(d.totals.ticketsSold >= 5); assert.ok(d.totals.revenue >= 10000); assert.equal(d.salesByDay.length, 30);
  assert.equal(d.tiers.length, 3); assert.equal(d.tiers.find(t => t.name === 'Basic').revenue, 10000);
  assert.ok(d.views >= 1);
  const a = (await host.get(`/api/host/events/${eventId}/attendees?q=hauwa`)).body;
  assert.equal(a.total, 1);
  const csv = await host.get(`/api/host/events/${eventId}/attendees.csv`);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.match(csv.headers.get('content-disposition'), /attachment/);
  assert.ok(csv.body.includes(`"'=HYPERLINK(""http://x"")"`) || csv.body.includes("'=HYPERLINK"), 'formula neutralised');
  const ov = (await host.get('/api/host/events')).body;
  assert.ok(ov.events.length >= 2); assert.ok(ov.totals.ticketsSold >= 5); assert.equal(ov.salesByDay.length, 30);
});

test('delete is blocked once tickets exist; image upload validates real file type', async () => {
  assert.equal((await host.del('/api/host/events/' + eventId)).status, 409);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
  const ok = await host.post('/api/host/images', { data: 'data:image/png;base64,' + png.toString('base64') });
  assert.equal(ok.status, 201);
  const served = await fetch(base + ok.body.url);
  assert.equal(served.status, 200); assert.equal(served.headers.get('content-type'), 'image/png'); assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  const fake = await host.post('/api/host/images', { data: 'data:image/png;base64,' + Buffer.from('<svg onload=alert(1)>'.repeat(20)).toString('base64') });
  assert.equal(fake.status, 400);
  const svg = await host.post('/api/host/images', { data: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' });
  assert.equal(svg.status, 400);
  const e = await host.post('/api/host/events', eventBody({ title: 'With Image', imageId: ok.body.id }));
  assert.equal(e.status, 201);
  const mallory = new Client(); await mallory.post('/api/auth/signup', { acceptTerms: true, name: 'Eve Evil', email: 'eve@example.com', password: PW }); await mallory.post('/api/auth/accept-terms', { organiser: LEGAL.organiser });
  assert.equal((await mallory.post('/api/host/events', eventBody({ imageId: ok.body.id, tiers: [{ name: 'Free', price: 0, capacity: 5 }] }))).status, 400); // can't attach someone else's image
  assert.equal((await new Client().get('/api/events/' + e.body.id)).body.imageUrl, ok.body.url);
});

test('share link serves preview tags with escaped content and sends people to the website', async () => {
  await host.put('/api/host/events/' + eventId, { ...eventBody(), title: 'Tom & "Jerry" <script>x</script>' });
  const r = await fetch(base + '/e/' + eventId); const html = await r.text();
  assert.equal(r.status, 200); assert.ok(html.includes('og:title')); assert.ok(!html.includes('<script>x</script>')); assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes(`http-equiv="refresh" content="0;url=${base}/event/${eventId}"`), 'redirects humans to the React app');
  assert.ok(!/<script/i.test(html.replace('&lt;script&gt;', '')), 'no inline script, so the strict API CSP holds');
  const missing = await fetch(base + '/e/zzzz'); assert.equal(missing.status, 404);
  assert.equal((await fetch(base + '/pay/return?reference=x')).status, 404, 'the payment return page now lives in the React app');
});
