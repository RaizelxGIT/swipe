// Business logic shared by the routes: sessions, events, stock holds, order fulfilment.
const { HttpError } = require('./errors');
const { rid, randomToken, sha256 } = require('./security');
const { CATEGORY_LABEL } = require('./constants');
const { estimatePassedFeeKobo } = require('./fees');
const { LEGAL } = require('./legal');
const { refundDeadline } = require('./ledger');

const P = { projection: { _id: 0 } };
const SESSION_MS = 14 * 86400000;
const HOLD_MS = 20 * 60000;
const REF_RE = /^SW-[a-f0-9]{24}$/;
const CODE_RE = /^SWP-[A-F0-9]{16}$/;
const normCode = v => String(typeof v === 'string' ? v : '').trim().toUpperCase().replace(/\s+/g, '');

function createCore({ cols, gateways, config, notify }) {
  const note = (name, ...args) => { if (notify && notify[name]) notify[name](...args); }; // email is fire-and-forget
  /* ----- users & sessions ----- */
  // needsTerms / needsOrganiserTerms: this person has not yet accepted the CURRENT version of the documents (new account, or the text changed)
const publicUser = u => ({ id: u.id, name: u.name, email: u.email, tier: u.tier || 1, role: u.role || 'user', emailVerified: !!u.emailVerified, needsTerms: u.termsVersion !== LEGAL.terms, needsOrganiserTerms: u.organiserTermsVersion !== LEGAL.organiser });
  async function createSession(userId) {
    const token = randomToken(32), now = new Date();
    await cols.sessions.insertOne({ tokenHash: sha256(token), userId, createdAt: now, expiresAt: new Date(now.getTime() + SESSION_MS) });
    // At most 10 signed-in devices per account: the oldest ones are signed out (also clears expired sessions).
    const all = await cols.sessions.find({ userId }, P).sort({ createdAt: -1 }).toArray();
    const drop = all.filter((x, i) => i >= 10 || x.expiresAt < now).map(x => x.tokenHash);
    if (drop.length) await cols.sessions.deleteMany({ tokenHash: { $in: drop } });
    return { token, maxAge: SESSION_MS / 1000 };
  }
  async function userFromToken(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
    const s = await cols.sessions.findOne({ tokenHash: sha256(token) }, P);
    if (!s || s.expiresAt < new Date()) return null;
    const u = await cols.users.findOne({ id: s.userId }, P);
    return u ? publicUser(u) : null;
  }
  const destroySession = token => (typeof token === 'string' ? cols.sessions.deleteOne({ tokenHash: sha256(token) }) : null);

  /* ----- events ----- */
  const tierView = t => ({ id: t.id, name: t.name, description: t.description || '', price: t.price, remaining: Math.max(0, t.capacity - t.sold), soldOut: t.sold >= t.capacity });
  const eventCard = (e, tiers) => ({
    id: e.id, title: e.title, category: e.category, categoryLabel: CATEGORY_LABEL[e.category] || 'Other', venue: e.venue, city: e.city,
    startsAt: e.startsAt, endsAt: e.endsAt, imageUrl: e.imageId ? `/img/${e.imageId}` : null,
    minPrice: tiers.length ? Math.min(...tiers.map(t => t.price)) : null,
    soldOut: tiers.length > 0 && tiers.every(t => t.sold >= t.capacity)
  });
  async function recomputeMinPrice(eventId) {
    const tiers = await cols.tiers.find({ eventId }, P).toArray();
    await cols.events.updateOne({ id: eventId }, { $set: { minPrice: tiers.length ? Math.min(...tiers.map(t => t.price)) : null, updatedAt: new Date() } });
  }

  /* ----- stock holds ----- */
  async function reserve(tier, qty) {
    const hit = await cols.tiers.findOneAndUpdate({ id: tier.id, sold: { $lte: tier.capacity - qty } }, { $inc: { sold: qty } }, { returnDocument: 'after', ...P });
    return !!hit;
  }
  async function releaseOrder(ref, toStatus) {
    const o = await cols.orders.findOneAndUpdate({ ref, status: 'pending' }, { $set: { status: toStatus } }, { returnDocument: 'before', ...P });
    if (o) await cols.tiers.updateOne({ id: o.tierId }, { $inc: { sold: -o.quantity } });
    return !!o;
  }
  async function sweepHolds() {
    const now = new Date();
    const stale = await cols.orders.find({ status: 'pending', holdUntil: { $lt: now } }, P).limit(100).toArray();
    for (const o of stale) await releaseOrder(o.ref, 'expired');
    const stuck = await cols.orders.find({ status: 'issuing', issuingAt: { $lt: new Date(now.getTime() - 120000) } }, P).limit(50).toArray();
    for (const o of stuck) {
      await cols.tickets.deleteMany({ orderRef: o.ref });
      await cols.orders.updateOne({ ref: o.ref, status: 'issuing' }, { $set: { status: 'pending', holdUntil: new Date(Date.now() + 300000) } });
    }
  }

  /* ----- ledger ----- */
  async function ledgerAdd(entry) {
    try { await cols.ledger.insertOne({ ...entry, createdAt: new Date() }); }
    catch (e) { if (!e || e.code !== 11000) throw e; } // same key twice = already recorded
  }

  /* ----- orders ----- */
  const ticketsFor = order => cols.tickets.find({ orderRef: order.ref }, P).sort({ createdAt: 1 }).toArray();

  async function fulfillOrder(ref) {
    const order = await cols.orders.findOne({ ref }, P);
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status === 'paid') return ticketsFor(order);
    const prev = await cols.orders.findOneAndUpdate({ ref, status: { $in: ['pending', 'expired'] } }, { $set: { status: 'issuing', issuingAt: new Date() } }, { returnDocument: 'before', ...P });
    if (!prev) {
      const cur = await cols.orders.findOne({ ref }, P);
      if (cur && cur.status === 'paid') return ticketsFor(cur);
      if (cur && cur.status === 'refund_needed') throw new HttpError(409, 'These tickets sold out before your payment was confirmed. The organiser will refund you.');
      throw new HttpError(409, 'Your order is still being processed. Try again in a moment.');
    }
    // Payment landed for an event that was cancelled meanwhile: give the stock back and refund the whole payment.
    const evNow = await cols.events.findOne({ id: prev.eventId }, P);
    if (!evNow || evNow.status === 'cancelled') {
      if (prev.status === 'pending') await cols.tiers.updateOne({ id: prev.tierId }, { $inc: { sold: -prev.quantity } });
      let refunded = false;
      if (prev.amountKobo > 0) {
        try {
          const r = await gateways.forOrder(prev).refund({ order: prev, amountKobo: prev.amountKobo + (prev.customerFeeKobo || 0), reference: 'RF-' + ref, customerNote: 'Event cancelled', merchantNote: 'Payment arrived after the event was cancelled' });
          refunded = r.status !== 'manual' && r.status !== 'failed'; // "manual" stays in the admin's refund queue
        }
        catch (e) { console.error('Auto-refund failed for', ref, e.message); }
      }
      await cols.orders.updateOne({ ref }, { $set: { status: refunded ? 'refunded' : 'refund_needed' } });
      note('paymentNeedsRefund', prev);
      throw new HttpError(409, 'This event was cancelled. Your payment is being refunded.');
    }
    let reReserved = false;
    if (prev.status === 'expired') {
      const tier = await cols.tiers.findOne({ id: prev.tierId }, P);
      if (!tier || !(await reserve(tier, prev.quantity))) {
        await cols.orders.updateOne({ ref }, { $set: { status: 'refund_needed' } });
        note('paymentNeedsRefund', prev);
        throw new HttpError(409, 'These tickets sold out before your payment was confirmed. The organiser will refund you.');
      }
      reReserved = true;
    }
    const now = new Date();
    const tickets = Array.from({ length: prev.quantity }, () => ({
      code: 'SWP-' + rid(8).toUpperCase(), eventId: prev.eventId, tierId: prev.tierId, hostId: prev.hostId, orderRef: ref, buyerId: prev.buyerId || null,
      name: prev.name, email: prev.email, createdAt: now, usedAt: null, refundState: null
    }));
    try {
      await cols.tickets.insertMany(tickets.map(t => ({ ...t })));
      // Swipe's fee: a percentage of the ticket price, kept out of the organiser's earnings from the start. It becomes Swipe's money only
      // once the event is over, and goes back if the ticket is refunded or the event is cancelled (see lib/platform.js).
      const swipeFeePct = config.swipeFeePercent ?? 5;
      const swipeFeeKobo = prev.amountKobo > 0 ? Math.round((prev.amountKobo * swipeFeePct) / 100) : 0;
      await cols.orders.updateOne({ ref }, { $set: { status: 'paid', paidAt: now, swipeFeeKobo, swipeFeePct } });
      if (prev.amountKobo > 0) {
        // With Paystack's "Pass fees to customers" on, the customer paid the fee on top, so the organiser keeps the full ticket price.
        const organizerFee = Math.max(0, (prev.feeKobo || 0) - (prev.customerFeeKobo || 0));
        await ledgerAdd({ key: `sale:${ref}`, hostId: prev.hostId, eventId: prev.eventId, orderRef: ref, type: 'sale', amountKobo: prev.amountKobo - organizerFee, feeKobo: prev.feeKobo || 0, customerFeeKobo: prev.customerFeeKobo || 0 });
        if (swipeFeeKobo > 0) await ledgerAdd({ key: `fee:${ref}`, hostId: prev.hostId, eventId: prev.eventId, orderRef: ref, type: 'swipe_fee', amountKobo: -swipeFeeKobo });
      }
    } catch (e) {
      await cols.tickets.deleteMany({ orderRef: ref }).catch(() => {});
      if (reReserved) await cols.tiers.updateOne({ id: prev.tierId }, { $inc: { sold: -prev.quantity } }).catch(() => {});
      await cols.orders.updateOne({ ref }, { $set: { status: prev.status } }).catch(() => {});
      throw e;
    }
    note('ticketsIssued', { ...prev, status: 'paid' }, tickets);
    return tickets;
  }

  // gateway: the payment gateway the buyer picked (null is fine for free tickets). urls: { web, api } return addresses.
  async function createOrder({ event, tier, quantity, name, email, gateway, urls, buyerId, acceptedTerms }) {
    if (acceptedTerms !== true) throw new HttpError(400, 'Please agree to the Terms, Privacy Policy and refund policy to continue.');
    const now = new Date();
    if (event.status !== 'published') throw new HttpError(404, 'Event not found');
    if (event.endsAt < now) throw new HttpError(410, 'This event has ended');
    if (tier.eventId !== event.id) throw new HttpError(404, 'Ticket type not found');
    if (tier.price > 0 && !(gateway && gateway.enabled)) throw new HttpError(503, 'Card payments are not set up on this server yet.');
    if (!(await reserve(tier, quantity))) {
      const fresh = await cols.tiers.findOne({ id: tier.id }, P);
      const left = fresh ? Math.max(0, fresh.capacity - fresh.sold) : 0;
      throw new HttpError(409, left ? `Only ${left} ticket${left === 1 ? '' : 's'} left for ${tier.name}` : `${tier.name} is sold out`);
    }
    const ref = 'SW-' + rid(12);
    const amountKobo = tier.price * quantity * 100;
    // What the buyer agreed to, kept with the order as evidence: which version of the documents, when, and the refund policy that was shown to them.
    const refundSnapshot = event.refund && event.refund.enabled ? { mode: event.refund.mode || 'hours', deadline: refundDeadline(event) } : { mode: 'none', deadline: null };
    const agreed = { termsVersion: LEGAL.terms, termsAcceptedAt: now, refundSnapshot };
    const order = { ref, eventId: event.id, tierId: tier.id, hostId: event.hostId, buyerId: buyerId || null, ...agreed, quantity, unitPrice: tier.price, amountKobo, name, email, gateway: amountKobo > 0 ? gateway.id : null, status: 'pending', holdUntil: new Date(now.getTime() + HOLD_MS), createdAt: now };
    try { await cols.orders.insertOne({ ...order }); }
    catch (e) { await cols.tiers.updateOne({ id: tier.id }, { $inc: { sold: -quantity } }); throw e; }
    if (amountKobo === 0) return { tickets: await fulfillOrder(ref) };
    try {
      const init = await gateway.initialize({ reference: ref, amountKobo, email, name, urls, itemName: `${event.title} · ${tier.name}`, metadata: { eventId: event.id, tier: tier.name, quantity } });
      if (init.accessCode) await cols.orders.updateOne({ ref }, { $set: { accessCode: init.accessCode } });
      return { reference: ref, gateway: gateway.id, ...(init.authorizationUrl ? { authorizationUrl: init.authorizationUrl } : {}), ...(init.form ? { form: init.form } : {}) };
    } catch (e) { await releaseOrder(ref, 'failed'); throw e; }
  }

  // Called with the data the gateway confirmed (Paystack verify API / signed webhook, or an Interswitch requery).
  //   amount           what the customer was actually charged
  //   requestedAmount  Paystack only: the amount we asked for. With "Pass fees to customers" on in the Paystack dashboard,
  //                    Paystack charges price + its fee, so amount > requestedAmount and the difference is the customer's fee.
  async function confirmPaid(ref, { amount, currency, fees, requestedAmount, gatewayPaymentId }) {
    const order = await cols.orders.findOne({ ref }, P);
    if (!order) throw new HttpError(404, 'Order not found');
    const requested = Number.isInteger(requestedAmount) && requestedAmount > 0 ? requestedAmount : null;
    const fine = currency === 'NGN' && Number.isInteger(amount) && (requested === null ? amount === order.amountKobo : requested === order.amountKobo && amount >= requested);
    if (!fine) {
      console.error(`Payment mismatch for ${ref}: paid ${amount} ${currency} (asked for ${requested ?? amount}), expected ${order.amountKobo} NGN`);
      await cols.orders.updateOne({ ref, status: { $in: ['pending', 'expired'] } }, { $set: { flag: 'amount_mismatch' } });
      throw new HttpError(402, 'The amount paid does not match this order. Contact the organiser.');
    }
    const customerFeeKobo = requested === null ? 0 : amount - requested;
    // Paystack reports the processing fee it kept. Interswitch doesn't, so each gateway falls back to its own estimate.
    const feeKobo = Number.isInteger(fees) && fees >= 0 ? Math.max(fees, customerFeeKobo) : customerFeeKobo > 0 ? customerFeeKobo : gateways.forOrder(order).estimateFeeKobo(order.amountKobo);
    await cols.orders.updateOne({ ref }, { $set: { feeKobo, customerFeeKobo, paidKobo: amount, ...(gatewayPaymentId ? { gatewayPaymentId: String(gatewayPaymentId) } : {}) } });
    return fulfillOrder(ref);
  }

  // What the checkout will cost, for the buyer to see before they pay. Only Paystack with fee passing switched on adds a fee.
  function quote({ tier, quantity, gateway }) {
    const subtotalKobo = tier.price * quantity * 100;
    const feeKobo = gateway && gateway.id === 'paystack' && config.paystackPassFees && subtotalKobo > 0 ? estimatePassedFeeKobo(subtotalKobo) : 0;
    return { subtotal: subtotalKobo / 100, fee: feeKobo / 100, total: (subtotalKobo + feeKobo) / 100, feePassed: feeKobo > 0 };
  }

  // Hosting (and everything that moves money for an organiser) needs the current general terms AND the organiser terms.
  function assertHostTerms(user) {
    if (user.needsTerms || user.needsOrganiserTerms) throw new HttpError(403, 'Please accept the updated Terms' + (user.needsOrganiserTerms ? ' and the Organiser Terms' : '') + ' to continue.', { code: 'terms_required', needsTerms: user.needsTerms, needsOrganiserTerms: user.needsOrganiserTerms });
  }
  return { P, REF_RE, CODE_RE, normCode, quote, assertHostTerms, publicUser, ledgerAdd, createSession, userFromToken, destroySession, tierView, eventCard, recomputeMinPrice, reserve, releaseOrder, sweepHolds, ticketsFor, fulfillOrder, createOrder, confirmPaid };
}
module.exports = { createCore, P, REF_RE, CODE_RE, normCode };
