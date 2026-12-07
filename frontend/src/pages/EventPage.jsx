import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAsync } from '../hooks.js';
import { useSession } from '../session.jsx';
import { useToast } from '../toast.jsx';
import { Link, useNavigate, useParams } from '../router.jsx';
import { cutoffLabel, fmtClock, fmtDate, money, naira } from '../lib/format.js';
import { saveCodes } from '../lib/storage.js';
import { Cover, ErrorNote, Loading, ShareButton } from '../components/ui.jsx';

export default function EventPage() {
  const { id } = useParams();
  const { data: e, error, loading } = useAsync(() => api('/api/events/' + encodeURIComponent(id)), [id]);
  useEffect(() => {
    if (!e) return undefined;
    document.title = e.title + ' | Swipe';
    return () => { document.title = 'Swipe | Find events and get tickets'; };
  }, [e]);
  if (loading && !e) return <Loading />;
  if (error && !e) return <ErrorNote error={error} />;
  return <EventView e={e} />;
}

function EventView({ e }) {
  const { me } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const draft = e.status === 'draft', cancelled = e.status === 'cancelled';
  const firstOpen = e.tiers.find(t => !t.soldOut) || null;
  const [tierId, setTierId] = useState(firstOpen ? firstOpen.id : '');
  const [qty, setQty] = useState(1);
  const [buyer, setBuyer] = useState(me ? me.name : '');
  const [email, setEmail] = useState(me ? me.email : '');
  const [busy, setBusy] = useState(false);
  const tier = e.tiers.find(t => t.id === tierId) || null;
  const max = tier ? Math.max(1, Math.min(10, tier.remaining)) : 1;
  const q = Math.min(qty, max);
  const total = tier ? tier.price * q : 0;

  async function submit(ev) {
    ev.preventDefault();
    if (!buyer.trim() || !email.trim()) return toast('Enter your name and email');
    setBusy(true);
    try {
      const r = await api('/api/orders', { method: 'POST', body: { eventId: e.id, tierId, quantity: q, name: buyer, email } });
      if (r.authorizationUrl) {
        const u = new URL(r.authorizationUrl);
        if (u.protocol !== 'https:' || !u.hostname.endsWith('paystack.com')) throw new Error('Unexpected payment address. Please try again.');
        window.location.href = u.href;
        return;
      }
      const codes = r.tickets.map(t => t.code);
      saveCodes(codes);
      navigate(`/ticket/${codes[0]}?new=${codes.length}`);
    } catch (err) { toast(err.message); setBusy(false); }
  }

  return (
    <>
      <Link className="back" to="/">‹ All events</Link>
      {draft ? <div className="banner">This is a draft preview. Only you can see it. Publish it from your dashboard to open sales.</div> : null}
      {cancelled ? <div className="banner bad">This event was cancelled. If you bought a ticket, your refund is issued automatically.</div> : null}
      <Cover imageUrl={e.imageUrl} label={e.categoryLabel} />
      <div className="split">
        <div>
          <span className="pill">{e.categoryLabel}</span>
          <h1 style={{ marginTop: 12 }}>{e.title}</h1>
          <dl className="facts">
            <div><dt>When</dt><dd>{fmtDate(e.startsAt)} <span className="note">until {fmtClock(e.endsAt)}</span></dd></div>
            <div><dt>Where</dt><dd>{e.venue}, {e.city}{e.address ? <div className="note">{e.address}</div> : null}</dd></div>
            <div><dt>Hosted by</dt><dd>{e.hostName}</dd></div>
            <div><dt>Refunds</dt><dd>{e.refundPolicy ? <>Until {fmtDate(e.refundPolicy.deadline)} <span className="note">({cutoffLabel(e.refundPolicy.cutoffHours)})</span></> : 'No refunds'}</dd></div>
          </dl>
          {e.description ? <p className="desc">{e.description}</p> : null}
          <p style={{ marginTop: 24 }}><ShareButton eventId={e.id} title={e.title} text={`${e.title} on ${fmtDate(e.startsAt)}`}>Share this event</ShareButton></p>
        </div>
        {draft || cancelled ? null : !firstOpen ? (
          <div className="panel sticky"><h2>Sold out</h2><p className="note">All tickets for this event have been claimed.</p></div>
        ) : (
          <form id="buy" className="panel sticky" noValidate onSubmit={submit}>
            <h2>Tickets</h2>
            <div className="tiers" role="radiogroup" aria-label="Ticket type">
              {e.tiers.map(t => {
                const note = t.soldOut ? 'Sold out' : t.remaining <= 10 ? `${t.remaining} left` : '';
                return (
                  <label key={t.id} className={`tier ${t.soldOut ? 'off' : ''} ${t.id === tierId ? 'on' : ''}`}>
                    <input type="radio" name="tier" value={t.id} disabled={t.soldOut} checked={t.id === tierId} onChange={() => setTierId(t.id)} />
                    <span className="t"><b>{t.name}</b>{t.description ? <span>{t.description}</span> : null}{note ? <span>{note}</span> : null}</span>
                    <span className="p">{naira(t.price)}</span>
                  </label>
                );
              })}
            </div>
            <label>Tickets<select name="qty" value={q} onChange={ev => setQty(Number(ev.target.value))}>{Array.from({ length: max }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select></label>
            <label>Full name<input name="buyer" required autoComplete="name" maxLength={80} value={buyer} onChange={ev => setBuyer(ev.target.value)} /></label>
            <label>Email<input name="email" type="email" required autoComplete="email" maxLength={254} value={email} onChange={ev => setEmail(ev.target.value)} /></label>
            <div className="total"><span>Total</span><span id="tot">{total > 0 ? money(total) : 'Free'}</span></div>
            <button className="btn block" id="pay" type="submit" disabled={busy}>{busy ? 'Please wait…' : total > 0 ? `Pay ${money(total)}` : 'Get free ticket'}</button>
            <p className="note">{total > 0 ? 'Secure card payment by Paystack. Your ticket appears right after.' : 'Your QR ticket appears right after.'}</p>
          </form>
        )}
      </div>
    </>
  );
}
