// Organiser tiers: what each level may do, and how organisers move up.
// Tune the numbers below to taste: everything else reads from this table.
const { HttpError } = require('./errors');

const TIERS = {
  1: { id: 1, name: 'Starter', maxTicketsPerEvent: 50, maxPrice: 4000, maxLiveEvents: 3, minRefundCutoffHours: 24, maxRefundCutoffHours: 7 * 24, maxAdvance: { days: 60 }, payout: { release: 'after_event', advancePct: 0 }, requires: 'Create an account' },
  2: { id: 2, name: 'Verified', maxTicketsPerEvent: 500, maxPrice: 25000, maxLiveEvents: 10, minRefundCutoffHours: 24, maxRefundCutoffHours: 14 * 24, maxAdvance: { months: 6 }, payout: { release: 'after_start', advancePct: 0 }, requires: 'Identity (KYC) approved' },
  3: { id: 3, name: 'Established', maxTicketsPerEvent: 2000, maxPrice: 100000, maxLiveEvents: 25, minRefundCutoffHours: 24, maxRefundCutoffHours: 30 * 24, maxAdvance: { months: 8 }, payout: { release: 'after_start', advancePct: 30 }, requires: '3 successful events, one with 100+ tickets' },
  4: { id: 4, name: 'Pro', maxTicketsPerEvent: 10000, maxPrice: 500000, maxLiveEvents: 50, minRefundCutoffHours: 24, maxRefundCutoffHours: 60 * 24, maxAdvance: { months: 12 }, payout: { release: 'after_start', advancePct: 50 }, requires: '10 successful events, three with 300+ tickets' },
  5: { id: 5, name: 'Elite', maxTicketsPerEvent: 100000, maxPrice: 5000000, maxLiveEvents: 200, minRefundCutoffHours: 24, maxRefundCutoffHours: 60 * 24, maxAdvance: { months: 12 }, payout: { release: 'after_start', advancePct: 70 }, requires: '25 successful events, five with 1,000+ tickets' }
};
// Organisers type their own refund deadline (hours before the event starts). Each tier has its own range; these are the outer bounds.
// Tier 1: 24h to 7 days, tier 2: up to 14 days, tier 3: up to 30 days, tiers 4 and 5: up to 60 days.
const REFUND_CUTOFF_BOUNDS = { min: 24, max: 60 * 24 };
const SUCCESS = { minTickets: 10, maxRefundRate: 0.2 };
const PROMOTION = { 3: { events: 3, size: 100, count: 1 }, 4: { events: 10, size: 300, count: 3 }, 5: { events: 25, size: 1000, count: 5 } };
const MAX_CANCEL_RATE = 0.2;

const tierById = n => TIERS[n] || TIERS[1];
const naira = n => '₦' + Number(n).toLocaleString('en-NG');
const payoutText = t => (t.payout.release === 'after_event' ? 'After the event ends' : t.payout.advancePct ? `${t.payout.advancePct}% once refunds close, the rest when the event starts` : 'When the event starts');
const publicTier = t => ({ id: t.id, name: t.name, maxTicketsPerEvent: t.maxTicketsPerEvent, maxPrice: t.maxPrice, maxLiveEvents: t.maxLiveEvents, minRefundCutoffHours: t.minRefundCutoffHours, maxRefundCutoffHours: t.maxRefundCutoffHours, maxAdvance: t.maxAdvance, maxAdvanceText: advanceText(t), payout: payoutText(t), advancePct: t.payout.advancePct, requires: t.requires });
const advanceText = t => (t.maxAdvance.days ? `${t.maxAdvance.days} days` : `${t.maxAdvance.months} months`);
const hoursText = h => (h % 24 === 0 ? `${h / 24} day${h === 24 ? '' : 's'}` : `${h} hours`);
const upgradeHint = t => (t.id === 1 ? ' Verify your identity to unlock higher limits.' : t.id < 5 ? ' Host more successful events to unlock higher limits.' : '');
const limitError = (t, msg) => new HttpError(403, msg + upgradeHint(t), { upgrade: t.id < 5, tier: t.id });

function assertWithinTier(tier, { ticketTypes = [], refund }) {
  const total = ticketTypes.reduce((s, x) => s + x.capacity, 0);
  if (total > tier.maxTicketsPerEvent) throw limitError(tier, `${tier.name} organisers can sell up to ${tier.maxTicketsPerEvent.toLocaleString('en-NG')} tickets per event (you set ${total.toLocaleString('en-NG')}).`);
  const top = Math.max(0, ...ticketTypes.map(x => x.price));
  if (top > tier.maxPrice) throw limitError(tier, `${tier.name} organisers can charge up to ${naira(tier.maxPrice)} per ticket.`);
  if (refund && refund.enabled) {
    if (refund.cutoffHours < tier.minRefundCutoffHours) throw limitError(tier, `Refunds must close at least ${hoursText(tier.minRefundCutoffHours)} (${tier.minRefundCutoffHours} hours) before the event.`);
    if (refund.cutoffHours > tier.maxRefundCutoffHours) throw limitError(tier, `${tier.name} organisers can close refunds up to ${hoursText(tier.maxRefundCutoffHours)} before the event, at most.`);
  }
}

/* ----- progression ----- */
function metricsFor({ events, tickets, now = new Date() }) {
  const live = new Map(), gone = new Map();
  for (const t of tickets) { const m = t.refundState === 'refunded' ? gone : live; m.set(t.eventId, (m.get(t.eventId) || 0) + 1); }
  const yearAgo = now.getTime() - 365 * 86400000;
  let successful = 0, ended = 0, cancelled = 0; const sizes = [];
  for (const e of events) {
    const sold = live.get(e.id) || 0, refunded = gone.get(e.id) || 0;
    if (e.status === 'cancelled') { if ((e.cancelledAt || e.updatedAt || now).getTime() >= yearAgo) cancelled++; continue; }
    if (e.status !== 'published' || e.endsAt >= now) continue;
    if (e.endsAt.getTime() >= yearAgo) ended++;
    const rate = sold + refunded ? refunded / (sold + refunded) : 0;
    if (sold >= SUCCESS.minTickets && rate <= SUCCESS.maxRefundRate) { successful++; sizes.push(sold); }
  }
  return { successful, sizes, ended, cancelled, cancelRate: ended + cancelled ? cancelled / (ended + cancelled) : 0 };
}
const meets = (m, n) => { const r = PROMOTION[n]; return m.successful >= r.events && m.sizes.filter(s => s >= r.size).length >= r.count && m.cancelRate <= MAX_CANCEL_RATE; };
function earnedTier(m, kycApproved) {
  if (!kycApproved) return 1;
  let t = 2;
  for (const n of [3, 4, 5]) { if (meets(m, n)) t = n; else break; }
  return t;
}
function progressTo(next, m, kycApproved) {
  if (!next || next > 5) return null;
  if (next === 2) return { tier: 2, items: [{ label: 'Identity verification approved', done: !!kycApproved }] };
  const r = PROMOTION[next];
  return { tier: next, items: [
    { label: `Successful events (${SUCCESS.minTickets}+ tickets, few refunds)`, current: m.successful, target: r.events, done: m.successful >= r.events },
    { label: `Events with ${r.size.toLocaleString('en-NG')}+ tickets sold`, current: m.sizes.filter(s => s >= r.size).length, target: r.count, done: m.sizes.filter(s => s >= r.size).length >= r.count },
    { label: 'Cancellation rate under 20%', current: Math.round(m.cancelRate * 100) + '%', target: '20%', done: m.cancelRate <= MAX_CANCEL_RATE }
  ] };
}
module.exports = { TIERS, REFUND_CUTOFF_BOUNDS, advanceText, hoursText, SUCCESS, PROMOTION, tierById, publicTier, payoutText, assertWithinTier, metricsFor, earnedTier, progressTo, naira };
