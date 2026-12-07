// Talks to the Swipe API. With VITE_API_URL empty it uses the same origin (Vite proxy in dev, reverse proxy in production).
export const API_BASE = (import.meta.env?.VITE_API_URL || '').replace(/\/+$/, '');
export const assetUrl = p => (p ? (/^https?:/.test(p) ? p : API_BASE + p) : null);

let onUnauthorized = () => {};
export const setUnauthorizedHandler = fn => { onUnauthorized = fn; };

export async function api(path, { method = 'GET', body } = {}) {
  const init = { method, headers: { 'x-swipe': '1' }, credentials: API_BASE ? 'include' : 'same-origin' };
  if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(API_BASE + path, init); } catch { throw new Error('Network problem. Check your connection and try again.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(d.error || 'Something went wrong');
    e.status = r.status; e.data = d;
    if (r.status === 401) onUnauthorized();
    throw e;
  }
  return d;
}
