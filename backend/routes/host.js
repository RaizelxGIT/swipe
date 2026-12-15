const { HttpError } = require('../lib/errors');
const { str, int, oneOf, when, idLike } = require('../lib/validate');
const { CATEGORY_IDS, CATEGORY_LABEL } = require('../lib/constants');
const { rid, csvCell } = require('../lib/security');
const { parseImageDataUrl } = require('../lib/images');
const { tierById, assertWithinTier, publicTier } = require('../lib/tiers');
const { assertStartAllowed, latestStart } = require('../lib/dates');
const { refundDeadline } = require('../lib/ledger');
const stats = require('../lib/stats');

module.exports = function hostRoutes(app) {
  const { router, cols, core, limit, refunds } = app;
  const P = core.P;
  // Reading is always allowed; changing anything needs the current Terms and Organiser Terms to have been accepted.
  const auth = ctx => { if (!ctx.user) throw new HttpError(401, 'Please log in'); if (ctx.req.method !== 'GET') core.assertHostTerms(ctx.user); };
  const userTier = ctx => tierById(ctx.user.tier);

  async function ownEvent(ctx) {
    const e = await cols.events.findOne({ id: idLike(ctx.params.id, 'Event not found'), hostId: ctx.user.id }, P);
    if (!e) throw new HttpError(404, 'Event not found'); // same answer for "not yours" and "doesn't exist"
    return e;
  }

  // Refund policy: the organiser chooses, and it has nothing to do with their tier.
  //   none    no refunds
  //   start   buyers can cancel until the event starts
  //   end     buyers can cancel until the event ends
  //   custom  until an exact time the organiser picks (must fall between now and the end of the event)
  //   hours   older events only: N hours before the start
  function parseRefund(raw) {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const mode = r.mode === undefined ? (r.enabled === true ? 'hours' : 'none') : oneOf(r.mode, ['none', 'start', 'end', 'custom', 'hours'], 'Refund policy');
    if (mode === 'none') return { enabled: false, mode, cutoffHours: null, customAt: null };
    if (mode === 'start') return { enabled: true, mode, cutoffHours: 0, customAt: null };
    if (mode === 'end') return { enabled: true, mode, cutoffHours: null, customAt: null };
    if (mode === 'hours') return { enabled: true, mode, cutoffHours: int(r.cutoffHours, { min: 0, max: 8760, name: 'Refund deadline' }), customAt: null };
    return { enabled: true, mode, cutoffHours: null, customAt: when(r.customAt, 'Refund deadline') };
  }
  const sameRefund = (a, b) => !!a && !!b && !!a.enabled === !!b.enabled && (a.mode || 'hours') === (b.mode || 'hours') && (a.cutoffHours ?? null) === (b.cutoffHours ?? null) && (a.customAt ? new Date(a.customAt).getTime() : null) === (b.customAt ? new Date(b.customAt).getTime() : null);
  // A custom refund time has to make sense for this event: it can't be in the past (when newly chosen) and can't run past the end of the event.
  function assertRefundFits(refund, endsAt, { changed }) {
    if (!refund.enabled || refund.mode !== 'custom') return;
    if (refund.customAt > endsAt) throw new HttpError(400, 'The refund deadline can’t be after the event ends. Pick a time before the end, or choose “until the event ends”.');
    if (changed && refund.customAt <= new Date()) throw new HttpError(400, 'That refund deadline has already passed. Pick a time in the future.');
  }
  function parseEvent(b) {
    const startsAt = when(b.startsAt, 'Start time');
    const endsAt = b.endsAt ? when(b.endsAt, 'End time') : new Date(startsAt.getTime() + 4 * 3600000);
    if (endsAt <= startsAt) throw new HttpError(400, 'End time must be after the start time');
    if (endsAt - startsAt > 14 * 86400000) throw new HttpError(400, 'Events can last at most 14 days');
    const city = str(b.city, { min: 2, max: 40, name: 'City' });
    return {
      title: str(b.title, { min: 3, max: 100, name: 'Title' }),
      description: str(b.description, { max: 3000, name: 'Description', required: false, multiline: true }),
      category: oneOf(b.category, CATEGORY_IDS, 'Category'),
      venue: str(b.venue, { min: 2, max: 120, name: 'Venue' }),
      address: str(b.address, { max: 160, name: 'Address', required: false }),
      city, cityKey: city.toLowerCase(), startsAt, endsAt,
      refund: parseRefund(b.refund)
    };
  }
  function parseTier(b) {
    return {
      name: str(b.name, { min: 2, max: 40, name: 'Ticket name' }),
      description: str(b.description, { max: 120, name: 'Ticket description', required: false }),
      price: int(b.price, { min: 0, max: 5000000, name: 'Price' }),
      capacity: int(b.capacity, { min: 1, max: 100000, name: 'Quantity' })
    };
  }
  async function checkImage(ctx, imageId) {
    if (imageId === null || imageId === undefined || imageId === '') return null;
    const id = idLike(imageId, 'Image not found');
    const img = await cols.images.findOne({ id, ownerId: ctx.user.id }, { projection: { _id: 0, id: 1 } });
    if (!img) throw new HttpError(400, 'Image not found. Upload it again.');
    return id;
  }
  async function assertCanGoLive(ctx, excludeId) {
    const debt = await app.finance.debtOf(ctx.user.id);
    if (debt > 0) throw new HttpError(402, `You owe ₦${(debt / 100).toLocaleString('en-NG')} from a cancelled event. Pay it from your Money page, then you can publish events again.`, { debt: debt / 100, payUrl: '/host/money' });
    const tier = userTier(ctx);
    const n = await cols.events.countDocuments({ hostId: ctx.user.id, status: 'published', endsAt: { $gte: new Date() }, id: { $ne: excludeId || '-' } });
    if (n >= tier.maxLiveEvents) throw new HttpError(403, `${tier.name} organisers can have ${tier.maxLiveEvents} live events at a time.${tier.id < 5 ? ' Finish or unpublish one, or move up a tier.' : ''}`, { upgrade: tier.id < 5, tier: tier.id });
  }
  const ownerEvent = (e, tiers) => ({
    id: e.id, title: e.title, description: e.description, category: e.category, categoryLabel: CATEGORY_LABEL[e.category], venue: e.venue, address: e.address,
    city: e.city, startsAt: e.startsAt, endsAt: e.endsAt, imageId: e.imageId || null, imageUrl: e.imageId ? `/img/${e.imageId}` : null, status: e.status, views: e.views || 0, createdAt: e.createdAt,
    refund: e.refund ? { enabled: !!e.refund.enabled, mode: e.refund.mode || (e.refund.enabled ? 'hours' : 'none'), cutoffHours: e.refund.cutoffHours ?? null, customAt: e.refund.customAt || null } : { enabled: false, mode: 'none', cutoffHours: null, customAt: null }, refundDeadline: refundDeadline(e), cancelledAt: e.cancelledAt || null,
    tiers: tiers ? tiers.map(t => ({ id: t.id, name: t.name, description: t.description || '', price: t.price, capacity: t.capacity, sold: t.sold })) : undefined
  });

  // What this organiser may pick on the event form: the earliest and latest start.
  router.get('/api/host/event-limits', auth, async ctx => {
    const tier = userTier(ctx), now = new Date();
    return { now, minStartsAt: now, maxStartsAt: latestStart(tier, now), tier: publicTier(tier), defaultEndHours: 4 };
  });

  /* ----- images ----- */
  router.post('/api/host/images', { bodyLimit: 2.3 * 1024 * 1024 }, auth, async ctx => {
    limit(ctx, 'image', 30, 3600000, ctx.user.id);
    const { mime, buf } = parseImageDataUrl(ctx.body.data);
    if ((await cols.images.countDocuments({ ownerId: ctx.user.id })) >= 80) throw new HttpError(409, 'Image limit reached');
    const id = rid(12);
    await cols.images.insertOne({ id, ownerId: ctx.user.id, mime, data: buf, size: buf.length, createdAt: new Date() });
    ctx.json(201, { id, url: `/img/${id}` });
  });

  /* ----- events ----- */
  router.get('/api/host/events', auth, async ctx => {
    const hostId = ctx.user.id;
    const [events, tiers, orders, tickets, refs] = await Promise.all([
      cols.events.find({ hostId }, P).sort({ createdAt: -1 }).toArray(),
      cols.tiers.find({ hostId }, P).toArray(),
      cols.orders.find({ hostId, status: 'paid' }, P).toArray(),
      cols.tickets.find({ hostId }, P).toArray(),
      cols.refunds.find({ hostId }, P).toArray()
    ]);
    const now = new Date();
    const list = events.map(e => {
      const t = tiers.filter(x => x.eventId === e.id), o = orders.filter(x => x.eventId === e.id), k = tickets.filter(x => x.eventId === e.id), r = refs.filter(x => x.eventId === e.id);
      return { ...ownerEvent(e), ...stats.totals(t, o, k, r), tierCount: t.length };
    });
    return {
      events: list,
      totals: { ...stats.totals(tiers, orders, tickets, refs), events: events.length, live: events.filter(e => e.status === 'published' && e.endsAt >= now).length, views: events.reduce((s, e) => s + (e.views || 0), 0) },
      salesByDay: stats.salesByDay(orders, 30)
    };
  });

  router.post('/api/host/events', auth, async ctx => {
    limit(ctx, 'create-event', 30, 3600000, ctx.user.id);
    const f = parseEvent(ctx.body);
    assertStartAllowed(userTier(ctx), f.startsAt);
    const rawTiers = ctx.body.tiers;
    if (!Array.isArray(rawTiers) || rawTiers.length < 1 || rawTiers.length > 10) throw new HttpError(400, 'Add between 1 and 10 ticket types');
    const tierInputs = rawTiers.map(t => parseTier(t && typeof t === 'object' ? t : {}));
    assertWithinTier(userTier(ctx), { ticketTypes: tierInputs });
    assertRefundFits(f.refund, f.endsAt, { changed: true });
    const publish = ctx.body.publish === true;
    if (publish) await assertCanGoLive(ctx);
    const imageId = await checkImage(ctx, ctx.body.imageId);
    if ((await cols.events.countDocuments({ hostId: ctx.user.id })) >= 200) throw new HttpError(409, 'Event limit reached');
    const now = new Date(), id = rid(6);
    const event = { id, hostId: ctx.user.id, ...f, imageId, status: publish ? 'published' : 'draft', minPrice: Math.min(...tierInputs.map(t => t.price)), views: 0, createdAt: now, updatedAt: now };
    await cols.events.insertOne({ ...event });
    await cols.tiers.insertMany(tierInputs.map((t, i) => ({ id: rid(6), eventId: id, hostId: ctx.user.id, ...t, sold: 0, position: i, createdAt: now })));
    ctx.json(201, { id, status: event.status });
  });

  router.get('/api/host/events/:id', auth, async ctx => {
    const e = await ownEvent(ctx);
    const tiers = await cols.tiers.find({ eventId: e.id }, P).sort({ position: 1 }).toArray();
    return ownerEvent(e, tiers);
  });

  router.put('/api/host/events/:id', auth, async ctx => {
    const e = await ownEvent(ctx);
    if (e.status === 'cancelled') throw new HttpError(409, 'A cancelled event can no longer be edited.');
    const f = parseEvent(ctx.body);
    // The date and the refund deadline are only re-checked when they change, so an old event can still be edited (a new description, say).
    if (Math.floor(f.startsAt.getTime() / 60000) !== Math.floor(new Date(e.startsAt).getTime() / 60000)) assertStartAllowed(userTier(ctx), f.startsAt);
    assertRefundFits(f.refund, f.endsAt, { changed: !sameRefund(e.refund, f.refund) });
    const sold = await cols.tickets.countDocuments({ eventId: e.id });
    if (sold) {
      // Buyers bought under these terms: the date can't move earlier and refunds can't get stricter.
      if (f.startsAt < e.startsAt) throw new HttpError(409, 'Tickets are already sold, so the event can’t move to an earlier time.');
      // ...and refunds can't be taken away or made shorter (the deadline can move later, never earlier).
      const was = refundDeadline(e), now = refundDeadline({ startsAt: f.startsAt, endsAt: f.endsAt, refund: f.refund });
      if (was && (!now || now < was)) throw new HttpError(409, 'Tickets are already sold under your refund policy. You can extend the refund deadline but not shorten it or turn refunds off.');
    }
    const set = { ...f, updatedAt: new Date() };
    if ('imageId' in ctx.body) set.imageId = await checkImage(ctx, ctx.body.imageId);
    await cols.events.updateOne({ id: e.id }, { $set: set });
    return { ok: true };
  });

  router.post('/api/host/events/:id/status', auth, async ctx => {
    const e = await ownEvent(ctx);
    if (e.status === 'cancelled') throw new HttpError(409, 'A cancelled event can’t be republished.');
    const status = oneOf(ctx.body.status, ['published', 'draft'], 'Status');
    if (status === 'published') {
      const tiers = await cols.tiers.find({ eventId: e.id }, P).toArray();
      if (!tiers.length) throw new HttpError(400, 'Add at least one ticket type before publishing');
      if (e.endsAt < new Date()) throw new HttpError(400, 'This event has already ended');
      if (e.status === 'draft' && new Date(e.startsAt) <= new Date()) throw new HttpError(400, 'The start time has passed. Edit the event and pick a new date before publishing.');
      assertWithinTier(userTier(ctx), { ticketTypes: tiers });
      if (e.status !== 'published') await assertCanGoLive(ctx, e.id);
    }
    await cols.events.updateOne({ id: e.id }, { $set: { status, updatedAt: new Date() } });
    return { status };
  });

  router.del('/api/host/events/:id', auth, async ctx => {
    const e = await ownEvent(ctx);
    const sold = await cols.tickets.countDocuments({ eventId: e.id });
    const open = await cols.orders.countDocuments({ eventId: e.id, status: { $in: ['pending', 'issuing', 'refund_needed'] } });
    if (sold || open) throw new HttpError(409, 'This event has sales or open orders. Cancel it instead of deleting it.');
    await cols.tiers.deleteMany({ eventId: e.id });
    await cols.orders.deleteMany({ eventId: e.id });
    await cols.events.deleteOne({ id: e.id, hostId: ctx.user.id });
    return { ok: true };
  });

  /* ----- cancelling: buyers get every naira back (ticket price AND the processing fee they paid); the organiser covers the fees ----- */
  router.get('/api/host/events/:id/cancel-preview', auth, async ctx => {
    const e = await ownEvent(ctx);
    if (e.status === 'cancelled') throw new HttpError(409, 'This event is already cancelled.');
    if (e.endsAt < new Date()) throw new HttpError(409, 'This event has already taken place.');
    const p = await refunds.previewCancel(e);
    return { tickets: p.tickets, paidTickets: p.paidTickets, freeTickets: p.freeTickets, refundTotal: p.refundKobo / 100, ticketTotal: p.ticketKobo / 100, feesRefunded: p.customerFeeKobo / 100, processingFee: p.feeKobo / 100, swipeFeeBack: p.swipeBackKobo / 100 };
  });
  router.post('/api/host/events/:id/cancel', auth, async ctx => {
    limit(ctx, 'cancel', 10, 3600000, ctx.user.id);
    const e = await ownEvent(ctx);
    if (ctx.body.confirmFee !== true) throw new HttpError(400, 'Please confirm that you understand the processing fee.');
    const reason = str(ctx.body.reason, { max: 200, name: 'Reason', required: false });
    const p = await refunds.cancelEvent(e, reason);
    return { cancelled: true, tickets: p.tickets, refundTotal: p.refundKobo / 100, ticketTotal: p.ticketKobo / 100, feesRefunded: p.customerFeeKobo / 100, processingFee: p.feeKobo / 100 };
  });

  /* ----- ticket types ----- */
  async function checkTierFits(ctx, event, replacing, next) {
    const others = (await cols.tiers.find({ eventId: event.id }, P).toArray()).filter(t => t.id !== replacing);
    assertWithinTier(userTier(ctx), { ticketTypes: [...others, next] });
  }
  router.post('/api/host/events/:id/tiers', auth, async ctx => {
    const e = await ownEvent(ctx);
    if (e.status === 'cancelled') throw new HttpError(409, 'A cancelled event can’t be changed.');
    const t = parseTier(ctx.body);
    const n = await cols.tiers.countDocuments({ eventId: e.id });
    if (n >= 10) throw new HttpError(409, 'An event can have up to 10 ticket types');
    await checkTierFits(ctx, e, null, t);
    const tier = { id: rid(6), eventId: e.id, hostId: ctx.user.id, ...t, sold: 0, position: n, createdAt: new Date() };
    await cols.tiers.insertOne({ ...tier });
    await core.recomputeMinPrice(e.id);
    ctx.json(201, { id: tier.id });
  });

  async function ownTier(ctx) {
    const t = await cols.tiers.findOne({ id: idLike(ctx.params.tid, 'Ticket type not found'), hostId: ctx.user.id }, P);
    if (!t) throw new HttpError(404, 'Ticket type not found');
    return t;
  }
  router.put('/api/host/tiers/:tid', auth, async ctx => {
    const t = await ownTier(ctx);
    const e = await cols.events.findOne({ id: t.eventId }, P);
    if (e && e.status === 'cancelled') throw new HttpError(409, 'A cancelled event can’t be changed.');
    const f = parseTier(ctx.body);
    if (e) await checkTierFits(ctx, e, t.id, f);
    const r = await cols.tiers.updateOne({ id: t.id, sold: { $lte: f.capacity } }, { $set: f });
    if (!r.matchedCount) throw new HttpError(409, 'You have already sold or held more tickets than that quantity');
    await core.recomputeMinPrice(t.eventId);
    return { ok: true };
  });
  router.del('/api/host/tiers/:tid', auth, async ctx => {
    const t = await ownTier(ctx);
    const e = await cols.events.findOne({ id: t.eventId }, P);
    const left = await cols.tiers.countDocuments({ eventId: t.eventId });
    if (e && e.status === 'published' && left <= 1) throw new HttpError(409, 'A published event needs at least one ticket type. Unpublish it first.');
    const r = await cols.tiers.deleteOne({ id: t.id, hostId: ctx.user.id, sold: 0 });
    if (!r.deletedCount) throw new HttpError(409, 'Tickets of this type are already sold or held. Lower the quantity instead.');
    await core.recomputeMinPrice(t.eventId);
    return { ok: true };
  });

  /* ----- per-event dashboard ----- */
  router.get('/api/host/events/:id/dashboard', auth, async ctx => {
    const e = await ownEvent(ctx);
    const [tiers, orders, tickets, refs] = await Promise.all([
      cols.tiers.find({ eventId: e.id }, P).sort({ position: 1 }).toArray(),
      cols.orders.find({ eventId: e.id, status: 'paid' }, P).toArray(),
      cols.tickets.find({ eventId: e.id }, P).toArray(),
      cols.refunds.find({ eventId: e.id }, P).toArray()
    ]);
    // Swipe's fee on this event right now (it shrinks as tickets are refunded and is zero if the event is cancelled)
    const swipeKobo = -(await cols.ledger.find({ eventId: e.id, type: { $in: ['swipe_fee', 'swipe_fee_reversal'] } }, P).toArray()).reduce((s, x) => s + x.amountKobo, 0);
    const tierName = Object.fromEntries(tiers.map(t => [t.id, t.name]));
    const recent = [...orders].sort((a, b) => b.paidAt - a.paidAt).slice(0, 8).map(o => ({ name: o.name, tier: tierName[o.tierId] || 'Ticket', quantity: o.quantity, amount: o.amountKobo / 100, at: o.paidAt }));
    const views = e.views || 0;
    return {
      event: ownerEvent(e), totals: { ...stats.totals(tiers, orders, tickets, refs), swipeFee: swipeKobo / 100 }, tiers: stats.tierStats(tiers, orders, tickets, refs),
      salesByDay: stats.salesByDay(orders, 30), recent, views, conversion: views ? Math.min(100, Math.round((orders.length / views) * 1000) / 10) : 0,
      refundsPending: refs.filter(r => r.status === 'pending' || r.status === 'manual').length, refundsFailed: refs.filter(r => r.status === 'failed').length
    };
  });

  async function attendeesOf(e, q) {
    const [tiers, tickets] = await Promise.all([cols.tiers.find({ eventId: e.id }, P).toArray(), cols.tickets.find({ eventId: e.id }, P).sort({ createdAt: -1 }).toArray()]);
    const tierName = Object.fromEntries(tiers.map(t => [t.id, t.name]));
    const needle = String(q || '').trim().toLowerCase().slice(0, 60);
    return tickets
      .filter(t => !needle || t.name.toLowerCase().includes(needle) || t.email.includes(needle) || t.code.toLowerCase().includes(needle))
      .map(t => ({ code: t.code, name: t.name, email: t.email, tierName: tierName[t.tierId] || 'Ticket', usedAt: t.usedAt, refunded: t.refundState === 'refunded', createdAt: t.createdAt }));
  }
  router.get('/api/host/events/:id/attendees', auth, async ctx => {
    const e = await ownEvent(ctx);
    const all = await attendeesOf(e, ctx.query.q);
    return { attendees: all.slice(0, 500), total: all.length };
  });
  router.get('/api/host/events/:id/attendees.csv', auth, async ctx => {
    const e = await ownEvent(ctx);
    const rows = await attendeesOf(e, '');
    const head = ['Name', 'Email', 'Ticket type', 'Code', 'Status', 'Checked in', 'Bought at'];
    const iso = d => (d ? new Date(d).toISOString() : '');
    const csv = [head, ...rows.map(r => [r.name, r.email, r.tierName, r.code, r.refunded ? 'Refunded' : 'Valid', r.usedAt ? iso(r.usedAt) : 'No', iso(r.createdAt)])].map(r => r.map(csvCell).join(',')).join('\r\n');
    const file = (e.title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event') + '-attendees.csv';
    ctx.binary(200, Buffer.from('\ufeff' + csv), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}"` });
  });

  /* ----- door check-in ----- */
  router.post('/api/host/events/:id/scan', auth, async ctx => {
    const e = await ownEvent(ctx);
    limit(ctx, 'scan', 240, 60000, ctx.user.id);
    const code = core.normCode(ctx.body.code);
    const t = core.CODE_RE.test(code) ? await cols.tickets.findOne({ code }, P) : null;
    if (!t) throw new HttpError(404, 'Ticket not recognised', { status: 'invalid' });
    if (t.eventId !== e.id) throw new HttpError(404, 'This ticket is for a different event', { status: 'invalid' });
    const tier = await cols.tiers.findOne({ id: t.tierId }, P);
    const view = x => ({ code: x.code, name: x.name, usedAt: x.usedAt, tierName: tier ? tier.name : 'Ticket' });
    // Tickets of a cancelled event are refunded in the background, so don't admit them even before their refund has gone through.
    if (e.status === 'cancelled' || t.refundState === 'refunded' || t.refundState === 'refunding') return { status: 'refunded', ticket: view(t) };
    if (e.status === 'cancelled') return { status: 'refunded', ticket: view(t) };
    const upd = await cols.tickets.findOneAndUpdate({ code, usedAt: null, refundState: null }, { $set: { usedAt: new Date() } }, { returnDocument: 'after', ...P });
    if (upd) return { status: 'valid', ticket: view(upd) };
    const now = await cols.tickets.findOne({ code }, P);
    if (now.refundState) return { status: 'refunded', ticket: view(now) };
    return { status: 'used', ticket: view(now) };
  });
};
