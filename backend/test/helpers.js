// Shared test harness: real server + in-memory database + fake Paystack and Google.
const crypto = require('crypto');
const { start } = require('../server');
const { createPaystack } = require('../lib/paystack');
const { createInterswitch } = require('../lib/interswitch');
const { HttpError } = require('../lib/errors');
const { estimateFeeKobo, estimatePassedFeeKobo } = require('../lib/fees');
const { createMailer } = require('../lib/mailer');

const SECRET = 'sk_test_fake';
const ISW_WEBHOOK_SECRET = 'isw-webhook-secret';
function makeFakes() {
  const log = { init: [], refunds: [], verifyStatus: 'success', refundFail: false, refundRefs: new Set(), iswPaid: new Map(), iswRefunds: [], iswTokens: 0, passFees: false, mail: [], mailFail: null };
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const fetchImpl = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    if (url.endsWith('/transaction/initialize')) { log.init.push(body); return json(200, { status: true, data: { authorization_url: 'https://checkout.paystack.com/abc', access_code: 'acc', reference: body.reference } }); }
    if (url.includes('/transaction/verify/')) {
      const ref = decodeURIComponent(url.split('/transaction/verify/')[1]);
      const i = log.init.find(x => x.reference === ref);
      if (!i) return json(404, { status: false, message: 'Transaction reference not found' });
      // With "Pass fees to customers" on, Paystack charges price + fee and reports what we asked for as requested_amount.
      if (log.passFees) { const fee = estimatePassedFeeKobo(i.amount); return json(200, { status: true, data: { status: log.verifyStatus, amount: i.amount + fee, requested_amount: i.amount, currency: 'NGN', reference: ref, fees: fee } }); }
      return json(200, { status: true, data: { status: log.verifyStatus, amount: i.amount, currency: 'NGN', reference: ref, fees: log.fees ?? estimateFeeKobo(i.amount) } });
    }
    if (url.endsWith('/refund')) {
      log.refunds.push(body);
      if (log.refundFail) return json(400, { status: false, message: 'Refund could not be created' });
      if (log.refundRefs.has(body.reference)) return json(409, { status: false, message: 'A refund with reference already exists' });
      log.refundRefs.add(body.reference);
      return json(200, { status: true, data: { status: 'pending', amount: body.amount, transaction: { reference: body.transaction } } });
    }
    if (url.includes('/bank/resolve')) {
      const n = new URL(url).searchParams.get('account_number');
      if (n === '0000000000') return json(422, { status: false, message: 'Could not resolve account name' });
      return json(200, { status: true, data: { account_number: n, account_name: n === '1111111111' ? 'ADA OBI' : 'SOMEONE ELSE' } });
    }
    if (url.includes('/bank?')) return json(200, { status: true, data: [{ name: 'Guaranty Trust Bank', code: '058' }, { name: 'Access Bank', code: '044' }] });
    throw new Error('unexpected fetch ' + url);
  };
  // Fake Interswitch: tests mark a reference as paid with log.iswPaid.set(ref, { code, amount, paymentId }).
  const iswFetch = async (url, init = {}) => {
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    if (url.includes('gettransaction.json')) {
      const q = new URL(url).searchParams, ref = q.get('transactionreference');
      const hit = log.iswPaid.get(ref);
      if (!hit) return json(200, { ResponseCode: 'Z25', ResponseDescription: 'Transaction not found' });
      return json(200, { Amount: hit.amount, MerchantReference: ref, PaymentReference: `UBA|WEB|MX1|01-01-2026|${hit.paymentId || 4455001}|1`, ResponseCode: hit.code, ResponseDescription: 'Approved' });
    }
    if (url.includes('/oauth/token')) { log.iswTokens++; return json(200, { access_token: 'tok_' + log.iswTokens, expires_in: 3600 }); }
    if (url.includes('/refunds')) {
      const body = JSON.parse(init.body); log.iswRefunds.push({ ...body, auth: init.headers.Authorization });
      return json(200, { refundReference: body.refundReference, refundStatus: 'PENDING' });
    }
    throw new Error('unexpected interswitch fetch ' + url);
  };
  // Fake Resend: records every request. log.mailFail = { status } makes the next requests fail.
  const resendFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    log.mail.push({ url, body, headers: init.headers });
    if (log.mailFail) { const f = log.mailFail; if (f.times !== undefined && --f.times < 0) log.mailFail = null; else return { ok: false, status: f.status, headers: { get: () => null }, json: async () => ({ message: f.message || 'nope' }) }; }
    const n = log.mail.length;
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => (url.endsWith('/batch') ? { data: body.map((_, i) => ({ id: `em_${n}_${i}` })) } : { id: 'em_' + n }) };
  };
  const google = { enabled: true, verify: async t => { if (!t.startsWith('good.')) throw new HttpError(401, 'Google sign-in failed. Try again.'); return { sub: 'g-' + t, email: t.split('.')[1] + '@example.com', name: 'Gee User' }; } };
  return { log, fetchImpl, iswFetch, google, resendFetch };
}

async function setup(config = {}, { interswitch: iswOpts } = {}) {
  const f = makeFakes();
  const srv = await start({ config: { port: 0, memory: true, appUrl: '', limitScale: 1000, ...config }, env: {}, seed: false, paystack: createPaystack({ secret: SECRET, fetchImpl: f.fetchImpl }), interswitch: createInterswitch(iswOpts === false ? {} : { merchantCode: 'MX_TEST', payItemId: 'PI_TEST', webhookSecret: ISW_WEBHOOK_SECRET, clientId: 'cid', clientSecret: 'csecret', fetchImpl: f.iswFetch, ...(iswOpts || {}) }), google: f.google, mailer: createMailer({ apiKey: 're_test', from: 'Swipe <hello@swipe.test>', fetchImpl: f.resendFetch, wait: async () => {}, log: false }) });
  const base = 'http://localhost:' + srv.port;
  class Client {
    constructor() { this.cookie = ''; }
    async req(method, path, body, headers = {}) {
      const h = { 'x-swipe': '1', ...headers };
      if (body !== undefined) h['content-type'] = 'application/json';
      if (this.cookie) h.cookie = this.cookie;
      const r = await fetch(base + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
      for (const c of (r.headers.getSetCookie ? r.headers.getSetCookie() : [])) { const [kv] = c.split(';'); const [k, v] = kv.split('='); this.cookie = /Max-Age=0/i.test(c) ? '' : `${k}=${v}`; }
      const ct = r.headers.get('content-type') || '';
      return { status: r.status, headers: r.headers, body: ct.includes('json') ? await r.json() : ct.startsWith('image/') ? Buffer.from(await r.arrayBuffer()) : await r.text() };
    }
    get(p) { return this.req('GET', p); }
    post(p, b) { return this.req('POST', p, b ?? {}); }
    put(p, b) { return this.req('PUT', p, b); }
    del(p) { return this.req('DELETE', p); }
  }
  const PW = 'a-long-secret-phrase';
  let n = 0;
  async function signup(name, { tier, role } = {}) {
    const email = `${name.toLowerCase().replace(/\W/g, '')}${++n}@example.com`;
    const c = new Client();
    const r = await c.post('/api/auth/signup', { acceptTerms: true, name, email, password: PW });
    if (r.status !== 201) throw new Error('signup failed ' + JSON.stringify(r.body));
    const set = {}; if (tier) set.tier = tier; if (role) set.role = role;
    if (Object.keys(set).length) await srv.cols.users.updateOne({ email }, { $set: set });
    c.email = email; c.id = r.body.user.id;
    // every test organiser has accepted the Organiser Terms, like a real one before hosting
    await c.post('/api/auth/accept-terms', { organiser: require('../lib/legal').LEGAL.organiser });
    return c;
  }
  const future = days => new Date(Date.now() + days * 86400000 + 3600000).toISOString().slice(0, 16);
  const eventBody = (o = {}) => ({ title: 'Pool Splash', description: 'Fun', category: 'pool-party', venue: 'Wave Resort', city: 'Lagos', startsAt: future(5), publish: true, refund: { enabled: true, cutoffHours: 24 }, tiers: [{ name: 'Basic', price: 4000, capacity: 20 }, { name: 'Free', price: 0, capacity: 20 }], ...o });
  async function createEvent(host, o) {
    const r = await host.post('/api/host/events', eventBody(o));
    if (r.status !== 201) throw new Error('create failed ' + JSON.stringify(r.body));
    const g = await host.get('/api/host/events/' + r.body.id);
    return { id: r.body.id, tiers: Object.fromEntries(g.body.tiers.map(t => [t.name, t.id])) };
  }
  // buy `qty` tickets (verify immediately when paid)
  async function buy(ev, tierName, qty = 1, who = 'Tola Bello') {
    const c = new Client(); const email = who.toLowerCase().replace(/\W/g, '') + '@example.com';
    const o = await c.post('/api/orders', { acceptTerms: true, eventId: ev.id, tierId: ev.tiers[tierName], quantity: qty, name: who, email });
    if (o.status !== 200) throw new Error('order failed ' + JSON.stringify(o.body));
    if (o.body.tickets) return { email, codes: o.body.tickets.map(t => t.code), client: c };
    const v = await c.post(`/api/orders/${o.body.reference}/verify`);
    if (v.status !== 200) throw new Error('verify failed ' + JSON.stringify(v.body));
    return { email, codes: v.body.tickets.map(t => t.code), ref: o.body.reference, client: c };
  }
  // The newest 6-digit code emailed to `to`
  const lastCode = to => { const m = [...f.log.mail].reverse().find(x => x.body.to.includes(to) && /\d{6} is your Swipe code/.test(x.body.subject)); return m ? m.body.subject.slice(0, 6) : null; };
  // batch requests carry an array of messages: flatten them so tests see one entry per email
  const mailTo = to => f.log.mail.flatMap(x => (Array.isArray(x.body) ? x.body.map(b => ({ ...x, body: b })) : [x])).filter(x => x.body.to.includes(to));
  const sign = payload => crypto.createHmac('sha512', SECRET).update(payload).digest('hex');
  const webhook = (event, data) => { const body = JSON.stringify({ event, data }); return fetch(base + '/api/webhooks/paystack', { method: 'POST', headers: { 'content-type': 'application/json', 'x-paystack-signature': sign(body) }, body }); };
  const waitFor = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await new Promise(r => setTimeout(r, 25)); } return false; };
  const iswSign = payload => crypto.createHmac('sha512', ISW_WEBHOOK_SECRET).update(payload).digest('hex');
  const iswWebhook = (event, data, sig) => { const body = JSON.stringify({ event, data }); return fetch(base + '/api/webhooks/interswitch', { method: 'POST', headers: { 'content-type': 'application/json', 'x-interswitch-signature': sig ?? iswSign(body) }, body }); };
  // The customer's browser comes back from Interswitch with a form POST
  const iswReturn = (fields) => fetch(base + '/api/pay/interswitch/return', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), redirect: 'manual' });
  return { srv, base, Client, lastCode, mailTo, iswWebhook, iswReturn, signup, createEvent, buy, eventBody, future, webhook, waitFor, PW, ...f, close: () => srv.close() };
}
module.exports = { setup, makeFakes };
