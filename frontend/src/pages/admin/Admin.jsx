// Platform admin console: identity reviews, payouts, organisers, refund issues. The API hides all of this from non-admins.
import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAsync, useDebounced } from '../../hooks.js';
import { Link, useParams } from '../../router.jsx';
import { useSession } from '../../session.jsx';
import { useToast } from '../../toast.jsx';
import { fmtShort, money } from '../../lib/format.js';
import { Loading } from '../../components/ui.jsx';

const TABS = ['kyc', 'payouts', 'organisers', 'refunds'];
const ACTION_LABEL = { turn_left: 'Turned head left', turn_right: 'Turned head right', blink: 'Blinked', open_mouth: 'Opened mouth' };

export default function Admin() {
  const { me } = useSession();
  const { tab: raw } = useParams();
  const tab = TABS.includes(raw) ? raw : 'kyc';
  const { data: ov, reload } = useAsync(() => (me && me.role === 'admin' ? api('/api/admin/overview') : Promise.resolve(null)), [tab]);
  if (!me || me.role !== 'admin') return <p className="empty">Page not found. <Link to="/">Back to events</Link></p>;
  if (!ov) return <Loading />;
  const badge = n => (n ? <> <span className="pill dark">{n}</span></> : null);
  return (
    <>
      <div className="page-head"><div><h1 style={{ fontSize: '2rem' }}>Admin</h1><p>{ov.organisers} accounts</p></div></div>
      <div className="tabs">
        <Link to="/admin/kyc" className={tab === 'kyc' ? 'on' : ''}>Identity reviews{badge(ov.pendingKyc)}</Link>
        <Link to="/admin/payouts" className={tab === 'payouts' ? 'on' : ''}>Payouts{badge(ov.payoutRequests)}</Link>
        <Link to="/admin/organisers" className={tab === 'organisers' ? 'on' : ''}>Organisers</Link>
        <Link to="/admin/refunds" className={tab === 'refunds' ? 'on' : ''}>Refund issues{badge(ov.refundsNeedingAttention)}</Link>
      </div>
      {tab === 'kyc' ? <KycTab onChange={reload} /> : tab === 'payouts' ? <PayoutsTab onChange={reload} /> : tab === 'organisers' ? <OrganisersTab /> : <RefundsTab onChange={reload} />}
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
  const { data: k } = useAsync(() => api('/api/admin/kyc/' + encodeURIComponent(userId)), [userId]);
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
      <h2 style={{ margin: '24px 0 12px' }}>Refunds the gateway couldn’t complete</h2>
      {d.failedRefunds.length ? <div className="tablewrap"><table><tbody>{d.failedRefunds.map(r => <tr key={r.ref}><td>{r.gateway}</td><td className="code">{r.ref}</td><td>{money(r.amount)}</td><td className="note">{fmtShort(r.createdAt)}</td></tr>)}</tbody></table></div> : <p className="note">None.</p>}
      <h2 style={{ margin: '24px 0 12px' }}>Payments that arrived after an event sold out or was cancelled</h2>
      {d.ordersNeedingRefund.length ? <><div className="tablewrap"><table><tbody>{d.ordersNeedingRefund.map(o => <tr key={o.ref}><td>{o.gateway}</td><td className="code">{o.ref}</td><td>{money(o.amount)}</td><td>{o.email}</td><td><div className="inline">{noteBox(o.ref)}<button className="btn small ghost" type="button" onClick={() => done(`/api/admin/orders/${encodeURIComponent(o.ref)}/refunded`, o.ref, 'Marked as refunded')}>Mark refunded</button></div></td></tr>)}</tbody></table></div><p className="note" style={{ marginTop: 8 }}>Refund these from the gateway’s dashboard using the order reference, then mark them refunded.</p></> : <p className="note">None.</p>}
    </>
  );
}
