// Everything Swipe emails, in one place. Callers never wait on email and never fail because of it:
// each function catches its own errors and logs them (a down email service must not break checkout or refunds).
const T = require('./mailTemplates');
const { qrPng } = require('./qr');
const { refundBreakdown } = require('./fees');
const { refundDeadline } = require('./ledger');
const { tierById } = require('./tiers');

function createNotifier({ cols, mailer, config }) {
  const P = { projection: { _id: 0 } };
  const appUrl = (config.appUrl || 'http://localhost:5173').replace(/\/+$/, '');
  // Free email plans are small. SEND_TICKET_EMAILS=0 stops the email after each purchase; SEND_BUYER_ALERTS=0 stops refund receipts and
  // cancellation notices to buyers. Verification codes, password resets and organiser/money alerts are never switched off.
  const ticketMailOn = () => config.sendTicketEmails !== false, buyerAlertsOn = () => config.sendBuyerAlerts !== false;
  const safe = (label, fn) => Promise.resolve().then(fn).catch(e => { console.error(`email "${label}" failed:`, e && e.message); return null; });

  /* ----- tickets after a purchase ----- */
  async function ticketsIssued(order, tickets) {
    return safe('tickets ' + order.ref, async () => {
      if (!ticketMailOn() || !tickets.length) return;
      const [event, tiers] = await Promise.all([cols.events.findOne({ id: order.eventId }, P), cols.tiers.find({ eventId: order.eventId }, P).toArray()]);
      if (!event) return;
      const tierName = Object.fromEntries(tiers.map(t => [t.id, t.name]));
      const rows = tickets.map(t => ({ code: t.code, name: t.name, tierName: tierName[t.tierId] || 'Ticket' }));
      const attachments = [], qrCids = {};
      for (const t of rows.slice(0, 10)) {
        const png = await qrPng(t.code).catch(() => null);
        if (png) { qrCids[t.code] = `qr-${t.code}`; attachments.push({ filename: `${t.code}.png`, content: png, contentId: `qr-${t.code}`, contentType: 'image/png' }); }
      }
      const mail = T.ticketsEmail({ name: order.name, event, tickets: rows, appUrl, order, refundDeadline: refundDeadline(event), qrCids });
      const r = await mailer.send({ to: order.email, ...mail, attachments, idempotencyKey: `tickets-${order.ref}`, tags: [{ name: 'type', value: 'tickets' }] });
      await cols.orders.updateOne({ ref: order.ref }, { $set: { emailedAt: new Date(), emailId: r.id || null } });
    });
  }

  /* ----- one-time codes (the caller decides whether to wait for the result) ----- */
  async function otp({ email, name, code, purpose, minutes }) {
    const mail = T.otpEmail({ name, code, purpose, minutes, appUrl });
    return mailer.send({ to: email, ...mail, devNote: `CODE ${code}`, tags: [{ name: 'type', value: 'otp-' + purpose }] });
  }

  /* ----- alerts ----- */
  const toUser = async (userId, make, label) => safe(label, async () => {
    const u = await cols.users.findOne({ id: userId }, P);
    if (!u) return;
    await mailer.send({ to: u.email, ...make(u), tags: [{ name: 'type', value: label }] });
  });

  const passwordChanged = userId => toUser(userId, u => T.alerts.passwordChanged({ name: u.name, appUrl }), 'password-changed');

  const kycDecision = (userId, { approved, reason }) => toUser(userId, u => T.alerts.kycDecision({ name: u.name, approved, reason, tierName: tierById(u.tier || 1).name, appUrl }), 'kyc-decision');

  const tierChanged = (userId, { from, to }) => toUser(userId, u => { const t = tierById(to); return T.alerts.tierChanged({ name: u.name, tierNo: t.id, tierName: t.name, up: to > from, maxTickets: t.maxTicketsPerEvent.toLocaleString('en-NG'), maxPrice: t.maxPrice, appUrl }); }, 'tier-changed');

  const payoutDecision = (payout, { paid, reference, reason }) => toUser(payout.hostId, u => T.alerts.payoutDecision({ name: u.name, paid, amountKobo: payout.amountKobo, reference, reason, appUrl }), 'payout-decision');

  // Sent to whoever bought the ticket (the email on the order).
  const refundIssued = ({ ticket, order, event, bd, status }) => !buyerAlertsOn() ? null : safe('refund ' + ticket.code, () => mailer.send({
    to: order.email, ...T.alerts.refundIssued({ name: order.name, event, ticketCode: ticket.code, refundKobo: bd.refundKobo, feeKeptKobo: bd.feeKobo, status, appUrl }),
    idempotencyKey: `refund-${ticket.code}`, tags: [{ name: 'type', value: 'refund' }]
  }));

  const paymentNeedsRefund = order => !buyerAlertsOn() ? null : safe('needs-refund ' + order.ref, async () => {
    const event = await cols.events.findOne({ id: order.eventId }, P);
    if (event) await mailer.send({ to: order.email, ...T.alerts.paymentNeedsRefund({ name: order.name, event, amountKobo: order.amountKobo + (order.customerFeeKobo || 0), appUrl }), idempotencyKey: `needs-refund-${order.ref}` });
  });

  // One email per buyer address with their total, sent when the organiser cancels (refunds then run in the background).
  const eventCancelled = (event, reason) => safe('cancelled ' + event.id, async () => {
    if (event.hostId) await hostCancelled(event); // the organiser always gets their summary
    if (!buyerAlertsOn()) return;
    const [tickets, orders] = await Promise.all([cols.tickets.find({ eventId: event.id }, P).toArray(), cols.orders.find({ eventId: event.id, status: 'paid' }, P).toArray()]);
    const byRef = Object.fromEntries(orders.map(o => [o.ref, o]));
    const people = new Map();
    for (const t of tickets) {
      if (t.refundState === 'refunded' && t.refundMode !== 'organizer') continue; // refunded earlier by the buyer; refunds that this cancellation already started still count
      const o = byRef[t.orderRef]; if (!o) continue;
      const bd = o.unitPrice > 0 ? refundBreakdown({ unitKobo: o.unitPrice * 100, orderAmountKobo: o.amountKobo, orderFeeKobo: o.feeKobo, orderCustomerFeeKobo: o.customerFeeKobo, mode: 'organizer' }) : { refundKobo: 0 };
      const cur = people.get(o.email) || { name: o.name, count: 0, refundKobo: 0 };
      cur.count++; cur.refundKobo += bd.refundKobo; people.set(o.email, cur);
    }
    const messages = [...people].map(([email, x]) => ({ to: email, ...T.alerts.eventCancelled({ name: x.name, event, refundKobo: x.refundKobo, ticketCount: x.count, reason, appUrl }) }));
    if (messages.length) await mailer.sendBatch(messages, { idempotencyKey: `cancel-${event.id}` });
  });

  // The organiser's summary of what the cancellation costs them (see lib/finance.js)
  async function hostCancelled(event) {
    const [tickets, orders] = await Promise.all([cols.tickets.find({ eventId: event.id }, P).toArray(), cols.orders.find({ eventId: event.id, status: 'paid' }, P).toArray()]);
    const byRef = Object.fromEntries(orders.map(o => [o.ref, o]));
    let refundKobo = 0, feeKobo = 0, n = 0;
    for (const t of tickets) {
      const o = byRef[t.orderRef]; if (!o || !(o.unitPrice > 0) || (t.refundState === 'refunded' && t.refundMode !== 'organizer')) continue;
      const bd = refundBreakdown({ unitKobo: o.unitPrice * 100, orderAmountKobo: o.amountKobo, orderFeeKobo: o.feeKobo, orderCustomerFeeKobo: o.customerFeeKobo, mode: 'organizer' });
      refundKobo += bd.refundKobo; feeKobo += bd.organizerCostKobo; n++;
    }
    await toUser(event.hostId, u => T.alerts.eventCancelledHost({ name: u.name, event, refundKobo, tickets: n, feeKobo, appUrl }), 'host-cancelled');
  }
  const debtPaid = (hostId, x) => toUser(hostId, u => T.alerts.debtPaid({ name: u.name, ...x, appUrl }), 'debt-paid');

  return { appUrl, debtPaid, ticketsIssued, otp, passwordChanged, kycDecision, tierChanged, payoutDecision, refundIssued, paymentNeedsRefund, eventCancelled, safe };
}
module.exports = { createNotifier };
