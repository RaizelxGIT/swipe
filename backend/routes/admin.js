// Platform operator tools: review identity checks, process payouts, manage tiers. Admins only; everyone else gets a 404.
const { HttpError } = require('../lib/errors');
const { str, int, idLike, oneOf, escapeRegex } = require('../lib/validate');
const { rid } = require('../lib/security');
const { TIERS } = require('../lib/tiers');

module.exports = function adminRoutes(app) {
  const { router, cols, core, limit, vault } = app;
  const P = core.P;
  const admin = ctx => { if (!ctx.user || ctx.user.role !== 'admin') throw new HttpError(404, 'Not found'); limit(ctx, 'admin', 300, 60000, ctx.user.id); };
  const audit = (ctx, action, target, detail) => cols.audit.insertOne({ id: rid(6), at: new Date(), adminId: ctx.user.id, action, target, detail: detail || '' });
  const userMap = async ids => Object.fromEntries((await cols.users.find({ id: { $in: ids } }, P).toArray()).map(u => [u.id, u]));
  const safeDecrypt = s => { try { return vault.decrypt(s); } catch { return '(unreadable: check DATA_KEY)'; } };

  // Cancelled events whose buyer refunds are still not all done after half an hour (the server keeps retrying; someone should look).
  const stuckCancellations = () => cols.events.find({ status: 'cancelled', refundsPending: true, cancelledAt: { $lt: new Date(Date.now() - 30 * 60000) } }, P).limit(50).toArray();
  router.get('/api/admin/overview', admin, async () => ({
    pendingKyc: await cols.kyc.countDocuments({ status: 'pending' }),
    payoutRequests: await cols.payouts.countDocuments({ status: 'requested' }),
    refundsNeedingAttention: (await cols.refunds.countDocuments({ status: 'failed' })) + (await cols.refunds.countDocuments({ status: 'manual' })) + (await cols.orders.countDocuments({ status: 'refund_needed' })) + (await stuckCancellations()).length,
    organisers: await cols.users.countDocuments({})
  }));

  /* ----- KYC ----- */
  router.get('/api/admin/kyc', admin, async ctx => {
    const status = oneOf(ctx.query.status || 'pending', ['pending', 'approved', 'rejected'], 'Status');
    const list = await cols.kyc.find({ status }, P).sort({ submittedAt: 1 }).limit(100).toArray();
    const users = await userMap(list.map(k => k.userId));
    return { items: list.map(k => ({ userId: k.userId, name: users[k.userId]?.name, email: users[k.userId]?.email, legalName: k.legalName, status: k.status, submittedAt: k.submittedAt, nameMatch: k.nameMatch })) };
  });
  router.get('/api/admin/kyc/:userId', admin, async ctx => {
    const k = await cols.kyc.findOne({ userId: idLike(ctx.params.userId) }, P);
    if (!k) throw new HttpError(404, 'Not found');
    const u = await cols.users.findOne({ id: k.userId }, P);
    const pa = await cols.payoutAccounts.findOne({ userId: k.userId }, P);
    await audit(ctx, 'kyc.view', k.userId);
    return { selfie: !!k.selfieFileId, liveness: k.liveness ? { steps: k.liveness.steps.map(x => ({ id: x.id, ms: x.ms })), issuedAt: k.liveness.issuedAt } : null, userId: k.userId, name: u?.name, email: u?.email, emailVerified: !!u?.emailVerified, status: k.status, legalName: k.legalName, dob: k.dob, phone: k.phone, address: k.address, idType: k.idType, idNumber: safeDecrypt(k.idNumberEnc), submittedAt: k.submittedAt, nameMatch: k.nameMatch, payoutAccount: pa ? { bankName: pa.bankName, last4: pa.last4, accountName: pa.accountName } : null, reviewedAt: k.reviewedAt, rejectionReason: k.rejectionReason };
  });
  // ID photo, selfie and the per-action liveness frames are only ever served to admins, and every view is logged.
  async function sendKycFile(ctx, pick, what) {
    const k = await cols.kyc.findOne({ userId: idLike(ctx.params.userId) }, P);
    const fileId = k && pick(k);
    const f = fileId && await cols.kycFiles.findOne({ id: fileId }, P);
    if (!f) throw new HttpError(404, 'Not found');
    await audit(ctx, what, k.userId);
    ctx.binary(200, Buffer.from(f.data.buffer || f.data), { 'Content-Type': f.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" });
  }
  router.get('/api/admin/kyc/:userId/id-image', admin, ctx => sendKycFile(ctx, k => k.fileId, 'kyc.image'));
  router.get('/api/admin/kyc/:userId/selfie', admin, ctx => sendKycFile(ctx, k => k.selfieFileId, 'kyc.selfie'));
  router.get('/api/admin/kyc/:userId/liveness/:n', admin, ctx => sendKycFile(ctx, k => { const x = k.liveness && k.liveness.steps[Number(ctx.params.n)]; return x && x.fileId; }, 'kyc.liveness'));
  router.post('/api/admin/kyc/:userId/decision', admin, async ctx => {
    const userId = idLike(ctx.params.userId);
    const decision = oneOf(ctx.body.decision, ['approve', 'reject'], 'Decision');
    const reason = decision === 'reject' ? str(ctx.body.reason, { min: 3, max: 300, name: 'Reason' }) : '';
    const k = await cols.kyc.findOne({ userId }, P);
    if (!k || k.status !== 'pending') throw new HttpError(409, 'This submission is not waiting for review.');
    if (userId === ctx.user.id) throw new HttpError(403, 'You can’t review your own verification.');
    await cols.kyc.updateOne({ userId, status: 'pending' }, { $set: { status: decision === 'approve' ? 'approved' : 'rejected', reviewedAt: new Date(), reviewedBy: ctx.user.id, rejectionReason: reason || null } });
    if (decision === 'approve') {
      const u = await cols.users.findOne({ id: userId }, P);
      if (u && !u.tierPinned && (u.tier || 1) < 2) await cols.users.updateOne({ id: userId }, { $set: { tier: 2 } });
    }
    await audit(ctx, 'kyc.' + decision, userId, reason);
    app.notify.kycDecision(userId, { approved: decision === 'approve', reason });
    return { ok: true };
  });

  /* ----- payouts ----- */
  router.get('/api/admin/payouts', admin, async ctx => {
    const status = oneOf(ctx.query.status || 'requested', ['requested', 'paid', 'rejected'], 'Status');
    const list = await cols.payouts.find({ status }, P).sort({ createdAt: 1 }).limit(100).toArray();
    const users = await userMap(list.map(p => p.hostId));
    return { items: list.map(p => ({ id: p.id, host: users[p.hostId]?.name, email: users[p.hostId]?.email, amount: p.amountKobo / 100, createdAt: p.createdAt, status: p.status, reference: p.reference || null, bank: { bankName: p.bank.bankName, accountName: p.bank.accountName, accountNumber: safeDecrypt(p.bank.accountNumberEnc) } })) };
  });
  router.post('/api/admin/payouts/:id/paid', admin, async ctx => {
    const reference = str(ctx.body.reference, { min: 3, max: 80, name: 'Transfer reference' });
    const r = await cols.payouts.findOneAndUpdate({ id: idLike(ctx.params.id), status: 'requested' }, { $set: { status: 'paid', paidAt: new Date(), reference, processedBy: ctx.user.id } }, { returnDocument: 'after', ...P });
    if (!r) throw new HttpError(409, 'This payout is not waiting to be paid.');
    await audit(ctx, 'payout.paid', r.id, reference);
    app.notify.payoutDecision(r, { paid: true, reference });
    return { ok: true };
  });
  router.post('/api/admin/payouts/:id/reject', admin, async ctx => {
    const reason = str(ctx.body.reason, { min: 3, max: 300, name: 'Reason' });
    const r = await cols.payouts.findOneAndUpdate({ id: idLike(ctx.params.id), status: 'requested' }, { $set: { status: 'rejected', rejectionReason: reason, processedBy: ctx.user.id, paidAt: null } }, { returnDocument: 'after', ...P });
    if (!r) throw new HttpError(409, 'This payout is not waiting to be paid.');
    await audit(ctx, 'payout.rejected', r.id, reason);
    app.notify.payoutDecision(r, { paid: false, reason });
    return { ok: true };
  });

  /* ----- organisers ----- */
  router.get('/api/admin/organisers', admin, async ctx => {
    const q = String(ctx.query.q || '').trim().slice(0, 60);
    const filter = q ? { $or: [{ name: new RegExp(escapeRegex(q), 'i') }, { email: new RegExp(escapeRegex(q), 'i') }] } : {};
    const users = await cols.users.find(filter, P).sort({ createdAt: -1 }).limit(50).toArray();
    const kycs = await cols.kyc.find({ userId: { $in: users.map(u => u.id) } }, P).toArray();
    return { items: users.map(u => ({ id: u.id, name: u.name, email: u.email, role: u.role || 'user', tier: u.tier || 1, pinned: !!u.tierPinned, kyc: kycs.find(k => k.userId === u.id)?.status || null })) };
  });
  router.post('/api/admin/organisers/:id/tier', admin, async ctx => {
    const tier = int(ctx.body.tier, { min: 1, max: 5, name: 'Tier' });
    const id = idLike(ctx.params.id);
    const before = await cols.users.findOne({ id }, P);
    const r = await cols.users.updateOne({ id }, { $set: { tier, tierPinned: ctx.body.pinned === true } });
    if (!r.matchedCount) throw new HttpError(404, 'Not found');
    if (before && (before.tier || 1) !== tier) app.notify.tierChanged(id, { from: before.tier || 1, to: tier });
    await audit(ctx, 'tier.set', id, `${TIERS[tier].name}${ctx.body.pinned === true ? ' (pinned)' : ''}`);
    return { ok: true };
  });

  /* ----- refunds needing a human ----- */
  router.get('/api/admin/refunds', admin, async () => {
    const failed = await cols.refunds.find({ status: 'failed' }, P).sort({ createdAt: -1 }).limit(50).toArray();
    const manual = await cols.refunds.find({ status: 'manual' }, P).sort({ createdAt: 1 }).limit(100).toArray();
    const stuck = await cols.orders.find({ status: 'refund_needed' }, P).sort({ createdAt: -1 }).limit(50).toArray();
    const orders = Object.fromEntries((await cols.orders.find({ ref: { $in: [...new Set([...manual, ...failed].map(r => r.orderRef))] } }, P).toArray()).map(o => [o.ref, o]));
    const gwName = o => (o && o.gateway === 'interswitch' ? 'Interswitch' : 'Paystack');
    return {
      failedRefunds: failed.map(r => ({ ref: r.ref, orderRef: r.orderRef, gateway: gwName(orders[r.orderRef]), amount: r.refundKobo / 100, createdAt: r.createdAt })),
      // Refunds for gateways with no refund API set up here: send each from the gateway's dashboard, then mark it done.
      manualRefunds: manual.map(r => { const o = orders[r.orderRef]; return { ref: r.ref, orderRef: r.orderRef, gateway: gwName(o), paymentId: o && o.gatewayPaymentId || null, email: o && o.email || '', amount: r.refundKobo / 100, createdAt: r.createdAt }; }),
      // An order that was paid but couldn't be fulfilled: the buyer paid the ticket price plus any processing fee, and gets all of it back
      ordersNeedingRefund: stuck.map(o => ({ ref: o.ref, gateway: gwName(o), paymentId: o.gatewayPaymentId || null, amount: (o.amountKobo + (o.customerFeeKobo || 0)) / 100, email: o.email, createdAt: o.createdAt })),
      stuckCancellations: await Promise.all((await stuckCancellations()).map(async e => ({ eventId: e.id, title: e.title, cancelledAt: e.cancelledAt, ticketsLeft: await cols.tickets.countDocuments({ eventId: e.id, refundState: null }) })))
    };
  });
  router.post('/api/admin/refunds/:ref/done', admin, async ctx => {
    const note = str(ctx.body.note, { max: 120, name: 'Note', required: false });
    const r = await cols.refunds.findOneAndUpdate({ ref: str(ctx.params.ref, { max: 40, name: 'Refund' }), status: 'manual' }, { $set: { status: 'processed', updatedAt: new Date(), processedBy: ctx.user.id, note } }, { returnDocument: 'after', ...P });
    if (!r) throw new HttpError(409, 'This refund is not waiting to be sent.');
    await audit(ctx, 'refund.manual_done', r.ref, note);
    return { ok: true };
  });
  router.post('/api/admin/orders/:ref/refunded', admin, async ctx => {
    const note = str(ctx.body.note, { max: 120, name: 'Note', required: false });
    const r = await cols.orders.findOneAndUpdate({ ref: str(ctx.params.ref, { max: 40, name: 'Order' }), status: 'refund_needed' }, { $set: { status: 'refunded', refundNote: note } }, { returnDocument: 'after', ...P });
    if (!r) throw new HttpError(409, 'This order is not waiting for a refund.');
    await audit(ctx, 'order.refunded', r.ref, note);
    return { ok: true };
  });

  /* ----- email everyone: announcements with {{placeholders}} ----- */
  router.get('/api/admin/email/setup', admin, async () => ({ enabled: app.mailer.enabled, variables: app.broadcasts.variables, history: await app.broadcasts.history() }));
  const mailInput = ctx => ({
    subject: str(ctx.body.subject, { min: 3, max: 120, name: 'Subject' }),
    body: str(ctx.body.body, { min: 5, max: 5000, name: 'Message', multiline: true }),
    audience: ctx.body.audience, serviceNotice: ctx.body.serviceNotice === true
  });
  router.post('/api/admin/email/preview', admin, async ctx => {
    const m = mailInput(ctx);
    const me = await cols.users.findOne({ id: ctx.user.id }, P);
    return app.broadcasts.preview({ ...m, sampleUser: me });
  });
  router.post('/api/admin/email/test', admin, async ctx => {
    limit(ctx, 'email-test', 20, 3600000, ctx.user.id);
    const m = mailInput(ctx);
    const me = await cols.users.findOne({ id: ctx.user.id }, P);
    const r = await app.broadcasts.sendTest({ subject: m.subject, body: m.body, user: me });
    await audit(ctx, 'email.test', ctx.user.id, m.subject);
    return r;
  });
  router.post('/api/admin/email/send', admin, async ctx => {
    limit(ctx, 'email-send', 6, 3600000, ctx.user.id);
    const m = mailInput(ctx);
    const r = await app.broadcasts.start({ ...m, adminId: ctx.user.id, expectCount: int(ctx.body.expectCount, { min: 0, max: 1e6, name: 'Recipient count' }) });
    await audit(ctx, 'email.send', r.id, `${m.subject} -> ${r.total}`);
    ctx.json(202, r);
  });

  /* ----- Swipe's own money: fees earned, on the way, claimed ----- */
  router.get('/api/admin/revenue', admin, async () => ({ percent: app.config.swipeFeePercent, ...(await app.platform.report()) }));
  router.post('/api/admin/revenue/claim', admin, async ctx => {
    limit(ctx, 'revenue-claim', 10, 3600000, ctx.user.id);
    const amountKobo = ctx.body.amount === undefined || ctx.body.amount === null || ctx.body.amount === '' ? undefined : int(ctx.body.amount, { min: 1, max: 1e9, name: 'Amount' }) * 100;
    const note = str(ctx.body.note, { max: 120, name: 'Note', required: false });
    const r = await app.platform.claim({ amountKobo, note, adminId: ctx.user.id });
    await audit(ctx, 'revenue.claim', r.id, `${r.amountKobo / 100}${note ? ' ' + note : ''}`);
    return { ok: true, claimed: r.amountKobo / 100 };
  });
};
