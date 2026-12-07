'use strict';
/* Swipe front end, part 4: platform admin console (identity reviews, payouts, organisers, refunds). */

async function adminRoute(tab) {
  if (!me || me.role !== 'admin') { $app.innerHTML = '<p class="empty">Page not found. <a href="#/">Back to events</a></p>'; return; }
  tab = ['kyc', 'payouts', 'organisers', 'refunds'].includes(tab) ? tab : 'kyc';
  loading();
  const ov = await api('/api/admin/overview');
  const badge = n => (n ? ` <span class="pill dark">${n}</span>` : '');
  $app.innerHTML = `
    <div class="page-head"><div><h1 style="font-size:2rem">Admin</h1><p>${ov.organisers} accounts</p></div></div>
    <div class="tabs">
      <a href="#/admin/kyc" class="${tab === 'kyc' ? 'on' : ''}">Identity reviews${badge(ov.pendingKyc)}</a>
      <a href="#/admin/payouts" class="${tab === 'payouts' ? 'on' : ''}">Payouts${badge(ov.payoutRequests)}</a>
      <a href="#/admin/organisers" class="${tab === 'organisers' ? 'on' : ''}">Organisers</a>
      <a href="#/admin/refunds" class="${tab === 'refunds' ? 'on' : ''}">Refund issues${badge(ov.refundsNeedingAttention)}</a>
    </div><div id="atab"></div>`;
  const box = document.getElementById('atab');
  if (tab === 'kyc') await adminKyc(box);
  else if (tab === 'payouts') await adminPayouts(box);
  else if (tab === 'organisers') await adminOrganisers(box);
  else await adminRefunds(box);
}

async function adminKyc(box) {
  box.innerHTML = `<div class="inline" style="margin-bottom:16px;max-width:260px"><select id="ks" aria-label="Status"><option value="pending">Waiting for review</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></div><div class="split" style="grid-template-columns:340px 1fr"><div id="klist"></div><div id="kdetail"><p class="empty">Pick a submission to review.</p></div></div>`;
  const list = document.getElementById('klist'), detail = document.getElementById('kdetail');
  async function load() {
    const d = await api('/api/admin/kyc?status=' + document.getElementById('ks').value);
    list.innerHTML = d.items.length ? `<div class="stack">${d.items.map(i => `<button class="item" data-u="${esc(i.userId)}" type="button" style="text-align:left;font:inherit;cursor:pointer"><div><strong>${esc(i.legalName)}</strong><div class="note">${esc(i.email)}</div><div class="note">${esc(fmtShort(i.submittedAt))}</div></div>${i.nameMatch === false ? '<span class="pill bad">Name mismatch</span>' : ''}</button>`).join('')}</div>` : '<p class="empty">Nothing here.</p>';
    detail.innerHTML = '<p class="empty">Pick a submission to review.</p>';
  }
  document.getElementById('ks').onchange = load;
  list.onclick = async ev => {
    const b = ev.target.closest('[data-u]'); if (!b) return;
    const k = await api('/api/admin/kyc/' + encodeURIComponent(b.dataset.u));
    detail.innerHTML = `<div class="panel">
      <h2>${esc(k.legalName)}</h2>
      <dl class="kv"><dt>Account</dt><dd>${esc(k.name)} · ${esc(k.email)}${k.emailVerified ? '' : ' <span class="pill warn">email not verified</span>'}</dd><dt>Date of birth</dt><dd>${esc(k.dob)}</dd><dt>Phone</dt><dd>${esc(k.phone)}</dd>
        <dt>Address</dt><dd>${esc(k.address.line)}, ${esc(k.address.city)}, ${esc(k.address.state)}</dd><dt>ID</dt><dd>${esc(k.idType.replace('_', ' '))} · <strong>${esc(k.idNumber)}</strong></dd>
        <dt>Payout account</dt><dd>${k.payoutAccount ? `${esc(k.payoutAccount.bankName)} ••••${esc(k.payoutAccount.last4)} · ${esc(k.payoutAccount.accountName)} ${k.nameMatch === false ? '<span class="pill bad">name differs from legal name</span>' : k.nameMatch ? '<span class="pill ok">name matches</span>' : ''}` : 'Not added yet'}</dd>
        <dt>Status</dt><dd>${esc(k.status)}${k.rejectionReason ? ' · ' + esc(k.rejectionReason) : ''}</dd></dl>
      <img class="idimg" src="/api/admin/kyc/${encodeURIComponent(k.userId)}/id-image" alt="Submitted ID photo">
      ${k.status === 'pending' ? `<label>Reason (required to reject)<input id="kreason" maxlength="300" placeholder="e.g. ID photo is blurry"></label><p class="err" id="kerr2" role="alert"></p>
        <div class="actions"><button class="btn" id="kok" type="button">Approve</button><button class="btn danger" id="kno" type="button">Reject</button></div>` : ''}</div>`;
    const decide = async decision => {
      try { await api(`/api/admin/kyc/${encodeURIComponent(k.userId)}/decision`, { method: 'POST', body: { decision, reason: document.getElementById('kreason').value } }); toast(decision === 'approve' ? 'Approved: organiser moved to Tier 2' : 'Rejected'); adminRoute('kyc'); }
      catch (e) { document.getElementById('kerr2').textContent = e.message; }
    };
    const ok = document.getElementById('kok'); if (ok) { ok.onclick = () => decide('approve'); document.getElementById('kno').onclick = () => decide('reject'); }
  };
  await load();
}

async function adminPayouts(box) {
  box.innerHTML = `<div class="inline" style="margin-bottom:16px;max-width:260px"><select id="ps" aria-label="Status"><option value="requested">Waiting to be paid</option><option value="paid">Paid</option><option value="rejected">Rejected</option></select></div><div id="plist"></div>`;
  const list = document.getElementById('plist');
  async function load() {
    const status = document.getElementById('ps').value;
    const d = await api('/api/admin/payouts?status=' + status);
    list.innerHTML = d.items.length ? `<div class="stack">${d.items.map(p => `<div class="panel" data-id="${esc(p.id)}">
      <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap"><div><strong style="font-size:1.3rem">${money(p.amount)}</strong><div class="note">${esc(p.host)} · ${esc(p.email)} · ${esc(fmtShort(p.createdAt))}</div></div>${p.reference ? `<span class="pill ok">Ref ${esc(p.reference)}</span>` : ''}</div>
      <dl class="kv"><dt>Bank</dt><dd>${esc(p.bank.bankName)}</dd><dt>Account name</dt><dd>${esc(p.bank.accountName)}</dd><dt>Account number</dt><dd><strong>${esc(p.bank.accountNumber)}</strong></dd></dl>
      ${p.status === 'requested' ? `<div class="inline"><input data-ref placeholder="Transfer reference, or the reason if rejecting" maxlength="80"><button class="btn" data-paid type="button">Mark paid</button><button class="btn danger" data-rej type="button">Reject</button></div><p class="err" data-err role="alert"></p>` : ''}</div>`).join('')}</div>` : '<p class="empty">Nothing here.</p>';
  }
  document.getElementById('ps').onchange = load;
  list.onclick = async ev => {
    const card = ev.target.closest('[data-id]'); if (!card) return;
    const id = card.dataset.id, ref = card.querySelector('[data-ref]'), err = card.querySelector('[data-err]');
    try {
      if (ev.target.closest('[data-paid]')) { await api(`/api/admin/payouts/${encodeURIComponent(id)}/paid`, { method: 'POST', body: { reference: ref.value } }); toast('Marked as paid'); load(); }
      else if (ev.target.closest('[data-rej]')) { await api(`/api/admin/payouts/${encodeURIComponent(id)}/reject`, { method: 'POST', body: { reason: ref.value.trim() } }); toast('Rejected'); load(); }
    } catch (e) { if (err) err.textContent = e.message; }
  };
  await load();
}

async function adminOrganisers(box) {
  box.innerHTML = `<div class="inline" style="margin-bottom:16px;max-width:420px"><input id="oq" type="search" placeholder="Search name or email" maxlength="60" aria-label="Search organisers"></div><div id="olist"></div>`;
  const list = document.getElementById('olist'); let timer;
  async function load() {
    const d = await api('/api/admin/organisers?q=' + encodeURIComponent(document.getElementById('oq').value));
    list.innerHTML = `<div class="tablewrap"><table><thead><tr><th>Organiser</th><th>Tier</th><th>Pin</th><th>KYC</th><th></th></tr></thead><tbody>${d.items.map(u => `<tr data-id="${esc(u.id)}"><td><strong>${esc(u.name)}</strong>${u.role === 'admin' ? ' <span class="pill dark">admin</span>' : ''}<div class="note">${esc(u.email)}</div></td>
      <td><select data-tier aria-label="Tier" style="width:auto">${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${n === u.tier ? 'selected' : ''}>${n} · ${esc(tierName(n))}</option>`).join('')}</select></td>
      <td><input data-pin type="checkbox" ${u.pinned ? 'checked' : ''} style="width:auto" aria-label="Pin tier"></td><td>${u.kyc ? `<span class="pill ${u.kyc === 'approved' ? 'ok' : u.kyc === 'pending' ? 'warn' : 'bad'}">${esc(u.kyc)}</span>` : '<span class="note">none</span>'}</td>
      <td><button class="btn small ghost" data-save type="button">Save</button></td></tr>`).join('')}</tbody></table></div><p class="note" style="margin-top:8px">Pinning stops automatic promotion, so the tier stays exactly where you set it.</p>`;
  }
  document.getElementById('oq').oninput = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
  list.onclick = async ev => {
    const b = ev.target.closest('[data-save]'); if (!b) return;
    const row = b.closest('tr');
    try { await api(`/api/admin/organisers/${encodeURIComponent(row.dataset.id)}/tier`, { method: 'POST', body: { tier: Number(row.querySelector('[data-tier]').value), pinned: row.querySelector('[data-pin]').checked } }); toast('Saved'); }
    catch (e) { toast(e.message); }
  };
  await load();
}

async function adminRefunds(box) {
  const d = await api('/api/admin/refunds');
  box.innerHTML = `<h2 style="margin-bottom:12px">Refunds Paystack couldn’t complete</h2>${d.failedRefunds.length ? `<div class="tablewrap"><table><tbody>${d.failedRefunds.map(r => `<tr><td class="code">${esc(r.ref)}</td><td>${money(r.amount)}</td><td class="note">${esc(fmtShort(r.createdAt))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="note">None.</p>'}
    <h2 style="margin:24px 0 12px">Payments that arrived after an event sold out or was cancelled</h2>${d.ordersNeedingRefund.length ? `<div class="tablewrap"><table><tbody>${d.ordersNeedingRefund.map(o => `<tr><td class="code">${esc(o.ref)}</td><td>${money(o.amount)}</td><td>${esc(o.email)}</td><td class="note">${esc(fmtShort(o.createdAt))}</td></tr>`).join('')}</tbody></table></div><p class="note" style="margin-top:8px">Refund these from the Paystack dashboard using the order reference.</p>` : '<p class="note">None.</p>'}`;
}
