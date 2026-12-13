// Refunds: buyer-requested refunds, organiser cancellations, and gateway refund status updates.
const { HttpError } = require('./errors');
const { rid } = require('./security');
const { refundBreakdown } = require('./fees');
const { refundDeadline } = require('./ledger');

const STALE_MS = 5 * 60000;

function createRefunds({ cols, gateways, core, notify }) {
  const note = (name, ...args) => { if (notify && notify[name]) notify[name](...args); };
  const P = core.P;
  const loadTicketContext = async ticket => {
    const [order, event] = await Promise.all([cols.orders.findOne({ ref: ticket.orderRef }, P), cols.events.findOne({ id: ticket.eventId }, P)]);
    return { order, event };
  };

  // Can this ticket be refunded by its buyer right now, and for how much?
  function eligibility({ ticket, event, order, now = new Date() }) {
    const unitKobo = order ? order.unitPrice * 100 : 0;
    const bd = order ? refundBreakdown({ unitKobo, orderAmountKobo: order.amountKobo, orderFeeKobo: order.feeKobo, orderCustomerFeeKobo: order.customerFeeKobo, mode: 'buyer' }) : { refundKobo: 0, feeKobo: 0 };
    const out = { ok: false, reason: '', message: '', deadline: null, unitKobo, refundKobo: bd.refundKobo, feeKobo: bd.feeKobo };
    const no = (reason, message) => ({ ...out, reason, message });
    if (ticket.refundState === 'refunded') return no('already_refunded', 'This ticket has already been refunded.');
    if (event.status === 'cancelled') return no('event_cancelled', 'This event was cancelled. Refunds are issued automatically.');
    if (ticket.usedAt) return no('used', 'This ticket has already been used to enter.');
    if (!event.refund || !event.refund.enabled) return no('not_offered', 'The organiser does not offer refunds for this event.');
    const deadline = refundDeadline(event);
    out.deadline = deadline;
    if (now > deadline) return no('window_closed', 'The refund window for this event has closed.');
    return { ...out, ok: true };
  }

  async function finishRefund(ticket, order, mode, bd) {
    const now = new Date();
    await cols.tickets.updateOne({ code: ticket.code }, { $set: { refundState: 'refunded', refundedAt: now } });
    await cols.tiers.updateOne({ id: ticket.tierId }, { $inc: { sold: -1 } });
    try {
      await cols.refunds.insertOne({ id: rid(8), ref: 'RF-' + ticket.code, code: ticket.code, orderRef: order.ref, eventId: ticket.eventId, hostId: ticket.hostId, tierId: ticket.tierId, mode, unitKobo: order.unitPrice * 100, refundKobo: bd.refundKobo, ticketKobo: bd.ticketKobo, customerFeeKobo: bd.customerFeeKobo || 0, feeKobo: bd.feeKobo, status: bd.status, createdAt: now });
    } catch (e) { if (!e || e.code !== 11000) throw e; }
    if (order.unitPrice > 0) await core.ledgerAdd({ key: `refund:${ticket.code}`, hostId: ticket.hostId, eventId: ticket.eventId, orderRef: order.ref, type: 'refund', amountKobo: -bd.refundKobo });
    // Swipe earns on tickets that stand. A refunded ticket (by the buyer, or because the event was cancelled) gives its share of the fee back.
    const back = order.swipeFeeKobo > 0 && order.amountKobo > 0 ? Math.round((order.swipeFeeKobo * order.unitPrice * 100) / order.amountKobo) : 0;
    if (back > 0) await core.ledgerAdd({ key: `feeback:${ticket.code}`, hostId: ticket.hostId, eventId: ticket.eventId, orderRef: order.ref, type: 'swipe_fee_reversal', amountKobo: back });
  }

  // mode: 'buyer' (checks the window and that the ticket is unused) or 'organizer' (event cancelled: refund in full).
  async function refundTicket(code, mode, { resume = false } = {}) {
    const ticket = await cols.tickets.findOne({ code }, P);
    if (!ticket) throw new HttpError(404, 'Ticket not found');
    const { order, event } = await loadTicketContext(ticket);
    if (!order || !event) throw new HttpError(404, 'Order not found');
    if (mode === 'buyer' && !resume) {
      const el = eligibility({ ticket, event, order });
      if (!el.ok) throw new HttpError(409, el.message, { reason: el.reason });
    }
    const stale = new Date(Date.now() - STALE_MS);
    const filter = { code, $or: [{ refundState: null }, { refundState: 'refunding', refundingAt: { $lt: stale } }] };
    if (mode === 'buyer' && !resume) filter.usedAt = null;
    const locked = await cols.tickets.findOneAndUpdate(filter, { $set: { refundState: 'refunding', refundingAt: new Date(), refundMode: mode } }, { returnDocument: 'before', ...P });
    if (!locked) throw new HttpError(409, 'This ticket can no longer be refunded.', { reason: 'already_refunded' });
    const bd = refundBreakdown({ unitKobo: order.unitPrice * 100, orderAmountKobo: order.amountKobo, orderFeeKobo: order.feeKobo, orderCustomerFeeKobo: order.customerFeeKobo, mode });
    bd.status = 'processed';
    try {
      if (bd.refundKobo > 0) {
        const gw = gateways.forOrder(order);
        const r = await gw.refund({
          order, amountKobo: bd.refundKobo, reference: 'RF-' + code,
          customerNote: mode === 'organizer' ? `Event cancelled: ${event.title}`.slice(0, 120) : `Ticket refund: ${event.title}`.slice(0, 120),
          merchantNote: `Swipe ${mode === 'organizer' ? 'cancellation' : 'buyer'} refund for ticket ${code}`
        });
        if (r.status === 'failed') throw new HttpError(502, `${gw.label} could not start this refund. Try again shortly.`);
        // "manual" = the gateway has no refund API set up here, so an admin sends it from the gateway's dashboard (see Admin > Refund issues).
        bd.status = r.status === 'processed' ? 'processed' : r.status === 'manual' ? 'manual' : 'pending';
      }
    } catch (e) {
      await cols.tickets.updateOne({ code, refundState: 'refunding' }, { $set: { refundState: null } });
      throw e;
    }
    await finishRefund(ticket, order, mode, bd);
    // A buyer who cancels gets a receipt. When the organiser cancels the event, buyers get one summary email instead (see cancelEvent).
    if (mode === 'buyer') note('refundIssued', { ticket, order, event, bd, status: bd.status });
    return { code, refundKobo: bd.refundKobo, feeKobo: bd.feeKobo, status: bd.status };
  }

  /* ----- cancelling an event ----- */
  async function previewCancel(event) {
    const [tickets, orders] = await Promise.all([cols.tickets.find({ eventId: event.id, refundState: null }, P).toArray(), cols.orders.find({ eventId: event.id, status: 'paid' }, P).toArray()]);
    const byRef = Object.fromEntries(orders.map(o => [o.ref, o]));
    // refundKobo = everything sent back to buyers: ticket prices + the processing fees buyers paid on top.
    let refundKobo = 0, ticketKobo = 0, customerFeeKobo = 0, feeKobo = 0, paid = 0, free = 0, swipeBackKobo = 0;
    for (const t of tickets) {
      const o = byRef[t.orderRef];
      if (!o || o.unitPrice === 0) { free++; continue; }
      const bd = refundBreakdown({ unitKobo: o.unitPrice * 100, orderAmountKobo: o.amountKobo, orderFeeKobo: o.feeKobo, orderCustomerFeeKobo: o.customerFeeKobo, mode: 'organizer' });
      refundKobo += bd.refundKobo; ticketKobo += bd.ticketKobo; customerFeeKobo += bd.customerFeeKobo; feeKobo += bd.organizerCostKobo; paid++;
      if (o.swipeFeeKobo > 0 && o.amountKobo > 0) swipeBackKobo += Math.round((o.swipeFeeKobo * o.unitPrice * 100) / o.amountKobo);
    }
    return { tickets: tickets.length, paidTickets: paid, freeTickets: free, refundKobo, ticketKobo, customerFeeKobo, feeKobo, swipeBackKobo };
  }

  async function processCancellationRefunds(eventId) {
    for (let round = 0; round < 400; round++) {
      const batch = await cols.tickets.find({ eventId, refundState: null }, P).limit(20).toArray();
      if (!batch.length) break;
      let progressed = 0;
      for (const t of batch) {
        try { await refundTicket(t.code, 'organizer'); progressed++; }
        catch (e) { console.error(`Cancellation refund failed for ${t.code}: ${e.message}`); }
      }
      if (!progressed) return false;
    }
    const left = await cols.tickets.countDocuments({ eventId, refundState: null });
    if (!left) await cols.events.updateOne({ id: eventId }, { $set: { refundsPending: false } });
    return !left;
  }

  async function cancelEvent(event, reason) {
    if (event.status === 'cancelled') throw new HttpError(409, 'This event is already cancelled.');
    if (event.endsAt < new Date()) throw new HttpError(409, 'This event has already taken place.');
    // Once guests have been checked in the event has (partly) happened: refunding people who attended would be unfair to the organiser
    // and easy to abuse. Swipe support handles those rare cases by hand.
    if (event.startsAt <= new Date() && (await cols.tickets.countDocuments({ eventId: event.id, usedAt: { $ne: null } })) > 0)
      throw new HttpError(409, 'Guests have already been checked in, so this event can no longer be cancelled here. Contact Swipe support.');
    const preview = await previewCancel(event);
    const now = new Date();
    const upd = await cols.events.findOneAndUpdate({ id: event.id, status: { $in: ['draft', 'published'] } }, { $set: { status: 'cancelled', cancelledAt: now, cancelReason: reason || '', refundsPending: true, updatedAt: now } }, { returnDocument: 'after', ...P });
    if (!upd) throw new HttpError(409, 'This event is already cancelled.');
    const open = await cols.orders.find({ eventId: event.id, status: 'pending' }, P).toArray();
    for (const o of open) await core.releaseOrder(o.ref, 'expired');
    note('eventCancelled', event, reason);
    setImmediate(() => processCancellationRefunds(event.id).catch(e => console.error('cancellation refunds failed', e.message)));
    return preview;
  }

  /* ----- Paystack refund notifications (refund.pending / processing / processed / failed) ----- */
  async function handleRefundWebhook(evt) {
    const d = evt && evt.data; if (!d) return;
    const status = d.status === 'processed' ? 'processed' : d.status === 'failed' ? 'failed' : 'pending';
    let doc = d.refund_reference ? await cols.refunds.findOne({ ref: String(d.refund_reference) }, P) : null;
    if (!doc && d.transaction_reference) {
      const list = await cols.refunds.find({ orderRef: String(d.transaction_reference), status: 'pending', refundKobo: Number(d.amount) }, P).toArray();
      doc = list[0] || null;
    }
    if (doc && !(doc.status === 'processed' && status === 'pending')) await cols.refunds.updateOne({ ref: doc.ref }, { $set: { status, updatedAt: new Date() } });
  }

  async function sweep() {
    const evs = await cols.events.find({ status: 'cancelled', refundsPending: true }, P).limit(10).toArray();
    for (const e of evs) await processCancellationRefunds(e.id);
    const stale = await cols.tickets.find({ refundState: 'refunding', refundingAt: { $lt: new Date(Date.now() - STALE_MS) } }, P).limit(20).toArray();
    for (const t of stale) { try { await refundTicket(t.code, t.refundMode || 'buyer', { resume: true }); } catch (e) { console.error('refund recovery failed', t.code, e.message); } }
  }

  return { eligibility, refundTicket, previewCancel, cancelEvent, processCancellationRefunds, handleRefundWebhook, sweep };
}
module.exports = { createRefunds };
