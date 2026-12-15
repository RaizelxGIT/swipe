const { HttpError } = require('../lib/errors');
const { str, dayBound, escapeRegex, oneOf, idLike } = require('../lib/validate');
const { CATEGORIES, CATEGORY_IDS, CATEGORY_LABEL, CITIES } = require('../lib/constants');
const { TIERS, publicTier } = require('../lib/tiers');
const { LEGAL } = require('../lib/legal');
const { refundDeadline } = require('../lib/ledger');

const PAGE = 12;
const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

module.exports = function publicRoutes(app) {
  const { router, cols, core, config, limiter } = app;
  const P = core.P;

  router.get('/api/health', () => ({ ok: true }));
  router.get('/api/config', ctx => ({
    googleClientId: app.google.enabled ? config.googleClientId : null,
    paystackEnabled: app.paystack.enabled,
    // Payment methods the buyer can choose from (only the ones configured on this server).
    gateways: app.gateways.enabled().map(g => ({ id: g.id, label: g.label })),
    categories: CATEGORIES, cities: CITIES,
    tiers: Object.values(TIERS).map(publicTier),
    // true when checkout adds Paystack's processing fee on top of the ticket price (see PAYSTACK_PASS_FEES)
    paystackPassFees: !!config.paystackPassFees, swipeFeePercent: config.swipeFeePercent, legal: LEGAL, emailEnabled: app.mailer.enabled || !config.isProd,
    // does buying a ticket send an email? (SEND_TICKET_EMAILS) The pages only promise an email when it does.
    ticketEmails: app.mailer.enabled && config.sendTicketEmails !== false
  }));

  /* ----- discovery ----- */
  router.get('/api/events', async ctx => {
    const q = ctx.query, now = new Date();
    const filter = { status: 'published' };
    const and = [];
    let from = now, to = null;
    if (q.from) { const f = dayBound(q.from, false, 'From date'); if (f > from) from = f; }
    if (q.to) to = dayBound(q.to, true, 'To date');
    filter.endsAt = { $gte: from };
    if (to) filter.startsAt = { $lte: to };
    if (q.category) filter.category = oneOf(q.category, CATEGORY_IDS, 'Category');
    if (q.city) filter.cityKey = str(q.city, { max: 40, name: 'City' }).toLowerCase();
    if (q.free === '1') filter.minPrice = 0;
    if (q.q) {
      const re = new RegExp(escapeRegex(str(q.q, { max: 60, name: 'Search' })), 'i');
      and.push({ $or: [{ title: re }, { venue: re }, { city: re }, { description: re }] });
    }
    if (and.length) filter.$and = and;
    const page = Math.max(1, Math.min(500, parseInt(q.page, 10) || 1));
    const total = await cols.events.countDocuments(filter);
    const events = await cols.events.find(filter, P).sort({ startsAt: 1 }).skip((page - 1) * PAGE).limit(PAGE).toArray();
    const tiers = events.length ? await cols.tiers.find({ eventId: { $in: events.map(e => e.id) } }, P).toArray() : [];
    return { events: events.map(e => core.eventCard(e, tiers.filter(t => t.eventId === e.id))), page, pages: Math.max(1, Math.ceil(total / PAGE)), total };
  });

  async function loadPublicEvent(ctx, id) {
    const e = await cols.events.findOne({ id: idLike(id, 'Event not found') }, P);
    if (!e) throw new HttpError(404, 'Event not found');
    const owner = !!(ctx.user && ctx.user.id === e.hostId);
    if (e.status === 'draft' && !owner) throw new HttpError(404, 'Event not found');
    return { e, owner };
  }

  router.get('/api/events/:id', async ctx => {
    const { e, owner } = await loadPublicEvent(ctx, ctx.params.id);
    const tiers = await cols.tiers.find({ eventId: e.id }, P).sort({ position: 1 }).toArray();
    const host = await cols.users.findOne({ id: e.hostId }, P);
    if (!owner && limiter.hit(`view:${ctx.ip}:${e.id}`, 1, 1800000).ok) await cols.events.updateOne({ id: e.id }, { $inc: { views: 1 } });
    return {
      ...core.eventCard(e, tiers), description: e.description, address: e.address, status: e.status, owner,
      refundPolicy: e.refund && e.refund.enabled ? { mode: e.refund.mode || 'hours', cutoffHours: e.refund.cutoffHours ?? null, deadline: refundDeadline(e) } : null,
      hostName: host ? host.name : 'Organiser', tiers: tiers.map(core.tierView)
    };
  });

  /* ----- images ----- */
  router.get('/img/:id', async ctx => {
    const img = await cols.images.findOne({ id: idLike(ctx.params.id, 'Not found') }, P);
    if (!img) throw new HttpError(404, 'Not found');
    const data = Buffer.from(img.data.buffer || img.data);
    ctx.binary(200, data, {
      'Content-Type': img.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'cross-origin'
    });
  });

  /* ----- share link: /e/<id> gives chat apps a rich preview, then sends people to the event page on the website ----- */
  router.get('/e/:id', async ctx => {
    let e = null;
    if (/^[a-f0-9]{8,40}$/.test(ctx.params.id)) e = await cols.events.findOne({ id: ctx.params.id, status: { $in: ['published', 'cancelled'] } }, P);
    const origin = app.origin(ctx);
    const target = e ? `${origin}/event/${e.id}` : `${origin}/`;
    let meta = '';
    let title = 'Swipe';
    if (e) {
      const when = new Date(e.startsAt).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' });
      const desc = `${when} · ${e.venue}, ${e.city}` + (e.description ? ' — ' + e.description.replace(/\s+/g, ' ').slice(0, 110) : '');
      const img = e.imageId ? `${ctx.secure ? 'https' : 'http'}://${ctx.req.headers.host}/img/${e.imageId}` : '';
      title = `${e.title} · Swipe`;
      meta = `<meta property="og:type" content="website"><meta property="og:site_name" content="Swipe">` +
        `<meta property="og:title" content="${escHtml(e.title)}"><meta property="og:description" content="${escHtml(desc)}">` +
        `<meta property="og:url" content="${escHtml(origin + '/e/' + e.id)}"><meta name="description" content="${escHtml(desc)}">` +
        (img ? `<meta property="og:image" content="${escHtml(img)}"><meta name="twitter:card" content="summary_large_image">` : '<meta name="twitter:card" content="summary">');
    }
    // A meta refresh (not a script) so this page stays compatible with our strict API-only CSP.
    ctx.html(e ? 200 : 404, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escHtml(title)}</title>${meta}<meta http-equiv="refresh" content="0;url=${escHtml(target)}"></head><body><p><a href="${escHtml(target)}">${e ? 'Open ' + escHtml(e.title) : 'Go to Swipe'}</a></p></body></html>`);
  });
};
