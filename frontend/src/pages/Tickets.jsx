import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAsync } from '../hooks.js';
import { Link, useParams, useSearchParams } from '../router.jsx';
import { useToast } from '../toast.jsx';
import { dayParts, eventLink, fmtDate, fmtWhen, icsFor, mapsLink, money } from '../lib/format.js';
import { saveCodes, savedCodes } from '../lib/storage.js';
import { useSession } from '../session.jsx';
import { scheduleInstallPrompt } from '../install.js';
import { saveTicketImage } from '../lib/ticketImage.js';
import { CopyButton, ErrorNote, Loading, ShareButton } from '../components/ui.jsx';
import Icon from '../components/Icons.jsx';
import Logo from '../components/Logo.jsx';

const ticketState = (t, e) => (t.status === 'refunded' ? ['Refunded', 'warn'] : e && e.status === 'cancelled' ? ['Cancelled', 'bad'] : t.status === 'used' ? ['Used', 'warn'] : ['Valid', 'ok']);

export function MyTickets() {
  const { me } = useSession();
  const codes = savedCodes();
  // Logged in: the account's own tickets (any device) plus the ones saved on this device. Logged out: this device only.
  const { data, error, loading } = useAsync(async () => {
    const local = codes.length ? await api('/api/tickets?codes=' + encodeURIComponent(codes.join(','))) : [];
    if (!me) return { list: local, unverified: false };
    const mine = await api('/api/tickets/mine').catch(() => ({ tickets: [], emailVerified: me.emailVerified }));
    const seen = new Set(), list = [];
    for (const x of [...mine.tickets, ...local]) if (!seen.has(x.ticket.code)) { seen.add(x.ticket.code); list.push(x); }
    saveCodes(mine.tickets.map(x => x.ticket.code)); // keep them on this device too, so they open without signal
    if (codes.length) api('/api/tickets/claim', { method: 'POST', body: { codes } }).catch(() => {}); // link this device's tickets to the account
    return { list, unverified: !mine.emailVerified };
  }, [me && me.id]);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorNote error={error} />;
  // upcoming first, then past/used ones
  const now = Date.now();
  const rank = ({ ticket: t, event: e }) => (t.status === 'valid' && e && new Date(e.endsAt) > now && e.status !== 'cancelled' ? 0 : 1);
  const sorted = [...data.list].sort((a, b) => rank(a) - rank(b) || new Date(a.event?.startsAt || 0) - new Date(b.event?.startsAt || 0));
  return (
    <>
      <div className="page-head"><h1>My tickets</h1></div>
      {!me && sorted.length ? <p className="note" style={{ marginBottom: 12 }}>These are saved on this device only. <Link to="/login?next=/tickets">Log in</Link> to see them on your other devices too.</p> : null}
      {sorted.length ? (
        <div className="wallet">
          {sorted.map(({ ticket: t, event: e }) => {
            const [label, tone] = ticketState(t, e);
            const dead = label !== 'Valid';
            const { day, month } = e ? dayParts(e.startsAt) : { day: '–', month: '' };
            return (
              <Link key={t.code} className={`tk ${dead ? 'dead' : ''}`} to={`/ticket/${t.code}`}>
                <div className="st"><b>{day}</b><i>{month}</i></div>
                <div className="tb">
                  <h3>{e ? e.title : 'Event'}</h3>
                  <span className="m">{e ? fmtWhen(e.startsAt) : ''}</span>
                  <span className="m">{t.tierName} · <span className={`pill ${tone}`}>{label}</span></span>
                </div>
              </Link>
            );
          })}
        </div>
      ) : (
        <div className="emptybox"><Logo variant="mark" height={54} className="mk" /><h2>No tickets yet</h2><p>{me ? 'Tickets you buy while logged in show up here on every device.' : 'Tickets you buy on this device show up here. Log in to see them on all your devices.'}</p><Link className="btn" to="/">Browse events</Link></div>
      )}
    </>
  );
}

export function TicketPage() {
  const { code } = useParams();
  const [params] = useSearchParams();
  const toast = useToast();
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
  async function saveImage() {
    try { const r = await saveTicketImage({ qr, event: e, ticket: t }); if (r === 'downloaded') toast('Ticket saved as a picture'); }
    catch (er) { toast(er.message || 'Could not save the ticket'); }
  }
  function addToCalendar() {
    const blob = new Blob([icsFor(e, url)], { type: 'text/calendar' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'swipe-event.ics';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast('Opening your calendar…');
  }
  return (
    <>
      <Link className="back" to="/tickets"><Icon name="back" />My tickets</Link>
      {n ? <div className="banner" style={{ background: 'var(--okbg)', color: 'var(--ok)', maxWidth: 400, margin: '0 auto 14px', textAlign: 'center', fontWeight: 700 }}>You’re in! {n > 1 ? `${n} tickets are ready.` : 'Your ticket is ready.'}</div> : null}
      <article className={`ticket ${dead ? 'dead' : ''}`}>
        <div className="head">
          <span className={`pill ${stCls}`}>{stLabel}</span>
          <h1>{e ? e.title : 'Event'}</h1>
          <div className="meta">{e ? <><span>{fmtWhen(e.startsAt)}</span><span>{e.venue}, {e.city}</span></> : null}<span>{t.name} · {t.tierName}</span></div>
        </div>
        <div className="tear" />
        <div className="body">
          {dead ? <p className="deadmsg">{t.status === 'refunded' ? 'This ticket was refunded and can no longer be used.' : 'This event was cancelled.'}</p> : qr ? <div className="qrbox"><img src={qr} alt={`QR code for ticket ${t.code}`} /></div> : null}
          <div className="code">{t.code}</div>
          {dead ? null : <p className="note">Show this code at the entrance. Turn your screen brightness up.</p>}
          {!dead && e ? (
            <div className="tkactions">
              <button className="btn ghost small" type="button" onClick={addToCalendar}><Icon name="calAdd" />Add to calendar</button>
              <a className="btn ghost small" href={mapsLink(e)} target="_blank" rel="noopener noreferrer"><Icon name="pin" />Directions</a>
              {qr ? <button className="btn ghost small" type="button" onClick={saveImage}><Icon name="download" />Save ticket</button> : null}
            </div>
          ) : null}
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
        <p className="note">{free ? 'This frees up your spot for someone else.' : <>You’ll get <strong>{money(rf.refundAmount)}</strong> back, the ticket price{rf.processingFee > 0 ? `. The ${money(rf.processingFee)} payment processing fee isn’t refundable` : ''}. Refunds can take up to 10 business days to reach your bank.</>}</p>
        <p className="note">Refunds close {fmtDate(rf.deadline)}.</p>
        <label>Confirm the email you used to buy<input id="rfemail" type="email" autoComplete="email" maxLength={254} placeholder="you@example.com" value={email} onChange={ev => setEmail(ev.target.value)} /></label>
        <p className="err" id="rferr" role="alert">{err}</p>
        <button className="btn danger" id="rfgo" type="button" disabled={busy} onClick={go}>{busy ? 'Working…' : free ? 'Cancel ticket' : 'Request refund'}</button>
      </div>
    </details>
  );
}
