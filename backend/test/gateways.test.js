// Two payment gateways (Paystack + Interswitch) and the KYC selfie liveness check.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers');

let T;
const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 7)]).toString('base64');
before(async () => { T = await setup({ appUrl: 'https://swipe.test' }); });
after(async () => { await T.close(); });

const order = (ev, gateway, qty = 1, tier = 'Basic') => new T.Client().post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers[tier], quantity: qty, name: 'Ada Obi', email: 'ada@example.com', ...(gateway ? { gateway } : {}) });

test('config lists the gateways that are set up; Paystack stays the default', async () => {
  const cfg = (await new T.Client().get('/api/config')).body;
  assert.deepEqual(cfg.gateways, [{ id: 'paystack', label: 'Paystack' }, { id: 'interswitch', label: 'Interswitch' }]);
  assert.equal(cfg.paystackEnabled, true);
  const host = await T.signup('Gw Host'); const ev = await T.createEvent(host);
  const o = await order(ev); // no choice made
  assert.equal(o.status, 200); assert.equal(o.body.gateway, 'paystack'); assert.ok(o.body.authorizationUrl.startsWith('https://checkout.paystack.com'));
  assert.equal((await T.srv.cols.orders.findOne({ ref: o.body.reference })).gateway, 'paystack');
});

test('an unknown or unavailable payment method is refused', async () => {
  const host = await T.signup('Gw Host2'); const ev = await T.createEvent(host);
  assert.equal((await order(ev, 'stripe')).status, 400);
  assert.equal((await order(ev, { x: 1 })).status, 400);
  // free tickets ignore the gateway entirely
  const free = await order(ev, 'interswitch', 1, 'Free'); assert.equal(free.status, 200); assert.ok(free.body.tickets);
  assert.equal((await T.srv.cols.orders.findOne({ ref: (await T.srv.cols.tickets.findOne({ code: free.body.tickets[0].code })).orderRef })).gateway, null);
});

test('Interswitch checkout returns a form for the browser to POST, with the amount in kobo', async () => {
  const host = await T.signup('Isw Host'); const ev = await T.createEvent(host);
  const o = await order(ev, 'interswitch', 2);
  assert.equal(o.status, 200, JSON.stringify(o.body));
  assert.equal(o.body.gateway, 'interswitch'); assert.equal(o.body.authorizationUrl, undefined);
  const f = o.body.form;
  assert.equal(f.method, 'POST'); assert.equal(f.action, 'https://newwebpay-sandbox.interswitchng.com/collections/w/pay');
  assert.equal(f.fields.merchant_code, 'MX_TEST'); assert.equal(f.fields.pay_item_id, 'PI_TEST');
  assert.equal(f.fields.amount, '800000'); assert.equal(f.fields.currency, '566'); assert.equal(f.fields.txn_ref, o.body.reference);
  assert.equal(f.fields.cust_email, 'ada@example.com');
  // the customer comes back to our API (a POST), not to the static website
  assert.equal(f.fields.site_redirect_url, 'https://swipe.test/api/pay/interswitch/return');
  const stored = await T.srv.cols.orders.findOne({ ref: o.body.reference });
  assert.equal(stored.gateway, 'interswitch'); assert.equal(stored.status, 'pending');
});

test('Interswitch return: requery, issue tickets, and bounce the browser to the website', async () => {
  const host = await T.signup('Isw Host2'); const ev = await T.createEvent(host);
  const o = await order(ev, 'interswitch', 2); const ref = o.body.reference;
  // the browser comes back BEFORE any payment exists: nothing is issued
  let r = await T.iswReturn({ txnref: ref, resp: '00', apprAmt: '800000' });
  assert.equal(r.status, 303); assert.equal(r.headers.get('location'), `https://swipe.test/pay/return?reference=${ref}`);
  assert.equal(await T.srv.cols.tickets.countDocuments({ orderRef: ref }), 0, 'a forged resp=00 must not issue tickets');
  const v0 = await new T.Client().post(`/api/orders/${ref}/verify`);
  assert.equal(v0.status, 402); assert.match(v0.body.error, /not received a payment/);
  // Interswitch confirms the payment
  T.log.iswPaid.set(ref, { code: '00', amount: 800000, paymentId: 7788123 });
  r = await T.iswReturn({ txnref: ref });
  assert.equal(r.status, 303);
  assert.equal(await T.srv.cols.tickets.countDocuments({ orderRef: ref }), 2);
  const paid = await T.srv.cols.orders.findOne({ ref });
  assert.equal(paid.status, 'paid'); assert.equal(paid.gatewayPaymentId, '7788123');
  assert.equal(paid.feeKobo, 12000, 'fee falls back to the estimate (1.5% of ₦8,000)');
  const led = await T.srv.cols.ledger.findOne({ key: 'sale:' + ref }); assert.equal(led.amountKobo, 800000 - 12000);
  const v = await new T.Client().post(`/api/orders/${ref}/verify`); assert.equal(v.status, 200); assert.equal(v.body.tickets.length, 2);
  // replays are harmless
  await T.iswReturn({ txnref: ref }); assert.equal(await T.srv.cols.tickets.countDocuments({ orderRef: ref }), 2);
});

test('Interswitch return: junk, other gateways and pending/declined/short payments', async () => {
  let r = await T.iswReturn({ txnref: '../../etc/passwd' }); assert.equal(r.status, 303); assert.equal(r.headers.get('location'), 'https://swipe.test/');
  r = await T.iswReturn({}); assert.equal(r.status, 303);
  const host = await T.signup('Isw Host3'); const ev = await T.createEvent(host);
  // a Paystack order can't be completed through the Interswitch endpoint
  const ps = await order(ev, 'paystack'); T.log.iswPaid.set(ps.body.reference, { code: '00', amount: 400000 });
  await T.iswReturn({ txnref: ps.body.reference });
  assert.equal(await T.srv.cols.tickets.countDocuments({ orderRef: ps.body.reference }), 0);
  const o = await order(ev, 'interswitch'); const ref = o.body.reference, verify = () => new T.Client().post(`/api/orders/${ref}/verify`);
  T.log.iswPaid.set(ref, { code: '09', amount: 400000 });
  let v = await verify(); assert.equal(v.status, 409); assert.match(v.body.error, /processing/i);
  T.log.iswPaid.set(ref, { code: 'Z6', amount: 400000 });
  v = await verify(); assert.equal(v.status, 402); assert.match(v.body.error, /not completed/);
  T.log.iswPaid.set(ref, { code: '51', amount: 400000 }); // insufficient funds
  assert.equal((await verify()).status, 402);
  T.log.iswPaid.set(ref, { code: '00', amount: 399900 }); // paid less than the price
  v = await verify(); assert.equal(v.status, 402); assert.match(v.body.error, /does not match/);
  assert.equal((await T.srv.cols.orders.findOne({ ref })).flag, 'amount_mismatch');
  assert.equal(await T.srv.cols.tickets.countDocuments({ orderRef: ref }), 0);
  T.log.iswPaid.set(ref, { code: '10', amount: 200000 }); // partial approval
  assert.equal((await verify()).status, 402);
  T.log.iswPaid.set(ref, { code: '00', amount: 400000 });
  assert.equal((await verify()).status, 200);
});

test('Interswitch webhook: signature required, only nudges a requery', async () => {
  const host = await T.signup('Isw Host4'); const ev = await T.createEvent(host);
  const o = await order(ev, 'interswitch'); const ref = o.body.reference;
  const bad = await T.iswWebhook('TRANSACTION.COMPLETED', { merchantReference: ref, amount: 400000 }, 'f'.repeat(128));
  assert.equal(bad.status, 401);
  assert.equal((await T.iswWebhook('TRANSACTION.COMPLETED', { merchantReference: ref }, 'nothex')).status, 401);
  const raw = await fetch(T.base + '/api/webhooks/interswitch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(raw.status, 401);
  // a correctly signed webhook that claims success, while Interswitch itself has no payment: nothing is issued
  let w = await T.iswWebhook('TRANSACTION.COMPLETED', { merchantReference: ref, amount: 400000, responseCode: '00' });
  assert.equal(w.status, 200); assert.equal(await w.text(), '', 'Interswitch wants a bare 200');
  await T.waitFor(async () => false, 150);
  assert.equal(await T.srv.cols.tickets.countDocuments({ orderRef: ref }), 0);
  // now it is really paid
  T.log.iswPaid.set(ref, { code: '00', amount: 400000, paymentId: 99100 });
  w = await T.iswWebhook('TRANSACTION.COMPLETED', { merchantReference: ref, paymentId: 99100, amount: 400000, responseCode: '00' });
  assert.equal(w.status, 200);
  assert.ok(await T.waitFor(async () => (await T.srv.cols.tickets.countDocuments({ orderRef: ref })) === 1));
  // other events are ignored
  const o2 = await order(ev, 'interswitch'); T.log.iswPaid.set(o2.body.reference, { code: '00', amount: 400000 });
  await T.iswWebhook('TRANSACTION.CREATED', { merchantReference: o2.body.reference });
  await T.waitFor(async () => false, 150);
  assert.equal(await T.srv.cols.tickets.countDocuments({ orderRef: o2.body.reference }), 0);
});

async function paidInterswitch(ev, qty = 1) {
  const o = await order(ev, 'interswitch', qty); const ref = o.body.reference;
  T.log.iswPaid.set(ref, { code: '00', amount: 400000 * qty, paymentId: 5550000 + qty });
  await T.iswReturn({ txnref: ref });
  const tickets = await T.srv.cols.tickets.find({ orderRef: ref }).toArray();
  return { ref, codes: tickets.map(t => t.code) };
}

test('refunds go to the gateway the order was paid with (Interswitch API)', async () => {
  const host = await T.signup('Isw Refund Host'); const ev = await T.createEvent(host);
  const { ref, codes } = await paidInterswitch(ev);
  const n0 = T.log.refunds.length;
  const r = await new T.Client().post(`/api/tickets/${codes[0]}/refund`, { email: 'ada@example.com' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(T.log.refunds.length, n0, 'Paystack must not be called for an Interswitch order');
  assert.equal(T.log.iswRefunds.length, 1);
  const x = T.log.iswRefunds[0];
  assert.equal(x.parentPaymentId, '5550001'); assert.equal(x.refundType, 'PARTIAL'); assert.equal(x.refundReference, 'RF-' + codes[0]);
  assert.equal(x.refundAmount, r.body.refundAmount * 100); assert.match(x.auth, /^Bearer tok_/);
  const doc = await T.srv.cols.refunds.findOne({ ref: 'RF-' + codes[0] }); assert.equal(doc.status, 'pending');
  assert.equal((await T.srv.cols.tickets.findOne({ code: codes[0] })).refundState, 'refunded');
  assert.ok(ref);
});

test('without Interswitch refund credentials a refund is queued for an admin instead of failing', async () => {
  const M = await setup({ appUrl: 'https://swipe.test', adminEmails: [] }, { interswitch: { clientId: '', clientSecret: '' } });
  try {
    const host = await M.signup('Manual Host'); const ev = await M.createEvent(host);
    const place = async () => {
      const c = new M.Client(); const o = await c.post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Basic, quantity: 1, name: 'Ada Obi', email: 'ada@example.com', gateway: 'interswitch' });
      M.log.iswPaid.set(o.body.reference, { code: '00', amount: 400000, paymentId: 6100200 });
      await M.iswReturn({ txnref: o.body.reference });
      return { ref: o.body.reference, code: (await M.srv.cols.tickets.findOne({ orderRef: o.body.reference })).code };
    };
    const a = await place();
    const r = await new M.Client().post(`/api/tickets/${a.code}/refund`, { email: 'ada@example.com' });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.status, 'manual');
    assert.equal(M.log.iswRefunds.length, 0); assert.equal(M.log.refunds.length, 0);
    assert.equal((await M.srv.cols.tickets.findOne({ code: a.code })).refundState, 'refunded', 'the buyer is refunded in the app straight away');
    assert.ok((await M.srv.cols.ledger.findOne({ key: 'refund:' + a.code })), 'organiser balance is reduced');
    // the admin sees it with everything needed to find the payment in Quickteller Business
    const admin = await M.signup('Boss Admin', { role: 'admin' });
    const ov = (await admin.get('/api/admin/overview')).body; assert.equal(ov.refundsNeedingAttention, 1);
    const q = (await admin.get('/api/admin/refunds')).body;
    assert.equal(q.manualRefunds.length, 1); const m = q.manualRefunds[0];
    assert.equal(m.gateway, 'Interswitch'); assert.equal(m.paymentId, '6100200'); assert.equal(m.orderRef, a.ref); assert.equal(m.amount, 4000 - 60);
    assert.equal((await host.post('/api/admin/refunds/RF-x/done', {})).status, 404, 'organisers cannot reach it');
    assert.equal((await admin.post(`/api/admin/refunds/${encodeURIComponent(m.ref)}/done`, { note: 'QTB ref 123' })).status, 200);
    assert.equal((await admin.post(`/api/admin/refunds/${encodeURIComponent(m.ref)}/done`, {})).status, 409);
    assert.equal((await admin.get('/api/admin/overview')).body.refundsNeedingAttention, 0);
    assert.equal((await M.srv.cols.refunds.findOne({ ref: m.ref })).status, 'processed');
    // cancelling an event refunds every Interswitch buyer the same way
    const b = await place();
    const c = await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true }); assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.ok(await M.waitFor(async () => (await M.srv.cols.refunds.countDocuments({ status: 'manual' })) === 1));
    assert.equal(M.log.refunds.length, 0); assert.ok(b.ref);
  } finally { await M.close(); }
});

test('Interswitch off: it is hidden from the config and refused at checkout', async () => {
  const P = await setup({}, { interswitch: false });
  try {
    assert.deepEqual((await new P.Client().get('/api/config')).body.gateways, [{ id: 'paystack', label: 'Paystack' }]);
    const host = await P.signup('Only Paystack'); const ev = await P.createEvent(host);
    const r = await new P.Client().post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Basic, quantity: 1, name: 'Ada Obi', email: 'a@b.co', gateway: 'interswitch' });
    assert.equal(r.status, 400); assert.match(r.body.error, /isn’t available/);
    assert.equal((await P.iswWebhook('TRANSACTION.COMPLETED', {})).status, 401);
  } finally { await P.close(); }
});

test('CSP lets the browser post the checkout form to Interswitch only', async () => {
  const { CSP } = require('../lib/security');
  const fa = CSP.split('; ').find(d => d.startsWith('form-action'));
  assert.match(fa, /'self' https:\/\/newwebpay\.interswitchng\.com https:\/\/newwebpay-sandbox\.interswitchng\.com$/);
});

/* ---------------- KYC selfie liveness ---------------- */
const kycBody = (o = {}) => ({ legalName: 'Live Person Obi', dob: '1990-04-01', phone: '+2348012345678', idType: 'passport', idNumber: 'a1234567', addressLine: '5 Marina Road', city: 'Lagos', state: 'Lagos', idImage: PNG, ...o });
const challenge = async (c, ageMs = 60000) => {
  const r = await c.post('/api/host/kyc/challenge'); assert.equal(r.status, 200, JSON.stringify(r.body));
  await T.srv.cols.kycChallenges.updateOne({ id: r.body.challengeId }, { $set: { createdAt: new Date(Date.now() - ageMs) } });
  return r.body;
};
const evidence = (ch, o = {}) => ({ selfie: PNG, liveness: { challengeId: ch.challengeId, steps: ch.steps.map((id, i) => ({ id, ms: 2000 + i * 1500, frame: PNG })), ...o } });

test('selfie challenge: three random actions, different every time, auth required', async () => {
  assert.equal((await new T.Client().post('/api/host/kyc/challenge')).status, 401);
  const u = await T.signup('Challenge User');
  const seen = new Set(); let prev = '';
  for (let i = 0; i < 12; i++) {
    const ch = (await u.post('/api/host/kyc/challenge')).body;
    assert.equal(ch.steps.length, 3); assert.equal(new Set(ch.steps).size, 3);
    assert.ok(ch.steps.every(s => ['turn_left', 'turn_right', 'blink', 'open_mouth'].includes(s)));
    assert.notEqual(ch.steps.join(), prev, 'never the same sequence twice in a row'); prev = ch.steps.join(); seen.add(prev);
  }
  assert.ok(seen.size >= 4, 'sequences actually vary: ' + [...seen].join(' | '));
});

test('KYC needs a selfie and valid liveness evidence', async () => {
  const u = await T.signup('Live User');
  const post = b => u.post('/api/host/kyc', b);
  assert.equal((await post(kycBody())).status, 400, 'no selfie at all');
  const ch = await challenge(u);
  assert.equal((await post({ ...kycBody(), selfie: PNG })).status, 400, 'selfie without liveness');
  assert.equal((await post({ ...kycBody(), ...evidence(ch, { steps: [] }) })).status, 400, 'no steps');
  assert.equal((await post({ ...kycBody(), selfie: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', liveness: evidence(ch).liveness })).status, 400, 'selfie must be a real photo');
  assert.equal((await post({ ...kycBody(), ...evidence(ch, { steps: ch.steps.map((id, i) => ({ id, ms: 2000 + i * 1500, frame: 'nope' })) }) })).status, 400, 'frames must be photos');
  // a typo in another field must not burn the challenge
  assert.equal((await post({ ...kycBody({ phone: 'abc' }), ...evidence(ch) })).status, 400);
  assert.equal((await T.srv.cols.kycChallenges.findOne({ id: ch.challengeId })).usedAt, null);
  const ok = await post({ ...kycBody(), ...evidence(ch) });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const k = await T.srv.cols.kyc.findOne({ userId: u.id });
  assert.equal(k.liveness.steps.length, 3); assert.deepEqual(k.liveness.steps.map(s => s.id), ch.steps); assert.ok(k.selfieFileId);
  assert.equal(await T.srv.cols.kycFiles.countDocuments({ userId: u.id }), 5, 'ID + selfie + 3 frames');
  assert.equal((await u.post('/api/host/kyc/challenge')).status, 409, 'already pending');
});

test('liveness evidence is single-use and must match the challenge that was issued', async () => {
  const u = await T.signup('Replay User');
  const post = b => u.post('/api/host/kyc', b);
  const ch = await challenge(u);
  const wrongOrder = { ...evidence(ch), liveness: { challengeId: ch.challengeId, steps: [...ch.steps].reverse().map((id, i) => ({ id, ms: 2000 + i * 1500, frame: PNG })) } };
  let r = await post({ ...kycBody(), ...wrongOrder }); assert.equal(r.status, 400); assert.match(r.body.error, /start it again/i);
  r = await post({ ...kycBody(), ...evidence(ch) }); assert.equal(r.status, 400, 'a failed attempt burns the challenge'); assert.match(r.body.error, /expired or was already used/);
  const c2 = await challenge(u);
  const tooFast = { liveness: { challengeId: c2.challengeId, steps: c2.steps.map((id, i) => ({ id, ms: 1300 + i * 100, frame: PNG })) }, selfie: PNG };
  assert.equal((await post({ ...kycBody(), ...tooFast })).status, 400, 'actions can’t be done 100 ms apart');
  const c3 = await challenge(u);
  assert.equal((await post({ ...kycBody(), ...evidence(c3, { challengeId: 'deadbeef' }) })).status, 400, 'unknown challenge');
  const c4 = await challenge(u, 500); // issued half a second ago but claims a 5 s camera session
  assert.equal((await post({ ...kycBody(), ...evidence(c4) })).status, 400, 'timing must fit the time since we issued the challenge');
  const c5 = await challenge(u);
  await T.srv.cols.kycChallenges.updateOne({ id: c5.challengeId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await post({ ...kycBody(), ...evidence(c5) })).status, 400, 'expired');
  // someone else's challenge can't be used
  const other = await T.signup('Other User'); const co = await challenge(other);
  assert.equal((await post({ ...kycBody(), ...evidence(co) })).status, 400);
  const c6 = await challenge(u);
  assert.equal((await post({ ...kycBody(), ...evidence(c6) })).status, 201);
});

test('admins see the selfie and the per-action frames; nobody else does', async () => {
  const admin = await T.signup('Review Admin', { role: 'admin' });
  const u = await T.signup('Reviewed User'); const ch = await challenge(u);
  assert.equal((await u.post('/api/host/kyc', { ...kycBody(), ...evidence(ch) })).status, 201);
  const d = (await admin.get('/api/admin/kyc/' + u.id)).body;
  assert.equal(d.selfie, true); assert.deepEqual(d.liveness.steps.map(s => s.id), ch.steps); assert.ok(d.liveness.steps.every(s => s.ms >= 2000));
  const self = await admin.get(`/api/admin/kyc/${u.id}/selfie`); assert.equal(self.status, 200); assert.equal(self.headers.get('cache-control'), 'no-store');
  for (const i of [0, 1, 2]) assert.equal((await admin.get(`/api/admin/kyc/${u.id}/liveness/${i}`)).status, 200);
  assert.equal((await admin.get(`/api/admin/kyc/${u.id}/liveness/3`)).status, 404);
  assert.equal((await u.get(`/api/admin/kyc/${u.id}/selfie`)).status, 404);
  assert.equal((await new T.Client().get(`/api/admin/kyc/${u.id}/selfie`)).status, 404);
  assert.ok(!JSON.stringify((await u.get('/api/host/account')).body).includes('selfieFileId'), 'organisers never get file ids back');
  // rejected people try again with a fresh challenge and the old photos are removed
  assert.equal((await admin.post(`/api/admin/kyc/${u.id}/decision`, { decision: 'reject', reason: 'Face not clear' })).status, 200);
  const before = await T.srv.cols.kycFiles.countDocuments({ userId: u.id });
  const c2 = await challenge(u);
  assert.notEqual(c2.steps.join(), ch.steps.join());
  assert.equal((await u.post('/api/host/kyc', { ...kycBody(), ...evidence(c2) })).status, 201);
  assert.equal(await T.srv.cols.kycFiles.countDocuments({ userId: u.id }), before, 'old ID, selfie and frames were replaced, not piled up');
});

/* ---------------- static files the website needs ---------------- */
test('the one-server deployment serves fonts and the face-model weights with the right types', async () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swipe-dist-'));
  fs.mkdirSync(path.join(dir, 'assets')); fs.mkdirSync(path.join(dir, 'face-models'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>x</title>');
  fs.writeFileSync(path.join(dir, 'assets', 'syne-latin-wght-normal-BVsvWWA4.woff2'), Buffer.alloc(64, 1));
  fs.writeFileSync(path.join(dir, 'face-models', 'tiny_face_detector_model.bin'), Buffer.alloc(64, 2));
  fs.writeFileSync(path.join(dir, 'face-models', 'tiny_face_detector_model-weights_manifest.json'), '[]');
  const S = await setup({ frontendDist: dir });
  try {
    const font = await fetch(S.base + '/assets/syne-latin-wght-normal-BVsvWWA4.woff2');
    assert.equal(font.status, 200); assert.equal(font.headers.get('content-type'), 'font/woff2'); assert.match(font.headers.get('cache-control'), /immutable/);
    const bin = await fetch(S.base + '/face-models/tiny_face_detector_model.bin');
    assert.equal(bin.status, 200); assert.equal(bin.headers.get('content-type'), 'application/octet-stream');
    assert.equal((await fetch(S.base + '/face-models/tiny_face_detector_model-weights_manifest.json')).status, 200);
    // the page itself carries the policy that lets it use its own fonts, the camera, and post to Interswitch
    const page = await fetch(S.base + '/'); const csp = page.headers.get('content-security-policy');
    assert.match(csp, /font-src 'self'(;|$)/); assert.match(csp, /form-action 'self' https:\/\/newwebpay/); assert.doesNotMatch(csp, /data:font/);
    assert.match(page.headers.get('permissions-policy') || '', /camera=\(self\)/);
  } finally { await S.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
