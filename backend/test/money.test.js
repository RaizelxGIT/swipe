// Refunds, cancellations, tiers, KYC, payouts, admin and PWA files.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers');

let T;
const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 7)]).toString('base64');
before(async () => { T = await setup({ adminEmails: ['boss@example.com'] }); });
after(async () => { await T.close(); });

// Fetches a fresh selfie challenge and builds valid evidence for it (the challenge is back-dated so the timing check passes at once).
const liveness = async (c, o = {}) => {
  const ch = await c.post('/api/host/kyc/challenge');
  if (ch.status !== 200) return { _status: ch.status };
  await T.srv.cols.kycChallenges.updateOne({ id: ch.body.challengeId }, { $set: { createdAt: new Date(Date.now() - 60000) } });
  return { selfie: PNG, liveness: { challengeId: ch.body.challengeId, steps: ch.body.steps.map((id, i) => ({ id, ms: 2000 + i * 1500, frame: PNG })) }, ...o };
};
const kycPost = async (c, o = {}) => { const { liveOverride, ...rest } = o; const l = await liveness(c, liveOverride); const { _status, ...ev } = l; return c.post('/api/host/kyc', { ...kyc(rest), ...ev }); };
const kyc = (o = {}) => ({ legalName: 'Kyc Organiser Obi', dob: '1990-04-01', phone: '+2348012345678', idType: 'passport', idNumber: 'a1234567', addressLine: '5 Marina Road', city: 'Lagos', state: 'Lagos', idImage: PNG, ...o });

test('Starter limits: 50 tickets, ₦4,000, 3 live events', async () => {
  const h = await T.signup('Starter One');
  const bad = async (o, re) => { const r = await h.post('/api/host/events', T.eventBody(o)); assert.equal(r.status, 403, JSON.stringify(r.body)); assert.match(r.body.error, re); assert.equal(r.body.upgrade, true); };
  await bad({ tiers: [{ name: 'Aa', price: 100, capacity: 51 }] }, /up to 50 tickets.*Verify your identity/);
  await bad({ tiers: [{ name: 'Aa', price: 4001, capacity: 10 }] }, /₦4,000 per ticket/);
  assert.equal((await h.post('/api/host/events', T.eventBody({ publish: false, refund: { enabled: true, cutoffHours: 100 } }))).status, 201);
  assert.equal((await h.post('/api/host/events', T.eventBody({ refund: { enabled: true, cutoffHours: -1 } }))).status, 400);
  assert.equal((await h.post('/api/host/events', T.eventBody({ tiers: [{ name: 'Aa', price: 4000, capacity: 30 }, { name: 'Bb', price: 0, capacity: 20 }], refund: { enabled: false } }))).status, 201);
  const e2 = await T.createEvent(h), e3 = await T.createEvent(h);
  const fourth = await h.post('/api/host/events', T.eventBody());
  assert.equal(fourth.status, 403); assert.match(fourth.body.error, /3 live events/);
  const draft = await h.post('/api/host/events', T.eventBody({ publish: false })); assert.equal(draft.status, 201);
  assert.equal((await h.post(`/api/host/events/${draft.body.id}/status`, { status: 'published' })).status, 403);
  assert.equal((await h.post(`/api/host/events/${e2.id}/tiers`, { name: 'More', price: 100, capacity: 11 })).status, 403);
  assert.equal((await h.post(`/api/host/events/${e2.id}/tiers`, { name: 'More', price: 100, capacity: 10 })).status, 201);
  assert.equal((await h.put(`/api/host/tiers/${e3.tiers.Basic}`, { name: 'Basic', price: 5000, capacity: 20 })).status, 403);
  const me = (await h.get('/api/auth/me')).body.user; assert.equal(me.tier, 1); assert.equal(me.role, 'user');
});

test('buyer refund: window, fee deducted, Paystack called with a safe reference, stock and stats updated', async () => {
  const host = await T.signup('Host Two', { tier: 3 });
  const ev = await T.createEvent(host);
  const b = await T.buy(ev, 'Basic', 2);
  const [c1, c2] = b.codes;
  const view = (await b.client.get('/api/tickets/' + c1)).body;
  assert.equal(view.ticket.status, 'valid'); assert.equal(view.refund.ok, true); assert.equal(view.refund.ticketPrice, 4000); assert.equal(view.refund.refundAmount, 3890); assert.equal(view.refund.processingFee, 110);
  assert.equal(view.event.refundPolicy.cutoffHours, 24);
  assert.equal((await b.client.post(`/api/tickets/${c1}/refund`, { email: 'wrong@example.com' })).status, 403);
  const r = await b.client.post(`/api/tickets/${c1}/refund`, { email: b.email.toUpperCase() });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.refundAmount, 3890);
  const call = T.log.refunds.at(-1);
  assert.equal(call.amount, 389000); assert.equal(call.reference, 'RF-' + c1); assert.equal(call.transaction, b.ref); assert.equal(call.currency, 'NGN');
  assert.equal((await b.client.get('/api/tickets/' + c1)).body.ticket.status, 'refunded');
  const again = await b.client.post(`/api/tickets/${c1}/refund`, { email: b.email }); assert.equal(again.status, 409);
  assert.equal((await T.srv.cols.tiers.findOne({ id: ev.tiers.Basic })).sold, 1);
  const d = (await host.get(`/api/host/events/${ev.id}/dashboard`)).body;
  assert.equal(d.totals.ticketsSold, 1); assert.equal(d.totals.refundedTickets, 1); assert.equal(d.totals.revenue, 4110);
  const ledger = (await T.srv.cols.ledger.find({ eventId: ev.id }).toArray()).reduce((s, x) => s + x.amountKobo, 0);
  assert.equal(ledger, 778000 - 40000 - 389000 + 20000, 'sale, Swipe fee on both tickets, refund, and the fee on the refunded ticket handed back');
  assert.equal((await host.post(`/api/host/events/${ev.id}/scan`, { code: c1 })).body.status, 'refunded');
  assert.equal((await host.post(`/api/host/events/${ev.id}/scan`, { code: c2 })).body.status, 'valid');
  const used = await b.client.post(`/api/tickets/${c2}/refund`, { email: b.email });
  assert.equal(used.status, 409); assert.equal(used.body.reason, 'used');
  const att = (await host.get(`/api/host/events/${ev.id}/attendees`)).body.attendees;
  assert.equal(att.find(a => a.code === c1).refunded, true);
  const base = { ...T.eventBody(), startsAt: T.future(5) };
  assert.equal((await host.put('/api/host/events/' + ev.id, { ...base, refund: { enabled: true, cutoffHours: 48 } })).status, 409);
  assert.equal((await host.put('/api/host/events/' + ev.id, { ...base, refund: { enabled: false } })).status, 409);
  assert.equal((await host.put('/api/host/events/' + ev.id, { ...base, startsAt: T.future(1) })).status, 409);
  assert.equal((await host.put('/api/host/events/' + ev.id, { ...base, refund: { enabled: true, cutoffHours: 24 } })).status, 200);
  assert.equal((await host.put('/api/host/events/' + ev.id, { ...base, refund: { enabled: true, cutoffHours: 12 } })).status, 200, 'closing 12 hours before the start is a later deadline than 24, so it extends the window');
});

test('refunds: free tickets, closed window, no-refund events, and Paystack failures', async () => {
  const host = await T.signup('Host Three', { tier: 3 });
  const ev = await T.createEvent(host);
  const free = await T.buy(ev, 'Free', 1, 'Free Fred');
  const before = T.log.refunds.length;
  assert.equal((await free.client.post(`/api/tickets/${free.codes[0]}/refund`, { email: free.email })).status, 200);
  assert.equal(T.log.refunds.length, before, 'free tickets need no Paystack call');
  assert.equal((await T.srv.cols.tiers.findOne({ id: ev.tiers.Free })).sold, 0);

  const soon = await T.createEvent(host, { startsAt: T.future(0.4) });
  const s = await T.buy(soon, 'Basic', 1, 'Late Lola');
  const late = await s.client.post(`/api/tickets/${s.codes[0]}/refund`, { email: s.email });
  assert.equal(late.status, 409); assert.equal(late.body.reason, 'window_closed');

  const none = await T.createEvent(host, { refund: { enabled: false } });
  const n = await T.buy(none, 'Basic', 1, 'Nina No');
  const no = await n.client.post(`/api/tickets/${n.codes[0]}/refund`, { email: n.email });
  assert.equal(no.status, 409); assert.equal(no.body.reason, 'not_offered');
  assert.equal((await n.client.get('/api/tickets/' + n.codes[0])).body.event.refundPolicy, null);

  const p = await T.buy(ev, 'Basic', 1, 'Paula Pay');
  T.log.refundFail = true;
  const fail = await p.client.post(`/api/tickets/${p.codes[0]}/refund`, { email: p.email });
  T.log.refundFail = false;
  assert.equal(fail.status, 400);
  assert.equal((await p.client.get('/api/tickets/' + p.codes[0])).body.ticket.status, 'valid', 'a failed refund leaves the ticket usable');
  assert.equal((await T.srv.cols.tiers.findOne({ id: ev.tiers.Basic })).sold, 1);
  assert.equal((await p.client.post(`/api/tickets/${p.codes[0]}/refund`, { email: p.email })).status, 200);

  const ref = 'RF-' + p.codes[0];
  assert.equal((await T.srv.cols.refunds.findOne({ ref })).status, 'pending');
  await T.webhook('refund.processed', { status: 'processed', transaction_reference: p.ref, refund_reference: ref, amount: 389000 });
  assert.equal((await T.srv.cols.refunds.findOne({ ref })).status, 'processed');
});

test('cancelling an event: preview, confirmation, full refunds, organiser pays the fees, late payments refunded', async () => {
  const host = await T.signup('Host Four', { tier: 3 });
  const ev = await T.createEvent(host);
  await T.buy(ev, 'Basic', 2, 'Buyer A'); await T.buy(ev, 'Basic', 1, 'Buyer B'); const fr = await T.buy(ev, 'Free', 1, 'Buyer C');
  const pending = await new T.Client().post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Basic, quantity: 1, name: 'Late Larry', email: 'larry@example.com' });
  const pv = (await host.get(`/api/host/events/${ev.id}/cancel-preview`)).body;
  assert.equal(pv.tickets, 4); assert.equal(pv.paidTickets, 3); assert.equal(pv.freeTickets, 1); assert.equal(pv.refundTotal, 12000); assert.equal(pv.processingFee, 380);
  const stranger = await T.signup('Stranger');
  assert.equal((await stranger.get(`/api/host/events/${ev.id}/cancel-preview`)).status, 404);
  assert.equal((await stranger.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true })).status, 404);
  assert.equal((await host.post(`/api/host/events/${ev.id}/cancel`, {})).status, 400, 'must acknowledge the fee');
  const before = T.log.refunds.length;
  const c = await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true, reason: 'Venue flooded' });
  assert.equal(c.status, 200); assert.equal(c.body.refundTotal, 12000); assert.equal(c.body.processingFee, 380);
  assert.ok(await T.waitFor(async () => (await T.srv.cols.tickets.countDocuments({ eventId: ev.id, refundState: 'refunded' })) === 4), 'every ticket is refunded');
  const calls = T.log.refunds.slice(before).filter(x => x.reference.startsWith('RF-SWP'));
  assert.equal(calls.length, 3); assert.ok(calls.every(x => x.amount === 400000), 'buyers get the full ticket price back');
  const ledger = (await T.srv.cols.ledger.find({ eventId: ev.id }).toArray()).reduce((s, x) => s + x.amountKobo, 0);
  assert.equal(ledger, -38000, 'the organiser carries Paystack\'s non-refundable fees');
  const fin = (await host.get('/api/host/finance')).body; assert.equal(fin.balance.available, -380); assert.equal(fin.balance.debt, 380);
  assert.equal((await host.post('/api/host/payouts', { amount: 1000 })).status, 400);
  assert.equal((await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true })).status, 409);
  assert.equal((await host.post(`/api/host/events/${ev.id}/status`, { status: 'published' })).status, 409);
  const all = (await new T.Client().get('/api/events')).body.events; assert.ok(!all.some(e => e.id === ev.id));
  const pub = await new T.Client().get('/api/events/' + ev.id); assert.equal(pub.status, 200); assert.equal(pub.body.status, 'cancelled');
  assert.equal((await new T.Client().post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers.Basic, quantity: 1, name: 'No Way', email: 'n@w.co' })).status, 404);
  const tv = (await fr.client.get('/api/tickets/' + fr.codes[0])).body; assert.equal(tv.ticket.status, 'refunded'); assert.equal(tv.event.status, 'cancelled');
  assert.equal((await host.post(`/api/host/events/${ev.id}/scan`, { code: fr.codes[0] })).body.status, 'refunded');
  const n0 = T.log.refunds.length;
  await T.webhook('charge.success', { status: 'success', reference: pending.body.reference, amount: 400000, currency: 'NGN', fees: 16000 });
  assert.equal(await T.srv.cols.tickets.countDocuments({ orderRef: pending.body.reference }), 0);
  assert.equal((await T.srv.cols.orders.findOne({ ref: pending.body.reference })).status, 'refunded');
  assert.equal(T.log.refunds.length, n0 + 1); assert.equal(T.log.refunds.at(-1).amount, 400000);
  const blocked = await host.post('/api/host/events', T.eventBody());
  assert.equal(blocked.status, 402, 'an organiser who owes money from a cancellation cannot publish new events'); assert.equal(blocked.body.payUrl, '/host/money');
  const old = await T.createEvent(host, { publish: false });
  await T.srv.cols.events.updateOne({ id: old.id }, { $set: { startsAt: new Date(Date.now() - 7200000), endsAt: new Date(Date.now() - 3600000) } });
  assert.equal((await host.get(`/api/host/events/${old.id}/cancel-preview`)).status, 409);
});

test('KYC: submit, privacy, admin review, tier 2 unlocks higher limits', async () => {
  const org = await T.signup('Kyc Org'), admin = await T.signup('Boss Admin', { role: 'admin' });
  const acct = (await org.get('/api/host/account')).body;
  assert.equal(acct.tier.id, 1); assert.equal(acct.kyc, null); assert.equal(acct.progress.tier, 2); assert.equal(acct.tiers.length, 5);
  assert.equal((await org.get('/api/admin/kyc')).status, 404, 'admin area is invisible to organisers');
  assert.equal((await new T.Client().get('/api/admin/kyc')).status, 404);
  assert.equal((await kycPost(org, { dob: '2015-01-01' })).status, 400);
  assert.equal((await kycPost(org, { idImage: undefined })).status, 400);
  assert.equal((await kycPost(org, { idImage: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' })).status, 400);
  assert.equal((await kycPost(org, { phone: 'abc' })).status, 400);
  assert.equal((await kycPost(org)).status, 201);
  assert.equal((await kycPost(org)).status, 409);
  const a2 = (await org.get('/api/host/account')).body;
  assert.equal(a2.kyc.status, 'pending'); assert.ok(!JSON.stringify(a2).includes('A1234567'), 'ID numbers are never sent back to the organiser');
  const stored = await T.srv.cols.kyc.findOne({ userId: org.id });
  assert.ok(!JSON.stringify(stored).includes('A1234567'), 'ID number is encrypted at rest'); assert.equal(stored.idLast4, '4567');
  const list = (await admin.get('/api/admin/kyc')).body.items; assert.ok(list.some(i => i.userId === org.id));
  const detail = (await admin.get('/api/admin/kyc/' + org.id)).body;
  assert.equal(detail.idNumber, 'A1234567'); assert.equal(detail.legalName, 'Kyc Organiser Obi');
  const img = await admin.get(`/api/admin/kyc/${org.id}/id-image`);
  assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png'); assert.equal(img.headers.get('cache-control'), 'no-store');
  assert.equal((await org.get(`/api/admin/kyc/${org.id}/id-image`)).status, 404);
  const tooBig = { name: 'Big', price: 20000, capacity: 400 };
  assert.equal((await org.post('/api/host/events', T.eventBody({ tiers: [tooBig] }))).status, 403);
  assert.equal((await org.post(`/api/admin/kyc/${org.id}/decision`, { decision: 'approve' })).status, 404);
  assert.equal((await admin.post(`/api/admin/kyc/${org.id}/decision`, { decision: 'maybe' })).status, 400);
  assert.equal((await admin.post(`/api/admin/kyc/${org.id}/decision`, { decision: 'approve' })).status, 200);
  assert.equal((await admin.post(`/api/admin/kyc/${org.id}/decision`, { decision: 'approve' })).status, 409);
  const a3 = (await org.get('/api/host/account')).body; assert.equal(a3.tier.id, 2); assert.equal(a3.kyc.status, 'approved');
  assert.equal((await org.post('/api/host/events', T.eventBody({ tiers: [tooBig], refund: { enabled: true, cutoffHours: 24 } }))).status, 201, 'Verified organisers get higher limits');
  const o2 = await T.signup('Kyc Two');
  await kycPost(o2, { legalName: 'Second Person Name' });
  assert.equal((await admin.post(`/api/admin/kyc/${o2.id}/decision`, { decision: 'reject' })).status, 400);
  assert.equal((await admin.post(`/api/admin/kyc/${o2.id}/decision`, { decision: 'reject', reason: 'ID photo is blurry' })).status, 200);
  const r = (await o2.get('/api/host/account')).body; assert.equal(r.kyc.status, 'rejected'); assert.equal(r.kyc.rejectionReason, 'ID photo is blurry'); assert.equal(r.tier.id, 1);
  assert.equal((await kycPost(o2, { legalName: 'Second Person Name' })).status, 201);
  await kycPost(admin, { legalName: 'Boss Admin Person' });
  assert.equal((await admin.post(`/api/admin/kyc/${admin.id}/decision`, { decision: 'approve' })).status, 403);
  assert.ok((await T.srv.cols.audit.countDocuments({})) >= 4, 'admin actions are logged');
});

test('tier progression 3-5 from successful events; admin can pin a tier', async () => {
  const org = await T.signup('Grower', { tier: 2 });
  await T.srv.cols.kyc.insertOne({ userId: org.id, status: 'approved', legalName: 'Grower Person' });
  const cols = T.srv.cols, day = 86400000;
  for (let i = 0; i < 3; i++) {
    const id = 'past' + i + org.id.slice(0, 4), size = i === 0 ? 120 : 15;
    await cols.events.insertOne({ id, hostId: org.id, title: 'Past ' + i, status: 'published', startsAt: new Date(Date.now() - (10 + i) * day), endsAt: new Date(Date.now() - (9 + i) * day), refund: { enabled: false }, createdAt: new Date() });
    await cols.tickets.insertMany(Array.from({ length: size }, (_, k) => ({ code: `SWP-${org.id}${i}-${k}`, eventId: id, hostId: org.id, refundState: null, usedAt: null })));
  }
  const a = (await org.get('/api/host/account')).body;
  assert.equal(a.promotedTo, 3); assert.equal(a.tier.id, 3); assert.equal(a.progress.tier, 4); assert.equal(a.progress.items[0].current, 3); assert.equal(a.progress.items[0].target, 10);
  assert.equal((await org.get('/api/host/account')).body.promotedTo, null, 'promotion is reported once');
  const admin = await T.signup('Boss Two', { role: 'admin' });
  assert.equal((await admin.post(`/api/admin/organisers/${org.id}/tier`, { tier: 1, pinned: true })).status, 200);
  const p = (await org.get('/api/host/account')).body; assert.equal(p.tier.id, 1); assert.equal(p.pinned, true);
  assert.equal((await admin.post(`/api/admin/organisers/${org.id}/tier`, { tier: 9 })).status, 400);
  assert.ok((await admin.get('/api/admin/organisers?q=grower')).body.items.some(i => i.id === org.id));
});

test('payouts: Starter waits for the event to end; payout account, requests, admin processing', async () => {
  const host = await T.signup('Pay Host'), admin = await T.signup('Boss Three', { role: 'admin' });
  const ev = await T.createEvent(host);
  await T.buy(ev, 'Basic', 2, 'Payer One');
  let fin = (await host.get('/api/host/finance')).body;
  assert.equal(fin.balance.available, 0); assert.equal(fin.balance.locked, 7380); assert.match(fin.events[0].note, /after the event ends/);
  assert.equal((await host.post('/api/host/payouts', { amount: 1000 })).status, 400, 'no payout account yet');
  assert.equal((await host.post('/api/host/payout-account', { bankCode: '058', accountNumber: '123' })).status, 400);
  assert.equal((await host.post('/api/host/payout-account', { bankCode: '058', accountNumber: '0000000000' })).status, 400);
  assert.equal((await host.get('/api/host/banks')).body.banks.length, 2);
  const pa = await host.post('/api/host/payout-account', { bankCode: '058', accountNumber: '1111111111' });
  assert.equal(pa.status, 200); assert.equal(pa.body.accountName, 'ADA OBI'); assert.equal(pa.body.last4, '1111'); assert.equal(pa.body.bankName, 'Guaranty Trust Bank');
  assert.ok(!JSON.stringify(await T.srv.cols.payoutAccounts.findOne({ userId: host.id })).includes('1111111111'), 'account number encrypted at rest');
  assert.equal((await host.post('/api/host/payouts', { amount: 1000 })).status, 409, 'event has not happened yet');
  await T.srv.cols.events.updateOne({ id: ev.id }, { $set: { startsAt: new Date(Date.now() - 6 * 3600000), endsAt: new Date(Date.now() - 3600000) } });
  fin = (await host.get('/api/host/finance')).body; assert.equal(fin.balance.available, 7380);
  assert.equal((await host.post('/api/host/payouts', { amount: 500 })).status, 400, 'minimum payout');
  const first = await host.post('/api/host/payouts', { amount: 5000 }); assert.equal(first.status, 201);
  assert.equal((await host.post('/api/host/payouts', { amount: 3000 })).status, 409, 'only ₦2,380 left');
  fin = (await host.get('/api/host/finance')).body; assert.equal(fin.balance.available, 2380); assert.equal(fin.balance.requested, 5000);
  assert.equal((await host.get('/api/admin/payouts')).status, 404);
  const q = (await admin.get('/api/admin/payouts')).body.items.find(p => p.id === first.body.id);
  assert.equal(q.amount, 5000); assert.equal(q.bank.accountNumber, '1111111111'); assert.equal(q.bank.accountName, 'ADA OBI');
  assert.equal((await admin.post(`/api/admin/payouts/${q.id}/paid`, {})).status, 400);
  assert.equal((await admin.post(`/api/admin/payouts/${q.id}/paid`, { reference: 'TRF-123' })).status, 200);
  assert.equal((await admin.post(`/api/admin/payouts/${q.id}/paid`, { reference: 'TRF-456' })).status, 409);
  fin = (await host.get('/api/host/finance')).body; assert.equal(fin.balance.paidOut, 5000); assert.equal(fin.payouts[0].status, 'paid'); assert.equal(fin.payouts[0].reference, 'TRF-123');
  const second = await host.post('/api/host/payouts', { amount: 2000 });
  assert.equal((await admin.post(`/api/admin/payouts/${second.body.id}/reject`, { reason: 'Bank details unclear' })).status, 200);
  assert.equal((await host.get('/api/host/finance')).body.balance.available, 2380);
  const changed = await host.post('/api/host/payout-account', { bankCode: '044', accountNumber: '2222222222' });
  assert.ok(changed.body.lockedUntil);
  assert.equal((await host.post('/api/host/payouts', { amount: 1000 })).status, 403);
});

test('payout timing by tier: Verified at start, Established gets an advance once refunds close', async () => {
  const mk = async (tier, evOpts, shift) => {
    const h = await T.signup('Timing ' + tier, { tier });
    const ev = await T.createEvent(h, evOpts);
    await T.buy(ev, 'Basic', 2, 'Timing Buyer');
    if (shift) await T.srv.cols.events.updateOne({ id: ev.id }, { $set: shift });
    return (await h.get('/api/host/finance')).body;
  };
  const started = { startsAt: new Date(Date.now() - 3600000), endsAt: new Date(Date.now() + 3 * 3600000) };
  assert.equal((await mk(1, {}, started)).balance.available, 0, 'Starter still waits: the event is running');
  assert.equal((await mk(2, {}, started)).balance.available, 7380, 'Verified is paid once the event starts');
  assert.equal((await mk(2, {}, null)).balance.available, 0);
  const adv = await mk(3, { refund: { enabled: true, cutoffHours: 168 }, startsAt: T.future(2) }, null);
  assert.equal(adv.balance.available, Math.floor(7380 * 0.3 * 100) / 100, '30% advance after the refund window closed');
  const notYet = await mk(3, { refund: { enabled: true, cutoffHours: 24 }, startsAt: T.future(5) }, null);
  assert.equal(notYet.balance.available, 0, 'no advance while buyers can still refund');
});

test('Google sign-in can bootstrap admins, and cannot be used to hijack a pre-registered account', async () => {
  const attacker = new T.Client();
  const s = await attacker.post('/api/auth/signup', { acceptTerms: true, name: 'Mallory', email: 'boss@example.com', password: T.PW });
  assert.equal(s.status, 201); assert.equal(s.body.user.role, 'user', 'a password signup never becomes admin');
  const real = new T.Client();
  const g = await real.post('/api/auth/google', { credential: 'good.boss.token-aaaaaaaaaaaa' });
  assert.equal(g.status, 200); assert.equal(g.body.user.role, 'admin', 'the Google-verified owner of ADMIN_EMAILS is admin');
  assert.equal((await new T.Client().post('/api/auth/login', { email: 'boss@example.com', password: T.PW })).status, 401, 'attacker password was wiped');
  assert.equal((await attacker.get('/api/auth/me')).body.user, null, 'attacker session was ended');
  const other = await new T.Client().post('/api/auth/google', { credential: 'good.someone.token-aaaaaaaaaaaa' });
  assert.equal(other.body.user.role, 'user');
});

const fs = require('fs'), os = require('os'), path = require('path');
test('API-only by default; CORS allowlist; optionally serves the built React app with SPA fallback', async () => {
  // 1) plain API server: no website files, unknown paths are JSON 404s
  const api = await fetch(T.base + '/'); assert.equal(api.status, 404);
  assert.match(api.headers.get('content-security-policy'), /default-src 'none'/);
  // 2) a second server with an allowed front-end origin and a built website
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'swipe-dist-'));
  fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>app</title><div id="root"></div>');
  fs.writeFileSync(path.join(dist, 'assets', 'index-AbCd1234.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dist, 'sw.js'), 'self.addEventListener("fetch",()=>{})');
  fs.writeFileSync(path.join(dist, 'manifest.webmanifest'), '{"name":"Swipe"}');
  const S = await setup({ corsOrigins: ['https://app.example.com'], frontendDist: dist });
  try {
    const root = await fetch(S.base + '/'); assert.equal(root.status, 200); assert.match(root.headers.get('content-type'), /text\/html/);
    assert.match(root.headers.get('content-security-policy'), /script-src 'self'/, 'the website gets the app CSP');
    for (const p of ['/event/abc123', '/host/xyz/tickets', '/pay/return?reference=1', '/login']) { const r = await fetch(S.base + p); assert.equal(r.status, 200, p); assert.ok((await r.text()).includes('id="root"'), p + ' falls back to the React shell'); }
    const asset = await fetch(S.base + '/assets/index-AbCd1234.js'); assert.equal(asset.status, 200); assert.match(asset.headers.get('cache-control'), /immutable/);
    assert.match((await fetch(S.base + '/sw.js')).headers.get('cache-control'), /no-cache/);
    assert.match((await fetch(S.base + '/manifest.webmanifest')).headers.get('content-type'), /manifest\+json/);
    assert.equal((await fetch(S.base + '/missing.js')).status, 404, 'missing files are real 404s, not the shell');
    for (const p of ['/../package.json', '/%2e%2e/package.json', '/assets/../../package.json']) assert.ok([400, 404].includes((await fetch(S.base + p)).status), p);
    assert.equal((await fetch(S.base + '/api/nope')).status, 404);
    // CORS: the listed origin is allowed (with credentials); others get nothing
    const pre = await fetch(S.base + '/api/auth/login', { method: 'OPTIONS', headers: { origin: 'https://app.example.com', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-swipe' } });
    assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), 'https://app.example.com'); assert.equal(pre.headers.get('access-control-allow-credentials'), 'true'); assert.match(pre.headers.get('access-control-allow-headers'), /X-Swipe/i);
    assert.equal((await fetch(S.base + '/api/auth/login', { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } })).status, 403);
    const ok = await fetch(S.base + '/api/config', { headers: { origin: 'https://app.example.com' } });
    assert.equal(ok.headers.get('access-control-allow-origin'), 'https://app.example.com'); assert.equal(ok.headers.get('vary'), 'Origin');
    const bad = await fetch(S.base + '/api/config', { headers: { origin: 'https://evil.example' } }); assert.equal(bad.headers.get('access-control-allow-origin'), null);
    const post = o => fetch(S.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-swipe': '1', origin: o }, body: JSON.stringify({ email: 'a@b.co', password: 'x' }) });
    assert.equal((await post('https://evil.example')).status, 403, 'cross-site writes from unlisted origins are blocked');
    assert.notEqual((await post('https://app.example.com')).status, 403, 'writes from the listed website are allowed');
    // cookies for a cross-site website need SameSite=None; Secure
    const cross = await setup({ corsOrigins: ['https://app.example.com'], cookieSameSite: 'none' });
    try {
      const r = await fetch(cross.base + '/api/auth/signup', { method: 'POST', headers: { 'content-type': 'application/json', 'x-swipe': '1', origin: 'https://app.example.com' }, body: JSON.stringify({ acceptTerms: true, name: 'Cross Site', email: 'cross@example.com', password: 'a-long-secret-phrase' }) });
      assert.equal(r.status, 201); const sc = r.headers.getSetCookie()[0];
      assert.match(sc, /SameSite=None/); assert.match(sc, /Secure/); assert.match(sc, /HttpOnly/); assert.match(sc, /^(__Host-)?sid=/);
    } finally { await cross.close(); }
  } finally { await S.close(); fs.rmSync(dist, { recursive: true, force: true }); }
});
