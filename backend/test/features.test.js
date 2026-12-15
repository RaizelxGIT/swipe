// Email (Resend), one-time codes, refund deadlines per tier, event date limits, cross-device tickets,
// Paystack fee passing and admin announcements.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers');
const { createMailer } = require('../lib/mailer');
const { refundBreakdown, estimatePassedFeeKobo } = require('../lib/fees');
const { addMonths } = require('../lib/dates');

let T;
test.before(async () => { T = await setup({ paystackPassFees: false }); });
test.after(async () => { await T.close(); });
const code = e => T.lastCode(e);

/* ---------------- mailer ---------------- */
test('mailer: Resend payload, inline attachment, idempotency key, retries, batch fallback', async () => {
  const calls = [];
  let plan = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), headers: init.headers });
    const p = plan.shift() || { status: 200 };
    return { ok: p.status < 400, status: p.status, headers: { get: () => null }, json: async () => (p.status < 400 ? { id: 'x' } : { message: 'bad' }) };
  };
  const m = createMailer({ apiKey: 're_k', from: 'Swipe <a@b.co>', fetchImpl, wait: async () => {}, log: false });
  await m.send({ to: 'x@y.com', subject: 'Hi', html: '<p>hi</p>', text: 'hi', attachments: [{ filename: 'q.png', content: Buffer.from('abc'), contentId: 'qr-1' }], idempotencyKey: 'tickets-1' });
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].headers.Authorization, 'Bearer re_k');
  assert.equal(calls[0].headers['Idempotency-Key'], 'tickets-1');
  assert.deepEqual(calls[0].body.to, ['x@y.com']);
  assert.deepEqual(calls[0].body.attachments[0], { filename: 'q.png', content: Buffer.from('abc').toString('base64'), content_id: 'qr-1' });
  plan = [{ status: 429 }, { status: 503 }, { status: 200 }];
  calls.length = 0;
  await m.send({ to: 'x@y.com', subject: 'Retry', html: 'a', text: 'a' });
  assert.equal(calls.length, 3, 'retried twice then succeeded');
  // a 4xx inside a batch: fall back to one by one so one bad address doesn't block the rest
  plan = [{ status: 422 }, { status: 200 }, { status: 422 }, { status: 200 }];
  calls.length = 0;
  const r = await m.sendBatch([{ to: 'a@a.com', subject: 's', html: 'h', text: 't' }, { to: 'bad', subject: 's', html: 'h', text: 't' }, { to: 'c@c.com', subject: 's', html: 'h', text: 't' }]);
  assert.equal(calls[0].url, 'https://api.resend.com/emails/batch');
  assert.equal(r.sent + r.failed, 3);
  assert.ok(r.failed >= 1 && r.sent >= 1);
  const off = createMailer({ log: false });
  assert.equal(off.enabled, false);
  assert.equal((await off.send({ to: 'x@y.com', subject: 'n', html: 'h', text: 't' })).skipped, true);
});

/* ---------------- one-time codes ---------------- */
test('signup emails a code; the code verifies the email once and only once', async () => {
  const c = new T.Client(); const email = 'otp1@example.com';
  const r = await c.post('/api/auth/signup', { acceptTerms: true, name: 'Otp One', email, password: T.PW });
  assert.equal(r.status, 201); assert.equal(r.body.user.emailVerified, false);
  assert.ok(await T.waitFor(() => code(email)), 'a code was emailed');
  const good = code(email);
  const wrong = good === '000000' ? '111111' : '000000';
  assert.equal((await c.post('/api/auth/verify-email', { code: wrong })).status, 400);
  const ok = await c.post('/api/auth/verify-email', { code: good });
  assert.equal(ok.status, 200); assert.equal(ok.body.user.emailVerified, true);
  assert.equal((await c.get('/api/auth/me')).body.user.emailVerified, true);
  const again = new T.Client(); await again.post('/api/auth/login', { email, password: T.PW });
  assert.equal((await again.post('/api/auth/verify-email', { code: good })).status, 200, 'already verified: harmless');
});

test('codes lock after 5 wrong guesses, and resending is throttled', async () => {
  const c = new T.Client(); const email = 'otp2@example.com';
  await c.post('/api/auth/signup', { acceptTerms: true, name: 'Otp Two', email, password: T.PW });
  await T.waitFor(() => code(email));
  const good = code(email); const wrong = good === '123456' ? '654321' : '123456';
  for (let i = 0; i < 5; i++) assert.equal((await c.post('/api/auth/verify-email', { code: wrong })).status, 400);
  assert.equal((await c.post('/api/auth/verify-email', { code: good })).status, 400, 'locked even with the right code');
  const resend = await c.post('/api/auth/verify-email/send');
  assert.equal(resend.status, 429, 'a code was sent seconds ago');
});

test('forgot password: same answer for unknown emails, code resets the password, sessions end, alert is sent', async () => {
  const h = await T.signup('Forgetful');
  const before = T.log.mail.length;
  const unknown = await new T.Client().post('/api/auth/forgot', { email: 'nobody-here@example.com' });
  assert.equal(unknown.status, 200); assert.deepEqual(unknown.body, { ok: true });
  await new Promise(r => setTimeout(r, 50));
  assert.equal(T.log.mail.length, before, 'no email for an unknown address');
  const f = await new T.Client().post('/api/auth/forgot', { email: h.email });
  assert.equal(f.status, 200);
  const codeSent = await T.waitFor(() => T.mailTo(h.email).some(x => /reset/i.test(x.body.html) && /is your Swipe code/.test(x.body.subject)));
  assert.ok(codeSent);
  const c = [...T.mailTo(h.email)].reverse().find(x => /reset/i.test(x.body.html)).body.subject.slice(0, 6);
  const fresh = new T.Client();
  assert.equal((await fresh.post('/api/auth/reset', { email: h.email, code: c, password: 'short' })).status, 400, 'weak password does not burn the code');
  const bad = await fresh.post('/api/auth/reset', { email: h.email, code: c === '000000' ? '111111' : '000000', password: 'a-brand-new-phrase-1' });
  assert.equal(bad.status, 400);
  const ok = await fresh.post('/api/auth/reset', { email: h.email, code: c, password: 'a-brand-new-phrase-1' });
  assert.equal(ok.status, 200); assert.equal(ok.body.user.emailVerified, true);
  assert.equal((await h.get('/api/auth/me')).body.user, null, 'old session ended');
  assert.equal((await new T.Client().post('/api/auth/login', { email: h.email, password: T.PW })).status, 401);
  assert.equal((await new T.Client().post('/api/auth/login', { email: h.email, password: 'a-brand-new-phrase-1' })).status, 200);
  assert.equal((await fresh.post('/api/auth/reset', { email: h.email, code: c, password: 'another-new-phrase-2' })).status, 400, 'a code works once');
  assert.ok(await T.waitFor(() => T.mailTo(h.email).some(x => /password was changed/i.test(x.body.subject))));
});

/* ---------------- ticket emails ---------------- */
test('buyers are emailed their tickets (paid and free), once', async () => {
  const host = await T.signup('Mail Host');
  const ev = await T.createEvent(host);
  const b = await T.buy(ev, 'Basic', 2, 'Mail Buyer');
  assert.ok(await T.waitFor(() => T.mailTo(b.email).some(x => /Your tickets for/.test(x.body.subject))));
  const m = T.mailTo(b.email).find(x => /Your tickets for/.test(x.body.subject));
  for (const c of b.codes) assert.match(m.body.html, new RegExp(c));
  assert.match(m.body.html, /Receipt/);
  assert.equal(m.headers['Idempotency-Key'], 'tickets-' + b.ref);
  await b.client.post(`/api/orders/${b.ref}/verify`); // asking again must not email again
  await new Promise(r => setTimeout(r, 50));
  assert.equal(T.mailTo(b.email).filter(x => /Your tickets for/.test(x.body.subject)).length, 1);
  const free = await T.buy(ev, 'Free', 1, 'Free Buyer');
  assert.ok(await T.waitFor(() => T.mailTo(free.email).some(x => /Your ticket for/.test(x.body.subject))));
});

test('email failures never break checkout', async () => {
  const host = await T.signup('Fail Host');
  const ev = await T.createEvent(host);
  T.log.mailFail = { status: 500 };
  const b = await T.buy(ev, 'Basic', 1, 'Fail Buyer');
  assert.equal(b.codes.length, 1);
  T.log.mailFail = null;
});

/* ---------------- Paystack fee passing ---------------- */
test('fee passing: customer pays the fee on top, organiser keeps the full price, buyer refund excludes the fee', async () => {
  T.log.passFees = true;
  try {
    const host = await T.signup('Fee Host', { tier: 2 });
    const ev = await T.createEvent(host);
    const b = await T.buy(ev, 'Basic', 1, 'Fee Buyer');
    const order = await T.srv.cols.orders.findOne({ ref: b.ref });
    const fee = estimatePassedFeeKobo(400000);
    assert.equal(order.customerFeeKobo, fee); assert.equal(order.feeKobo, fee); assert.equal(order.paidKobo, 400000 + fee);
    const led = await T.srv.cols.ledger.findOne({ key: 'sale:' + b.ref });
    assert.equal(led.amountKobo, 400000, 'organiser receives the full ticket price');
    const t = (await b.client.get('/api/tickets/' + b.codes[0])).body;
    assert.equal(t.refund.refundAmount, 4000); assert.equal(t.refund.processingFee, fee / 100);
    const r = await b.client.post(`/api/tickets/${b.codes[0]}/refund`, { email: b.email });
    assert.equal(r.status, 200); assert.equal(r.body.refundAmount, 4000);
    assert.equal(T.log.refunds.at(-1).amount, 400000, 'Paystack is asked for the ticket price only');
    const entries = await T.srv.cols.ledger.find({ orderRef: b.ref }).toArray();
    assert.equal(entries.reduce((s, x) => s + x.amountKobo, 0), 0, 'organiser is whole after a buyer refund');
    const d = (await host.get(`/api/host/events/${ev.id}/dashboard`)).body;
    assert.equal(d.totals.revenue, 0);
  } finally { T.log.passFees = false; }
});

test('fee passing: if the organiser cancels, buyers get ticket price AND processing fee back, organiser pays the fee', async () => {
  T.log.passFees = true;
  try {
    const host = await T.signup('Cancel Fee Host', { tier: 2 });
    const ev = await T.createEvent(host);
    const b = await T.buy(ev, 'Basic', 2, 'Cancel Buyer');
    const fee = estimatePassedFeeKobo(800000);
    const pv = (await host.get(`/api/host/events/${ev.id}/cancel-preview`)).body;
    assert.equal(pv.ticketTotal, 8000); assert.equal(pv.feesRefunded, fee / 100); assert.equal(pv.refundTotal, (800000 + fee) / 100); assert.equal(pv.processingFee, fee / 100);
    assert.equal((await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true, reason: 'Venue flooded' })).status, 200);
    assert.ok(await T.waitFor(async () => (await T.srv.cols.tickets.countDocuments({ eventId: ev.id, refundState: 'refunded' })) === 2));
    const sent = T.log.refunds.filter(x => x.transaction === b.ref).reduce((s, x) => s + x.amount, 0);
    assert.equal(sent, 800000 + fee, 'the whole amount charged goes back');
    const net = (await T.srv.cols.ledger.find({ orderRef: b.ref }).toArray()).reduce((s, x) => s + x.amountKobo, 0);
    assert.equal(net, -fee, 'organiser carries the processing fee');
    assert.ok(await T.waitFor(() => T.mailTo(b.email).some(x => /was cancelled/.test(x.body.subject))), 'buyers are told');
  } finally { T.log.passFees = false; }
});

test('fee passing: webhook without requested_amount falls back to Paystack verify; underpaying is still refused', async () => {
  T.log.passFees = true;
  try {
    const host = await T.signup('Hook Host');
    const ev = await T.createEvent(host);
    const c = new T.Client();
    const o = await c.post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Basic, quantity: 1, name: 'Hook Buyer', email: 'hook@example.com' });
    const fee = estimatePassedFeeKobo(400000);
    await T.webhook('charge.success', { status: 'success', reference: o.body.reference, amount: 400000 + fee, currency: 'NGN', fees: fee });
    assert.ok(await T.waitFor(async () => (await T.srv.cols.orders.findOne({ ref: o.body.reference })).status === 'paid'));
    // a payment short of the ticket price is not accepted, fee or no fee
    const o2 = await c.post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Basic, quantity: 1, name: 'Short', email: 'short@example.com' });
    const { confirmPaid } = T.srv.core;
    await assert.rejects(() => confirmPaid(o2.body.reference, { amount: 390000, currency: 'NGN', fees: 0, requestedAmount: 390000 }), /does not match/);
    await assert.rejects(() => confirmPaid(o2.body.reference, { amount: 400000, currency: 'NGN', fees: 0, requestedAmount: 300000 }), /does not match/);
  } finally { T.log.passFees = false; }
});

test('fee passing off (or Interswitch): the old rules still hold', () => {
  const b = refundBreakdown({ unitKobo: 500000, orderAmountKobo: 1000000, orderFeeKobo: 30000, mode: 'buyer' });
  assert.equal(b.refundKobo, 485000);
  const o = refundBreakdown({ unitKobo: 500000, orderAmountKobo: 1000000, orderFeeKobo: 30000, mode: 'organizer' });
  assert.equal(o.refundKobo, 500000); assert.equal(o.organizerCostKobo, 15000);
});

test('checkout quote shows the fee only when fee passing is on', async () => {
  const host = await T.signup('Quote Host');
  const ev = await T.createEvent(host);
  const q = (await new T.Client().get(`/api/orders/quote?tierId=${ev.tiers.Basic}&quantity=2`)).body;
  assert.equal(q.fee, 0); assert.equal(q.total, 8000);
  T.srv.app.config.paystackPassFees = true;
  try {
    const q2 = (await new T.Client().get(`/api/orders/quote?tierId=${ev.tiers.Basic}&quantity=2&gateway=paystack`)).body;
    assert.equal(q2.feePassed, true); assert.equal(q2.fee, estimatePassedFeeKobo(800000) / 100); assert.equal(q2.total, 8000 + q2.fee);
    const free = (await new T.Client().get(`/api/orders/quote?tierId=${ev.tiers.Free}&quantity=1`)).body;
    assert.equal(free.total, 0);
  } finally { T.srv.app.config.paystackPassFees = false; }
});

/* ---------------- refund policy: the organiser's choice, not tied to tiers ---------------- */
test('refund policy: none, until the start, until the end, or a custom time, for every tier', async () => {
  const local = d => new Date(d.getTime() + 3600000).toISOString().slice(0, 16); // Lagos wall clock, as the form sends it
  for (const tier of [1, 2, 3, 4, 5]) {
    const h = await T.signup('Policy ' + tier, { tier });
    const mk = (refund, o = {}) => h.post('/api/host/events', T.eventBody({ publish: false, startsAt: T.future(10), refund, ...o }));
    for (const mode of ['none', 'start', 'end']) assert.equal((await mk({ mode })).status, 201, `tier ${tier}: ${mode}`);
    const r = await mk({ mode: 'end' });
    const ev = (await h.get('/api/host/events/' + r.body.id)).body;
    assert.equal(ev.refund.mode, 'end'); assert.equal(ev.refund.enabled, true);
    assert.equal(new Date(ev.refundDeadline).getTime(), new Date(ev.endsAt).getTime(), 'until the end = the end time');
    const none = (await h.get('/api/host/events/' + (await mk({ mode: 'none' })).body.id)).body;
    assert.equal(none.refund.enabled, false); assert.equal(none.refundDeadline, null);
  }
  const h = await T.signup('Custom Policy');
  const mk = (refund, o = {}) => h.post('/api/host/events', T.eventBody({ publish: false, startsAt: T.future(10), endsAt: undefined, refund, ...o }));
  const start = new Date(Date.now() + 10 * 86400000 + 3600000);
  // custom needs a time, in the future, and not after the event ends (default length is 4 hours)
  assert.equal((await mk({ mode: 'custom' })).status, 400);
  assert.equal((await mk({ mode: 'custom', customAt: local(new Date(Date.now() - 86400000)) })).status, 400, 'in the past');
  const late = await mk({ mode: 'custom', customAt: local(new Date(start.getTime() + 5 * 3600000)) });
  assert.equal(late.status, 400); assert.match(late.body.error, /after the event ends/);
  assert.equal((await mk({ mode: 'custom', customAt: local(new Date(start.getTime() - 2 * 86400000)) })).status, 201, 'two days before');
  assert.equal((await mk({ mode: 'custom', customAt: local(new Date(start.getTime() + 2 * 3600000)) })).status, 201, 'during the event');
  assert.equal((await mk({ mode: 'sometimes' })).status, 400);
  // older clients that send { enabled, cutoffHours } keep working
  assert.equal((await mk({ enabled: true, cutoffHours: 12 })).status, 201);
  const cfg = (await new T.Client().get('/api/config')).body;
  assert.equal(cfg.tiers.every(t => !('maxRefundCutoffHours' in t)), true, 'tiers no longer carry refund limits');
});

test('refund policy: once tickets are sold it can be extended but not shortened, and a moved event keeps it valid', async () => {
  const local = d => new Date(d.getTime() + 3600000).toISOString().slice(0, 16);
  const h = await T.signup('Policy Edit');
  const ev = await T.createEvent(h, { startsAt: T.future(10), refund: { mode: 'start' } });
  await T.buy(ev, 'Basic', 1, 'Policy Buyer');
  const body = r => ({ ...T.eventBody(), startsAt: T.future(10), refund: r });
  assert.equal((await h.put('/api/host/events/' + ev.id, body({ mode: 'none' }))).status, 409, 'cannot switch refunds off');
  assert.equal((await h.put('/api/host/events/' + ev.id, body({ mode: 'custom', customAt: local(new Date(Date.now() + 5 * 86400000)) }))).status, 409, 'cannot make the deadline earlier');
  assert.equal((await h.put('/api/host/events/' + ev.id, body({ mode: 'end' }))).status, 200, 'can extend to the end');
  assert.equal((await h.put('/api/host/events/' + ev.id, body({ mode: 'start' }))).status, 409, 'and not back again');
});

test('refund policy: buyers can refund until the chosen time, and the organiser is not paid while refunds are open', async () => {
  const h = await T.signup('Until End', { tier: 2 });
  const ev = await T.createEvent(h, { refund: { mode: 'end' } });
  const b = await T.buy(ev, 'Basic', 1, 'Late Refunder');
  // the event is running (started, not ended): the refund is still allowed and the money is still held
  await T.srv.cols.events.updateOne({ id: ev.id }, { $set: { startsAt: new Date(Date.now() - 3600000), endsAt: new Date(Date.now() + 3600000) } });
  const fin = (await h.get('/api/host/finance')).body;
  assert.equal(fin.balance.available, 0, 'held: refunds are still possible');
  const t = (await b.client.get('/api/tickets/' + b.codes[0])).body;
  assert.equal(t.refund.ok, true); assert.equal(t.event.refundPolicy.mode, 'end');
  // after the event ends refunds close and the money is released
  await T.srv.cols.events.updateOne({ id: ev.id }, { $set: { startsAt: new Date(Date.now() - 7200000), endsAt: new Date(Date.now() - 60000) } });
  assert.equal((await b.client.get('/api/tickets/' + b.codes[0])).body.refund.ok, false);
  assert.ok((await h.get('/api/host/finance')).body.balance.available > 0);
});

/* ---------------- event date limits ---------------- */
test('event dates: no past dates, and a booking horizon per tier', async () => {
  const days = n => new Date(Date.now() + n * 86400000 + 3600000).toISOString().slice(0, 16);
  const months = n => addMonths(new Date(), n);
  const at = d => new Date(d.getTime() + 3600000).toISOString().slice(0, 16);
  const mk = (h, startsAt) => h.post('/api/host/events', T.eventBody({ publish: false, startsAt, refund: { enabled: false } }));
  const t1 = await T.signup('Date One');
  assert.equal((await mk(t1, days(-1))).status, 400); assert.match((await mk(t1, days(-1))).body.error, /in the past/);
  assert.equal((await mk(t1, days(-0.01))).status, 400);
  assert.equal((await mk(t1, days(59))).status, 201);
  const far = await mk(t1, days(61));
  assert.equal(far.status, 400); assert.match(far.body.error, /up to 60 days ahead/);
  const cases = [[2, 6], [3, 8], [4, 12], [5, 12]];
  for (const [tier, m] of cases) {
    const h = await T.signup('Date ' + tier, { tier });
    assert.equal((await mk(h, at(addMonths(months(m), 0).getTime() - 2 * 86400000 ? new Date(months(m).getTime() - 2 * 86400000) : months(m)))).status, 201, `tier ${tier}: just inside ${m} months`);
    const over = await mk(h, at(new Date(months(m).getTime() + 2 * 86400000)));
    assert.equal(over.status, 400, `tier ${tier}: past ${m} months refused`); assert.match(over.body.error, new RegExp(`${m} months ahead`));
  }
  assert.equal(addMonths(new Date('2026-08-31T10:00:00Z'), 6).toISOString(), '2027-02-28T10:00:00.000Z');
  // limits endpoint feeds the date picker
  const lim = (await t1.get('/api/host/event-limits')).body;
  assert.equal(lim.tier.id, 1); assert.ok(Math.abs(new Date(lim.maxStartsAt) - (Date.now() + 60 * 86400000)) < 60000);
  assert.equal(lim.defaultEndHours, 4);
});

test('editing: dates are only re-checked when changed; moving into the past or too far ahead is refused', async () => {
  const h = await T.signup('Edit Dates');
  const ev = await T.createEvent(h);
  const base = { ...T.eventBody(), startsAt: T.future(5) };
  const cur = (await h.get('/api/host/events/' + ev.id)).body;
  const sameStart = new Date(new Date(cur.startsAt).getTime() + 3600000).toISOString().slice(0, 16);
  assert.equal((await h.put('/api/host/events/' + ev.id, { ...base, startsAt: sameStart, title: 'Renamed' })).status, 200);
  assert.equal((await h.put('/api/host/events/' + ev.id, { ...base, startsAt: T.future(-2) })).status, 400);
  assert.equal((await h.put('/api/host/events/' + ev.id, { ...base, startsAt: T.future(90) })).status, 400);
  // an event that already started can still have its description edited
  await T.srv.cols.events.updateOne({ id: ev.id }, { $set: { startsAt: new Date(Date.now() - 3600000), endsAt: new Date(Date.now() + 3 * 3600000) } });
  const started = (await h.get('/api/host/events/' + ev.id)).body;
  const sIn = new Date(new Date(started.startsAt).getTime() + 3600000).toISOString().slice(0, 16);
  assert.equal((await h.put('/api/host/events/' + ev.id, { ...base, startsAt: sIn, endsAt: new Date(new Date(started.endsAt).getTime() + 3600000).toISOString().slice(0, 16), description: 'New text' })).status, 200);
});

/* ---------------- tickets on every device ---------------- */
test('logged-in buyers see their tickets on another device; unverified emails cannot read others\' tickets', async () => {
  const host = await T.signup('Wallet Host');
  const ev = await T.createEvent(host);
  const laptop = await T.signup('Wallet Buyer');
  const o = await laptop.post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Free, quantity: 1, name: 'Wallet Buyer', email: 'other-address@example.com' });
  const code1 = o.body.tickets[0].code;
  const phone = new T.Client(); await phone.post('/api/auth/login', { email: laptop.email, password: T.PW });
  const mine = (await phone.get('/api/tickets/mine')).body;
  assert.deepEqual(mine.tickets.map(t => t.ticket.code), [code1], 'bought while logged in, so linked to the account');
  assert.equal((await new T.Client().get('/api/tickets/mine')).status, 401);
  // a guest purchase with the account's email address
  const guest = new T.Client();
  const g = await guest.post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Free, quantity: 1, name: 'Wallet Buyer', email: laptop.email });
  const code2 = g.body.tickets[0].code;
  assert.equal((await phone.get('/api/tickets/mine')).body.tickets.length, 1, 'unverified email does not unlock tickets bought as a guest');
  await T.waitFor(() => code(laptop.email));
  assert.equal((await phone.post('/api/auth/verify-email', { code: code(laptop.email) })).status, 200);
  const after = (await phone.get('/api/tickets/mine')).body.tickets.map(t => t.ticket.code).sort();
  assert.deepEqual(after, [code1, code2].sort(), 'verified email: guest tickets show up too');
  // claiming a code kept on this device
  const other = await T.signup('Claimer');
  const g2 = await new T.Client().post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Free, quantity: 1, name: 'Someone', email: 'someone-else@example.com' });
  const code3 = g2.body.tickets[0].code;
  assert.equal((await other.post('/api/tickets/claim', { codes: [code3, 'SWP-NOPE'] })).body.claimed, 1);
  assert.equal((await other.post('/api/tickets/claim', { codes: [code3] })).body.claimed, 0);
  const third = await T.signup('Thief');
  assert.equal((await third.post('/api/tickets/claim', { codes: [code1] })).body.claimed, 0, 'already linked to someone else');
  assert.deepEqual((await other.get('/api/tickets/mine')).body.tickets.map(t => t.ticket.code), [code3]);
});

/* ---------------- admin announcements ---------------- */
test('admin announcements: placeholders per person, audience, opt-out, unsubscribe link, admins only', async () => {
  const admin = await T.signup('Boss Admin', { role: 'admin' });
  const ada = await T.signup('Ada Obi', { tier: 2 });
  const chi = await T.signup('Chidi Eze', { tier: 1 });
  const body = 'Hi {{first_name}}, you are on {{tier}} (tier {{tier_number}}). You can sell {{tickets_per_event}} tickets per event and schedule {{booking_window}} ahead.';
  const send = (o = {}) => admin.post('/api/admin/email/send', { subject: 'News for {{first_name}}', body, audience: { scope: 'all' }, ...o });
  assert.equal((await ada.post('/api/admin/email/preview', { subject: 'x y z', body: 'hello there', audience: {} })).status, 404, 'admins only');
  const bad = await admin.post('/api/admin/email/preview', { subject: 'Hello', body: 'Hi {{frist_name}}', audience: {} });
  assert.equal(bad.status, 400); assert.match(bad.body.error, /\{\{frist_name\}\}/);
  const setup = (await admin.get('/api/admin/email/setup')).body;
  assert.ok(setup.variables.some(v => v.name === 'tier') && setup.enabled);
  const pv = (await admin.post('/api/admin/email/preview', { subject: 'News for {{first_name}}', body, audience: { scope: 'all', tiers: [2] } })).body;
  assert.ok(pv.count >= 1); assert.match(pv.sample.body, /you are on Verified/);
  const tierTwo = await T.srv.cols.users.countDocuments({ tier: 2 });
  assert.equal(pv.count, tierTwo);
  assert.equal((await admin.post('/api/admin/email/test', { subject: 'News for {{first_name}}', body })).status, 200);
  assert.ok(T.mailTo(admin.email).some(x => x.body.subject === '[Test] News for Boss'));
  // real send is refused when the confirmed count is stale
  assert.equal((await send({ expectCount: 1 })).status, 409);
  const total = (await admin.post('/api/admin/email/preview', { subject: 'News for {{first_name}}', body, audience: { scope: 'all' } })).body.count;
  await T.srv.cols.users.updateOne({ id: chi.id }, { $set: { marketingOptOut: true } });
  const total2 = (await admin.post('/api/admin/email/preview', { subject: 'News for {{first_name}}', body, audience: { scope: 'all' } })).body.count;
  assert.equal(total2, total - 1, 'unsubscribed people are left out');
  const before = T.log.mail.length;
  const r = await send({ expectCount: total2 });
  assert.equal(r.status, 202);
  assert.ok(await T.waitFor(async () => (await T.srv.cols.broadcasts.findOne({ id: r.body.id })).status === 'done'));
  const adaMail = T.log.mail.slice(before).flatMap(x => (Array.isArray(x.body) ? x.body : [x.body])).find(b => b.to.includes(ada.email));
  assert.equal(adaMail.subject, 'News for Ada');
  assert.match(adaMail.text, /you are on Verified \(tier 2\)\. You can sell 500 tickets per event and schedule 6 months ahead/);
  assert.match(adaMail.headers['List-Unsubscribe'], /\/api\/unsubscribe\?u=/);
  assert.equal(T.log.mail.slice(before).flatMap(x => (Array.isArray(x.body) ? x.body : [x.body])).some(b => b.to.includes(chi.email)), false);
  // the unsubscribe link works without logging in and rejects forged ones
  const link = new URL(adaMail.headers['List-Unsubscribe'].replace(/[<>]/g, ''));
  assert.equal((await fetch(T.base + link.pathname + '?u=' + ada.id + '&t=' + '0'.repeat(32))).status, 400);
  assert.equal((await fetch(T.base + link.pathname + link.search)).status, 200);
  assert.equal((await T.srv.cols.users.findOne({ id: ada.id })).marketingOptOut, true);
  // service notices go to everyone, including people who unsubscribed
  const svc = (await admin.post('/api/admin/email/preview', { subject: 'Maintenance', body: 'Short downtime tonight.', audience: { scope: 'all' }, serviceNotice: true })).body.count;
  assert.equal(svc, await T.srv.cols.users.countDocuments({}));
  // HTML typed by the admin is escaped, never injected
  const html = (await admin.post('/api/admin/email/test', { subject: 'Escape test', body: '<script>alert(1)</script> {{name}}' }));
  assert.equal(html.status, 200);
  const sent = T.log.mail.at(-1).body.html;
  assert.ok(!sent.includes('<script>')); assert.ok(sent.includes('&lt;script&gt;'));
});

test('alerts: KYC decision, tier change and payout decision are emailed', async () => {
  const admin = await T.signup('Alert Admin', { role: 'admin' });
  const org = await T.signup('Alert Org');
  await T.srv.cols.kyc.insertOne({ userId: org.id, status: 'pending', legalName: 'Alert Org Person', submittedAt: new Date() });
  assert.equal((await admin.post(`/api/admin/kyc/${org.id}/decision`, { decision: 'reject', reason: 'Photo is blurry' })).status, 200);
  assert.ok(await T.waitFor(() => T.mailTo(org.email).some(x => /couldn.t verify/i.test(x.body.subject))));
  assert.equal((await admin.post(`/api/admin/organisers/${org.id}/tier`, { tier: 3, pinned: true })).status, 200);
  assert.ok(await T.waitFor(() => T.mailTo(org.email).some(x => /Established/.test(x.body.subject))));
});

/* ---------------- saved searches ---------------- */
test('saved searches: per account, validated, merged from a device, capped', async () => {
  const h = await T.signup('Presets');
  assert.equal((await new T.Client().get('/api/presets')).status, 401);
  const a = await h.post('/api/presets', { name: 'Lagos weekend', filters: { city: 'Lagos', when: 'weekend', free: '1' } });
  assert.equal(a.status, 201); assert.match(a.body.preset.id, /^[a-f0-9]{12}$/);
  assert.equal((await h.post('/api/presets', { name: 'lagos WEEKEND', filters: { city: 'Abuja' } })).status, 409, 'names are unique');
  assert.equal((await h.post('/api/presets', { name: 'Empty', filters: {} })).status, 400, 'nothing to save');
  assert.equal((await h.post('/api/presets', { name: 'Bad', filters: { category: 'nope' } })).status, 400);
  assert.equal((await h.post('/api/presets', { name: 'Bad', filters: { from: '12/12/2026' } })).status, 400);
  assert.equal((await h.post('/api/presets', { name: 'Bad', filters: { city: { $ne: 1 } } })).status, 400);
  // merging what a device saved before logging in: duplicates and junk are skipped, ids are kept
  const sync = await h.post('/api/presets/sync', { presets: [
    { id: 'aaaaaaaaaaaa', name: 'From my phone', filters: { q: 'jazz' } }, { id: 'bbbbbbbbbbbb', name: 'Lagos weekend', filters: { q: 'x' } }, { name: '', filters: {} }, 'junk'] });
  assert.equal(sync.status, 200);
  assert.deepEqual(sync.body.presets.map(p => p.name).sort(), ['From my phone', 'Lagos weekend']);
  // someone else's list is separate, and ids can't be used to delete another person's
  const other = await T.signup('Other Presets');
  assert.equal((await other.get('/api/presets')).body.presets.length, 0);
  await other.del('/api/presets/aaaaaaaaaaaa');
  assert.equal((await h.get('/api/presets')).body.presets.length, 2);
  await h.del('/api/presets/aaaaaaaaaaaa');
  assert.equal((await h.get('/api/presets')).body.presets.length, 1);
  for (let i = 0; i < 12; i++) await h.post('/api/presets', { name: 'Extra ' + i, filters: { q: 'e' + i } });
  assert.equal((await h.post('/api/presets', { name: 'One too many', filters: { q: 'z' } })).status, 409);
});

/* ---------------- legal: terms, privacy, per-purchase agreement ---------------- */
test('legal: signup needs the box ticked, and the acceptance is recorded with the version', async () => {
  const { LEGAL } = require('../lib/legal');
  const cfg = (await new T.Client().get('/api/config')).body;
  assert.deepEqual(cfg.legal, LEGAL);
  const c = new T.Client();
  const no = await c.post('/api/auth/signup', { name: 'No Tick', email: 'notick@example.com', password: T.PW });
  assert.equal(no.status, 400); assert.match(no.body.error, /Terms and Privacy/);
  assert.equal((await c.post('/api/auth/signup', { name: 'No Tick', email: 'notick@example.com', password: T.PW, acceptTerms: 'yes' })).status, 400, 'only a real true counts');
  const ok = await c.post('/api/auth/signup', { name: 'Ticked', email: 'ticked@example.com', password: T.PW, acceptTerms: true });
  assert.equal(ok.status, 201); assert.equal(ok.body.user.needsTerms, false);
  const row = await T.srv.cols.users.findOne({ email: 'ticked@example.com' });
  assert.equal(row.termsVersion, LEGAL.terms); assert.ok(row.termsAcceptedAt);
  assert.equal(await T.srv.cols.legalAcceptances.countDocuments({ userId: row.id, kind: 'terms', version: LEGAL.terms }), 1);
});

test('legal: people who have not accepted the current text are asked, and cannot host until they do', async () => {
  const { LEGAL } = require('../lib/legal');
  const h = await T.signup('Old Terms');
  // pretend the Terms changed since they last agreed
  await T.srv.cols.users.updateOne({ email: h.email }, { $set: { termsVersion: '2020-01-01', organiserTermsVersion: '2020-01-01' } });
  const me = (await h.get('/api/auth/me')).body.user;
  assert.equal(me.needsTerms, true); assert.equal(me.needsOrganiserTerms, true);
  const blocked = await h.post('/api/host/events', T.eventBody({ publish: false }));
  assert.equal(blocked.status, 403); assert.equal(blocked.body.code, 'terms_required');
  assert.equal((await h.get('/api/host/events')).status, 200, 'looking is still fine');
  assert.equal((await h.post('/api/auth/accept-terms', {})).status, 400);
  assert.equal((await h.post('/api/auth/accept-terms', { terms: '2020-01-01' })).status, 409, 'you can only accept the text you were shown');
  assert.equal((await h.post('/api/auth/accept-terms', { terms: LEGAL.terms })).status, 200);
  assert.equal((await h.post('/api/host/events', T.eventBody({ publish: false }))).status, 403, 'organiser terms still outstanding');
  const done = await h.post('/api/auth/accept-terms', { organiser: LEGAL.organiser });
  assert.equal(done.body.user.needsTerms, false); assert.equal(done.body.user.needsOrganiserTerms, false);
  assert.equal((await h.post('/api/host/events', T.eventBody({ publish: false }))).status, 201);
  assert.equal((await new T.Client().post('/api/auth/accept-terms', { terms: LEGAL.terms })).status, 401);
});

test('legal: every purchase records what the buyer agreed to, including the refund policy they saw', async () => {
  const { LEGAL } = require('../lib/legal');
  const host = await T.signup('Agree Host');
  const ev = await T.createEvent(host, { refund: { mode: 'end' } });
  const c = new T.Client();
  const body = { eventId: ev.id, tierId: ev.tiers.Free, quantity: 1, name: 'Agrees Fully', email: 'agrees@example.com' };
  assert.equal((await c.post('/api/orders', body)).status, 400, 'no agreement, no ticket');
  assert.equal((await c.post('/api/orders', { ...body, acceptTerms: 'true' })).status, 400);
  const ok = await c.post('/api/orders', { ...body, acceptTerms: true });
  assert.equal(ok.status, 200);
  const t = await T.srv.cols.tickets.findOne({ code: ok.body.tickets[0].code });
  const o = await T.srv.cols.orders.findOne({ ref: t.orderRef });
  assert.equal(o.termsVersion, LEGAL.terms); assert.ok(o.termsAcceptedAt);
  assert.equal(o.refundSnapshot.mode, 'end'); assert.ok(o.refundSnapshot.deadline);
  const paid = await c.post('/api/orders', { ...body, tierId: ev.tiers.Basic, acceptTerms: true });
  assert.equal(paid.status, 200);
  assert.equal((await T.srv.cols.orders.findOne({ ref: paid.body.reference })).termsVersion, LEGAL.terms);
});
