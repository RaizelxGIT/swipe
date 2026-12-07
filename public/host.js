'use strict';
/* Swipe front end, part 2: organiser dashboard, event form, ticket types, attendees, door check-in. */

const statusPill = e => {
  if (e.status === 'cancelled') return '<span class="pill bad">Cancelled</span>';
  if (e.status !== 'published') return '<span class="pill warn">Draft</span>';
  return new Date(e.endsAt) < new Date() ? '<span class="pill">Ended</span>' : '<span class="pill ok">Live</span>';
};
const pct = (a, b) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);

function barChart(days, key, unit) {
  const W = 900, H = 150, n = days.length, bw = W / n;
  const max = Math.max(1, ...days.map(d => d[key]));
  const bars = days.map((d, i) => {
    const h = d[key] ? Math.max(4, Math.round((d[key] / max) * H)) : 2;
    const tip = `${fmtChartDay(d.date)}: ${d.tickets} ticket${d.tickets === 1 ? '' : 's'}, ${money(d.revenue)}`;
    return `<rect class="${d[key] ? '' : 'zero'}" x="${(i * bw + 2).toFixed(1)}" y="${H - h}" width="${(bw - 4).toFixed(1)}" height="${h}" rx="2"><title>${esc(tip)}</title></rect>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H + 22}" role="img" aria-label="${esc(unit)} per day for the last ${n} days">${bars}
    <text x="0" y="${H + 16}">${esc(fmtChartDay(days[0].date))}</text><text x="${W}" y="${H + 16}" text-anchor="end">${esc(fmtChartDay(days[n - 1].date))}</text></svg>`;
}
const stat = (value, label, sub) => `<div class="stat"><b>${value}</b><span>${label}</span>${sub ? `<em>${sub}</em>` : ''}</div>`;
const chartBox = (days, title) => {
  const t = days.reduce((s, d) => s + d.tickets, 0), r = days.reduce((s, d) => s + d.revenue, 0);
  return `<div class="chartbox"><h2>${title}</h2><p class="note">${t} ticket${t === 1 ? '' : 's'} and ${money(r)} in the last 30 days</p>${barChart(days, 'tickets', 'Tickets sold')}</div>`;
};

/* ---------- overview of all events ---------- */
const tierName = n => (cfg.tiers[n - 1] || { name: 'Starter' }).name;
async function refreshMe() { try { me = (await api('/api/auth/me')).user || me; } catch {} }

async function hostOverview() {
  loading();
  const [d] = await Promise.all([api('/api/host/events'), refreshMe()]);
  const t = d.totals;
  $app.innerHTML = `
    <div class="page-head"><div><h1 style="font-size:2rem">Dashboard</h1><p>Hi ${esc(me.name.split(' ')[0])}. Here’s how your events are doing. <a href="#/host/account" class="tierlink"><span class="pill dark">Tier ${me.tier} · ${esc(tierName(me.tier))}</span></a></p></div>
      <div class="actions"><a class="btn ghost" href="#/host/money">Payouts</a><a class="btn ghost" href="#/host/account">Account & tier</a><a class="btn" href="#/host/new">Create event</a></div></div>
    ${d.events.length ? `
      <div class="statgrid">
        ${stat(money(t.revenue), 'Ticket sales', t.refundedAmount ? `After ${money(t.refundedAmount)} refunded` : 'Before Paystack fees')}
        ${stat(t.ticketsSold.toLocaleString('en-NG'), 'Tickets sold', `of ${t.capacity.toLocaleString('en-NG')} available`)}
        ${stat(t.checkedIn.toLocaleString('en-NG'), 'Checked in', `${pct(t.checkedIn, t.ticketsSold)}% of tickets sold`)}
        ${stat(t.views.toLocaleString('en-NG'), 'Event page views', `${t.live} live event${t.live === 1 ? '' : 's'}`)}
      </div>
      ${chartBox(d.salesByDay, 'Ticket sales')}
      <h2 style="margin:8px 0 14px">Your events</h2>
      <div class="stack">${d.events.map(e => `
        <a class="erow" href="#/host/${esc(e.id)}">
          <div class="th">${e.imageUrl ? `<img src="${esc(e.imageUrl)}" alt="" loading="lazy">` : `<div class="ph">${esc(e.categoryLabel)}</div>`}</div>
          <div><strong>${esc(e.title)}</strong> ${statusPill(e)}<small>${esc(fmtShort(e.startsAt))} · ${esc(e.city)}</small></div>
          <div class="prog"><div class="bar"><i style="width:${pct(e.ticketsSold, e.capacity)}%"></i></div><small>${e.ticketsSold} of ${e.capacity} tickets</small></div>
          <div class="rev">${money(e.revenue)}<small>sales</small></div><span class="chev" aria-hidden="true">›</span>
        </a>`).join('')}</div>`
    : `<div class="panel"><h2>Create your first event</h2><p class="note">Add the details, a cover image and your ticket types. You can save a draft and publish when you’re ready.</p><div><a class="btn" href="#/host/new">Create event</a></div></div>`}`;
}

/* ---------- one event ---------- */
async function hostEvent(id, tab) {
  loading();
  const d = await api(`/api/host/events/${encodeURIComponent(id)}/dashboard`);
  const e = d.event, t = d.totals, live = e.status === 'published';
  const tabs = [['overview', 'Overview'], ['tickets', 'Ticket types'], ['attendees', 'Attendees'], ['checkin', 'Check-in']];
  $app.innerHTML = `
    <a class="back" href="#/host">‹ Dashboard</a>
    <div class="page-head">
      <div><h1 style="font-size:2rem">${esc(e.title)}</h1><p>${statusPill(e)} &nbsp;${esc(fmtDate(e.startsAt))} · ${esc(e.venue)}, ${esc(e.city)}</p></div>
      <div class="actions">
        <a class="btn ghost small" href="#/event/${esc(e.id)}">${live ? 'View page' : 'Preview'}</a>
        ${live ? `<button class="btn ghost small" type="button" data-share="${esc(e.id)}" data-title="${esc(e.title)}">Share</button>` : ''}
        ${e.status === 'cancelled' ? '' : `<a class="btn ghost small" href="#/host/${esc(e.id)}/edit">Edit</a>
        <button class="btn small" id="pub" type="button">${live ? 'Unpublish' : 'Publish'}</button>
        ${new Date(e.endsAt) > new Date() ? '<button class="btn danger small" id="cancelev" type="button">Cancel event</button>' : ''}`}
      </div>
    </div>
    ${e.status === 'cancelled' ? `<div class="banner bad">This event was cancelled${t.ticketsSold > 0 ? `. Refunding buyers: ${t.ticketsSold} ticket${t.ticketsSold === 1 ? '' : 's'} still to go. This continues automatically.` : '. All buyers have been refunded.'}</div>` : ''}
    <div id="cancelbox"></div>
    <div class="tabs" role="tablist">${tabs.map(([k, l]) => `<a href="#/host/${esc(e.id)}${k === 'overview' ? '' : '/' + k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div>
    <div id="tab"></div>`;
  const pubBtn = document.getElementById('pub');
  if (pubBtn) pubBtn.onclick = async ev => {
    ev.target.disabled = true;
    try { await api(`/api/host/events/${encodeURIComponent(e.id)}/status`, { method: 'POST', body: { status: live ? 'draft' : 'published' } }); toast(live ? 'Event unpublished' : 'Event published'); hostEvent(id, tab); }
    catch (err) { toast(err.message); ev.target.disabled = false; }
  };
  const cbtn = document.getElementById('cancelev');
  if (cbtn) cbtn.onclick = () => cancelPanel(e, id, tab);
  const box = document.getElementById('tab');
  if (tab === 'overview') {
    box.innerHTML = `
      <div class="statgrid" style="margin-top:0">
        ${stat(`${t.ticketsSold}<small style="font-size:1rem;color:var(--mut)"> / ${t.capacity}</small>`, 'Tickets sold', t.refundedTickets ? `${t.refundedTickets} refunded` : `${pct(t.ticketsSold, t.capacity)}% of capacity`)}
        ${stat(money(t.revenue), 'Ticket sales', t.refundedAmount ? `After ${money(t.refundedAmount)} refunded` : 'Before Paystack fees')}
        ${stat(String(t.checkedIn), 'Checked in', `${pct(t.checkedIn, t.ticketsSold)}% of tickets sold`)}
        ${stat(d.views.toLocaleString('en-NG'), 'Page views', `${d.conversion}% bought`)}
      </div>
      <p class="note" style="margin:-8px 0 20px">Refunds: ${e.refund.enabled ? `buyers can cancel until ${esc(fmtDate(e.refundDeadline))} (${esc(cutoffLabel(e.refund.cutoffHours))})` : 'not offered'}.</p>
      ${live ? `<div class="panel" style="margin-bottom:24px"><h2>Your ticket link</h2><p class="note">Anyone with this link can open your event and buy tickets.</p>
        <div class="inline"><input readonly value="${esc(eventLink(e.id))}" aria-label="Ticket link"><button class="btn" type="button" data-copy="${esc(eventLink(e.id))}">Copy</button></div>
        <div class="actions"><button class="btn ghost small" type="button" data-share="${esc(e.id)}" data-title="${esc(e.title)}">Share…</button>
        <a class="btn ghost small" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(e.title + ': get your ticket ' + eventLink(e.id))}">WhatsApp</a></div></div>`
        : '<div class="banner">This event is a draft. Publish it to show it in search and open ticket sales.</div>'}
      ${chartBox(d.salesByDay, 'Ticket sales')}
      <h2 style="margin-bottom:14px">By ticket type</h2>
      <div class="tablewrap" style="margin-bottom:24px"><table><thead><tr><th>Type</th><th>Price</th><th style="min-width:140px">Sold</th><th>Checked in</th><th>Sales</th></tr></thead><tbody>
        ${d.tiers.map(x => `<tr><td><strong>${esc(x.name)}</strong></td><td>${naira(x.price)}</td>
          <td><div class="bar"><i style="width:${pct(x.sold, x.capacity)}%"></i></div><small class="note">${x.sold} of ${x.capacity}${x.held ? ` · ${x.held} held` : ''}${x.refunded ? ` · ${x.refunded} refunded` : ''}</small></td>
          <td>${x.checkedIn}</td><td>${money(x.revenue)}</td></tr>`).join('')}</tbody></table></div>
      <h2 style="margin-bottom:14px">Recent orders</h2>
      ${d.recent.length ? `<div class="tablewrap"><table><tbody>${d.recent.map(o => `<tr><td><strong>${esc(o.name)}</strong><div class="note">${esc(o.quantity)} × ${esc(o.tier)}</div></td><td>${money(o.amount)}</td><td class="note">${esc(fmtShort(o.at))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty" style="padding:16px 0">No orders yet. Share your link to get the first one.</p>'}`;
  } else if (tab === 'tickets') tierTab(box, d, id);
  else if (tab === 'attendees') attendeesTab(box, e);
  else if (tab === 'checkin') checkinTab(box, e, d);
}

function tierTab(box, d, id) {
  const form = (t) => `
    <form class="tierform" data-id="${t ? esc(t.id) : ''}" novalidate>
      <div class="head"><strong>${t ? esc(t.name) : 'Add a ticket type'}</strong>${t ? `<span class="note">${t.sold} sold${t.held ? ` · ${t.held} held` : ''}</span>` : ''}</div>
      <div class="three"><label>Name<input name="name" required maxlength="40" value="${t ? esc(t.name) : ''}" placeholder="e.g. VIP"></label>
        <label>Price (₦)<input name="price" type="number" min="0" max="5000000" step="1" required value="${t ? t.price : ''}" placeholder="0 = free"></label>
        <label>Quantity<input name="capacity" type="number" min="1" max="100000" step="1" required value="${t ? t.capacity : ''}"></label></div>
      <label>Description <small>optional</small><input name="description" maxlength="120" value="${t ? esc(t.description) : ''}" placeholder="What does this ticket include?"></label>
      <p class="err" role="alert"></p>
      <div class="foot"><button class="btn small" type="submit">${t ? 'Save changes' : 'Add ticket type'}</button>${t ? '<button class="btn danger small" type="button" data-del>Delete</button>' : ''}</div>
    </form>`;
  box.innerHTML = `<p class="note" style="margin-bottom:16px">Each event can have up to 10 ticket types, such as Basic, VIP and Premium. Price 0 makes a ticket free.</p>
    <div class="stack">${d.tiers.map(form).join('')}${d.tiers.length < 10 ? form(null) : ''}</div>`;
  box.querySelectorAll('.tierform').forEach(f => {
    const err = f.querySelector('.err'), tid = f.dataset.id;
    f.onsubmit = async ev => {
      ev.preventDefault(); err.textContent = '';
      const body = { name: f.name.value, price: f.price.value, capacity: f.capacity.value, description: f.description.value };
      try {
        if (tid) await api('/api/host/tiers/' + encodeURIComponent(tid), { method: 'PUT', body });
        else await api(`/api/host/events/${encodeURIComponent(id)}/tiers`, { method: 'POST', body });
        toast(tid ? 'Saved' : 'Ticket type added'); hostEvent(id, 'tickets');
      } catch (e) { err.textContent = e.message; }
    };
    const del = f.querySelector('[data-del]');
    if (del) del.onclick = async () => {
      if (!confirm('Delete this ticket type?')) return;
      try { await api('/api/host/tiers/' + encodeURIComponent(tid), { method: 'DELETE' }); toast('Deleted'); hostEvent(id, 'tickets'); }
      catch (e) { err.textContent = e.message; }
    };
  });
}

function attendeesTab(box, e) {
  box.innerHTML = `<div class="inline" style="margin-bottom:16px"><input id="aq" type="search" placeholder="Search by name, email or code" maxlength="60" aria-label="Search attendees">
    <a class="btn ghost" href="/api/host/events/${esc(e.id)}/attendees.csv" download>Export CSV</a></div><div id="alist"></div>`;
  const list = document.getElementById('alist');
  let timer;
  async function load() {
    try {
      const d = await api(`/api/host/events/${encodeURIComponent(e.id)}/attendees?q=${encodeURIComponent(document.getElementById('aq').value)}`);
      list.innerHTML = d.attendees.length ? `<div class="tablewrap"><table><thead><tr><th>Name</th><th>Ticket</th><th>Code</th><th>Status</th></tr></thead><tbody>${d.attendees.map(a => `
        <tr><td>${esc(a.name)}<div class="note">${esc(a.email)}</div></td><td>${esc(a.tierName)}</td><td class="code">${esc(a.code)}</td>
        <td><span class="pill ${a.refunded ? 'warn' : a.usedAt ? 'ok' : ''}">${a.refunded ? 'Refunded' : a.usedAt ? 'Checked in' : 'Not yet'}</span></td></tr>`).join('')}</tbody></table></div>` +
        (d.total > d.attendees.length ? `<p class="note" style="margin-top:10px">Showing ${d.attendees.length} of ${d.total}. Export the CSV for everyone.</p>` : '')
        : '<p class="empty">No attendees yet.</p>';
    } catch (err) { list.innerHTML = `<p class="empty">${esc(err.message)}</p>`; }
  }
  document.getElementById('aq').oninput = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
  load();
}

/* ---------- door check-in ---------- */
function checkinTab(box, e, d) {
  let stream = null, scanTimer = null, checked = d.totals.checkedIn;
  const stop = () => { clearInterval(scanTimer); scanTimer = null; if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; } };
  onLeave(stop);
  box.innerHTML = `<div class="split"><div class="panel">
      <h2>Scan tickets</h2>
      <p class="note" id="count">${checked} of ${d.totals.ticketsSold} checked in</p>
      <video id="cam" playsinline muted></video>
      <button class="btn ghost" id="camBtn" type="button">Start camera</button>
      <div id="res" class="result" role="status"></div>
      <form id="manual" class="inline"><input name="code" placeholder="Or type a code, e.g. SWP-…" autocomplete="off" required maxlength="30"><button class="btn" type="submit">Check</button></form>
    </div><div><p class="note">Each ticket works once. Scanning a used ticket shows when it was checked in, and tickets for other events are rejected.</p></div></div>`;
  const res = document.getElementById('res');
  const show = (cls, msg) => { res.className = 'result ' + cls; res.textContent = msg; };
  async function check(code) {
    try {
      const r = await api(`/api/host/events/${encodeURIComponent(e.id)}/scan`, { method: 'POST', body: { code } });
      if (r.status === 'refunded') show('bad', `Refunded: ${r.ticket.name}. Do not admit.`);
      else if (r.status === 'valid') { checked++; document.getElementById('count').textContent = `${checked} of ${d.totals.ticketsSold} checked in`; show('ok', `Valid: ${r.ticket.name} (${r.ticket.tierName})`); }
      else show('warn', `Already used: ${r.ticket.name}, ${fmtClock(r.ticket.usedAt)}`);
    } catch (err) { show('bad', err.message); }
  }
  document.getElementById('manual').onsubmit = ev => { ev.preventDefault(); const i = ev.target.code; check(i.value); i.value = ''; };
  const video = document.getElementById('cam');
  document.getElementById('camBtn').onclick = async ev => {
    const btn = ev.target;
    if (stream) { stop(); video.style.display = 'none'; btn.textContent = 'Start camera'; return; }
    try {
      await loadScript('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js');
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    } catch { return toast('Camera unavailable. Type the ticket code instead.'); }
    video.srcObject = stream; video.style.display = 'block'; await video.play(); btn.textContent = 'Stop camera';
    const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    let last = '', lastAt = 0;
    scanTimer = setInterval(() => {
      if (!video.videoWidth || !window.jsQR) return;
      c.width = video.videoWidth; c.height = video.videoHeight;
      x.drawImage(video, 0, 0);
      const img = x.getImageData(0, 0, c.width, c.height);
      const r = window.jsQR(img.data, c.width, c.height);
      if (r && r.data && (r.data !== last || Date.now() - lastAt > 4000)) { last = r.data; lastAt = Date.now(); check(r.data); }
    }, 250);
  };
}

/* ---------- create / edit event ---------- */
async function prepImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('Choose a JPG, PNG or WebP image');
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('That image could not be read'); }
  const scale = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  let q = 0.85, url;
  do { url = c.toDataURL('image/jpeg', q); q -= 0.1; } while (url.length > 1.9e6 && q > 0.3);
  if (url.length > 1.9e6) throw new Error('That image is too large. Try a smaller one.');
  return url;
}

async function eventForm(id) {
  loading();
  const [ev] = await Promise.all([id ? api('/api/host/events/' + encodeURIComponent(id)) : null, refreshMe()]);
  const tier = cfg.tiers[me.tier - 1] || cfg.tiers[0];
  const refundAllowed = cfg.refundCutoffOptions.filter(hrs => hrs >= tier.minRefundCutoffHours);
  const refundValue = ev ? (ev.refund && ev.refund.enabled ? String(ev.refund.cutoffHours) : 'none') : String(refundAllowed.includes(48) ? 48 : refundAllowed[0]);
  let imageId = ev ? ev.imageId : null, imageUrl = ev ? ev.imageUrl : null;
  const rows = [{ name: 'Basic', price: '', capacity: '' }];
  const trow = (t, i) => `<div class="trow" data-i="${i}">
      <label class="name">Name<input name="tname" value="${esc(t.name)}" maxlength="40" placeholder="e.g. VIP" required></label>
      <label>Price (₦)<input name="tprice" type="number" min="0" max="5000000" step="1" value="${esc(t.price)}" placeholder="0 = free"></label>
      <label>Quantity<input name="tcap" type="number" min="1" max="100000" step="1" value="${esc(t.capacity)}"></label>
      <button class="btn ghost x" type="button" data-rm="${i}" aria-label="Remove ticket type" ${rows.length < 2 ? 'disabled' : ''}>×</button></div>`;
  $app.innerHTML = `
    <a class="back" href="${ev ? '#/host/' + esc(ev.id) : '#/host'}">‹ ${ev ? 'Back to event' : 'Dashboard'}</a>
    <div class="page-head"><h1 style="font-size:2rem">${ev ? 'Edit event' : 'Create an event'}</h1></div>
    <div class="tiernote"><strong>${esc(tier.name)} limits:</strong> up to ${tier.maxTicketsPerEvent.toLocaleString('en-NG')} tickets per event · ${money(tier.maxPrice)} max per ticket · ${tier.maxLiveEvents} live events. ${tier.id < 5 ? '<a href="#/host/account">See how to unlock more</a>' : ''}</div>
    <form id="ef" class="formgrid" novalidate>
      <div class="panel"><h2>The basics</h2>
        <label>Event title<input name="title" required maxlength="100" value="${ev ? esc(ev.title) : ''}" placeholder="Give it a name people will remember"></label>
        <label>Category<select name="category" required>${cfg.categories.map(c => `<option value="${esc(c.id)}" ${ev && ev.category === c.id ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>
        <label>Description <small>optional</small><textarea name="description" maxlength="3000" placeholder="What should guests expect? Dress code, line-up, what’s included…">${ev ? esc(ev.description) : ''}</textarea></label>
      </div>
      <div class="panel"><h2>Cover image</h2>
        <div class="imgup ${imageUrl ? 'has' : ''}" id="imgup"><span id="imgtxt">${imageUrl ? '' : 'Tap to add a cover image<br><small>JPG, PNG or WebP. Wide images look best.</small>'}</span>${imageUrl ? `<img src="${esc(imageUrl)}" alt="Cover preview">` : ''}<input type="file" id="file" accept="image/jpeg,image/png,image/webp" aria-label="Cover image"></div>
        <div><button class="btn ghost small" type="button" id="rmimg" ${imageUrl ? '' : 'hidden'}>Remove image</button></div>
      </div>
      <div class="panel"><h2>When and where</h2>
        <div class="two"><label>Starts<input name="startsAt" type="datetime-local" required value="${ev ? toInput(ev.startsAt) : ''}"></label>
          <label>Ends <small>optional</small><input name="endsAt" type="datetime-local" value="${ev ? toInput(ev.endsAt) : ''}"></label></div>
        <p class="note">Times are Lagos time (WAT).</p>
        <label>Venue<input name="venue" required maxlength="120" value="${ev ? esc(ev.venue) : ''}" placeholder="e.g. Wave Resort"></label>
        <div class="two"><label>City<input name="city" list="cities" required maxlength="40" autocomplete="off" value="${ev ? esc(ev.city) : ''}" placeholder="e.g. Lagos"></label>
          <label>Street address <small>optional</small><input name="address" maxlength="160" value="${ev ? esc(ev.address) : ''}"></label></div>
        <datalist id="cities">${cfg.cities.map(c => `<option value="${esc(c)}">`).join('')}</datalist>
      </div>
      <div class="panel"><h2>Refunds</h2>
        <p class="note">Let buyers cancel and get their money back until a cut-off you choose. Paystack doesn’t return its processing fee (about 1.5% + ₦100) on refunds, so that fee is deducted from refunds buyers ask for. If <em>you</em> cancel the event, every buyer is refunded in full and you cover the fees.</p>
        <label>Refund policy<select name="refund">
          <option value="none" ${refundValue === 'none' ? 'selected' : ''}>No refunds</option>
          ${cfg.refundCutoffOptions.map(hrs => `<option value="${hrs}" ${String(hrs) === refundValue ? 'selected' : ''} ${hrs < tier.minRefundCutoffHours ? 'disabled' : ''}>Refundable ${esc(cutoffLabel(hrs))}</option>`).join('')}
        </select></label>
        <p class="note">${esc(tier.name)} organisers must close refunds at least ${tier.minRefundCutoffHours} hours before the event${tier.id < 5 ? '. Move up a tier to allow later refunds' : ''}.${ev ? ' If tickets are already sold you can extend the window but not shorten it.' : ''}</p>
      </div>
      ${ev ? `<div class="panel"><h2>Tickets</h2><p class="note">Add, price or remove ticket types in the <a href="#/host/${esc(ev.id)}/tickets">Ticket types</a> tab.</p></div>` : `
      <div class="panel"><h2>Tickets</h2><p class="note">Add one or more ticket types, for example Basic, VIP and Premium. Price 0 makes a ticket free.</p>
        <div class="stack" id="trows"></div>
        <div class="actions"><button class="btn ghost small" type="button" id="addt">Add ticket type</button><button class="chip" type="button" data-preset="VIP">+ VIP</button><button class="chip" type="button" data-preset="Premium">+ Premium</button></div>
      </div>`}
      <p class="err" id="err" role="alert"></p>
      <div class="actions">
        ${ev ? '<button class="btn" type="submit" data-publish="keep">Save changes</button>' : '<button class="btn" type="submit" data-publish="1">Publish event</button><button class="btn ghost" type="submit" data-publish="0">Save as draft</button>'}
        ${ev ? '<button class="btn danger" type="button" id="del">Delete event</button>' : ''}
      </div>
    </form>`;
  const form = document.getElementById('ef'), err = document.getElementById('err');
  const paintRows = () => { const box = document.getElementById('trows'); if (box) box.innerHTML = rows.map(trow).join(''); };
  const syncRows = () => document.querySelectorAll('#trows .trow').forEach((r, i) => { rows[i] = { name: r.querySelector('[name=tname]').value, price: r.querySelector('[name=tprice]').value, capacity: r.querySelector('[name=tcap]').value }; });
  paintRows();
  form.addEventListener('click', e => {
    const rm = e.target.closest('[data-rm]'), pre = e.target.closest('[data-preset]');
    if (rm && rows.length > 1) { syncRows(); rows.splice(Number(rm.dataset.rm), 1); paintRows(); }
    else if (pre || e.target.id === 'addt') { syncRows(); if (rows.length >= 10) return toast('Up to 10 ticket types'); rows.push({ name: pre ? pre.dataset.preset : '', price: '', capacity: '' }); paintRows(); }
  });
  const imgup = document.getElementById('imgup');
  const showImg = () => {
    imgup.classList.toggle('has', !!imageUrl);
    imgup.querySelector('img')?.remove();
    if (imageUrl) { const im = document.createElement('img'); im.src = imageUrl; im.alt = 'Cover preview'; imgup.prepend(im); }
    document.getElementById('imgtxt').innerHTML = imageUrl ? '' : 'Tap to add a cover image<br><small>JPG, PNG or WebP. Wide images look best.</small>';
    document.getElementById('rmimg').hidden = !imageUrl;
  };
  document.getElementById('file').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    document.getElementById('imgtxt').textContent = 'Uploading…';
    try {
      const dataUrl = await prepImage(file);
      const r = await api('/api/host/images', { method: 'POST', body: { data: dataUrl } });
      imageId = r.id; imageUrl = r.url;
    } catch (er) { toast(er.message); }
    e.target.value = ''; showImg();
  };
  document.getElementById('rmimg').onclick = () => { imageId = null; imageUrl = null; showImg(); };
  if (ev) document.getElementById('del').onclick = async () => {
    if (!confirm('Delete this event? This cannot be undone.')) return;
    try { await api('/api/host/events/' + encodeURIComponent(ev.id), { method: 'DELETE' }); toast('Event deleted'); go('#/host'); } catch (er) { err.textContent = er.message; }
  };
  form.onsubmit = async e => {
    e.preventDefault(); err.textContent = '';
    const submitter = e.submitter || form.querySelector('[data-publish]');
    const body = { title: form.title.value, category: form.category.value, description: form.description.value, venue: form.venue.value, city: form.city.value, address: form.address.value, startsAt: form.startsAt.value, endsAt: form.endsAt.value || undefined, imageId, refund: form.refund.value === 'none' ? { enabled: false } : { enabled: true, cutoffHours: Number(form.refund.value) } };
    if (!ev) { syncRows(); body.tiers = rows.map(r => ({ name: r.name, price: r.price === '' ? 0 : r.price, capacity: r.capacity })); body.publish = submitter.dataset.publish === '1'; }
    document.querySelectorAll('#ef button').forEach(b => { b.disabled = true; });
    try {
      if (ev) { await api('/api/host/events/' + encodeURIComponent(ev.id), { method: 'PUT', body }); toast('Saved'); go('#/host/' + ev.id); }
      else { const r = await api('/api/host/events', { method: 'POST', body }); toast(r.status === 'published' ? 'Event published' : 'Draft saved'); go('#/host/' + r.id); }
    } catch (er) { err.innerHTML = esc(er.message) + (er.data && er.data.upgrade ? ' <a href="#/host/account">Unlock higher limits</a>' : ''); document.querySelectorAll('#ef button').forEach(b => { b.disabled = false; }); err.scrollIntoView({ block: 'center' }); }
  };
}

hostViews.route = async (b, c) => {
  if (!b) return hostOverview();
  if (b === 'new') return eventForm(null);
  if (b === 'account') return accountPage();
  if (b === 'money') return moneyPage();
  if (c === 'edit') return eventForm(b);
  return hostEvent(b, ['tickets', 'attendees', 'checkin'].includes(c) ? c : 'overview');
};

/* ---------- cancel an event ---------- */
async function cancelPanel(e, id, tab) {
  const box = document.getElementById('cancelbox');
  box.innerHTML = '<p class="empty">Checking what a cancellation would cost…</p>';
  let p;
  try { p = await api(`/api/host/events/${encodeURIComponent(id)}/cancel-preview`); } catch (er) { box.innerHTML = ''; return toast(er.message); }
  box.innerHTML = `<div class="panel warnpanel" role="alertdialog" aria-labelledby="chd" style="margin-bottom:24px">
    <h2 id="chd">Cancel “${esc(e.title)}”?</h2>
    <p>${p.tickets ? `Everyone who bought a ticket is refunded <strong>in full</strong>, automatically: ${p.paidTickets} paid ticket${p.paidTickets === 1 ? '' : 's'} (${money(p.refundTotal)})${p.freeTickets ? ` and ${p.freeTickets} free ticket${p.freeTickets === 1 ? '' : 's'} released` : ''}.` : 'No tickets have been sold, so nothing needs refunding.'}</p>
    ${p.processingFee > 0 ? `<div class="callout"><strong>You’ll pay about ${money(p.processingFee)} in payment processing fees.</strong> Paystack keeps its commission on the original payments and doesn’t return it when a refund is made, so we cover buyers in full and take that cost from your balance. If your balance can’t cover it yet, it’s held against your next payouts.</div>` : ''}
    <label class="checkrow"><input type="checkbox" id="ack"> <span>${p.processingFee > 0 ? `I understand I’ll pay a processing fee of about ${money(p.processingFee)}, and that this can’t be undone.` : 'I understand this can’t be undone.'}</span></label>
    <label>Message for your buyers <small>optional</small><input id="creason" maxlength="200" placeholder="e.g. The venue is no longer available"></label>
    <p class="err" id="cerr" role="alert"></p>
    <div class="actions"><button class="btn danger" id="cgo" type="button" disabled>Cancel event${p.tickets ? ' and refund buyers' : ''}</button><button class="btn ghost" id="ckeep" type="button">Keep event</button></div></div>`;
  const ack = document.getElementById('ack'), go2 = document.getElementById('cgo');
  ack.onchange = () => { go2.disabled = !ack.checked; };
  document.getElementById('ckeep').onclick = () => { box.innerHTML = ''; };
  go2.onclick = async () => {
    go2.disabled = true; go2.textContent = 'Cancelling…';
    try { await api(`/api/host/events/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: { confirmFee: true, reason: document.getElementById('creason').value } }); toast('Event cancelled. Refunds are on their way.'); hostEvent(id, tab); }
    catch (er) { document.getElementById('cerr').textContent = er.message; go2.disabled = false; go2.textContent = 'Try again'; }
  };
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
