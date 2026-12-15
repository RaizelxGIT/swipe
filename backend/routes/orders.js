const { HttpError } = require('../lib/errors');
const { str, email: emailOf, int, idLike, oneOf } = require('../lib/validate');
const { qrDataUrl } = require('../lib/qr');
const { refundDeadline } = require('../lib/ledger');
const { DEBT_REF_RE } = require('../lib/finance');

module.exports = function orderRoutes(app) {
  const { router, cols, core, limit, paystack, gateways, refunds } = app;
  const P = core.P;

  // What this checkout will cost, shown before the buyer pays. With Paystack's "Pass fees to customers" on, the processing fee is added on top.
  router.get('/api/orders/quote', async ctx => {
    limit(ctx, 'quote', 120, 600000);
    const tier = await cols.tiers.findOne({ id: idLike(ctx.query.tierId, 'Ticket type not found') }, P);
    if (!tier) throw new HttpError(404, 'Ticket type not found');
    const quantity = int(ctx.query.quantity, { min: 1, max: 10, name: 'Quantity' });
    const gateway = tier.price > 0 ? (ctx.query.gateway ? gateways.pick(oneOf(ctx.query.gateway, gateways.ids, 'Payment method')) : gateways.pick()) : null;
    return core.quote({ tier, quantity, gateway });
  });

  // Buyer checkout. Free tickets are issued straight away. Paid ones return either a Paystack checkout URL
  // ({ authorizationUrl }) or an Interswitch payment form for the browser to POST ({ form }), depending on the buyer's choice.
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
    let gateway = null;
    if (tier.price > 0) {
      if (b.gateway !== undefined && b.gateway !== null && b.gateway !== '') {
        gateway = gateways.pick(oneOf(b.gateway, gateways.ids, 'Payment method'));
        if (!gateway) throw new HttpError(400, 'That payment method isn’t available right now. Choose another.');
      } else gateway = gateways.pick();
    }
    const urls = { web: `${app.origin(ctx)}/pay/return`, api: `${app.apiOrigin(ctx)}/api/pay/interswitch/return` };
    const out = await core.createOrder({ event, tier, quantity, name, email, gateway, urls, buyerId: ctx.user ? ctx.user.id : null, acceptedTerms: b.acceptTerms === true });
    if (out.tickets) return { tickets: out.tickets.map(t => ({ code: t.code })) };
    return out;
  });

  // Ask the order's own gateway what happened, then issue tickets. The browser's word is never enough.
  async function confirmWithGateway(order) {
    const gw = gateways.forOrder(order);
    let data;
    try { data = await gw.verify(order); }
    catch (e) { if (e.status === 404) throw new HttpError(402, 'We have not received a payment for this order yet.'); throw e; }
    if (data.status !== 'success') {
      if (data.status === 'failed') throw new HttpError(402, 'The payment was not completed.');
      throw new HttpError(409, 'Your payment is still processing. Check again in a moment.');
    }
    await core.confirmPaid(order.ref, { amount: data.amount, currency: data.currency, fees: data.fees, requestedAmount: data.requestedAmount, gatewayPaymentId: data.paymentId });
  }

  router.post('/api/orders/:ref/verify', async ctx => {
    limit(ctx, 'verify', 60, 600000);
    const ref = ctx.params.ref;
    if (!core.REF_RE.test(ref)) throw new HttpError(404, 'Order not found');
    const order = await cols.orders.findOne({ ref }, P);
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status !== 'paid') await confirmWithGateway(order);
    const tickets = await core.ticketsFor(order);
    return { tickets: tickets.map(t => ({ code: t.code })) };
  });

  // Signed by Paystack with HMAC-SHA512. This is the reliable path when the buyer closes the tab after paying.
  router.post('/api/webhooks/paystack', { csrf: false, auth: false, raw: true, bodyLimit: 256 * 1024 }, async ctx => {
    if (!paystack.validSignature(ctx.rawBody || Buffer.alloc(0), ctx.req.headers['x-paystack-signature'])) throw new HttpError(401, 'Bad signature');
    let evt; try { evt = JSON.parse(ctx.rawBody.toString('utf8')); } catch { throw new HttpError(400, 'Bad payload'); }
    const d = evt && evt.data;
    // An organiser paying off what they owe after cancelling an event
    if (evt && evt.event === 'charge.success' && d && d.status === 'success' && DEBT_REF_RE.test(String(d.reference))) {
      try {
        let paid = { amount: d.amount, currency: d.currency, fees: d.fees, requestedAmount: d.requested_amount };
        if (paid.requestedAmount === undefined) { const dp = await cols.debtPayments.findOne({ ref: d.reference }, P); if (dp && dp.status !== 'paid') await app.finance.verifyAndConfirm(dp); }
        else await app.finance.confirm(d.reference, paid);
      } catch (e) { console.error('Webhook could not settle debt payment', d.reference, e.message); }
      return ctx.binary(200, Buffer.alloc(0), {});
    }
    if (evt && evt.event === 'charge.success' && d && d.status === 'success' && core.REF_RE.test(String(d.reference))) {
      try {
        let paid = { amount: d.amount, currency: d.currency, fees: d.fees, requestedAmount: d.requested_amount };
        // With "Pass fees to customers" on, Paystack charges price + fee. If the webhook doesn't say what we asked for, ask Paystack directly.
        if (paid.requestedAmount === undefined) {
          const order = await cols.orders.findOne({ ref: d.reference }, P);
          if (order && order.status !== 'paid' && paid.amount !== order.amountKobo) {
            const v = await gateways.forOrder(order).verify(order);
            if (v.status === 'success') paid = { amount: v.amount, currency: v.currency, fees: v.fees, requestedAmount: v.requestedAmount };
          }
        }
        await core.confirmPaid(d.reference, paid);
      } catch (e) { console.error('Webhook could not fulfil', d.reference, e.message); }
    } else if (evt && typeof evt.event === 'string' && evt.event.startsWith('refund.')) {
      try { await refunds.handleRefundWebhook(evt); } catch (e) { console.error('Refund webhook failed', e.message); }
    }
    return { received: true };
  });

  // Interswitch sends the customer's browser back here with an HTML form POST (txnref, resp, apprAmt ...).
  // Those fields can be forged, so we only read the reference, confirm with Interswitch, and bounce the browser to the website.
  router.post('/api/pay/interswitch/return', { csrf: false, auth: false, raw: true, bodyLimit: 16 * 1024 }, async ctx => {
    limit(ctx, 'isw-return', 60, 600000);
    const form = new URLSearchParams((ctx.rawBody || Buffer.alloc(0)).toString('utf8'));
    const ref = String(form.get('txnref') || form.get('txnRef') || '');
    const site = app.origin(ctx);
    if (DEBT_REF_RE.test(ref)) {
      const dp = await cols.debtPayments.findOne({ ref }, P);
      if (dp && dp.gateway === 'interswitch' && dp.status !== 'paid') { try { await app.finance.verifyAndConfirm(dp); } catch (e) { if (!(e instanceof HttpError)) console.error('Interswitch debt return could not confirm', ref, e.message); } }
      return ctx.redirect(`${site}/host/money?reference=${encodeURIComponent(ref)}`, 303);
    }
    if (!core.REF_RE.test(ref)) return ctx.redirect(`${site}/`, 303);
    const order = await cols.orders.findOne({ ref }, P);
    if (order && order.gateway === 'interswitch' && order.status !== 'paid') {
      // Confirm now so the ticket is ready when the page loads. Any problem is shown by the return page, which asks again.
      try { await confirmWithGateway(order); } catch (e) { if (!(e instanceof HttpError)) console.error('Interswitch return could not confirm', ref, e.message); }
    }
    ctx.redirect(`${site}/pay/return?reference=${encodeURIComponent(ref)}`, 303);
  });

  // Interswitch webhook (set it up in Quickteller Business > Developer tools). HMAC-SHA512 of the raw body in X-Interswitch-Signature.
  // We only use it as a nudge to requery: the amount and status come from Interswitch's API, not from this payload.
  router.post('/api/webhooks/interswitch', { csrf: false, auth: false, raw: true, bodyLimit: 256 * 1024 }, async ctx => {
    const isw = gateways.interswitch;
    if (!isw || !app.interswitch.validSignature(ctx.rawBody || Buffer.alloc(0), ctx.req.headers['x-interswitch-signature'])) throw new HttpError(401, 'Bad signature');
    let evt; try { evt = JSON.parse(ctx.rawBody.toString('utf8')); } catch { throw new HttpError(400, 'Bad payload'); }
    ctx.binary(200, Buffer.alloc(0), {}); // Interswitch wants a bare 200 straight away; the work happens after
    try {
      const d = evt && evt.data;
      const ref = String((d && d.merchantReference) || (evt && evt.uuid) || '');
      if (evt && evt.event === 'TRANSACTION.COMPLETED' && DEBT_REF_RE.test(ref)) {
        const dp = await cols.debtPayments.findOne({ ref }, P);
        if (dp && dp.gateway === 'interswitch' && dp.status !== 'paid') await app.finance.verifyAndConfirm(dp);
      } else if (evt && evt.event === 'TRANSACTION.COMPLETED' && core.REF_RE.test(ref)) {
        const order = await cols.orders.findOne({ ref }, P);
        if (order && order.gateway === 'interswitch' && order.status !== 'paid') {
          if (d && d.paymentId && !order.gatewayPaymentId) await cols.orders.updateOne({ ref }, { $set: { gatewayPaymentId: String(d.paymentId) } });
          await confirmWithGateway(order);
        }
      }
    } catch (e) { console.error('Interswitch webhook could not fulfil:', e.message); }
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
        refundPolicy: event.refund && event.refund.enabled ? { mode: event.refund.mode || 'hours', cutoffHours: event.refund.cutoffHours ?? null, deadline: refundDeadline(event) } : null
      } : null,
      refund: el ? { ok: el.ok, reason: el.reason, message: el.message, deadline: el.deadline, ticketPrice: el.unitKobo / 100, refundAmount: el.refundKobo / 100, processingFee: el.feeKobo / 100 } : null
    };
  }
  // The tickets of the signed-in account, on any device: the ones bought while logged in, plus (once the email is verified)
  // the ones bought with the account's email address. An unverified email is NOT enough: anyone can type someone else's address.
  router.get('/api/tickets/mine', async ctx => {
    if (!ctx.user) throw new HttpError(401, 'Please log in');
    limit(ctx, 'tickets-mine', 60, 600000, ctx.user.id);
    const or = [{ buyerId: ctx.user.id }];
    if (ctx.user.emailVerified) or.push({ email: ctx.user.email });
    const list = await cols.tickets.find({ $or: or }, P).sort({ createdAt: -1 }).limit(150).toArray();
    return { tickets: await Promise.all(list.map(ticketView)), emailVerified: !!ctx.user.emailVerified };
  });
  // Tickets saved on this device (a ticket code works like a key) get attached to the account, so other devices show them too.
  router.post('/api/tickets/claim', async ctx => {
    if (!ctx.user) throw new HttpError(401, 'Please log in');
    limit(ctx, 'tickets-claim', 30, 600000, ctx.user.id);
    const codes = (Array.isArray(ctx.body.codes) ? ctx.body.codes : []).filter(c => typeof c === 'string').map(core.normCode).filter(c => core.CODE_RE.test(c)).slice(0, 50);
    if (!codes.length) return { claimed: 0 };
    const r = await cols.tickets.updateMany({ code: { $in: codes }, buyerId: null }, { $set: { buyerId: ctx.user.id } });
    return { claimed: r.modifiedCount || 0 };
  });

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
