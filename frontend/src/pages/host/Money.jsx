import { useState } from 'react';
import { api } from '../../api.js';
import { useAsync } from '../../hooks.js';
import { Link } from '../../router.jsx';
import { useToast } from '../../toast.jsx';
import { fmtDate, fmtShort, money } from '../../lib/format.js';
import { ErrorNote, Loading } from '../../components/ui.jsx';

export default function Money() {
  const toast = useToast();
  const { data: d, error, loading, reload } = useAsync(() => api('/api/host/finance'), []);
  const [amount, setAmount] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (loading && !d) return <Loading />;
  if (error && !d) return <ErrorNote error={error} />;
  const b = d.balance, pa = d.payoutAccount;
  const st = s => <span className={`pill ${s === 'paid' ? 'ok' : s === 'rejected' ? 'bad' : 'warn'}`}>{s === 'requested' ? 'Waiting' : s === 'paid' ? 'Paid' : 'Rejected'}</span>;
  async function submit(ev) {
    ev.preventDefault(); setErr(''); setBusy(true);
    try { await api('/api/host/payouts', { method: 'POST', body: { amount } }); toast('Payout requested'); setAmount(''); reload(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <>
      <Link className="back" to="/host">‹ Dashboard</Link>
      <div className="page-head"><div><h1 style={{ fontSize: '2rem' }}>Payouts</h1><p>{d.tier.name} organisers are paid: {d.tier.payout.toLowerCase()}.</p></div><Link className="btn ghost" to="/host/account">Account & tier</Link></div>
      {b.debt > 0 ? <div className="banner bad">You owe {money(b.debt)}, mostly payment processing fees from refunds. It’s taken from your next earnings before anything is paid out.</div> : null}
      <div className="balgrid">
        <div className="hero-stat"><b>{money(Math.max(0, b.available))}</b><span>Available to withdraw</span></div>
        <div className="stat"><b>{money(b.locked)}</b><span>Not released yet</span></div>
        <div className="stat"><b>{money(b.requested)}</b><span>Requested</span></div>
        <div className="stat"><b>{money(b.paidOut)}</b><span>Paid out</span></div>
      </div>
      <div className="split" style={{ gridTemplateColumns: '1fr 360px' }}>
        <div>
          <h2 style={{ marginBottom: 14 }}>Earnings by event</h2>
          {d.events.length ? (
            <>
              <div className="tablewrap"><table><thead><tr><th>Event</th><th>Earned</th><th>Available</th><th>Release</th></tr></thead><tbody>
                {d.events.map(e => <tr key={e.eventId}><td><strong>{e.title}</strong>{e.status === 'cancelled' ? <> <span className="pill bad">Cancelled</span></> : null}</td><td>{money(e.net)}</td><td>{money(Math.max(0, e.released))}</td><td className="note" style={{ whiteSpace: 'normal' }}>{e.note}</td></tr>)}
              </tbody></table></div>
              <p className="note" style={{ marginTop: 8 }}>Earned = ticket sales minus refunds and the payment processing fees.</p>
            </>
          ) : <p className="empty">Earnings show up here once you sell tickets.</p>}
          <h2 style={{ margin: '28px 0 14px' }}>Payout history</h2>
          {d.payouts.length ? (
            <div className="tablewrap"><table><tbody>{d.payouts.map(p => (
              <tr key={p.id}><td><strong>{money(p.amount)}</strong><div className="note">{fmtShort(p.createdAt)}</div></td><td>{st(p.status)}</td><td className="note" style={{ whiteSpace: 'normal' }}>{p.status === 'paid' ? `Ref ${p.reference}` : p.status === 'rejected' ? p.rejectionReason || '' : 'Sent to you within 1 working day'}</td></tr>
            ))}</tbody></table></div>
          ) : <p className="note">No payouts yet.</p>}
        </div>
        <form id="wf" className="panel" noValidate onSubmit={submit}>
          <h2>Withdraw</h2>
          {pa ? <p className="note">To <strong>{pa.bankName}</strong> ••••{pa.last4} ({pa.accountName}).</p> : <p className="note">Add a payout bank account to withdraw.</p>}
          {pa && pa.lockedUntil ? <div className="banner">Payouts are paused until {fmtDate(pa.lockedUntil)} because the account was changed.</div> : null}
          <label>Amount (₦)<input name="amount" type="number" min={d.minPayout} step="1" placeholder={`Min ${d.minPayout.toLocaleString('en-NG')}`} disabled={!pa} value={amount} onChange={e => setAmount(e.target.value)} /></label>
          <p className="err" id="werr" role="alert">{err}</p>
          {pa ? <button className="btn block" type="submit" disabled={busy}>Request payout</button> : <Link className="btn block" to="/host/account">Add bank account</Link>}
          <p className="note">Requests are reviewed and sent by our team, usually within 1 working day.</p>
        </form>
      </div>
    </>
  );
}
