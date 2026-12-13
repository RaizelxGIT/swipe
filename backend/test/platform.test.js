// Swipe's own fee: 5% of ticket sales, claimable only once the event has finished, handed back on refunds and cancellations.
const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers');

let T;
test.before(async () => { T = await setup({}); });
test.after(async () => { await T.close(); });
const rev = async admin => (await admin.get('/api/admin/revenue')).body;
const feeOf = async ref => (await T.srv.cols.orders.findOne({ ref })).swipeFeeKobo;

test('Swipe takes 5% of the ticket price at the sale; the organiser earns the rest; buyers pay nothing extra', async () => {
  const admin = await T.signup('Fee Admin', { role: 'admin' });
  const host = await T.signup('Fee Organiser');
  const ev = await T.createEvent(host);
  const b = await T.buy(ev, 'Basic', 2, 'Fee Buyer');          // 2 x ₦4,000
  const o = await T.srv.cols.orders.findOne({ ref: b.ref });
  assert.equal(o.swipeFeeKobo, 40000); assert.equal(o.swipeFeePct, 5);
  assert.equal(T.log.init.at(-1).amount, 800000, 'the buyer is charged the ticket price only');
  const entries = await T.srv.cols.ledger.find({ orderRef: b.ref }).toArray();
  assert.equal(entries.find(x => x.type === 'swipe_fee').amountKobo, -40000);
  const fin = (await host.get('/api/host/finance')).body;
  assert.equal(fin.events[0].swipeFee, 400);
  assert.equal(fin.balance.locked, 7380, '₦8,000 minus the gateway fee minus Swipe\'s ₦400');
  const d = (await host.get(`/api/host/events/${ev.id}/dashboard`)).body;
  assert.equal(d.totals.swipeFee, 400);
  const free = await T.buy(ev, 'Free', 1, 'Free Guest');
  const freeOrder = await T.srv.cols.orders.findOne({ ref: (await T.srv.cols.tickets.findOne({ code: free.codes[0] })).orderRef });
  assert.equal(freeOrder.swipeFeeKobo, 0, 'free tickets carry no fee');
  // the fee is on the way until the event finishes
  const r1 = await rev(admin);
  assert.equal(r1.percent, 5); assert.ok(r1.totals.onTheWay >= 40000); assert.equal(r1.totals.claimable, 0);
  assert.ok(r1.upcoming.some(u => u.title === 'Pool Splash'));
});

test('the fee only becomes Swipe\'s when the event has finished, and can then be claimed once', async () => {
  const admin = await T.signup('Claim Admin', { role: 'admin' });
  const host = await T.signup('Claim Organiser');
  const ev = await T.createEvent(host);
  await T.buy(ev, 'Basic', 3, 'Claim Buyer');                   // fee: 5% of ₦12,000 = ₦600
  const before = await rev(admin);
  assert.equal((await admin.post('/api/admin/revenue/claim', {})).status, before.totals.claimable > 0 ? 200 : 409);
  const base = await rev(admin);
  await T.srv.cols.events.updateOne({ id: ev.id }, { $set: { startsAt: new Date(Date.now() - 7200000), endsAt: new Date(Date.now() - 60000) } });
  const after = await rev(admin);
  assert.equal(after.totals.earned - base.totals.earned, 60000, 'now earned');
  assert.equal(after.totals.onTheWay - base.totals.onTheWay, -60000, 'and no longer on the way');
  assert.equal(after.totals.claimable, after.totals.earned - after.totals.claimed);
  const claimable = after.totals.claimable;
  assert.equal((await admin.post('/api/admin/revenue/claim', { amount: Math.ceil(claimable / 100) + 1 })).status, 409, 'cannot claim more than is earned');
  assert.equal((await admin.post('/api/admin/revenue/claim', { amount: 100, note: 'First withdrawal' })).status, 200);
  const r2 = await rev(admin);
  assert.equal(r2.totals.claimed, after.totals.claimed + 10000);
  assert.equal(r2.totals.claimable, claimable - 10000);
  assert.equal(r2.claims[0].note, 'First withdrawal');
  assert.equal((await admin.post('/api/admin/revenue/claim', {})).status, 200, 'claim the rest');
  assert.equal((await rev(admin)).totals.claimable, 0);
  assert.equal((await admin.post('/api/admin/revenue/claim', {})).status, 409, 'nothing left');
  // only admins see any of this
  assert.equal((await host.get('/api/admin/revenue')).status, 404);
  assert.equal((await host.post('/api/admin/revenue/claim', {})).status, 404);
});

test('a refunded ticket gives its share of the fee back; a cancelled event gives all of it back', async () => {
  const admin = await T.signup('Back Admin', { role: 'admin' });
  const host = await T.signup('Back Organiser', { tier: 2 });
  const ev = await T.createEvent(host);
  const b = await T.buy(ev, 'Basic', 2, 'Back Buyer');
  const start = await rev(admin);
  const r = await b.client.post(`/api/tickets/${b.codes[0]}/refund`, { email: b.email });
  assert.equal(r.status, 200);
  const mid = await rev(admin);
  assert.equal(mid.totals.onTheWay - start.totals.onTheWay, -20000, 'the refunded ticket no longer carries a fee');
  assert.equal(mid.totals.givenBack - start.totals.givenBack, 20000);
  assert.equal((await host.get('/api/host/finance')).body.events[0].swipeFee, 200);
  const pv = (await host.get(`/api/host/events/${ev.id}/cancel-preview`)).body;
  assert.equal(pv.swipeFeeBack, 200, 'the dialog tells the organiser Swipe returns its fee');
  await host.post(`/api/host/events/${ev.id}/cancel`, { confirmFee: true });
  assert.ok(await T.waitFor(async () => (await T.srv.cols.tickets.countDocuments({ eventId: ev.id, refundState: 'refunded' })) === 2));
  const end = await rev(admin);
  assert.equal(end.totals.onTheWay, start.totals.onTheWay - 40000, 'nothing is left of this event\'s fee');
  const fees = (await T.srv.cols.ledger.find({ eventId: ev.id }).toArray()).filter(x => x.type.startsWith('swipe_fee')).reduce((s, x) => s + x.amountKobo, 0);
  assert.equal(fees, 0);
  const net = (await T.srv.cols.ledger.find({ orderRef: b.ref }).toArray()).reduce((s, x) => s + x.amountKobo, 0);
  assert.ok(net < 0 && net > -30000, 'the organiser is only out the gateway fees');
});

test('the admin dashboard shows what Swipe holds for organisers and what organisers owe', async () => {
  const admin = await T.signup('Hold Admin', { role: 'admin' });
  const host = await T.signup('Hold Organiser', { tier: 2 });
  const ev = await T.createEvent(host);
  await T.buy(ev, 'Basic', 2, 'Hold Buyer');
  const a = await rev(admin);
  assert.ok(a.holding.owedToOrganisers >= 73800);
  const debtor = await T.signup('Debtor Organiser', { tier: 2 });
  const ev2 = await T.createEvent(debtor);
  await T.buy(ev2, 'Basic', 2, 'Debt Buyer');
  await debtor.post(`/api/host/events/${ev2.id}/cancel`, { confirmFee: true });
  assert.ok(await T.waitFor(async () => (await T.srv.cols.tickets.countDocuments({ eventId: ev2.id, refundState: 'refunded' })) === 2));
  const b = await rev(admin);
  assert.ok(b.holding.organiserDebt > 0); assert.ok(b.debtors.some(d => d.email === debtor.email));
  assert.ok(b.totals.ticketSales >= 0 && Array.isArray(b.byMonth) && Array.isArray(b.topEvents));
});

test('the fee rate is configurable and an old order keeps the rate it was sold at', async () => {
  const host = await T.signup('Rate Organiser');
  const ev = await T.createEvent(host);
  const first = await T.buy(ev, 'Basic', 1, 'Rate One');
  T.srv.app.config.swipeFeePercent = 10;
  try {
    const second = await T.buy(ev, 'Basic', 1, 'Rate Two');
    assert.equal(await feeOf(second.ref), 40000);
    assert.equal(await feeOf(first.ref), 20000, 'earlier sales are unchanged');
  } finally { T.srv.app.config.swipeFeePercent = 5; }
});
