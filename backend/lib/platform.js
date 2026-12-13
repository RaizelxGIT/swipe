// Swipe's own money: the fee taken from ticket sales, what is already Swipe's, what is still on its way, and what Swipe holds for others.
//
// The fee is booked with every sale (ledger type 'swipe_fee', negative on the organiser's side) and given back, per ticket, when a ticket is
// refunded or the event is cancelled ('swipe_fee_reversal'). Because it is deducted up front, organisers can never withdraw it.
//   on the way   fees on events that have not finished yet (upcoming, or running now)
//   earned       fees on events that have finished: this is Swipe's to claim
//   claimed      what an admin has recorded as taken out
//   claimable    earned - claimed
// A cancelled event has no fee at all: everything was given back.
const { HttpError } = require('./errors');
const { rid } = require('./security');
const { computeBalance } = require('./ledger');
const { tierById } = require('./tiers');

const P = { projection: { _id: 0 } };
const isFee = e => e.type === 'swipe_fee' || e.type === 'swipe_fee_reversal';
const monthKey = d => new Date(new Date(d).getTime() + 3600000).toISOString().slice(0, 7); // Lagos month

function createPlatform({ cols }) {
  async function report(now = new Date()) {
    const [events, entries, claims, payouts, users, debtPayments, orders, refunds] = await Promise.all([
      cols.events.find({}, P).toArray(), cols.ledger.find({}, P).toArray(), cols.platformClaims.find({}, P).sort({ createdAt: -1 }).toArray(),
      cols.payouts.find({}, P).toArray(), cols.users.find({}, { projection: { _id: 0, id: 1, tier: 1 } }).toArray(),
      cols.debtPayments.find({ status: 'paid' }, P).toArray(), cols.orders.find({ status: 'paid' }, { projection: { _id: 0, amountKobo: 1, swipeFeeKobo: 1 } }).toArray(), cols.refunds.find({}, { projection: { _id: 0, ticketKobo: 1, refundKobo: 1 } }).toArray()
    ]);
    const evById = new Map(events.map(e => [e.id, e]));
    const feeBy = new Map(); let charged = 0, reversed = 0;
    for (const e of entries) {
      if (!isFee(e)) continue;
      feeBy.set(e.eventId, (feeBy.get(e.eventId) || 0) - e.amountKobo);
      if (e.type === 'swipe_fee') charged += -e.amountKobo; else reversed += e.amountKobo;
    }
    const finished = e => e.status === 'published' && new Date(e.endsAt) <= now;
    let earned = 0, onTheWay = 0, completedEvents = 0;
    const upcoming = [], done = [], months = new Map();
    for (const [eventId, fee] of feeBy) {
      const e = evById.get(eventId);
      if (!e || e.status === 'cancelled' || fee <= 0) continue;
      if (finished(e)) { earned += fee; completedEvents++; done.push({ eventId, title: e.title, endedAt: e.endsAt, fee }); months.set(monthKey(e.endsAt), (months.get(monthKey(e.endsAt)) || 0) + fee); }
      else { onTheWay += fee; upcoming.push({ eventId, title: e.title, startsAt: e.startsAt, claimableFrom: e.endsAt, fee, status: new Date(e.startsAt) <= now ? 'happening now' : 'upcoming' }); }
    }
    const claimed = claims.reduce((s, c) => s + c.amountKobo, 0);
    // what Swipe holds for organisers (and what organisers owe back after cancelling)
    const byHost = new Map();
    const add = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
    const evs = new Map(), ens = new Map(), pos = new Map(), dps = new Map();
    events.forEach(e => add(evs, e.hostId, e)); entries.forEach(e => add(ens, e.hostId, e)); payouts.forEach(x => add(pos, x.hostId, x)); debtPayments.forEach(d => add(dps, d.hostId, d));
    const tierOf = new Map(users.map(u => [u.id, u.tier || 1]));
    let owedToOrganisers = 0, owedBySwipeLocked = 0, organiserDebt = 0, payoutsWaiting = 0, paidOut = 0; const debtors = [];
    for (const hostId of new Set([...evs.keys(), ...ens.keys()])) {
      const b = computeBalance({ events: evs.get(hostId) || [], entries: ens.get(hostId) || [], payouts: pos.get(hostId) || [], debtPayments: dps.get(hostId) || [], tier: tierById(tierOf.get(hostId) || 1), now });
      owedToOrganisers += Math.max(0, b.available) + b.locked + b.requested; owedBySwipeLocked += b.locked; payoutsWaiting += b.requested; paidOut += b.paidOut;
      if (b.debt > 0) { organiserDebt += b.debt; debtors.push({ hostId, debt: b.debt }); }
    }
    const names = new Map((await cols.users.find({ id: { $in: debtors.map(d => d.hostId) } }, { projection: { _id: 0, id: 1, name: 1, email: 1 } }).toArray()).map(u => [u.id, u]));
    const sales = orders.reduce((s, o) => s + o.amountKobo, 0) - refunds.reduce((s, r) => s + (r.ticketKobo ?? r.refundKobo), 0);
    return {
      totals: { earned, claimed, claimable: Math.max(0, earned - claimed), onTheWay, everCharged: charged, givenBack: reversed, completedEvents, ticketSales: sales },
      holding: { owedToOrganisers, ofWhichLocked: owedBySwipeLocked, payoutsWaiting, paidOut, organiserDebt },
      upcoming: upcoming.sort((a, b) => new Date(a.claimableFrom) - new Date(b.claimableFrom)).slice(0, 15),
      topEvents: done.sort((a, b) => b.fee - a.fee).slice(0, 10),
      byMonth: [...months].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-6).map(([month, fee]) => ({ month, fee })),
      debtors: debtors.sort((a, b) => b.debt - a.debt).slice(0, 10).map(d => ({ ...d, name: (names.get(d.hostId) || {}).name || 'Unknown', email: (names.get(d.hostId) || {}).email || '' })),
      claims: claims.slice(0, 15).map(c => ({ id: c.id, amount: c.amountKobo, note: c.note || '', at: c.createdAt }))
    };
  }

  // Records that an admin took `amountKobo` of Swipe's earned fees out of the gateway balance. Only earned money can be claimed.
  async function claim({ amountKobo, note, adminId }) {
    const before = await report();
    if (!(before.totals.claimable > 0)) throw new HttpError(409, 'Nothing is claimable yet. Swipe can only claim a fee after its event has finished.');
    const want = amountKobo === undefined ? before.totals.claimable : amountKobo;
    if (!Number.isInteger(want) || want <= 0) throw new HttpError(400, 'Enter an amount to claim.');
    if (want > before.totals.claimable) throw new HttpError(409, `Only ₦${(before.totals.claimable / 100).toLocaleString('en-NG')} can be claimed right now.`);
    const id = rid(8);
    await cols.platformClaims.insertOne({ id, amountKobo: want, note: note || '', adminId, createdAt: new Date() });
    // two admins claiming at the same moment: if together they took too much, the later record is undone
    const after = await report();
    if (after.totals.claimed > after.totals.earned) { await cols.platformClaims.deleteOne({ id }); throw new HttpError(409, 'Someone else just claimed. Refresh and check what is left.'); }
    return { id, amountKobo: want };
  }
  return { report, claim };
}
module.exports = { createPlatform };
