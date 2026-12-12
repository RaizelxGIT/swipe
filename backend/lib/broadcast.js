// Admin announcements: write once with {{placeholders}}, send to a group of accounts, each person gets their own values.
const crypto = require('crypto');
const { HttpError } = require('./errors');
const { rid } = require('./security');
const { announcementEmail } = require('./mailTemplates');
const { TIERS, tierById, hoursText, advanceText } = require('./tiers');

const P = { projection: { _id: 0 } };
const MAX_RECIPIENTS = 20000;

// name -> how it is shown to the admin, an example, and how to compute it for one account.
// `needs` says which extra data to load (so a short "Hi {{first_name}}" email doesn't scan every event and ticket).
const first = n => String(n || '').trim().split(/\s+/)[0] || 'there';
const VARIABLES = [
  { name: 'name', label: 'Full name', example: 'Ada Obi', get: u => u.name },
  { name: 'first_name', label: 'First name', example: 'Ada', get: u => first(u.name) },
  { name: 'email', label: 'Email address', example: 'ada@example.com', get: u => u.email },
  { name: 'tier', label: 'Organiser tier name', example: 'Verified', get: u => tierById(u.tier || 1).name },
  { name: 'tier_number', label: 'Organiser tier number (1 to 5)', example: '2', get: u => String(u.tier || 1) },
  { name: 'next_tier', label: 'Next tier up', example: 'Established', get: u => tierById(Math.min(5, (u.tier || 1) + 1)).name },
  { name: 'next_tier_requirement', label: 'What it takes to reach the next tier', example: '3 successful events, one with 100+ tickets', get: u => ((u.tier || 1) >= 5 ? 'You are already at the top tier' : tierById((u.tier || 1) + 1).requires) },
  { name: 'tickets_per_event', label: 'Tickets per event their tier allows', example: '500', get: u => tierById(u.tier || 1).maxTicketsPerEvent.toLocaleString('en-NG') },
  { name: 'max_ticket_price', label: 'Highest ticket price their tier allows', example: '₦25,000', get: u => '₦' + tierById(u.tier || 1).maxPrice.toLocaleString('en-NG') },
  { name: 'max_refund_window', label: 'Longest refund deadline their tier allows', example: '14 days', get: u => hoursText(tierById(u.tier || 1).maxRefundCutoffHours) },
  { name: 'booking_window', label: 'How far ahead their tier can schedule events', example: '6 months', get: u => advanceText(tierById(u.tier || 1)) },
  { name: 'joined', label: 'Month they joined', example: 'March 2026', get: u => (u.createdAt ? new Date(u.createdAt).toLocaleDateString('en-NG', { month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' }) : '') },
  { name: 'events_hosted', label: 'Events they created', example: '4', needs: 'events', get: (u, x) => String(x.events.get(u.id)?.total || 0) },
  { name: 'live_events', label: 'Their events live right now', example: '1', needs: 'events', get: (u, x) => String(x.events.get(u.id)?.live || 0) },
  { name: 'tickets_bought', label: 'Tickets they bought', example: '3', needs: 'tickets', get: (u, x) => String(x.tickets.get(u.id) || 0) },
  { name: 'app_url', label: 'Link to Swipe', example: 'https://swipe.example.com', get: (u, x) => x.appUrl }
];
const BY_NAME = Object.fromEntries(VARIABLES.map(v => [v.name, v]));
const TOKEN = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;

const used = (...texts) => new Set(texts.flatMap(t => [...String(t).matchAll(TOKEN)].map(m => m[1].toLowerCase())));
function validateTemplate(subject, body) {
  const bad = [...used(subject, body)].filter(n => !BY_NAME[n]);
  if (bad.length) throw new HttpError(400, `Unknown placeholder${bad.length > 1 ? 's' : ''}: ${bad.map(b => `{{${b}}}`).join(', ')}. Pick from the list so nobody receives an empty gap.`);
}
const render = (text, values) => String(text).replace(TOKEN, (_, n) => values[n.toLowerCase()] ?? '');

function createBroadcasts({ cols, mailer, config, secret, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
  const appUrl = (config.appUrl || 'http://localhost:5173').replace(/\/+$/, '');
  const apiBase = (config.apiUrl || appUrl).replace(/\/+$/, '');
  const unsubToken = userId => crypto.createHmac('sha256', String(secret)).update('unsubscribe|' + userId).digest('hex').slice(0, 32);
  const unsubUrl = userId => `${apiBase}/api/unsubscribe?u=${encodeURIComponent(userId)}&t=${unsubToken(userId)}`;
  const validUnsub = (userId, t) => typeof t === 'string' && t.length === 32 && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(unsubToken(String(userId)))) ;

  function parseAudience(a) {
    const x = a && typeof a === 'object' ? a : {};
    const scope = ['all', 'organisers', 'buyers'].includes(x.scope) ? x.scope : 'all';
    const tiers = Array.isArray(x.tiers) ? [...new Set(x.tiers.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 5))] : [];
    return { scope, tiers };
  }

  async function recipients(aud, { serviceNotice = false } = {}) {
    const filter = {};
    if (aud.tiers.length) filter.tier = { $in: aud.tiers };
    let users = await cols.users.find(filter, P).sort({ createdAt: 1 }).limit(MAX_RECIPIENTS + 1).toArray();
    if (users.length > MAX_RECIPIENTS) throw new HttpError(400, `That is more than ${MAX_RECIPIENTS.toLocaleString('en-NG')} people. Narrow the audience and send in parts.`);
    if (aud.scope === 'organisers') { const hosts = new Set((await cols.events.find({}, { projection: { _id: 0, hostId: 1 } }).toArray()).map(e => e.hostId)); users = users.filter(u => hosts.has(u.id)); }
    if (aud.scope === 'buyers') {
      const ts = await cols.tickets.find({}, { projection: { _id: 0, buyerId: 1, email: 1 } }).toArray();
      const ids = new Set(ts.map(t => t.buyerId).filter(Boolean)), mails = new Set(ts.map(t => t.email));
      users = users.filter(u => ids.has(u.id) || (u.emailVerified && mails.has(u.email)));
    }
    if (!serviceNotice) users = users.filter(u => !u.marketingOptOut);
    return users;
  }

  async function extras(users, names) {
    const x = { appUrl, events: new Map(), tickets: new Map() };
    const need = new Set([...names].map(n => BY_NAME[n] && BY_NAME[n].needs).filter(Boolean));
    if (need.has('events')) {
      const now = new Date();
      for (const e of await cols.events.find({}, { projection: { _id: 0, hostId: 1, status: 1, endsAt: 1 } }).toArray()) {
        const c = x.events.get(e.hostId) || { total: 0, live: 0 };
        c.total++; if (e.status === 'published' && new Date(e.endsAt) >= now) c.live++;
        x.events.set(e.hostId, c);
      }
    }
    if (need.has('tickets')) {
      const byEmail = new Map(users.filter(u => u.emailVerified).map(u => [u.email, u.id]));
      for (const t of await cols.tickets.find({}, { projection: { _id: 0, buyerId: 1, email: 1 } }).toArray()) {
        const id = t.buyerId || byEmail.get(t.email);
        if (id) x.tickets.set(id, (x.tickets.get(id) || 0) + 1);
      }
    }
    return x;
  }

  const valuesFor = (u, x) => Object.fromEntries(VARIABLES.map(v => [v.name, String(v.get(u, x) ?? '')]));

  // Build the email for one account.
  function messageFor(u, x, { subject, body, serviceNotice }) {
    const vals = valuesFor(u, x);
    const subj = render(subject, vals).replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    const url = unsubUrl(u.id);
    const renderedBody = render(body, vals);
    const mail = announcementEmail({ subject: subj, body: renderedBody, unsubscribeUrl: serviceNotice ? '' : url, appUrl, marketing: !serviceNotice });
    return { to: u.email, ...mail, renderedBody, ...(serviceNotice ? {} : { headers: { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }), tags: [{ name: 'type', value: 'announcement' }] };
  }

  async function preview({ subject, body, audience, serviceNotice, sampleUser }) {
    validateTemplate(subject, body);
    const aud = parseAudience(audience);
    const list = await recipients(aud, { serviceNotice });
    const u = list[0] || sampleUser;
    const x = await extras(u ? [u] : [], used(subject, body));
    const m = u ? messageFor(u, x, { subject, body, serviceNotice }) : null;
    return { count: list.length, audience: aud, sample: m ? { to: u.email, subject: m.subject, body: m.renderedBody } : null };
  }

  async function sendTest({ subject, body, user }) {
    validateTemplate(subject, body);
    const x = await extras([user], used(subject, body));
    const m = messageFor(user, x, { subject: '[Test] ' + subject, body, serviceNotice: false });
    await mailer.send(m);
    return { to: user.email };
  }

  async function start({ subject, body, audience, serviceNotice, adminId, expectCount }) {
    validateTemplate(subject, body);
    if (!mailer.enabled) throw new HttpError(503, 'Email is not set up on this server (RESEND_API_KEY and MAIL_FROM), so nothing can be sent.');
    const aud = parseAudience(audience);
    const list = await recipients(aud, { serviceNotice });
    if (!list.length) throw new HttpError(400, 'Nobody matches that audience.');
    if (expectCount !== list.length) throw new HttpError(409, `The audience changed: it is now ${list.length} ${list.length === 1 ? 'person' : 'people'}. Check the preview and send again.`, { count: list.length });
    const id = rid(8), now = new Date();
    await cols.broadcasts.insertOne({ id, adminId, subject, body, audience: aud, serviceNotice: !!serviceNotice, total: list.length, sent: 0, failed: 0, status: 'sending', createdAt: now, updatedAt: now });
    setImmediate(() => run(id, list).catch(e => console.error('broadcast failed', id, e.message)));
    return { id, total: list.length };
  }

  async function run(id, list) {
    const b = await cols.broadcasts.findOne({ id }, P);
    if (!b) return;
    const x = await extras(list, used(b.subject, b.body));
    let sent = 0, failed = 0, errors = [];
    for (let i = 0; i < list.length; i += 100) {
      const chunk = list.slice(i, i + 100).map(u => messageFor(u, x, b));
      const r = await mailer.sendBatch(chunk, { idempotencyKey: `bc-${id}-${i / 100}` });
      sent += r.sent; failed += r.failed; errors = errors.concat(r.errors).slice(0, 5);
      await cols.broadcasts.updateOne({ id }, { $set: { sent, failed, updatedAt: new Date() } });
      if (i + 100 < list.length) await wait(600);
    }
    await cols.broadcasts.updateOne({ id }, { $set: { sent, failed, errors, status: failed && !sent ? 'failed' : 'done', finishedAt: new Date(), updatedAt: new Date() } });
  }

  // A server restart in the middle of a send leaves it 'sending' forever: mark it so the admin knows to check.
  async function markStale() {
    await cols.broadcasts.updateMany({ status: 'sending', updatedAt: { $lt: new Date(Date.now() - 10 * 60000) } }, { $set: { status: 'interrupted' } });
  }

  const history = async () => (await cols.broadcasts.find({}, P).sort({ createdAt: -1 }).limit(15).toArray()).map(b => ({ id: b.id, subject: b.subject, total: b.total, sent: b.sent, failed: b.failed, status: b.status, serviceNotice: b.serviceNotice, createdAt: b.createdAt, audience: b.audience }));

  return { variables: VARIABLES.map(v => ({ name: v.name, label: v.label, example: v.example })), parseAudience, preview, sendTest, start, history, markStale, validUnsub, unsubUrl };
}
module.exports = { createBroadcasts, VARIABLES, validateTemplate, render, TOKEN };
