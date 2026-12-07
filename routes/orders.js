const { HttpError } = require('../lib/errors');
const { str, email: emailOf, int, idLike } = require('../lib/validate');
const { qrDataUrl } = require('../lib/qr');
const { refundDeadline } = require('../lib/ledger');

module.exports = function orderRoutes(app) {
  const { router, cols, core, limit, paystack, refunds } = app;
  const P = core.P;

  // Buyer checkout. Free tickets are issued straight away; paid ones return a Paystack checkout URL.
  router.post('/api/orders', async ctx => {
    limit(ctx, 'order', 20, 600000);
    const b = ctx.body;
    const event = await cols.events.findOne({ id: idLike(b.eventId, 'Event not found') }, P);
    if (!event) throw new HttpError(404, 'Event not found');
    const tier = await cols.tiers.findOne({ id: idLike(b.tierId, 'Ticket type not found') }, P);
    if (!tier) throw new HttpError(404, 'Ticket type not found');
    const quantity = int(b.quantity, { min: 1, max: 10, name: 'Quantity' });
    const name = str(b.name, { min: 2, max: 80, name: 'Name' });
    const email = emailOf(b.email);
    const out = await core.createOrder({ event, tier, quantity, name, email, callbackUrl: `${app.origin(ctx)}/pay/return` });
    if (out.tickets) return { tickets: out.tickets.map(t => ({ code: t.code })) };
    return out;
  });

  // Paystack sends the buyer back here with ?reference=...; the app then confirms the payment with us.
  router.get('/pay/return', ctx => {
    const ref = String(ctx.query.reference || ctx.query.trxref || '');
    ctx.redirect(core.REF_RE.test(ref) ? `/#/pay/${ref}` : '/#/');
  });

  router.post('/api/orders/:ref/verify', async ctx => {
    limit(ctx, 'verify', 60, 600000);
    const ref = ctx.params.ref;
    if (!core.REF_RE.test(ref)) throw new HttpError(404, 'Order not found');
    const order = await cols.orders.findOne({ ref }, P);
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status !== 'paid') {
      let data;
      try { data = await paystack.verify(ref); }
      catch (e) { if (e.status === 404) throw new HttpError(402, 'We have not received a payment for this order yet.'); throw e; }
      if (data.status !== 'success') {
        if (['failed', 'abandoned', 'reversed'].includes(data.status)) throw new HttpError(402, 'The payment was not completed.');
        throw new HttpError(409, 'Your payment is still processing. Check again in a moment.');
      }
      await core.confirmPaid(ref, { amount: data.amount, currency: data.currency, fees: data.fees });
    }
    const tickets = await core.ticketsFor(order);
    return { tickets: tickets.map(t => ({ code: t.code })) };
  });

  // Signed by Paystack with HMAC-SHA512. This is the reliable path when the buyer closes the tab after paying.
  router.post('/api/webhooks/paystack', { csrf: false, auth: false, raw: true, bodyLimit: 256 * 1024 }, async ctx => {
    if (!paystack.validSignature(ctx.rawBody || Buffer.alloc(0), ctx.req.headers['x-paystack-signature'])) throw new HttpError(401, 'Bad signature');
    let evt; try { evt = JSON.parse(ctx.rawBody.toString('utf8')); } catch { throw new HttpError(400, 'Bad payload'); }
    const d = evt && evt.data;
    if (evt && evt.event === 'charge.success' && d && d.status === 'success' && core.REF_RE.test(String(d.reference))) {
      try { await core.confirmPaid(d.reference, { amount: d.amount, currency: d.currency, fees: d.fees }); }
      catch (e) { console.error('Webhook could not fulfil', d.reference, e.message); }
    } else if (evt && typeof evt.event === 'string' && evt.event.startsWith('refund.')) {
      try { await refunds.handleRefundWebhook(evt); } catch (e) { console.error('Refund webhook failed', e.message); }
    }
    return { received: true };
  });

  /* ----- tickets (a ticket code works like a bearer token, so codes are long and random) ----- */
  async function ticketView(t) {
    const [event, tier, order] = await Promise.all([cols.events.findOne({ id: t.eventId }, P), cols.tiers.findOne({ id: t.tierId }, P), cols.orders.findOne({ ref: t.orderRef }, P)]);
    const status = t.refundState ? 'refunded' : t.usedAt ? 'used' : 'valid';
    const el = event && order ? refunds.eligibility({ ticket: t, event, order }) : null;
    return {
      ticket: { code: t.code, name: t.name, usedAt: t.usedAt, tierName: tier ? tier.name : 'Ticket', status, refundedAt: t.refundedAt || null },
      event: event ? {
        id: event.id, title: event.title, startsAt: event.startsAt, venue: event.venue, city: event.city, status: event.status, imageUrl: event.imageId ? `/img/${event.imageId}` : null,
        refundPolicy: event.refund && event.refund.enabled ? { cutoffHours: event.refund.cutoffHours, deadline: refundDeadline(event) } : null
      } : null,
      refund: el ? { ok: el.ok, reason: el.reason, message: el.message, deadline: el.deadline, ticketPrice: el.unitKobo / 100, refundAmount: el.refundKobo / 100, processingFee: el.feeKobo / 100 } : null
    };
  }
  router.get('/api/tickets/:code', async ctx => {
    limit(ctx, 'ticket', 120, 600000);
    const code = core.normCode(ctx.params.code);
    if (!core.CODE_RE.test(code)) throw new HttpError(404, 'Ticket not found');
    const t = await cols.tickets.findOne({ code }, P);
    if (!t) throw new HttpError(404, 'Ticket not found');
    return { ...(await ticketView(t)), qr: await qrDataUrl(t.code) };
  });
  router.get('/api/tickets', async ctx => {
    limit(ctx, 'tickets', 60, 600000);
    const codes = String(ctx.query.codes || '').split(',').map(core.normCode).filter(c => core.CODE_RE.test(c)).slice(0, 30);
    const list = codes.length ? await cols.tickets.find({ code: { $in: codes } }, P).toArray() : [];
    return Promise.all(list.map(ticketView));
  });

  // Buyer refund: the ticket code plus the email used at checkout proves it's the buyer.
  router.post('/api/tickets/:code/refund', async ctx => {
    limit(ctx, 'refund-ip', 10, 600000);
    const code = core.normCode(ctx.params.code);
    if (!core.CODE_RE.test(code)) throw new HttpError(404, 'Ticket not found');
    limit(ctx, 'refund-code', 5, 3600000, code);
    const t = await cols.tickets.findOne({ code }, P);
    const given = emailOf(ctx.body.email);
    if (!t || t.email.toLowerCase() !== given) throw new HttpError(403, 'That email does not match this ticket.');
    const r = await refunds.refundTicket(code, 'buyer');
    return { ok: true, refundAmount: r.refundKobo / 100, processingFee: r.feeKobo / 100, status: r.status };
  });
};
