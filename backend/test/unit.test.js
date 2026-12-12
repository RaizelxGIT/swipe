const { test } = require('node:test');
const assert = require('node:assert/strict');
const { estimateFeeKobo, refundBreakdown } = require('../lib/fees');
const { TIERS, assertWithinTier, metricsFor, earnedTier, progressTo } = require('../lib/tiers');
const { computeBalance, releasable, refundDeadline } = require('../lib/ledger');
const { createVault, generateKey } = require('../lib/vault');
const { clientIp } = require('../lib/security');

const naira = n => n * 100, H = 3600000, D = 24 * H;

test('Paystack fee estimate: 1.5% + ₦100 (waived under ₦2,500), capped at ₦2,000', () => {
  assert.equal(estimateFeeKobo(naira(1000)), naira(15));
  assert.equal(estimateFeeKobo(naira(4000)), naira(160));
  assert.equal(estimateFeeKobo(naira(2500)), naira(137.5));
  assert.equal(estimateFeeKobo(naira(500000)), naira(2000));
  assert.equal(estimateFeeKobo(0), 0);
});

test('refund breakdown: buyer carries the fee share, organiser carries it on cancellation', () => {
  const base = { unitKobo: naira(4000), orderAmountKobo: naira(8000), orderFeeKobo: naira(220) };
  const buyer = refundBreakdown({ ...base, mode: 'buyer' });
  assert.equal(buyer.feeKobo, naira(110)); assert.equal(buyer.refundKobo, naira(3890)); assert.equal(buyer.organizerCostKobo, 0);
  const org = refundBreakdown({ ...base, mode: 'organizer' });
  assert.equal(org.refundKobo, naira(4000)); assert.equal(org.organizerCostKobo, naira(110));
  assert.equal(refundBreakdown({ unitKobo: 0, orderAmountKobo: 0, orderFeeKobo: 0, mode: 'buyer' }).refundKobo, 0);
});

test('tier limits are enforced with an upgrade hint', () => {
  const t1 = TIERS[1];
  assert.throws(() => assertWithinTier(t1, { ticketTypes: [{ price: 1000, capacity: 51 }] }), /up to 50 tickets.*Verify your identity/);
  assert.throws(() => assertWithinTier(t1, { ticketTypes: [{ price: 4001, capacity: 10 }] }), /₦4,000 per ticket/);
  assert.throws(() => assertWithinTier(t1, { ticketTypes: [{ price: 100, capacity: 10 }], refund: { enabled: true, cutoffHours: 12 } }), /at least 1 day \(24 hours\)/);
  assert.doesNotThrow(() => assertWithinTier(t1, { ticketTypes: [{ price: 4000, capacity: 30 }, { price: 0, capacity: 20 }], refund: { enabled: true, cutoffHours: 24 } }));
  assert.doesNotThrow(() => assertWithinTier(t1, { ticketTypes: [{ price: 4000, capacity: 50 }], refund: { enabled: false } }));
  assert.doesNotThrow(() => assertWithinTier(TIERS[2], { ticketTypes: [{ price: 25000, capacity: 500 }], refund: { enabled: true, cutoffHours: 14 * 24 } }));
  assert.throws(() => assertWithinTier(TIERS[2], { refund: { enabled: true, cutoffHours: 14 * 24 + 1 } }), /up to 14 days/);
});

test('tier progression 1 -> 5 from successful events and their size', () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const mk = (n, size, extra = {}) => {
    const events = [], tickets = [];
    for (let i = 0; i < n; i++) {
      const id = 'e' + i + (extra.tag || ''); events.push({ id, status: 'published', startsAt: new Date(now - 30 * D), endsAt: new Date(now - 29 * D) });
      for (let j = 0; j < size; j++) tickets.push({ eventId: id, refundState: null });
    }
    return { events, tickets };
  };
  assert.equal(earnedTier(metricsFor({ ...mk(30, 2000), now }), false), 1, 'no KYC = stays Starter');
  assert.equal(earnedTier(metricsFor({ ...mk(1, 50), now }), true), 2);
  assert.equal(earnedTier(metricsFor({ ...mk(3, 100), now }), true), 3);
  assert.equal(earnedTier(metricsFor({ ...mk(3, 50), now }), true), 2, 'needs one 100+ event');
  assert.equal(earnedTier(metricsFor({ ...mk(10, 300), now }), true), 4);
  assert.equal(earnedTier(metricsFor({ ...mk(25, 1000), now }), true), 5);
  const m = mk(3, 100); m.tickets.slice(0, 150).forEach(t => { t.refundState = 'refunded'; });
  assert.equal(metricsFor({ ...m, now }).successful, 1);
  const c = mk(3, 100); c.events.push({ id: 'x', status: 'cancelled', startsAt: new Date(now - D), endsAt: new Date(now - D / 2), cancelledAt: new Date(now - D) }, { id: 'y', status: 'cancelled', startsAt: new Date(now - D), endsAt: new Date(now - D / 2), cancelledAt: new Date(now - D) });
  assert.equal(earnedTier(metricsFor({ ...c, now }), true), 2, 'high cancellation rate blocks promotion');
  const p = progressTo(3, metricsFor({ ...mk(1, 120), now }), true);
  assert.equal(p.items[0].current, 1); assert.equal(p.items[0].target, 3); assert.equal(p.items[0].done, false);
  assert.equal(progressTo(6, {}, true), null);
});

test('payout release rules by tier', () => {
  const start = new Date('2026-12-10T18:00:00Z'), end = new Date('2026-12-10T23:00:00Z');
  const ev = { id: 'a', status: 'published', startsAt: start, endsAt: end, refund: { enabled: true, cutoffHours: 24 } };
  const at = ms => new Date(start.getTime() + ms);
  assert.equal(releasable(ev, 1000, TIERS[1], at(-2 * D)), 0);
  assert.equal(releasable(ev, 1000, TIERS[1], at(1 * H)), 0, 'Starter waits for the end');
  assert.equal(releasable(ev, 1000, TIERS[1], at(6 * H)), 1000);
  assert.equal(releasable(ev, 1000, TIERS[2], at(-2 * D)), 0);
  assert.equal(releasable(ev, 1000, TIERS[2], at(1 * H)), 1000, 'Verified gets paid at start');
  assert.equal(releasable(ev, 1000, TIERS[3], at(-2 * D)), 0, 'before refunds close');
  assert.equal(releasable(ev, 1000, TIERS[3], at(-23 * H)), 300, 'advance once refunds closed');
  assert.equal(releasable(ev, 1000, TIERS[5], at(-23 * H)), 700);
  assert.equal(releasable({ ...ev, status: 'cancelled' }, -500, TIERS[1], at(-2 * D)), -500, 'debts apply at once');
  assert.deepEqual(refundDeadline(ev), at(-24 * H));
  assert.equal(refundDeadline({ ...ev, refund: { enabled: false } }), null);
});

test('balance: releases, subtracts payouts and shows what is still locked', () => {
  const start = new Date('2026-12-10T18:00:00Z'), end = new Date('2026-12-10T23:00:00Z');
  const e1 = { id: 'e1', title: 'A', status: 'published', startsAt: start, endsAt: end, refund: { enabled: false } };
  const e2 = { id: 'e2', title: 'B', status: 'cancelled', startsAt: start, endsAt: end };
  const entries = [{ eventId: 'e1', amountKobo: 100000 }, { eventId: 'e1', amountKobo: 50000 }, { eventId: 'e2', amountKobo: -2000 }];
  const before = computeBalance({ events: [e1, e2], entries, payouts: [], tier: TIERS[1], now: new Date(start - D) });
  assert.equal(before.available, -2000); assert.equal(before.locked, 150000); assert.ok(before.debt === 2000);
  const after = computeBalance({ events: [e1, e2], entries, payouts: [{ status: 'requested', amountKobo: 50000 }, { status: 'paid', amountKobo: 10000 }, { status: 'rejected', amountKobo: 99999 }], tier: TIERS[1], now: new Date(end.getTime() + H) });
  assert.equal(after.available, 148000 - 60000); assert.equal(after.paidOut, 10000); assert.equal(after.requested, 50000); assert.equal(after.locked, 0);
});

test('vault encrypts and detects tampering', () => {
  const v = createVault(generateKey());
  const blob = v.encrypt('A12345678'); assert.ok(blob.startsWith('v1:')); assert.ok(!blob.includes('A12345678'));
  assert.equal(v.decrypt(blob), 'A12345678');
  assert.notEqual(v.encrypt('x'), v.encrypt('x'));
  const bad = blob.slice(0, -2) + (blob.endsWith('AA') ? 'BB' : 'AA');
  assert.throws(() => v.decrypt(bad));
  assert.equal(createVault('').enabled, false);
  assert.throws(() => createVault('').encrypt('x'));
});

test('client IP honours exactly the number of trusted proxies', () => {
  const req = xff => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: '10.0.0.9' } });
  assert.equal(clientIp(req('1.1.1.1, 2.2.2.2'), 0), '10.0.0.9', 'no proxy: ignore the header (it can be forged)');
  assert.equal(clientIp(req('6.6.6.6, 1.1.1.1'), 1), '1.1.1.1', 'one proxy: the entry it appended, not what the client claimed');
  assert.equal(clientIp(req('1.1.1.1, 3.3.3.3'), 2), '1.1.1.1', 'two proxies');
  assert.equal(clientIp(req('1.1.1.1'), 2), '1.1.1.1');
  assert.equal(clientIp(req(''), 1), '10.0.0.9');
  assert.equal(clientIp(req('1.1.1.1'), true), '1.1.1.1');
});
