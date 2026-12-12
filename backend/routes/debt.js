// Paying off what an organiser owes after cancelling an event (see lib/finance.js for how the debt arises).
const { HttpError } = require('../lib/errors');
const { int, oneOf } = require('../lib/validate');
const { DEBT_REF_RE, MIN_DEBT_PAYMENT_KOBO } = require('../lib/finance');

module.exports = function debtRoutes(app) {
  const { router, cols, core, limit, gateways, finance } = app;
  const P = core.P;
  const auth = ctx => { if (!ctx.user) throw new HttpError(401, 'Please log in'); };
  const naira = k => Math.round(k) / 100;

  router.get('/api/host/debt', auth, async ctx => {
    const debt = await finance.debtOf(ctx.user.id);
    const recent = await cols.debtPayments.find({ hostId: ctx.user.id, status: { $in: ['paid', 'pending'] } }, P).sort({ createdAt: -1 }).limit(10).toArray();
    return {
      debt: naira(debt), minPayment: Math.min(MIN_DEBT_PAYMENT_KOBO, debt) / 100,
      // What each way of paying costs. The gateway's own fee is part of it, so the full debt still reaches Swipe.
      gateways: debt > 0 ? gateways.enabled().map(g => { const q = finance.quote(debt, g); return { id: g.id, label: g.label, charge: naira(q.chargeKobo), fee: naira(q.feeKobo) }; }) : [],
      payments: recent.map(d => ({ ref: d.ref, status: d.status, gateway: d.gateway, credited: naira(d.status === 'paid' ? d.creditKobo : 0), paid: naira(d.paidKobo || 0), createdAt: d.createdAt, paidAt: d.paidAt || null }))
    };
  });

  router.post('/api/host/debt/pay', auth, async ctx => {
    limit(ctx, 'debt-pay', 10, 3600000, ctx.user.id);
    const gateway = ctx.body.gateway ? gateways.pick(oneOf(ctx.body.gateway, gateways.ids, 'Payment method')) : gateways.pick();
    const amountKobo = ctx.body.amount === undefined || ctx.body.amount === null ? undefined : int(ctx.body.amount, { min: 1, max: 100000000, name: 'Amount' }) * 100;
    const urls = { web: `${app.origin(ctx)}/host/money`, api: `${app.apiOrigin(ctx)}/api/pay/interswitch/return` };
    const out = await finance.start({ user: ctx.user, amountKobo, gateway, urls });
    ctx.json(201, out);
  });

  router.post('/api/host/debt/:ref/verify', auth, async ctx => {
    limit(ctx, 'debt-verify', 60, 600000, ctx.user.id);
    const ref = ctx.params.ref;
    if (!DEBT_REF_RE.test(ref)) throw new HttpError(404, 'Payment not found');
    const dp = await cols.debtPayments.findOne({ ref, hostId: ctx.user.id }, P); // you can only look at your own payments
    if (!dp) throw new HttpError(404, 'Payment not found');
    if (dp.status !== 'paid') await finance.verifyAndConfirm(dp);
    const fresh = await cols.debtPayments.findOne({ ref }, P);
    return { status: fresh.status, credited: naira(fresh.status === 'paid' ? fresh.creditKobo : 0), debt: naira(await finance.debtOf(ctx.user.id)) };
  });
};
