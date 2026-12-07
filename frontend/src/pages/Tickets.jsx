import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAsync } from '../hooks.js';
import { Link, useParams, useSearchParams } from '../router.jsx';
import { useToast } from '../toast.jsx';
import { eventLink, fmtDate, fmtShort, money } from '../lib/format.js';
import { savedCodes } from '../lib/storage.js';
import { scheduleInstallPrompt } from '../install.js';
import { CopyButton, ErrorNote, Loading, ShareButton } from '../components/ui.jsx';

const ticketState = (t, e) => (t.status === 'refunded' ? ['Refunded', 'warn'] : e && e.status === 'cancelled' ? ['Cancelled', 'bad'] : t.status === 'used' ? ['Used', 'warn'] : ['Valid', 'ok']);

export function MyTickets() {
  const codes = savedCodes();
  const { data, error, loading } = useAsync(() => (codes.length ? api('/api/tickets?codes=' + encodeURIComponent(codes.join(','))) : Promise.resolve([])), []);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorNote error={error} />;
  return (
    <>
      <div className="page-head"><h1 style={{ fontSize: '2rem' }}>My tickets</h1></div>
      {data.length ? (
        <div className="stack">
          {data.map(({ ticket: t, event: e }) => {
            const [label, tone] = ticketState(t, e);
            return (
              <Link key={t.code} className="item" to={`/ticket/${t.code}`}>
                <div><strong>{e ? e.title : 'Event'}</strong><div className="meta">{e ? <span>{fmtShort(e.startsAt)}</span> : null}<span>{t.tierName} · <span className="code">{t.code}</span></span></div></div>
                <span className={`pill ${tone}`}>{label}</span>
              </Link>
            );
          })}
        </div>
      ) : <p className="empty">Tickets you buy on this device show up here. <Link to="/">Browse events</Link></p>}
    </>
  );
}

export function TicketPage() {
  const { code } = useParams();
  const [params] = useSearchParams();
  const { data, error, loading, reload } = useAsync(() => api('/api/tickets/' + encodeURIComponent(code)), [code]);
  const n = Number(params.get('new')) || 0;
  const dead = !!data && (data.ticket.status === 'refunded' || (data.event && data.event.status === 'cancelled'));
  useEffect(() => { if (data && n && !dead) scheduleInstallPrompt(1500); }, [data, n, dead]); // right after a purchase is the best moment to offer the app
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorNote error={error} />;
  const { ticket: t, event: e, qr, refund: rf } = data;
  const [stLabel, stCls] = ticketState(t, e);
  const url = e ? eventLink(e.id) : '';
  const text = e ? `I’m going to ${e.title} on ${fmtDate(e.startsAt)}. Get your ticket here: ${url}` : '';
  return (
    <>
      <Link className="back" to="/tickets">‹ My tickets</Link>
      <article className={`ticket ${dead ? 'dead' : ''}`}>
        <div className="head">
          <span className={`pill ${stCls}`}>{stLabel}</span>
          <h1>{e ? e.title : 'Event'}</h1>
          <div className="meta">{e ? <><span>{fmtDate(e.startsAt)}</span><span>{e.venue}, {e.city}</span></> : null}<span>{t.name} · {t.tierName}</span></div>
        </div>
        <div className="tear" />
        <div className="body">
          {dead ? <p className="deadmsg">{t.status === 'refunded' ? 'This ticket was refunded and can no longer be used.' : 'This event was cancelled.'}</p> : qr ? <img src={qr} alt={`QR code for ticket ${t.code}`} /> : null}
          <div className="code">{t.code}</div>
          {dead ? null : <p className="note">Show this code at the entrance.</p>}
          {!dead && qr ? <a className="btn ghost small" href={qr} download={`${t.code}.png`}>Save QR image</a> : null}
        </div>
      </article>
      {n > 1 ? <p className="note" style={{ textAlign: 'center', marginTop: 16 }}>You bought {n} tickets. <Link to="/tickets">See them all</Link></p> : null}
      <div className="refundwrap"><RefundBox ticket={t} event={e} rf={rf} onDone={reload} /></div>
      {e && !dead ? (
        <section className="invite" aria-labelledby="invh">
          <h2 id="invh">{n ? 'You’re in. Bring your friends.' : 'Going with friends?'}</h2>
          <p>Send them the link so they can grab tickets too. It’s better when everyone’s there.</p>
          <div className="btns">
            <ShareButton eventId={e.id} title={e.title} text={text} className="btn small">Share</ShareButton>
            <a className="btn small" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(text)}`}>WhatsApp</a>
            <CopyButton value={url} className="btn small ghost">Copy link</CopyButton>
          </div>
        </section>
      ) : null}
    </>
  );
}

function RefundBox({ ticket: t, event: e, rf, onDone }) {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (!rf || t.status === 'refunded' || t.status === 'used') return null;
  if (e && e.status === 'cancelled') return <p className="note refnote">The organiser cancelled this event. Refunds are issued automatically to the original payment method and can take up to 10 business days.</p>;
  if (!rf.ok) return <p className="note refnote">{rf.message}</p>;
  const free = rf.ticketPrice === 0;
  async function go() {
    setErr('');
    if (!email.trim()) return setErr('Enter the email you used to buy.');
    setBusy(true);
    try {
      const r = await api(`/api/tickets/${encodeURIComponent(t.code)}/refund`, { method: 'POST', body: { email: email.trim() } });
      toast(r.refundAmount > 0 ? `Refund of ${money(r.refundAmount)} started` : 'Ticket cancelled');
      onDone();
    } catch (ex) { setErr(ex.message); setBusy(false); }
  }
  return (
    <details className="refundbox">
      <summary>{free ? 'Can’t make it? Cancel this ticket' : 'Can’t make it? Get a refund'}</summary>
      <div className="stack" style={{ marginTop: 12 }}>
        <p className="note">{free ? 'This frees up your spot for someone else.' : <>You’ll get <strong>{money(rf.refundAmount)}</strong> back{rf.processingFee > 0 ? `. The payment processor keeps a non-refundable fee of ${money(rf.processingFee)}` : ''}. Refunds can take up to 10 business days to reach your bank.</>}</p>
        <p className="note">Refunds close {fmtDate(rf.deadline)}.</p>
        <label>Confirm the email you used to buy<input id="rfemail" type="email" autoComplete="email" maxLength={254} placeholder="you@example.com" value={email} onChange={ev => setEmail(ev.target.value)} /></label>
        <p className="err" id="rferr" role="alert">{err}</p>
        <button className="btn danger" id="rfgo" type="button" disabled={busy} onClick={go}>{busy ? 'Working…' : free ? 'Cancel ticket' : 'Request refund'}</button>
      </div>
    </details>
  );
}
