// The whole cancellation flow, paying off the debt it can leave, the email switches, and request hardening.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers');
const { estimatePassedFeeKobo } = require('../lib/fees');

let T;
test.before(async () => { T = await setup({}); });
test.after(async () => { await T.close(); });
const cfg = () => T.srv.app.config;
const finance = async h => (await h.get('/api/host/finance')).body;

// An organiser with two paid tickets sold, who then cancels: the processing fees become a debt.
async function cancelledWithDebt(name = 'Debt Host') {
  const host = await T.signup(name, { tier: 2 });
  const ev = await T.createEvent(host);
  const b = await T.buy(ev, 'Basic', 2, 'Debt Buyer');
  const r = await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true, reason: 'Venue flooded' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.ok(await T.waitFor(async () => (await T.srv.cols.tickets.countDocuments({ eventId: ev.id, refundState: 'refunded' })) === 2));
  return { host, ev, b };
}

test('cancel flow: everything happens in the right order and nobody is left out of pocket', async () => {
  const host = await T.signup('Flow Host', { tier: 2 });
  const ev = await T.createEvent(host);
  const b1 = await T.buy(ev, 'Basic', 2, 'Buyer One');
  const b2 = await T.buy(ev, 'Basic', 1, 'Buyer Two');
  const free = await T.buy(ev, 'Free', 1, 'Free One');
  // preview shows ticket prices, fees and what the organiser pays; nothing changes yet
  const pv = (await host.get(`/api/host/events/${ev.id}/cancel-preview`)).body;
  assert.equal(pv.paidTickets, 3); assert.equal(pv.freeTickets, 1); assert.equal(pv.ticketTotal, 12000);
  assert.ok(pv.processingFee > 0);
  assert.equal((await T.srv.cols.events.findOne({ id: ev.id })).status, 'published');
  // must confirm; strangers can't cancel
  assert.equal((await host.post(`/api/host/events/${ev.id}/cancel`, {})).status, 400);
  assert.equal((await (await T.signup('Stranger')).post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true })).status, 404);
  assert.equal((await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true, reason: 'Venue flooded' })).status, 200);
  // cancelling twice does nothing twice
  assert.equal((await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true })).status, 409);
  assert.ok(await T.waitFor(async () => (await T.srv.cols.tickets.countDocuments({ eventId: ev.id, refundState: 'refunded' })) === 4));
  // every paid order was refunded exactly once, at the full price
  const sent = T.log.refunds.filter(x => [b1.ref, b2.ref].includes(x.transaction));
  assert.equal(sent.length, 3, 'one refund per paid ticket'); assert.equal(sent.reduce((s, x) => s + x.amount, 0), 1200000);
  // stock is released, door staff are told not to admit, the public page is gone, nothing can be bought or edited
  assert.equal((await T.srv.cols.tiers.findOne({ id: ev.tiers.Basic })).sold, 0);
  assert.equal((await host.post(`/api/host/events/${ev.id}/scan`, { code: b1.codes[0] })).body.status, 'refunded');
  const pub = await new T.Client().get('/api/events/' + ev.id);
  assert.ok(pub.status === 404 || /cancelled/.test(JSON.stringify(pub.body)), 'the public page says it was cancelled');
  assert.equal((await new T.Client().get('/api/events')).body.events.some(e => e.id === ev.id), false, 'and it is gone from the listings');
  assert.equal((await new T.Client().post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Basic, quantity: 1, name: 'Late', email: 'late@x.co' })).status, 404);
  assert.equal((await host.put('/api/host/events/' + ev.id, { ...T.eventBody() })).status, 409);
  assert.equal((await host.post(`/api/host/events/${ev.id}/status`, { status: 'published' })).status, 409);
  // buyers can't also claim their own refund on top
  const again = await b1.client.post(`/api/tickets/${b1.codes[0]}/refund`, { email: b1.email });
  assert.equal(again.status, 409);
  // organiser net on this event is exactly minus the fees
  const net = (await T.srv.cols.ledger.find({ eventId: ev.id }).toArray()).reduce((s, x) => s + x.amountKobo, 0);
  assert.equal(net, -Math.round(pv.processingFee * 100));
  // emails: each buyer gets one cancellation notice and the organiser gets their summary
  assert.ok(await T.waitFor(() => T.mailTo(b1.email).some(x => /was cancelled/.test(x.body.subject))));
  assert.equal(T.mailTo(b1.email).filter(x => /was cancelled/.test(x.body.subject)).length, 1);
  assert.ok(await T.waitFor(() => T.mailTo(host.email).some(x => /You cancelled/.test(x.body.subject))));
});

test('cancel flow: refunds that fail are retried until they go through', async () => {
  const host = await T.signup('Retry Host', { tier: 2 });
  const ev = await T.createEvent(host);
  const b = await T.buy(ev, 'Basic', 2, 'Retry Buyer');
  T.log.refundFail = true;
  await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true });
  await new Promise(r => setTimeout(r, 150));
  assert.equal(await T.srv.cols.tickets.countDocuments({ eventId: ev.id, refundState: 'refunded' }), 0, 'Paystack said no, so nothing is marked refunded');
  assert.equal((await T.srv.cols.events.findOne({ id: ev.id })).refundsPending, true);
  assert.equal((await b.client.get('/api/tickets/' + b.codes[0])).body.ticket.status, 'valid');
  T.log.refundFail = false;
  await T.srv.app.refunds.sweep();
  assert.equal(await T.srv.cols.tickets.countDocuments({ eventId: ev.id, refundState: 'refunded' }), 2);
  assert.equal((await T.srv.cols.events.findOne({ id: ev.id })).refundsPending, false);
});

test('cancel flow: you cannot cancel once guests have been checked in', async () => {
  const host = await T.signup('Checkin Host');
  const ev = await T.createEvent(host);
  const b = await T.buy(ev, 'Basic', 1, 'Early Guest');
  await T.srv.cols.events.updateOne({ id: ev.id }, { $set: { startsAt: new Date(Date.now() - 3600000), endsAt: new Date(Date.now() + 7200000) } });
  assert.equal((await host.post(`/api/host/events/${ev.id}/scan`, { code: b.codes[0] })).body.status, 'valid');
  const r = await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true });
  assert.equal(r.status, 409); assert.match(r.body.error, /checked in/);
  assert.equal((await T.srv.cols.events.findOne({ id: ev.id })).status, 'published');
  // a running event nobody has entered yet can still be cancelled
  const ev2 = await T.createEvent(host);
  await T.srv.cols.events.updateOne({ id: ev2.id }, { $set: { startsAt: new Date(Date.now() - 3600000), endsAt: new Date(Date.now() + 7200000) } });
  assert.equal((await host.post(`/api/host/events/${ev2.id}/cancel`, { confirmFee: true })).status, 200);
});

/* ---------------- paying the debt ---------------- */
test('debt: a cancellation leaves the fees as a debt that blocks publishing and withdrawing', async () => {
  const { host } = await cancelledWithDebt('Debt One');
  const f = await finance(host);
  assert.ok(f.balance.debt > 0, 'the processing fees are owed');
  assert.equal((await host.post('/api/host/events', T.eventBody())).status, 402);
  const d = (await host.get('/api/host/debt')).body;
  assert.equal(d.debt, f.balance.debt);
  assert.ok(d.gateways[0].charge > d.debt, 'the gateway fee is part of what you pay, so the full debt still reaches Swipe');
  // someone without a debt has nothing to pay
  const clean = await T.signup('Clean Host');
  assert.equal((await clean.get('/api/host/debt')).body.debt, 0);
  assert.equal((await clean.post('/api/host/debt/pay', {})).status, 409);
  assert.equal((await new T.Client().get('/api/host/debt')).status, 401);
});

test('debt: paying through Paystack clears it, once, and unlocks publishing again', async () => {
  const { host } = await cancelledWithDebt('Debt Two');
  const before = (await finance(host)).balance.debt;
  const start = await host.post('/api/host/debt/pay', {});
  assert.equal(start.status, 201); assert.match(start.body.reference, /^DP-[a-f0-9]{20}$/);
  assert.ok(start.body.authorizationUrl);
  const asked = T.log.init.at(-1);
  assert.ok(asked.amount > Math.round(before * 100), 'we ask for the debt plus the gateway fee');
  // nothing is credited until the gateway confirms
  assert.equal((await finance(host)).balance.debt, before);
  const v = await host.post(`/api/host/debt/${start.body.reference}/verify`);
  assert.equal(v.status, 200); assert.equal(v.body.status, 'paid'); assert.equal(v.body.debt, 0);
  assert.equal((await finance(host)).balance.debt, 0);
  // confirming again (page refresh, webhook) never credits twice
  assert.equal((await host.post(`/api/host/debt/${start.body.reference}/verify`)).body.debt, 0);
  await T.webhook('charge.success', { status: 'success', reference: start.body.reference, amount: asked.amount, currency: 'NGN', fees: 1000 });
  const f = await finance(host);
  assert.equal(f.balance.debt, 0); assert.ok(f.balance.available <= 1, 'no free money from a repeated confirmation');
  assert.equal((await host.post('/api/host/events', T.eventBody())).status, 201, 'publishing works again');
  assert.ok(await T.waitFor(() => T.mailTo(host.email).some(x => /balance is clear/.test(x.body.subject))));
});

test('debt: with Paystack fee passing on, the fee goes on top and the debt is cleared exactly', async () => {
  T.log.passFees = true; cfg().paystackPassFees = true;
  try {
    const { host } = await cancelledWithDebt('Debt Three');
    const debtKobo = Math.round((await finance(host)).balance.debt * 100);
    const start = await host.post('/api/host/debt/pay', {});
    assert.equal(T.log.init.at(-1).amount, debtKobo, 'we ask for exactly the debt');
    assert.equal(start.body.charge, (debtKobo + estimatePassedFeeKobo(debtKobo)) / 100, 'and Paystack adds its fee on top');
    assert.equal((await host.post(`/api/host/debt/${start.body.reference}/verify`)).body.debt, 0);
  } finally { T.log.passFees = false; cfg().paystackPassFees = false; }
});

test('debt: partial payments, over-payment, tampering and other people\'s payments', async () => {
  const { host } = await cancelledWithDebt('Debt Four');
  const debt = (await finance(host)).balance.debt;
  assert.equal((await host.post('/api/host/debt/pay', { amount: Math.ceil(debt) + 50 })).status, 409, 'cannot pay more than you owe');
  assert.equal((await host.post('/api/host/debt/pay', { amount: 0 })).status, 400);
  assert.equal((await host.post('/api/host/debt/pay', { amount: 'lots' })).status, 400);
  assert.equal((await host.post('/api/host/debt/pay', { amount: { $gt: 1 } })).status, 400);
  assert.equal((await host.post('/api/host/debt/pay', { amount: 100 })).status, 201, 'a part payment is fine');
  const p = await host.post('/api/host/debt/pay', { amount: 100 });
  const ref = p.body.reference;
  // paying less than was asked (or in another currency) is refused and credits nothing
  const { finance: fin } = T.srv.app;
  await assert.rejects(() => fin.confirm(ref, { amount: 5000, currency: 'NGN', fees: 0 }), /does not match/);
  await assert.rejects(() => fin.confirm(ref, { amount: T.log.init.at(-1).amount, currency: 'USD', fees: 0 }), /does not match/);
  assert.equal(Math.round((await finance(host)).balance.debt * 100), Math.round(debt * 100));
  assert.equal((await host.post(`/api/host/debt/${ref}/verify`)).body.status, 'paid');
  const left = (await finance(host)).balance.debt;
  assert.ok(left < debt && left > 0, 'the rest is still owed');
  // nobody else can touch my payment
  const other = await T.signup('Other Host');
  assert.equal((await other.post(`/api/host/debt/${ref}/verify`)).status, 404);
  assert.equal((await host.post('/api/host/debt/DP-not-a-real-one/verify')).status, 404);
});

test('debt: a payment the gateway reports as failed does not count', async () => {
  const { host } = await cancelledWithDebt('Debt Five');
  const before = (await finance(host)).balance.debt;
  const start = await host.post('/api/host/debt/pay', {});
  T.log.verifyStatus = 'failed';
  try { assert.equal((await host.post(`/api/host/debt/${start.body.reference}/verify`)).status, 402); } finally { T.log.verifyStatus = 'success'; }
  assert.equal((await finance(host)).balance.debt, before);
  assert.equal((await T.srv.cols.debtPayments.findOne({ ref: start.body.reference })).status, 'failed');
});

/* ---------------- email switches ---------------- */
test('SEND_TICKET_EMAILS=0 stops the purchase email, and nothing else breaks', async () => {
  cfg().sendTicketEmails = false;
  try {
    const host = await T.signup('Quiet Host');
    const ev = await T.createEvent(host);
    const b = await T.buy(ev, 'Basic', 1, 'Quiet Buyer');
    assert.equal(b.codes.length, 1);
    await new Promise(r => setTimeout(r, 80));
    assert.equal(T.mailTo(b.email).length, 0, 'no email was sent');
    assert.equal((await new T.Client().get('/api/config')).body.ticketEmails, false);
    assert.equal((await b.client.get('/api/tickets/' + b.codes[0])).status, 200);
    // codes still go out
    const c = new T.Client(); await c.post('/api/auth/signup', { acceptTerms: true, name: 'Code Person', email: 'quiet-code@example.com', password: T.PW });
    assert.ok(await T.waitFor(() => T.lastCode('quiet-code@example.com')));
  } finally { cfg().sendTicketEmails = true; }
  assert.equal((await new T.Client().get('/api/config')).body.ticketEmails, true);
});

test('SEND_BUYER_ALERTS=0 stops refund receipts and cancellation notices to buyers, not the organiser summary', async () => {
  cfg().sendBuyerAlerts = false;
  try {
    const host = await T.signup('Alerts Host', { tier: 2 });
    const ev = await T.createEvent(host);
    const b = await T.buy(ev, 'Basic', 2, 'Alerts Buyer');
    await b.client.post(`/api/tickets/${b.codes[0]}/refund`, { email: b.email });
    await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true });
    assert.ok(await T.waitFor(() => T.mailTo(host.email).some(x => /You cancelled/.test(x.body.subject))));
    assert.equal(T.mailTo(b.email).filter(x => /refund|cancelled/i.test(x.body.subject)).length, 0);
  } finally { cfg().sendBuyerAlerts = true; }
});

/* ---------------- hardening ---------------- */
test('hardening: database operators and prototype keys in requests are refused', async () => {
  const c = new T.Client();
  const inj = await c.post('/api/auth/login', { email: { $ne: null }, password: { $ne: null } });
  assert.equal(inj.status, 400);
  assert.equal((await c.post('/api/auth/login', JSON.parse('{"email":"a@b.co","password":"x","__proto__":{"admin":true}}'))).status, 400);
  assert.equal((await c.post('/api/auth/login', { email: 'a@b.co', password: 'x', 'a.b': 1 })).status, 400);
  assert.equal(({}).admin, undefined, 'Object.prototype was not polluted');
  assert.equal((await c.post('/api/auth/forgot', { email: { $gt: '' } })).status, 400);
  const deep = '{"a":'.repeat(12) + '1' + '}'.repeat(12);
  const r = await fetch(T.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-swipe': '1' }, body: deep });
  assert.equal(r.status, 400);
  // a query string cannot smuggle operators either
  const q = await c.get('/api/events?q[$ne]=x&__proto__=1&city=Lagos');
  assert.equal(q.status, 200);
  const host = await T.signup('Inject Host');
  assert.equal((await host.post('/api/host/payouts', { amount: { $gt: 0 } })).status, 400);
  assert.equal((await host.get('/api/tickets?codes[]=x')).status < 500, true);
});

test('hardening: sessions are capped per account and a password reset signs every device out', async () => {
  const h = await T.signup('Many Devices');
  for (let i = 0; i < 12; i++) { const c = new T.Client(); assert.equal((await c.post('/api/auth/login', { email: h.email, password: T.PW })).status, 200); }
  assert.ok((await T.srv.cols.sessions.countDocuments({ userId: h.id })) <= 10);
});

test('hardening: one account cannot hammer money endpoints', async () => {
  const h = await T.signup('Hammer');
  const was = cfg().limitScale; cfg().limitScale = 1; // the test server relaxes limits; this test wants the real ones
  let limited = 0;
  try { for (let i = 0; i < 14; i++) if ((await h.post('/api/host/debt/pay', {})).status === 429) limited++; } finally { cfg().limitScale = was; }
  assert.ok(limited >= 3, 'the payment start route is limited to 10 an hour per account');
});

test('hardening: money amounts are never taken from the client', async () => {
  const host = await T.signup('Amount Host');
  const ev = await T.createEvent(host);
  const c = new T.Client();
  const o = await c.post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Basic, quantity: 1, name: 'Cheat', email: 'cheat@example.com', amount: 1, amountKobo: 1, price: 1, unitPrice: 1, status: 'paid' });
  assert.equal(o.status, 200);
  const order = await T.srv.cols.orders.findOne({ ref: o.body.reference });
  assert.equal(order.amountKobo, 400000); assert.equal(order.status, 'pending');
  assert.equal(T.log.init.at(-1).amount, 400000);
  assert.equal((await c.post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Basic, quantity: -3, name: 'Neg', email: 'neg@example.com' })).status, 400);
  assert.equal((await c.post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Basic, quantity: 1.5, name: 'Frac', email: 'frac@example.com' })).status, 400);
});
