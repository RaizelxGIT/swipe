// Saved searches ("presets") for the discovery page. Devices keep their own copy; signed-in people also keep them here,
// so they follow the account to every device.
const { HttpError } = require('../lib/errors');
const { str, oneOf } = require('../lib/validate');
const { CATEGORY_IDS } = require('../lib/constants');

const MAX_PRESETS = 12;
const ID_RE = /^[a-f0-9]{12}$/;
const WHEN = ['', 'today', 'weekend', 'week', 'month'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

module.exports = function presetRoutes(app) {
  const { router, cols, limit, core } = app;
  const P = core.P;
  const auth = ctx => { if (!ctx.user) throw new HttpError(401, 'Please log in'); };

  // Dates are saved as words ("this weekend") when they match one, so a saved search never goes stale.
  function parseFilters(raw) {
    const f = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = {
      q: str(f.q, { max: 60, name: 'Search', required: false }),
      city: str(f.city, { max: 40, name: 'City', required: false }),
      category: f.category ? oneOf(f.category, CATEGORY_IDS, 'Category') : '',
      free: f.free === '1' ? '1' : '',
      when: '', from: '', to: ''
    };
    if (f.when) out.when = oneOf(f.when, WHEN, 'Date');
    else {
      for (const k of ['from', 'to']) if (f[k]) { if (typeof f[k] !== 'string' || !DAY.test(f[k])) throw new HttpError(400, 'Date is invalid'); out[k] = f[k]; }
    }
    if (!out.q && !out.city && !out.category && !out.free && !out.when && !out.from && !out.to) throw new HttpError(400, 'Pick at least one filter or search word to save.');
    return out;
  }
  const view = d => ({ id: d.id, name: d.name, filters: d.filters, createdAt: d.createdAt });

  router.get('/api/presets', auth, async ctx => {
    const list = await cols.searchPresets.find({ userId: ctx.user.id }, P).sort({ createdAt: 1 }).limit(MAX_PRESETS).toArray();
    return { presets: list.map(view) };
  });

  // Add (or rename/replace, when the id already exists) one saved search. The device makes the id so both sides agree.
  async function save(userId, raw) {
    const id = typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : require('crypto').randomBytes(6).toString('hex');
    const name = str(raw.name, { min: 1, max: 40, name: 'Name' });
    const filters = parseFilters(raw.filters);
    const existing = await cols.searchPresets.findOne({ userId, id }, P);
    if (!existing && (await cols.searchPresets.countDocuments({ userId })) >= MAX_PRESETS) throw new HttpError(409, `You can save up to ${MAX_PRESETS} searches. Delete one first.`);
    const dupe = await cols.searchPresets.findOne({ userId, nameKey: name.toLowerCase(), id: { $ne: id } }, P);
    if (dupe) throw new HttpError(409, 'You already have a saved search with that name.');
    const doc = { id, userId, name, nameKey: name.toLowerCase(), filters, createdAt: existing ? existing.createdAt : new Date() };
    if (existing) await cols.searchPresets.updateOne({ userId, id }, { $set: { name, nameKey: doc.nameKey, filters } });
    else await cols.searchPresets.insertOne({ ...doc });
    return view(doc);
  }
  router.post('/api/presets', auth, async ctx => {
    limit(ctx, 'presets', 60, 3600000, ctx.user.id);
    ctx.json(201, { preset: await save(ctx.user.id, ctx.body) });
  });

  // Searches saved on a device before the person logged in are merged into their account (anything that doesn't fit is skipped).
  router.post('/api/presets/sync', auth, async ctx => {
    limit(ctx, 'presets-sync', 20, 3600000, ctx.user.id);
    const incoming = Array.isArray(ctx.body.presets) ? ctx.body.presets.slice(0, MAX_PRESETS) : [];
    for (const raw of incoming) { try { await save(ctx.user.id, raw && typeof raw === 'object' ? raw : {}); } catch (e) { if (!(e instanceof HttpError)) throw e; } }
    const list = await cols.searchPresets.find({ userId: ctx.user.id }, P).sort({ createdAt: 1 }).limit(MAX_PRESETS).toArray();
    return { presets: list.map(view) };
  });

  router.del('/api/presets/:id', auth, async ctx => {
    if (!ID_RE.test(ctx.params.id)) throw new HttpError(404, 'Not found');
    await cols.searchPresets.deleteOne({ userId: ctx.user.id, id: ctx.params.id });
    return { ok: true };
  });
};
