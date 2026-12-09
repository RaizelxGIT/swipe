// Security primitives: password hashing, tokens, rate limiting, headers, cookies, request-origin checks.
const crypto = require('crypto');
const { HttpError } = require('./errors');

/* ---------- tokens ---------- */
const rid = (bytes = 8) => crypto.randomBytes(bytes).toString('hex');
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/* ---------- passwords (scrypt, memory-hard, built in) ---------- */
const scrypt = (pw, salt, len, opts) => new Promise((res, rej) => crypto.scrypt(pw, salt, len, opts, (e, k) => (e ? rej(e) : res(k))));
async function hashPassword(pw, { N = 32768, r = 8, p = 1 } = {}) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw.normalize('NFC'), salt, 64, { N, r, p, maxmem: 128 * N * r * 2 });
  return ['scrypt', N, r, p, salt.toString('base64url'), key.toString('base64url')].join('$');
}
async function verifyPassword(pw, stored) {
  try {
    const [alg, N, r, p, salt, hash] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const want = Buffer.from(hash, 'base64url');
    const got = await scrypt(String(pw).normalize('NFC'), Buffer.from(salt, 'base64url'), want.length, { N: +N, r: +r, p: +p, maxmem: 128 * +N * +r * 2 });
    return crypto.timingSafeEqual(got, want);
  } catch { return false; }
}
let dummy;
// Compared against when the account doesn't exist, so response time doesn't reveal which emails are registered.
const dummyHash = () => dummy || (dummy = hashPassword('not-a-real-password-' + rid(8)));

const COMMON = new Set(['password', 'password1', 'password123', '1234567890', 'qwertyuiop', 'iloveyou12', 'letmein123', 'welcome123', 'admin12345', 'abcdefghij', '0123456789', 'passw0rd123']);
function checkPassword(pw, email = '') {
  if (typeof pw !== 'string') throw new HttpError(400, 'Password is required');
  if (pw.length < 10) throw new HttpError(400, 'Use at least 10 characters for your password');
  if (pw.length > 128) throw new HttpError(400, 'Password is too long (128 characters max)');
  if (/^(.)\1+$/.test(pw) || COMMON.has(pw.toLowerCase()) || pw.toLowerCase() === String(email).toLowerCase())
    throw new HttpError(400, 'That password is too easy to guess. Try a longer phrase.');
  return pw;
}

/* ---------- rate limiting (in memory, fixed window) ---------- */
class RateLimiter {
  constructor() {
    this.map = new Map();
    this.timer = setInterval(() => { const now = Date.now(); for (const [k, v] of this.map) if (v.reset <= now) this.map.delete(k); }, 60000);
    this.timer.unref();
  }
  hit(key, max, windowMs) {
    const now = Date.now();
    let e = this.map.get(key);
    if (!e || e.reset <= now) { e = { count: 0, reset: now + windowMs }; this.map.set(key, e); }
    e.count++;
    return { ok: e.count <= max, remaining: Math.max(0, max - e.count), retryAfter: Math.max(1, Math.ceil((e.reset - now) / 1000)) };
  }
  count(key) { const e = this.map.get(key); return e && e.reset > Date.now() ? e.count : 0; }
  retryAfter(key) { const e = this.map.get(key); return e ? Math.max(1, Math.ceil((e.reset - Date.now()) / 1000)) : 1; }
  clear(key) { this.map.delete(key); }
  stop() { clearInterval(this.timer); }
}

// trustProxy = how many reverse proxies sit in front of this server (0 = none). Each proxy appends the address it saw to
// X-Forwarded-For, so with N proxies the real client is the Nth entry from the end. Never trust more hops than you have.
function clientIp(req, trustProxy) {
  const hops = trustProxy === true ? 1 : Number(trustProxy) || 0;
  if (hops > 0) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean);
    if (xff.length) return xff[Math.max(0, xff.length - hops)];
  }
  return req.socket.remoteAddress || 'unknown';
}

/* ---------- headers ---------- */
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://accounts.google.com/gsi/client https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' https://accounts.google.com/gsi/",
  "frame-src https://accounts.google.com/gsi/",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://newwebpay.interswitchng.com https://newwebpay-sandbox.interswitchng.com",
  "frame-ancestors 'none'"
].join('; ');

// API-only CSP: JSON responses never need to load or run anything.
const API_CSP = "default-src 'none'; frame-ancestors 'none'";
function applyHeaders(res, secure, { app = false } = {}) {
  res.setHeader('Content-Security-Policy', app ? CSP : API_CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups'); // Google sign-in popup needs this
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}

/* ---------- cookies ---------- */
function parseCookies(header) {
  const out = Object.create(null);
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore malformed */ }
  }
  return out;
}
function serializeCookie(name, value, { maxAge, secure, httpOnly = true, sameSite = 'Lax', path = '/' } = {}) {
  let c = `${name}=${encodeURIComponent(value)}; Path=${path}; SameSite=${sameSite}`;
  if (httpOnly) c += '; HttpOnly';
  if (secure) c += '; Secure';
  if (maxAge !== undefined) c += `; Max-Age=${Math.floor(maxAge)}`;
  return c;
}

/* ---------- CSRF defence for cookie-authenticated requests ---------- */
// Browsers can't add a custom header cross-site without a CORS preflight (which we never grant),
// and the Origin header (when sent) must match our host. SameSite=Lax cookies are the third layer.
function checkCsrf(req, allowedOrigins = new Set()) {
  const origin = req.headers.origin;
  if (origin && origin !== 'null') {
    let host; try { host = new URL(origin).host; } catch { throw new HttpError(403, 'Blocked request'); }
    // Same origin, or one of the front-end origins we explicitly trust (CORS_ORIGINS / APP_URL).
    if (host !== req.headers.host && !allowedOrigins.has(origin)) throw new HttpError(403, 'Blocked request');
  } else if (origin === 'null') throw new HttpError(403, 'Blocked request');
  if (req.headers['x-swipe'] !== '1') throw new HttpError(403, 'Blocked request');
}

/* ---------- CSV safety (spreadsheet formula injection) ---------- */
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

module.exports = { rid, randomToken, sha256, safeEqual, hashPassword, verifyPassword, dummyHash, checkPassword, RateLimiter, clientIp, applyHeaders, CSP, parseCookies, serializeCookie, checkCsrf, csvCell };
