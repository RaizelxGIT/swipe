import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAsync } from '../hooks.js';
import { useSession } from '../session.jsx';
import { useToast } from '../toast.jsx';
import { Link, useNavigate, useParams } from '../router.jsx';
import { refundWhen, eventLink, fmtClock, fmtDate, fmtWhen, mapsLink, money, naira } from '../lib/format.js';
import { saveCodes, store } from '../lib/storage.js';
import { GATEWAY_INFO, goToPayment } from '../lib/payment.js';
import { Cover, ErrorNote, Loading } from '../components/ui.jsx';
import Icon from '../components/Icons.jsx';

export default function EventPage() {
  const { id } = useParams();
  const { data: e, error, loading } = useAsync(() => api('/api/events/' + encodeURIComponent(id)), [id]);
  useEffect(() => {
    if (!e) return undefined;
    document.title = e.title + ' · Swipe';
    return () => { document.title = 'Swipe · Event ticketing'; };
  }, [e]);
  if (loading && !e) return <Loading />;
  if (error && !e) return <ErrorNote error={error} />;
  return <EventView e={e} />;
}

function EventView({ e }) {
  const { me, cfg } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const draft = e.status === 'draft', cancelled = e.status === 'cancelled';
  const firstOpen = e.tiers.find(t => !t.soldOut) || null;
  const [tierId, setTierId] = useState(firstOpen ? firstOpen.id : '');
  const [qty, setQty] = useState(1);
  const [buyer, setBuyer] = useState(me ? me.name : '');
  const [email, setEmail] = useState(me ? me.email : '');
  const gateways = cfg.gateways || [];
  const [gateway, setGateway] = useState(() => { const s = store.get('swipe_gateway', ''); return gateways.some(g => g.id === s) ? s : (gateways[0] || {}).id || ''; });
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false); // the checkout sheet on phones
  const [more, setMore] = useState(false);
  const tier = e.tiers.find(t => t.id === tierId) || null;
  const max = tier ? Math.max(1, Math.min(10, tier.remaining)) : 1;
  const q = Math.min(qty, max);
  const total = tier ? tier.price * q : 0;
  const gw = gateways.find(g => g.id === gateway) || gateways[0] || null;
  // With Paystack's "Pass fees to customers" on, the processing fee is added on top of the ticket price. The server works it out.
  const [quote, setQuote] = useState(null);
  const [agree, setAgree] = useState(false);
  useEffect(() => {
    setQuote(null);
    if (!tier || tier.price <= 0 || !gw) return undefined;
    let alive = true;
    api(`/api/orders/quote?tierId=${encodeURIComponent(tier.id)}&quantity=${q}&gateway=${encodeURIComponent(gw.id)}`).then(r => alive && setQuote(r)).catch(() => {});
    return () => { alive = false; };
  }, [tierId, qty, gateway]); // eslint-disable-line react-hooks/exhaustive-deps
  const fee = quote && quote.feePassed ? quote.fee : 0;
  const payTotal = total + fee;
  const cheapest = e.tiers.filter(t => !t.soldOut).reduce((m, t) => Math.min(m, t.price), Infinity);

  // Keep the page from scrolling behind the sheet; coming back from the payment page must not leave the button stuck.
  useEffect(() => { document.body.classList.toggle('lock', open); return () => document.body.classList.remove('lock'); }, [open]);
  useEffect(() => { const back = ev => { if (ev.persisted) setBusy(false); }; window.addEventListener('pageshow', back); return () => window.removeEventListener('pageshow', back); }, []);
  useEffect(() => { if (!open) return undefined; const k = ev => { if (ev.key === 'Escape') setOpen(false); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [open]);

  async function submit(ev) {
    ev.preventDefault();
    if (!buyer.trim() || !email.trim()) return toast('Enter your name and email');
    if (total > 0 && !gw) return toast('Online payment isn’t available right now');
    if (!agree) return toast('Please tick the box to agree to the terms');
    setBusy(true);
    try {
      const body = { eventId: e.id, tierId, quantity: q, name: buyer, email, acceptTerms: true };
      if (total > 0) { body.gateway = gw.id; store.set('swipe_gateway', gw.id); }
      const r = await api('/api/orders', { method: 'POST', body });
      if (r.authorizationUrl || r.form) { goToPayment(r); return; } // leaves the page; busy stays on until it does
      const codes = r.tickets.map(t => t.code);
      saveCodes(codes);
      navigate(`/ticket/${codes[0]}?new=${codes.length}`);
    } catch (err) { toast(err.message); setBusy(false); }
  }

  async function share() {
    const url = eventLink(e.id);
    if (navigator.share) { try { await navigator.share({ title: e.title, text: `${e.title} on ${fmtDate(e.startsAt)}`, url }); } catch { /* cancelled */ } return; }
    try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast(url); }
  }

  const longDesc = (e.description || '').length > 260;
  const canBuy = !draft && !cancelled;
  const label = total > 0 ? `Pay ${money(payTotal)}` : 'Get free ticket';

  return (
    <>
      <Cover imageUrl={e.imageUrl} label={e.categoryLabel}>
        <Link className="fab l" to="/" aria-label="Back to events"><Icon name="back" /></Link>
        <button className="fab r" type="button" aria-label="Share this event" onClick={share}><Icon name="share" /></button>
      </Cover>
      <div className="evbody">
        {draft ? <div className="banner" style={{ margin: 0 }}>This is a draft preview. Only you can see it. Publish it from your dashboard to open sales.</div> : null}
        {cancelled ? <div className="banner bad" style={{ margin: 0 }}>This event was cancelled. If you bought a ticket, your refund is issued automatically.</div> : null}
        <div className="evlayout">
          <div style={{ display: 'grid', gap: 18 }}>
            <div style={{ display: 'grid', gap: 10 }}>
              <span className="pill">{e.categoryLabel}</span>
              <h1>{e.title}</h1>
            </div>
            <ul className="facts">
              <li><span className="fi"><Icon name="calendar" /></span><div><b>{fmtWhen(e.startsAt)}</b><span>Until {fmtClock(e.endsAt)}</span></div></li>
              <li><span className="fi"><Icon name="pin" /></span><div><b>{e.venue}</b><span>{[e.address, e.city].filter(Boolean).join(', ')}</span><br /><a href={mapsLink(e)} target="_blank" rel="noopener noreferrer">Open in Maps</a></div></li>
              <li><span className="fi"><Icon name="user2" /></span><div><b>{e.hostName}</b><span>Organiser</span></div></li>
              <li><span className="fi"><Icon name="shield" /></span><div><b>{e.refundPolicy ? 'Refunds available' : 'No refunds'}</b><span>{e.refundPolicy ? `Ticket price refundable ${refundWhen(e.refundPolicy, e.refundPolicy.deadline)}${e.refundPolicy.mode === 'start' || e.refundPolicy.mode === 'end' ? ` (${fmtDate(e.refundPolicy.deadline)})` : ''}` : 'The organiser doesn’t offer refunds for this event'}</span></div></li>
            </ul>
            {e.description ? (
              <div className="about"><h2>About</h2><p className={`desc ${longDesc && !more ? 'clamp' : ''}`}>{e.description}</p>{longDesc ? <button className="linkbtn" type="button" style={{ justifySelf: 'start', color: 'var(--acc)' }} onClick={() => setMore(!more)}>{more ? 'Show less' : 'Read more'}</button> : null}</div>
            ) : null}
          </div>

          {canBuy ? (!firstOpen ? (
            <aside><div className="panel soldout"><h2>Sold out</h2><p className="note">All tickets for this event have been claimed.</p></div></aside>
          ) : (
            <aside>
              <form id="buy" className={`buy ${open ? 'open' : ''}`} noValidate onSubmit={submit} aria-label="Get tickets">
                <div className="head"><h2>Get tickets</h2><button type="button" aria-label="Close" onClick={() => setOpen(false)}><Icon name="close" /></button></div>
                <h2 className="dtitle">Tickets</h2>
                <div className="tiers" role="radiogroup" aria-label="Ticket type">
                  {e.tiers.map(t => (
                    <label key={t.id} className={`tier ${t.soldOut ? 'off' : ''} ${t.id === tierId ? 'on' : ''}`}>
                      <input type="radio" name="tier" value={t.id} disabled={t.soldOut} checked={t.id === tierId} onChange={() => setTierId(t.id)} />
                      <span className="rd" />
                      <span className="t"><b>{t.name}</b>{t.description ? <span>{t.description}</span> : null}{t.soldOut ? <span>Sold out</span> : t.remaining <= 10 ? <span className="low">Only {t.remaining} left</span> : null}</span>
                      <span className="p">{naira(t.price)}</span>
                    </label>
                  ))}
                </div>
                <div className="qty"><b>Tickets</b>
                  <div className="stepper">
                    <button type="button" aria-label="One fewer" disabled={q <= 1} onClick={() => setQty(q - 1)}><Icon name="minus" /></button>
                    <output aria-live="polite" id="qty">{q}</output>
                    <button type="button" aria-label="One more" disabled={q >= max} onClick={() => setQty(q + 1)}><Icon name="plus" /></button>
                  </div>
                </div>
                <label>Full name<input name="buyer" required autoComplete="name" maxLength={80} value={buyer} onChange={ev => setBuyer(ev.target.value)} /></label>
                <label>Email <small>you’ll need it if you ask for a refund</small><input name="email" type="email" inputMode="email" required autoComplete="email" maxLength={254} value={email} onChange={ev => setEmail(ev.target.value)} /></label>
                {total > 0 && gateways.length > 1 ? (
                  <fieldset className="paywith" style={{ border: 0, padding: 0, margin: 0 }}>
                    <legend style={{ fontWeight: 700, fontSize: '.92rem', padding: 0, marginBottom: 10 }}>Pay with</legend>
                    {gateways.map(g => (
                      <label key={g.id} className={`gw ${g.id === (gw && gw.id) ? 'on' : ''}`}>
                        <input type="radio" name="gateway" value={g.id} checked={g.id === (gw && gw.id)} onChange={() => setGateway(g.id)} />
                        <span className={`logo ${g.id}`} aria-hidden="true">{g.label[0]}</span>
                        <span className="gt"><b>{g.label}</b><span>{(GATEWAY_INFO[g.id] || {}).note || 'Card or bank'}</span></span>
                        <span className="rd" />
                      </label>
                    ))}
                  </fieldset>
                ) : null}
                <div className="paybar">
                  {fee > 0 ? <><div className="feeline"><span>Tickets</span><b>{money(total)}</b></div><div className="feeline"><span>Payment processing fee</span><b>{money(fee)}</b></div></> : null}
                  <div className="total"><span>Total</span><span id="tot">{total > 0 ? money(payTotal) : 'Free'}</span></div>
                  <label className="agree"><input type="checkbox" checked={agree} onChange={ev => setAgree(ev.target.checked)} /> <span>I agree to the <Link to="/ticket-terms" target="_blank">Ticket Terms</Link>, <Link to="/terms" target="_blank">Terms of Service</Link> and <Link to="/privacy" target="_blank">Privacy Policy</Link>, and to this event’s refund policy: <strong>{e.refundPolicy ? `ticket price refundable ${refundWhen(e.refundPolicy, e.refundPolicy.deadline)}; processing fee not refunded` : 'no refunds'}</strong>.</span></label>
                  <button className="btn block big" id="pay" type="submit" disabled={busy || !agree || (total > 0 && !gw)}>{busy ? (total > 0 ? `Taking you to ${gw ? gw.label : 'payment'}…` : 'Please wait…') : total > 0 && !gw ? 'Payments unavailable' : label}</button>
                  <p className="note" style={{ textAlign: 'center' }}>{total > 0 ? (gw ? `Secure payment by ${gw.label}. Your ticket appears right after${cfg.ticketEmails ? ' and is emailed to you' : ''}.${fee > 0 ? ' The processing fee is not refundable.' : ''}` : 'Online payment isn’t switched on yet.') : `Your QR ticket appears right after${cfg.ticketEmails ? ' and is emailed to you' : ''}.`}</p>
                </div>
              </form>
            </aside>
          )) : null}
        </div>
      </div>

      {canBuy && firstOpen ? (
        <>
          {open ? <div className="scrim" onClick={() => setOpen(false)} /> : null}
          <div className="buybar">
            <div className="pr"><small>{cheapest === 0 ? 'Entry' : 'From'}</small><b>{naira(cheapest === Infinity ? 0 : cheapest)}</b></div>
            <button className="btn big" type="button" aria-haspopup="dialog" aria-controls="buy" onClick={() => setOpen(true)}>Get tickets</button>
          </div>
        </>
      ) : canBuy ? <div className="buybar"><div className="pr"><b>Sold out</b></div><button className="btn big" disabled>Sold out</button></div> : null}
    </>
  );
}
