// Organiser money: what has been earned, what is released for withdrawal under their tier, and what is still locked.
// When buyers can no longer get a refund (null = no refunds). Policies: 'start' (until the event starts), 'end' (until it ends),
// 'custom' (an exact time the organiser picked), or older events with "N hours before the start".
const refundDeadline = e => {
  const r = e.refund;
  if (!r || !r.enabled) return null;
  if (r.mode === 'end') return new Date(e.endsAt);
  if (r.mode === 'custom' && r.customAt) return new Date(r.customAt);
  return new Date(new Date(e.startsAt).getTime() - (r.cutoffHours || 0) * 3600000);
};

function releasable(event, net, tier, now) {
  if (net <= 0) return net;                       // money owed (e.g. fees on a cancelled event) applies immediately
  if (event.status === 'cancelled') return net;
  if (tier.payout.release === 'after_event') return now >= event.endsAt ? net : 0;
  // Money is never released while buyers can still ask for it back: if refunds stay open past the start, wait for the deadline.
  const closes = refundDeadline(event);
  const holdUntil = closes && closes > event.startsAt ? closes : event.startsAt;
  if (now >= holdUntil) return net;
  if (tier.payout.advancePct > 0) {
    const c = closes || new Date(event.startsAt.getTime() - 24 * 3600000); // no-refund events: still keep a 24h safety margin
    if (now >= c) return Math.floor((net * tier.payout.advancePct) / 100);
  }
  return 0;
}
function releaseNote(event, tier, now) {
  if (event.status === 'cancelled') return 'Event cancelled';
  if (tier.payout.release === 'after_event') return now >= event.endsAt ? 'Released' : 'Released after the event ends';
  const closes = refundDeadline(event);
  if (closes && closes > event.startsAt) return now >= closes ? 'Released' : 'Released when refunds close';
  if (now >= event.startsAt) return 'Released';
  return tier.payout.advancePct ? `${tier.payout.advancePct}% once refunds close, the rest when the event starts` : 'Released when the event starts';
}

function computeBalance({ events, entries, payouts, debtPayments = [], tier, now = new Date() }) {
  const net = new Map(), fee = new Map();
  for (const e of entries) {
    net.set(e.eventId, (net.get(e.eventId) || 0) + e.amountKobo);
    if (e.type === 'swipe_fee' || e.type === 'swipe_fee_reversal') fee.set(e.eventId, (fee.get(e.eventId) || 0) - e.amountKobo); // what Swipe keeps on this event
  }
  let released = 0, locked = 0;
  const perEvent = [];
  for (const ev of events) {
    const n = net.get(ev.id) || 0;
    if (!n && ev.status === 'draft') continue;
    const r = releasable(ev, n, tier, now);
    released += r; locked += Math.max(0, n - Math.max(0, r));
    perEvent.push({ eventId: ev.id, title: ev.title, status: ev.status, net: n, swipeFee: fee.get(ev.id) || 0, released: r, locked: Math.max(0, n - Math.max(0, r)), note: releaseNote(ev, tier, now), refundDeadline: refundDeadline(ev) });
  }
  const paidOut = payouts.filter(p => p.status === 'paid').reduce((s, p) => s + p.amountKobo, 0);
  const requested = payouts.filter(p => p.status === 'requested').reduce((s, p) => s + p.amountKobo, 0);
  // Money the organiser paid back through the gateway after a cancellation (see lib/finance.js)
  const repaid = debtPayments.filter(d => d.status === 'paid').reduce((s, d) => s + d.creditKobo, 0);
  const available = released - paidOut - requested + repaid;
  return { available, locked, paidOut, requested, repaid, earned: [...net.values()].reduce((s, x) => s + x, 0), debt: available < 0 ? -available : 0, perEvent };
}
module.exports = { refundDeadline, releasable, computeBalance };
