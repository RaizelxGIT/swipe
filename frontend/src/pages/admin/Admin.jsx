// Platform admin console: identity reviews, payouts, organisers, refund issues. The API hides all of this from non-admins.
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import { useAsync, useDebounced } from '../../hooks.js';
import { Link, useParams } from '../../router.jsx';
import { useSession } from '../../session.jsx';
import { useToast } from '../../toast.jsx';
import { fmtShort, money } from '../../lib/format.js';
import { Loading } from '../../components/ui.jsx';

const TABS = ['revenue', 'kyc', 'payouts', 'organisers', 'refunds', 'email'];
const ACTION_LABEL = { turn_left: 'Turned head left', turn_right: 'Turned head right', blink: 'Blinked', open_mouth: 'Opened mouth' };

export default function Admin() {
  const { me } = useSession();
  const { tab: raw } = useParams();
  const tab = TABS.includes(raw) ? raw : 'revenue';
  const { data: ov, reload } = useAsync(() => (me && me.role === 'admin' ? api('/api/admin/overview') : Promise.resolve(null)), [tab]);
  if (!me || me.role !== 'admin') return <p className="empty">Page not found. <Link to="/">Back to events</Link></p>;
  if (!ov) return <Loading />;
  const badge = n => (n ? <> <span className="pill dark">{n}</span></> : null);
  return (
    <>
      <div className="page-head"><div><h1 style={{ fontSize: '2rem' }}>Admin</h1><p>{ov.organisers} accounts</p></div></div>
      <div className="tabs">
        <Link to="/admin/revenue" className={tab === 'revenue' ? 'on' : ''}>Revenue</Link>
        <Link to="/admin/kyc" className={tab === 'kyc' ? 'on' : ''}>Identity reviews{badge(ov.pendingKyc)}</Link>
        <Link to="/admin/payouts" className={tab === 'payouts' ? 'on' : ''}>Payouts{badge(ov.payoutRequests)}</Link>
        <Link to="/admin/organisers" className={tab === 'organisers' ? 'on' : ''}>Organisers</Link>
        <Link to="/admin/refunds" className={tab === 'refunds' ? 'on' : ''}>Refund issues{badge(ov.refundsNeedingAttention)}</Link>
        <Link to="/admin/email" className={tab === 'email' ? 'on' : ''}>Email users</Link>
      </div>
      {tab === 'revenue' ? <RevenueTab /> : tab === 'kyc' ? <KycTab onChange={reload} /> : tab === 'payouts' ? <PayoutsTab onChange={reload} /> : tab === 'organisers' ? <OrganisersTab /> : tab === 'email' ? <EmailTab /> : <RefundsTab onChange={reload} />}
    </>
  );
}

function KycTab({ onChange }) {
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const [picked, setPicked] = useState(null);
  const list = useAsync(() => api('/api/admin/kyc?status=' + status), [status]);
  useEffect(() => { setPicked(null); }, [status]);
  return (
    <>
      <div className="inline" style={{ marginBottom: 16, maxWidth: 260 }}><select id="ks" aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}><option value="pending">Waiting for review</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select></div>
      <div className="split" style={{ gridTemplateColumns: '340px 1fr' }}>
        <div id="klist">
          {list.data && list.data.items.length ? (
            <div className="stack">{list.data.items.map(i => (
              <button key={i.userId} className="item" data-u={i.userId} type="button" style={{ textAlign: 'left', font: 'inherit', cursor: 'pointer' }} onClick={() => setPicked(i.userId)}>
                <div><strong>{i.legalName}</strong><div className="note">{i.email}</div><div className="note">{fmtShort(i.submittedAt)}</div></div>
                {i.nameMatch === false ? <span className="pill bad">Name mismatch</span> : null}
              </button>
            ))}</div>
          ) : <p className="empty">{list.loading ? 'Loading…' : 'Nothing here.'}</p>}
        </div>
        <div id="kdetail">{picked ? <KycDetail key={picked} userId={picked} onDecided={() => { toast('Decision saved'); setPicked(null); list.reload(); onChange(); }} /> : <p className="empty">Pick a submission to review.</p>}</div>
      </div>
    </>
  );
}
function KycDetail({ userId, onDecided }) {
  const { data: k } = useAsync(() => api('/api/admin/kyc/' + encodeURIComponent(userId)), [userId], { cache: false });
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  if (!k) return <Loading />;
  const decide = async decision => {
    try { await api(`/api/admin/kyc/${encodeURIComponent(userId)}/decision`, { method: 'POST', body: { decision, reason } }); onDecided(); } catch (e) { setErr(e.message); }
  };
  return (
    <div className="panel">
      <h2>{k.legalName}</h2>
      <dl className="kv">
        <dt>Account</dt><dd>{k.name} · {k.email}{k.emailVerified ? '' : <> <span className="pill warn">email not verified</span></>}</dd>
        <dt>Date of birth</dt><dd>{k.dob}</dd><dt>Phone</dt><dd>{k.phone}</dd>
        <dt>Address</dt><dd>{k.address.line}, {k.address.city}, {k.address.state}</dd>
        <dt>ID</dt><dd>{k.idType.replace('_', ' ')} · <strong>{k.idNumber}</strong></dd>
        <dt>Payout account</dt><dd>{k.payoutAccount ? <>{k.payoutAccount.bankName} ••••{k.payoutAccount.last4} · {k.payoutAccount.accountName} {k.nameMatch === false ? <span className="pill bad">name differs from legal name</span> : k.nameMatch ? <span className="pill ok">name matches</span> : null}</> : 'Not added yet'}</dd>
        <dt>Status</dt><dd>{k.status}{k.rejectionReason ? ' · ' + k.rejectionReason : ''}</dd>
      </dl>
      <h3>ID photo</h3>
      <img className="idimg" src={`/api/admin/kyc/${encodeURIComponent(userId)}/id-image`} alt="Submitted ID photo" />
      <h3>Selfie check</h3>
      {k.selfie ? (
        <>
          <p className="note">Compare the face below with the ID photo. The three small photos were taken while the person followed the on-screen instructions, in this order. Check that each one shows what was asked.</p>
          <img className="idimg" style={{ maxWidth: 260 }} src={`/api/admin/kyc/${encodeURIComponent(userId)}/selfie`} alt="Submitted selfie" />
          <div className="evidence">
            {k.liveness.steps.map((s, i) => (
              <figure key={i}><img src={`/api/admin/kyc/${encodeURIComponent(userId)}/liveness/${i}`} alt={`Evidence photo ${i + 1}: ${ACTION_LABEL[s.id] || s.id}`} /><figcaption>{i + 1}. {ACTION_LABEL[s.id] || s.id}</figcaption></figure>
            ))}
          </div>
        </>
      ) : <p className="note">No selfie: this was submitted before selfie checks were added.</p>}
      {k.status === 'pending' ? (
        <>
          <label>Reason (required to reject)<input id="kreason" maxLength={300} placeholder="e.g. ID photo is blurry" value={reason} onChange={e => setReason(e.target.value)} /></label>
          <p className="err" id="kerr2" role="alert">{err}</p>
          <div className="actions"><button className="btn" id="kok" type="button" onClick={() => decide('approve')}>Approve</button><button className="btn danger" id="kno" type="button" onClick={() => decide('reject')}>Reject</button></div>
        </>
      ) : null}
    </div>
  );
}

function PayoutsTab({ onChange }) {
  const toast = useToast();
  const [status, setStatus] = useState('requested');
  const { data, loading, reload } = useAsync(() => api('/api/admin/payouts?status=' + status), [status]);
  return (
    <>
      <div className="inline" style={{ marginBottom: 16, maxWidth: 260 }}><select id="ps" aria-label="Status" value={status} onChange={e => setStatus(e.target.value)}><option value="requested">Waiting to be paid</option><option value="paid">Paid</option><option value="rejected">Rejected</option></select></div>
      {data && data.items.length ? <div className="stack">{data.items.map(p => <PayoutCard key={p.id} p={p} onDone={msg => { toast(msg); reload(); onChange(); }} />)}</div> : <p className="empty">{loading ? 'Loading…' : 'Nothing here.'}</p>}
    </>
  );
}
function PayoutCard({ p, onDone }) {
  const [ref, setRef] = useState('');
  const [err, setErr] = useState('');
  const act = async (kind) => {
    try { await api(`/api/admin/payouts/${encodeURIComponent(p.id)}/${kind}`, { method: 'POST', body: kind === 'paid' ? { reference: ref } : { reason: ref.trim() } }); onDone(kind === 'paid' ? 'Marked as paid' : 'Rejected'); } catch (e) { setErr(e.message); }
  };
  return (
    <div className="panel" data-id={p.id}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}><div><strong style={{ fontSize: '1.3rem' }}>{money(p.amount)}</strong><div className="note">{p.host} · {p.email} · {fmtShort(p.createdAt)}</div></div>{p.reference ? <span className="pill ok">Ref {p.reference}</span> : null}</div>
      <dl className="kv"><dt>Bank</dt><dd>{p.bank.bankName}</dd><dt>Account name</dt><dd>{p.bank.accountName}</dd><dt>Account number</dt><dd><strong>{p.bank.accountNumber}</strong></dd></dl>
      {p.status === 'requested' ? (
        <>
          <div className="inline"><input data-ref placeholder="Transfer reference, or the reason if rejecting" maxLength={80} value={ref} onChange={e => setRef(e.target.value)} /><button className="btn" data-paid type="button" onClick={() => act('paid')}>Mark paid</button><button className="btn danger" data-rej type="button" onClick={() => act('reject')}>Reject</button></div>
          <p className="err" data-err role="alert">{err}</p>
        </>
      ) : null}
    </div>
  );
}

function OrganisersTab() {
  const { tierName } = useSession();
  const toast = useToast();
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 250);
  const { data } = useAsync(() => api('/api/admin/organisers?q=' + encodeURIComponent(dq)), [dq]);
  return (
    <>
      <div className="inline" style={{ marginBottom: 16, maxWidth: 420 }}><input id="oq" type="search" placeholder="Search name or email" maxLength={60} aria-label="Search organisers" value={q} onChange={e => setQ(e.target.value)} /></div>
      <div className="tablewrap"><table><thead><tr><th>Organiser</th><th>Tier</th><th>Pin</th><th>KYC</th><th></th></tr></thead><tbody>
        {data ? data.items.map(u => <OrganiserRow key={u.id + u.tier + u.pinned} u={u} tierName={tierName} onSaved={() => toast('Saved')} />) : null}
      </tbody></table></div>
      <p className="note" style={{ marginTop: 8 }}>Pinning stops automatic promotion, so the tier stays exactly where you set it.</p>
    </>
  );
}
function OrganiserRow({ u, tierName, onSaved }) {
  const toast = useToast();
  const [tier, setTier] = useState(u.tier);
  const [pin, setPin] = useState(u.pinned);
  return (
    <tr>
      <td><strong>{u.name}</strong>{u.role === 'admin' ? <> <span className="pill dark">admin</span></> : null}<div className="note">{u.email}</div></td>
      <td><select aria-label="Tier" style={{ width: 'auto' }} value={tier} onChange={e => setTier(Number(e.target.value))}>{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n} · {tierName(n)}</option>)}</select></td>
      <td><input type="checkbox" style={{ width: 'auto' }} aria-label="Pin tier" checked={pin} onChange={e => setPin(e.target.checked)} /></td>
      <td>{u.kyc ? <span className={`pill ${u.kyc === 'approved' ? 'ok' : u.kyc === 'pending' ? 'warn' : 'bad'}`}>{u.kyc}</span> : <span className="note">none</span>}</td>
      <td><button className="btn small ghost" type="button" onClick={async () => { try { await api(`/api/admin/organisers/${encodeURIComponent(u.id)}/tier`, { method: 'POST', body: { tier, pinned: pin } }); onSaved(); } catch (e) { toast(e.message); } }}>Save</button></td>
    </tr>
  );
}

function RefundsTab({ onChange }) {
  const toast = useToast();
  const { data: d, reload } = useAsync(() => api('/api/admin/refunds'), []);
  const [note, setNote] = useState({});
  if (!d) return <Loading />;
  const done = async (url, key, msg) => {
    try { await api(url, { method: 'POST', body: { note: (note[key] || '').trim() } }); toast(msg); reload(); onChange && onChange(); } catch (e) { toast(e.message); }
  };
  const noteBox = key => <input aria-label="Note" placeholder="Note (e.g. dashboard ref)" maxLength={120} value={note[key] || ''} onChange={e => setNote({ ...note, [key]: e.target.value })} style={{ minWidth: 150 }} />;
  return (
    <>
      <h2 style={{ marginBottom: 6 }}>Refunds to send by hand</h2>
      <p className="note" style={{ marginBottom: 12 }}>The buyer is already shown as refunded here. Send the money from the gateway’s dashboard (for Interswitch: Quickteller Business, find the payment by the order reference or payment ID), then mark it sent.</p>
      {d.manualRefunds.length ? <div className="tablewrap"><table><thead><tr><th>Gateway</th><th>Order</th><th>Payment ID</th><th>Amount</th><th>Buyer</th><th /></tr></thead><tbody>{d.manualRefunds.map(r => <tr key={r.ref}><td>{r.gateway}</td><td className="code">{r.orderRef}</td><td className="code">{r.paymentId || '–'}</td><td>{money(r.amount)}</td><td>{r.email}</td><td><div className="inline">{noteBox(r.ref)}<button className="btn small" type="button" onClick={() => done(`/api/admin/refunds/${encodeURIComponent(r.ref)}/done`, r.ref, 'Marked as sent')}>Mark sent</button></div></td></tr>)}</tbody></table></div> : <p className="note">None waiting.</p>}
      <h2 style={{ margin: '24px 0 12px' }}>Cancelled events with refunds still running</h2>
      {d.stuckCancellations && d.stuckCancellations.length ? <><div className="tablewrap"><table><tbody>{d.stuckCancellations.map(e => <tr key={e.eventId}><td><strong>{e.title}</strong></td><td>{e.ticketsLeft} ticket{e.ticketsLeft === 1 ? '' : 's'} left</td><td className="note">cancelled {fmtShort(e.cancelledAt)}</td></tr>)}</tbody></table></div><p className="note" style={{ marginTop: 8 }}>The server retries these every minute. Usually the gateway account is short of balance: top it up and they clear on their own.</p></> : <p className="note">None.</p>}
      <h2 style={{ margin: '24px 0 12px' }}>Refunds the gateway couldn’t complete</h2>
      {d.failedRefunds.length ? <div className="tablewrap"><table><tbody>{d.failedRefunds.map(r => <tr key={r.ref}><td>{r.gateway}</td><td className="code">{r.ref}</td><td>{money(r.amount)}</td><td className="note">{fmtShort(r.createdAt)}</td></tr>)}</tbody></table></div> : <p className="note">None.</p>}
      <h2 style={{ margin: '24px 0 12px' }}>Payments that arrived after an event sold out or was cancelled</h2>
      {d.ordersNeedingRefund.length ? <><div className="tablewrap"><table><tbody>{d.ordersNeedingRefund.map(o => <tr key={o.ref}><td>{o.gateway}</td><td className="code">{o.ref}</td><td>{money(o.amount)}</td><td>{o.email}</td><td><div className="inline">{noteBox(o.ref)}<button className="btn small ghost" type="button" onClick={() => done(`/api/admin/orders/${encodeURIComponent(o.ref)}/refunded`, o.ref, 'Marked as refunded')}>Mark refunded</button></div></td></tr>)}</tbody></table></div><p className="note" style={{ marginTop: 8 }}>Refund these from the gateway’s dashboard using the order reference, then mark them refunded.</p></> : <p className="note">None.</p>}
    </>
  );
}

/* ---------- email everyone ---------- */
function EmailTab() {
  const toast = useToast();
  const { tierName } = useSession();
  const { data: setup, reload } = useAsync(() => api('/api/admin/email/setup'), []);
  const [f, setF] = useState({ subject: '', body: '', scope: 'all', tiers: [], serviceNotice: false });
  const [prev, setPrev] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(false);
  const bodyRef = useRef(null);
  // follow a send in progress
  useEffect(() => {
    if (!setup || !setup.history.some(h => h.status === 'sending')) return undefined;
    const t = setInterval(reload, 3000);
    return () => clearInterval(t);
  }, [setup]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!setup) return <Loading />;
  const payload = () => ({ subject: f.subject, body: f.body, audience: { scope: f.scope, tiers: f.tiers }, serviceNotice: f.serviceNotice });
  const edit = patch => { setF(x => ({ ...x, ...patch })); setPrev(null); setConfirm(false); setErr(''); };
  const insert = name => {
    const el = bodyRef.current, tag = `{{${name}}}`;
    const a = el ? el.selectionStart : f.body.length, b = el ? el.selectionEnd : f.body.length;
    edit({ body: f.body.slice(0, a) + tag + f.body.slice(b) });
    setTimeout(() => { if (el) { el.focus(); el.setSelectionRange(a + tag.length, a + tag.length); } }, 0);
  };
  const run = async (kind, fn) => { setErr(''); setBusy(kind); try { await fn(); } catch (e) { setErr(e.message); } setBusy(''); };
  const preview = () => run('preview', async () => { setPrev(await api('/api/admin/email/preview', { method: 'POST', body: payload() })); setConfirm(false); });
  const test = () => run('test', async () => { const r = await api('/api/admin/email/test', { method: 'POST', body: payload() }); toast(`Test sent to ${r.to}`); });
  const send = () => run('send', async () => {
    const r = await api('/api/admin/email/send', { method: 'POST', body: { ...payload(), expectCount: prev.count } });
    toast(`Sending to ${r.total} ${r.total === 1 ? 'person' : 'people'}…`); setPrev(null); setConfirm(false); setF(x => ({ ...x, subject: '', body: '' })); reload();
  });
  const toggleTier = n => edit({ tiers: f.tiers.includes(n) ? f.tiers.filter(x => x !== n) : [...f.tiers, n] });
  const ready = f.subject.trim().length >= 3 && f.body.trim().length >= 5;
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      {setup.enabled ? null : <div className="banner bad">Email isn’t set up on this server (RESEND_API_KEY and MAIL_FROM). You can preview, but nothing will be sent.</div>}
      <div className="panel">
        <h2>Write a message</h2>
        <label>Subject<input maxLength={120} value={f.subject} onChange={e => edit({ subject: e.target.value })} placeholder="e.g. {{first_name}}, new limits for {{tier}} organisers" /></label>
        <label>Message<textarea ref={bodyRef} style={{ minHeight: 180 }} maxLength={5000} value={f.body} onChange={e => edit({ body: e.target.value })} placeholder={'Hi {{first_name}},\n\nYou are a {{tier}} organiser, so you can sell {{tickets_per_event}} tickets per event.'} /></label>
        <div><p className="hint" style={{ marginBottom: 8 }}>Tap to add personal details. Each person gets their own values.</p>
          <div className="chipwrap">{setup.variables.map(v => <button key={v.name} type="button" className="varchip" title={`${v.label}, e.g. ${v.example}`} onClick={() => insert(v.name)}>{`{{${v.name}}}`}</button>)}</div></div>
      </div>
      <div className="panel">
        <h2>Who gets it</h2>
        <label>People<select value={f.scope} onChange={e => edit({ scope: e.target.value })}><option value="all">Everyone with an account</option><option value="organisers">Organisers (created at least one event)</option><option value="buyers">Ticket buyers (bought at least one ticket)</option></select></label>
        <div><p className="hint" style={{ marginBottom: 8 }}>Only these organiser tiers {f.tiers.length ? '' : '(none picked = all tiers)'}</p>
          <div className="chipwrap">{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" className={`chip ${f.tiers.includes(n) ? 'on' : ''}`} onClick={() => toggleTier(n)}>{n} · {tierName(n)}</button>)}</div></div>
        <label className="checkrow"><input type="checkbox" checked={f.serviceNotice} onChange={e => edit({ serviceNotice: e.target.checked })} /> <span>This is a service notice (send even to people who unsubscribed from announcements). Use it only for things people must know.</span></label>
        <p className="note">Announcements go to accounts only, not to guests who bought a ticket without signing up. They include an unsubscribe link.</p>
      </div>
      <p className="err" role="alert">{err}</p>
      <div className="actions">
        <button className="btn" type="button" disabled={!ready || !!busy} onClick={preview}>{busy === 'preview' ? 'Checking…' : 'Preview and count'}</button>
        <button className="btn ghost" type="button" disabled={!ready || !!busy} onClick={test}>{busy === 'test' ? 'Sending…' : 'Send a test to me'}</button>
      </div>
      {prev ? (
        <div className="panel">
          <h2>{prev.count} {prev.count === 1 ? 'person' : 'people'} will get this</h2>
          {prev.sample ? <><p className="note">How it looks for {prev.sample.to}:</p><div className="mailprev"><strong>{prev.sample.subject}</strong>{'\n\n'}{prev.sample.body}</div></> : null}
          {prev.count === 0 ? <p className="note">Nobody matches. Change the audience.</p> : (
            <>
              <label className="checkrow"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} /> <span>I’ve checked the preview and want to email {prev.count} {prev.count === 1 ? 'person' : 'people'}. This can’t be undone.</span></label>
              <div className="actions"><button className="btn danger" type="button" disabled={!confirm || !!busy || !setup.enabled} onClick={send}>{busy === 'send' ? 'Starting…' : `Send to ${prev.count}`}</button></div>
            </>
          )}
        </div>
      ) : null}
      <div className="panel">
        <h2>Recent sends</h2>
        {setup.history.length ? <div className="tablewrap"><table><thead><tr><th>When</th><th>Subject</th><th>Status</th><th>Delivered</th></tr></thead><tbody>
          {setup.history.map(h => <tr key={h.id}><td>{fmtShort(h.createdAt)}</td><td style={{ whiteSpace: 'normal', minWidth: 180 }}>{h.subject}{h.serviceNotice ? <> <span className="pill warn">service</span></> : null}</td><td><span className={`pill ${h.status === 'done' ? 'ok' : h.status === 'sending' ? 'warn' : 'bad'}`}>{h.status}</span></td><td>{h.sent} of {h.total}{h.failed ? <> · <span className="note">{h.failed} failed</span></> : null}</td></tr>)}
        </tbody></table></div> : <p className="note">Nothing sent yet.</p>}
      </div>
    </div>
  );
}

/* ---------- Swipe's own money ---------- */
const k = v => money((v || 0) / 100);   // the revenue report is in kobo
const monthName = m => new Date(m + '-15T12:00:00Z').toLocaleDateString('en-NG', { month: 'short', year: 'numeric' });

function RevenueTab() {
  const toast = useToast();
  const { data: d, reload } = useAsync(() => api('/api/admin/revenue'), []);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (!d) return <Loading />;
  const t = d.totals, h = d.holding;
  const maxMonth = Math.max(1, ...d.byMonth.map(m => m.fee));
  async function claim(all) {
    setErr(''); setBusy(true);
    try {
      const r = await api('/api/admin/revenue/claim', { method: 'POST', body: all ? { note } : { amount, note } });
      toast(`Recorded ${money(r.claimed)} as claimed`); setAmount(''); setNote(''); reload();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  return (
    <div className="stack">
      <p className="note">Swipe keeps <strong>{d.percent}%</strong> of ticket sales, taken out of the organiser’s earnings (buyers pay nothing extra). A fee only becomes ours once its event has finished. If a ticket is refunded, or an event is cancelled, the fee for it goes back.</p>
      <div className="statgrid" style={{ marginTop: 0 }}>
        <div className="stat"><b>{k(t.claimable)}</b><span>Ready to claim</span><em>Earned on finished events{t.claimed ? `, after ${k(t.claimed)} already claimed` : ''}</em></div>
        <div className="stat"><b>{k(t.onTheWay)}</b><span>On the way</span><em>Events not finished yet</em></div>
        <div className="stat"><b>{k(t.earned)}</b><span>Earned in total</span><em>{t.completedEvents} finished event{t.completedEvents === 1 ? '' : 's'}</em></div>
        <div className="stat"><b>{k(t.givenBack)}</b><span>Given back</span><em>Refunds and cancelled events</em></div>
      </div>

      <div className="panel">
        <h2>Claim your fees</h2>
        <p className="note">Swipe’s fees sit in your payment gateway balance. Take the money out there, then record it here so we never count it twice. Only earned fees can be claimed.</p>
        {t.claimable > 0 ? (
          <div className="stack">
            <div className="two"><label>Amount (₦) <small>blank = everything</small><input type="number" inputMode="numeric" min="1" max={Math.floor(t.claimable / 100)} value={amount} onChange={e => setAmount(e.target.value)} placeholder={String(Math.floor(t.claimable / 100))} /></label>
              <label>Note <small>optional</small><input maxLength={120} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Paystack transfer, 14 Dec" /></label></div>
            <p className="err" role="alert">{err}</p>
            <div className="actions"><button className="btn" type="button" disabled={busy} onClick={() => claim(!amount)}>{busy ? 'Saving…' : amount ? `Record ${money(Number(amount))} as claimed` : `Record ${k(t.claimable)} as claimed`}</button></div>
          </div>
        ) : <p className="note">Nothing to claim yet. {t.onTheWay > 0 ? `${k(t.onTheWay)} becomes claimable as events finish.` : ''}</p>}
        {d.claims.length ? <div className="tablewrap" style={{ marginTop: 14 }}><table><thead><tr><th>When</th><th>Amount</th><th>Note</th></tr></thead><tbody>{d.claims.map(c => <tr key={c.id}><td>{fmtShort(c.at)}</td><td>{k(c.amount)}</td><td style={{ whiteSpace: 'normal' }}>{c.note || '·'}</td></tr>)}</tbody></table></div> : null}
      </div>

      <div className="panel">
        <h2>Money we’re holding</h2>
        <div className="kv">
          <dt>Owed to organisers</dt><dd>{k(h.owedToOrganisers)} <span className="note">({k(h.ofWhichLocked)} not yet released, {k(h.payoutsWaiting)} in payout requests)</span></dd>
          <dt>Paid out so far</dt><dd>{k(h.paidOut)}</dd>
          <dt>Owed to Swipe</dt><dd>{k(h.organiserDebt)} <span className="note">from organisers who cancelled events</span></dd>
          <dt>Ticket sales</dt><dd>{k(t.ticketSales)} <span className="note">paid, minus refunds</span></dd>
        </div>
        {d.debtors.length ? <div className="tablewrap" style={{ marginTop: 14 }}><table><thead><tr><th>Organiser</th><th>Owes</th></tr></thead><tbody>{d.debtors.map(x => <tr key={x.hostId}><td><strong>{x.name}</strong> <span className="note">{x.email}</span></td><td>{k(x.debt)}</td></tr>)}</tbody></table></div> : null}
      </div>

      <div className="panel">
        <h2>On the way</h2>
        {d.upcoming.length ? <div className="tablewrap"><table><thead><tr><th>Event</th><th>Fee</th><th>Claimable from</th></tr></thead><tbody>{d.upcoming.map(u => <tr key={u.eventId}><td style={{ whiteSpace: 'normal', minWidth: 160 }}><strong>{u.title}</strong> <span className="pill">{u.status}</span></td><td>{k(u.fee)}</td><td>{fmtShort(u.claimableFrom)}</td></tr>)}</tbody></table></div> : <p className="note">Nothing waiting on an event.</p>}
      </div>

      <div className="panel">
        <h2>Earned by month</h2>
        {d.byMonth.length ? <div className="monthbars">{d.byMonth.map(m => <div key={m.month} className="mb"><span>{monthName(m.month)}</span><i style={{ width: `${Math.max(3, (m.fee / maxMonth) * 100)}%` }} /><b>{k(m.fee)}</b></div>)}</div> : <p className="note">No finished events yet.</p>}
        {d.topEvents.length ? <><h3 style={{ margin: '18px 0 8px' }}>Top events</h3><div className="tablewrap"><table><tbody>{d.topEvents.map(e => <tr key={e.eventId}><td style={{ whiteSpace: 'normal' }}><strong>{e.title}</strong></td><td>{k(e.fee)}</td><td className="note">{fmtShort(e.endedAt)}</td></tr>)}</tbody></table></div></> : null}
      </div>
    </div>
  );
}
