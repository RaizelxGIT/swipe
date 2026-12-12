// Pure functions that turn orders/tickets/tiers into dashboard numbers.
const { LAGOS_MS } = require('./constants');
const dayKey = d => new Date(new Date(d).getTime() + LAGOS_MS).toISOString().slice(0, 10);

function salesByDay(orders, days = 30, now = new Date()) {
  const out = [], idx = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const k = dayKey(new Date(now.getTime() - i * 86400000));
    idx.set(k, out.length); out.push({ date: k, tickets: 0, revenue: 0 });
  }
  for (const o of orders) {
    if (o.status !== 'paid' || !o.paidAt) continue;
    const i = idx.get(dayKey(o.paidAt));
    if (i !== undefined) { out[i].tickets += o.quantity; out[i].revenue += o.amountKobo / 100; }
  }
  return out;
}

const isLive = t => t.refundState !== 'refunded';
// Revenue counts the TICKET part of a refund only: a processing fee the customer paid on top was never part of sales.
const refundedKobo = (refunds, pick = () => true) => refunds.filter(pick).reduce((s, r) => s + (r.ticketKobo ?? r.refundKobo), 0);

function tierStats(tiers, orders, tickets, refunds = []) {
  return tiers.map(t => {
    const all = tickets.filter(x => x.tierId === t.id), mine = all.filter(isLive);
    const gross = orders.filter(o => o.status === 'paid' && o.tierId === t.id).reduce((s, o) => s + o.amountKobo, 0);
    return { id: t.id, name: t.name, description: t.description || '', price: t.price, capacity: t.capacity, sold: mine.length, refunded: all.length - mine.length, held: Math.max(0, t.sold - mine.length), revenue: (gross - refundedKobo(refunds, r => r.tierId === t.id)) / 100, checkedIn: mine.filter(x => x.usedAt).length };
  });
}

// revenue = money from sales minus money handed back to buyers (before Paystack's own fees)
function totals(tiers, orders, tickets, refunds = []) {
  const live = tickets.filter(isLive);
  const gross = orders.filter(o => o.status === 'paid').reduce((s, o) => s + o.amountKobo, 0);
  return {
    ticketsSold: live.length,
    refundedTickets: tickets.length - live.length,
    capacity: tiers.reduce((s, t) => s + t.capacity, 0),
    revenue: (gross - refundedKobo(refunds)) / 100,
    refundedAmount: refundedKobo(refunds) / 100,
    checkedIn: live.filter(x => x.usedAt).length
  };
}
module.exports = { dayKey, salesByDay, tierStats, totals };
