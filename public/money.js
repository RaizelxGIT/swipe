'use strict';
/* Swipe front end, part 3: organiser account (tier, identity, payout bank) and money (balance, payouts). */

async function accountPage() {
  loading();
  const d = await api('/api/host/account');
  me = d.user; renderNav();
  if (d.promotedTo) toast(`You moved up to Tier ${d.promotedTo}: ${d.tier.name}`);
  const t = d.tier;
  const next = d.progress ? d.tiers[d.progress.tier - 1] : null;
  const kycBlock = () => {
    if (!d.kycAvailable) return '<p class="note">Identity verification isn’t switched on for this server yet.</p>';
    if (d.kyc && d.kyc.status === 'approved') return `<p><span class="pill ok">Verified</span> &nbsp;Your identity was approved on ${esc(fmtDate(d.kyc.reviewedAt))}.</p>`;
    if (d.kyc && d.kyc.status === 'pending') return `<p><span class="pill warn">In review</span> &nbsp;We received your documents on ${esc(fmtDate(d.kyc.submittedAt))}. Reviews usually take 1 to 2 working days.</p>`;
    return `${d.kyc && d.kyc.status === 'rejected' ? `<div class="banner bad">Your last submission wasn’t approved: ${esc(d.kyc.rejectionReason || 'please check your details')}. You can submit again below.</div>` : ''}
      <p class="note">Tier 2 needs a government ID. We use it only to confirm who you are, store the number encrypted, and never show it to anyone but our review team.</p>
      <form id="kf" class="stack" novalidate>
        <label>Full legal name <small>exactly as on your ID</small><input name="legalName" required maxlength="100" autocomplete="name"></label>
        <div class="two"><label>Date of birth<input name="dob" type="date" required autocomplete="bday"></label><label>Phone number<input name="phone" type="tel" required maxlength="20" placeholder="+234…" autocomplete="tel"></label></div>
        <div class="two"><label>ID type<select name="idType"><option value="nin">National ID (NIN)</option><option value="passport">International passport</option><option value="drivers_license">Driver’s licence</option><option value="voters_card">Voter’s card</option></select></label><label>ID number<input name="idNumber" required maxlength="30" autocomplete="off"></label></div>
        <label>Home address<input name="addressLine" required maxlength="160" autocomplete="street-address"></label>
        <div class="two"><label>City<input name="city" required maxlength="60"></label><label>State<input name="state" required maxlength="60"></label></div>
        <label>Photo of your ID<small>A clear picture of the front. JPG, PNG or WebP.</small><input name="idImage" type="file" accept="image/jpeg,image/png,image/webp" required></label>
        <p class="err" id="kerr" role="alert"></p>
        <div><button class="btn" type="submit">Submit for review</button></div>
      </form>`;
  };
  const pa = d.payoutAccount;
  $app.innerHTML = `
    <a class="back" href="#/host">‹ Dashboard</a>
    <div class="page-head"><div><h1 style="font-size:2rem">Account & tier</h1><p>Your tier sets how much you can sell and when you get paid.</p></div><a class="btn ghost" href="#/host/money">Payouts</a></div>
    <div class="stack" style="max-width:860px">
      <div class="panel"><div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><span class="pill dark">Tier ${t.id}</span><h2>${esc(t.name)}</h2>${d.pinned ? '<span class="pill">Set by Swipe</span>' : ''}</div>
        <dl class="kv">
          <dt>Tickets per event</dt><dd>Up to ${t.maxTicketsPerEvent.toLocaleString('en-NG')}</dd>
          <dt>Price per ticket</dt><dd>Up to ${money(t.maxPrice)}</dd>
          <dt>Live events</dt><dd>${d.usage.liveEvents} of ${t.maxLiveEvents}</dd>
          <dt>Refunds can close</dt><dd>${t.minRefundCutoffHours === 0 ? 'Right up to the event start' : `No later than ${t.minRefundCutoffHours} hours before the event`}</dd>
          <dt>You get paid</dt><dd>${esc(t.payout)}</dd>
        </dl></div>
      ${d.progress ? `<div class="panel"><h2>Next: Tier ${next.id} · ${esc(next.name)}</h2>
        <p class="note">You’ll be able to sell up to ${next.maxTicketsPerEvent.toLocaleString('en-NG')} tickets per event at ${money(next.maxPrice)} each. ${esc(next.payout)}.</p>
        <div>${d.progress.items.map(i => `<div class="check ${i.done ? 'done' : ''}"><span class="dot">${i.done ? '✓' : ''}</span><span>${esc(i.label)}${i.target !== undefined ? ` <span class="note">(${esc(i.current)} of ${esc(i.target)})</span>` : ''}</span></div>`).join('')}</div></div>` : '<div class="panel"><h2>You’re at the top tier</h2><p class="note">Thanks for hosting on Swipe. Nothing is capped at this level.</p></div>'}
      <div class="panel"><h2>Identity verification</h2>${kycBlock()}</div>
      <div class="panel" id="payout"><h2>Payout bank account</h2>
        ${pa ? `<p><strong>${esc(pa.bankName)}</strong> ••••${esc(pa.last4)} · ${esc(pa.accountName)}</p>${pa.lockedUntil ? `<div class="banner">Payouts are paused until ${esc(fmtDate(pa.lockedUntil))} because the account was changed.</div>` : ''}` : '<p class="note">Add the account where you want your money sent.</p>'}
        <form id="pf" class="stack" novalidate>
          <label>${pa ? 'Change bank' : 'Bank'}<select name="bankCode" required><option value="">Loading banks…</option></select></label>
          <label>Account number<input name="accountNumber" inputmode="numeric" maxlength="10" placeholder="10 digits" autocomplete="off"></label>
          <p class="note">We check the account with the bank and show you the name on it. ${pa ? 'Changing your account pauses payouts for 24 hours, to protect you from account takeover.' : ''}</p>
          <p class="err" id="perr" role="alert"></p>
          <div><button class="btn" type="submit">${pa ? 'Update account' : 'Verify and save'}</button></div>
        </form></div>
      <div class="panel"><h2>All tiers</h2><div class="tablewrap" style="border:0;padding:0"><table class="ladder"><thead><tr><th>Tier</th><th>Tickets / event</th><th>Max price</th><th>Live events</th><th>Refunds close</th><th>Payout</th><th>How to unlock</th></tr></thead><tbody>
        ${d.tiers.map(x => `<tr class="${x.id === t.id ? 'cur' : ''}"><td><strong>${x.id} · ${esc(x.name)}</strong></td><td>${x.maxTicketsPerEvent.toLocaleString('en-NG')}</td><td>${money(x.maxPrice)}</td><td>${x.maxLiveEvents}</td><td>${x.minRefundCutoffHours === 0 ? 'Until start' : x.minRefundCutoffHours + 'h before'}</td><td style="white-space:normal;min-width:200px">${esc(x.payout)}</td><td style="white-space:normal;min-width:180px">${esc(x.requires)}</td></tr>`).join('')}</tbody></table></div></div>
    </div>`;

  api('/api/host/banks').then(r => {
    const sel = document.querySelector('#pf select'); if (!sel) return;
    sel.innerHTML = '<option value="">Choose your bank</option>' + r.banks.sort((a, b) => a.name.localeCompare(b.name)).map(b => `<option value="${esc(b.code)}">${esc(b.name)}</option>`).join('');
    if (!r.banks.length) sel.innerHTML = '<option value="">Banks unavailable right now</option>';
  }).catch(() => {});
  const pf = document.getElementById('pf');
  pf.onsubmit = async ev => {
    ev.preventDefault(); const err = document.getElementById('perr'); err.textContent = '';
    const btn = pf.querySelector('button'); btn.disabled = true;
    try { const r = await api('/api/host/payout-account', { method: 'POST', body: { bankCode: pf.bankCode.value, accountNumber: pf.accountNumber.value.trim() } }); toast(`Saved: ${r.accountName}`); accountPage(); }
    catch (e) { err.textContent = e.message; btn.disabled = false; }
  };
  const kf = document.getElementById('kf');
  if (kf) kf.onsubmit = async ev => {
    ev.preventDefault(); const err = document.getElementById('kerr'); err.textContent = '';
    const btn = kf.querySelector('button'); btn.disabled = true; btn.textContent = 'Uploading…';
    try {
      const file = kf.idImage.files[0]; if (!file) throw new Error('Add a photo of your ID');
      const idImage = await prepImage(file);
      await api('/api/host/kyc', { method: 'POST', body: { legalName: kf.legalName.value, dob: kf.dob.value, phone: kf.phone.value, idType: kf.idType.value, idNumber: kf.idNumber.value, addressLine: kf.addressLine.value, city: kf.city.value, state: kf.state.value, idImage } });
      toast('Submitted. We’ll review it shortly.'); accountPage();
    } catch (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = 'Submit for review'; }
  };
}

async function moneyPage() {
  loading();
  const d = await api('/api/host/finance');
  const b = d.balance, pa = d.payoutAccount;
  const st = s => `<span class="pill ${s === 'paid' ? 'ok' : s === 'rejected' ? 'bad' : 'warn'}">${s === 'requested' ? 'Waiting' : s === 'paid' ? 'Paid' : 'Rejected'}</span>`;
  $app.innerHTML = `
    <a class="back" href="#/host">‹ Dashboard</a>
    <div class="page-head"><div><h1 style="font-size:2rem">Payouts</h1><p>${esc(d.tier.name)} organisers are paid: ${esc(d.tier.payout.toLowerCase())}.</p></div><a class="btn ghost" href="#/host/account">Account & tier</a></div>
    ${b.debt > 0 ? `<div class="banner bad">You owe ${money(b.debt)}, mostly payment processing fees from refunds. It’s taken from your next earnings before anything is paid out.</div>` : ''}
    <div class="balgrid">
      <div class="hero-stat"><b>${money(Math.max(0, b.available))}</b><span>Available to withdraw</span></div>
      <div class="stat"><b>${money(b.locked)}</b><span>Not released yet</span></div>
      <div class="stat"><b>${money(b.requested)}</b><span>Requested</span></div>
      <div class="stat"><b>${money(b.paidOut)}</b><span>Paid out</span></div>
    </div>
    <div class="split" style="grid-template-columns:1fr 360px">
      <div>
        <h2 style="margin-bottom:14px">Earnings by event</h2>
        ${d.events.length ? `<div class="tablewrap"><table><thead><tr><th>Event</th><th>Earned</th><th>Available</th><th>Release</th></tr></thead><tbody>${d.events.map(e => `<tr><td><strong>${esc(e.title)}</strong>${e.status === 'cancelled' ? ' <span class="pill bad">Cancelled</span>' : ''}</td><td>${money(e.net)}</td><td>${money(Math.max(0, e.released))}</td><td class="note" style="white-space:normal">${esc(e.note)}</td></tr>`).join('')}</tbody></table></div><p class="note" style="margin-top:8px">Earned = ticket sales minus refunds and Paystack’s processing fees.</p>` : '<p class="empty">Earnings show up here once you sell tickets.</p>'}
        <h2 style="margin:28px 0 14px">Payout history</h2>
        ${d.payouts.length ? `<div class="tablewrap"><table><tbody>${d.payouts.map(p => `<tr><td><strong>${money(p.amount)}</strong><div class="note">${esc(fmtShort(p.createdAt))}</div></td><td>${st(p.status)}</td><td class="note" style="white-space:normal">${p.status === 'paid' ? `Ref ${esc(p.reference)}` : p.status === 'rejected' ? esc(p.rejectionReason || '') : 'Sent to you within 1 working day'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="note">No payouts yet.</p>'}
      </div>
      <form id="wf" class="panel" novalidate>
        <h2>Withdraw</h2>
        ${pa ? `<p class="note">To <strong>${esc(pa.bankName)}</strong> ••••${esc(pa.last4)} (${esc(pa.accountName)}).</p>` : '<p class="note">Add a payout bank account to withdraw.</p>'}
        ${pa && pa.lockedUntil ? `<div class="banner">Payouts are paused until ${esc(fmtDate(pa.lockedUntil))} because the account was changed.</div>` : ''}
        <label>Amount (₦)<input name="amount" type="number" min="${d.minPayout}" step="1" placeholder="Min ${d.minPayout.toLocaleString('en-NG')}" ${pa ? '' : 'disabled'}></label>
        <p class="err" id="werr" role="alert"></p>
        ${pa ? '<button class="btn block" type="submit">Request payout</button>' : '<a class="btn block" href="#/host/account">Add bank account</a>'}
        <p class="note">Requests are reviewed and sent by our team, usually within 1 working day.</p>
      </form>
    </div>`;
  const wf = document.getElementById('wf');
  if (pa) wf.onsubmit = async ev => {
    ev.preventDefault(); const err = document.getElementById('werr'); err.textContent = '';
    const btn = wf.querySelector('button'); btn.disabled = true;
    try { await api('/api/host/payouts', { method: 'POST', body: { amount: wf.amount.value } }); toast('Payout requested'); moneyPage(); }
    catch (e) { err.textContent = e.message; btn.disabled = false; }
  };
}
