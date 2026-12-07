const fs = require('fs'), path = require('path');
const { HttpError } = require('../lib/errors');
const { str, dayBound, escapeRegex, oneOf, idLike } = require('../lib/validate');
const { CATEGORIES, CATEGORY_IDS, CATEGORY_LABEL, CITIES } = require('../lib/constants');
const { TIERS, REFUND_CUTOFF_OPTIONS, publicTier } = require('../lib/tiers');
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
    categories: CATEGORIES, cities: CITIES,
    tiers: Object.values(TIERS).map(publicTier), refundCutoffOptions: REFUND_CUTOFF_OPTIONS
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
      refundPolicy: e.refund && e.refund.enabled ? { cutoffHours: e.refund.cutoffHours, deadline: refundDeadline(e) } : null,
      hostName: host ? host.name : 'Organiser', tiers: tiers.map(core.tierView)
    };
  });

  /* ----- PWA service worker: served from the root so it can control the whole site; version changes whenever a file does ----- */
  const crypto = require('crypto');
  router.get('/sw.js', ctx => {
    const dir = path.join(__dirname, '..', 'public');
    const files = ['sw.js', 'index.html', 'styles.css', 'app.js', 'host.js', 'money.js', 'admin.js', 'manifest.webmanifest'];
    const stamp = files.map(f => { try { return fs.statSync(path.join(dir, f)).mtimeMs; } catch { return 0; } }).join('-');
    const version = crypto.createHash('sha1').update(stamp).digest('hex').slice(0, 10);
    const body = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8').replace(/__VERSION__/g, version);
    ctx.binary(200, Buffer.from(body), { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
  });

  /* ----- images ----- */
  router.get('/img/:id', async ctx => {
    const img = await cols.images.findOne({ id: idLike(ctx.params.id, 'Not found') }, P);
    if (!img) throw new HttpError(404, 'Not found');
    const data = Buffer.from(img.data.buffer || img.data);
    ctx.binary(200, data, {
      'Content-Type': img.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin'
    });
  });

  /* ----- share link: /e/<id> serves the app with link-preview tags, then the app jumps to the event ----- */
  let shell = { mtime: 0, html: '' };
  const readShell = () => {
    const f = path.join(__dirname, '..', 'public', 'index.html');
    const st = fs.statSync(f);
    if (st.mtimeMs !== shell.mtime) shell = { mtime: st.mtimeMs, html: fs.readFileSync(f, 'utf8') };
    return shell.html;
  };
  router.get('/e/:id', async ctx => {
    let e = null;
    if (/^[a-f0-9]{8,40}$/.test(ctx.params.id)) e = await cols.events.findOne({ id: ctx.params.id, status: 'published' }, P);
    const origin = app.origin(ctx);
    let head = '<base href="/">';
    let html = readShell();
    if (e) {
      const when = new Date(e.startsAt).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' });
      const desc = `${when} · ${e.venue}, ${e.city}` + (e.description ? ' — ' + e.description.replace(/\s+/g, ' ').slice(0, 110) : '');
      const img = e.imageId ? `${origin}/img/${e.imageId}` : '';
      head += `<meta property="og:type" content="website"><meta property="og:site_name" content="Swipe">` +
        `<meta property="og:title" content="${escHtml(e.title)}"><meta property="og:description" content="${escHtml(desc)}">` +
        `<meta property="og:url" content="${escHtml(origin + '/e/' + e.id)}"><meta name="description" content="${escHtml(desc)}">` +
        (img ? `<meta property="og:image" content="${escHtml(img)}"><meta name="twitter:card" content="summary_large_image">` : '<meta name="twitter:card" content="summary">');
      html = html.replace(/<title>.*?<\/title>/, `<title>${escHtml(e.title)} | Swipe</title>`);
    }
    ctx.html(e ? 200 : 404, html.replace('<head>', '<head>' + head));
  });
};
