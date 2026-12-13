// Talks to the Swipe API. With VITE_API_URL empty it uses the same origin (Vite proxy in dev, reverse proxy in production).
export const API_BASE = (import.meta.env?.VITE_API_URL || '').replace(/\/+$/, '');
export const assetUrl = p => (p ? (/^https?:/.test(p) ? p : API_BASE + p) : null);

import { cache } from './lib/cache.js';

let onUnauthorized = () => {};

// Free hosting puts the server to sleep when nobody has used it for a while, and the first request can take up to a minute.
// We tell the page when a request is taking suspiciously long so it can say so, instead of looking broken.
const slowSubs = new Set();
let pending = 0, slowTimer = null, slow = false;
const setSlow = v => { if (slow !== v) { slow = v; slowSubs.forEach(f => f(v)); } };
export const onSlow = f => { slowSubs.add(f); f(slow); return () => slowSubs.delete(f); };
const begin = () => { if (pending++ === 0) slowTimer = setTimeout(() => setSlow(true), 3500); };
const end = () => { if (--pending <= 0) { pending = 0; clearTimeout(slowTimer); setSlow(false); } };
// Wake the server the moment the page opens, while the person is still looking at the first screen.
export const warmUp = () => { try { fetch(API_BASE + '/api/health', { cache: 'no-store', credentials: 'omit' }).catch(() => {}); } catch { /* ignore */ } };
export const setUnauthorizedHandler = fn => { onUnauthorized = fn; };

export async function api(path, { method = 'GET', body } = {}) {
  const init = { method, headers: { 'x-swipe': '1' }, credentials: API_BASE ? 'include' : 'same-origin' };
  if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  let r;
  begin();
  try { r = await fetch(API_BASE + path, init); } catch { end(); throw new Error('Network problem. Check your connection and try again.'); }
  end();
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(d.error || 'Something went wrong');
    e.status = r.status; e.data = d;
    if (r.status === 401) onUnauthorized();
    throw e;
  }
  if (method !== 'GET') cache.clear(); // something changed: nothing saved can be trusted any more
  return d;
}
