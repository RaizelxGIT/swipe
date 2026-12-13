import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAsync } from '../../hooks.js';
import { Link, useNavigate, useSearchParams } from '../../router.jsx';
import { useToast } from '../../toast.jsx';
import { fmtDate, fmtShort, money } from '../../lib/format.js';
import { ErrorNote, Loading } from '../../components/ui.jsx';
import { goToPayment } from '../../lib/payment.js';

export default function Money() {
  const toast = useToast();
  const { data: d, error, loading, reload } = useAsync(() => api('/api/host/finance'), []);
  const [amount, setAmount] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  // Coming back from the payment page: the gateway adds ?reference=DP-… to the address. Ask the server to confirm it.
  const back = params.get('reference') || params.get('trxref') || '';
  useEffect(() => {
    if (!/^DP-[a-f0-9]{20}$/.test(back)) return;
    let alive = true;
    (async () => {
      for (let i = 0; i < 4 && alive; i++) {
        try {
          const r = await api(`/api/host/debt/${encodeURIComponent(back)}/verify`, { method: 'POST', body: {} });
          if (alive) { toast(r.debt > 0 ? `Payment received. You still owe ${money(r.debt)}.` : 'Payment received. You don’t owe anything now.'); reload(); }
          break;
        } catch (e) { if (e.status !== 409 || i === 3) { if (alive) toast(e.message); break; } await new Promise(r => setTimeout(r, 2500)); }
      }
      if (alive) navigate('/host/money', { replace: true, scroll: false });
    })();
    return () => { alive = false; };
  }, [back]); // eslint-disable-line react-hooks/exhaustive-deps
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
      {b.debt > 0 ? <DebtPanel debt={b.debt} onDone={reload} /> : null}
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
              <div className="tablewrap"><table><thead><tr><th>Event</th><th>After fees</th><th>Swipe fee</th><th>Available</th><th>Release</th></tr></thead><tbody>
                {d.events.map(e => <tr key={e.eventId}><td><strong>{e.title}</strong>{e.status === 'cancelled' ? <> <span className="pill bad">Cancelled</span></> : null}</td><td>{money(e.net)}</td><td>{money(e.swipeFee)}</td><td>{money(Math.max(0, e.released))}</td><td className="note" style={{ whiteSpace: 'normal' }}>{e.note}</td></tr>)}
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

// What you owe after cancelling an event, and how to pay it.
function DebtPanel({ debt, onDone }) {
  const toast = useToast();
  const { data: d } = useAsync(() => api('/api/host/debt'), [debt], { cache: false });
  const [other, setOther] = useState(false);
  const [amount, setAmount] = useState('');
  const [gateway, setGateway] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const gws = d ? d.gateways : [];
  const gw = gws.find(g => g.id === gateway) || gws[0];
  const pending = d && d.payments.find(p => p.status === 'pending');
  async function pay() {
    setErr(''); setBusy(true);
    try {
      const body = { gateway: gw ? gw.id : undefined };
      if (other) body.amount = amount;
      const r = await api('/api/host/debt/pay', { method: 'POST', body });
      goToPayment(r);
    } catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <section className="panel debtpanel" aria-labelledby="debth" style={{ marginBottom: 18 }}>
      <h2 id="debth">You owe {money(debt)}</h2>
      <p className="note">This is what cancelling an event cost you. Buyers got every naira back, including the processing fee they paid, and payment processors never return their fees. Money from your other events already went against it. Until it’s paid you can’t publish new events or withdraw.</p>
      {!d ? <p className="note">Loading…</p> : !gws.length ? <p className="note">Online payment isn’t set up on this server yet. Contact Swipe support to settle it.</p> : (
        <div className="stack">
          {gws.length > 1 ? <label>Pay with<select value={gw.id} onChange={e => setGateway(e.target.value)}>{gws.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}</select></label> : null}
          {other ? <label>Amount (₦)<input type="number" inputMode="numeric" min={Math.ceil(d.minPayment)} max={Math.floor(debt)} step="1" value={amount} onChange={e => setAmount(e.target.value)} placeholder={`Up to ${Math.floor(debt).toLocaleString('en-NG')}`} /></label> : null}
          <p className="hint">{other ? 'You’ll be charged the amount plus the payment processor’s small fee.' : <>You’ll be charged <strong>{money(gw.charge)}</strong>: the {money(debt)} you owe plus {money(gw.fee)} in payment processing fees, so the full amount reaches Swipe.</>}</p>
          <p className="err" role="alert">{err}</p>
          <div className="actions">
            <button className="btn" type="button" disabled={busy || (other && !amount)} onClick={pay}>{busy ? 'Opening payment…' : other ? 'Pay this amount' : `Pay ${money(gw.charge)}`}</button>
            <button className="btn ghost" type="button" onClick={() => { setOther(!other); setErr(''); }}>{other ? 'Pay it all' : 'Pay a different amount'}</button>
          </div>
          {pending ? <p className="hint">You started a payment on {fmtShort(pending.createdAt)}. If you already paid, it will show up here in a moment.</p> : null}
        </div>
      )}
    </section>
  );
}
