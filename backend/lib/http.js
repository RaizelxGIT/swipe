// Minimal HTTP framework: router, safe body parsing, static files, JSON helpers. Built on node:http only.
const fs = require('fs'), path = require('path');
const { HttpError } = require('./errors');
const { applyHeaders, checkCsrf, clientIp, serializeCookie, RateLimiter } = require('./security');

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp', '.woff2': 'font/woff2', '.bin': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8' };
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

class Router {
  constructor() { this.routes = []; }
  add(method, pattern, a, ...rest) {
    let opts = {}, handlers = rest;
    if (typeof a === 'function') handlers = [a, ...rest]; else opts = a || {};
    const names = [];
    const src = pattern.split('/').map(seg => {
      if (seg.startsWith(':')) { names.push(seg.slice(1)); return '([^/]+)'; }
      return esc(seg);
    }).join('/');
    this.routes.push({ method, re: new RegExp(`^${src}$`), names, opts, handlers });
  }
  get(p, ...a) { this.add('GET', p, ...a); }
  post(p, ...a) { this.add('POST', p, ...a); }
  put(p, ...a) { this.add('PUT', p, ...a); }
  del(p, ...a) { this.add('DELETE', p, ...a); }
  match(method, pathname) {
    let pathHit = false;
    for (const r of this.routes) {
      const m = r.re.exec(pathname);
      if (!m) continue;
      pathHit = true;
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) continue;
      const params = {};
      for (let i = 0; i < r.names.length; i++) {
        try { params[r.names[i]] = decodeURIComponent(m[i + 1]); } catch { throw new HttpError(400, 'Bad request'); }
      }
      return { route: r, params };
    }
    return pathHit ? { methodNotAllowed: true } : null;
  }
}

// Anything a client sends ends up in database queries and objects. Keys that start with $ (Mongo operators such as {"$ne": null}),
// keys with dots, and __proto__/constructor/prototype (prototype pollution) are never legitimate here, so they are refused outright.
const BAD_KEY = /^\$|\.|^(__proto__|constructor|prototype)$/;
function assertCleanJson(v, depth = 0, seen = { n: 0 }) {
  if (depth > 8 || ++seen.n > 2000) throw new HttpError(400, 'Invalid JSON');
  if (Array.isArray(v)) { if (v.length > 500) throw new HttpError(400, 'Invalid JSON'); for (const x of v) assertCleanJson(x, depth + 1, seen); return; }
  if (v && typeof v === 'object') for (const k of Object.keys(v)) { if (BAD_KEY.test(k)) throw new HttpError(400, 'Invalid JSON'); assertCleanJson(v[k], depth + 1, seen); }
}
// Query strings become plain strings: no repeated or odd keys.
function cleanQuery(params) {
  const q = Object.create(null); let n = 0;
  for (const [k, v] of params) { if (++n > 40) throw new HttpError(400, 'Bad request'); if (!BAD_KEY.test(k) && k.length <= 60 && !(k in q)) q[k] = v.slice(0, 500); }
  return q;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const len = Number(req.headers['content-length']);
    if (Number.isFinite(len) && len > limit) { req.resume(); return reject(new HttpError(413, 'Request too large')); }
    const chunks = []; let size = 0, done = false;
    req.on('data', c => {
      if (done) return;
      size += c.length;
      if (size > limit) { done = true; chunks.length = 0; reject(new HttpError(413, 'Request too large')); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', e => { if (!done) { done = true; reject(e); } });
  });
}

function send(req, res, status, body, headers = {}) {
  if (res.headersSent) return;
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body ?? '');
  res.writeHead(status, { 'Content-Length': buf.length, ...headers });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

const etagCache = new Map();
function serveStatic(req, res, publicDir, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  if (rel.includes('\0') || rel.includes('\\')) throw new HttpError(404, 'Not found');
  const full = path.resolve(publicDir, '.' + path.posix.normalize(rel));
  if (!full.startsWith(publicDir + path.sep)) throw new HttpError(404, 'Not found');
  const ext = path.extname(full).toLowerCase();
  if (!MIME[ext]) throw new HttpError(404, 'Not found');
  let st;
  try { st = fs.statSync(full); } catch { throw new HttpError(404, 'Not found'); }
  if (!st.isFile()) throw new HttpError(404, 'Not found');
  const etag = `W/"${st.size}-${Math.floor(st.mtimeMs)}"`;
  const h = { 'Content-Type': MIME[ext], ETag: etag, 'Cache-Control': /^\/assets\/.+-[\w-]{6,}\./.test(rel) ? 'public, max-age=31536000, immutable' : 'no-cache' };
  if (req.headers['if-none-match'] === etag) return send(req, res, 304, '', h);
  send(req, res, 200, fs.readFileSync(full), h);
}

function createHandler({ router, publicDir, trustProxy, isSecure, resolveUser, corsOrigins = new Set(), sameSite = 'Lax', limiter = new RateLimiter(), globalLimit = 600 }) {
  publicDir = publicDir ? path.resolve(publicDir) : null;
  return async function handler(req, res) {
    const secure = isSecure(req);
    applyHeaders(res, secure, { app: !!publicDir });
    try {
      // CORS: only the front-end origins we list may call the API from a browser, and only with credentials we expect.
      const origin = req.headers.origin;
      if (origin && corsOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
      }
      if (req.method === 'OPTIONS') {
        if (!origin || !corsOrigins.has(origin)) throw new HttpError(403, 'Origin not allowed');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Swipe');
        res.setHeader('Access-Control-Max-Age', '600');
        return send(req, res, 204, '');
      }
      if (!['GET', 'HEAD', 'POST', 'PUT', 'DELETE'].includes(req.method)) throw new HttpError(405, 'Method not allowed');
      if (!req.url || req.url.length > 2048 || req.url[0] !== '/') throw new HttpError(414, 'Bad URL');
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;
      const ip = clientIp(req, trustProxy);
      const g = limiter.hit(`g:${ip}`, globalLimit, 60000);
      if (!g.ok) throw new HttpError(429, 'Too many requests. Please slow down.', { retryAfter: g.retryAfter });

      const cookies = []; 
      const ctx = {
        req, res, url, pathname, ip, secure, params: {}, query: cleanQuery(url.searchParams), body: {}, rawBody: null, user: null,
        setCookie: (name, value, o = {}) => cookies.push(serializeCookie(name, value, { secure: secure || sameSite === 'None', sameSite, ...o })),
        json(status, data, headers = {}) { send(req, res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', ...headers }); },
        html(status, body) { send(req, res, status, body, { 'Content-Type': 'text/html; charset=utf-8' }); },
        redirect(location, status = 302) { send(req, res, status, '', { Location: location }); },
        binary(status, buf, headers) { send(req, res, status, buf, headers); }
      };
      const origSetHeader = res.writeHead.bind(res);
      res.writeHead = (status, headers) => { if (cookies.length) res.setHeader('Set-Cookie', cookies); return origSetHeader(status, headers); };

      const m = router.match(req.method, pathname);
      if (m && m.methodNotAllowed) throw new HttpError(405, 'Method not allowed');
      if (!m) {
        if (pathname.startsWith('/api/') || !publicDir) throw new HttpError(404, 'Not found');
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
        try { return serveStatic(req, res, publicDir, pathname); }
        catch (e) {
          // Single-page app: any other path without a file extension is a client-side route.
          if (e instanceof HttpError && e.status === 404 && !path.extname(pathname) && !/^\/(img|e)\//.test(pathname)) return serveStatic(req, res, publicDir, '/');
          throw e;
        }
      }
      const { route, params } = m;
      ctx.params = params;
      const isApi = pathname.startsWith('/api/');
      if (isApi) res.setHeader('Cache-Control', 'no-store');
      const mutating = req.method !== 'GET' && req.method !== 'HEAD';
      if (mutating && route.opts.csrf !== false) checkCsrf(req, corsOrigins);
      if (mutating && (req.headers['content-length'] > 0 || req.headers['transfer-encoding'])) {
        const limit = route.opts.bodyLimit || 20 * 1024;
        const buf = await readBody(req, limit);
        if (route.opts.raw) ctx.rawBody = buf;
        else if (buf.length) {
          if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Send JSON');
          let parsed; try { parsed = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'Invalid JSON'); }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError(400, 'Invalid JSON');
          assertCleanJson(parsed);
          ctx.body = parsed;
        }
      } else if (mutating) req.resume();
      if (isApi && route.opts.auth !== false) ctx.user = await resolveUser(ctx);
      // A blanket ceiling on what one signed-in account can change per minute, on top of each route's own limits.
      if (mutating && ctx.user) { const u = limiter.hit(`u:${ctx.user.id}`, 120 * (globalLimit / 600), 60000); if (!u.ok) throw new HttpError(429, 'Too many requests. Please slow down.', { retryAfter: u.retryAfter }); }
      for (const h of route.handlers) {
        const out = await h(ctx);
        if (res.writableEnded || res.headersSent) return;
        if (out !== undefined) return ctx.json(200, out);
      }
      if (!res.headersSent) send(req, res, 204, '');
    } catch (e) {
      if (res.headersSent) { try { res.end(); } catch {} return; }
      if (e instanceof HttpError) {
        const h = { 'Content-Type': 'application/json; charset=utf-8' };
        if (e.extra && e.extra.retryAfter) h['Retry-After'] = String(e.extra.retryAfter);
        const { retryAfter, ...extra } = e.extra || {};
        return send(req, res, e.status, JSON.stringify({ error: e.message, ...extra }), h);
      }
      console.error('Unhandled error:', e && e.stack || e);
      send(req, res, 500, JSON.stringify({ error: 'Something went wrong on our side' }), { 'Content-Type': 'application/json; charset=utf-8' });
    }
  };
}

module.exports = { Router, createHandler, HttpError };
