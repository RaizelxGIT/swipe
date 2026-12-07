'use strict';
/* Swipe front end, part 1: helpers, router, discovery, event page, checkout, tickets, auth. Dashboard lives in host.js. */
const $app = document.getElementById('app'), $nav = document.getElementById('nav');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const naira = n => Number(n) > 0 ? '₦' + Number(n).toLocaleString('en-NG') : 'Free';
const money = n => '₦' + Number(n || 0).toLocaleString('en-NG');
const TZ = 'Africa/Lagos';
const fmtDate = d => new Date(d).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ });
const fmtShort = d => new Date(d).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ });
const fmtClock = d => new Date(d).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ });
const fmtChartDay = s => new Date(s + 'T12:00:00Z').toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const toInput = iso => new Date(new Date(iso).getTime() + 3600000).toISOString().slice(0, 16); // Lagos wall clock for <input type=datetime-local>
const lagosDate = (offset = 0) => new Date(Date.now() + 3600000 + offset * 86400000).toISOString().slice(0, 10);
const store = {
  get: (k, f) => { try { return JSON.parse(localStorage.getItem(k)) ?? f; } catch { return f; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const saveCodes = codes => store.set('swipe_tickets', [...new Set([...codes, ...store.get('swipe_tickets', [])])].slice(0, 100));

let me = null, cfg = { categories: [], cities: [], googleClientId: null, paystackEnabled: false };

async function api(url, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { 'x-swipe': '1' }, credentials: 'same-origin' };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  let r;
  try { r = await fetch(url, init); } catch { throw new Error('Network problem. Check your connection and try again.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(d.error || 'Something went wrong');
    e.status = r.status; e.data = d;
    if (r.status === 401 && me) { me = null; renderNav(); }
    throw e;
  }
  return d;
}
let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}
const loadScript = src => new Promise((res, rej) => {
  if (document.querySelector(`script[src="${src}"]`)) return res();
  const s = document.createElement('script');
  s.src = src; s.async = true; s.onload = res; s.onerror = () => { s.remove(); rej(new Error('Could not load ' + new URL(src).hostname)); };
  document.head.appendChild(s);
});
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(t); t.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch {}
  t.remove(); return ok;
}
const cutoffLabel = h => (h === 0 ? 'until the event starts' : h === 1 ? '1 hour before' : h % 24 === 0 ? `${h / 24 === 1 ? '24 hours' : h / 24 + ' days'} before` : `${h} hours before`);
const eventLink = id => location.origin + '/e/' + id;
const go = hash => { location.hash = hash; };
const loading = () => { $app.innerHTML = '<p class="empty">Loading…</p>'; };

/* ---------- router ---------- */
const hostViews = {}; // filled by host.js
let stopHooks = [];
function onLeave(fn) { stopHooks.push(fn); }
function parseHash() {
  const [path, qs = ''] = location.hash.replace(/^#\/?/, '').split('?');
  return { parts: path.split('/').filter(Boolean).map(decodeURIComponent), query: Object.fromEntries(new URLSearchParams(qs)) };
}
function requireAuth() {
  if (me) return true;
  go('#/login?next=' + encodeURIComponent(location.hash));
  return false;
}
async function route() {
  stopHooks.forEach(f => { try { f(); } catch {} }); stopHooks = [];
  const { parts, query } = parseHash();
  const [a, b, c] = parts;
  renderNav(a || '');
  try {
    if (!a) await discover(query);
    else if (a === 'event' && b) await eventPage(b);
    else if (a === 'pay' && b) await payPage(b);
    else if (a === 'tickets') await myTickets();
    else if (a === 'ticket' && b) await ticketPage(b, query);
    else if (a === 'login') authPage('login', query);
    else if (a === 'signup') authPage('signup', query);
    else if (a === 'host') { if (!requireAuth()) return; await hostViews.route(b, c); }
    else if (a === 'admin') { if (!requireAuth()) return; await adminRoute(b); }
    else $app.innerHTML = '<p class="empty">Page not found. <a href="#/">Back to events</a></p>';
  } catch (e) {
    if (e.status === 401 && (a === 'host' || a === 'admin')) { go('#/login?next=' + encodeURIComponent(location.hash)); return; }
    $app.innerHTML = `<p class="empty">${esc(e.message)} <a href="#/">Back to events</a></p>`;
  }
  if (a !== 'host' || !b) window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

function renderNav(active) {
  if (active === undefined) active = parseHash().parts[0] || '';
  const l = (h, t, k) => `<a href="${h}" class="${active === k ? 'on' : ''}">${t}</a>`;
  $nav.innerHTML = l('#/', 'Discover', '') + l('#/tickets', 'My tickets', 'tickets') +
    (me ? l('#/host', 'Dashboard', 'host') + (me.role === 'admin' ? l('#/admin', 'Admin', 'admin') : '') + '<a class="btn small" href="#/host/new">Create event</a>' + (canInstallNow() ? '<button class="linkbtn" id="navinstall" type="button">Install app</button>' : '') + '<button class="linkbtn" id="logout" type="button">Log out</button>'
        : l('#/login', 'Log in', 'login') + (canInstallNow() ? '<button class="linkbtn" id="navinstall" type="button">Install app</button>' : '') + '<a class="btn small" href="#/signup">Host an event</a>');
  const ni = document.getElementById('navinstall'); if (ni) ni.onclick = () => showInstall(true);
  const lo = document.getElementById('logout');
  if (lo) lo.onclick = async () => { try { await api('/api/auth/logout', { method: 'POST', body: {} }); } catch {} me = null; renderNav(); go('#/'); toast('Logged out'); };
}

/* ---------- sharing ---------- */
document.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-copy],[data-share]');
  if (!el) return;
  if (el.dataset.copy) { toast(await copyText(el.dataset.copy) ? 'Link copied' : 'Press and hold the link to copy it'); return; }
  const url = eventLink(el.dataset.share), title = el.dataset.title || 'Event tickets';
  if (navigator.share) { try { await navigator.share({ title, text: el.dataset.text || title, url }); } catch {} return; }
  toast(await copyText(url) ? 'Link copied' : url);
});

/* ---------- discovery ---------- */
function datePresets() {
  const dow = new Date(Date.now() + 3600000).getUTCDay(); // 0 Sun .. 6 Sat in Lagos
  const sat = dow === 6 ? 0 : dow === 0 ? -1 : 6 - dow, sun = dow === 0 ? 0 : sat + 1;
  return { today: [lagosDate(0), lagosDate(0)], weekend: [lagosDate(sat), lagosDate(sun)], week: [lagosDate(0), lagosDate(7)], month: [lagosDate(0), lagosDate(30)] };
}
function evCard(e) {
  const price = e.minPrice === null ? '' : e.minPrice === 0 ? 'Free' : 'From ' + naira(e.minPrice);
  return `<a class="ev" href="#/event/${esc(e.id)}">
    <div class="img">${e.imageUrl ? `<img src="${esc(e.imageUrl)}" alt="" loading="lazy">` : `<div class="ph">${esc(e.categoryLabel)}</div>`}</div>
    <div class="body">
      <span class="pill">${esc(e.categoryLabel)}</span>
      <h3>${esc(e.title)}</h3>
      <div class="meta"><span>${esc(fmtShort(e.startsAt))}</span><span>${esc(e.venue)}, ${esc(e.city)}</span></div>
      <div class="row"><span class="price">${esc(price)}</span>${e.soldOut ? '<span class="pill bad">Sold out</span>' : ''}</div>
    </div></a>`;
}
async function discover(query) {
  const f = { q: query.q || '', city: query.city || '', category: query.category || '', from: query.from || '', to: query.to || '', free: query.free === '1' ? '1' : '', page: Math.max(1, parseInt(query.page, 10) || 1) };
  $app.innerHTML = `
    <section class="hero"><h1>Find what’s on.</h1><p>Parties, ceremonies, concerts and more. Search by place and date, then get your ticket in a tap.</p></section>
    <form class="searchbar" id="sf" role="search">
      <label class="wide">Search<input name="q" type="search" placeholder="Event, venue or keyword" value="${esc(f.q)}" maxlength="60"></label>
      <label>City<input name="city" list="cities" placeholder="Any city" value="${esc(f.city)}" maxlength="40" autocomplete="off"></label>
      <label>From<input name="from" type="date" value="${esc(f.from)}"></label>
      <label>To<input name="to" type="date" value="${esc(f.to)}"></label>
      <button class="btn go" type="submit">Search</button>
      <datalist id="cities">${cfg.cities.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
    </form>
    <div class="chips" id="datechips" aria-label="Quick dates"></div>
    <div class="chips" id="catchips" aria-label="Categories"></div>
    <div id="results"></div>`;
  const form = document.getElementById('sf'), results = document.getElementById('results');
  const presets = datePresets();
  const read = () => { for (const k of ['q', 'city', 'from', 'to']) f[k] = form[k].value.trim(); };
  const paintChips = () => {
    const dateOn = k => f.from === presets[k][0] && f.to === presets[k][1];
    const any = !f.from && !f.to;
    const dc = (key, label, on) => `<button type="button" class="chip ${on ? 'on' : ''}" data-date="${key}">${label}</button>`;
    document.getElementById('datechips').innerHTML = dc('any', 'Any date', any) + dc('today', 'Today', dateOn('today')) + dc('weekend', 'This weekend', dateOn('weekend')) +
      dc('week', 'Next 7 days', dateOn('week')) + dc('month', 'Next 30 days', dateOn('month')) + `<button type="button" class="chip ${f.free ? 'on' : ''}" data-free="1">Free only</button>`;
    document.getElementById('catchips').innerHTML = `<button type="button" class="chip ${f.category ? '' : 'on'}" data-cat="">All categories</button>` +
      cfg.categories.map(c => `<button type="button" class="chip ${f.category === c.id ? 'on' : ''}" data-cat="${esc(c.id)}">${esc(c.label)}</button>`).join('');
  };
  async function load(scroll) {
    const p = new URLSearchParams();
    for (const k of ['q', 'city', 'category', 'from', 'to', 'free']) if (f[k]) p.set(k, f[k]);
    if (f.page > 1) p.set('page', f.page);
    history.replaceState(null, '', '#/' + (p.toString() ? '?' + p : ''));
    paintChips();
    results.innerHTML = '<p class="empty">Searching…</p>';
    try {
      const d = await api('/api/events?' + p);
      const filtered = f.q || f.city || f.category || f.from || f.to || f.free;
      results.innerHTML = d.events.length
        ? `<div class="results-head"><span>${d.total} event${d.total === 1 ? '' : 's'}${filtered ? ' match your search' : ' coming up'}</span></div><div class="evgrid">${d.events.map(evCard).join('')}</div>` +
          (d.pages > 1 ? `<div class="pager"><button class="btn ghost small" data-page="${f.page - 1}" ${f.page <= 1 ? 'disabled' : ''}>Previous</button><span>Page ${d.page} of ${d.pages}</span><button class="btn ghost small" data-page="${f.page + 1}" ${f.page >= d.pages ? 'disabled' : ''}>Next</button></div>` : '')
        : `<p class="empty">${filtered ? 'No events match that search. Try another date, city or category.' : 'No events yet. Be the first to <a href="#/signup">host one</a>.'}</p>`;
      if (scroll) results.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { results.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
  }
  form.onsubmit = ev => { ev.preventDefault(); read(); f.page = 1; load(); };
  $app.onclick = ev => {
    const t = ev.target.closest('[data-date],[data-cat],[data-free],[data-page]');
    if (!t || !$app.contains(t)) return;
    read();
    if (t.dataset.date !== undefined) { const k = t.dataset.date; [f.from, f.to] = k === 'any' ? ['', ''] : presets[k]; form.from.value = f.from; form.to.value = f.to; }
    else if (t.dataset.cat !== undefined) f.category = t.dataset.cat;
    else if (t.dataset.free) f.free = f.free ? '' : '1';
    else if (t.dataset.page) { f.page = Number(t.dataset.page); return load(true); }
    f.page = 1; load();
  };
  onLeave(() => { $app.onclick = null; });
  load();
}

/* ---------- event page + checkout ---------- */
async function eventPage(id) {
  loading();
  const e = await api('/api/events/' + encodeURIComponent(id));
  const draft = e.status === 'draft', cancelled = e.status === 'cancelled';
  const avail = e.tiers.filter(t => !t.soldOut);
  const sel = avail[0] || null;
  document.title = e.title + ' | Swipe';
  onLeave(() => { document.title = 'Swipe | Find events and get tickets'; });
  const tierHtml = e.tiers.map(t => {
    const note = t.soldOut ? 'Sold out' : t.remaining <= 10 ? `${t.remaining} left` : '';
    return `<label class="tier ${t.soldOut ? 'off' : ''} ${t === sel ? 'on' : ''}"><input type="radio" name="tier" value="${esc(t.id)}" ${t.soldOut ? 'disabled' : ''} ${t === sel ? 'checked' : ''}>
      <span class="t"><b>${esc(t.name)}</b>${t.description ? `<span>${esc(t.description)}</span>` : ''}${note ? `<span>${note}</span>` : ''}</span><span class="p">${naira(t.price)}</span></label>`;
  }).join('');
  $app.innerHTML = `
    <a class="back" href="#/">‹ All events</a>
    ${draft ? '<div class="banner">This is a draft preview. Only you can see it. Publish it from your dashboard to open sales.</div>' : ''}
    ${cancelled ? '<div class="banner bad">This event was cancelled. If you bought a ticket, your refund is issued automatically.</div>' : ''}
    <div class="cover">${e.imageUrl ? `<img src="${esc(e.imageUrl)}" alt="">` : `<div class="ph">${esc(e.categoryLabel)}</div>`}</div>
    <div class="split">
      <div>
        <span class="pill">${esc(e.categoryLabel)}</span>
        <h1 style="margin-top:12px">${esc(e.title)}</h1>
        <dl class="facts">
          <div><dt>When</dt><dd>${esc(fmtDate(e.startsAt))} <span class="note">until ${esc(fmtClock(e.endsAt))}</span></dd></div>
          <div><dt>Where</dt><dd>${esc(e.venue)}, ${esc(e.city)}${e.address ? `<div class="note">${esc(e.address)}</div>` : ''}</dd></div>
          <div><dt>Hosted by</dt><dd>${esc(e.hostName)}</dd></div>
          <div><dt>Refunds</dt><dd>${e.refundPolicy ? `Until ${esc(fmtDate(e.refundPolicy.deadline))} <span class="note">(${esc(cutoffLabel(e.refundPolicy.cutoffHours))})</span>` : 'No refunds'}</dd></div>
        </dl>
        ${e.description ? `<p class="desc">${esc(e.description)}</p>` : ''}
        <p style="margin-top:24px"><button class="btn ghost small" type="button" data-share="${esc(e.id)}" data-title="${esc(e.title)}" data-text="${esc(e.title + ' on ' + fmtDate(e.startsAt))}">Share this event</button></p>
      </div>
      ${draft || cancelled ? '' : !sel ? '<div class="panel sticky"><h2>Sold out</h2><p class="note">All tickets for this event have been claimed.</p></div>' : `
      <form id="buy" class="panel sticky" novalidate>
        <h2>Tickets</h2>
        <div class="tiers" role="radiogroup" aria-label="Ticket type">${tierHtml}</div>
        <label>Tickets<select name="qty"></select></label>
        <label>Full name<input name="buyer" required autocomplete="name" maxlength="80" value="${esc(me ? me.name : '')}"></label>
        <label>Email<input name="email" type="email" required autocomplete="email" maxlength="254" value="${esc(me ? me.email : '')}"></label>
        <div class="total"><span>Total</span><span id="tot"></span></div>
        <button class="btn block" id="pay" type="submit"></button>
        <p class="note" id="payNote"></p>
      </form>`}
    </div>`;
  const form = document.getElementById('buy');
  if (!form) return;
  const byId = Object.fromEntries(e.tiers.map(t => [t.id, t]));
  const cur = () => byId[form.querySelector('input[name=tier]:checked').value];
  const refresh = () => {
    const t = cur(), keep = Number(form.qty.value) || 1, max = Math.max(1, Math.min(10, t.remaining));
    form.qty.innerHTML = Array.from({ length: max }, (_, i) => `<option>${i + 1}</option>`).join('');
    form.qty.value = String(Math.min(keep, max));
    const total = t.price * Number(form.qty.value);
    document.getElementById('tot').textContent = total > 0 ? money(total) : 'Free';
    document.getElementById('pay').textContent = total > 0 ? `Pay ${money(total)}` : 'Get free ticket';
    document.getElementById('payNote').textContent = total > 0 ? 'Secure card payment by Paystack. Your ticket appears right after.' : 'Your QR ticket appears right after.';
    form.querySelectorAll('.tier').forEach(l => l.classList.toggle('on', l.querySelector('input').checked));
  };
  form.addEventListener('change', refresh);
  refresh();
  form.onsubmit = async ev => {
    ev.preventDefault();
    if (!form.buyer.value.trim() || !form.email.value.trim()) return toast('Enter your name and email');
    const btn = document.getElementById('pay'), label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Please wait…';
    try {
      const r = await api('/api/orders', { method: 'POST', body: { eventId: e.id, tierId: cur().id, quantity: Number(form.qty.value), name: form.buyer.value, email: form.email.value } });
      if (r.authorizationUrl) {
        const u = new URL(r.authorizationUrl);
        if (u.protocol !== 'https:' || !u.hostname.endsWith('paystack.com')) throw new Error('Unexpected payment address. Please try again.');
        location.href = u.href;
        return;
      }
      const codes = r.tickets.map(t => t.code);
      saveCodes(codes);
      go(`#/ticket/${codes[0]}?new=${codes.length}`);
    } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = label; }
  };
}

/* ---------- after Paystack: confirm the payment, then show the ticket ---------- */
async function payPage(ref) {
  $app.innerHTML = '<div class="panel narrow"><h2>Confirming your payment…</h2><p class="note">This takes a few seconds. Please don’t close this page.</p></div>';
  let alive = true; onLeave(() => { alive = false; });
  for (let attempt = 0; attempt < 6 && alive; attempt++) {
    try {
      const r = await api(`/api/orders/${encodeURIComponent(ref)}/verify`, { method: 'POST', body: {} });
      const codes = r.tickets.map(t => t.code);
      saveCodes(codes);
      return go(`#/ticket/${codes[0]}?new=${codes.length}`);
    } catch (e) {
      if (e.status === 409 && /processing/i.test(e.message) && attempt < 5) { await new Promise(r => setTimeout(r, 3000)); continue; }
      $app.innerHTML = `<div class="panel narrow"><h2>We couldn’t confirm that payment</h2><p>${esc(e.message)}</p>
        <p class="note">If money left your account, wait a minute and check again. Your ticket is issued automatically once Paystack confirms it.</p>
        <button class="btn" id="again" type="button">Check again</button><a class="btn ghost" href="#/">Back to events</a></div>`;
      document.getElementById('again').onclick = () => payPage(ref);
      return;
    }
  }
}

/* ---------- tickets ---------- */
const ticketState = (t, e) => (t.status === 'refunded' ? ['Refunded', 'warn'] : e && e.status === 'cancelled' ? ['Cancelled', 'bad'] : t.status === 'used' ? ['Used', 'warn'] : ['Valid', 'ok']);
async function ticketPage(code, query) {
  loading();
  const { ticket: t, event: e, qr, refund: rf } = await api('/api/tickets/' + encodeURIComponent(code));
  const n = Number(query.new) || 0;
  const url = e ? eventLink(e.id) : '';
  const text = e ? `I’m going to ${e.title} on ${fmtDate(e.startsAt)}. Get your ticket here: ${url}` : '';
  const [stLabel, stCls] = ticketState(t, e);
  const dead = t.status === 'refunded' || (e && e.status === 'cancelled');
  if (n && !dead) scheduleInstallPrompt(1500); // right after a purchase is the best moment to offer the app
  const refundBox = () => {
    if (!rf || t.status === 'refunded' || t.status === 'used') return '';
    if (e && e.status === 'cancelled') return '<p class="note refnote">The organiser cancelled this event. Refunds are issued automatically to the original payment method and can take up to 10 business days.</p>';
    if (!rf.ok) return `<p class="note refnote">${esc(rf.message)}</p>`;
    const free = rf.ticketPrice === 0;
    return `<details class="refundbox"><summary>${free ? 'Can’t make it? Cancel this ticket' : 'Can’t make it? Get a refund'}</summary>
      <div class="stack" style="margin-top:12px">
        <p class="note">${free ? 'This frees up your spot for someone else.' : `You’ll get <strong>${money(rf.refundAmount)}</strong> back${rf.processingFee > 0 ? `. The payment processor keeps a non-refundable fee of ${money(rf.processingFee)}` : ''}. Refunds can take up to 10 business days to reach your bank.`}</p>
        <p class="note">Refunds close ${esc(fmtDate(rf.deadline))}.</p>
        <label>Confirm the email you used to buy<input id="rfemail" type="email" autocomplete="email" maxlength="254" placeholder="you@example.com"></label>
        <p class="err" id="rferr" role="alert"></p>
        <button class="btn danger" id="rfgo" type="button">${free ? 'Cancel ticket' : 'Request refund'}</button>
      </div></details>`;
  };
  $app.innerHTML = `
    <a class="back" href="#/tickets">‹ My tickets</a>
    <article class="ticket ${dead ? 'dead' : ''}">
      <div class="head">
        <span class="pill ${stCls}">${stLabel}</span>
        <h1>${esc(e ? e.title : 'Event')}</h1>
        <div class="meta">${e ? `<span>${esc(fmtDate(e.startsAt))}</span><span>${esc(e.venue)}, ${esc(e.city)}</span>` : ''}<span>${esc(t.name)} · ${esc(t.tierName)}</span></div>
      </div>
      <div class="tear"></div>
      <div class="body">
        ${dead ? `<p class="deadmsg">${t.status === 'refunded' ? 'This ticket was refunded and can no longer be used.' : 'This event was cancelled.'}</p>` : qr ? `<img src="${esc(qr)}" alt="QR code for ticket ${esc(t.code)}">` : ''}
        <div class="code">${esc(t.code)}</div>
        ${dead ? '' : '<p class="note">Show this code at the entrance.</p>'}
        ${!dead && qr ? `<a class="btn ghost small" href="${esc(qr)}" download="${esc(t.code)}.png">Save QR image</a>` : ''}
      </div>
    </article>
    ${n > 1 ? `<p class="note" style="text-align:center;margin-top:16px">You bought ${n} tickets. <a href="#/tickets">See them all</a></p>` : ''}
    <div class="refundwrap">${refundBox()}</div>
    ${e && !dead ? `<section class="invite" aria-labelledby="invh">
      <h2 id="invh">${n ? 'You’re in. Bring your friends.' : 'Going with friends?'}</h2>
      <p>Send them the link so they can grab tickets too. It’s better when everyone’s there.</p>
      <div class="btns">
        <button class="btn small" type="button" data-share="${esc(e.id)}" data-title="${esc(e.title)}" data-text="${esc(text)}">Share</button>
        <a class="btn small" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(text)}">WhatsApp</a>
        <button class="btn small ghost" type="button" data-copy="${esc(url)}">Copy link</button>
      </div></section>` : ''}`;
  const go1 = document.getElementById('rfgo');
  if (go1) go1.onclick = async () => {
    const err = document.getElementById('rferr'); err.textContent = '';
    const email = document.getElementById('rfemail').value.trim();
    if (!email) { err.textContent = 'Enter the email you used to buy.'; return; }
    go1.disabled = true; go1.textContent = 'Working…';
    try { const r = await api(`/api/tickets/${encodeURIComponent(t.code)}/refund`, { method: 'POST', body: { email } }); toast(r.refundAmount > 0 ? `Refund of ${money(r.refundAmount)} started` : 'Ticket cancelled'); ticketPage(code, {}); }
    catch (ex) { err.textContent = ex.message; go1.disabled = false; go1.textContent = 'Try again'; }
  };
}

async function myTickets() {
  const codes = store.get('swipe_tickets', []);
  loading();
  const list = codes.length ? await api('/api/tickets?codes=' + encodeURIComponent(codes.join(','))) : [];
  $app.innerHTML = `<div class="page-head"><h1 style="font-size:2rem">My tickets</h1></div>` + (list.length ? `<div class="stack">${list.map(({ ticket: t, event: e }) => { const [l, c] = ticketState(t, e); return `
    <a class="item" href="#/ticket/${esc(t.code)}">
      <div><strong>${esc(e ? e.title : 'Event')}</strong><div class="meta">${e ? `<span>${esc(fmtShort(e.startsAt))}</span>` : ''}<span>${esc(t.tierName)} · <span class="code">${esc(t.code)}</span></span></div></div>
      <span class="pill ${c}">${l}</span>
    </a>`; }).join('')}</div>` : '<p class="empty">Tickets you buy on this device show up here. <a href="#/">Browse events</a></p>');
}

/* ---------- log in / sign up ---------- */
function authPage(mode, query) {
  if (me) return go('#/host');
  const signup = mode === 'signup';
  const next = query.next && query.next.startsWith('#/') ? query.next : '#/host';
  $app.innerHTML = `
    <div class="panel narrow auth">
      <div><h1>${signup ? 'Host on Swipe' : 'Welcome back'}</h1><p class="note">${signup ? 'Create an organiser account to publish events and sell tickets. Buying tickets never needs an account.' : 'Log in to manage your events.'}</p></div>
      ${cfg.googleClientId ? '<div id="gbtn"></div><div class="or">or use your email</div>' : ''}
      <form id="af" class="stack" novalidate>
        ${signup ? '<label>Your name<input name="name" autocomplete="name" required maxlength="60"></label>' : ''}
        <label>Email<input name="email" type="email" autocomplete="email" required maxlength="254"></label>
        <label>Password${signup ? ' <small>at least 10 characters</small>' : ''}<input name="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" required maxlength="128"></label>
        <p class="err" id="err" role="alert"></p>
        <button class="btn block" type="submit">${signup ? 'Create account' : 'Log in'}</button>
      </form>
      <p class="note">${signup ? 'Already have an account? <a href="#/login' + (query.next ? '?next=' + encodeURIComponent(query.next) : '') + '">Log in</a>' : 'New here? <a href="#/signup' + (query.next ? '?next=' + encodeURIComponent(query.next) : '') + '">Create an organiser account</a>'}</p>
    </div>`;
  const err = document.getElementById('err');
  const done = user => { me = user; renderNav(); toast(signup ? 'Welcome to Swipe' : 'Logged in'); go(next); };
  document.getElementById('af').onsubmit = async ev => {
    ev.preventDefault(); err.textContent = '';
    const f = ev.target, btn = f.querySelector('button'); btn.disabled = true;
    try {
      const body = { email: f.email.value, password: f.password.value };
      if (signup) body.name = f.name.value;
      done((await api('/api/auth/' + mode, { method: 'POST', body })).user);
    } catch (e) { err.textContent = e.message; btn.disabled = false; }
  };
  if (cfg.googleClientId) {
    loadScript('https://accounts.google.com/gsi/client').then(() => {
      if (!window.google || !document.getElementById('gbtn')) return;
      google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: async resp => { try { done((await api('/api/auth/google', { method: 'POST', body: { credential: resp.credential } })).user); } catch (e) { err.textContent = e.message; } }
      });
      google.accounts.id.renderButton(document.getElementById('gbtn'), { theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular', width: Math.min(340, document.getElementById('gbtn').clientWidth || 340) });
    }).catch(() => { const g = document.getElementById('gbtn'); if (g) g.innerHTML = '<p class="note">Google sign-in could not load. Use your email instead.</p>'; });
  }
}

/* ---------- PWA: service worker + install prompt ---------- */
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
let installEvent = null, installTimer = null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installDismissed = () => Date.now() - store.get('swipe_install_dismissed', 0) < 14 * 86400000;
const canInstallNow = () => !isStandalone() && !store.get('swipe_installed', false) && !!installEvent;
const canPromptInstall = () => !isStandalone() && !store.get('swipe_installed', false) && !installDismissed() && (!!installEvent || isIos());
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; renderNav(); scheduleInstallPrompt(7000); });
window.addEventListener('appinstalled', () => { installEvent = null; hideInstall(); store.set('swipe_installed', true); renderNav(); toast('Swipe is installed'); });
function hideInstall() { clearTimeout(installTimer); document.getElementById('install')?.remove(); }
function scheduleInstallPrompt(delay) {
  if (!canPromptInstall() || document.getElementById('install')) return;
  clearTimeout(installTimer); installTimer = setTimeout(() => showInstall(false), delay);
}
function showInstall(force) {
  if (document.getElementById('install') || isStandalone()) return;
  if (!force && !canPromptInstall()) return;
  const ios = !installEvent && isIos();
  if (!installEvent && !ios) return;
  const box = document.createElement('div');
  box.id = 'install'; box.className = 'install'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Install Swipe');
  box.innerHTML = `<img src="/icons/icon-192.png" alt="" width="44" height="44">
    <div class="it"><strong>Install Swipe</strong><p>${ios ? 'Tap <svg class="shareico" viewBox="0 0 24 24" width="16" height="16" aria-label="Share"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg> then “Add to Home Screen”. Your tickets will be one tap away.' : 'Keep your tickets one tap away, even without signal.'}</p></div>
    <div class="ib">${ios ? '' : '<button class="btn small" id="inst" type="button">Install</button>'}<button class="linkbtn" id="instno" type="button">${ios ? 'Got it' : 'Not now'}</button></div>`;
  document.body.appendChild(box);
  document.getElementById('instno').onclick = () => { store.set('swipe_install_dismissed', Date.now()); hideInstall(); };
  const yes = document.getElementById('inst');
  if (yes) yes.onclick = async () => {
    const ev = installEvent; if (!ev) return hideInstall();
    hideInstall(); installEvent = null;
    try { ev.prompt(); const r = await ev.userChoice; if (r.outcome !== 'accepted') store.set('swipe_install_dismissed', Date.now()); } catch {}
    renderNav();
  };
}

/* ---------- boot ---------- */
async function boot() {
  // Shared links look like /e/<id>: hop to the normal event page.
  const m = location.pathname.match(/^\/e\/([a-f0-9]+)\/?$/);
  if (m) history.replaceState(null, '', '/#/event/' + m[1]);
  const [meRes, cfgRes] = await Promise.allSettled([api('/api/auth/me'), api('/api/config')]);
  if (meRes.status === 'fulfilled') me = meRes.value.user;
  if (cfgRes.status === 'fulfilled') cfg = cfgRes.value;
  await route();
  if (isIos()) scheduleInstallPrompt(9000);
}
window.addEventListener('DOMContentLoaded', boot);
