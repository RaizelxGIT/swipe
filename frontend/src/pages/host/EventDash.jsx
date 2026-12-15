import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import { useAsync, useDebounced } from '../../hooks.js';
import { Link, useParams } from '../../router.jsx';
import { useToast } from '../../toast.jsx';
import { refundWhen, eventLink, fmtClock, fmtDate, fmtShort, money, naira } from '../../lib/format.js';
import { loadScript } from '../../lib/image.js';
import { ChartBox, CopyButton, ErrorNote, Loading, ShareButton, StatCard, StatusPill, pctOf } from '../../components/ui.jsx';

const TABS = [['overview', 'Overview'], ['tickets', 'Ticket types'], ['attendees', 'Attendees'], ['checkin', 'Check-in']];

export default function EventDash() {
  const { id, tab: rawTab } = useParams();
  const tab = TABS.some(([k]) => k === rawTab) ? rawTab : 'overview';
  const toast = useToast();
  const { data: d, error, loading, reload } = useAsync(() => api(`/api/host/events/${encodeURIComponent(id)}/dashboard`), [id]);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (loading && !d) return <Loading />;
  if (error && !d) return <ErrorNote error={error} />;
  const e = d.event, t = d.totals, live = e.status === 'published', cancelled = e.status === 'cancelled';

  async function togglePublish() {
    setBusy(true);
    try { await api(`/api/host/events/${encodeURIComponent(e.id)}/status`, { method: 'POST', body: { status: live ? 'draft' : 'published' } }); toast(live ? 'Event unpublished' : 'Event published'); reload(); }
    catch (err) { toast(err.message); } finally { setBusy(false); }
  }

  return (
    <>
      <Link className="back" to="/host">‹ Dashboard</Link>
      <div className="page-head">
        <div><h1 style={{ fontSize: '2rem' }}>{e.title}</h1><p><StatusPill event={e} /> &nbsp;{fmtDate(e.startsAt)} · {e.venue}, {e.city}</p></div>
        <div className="actions">
          <Link className="btn ghost small" to={`/event/${e.id}`}>{live ? 'View page' : 'Preview'}</Link>
          {live ? <ShareButton eventId={e.id} title={e.title}>Share</ShareButton> : null}
          {cancelled ? null : (
            <>
              <Link className="btn ghost small" to={`/host/${e.id}/edit`}>Edit</Link>
              <button className="btn small" id="pub" type="button" disabled={busy} onClick={togglePublish}>{live ? 'Unpublish' : 'Publish'}</button>
              {new Date(e.endsAt) > new Date() ? <button className="btn danger small" id="cancelev" type="button" onClick={() => setCancelOpen(true)}>Cancel event</button> : null}
            </>
          )}
        </div>
      </div>
      {cancelled ? <div className="banner bad">This event was cancelled{t.ticketsSold > 0 ? `. Refunding buyers: ${t.ticketsSold} ticket${t.ticketsSold === 1 ? '' : 's'} still to go. This continues automatically.` : '. All buyers have been refunded.'}</div> : null}
      {cancelOpen ? <CancelPanel event={e} onClose={() => setCancelOpen(false)} onDone={() => { setCancelOpen(false); reload(); }} /> : null}
      <div className="tabs" role="tablist">
        {TABS.map(([k, label]) => <Link key={k} to={`/host/${e.id}${k === 'overview' ? '' : '/' + k}`} className={tab === k ? 'on' : ''}>{label}</Link>)}
      </div>
      {tab === 'overview' ? <OverviewTab d={d} live={live} /> : null}
      {tab === 'tickets' ? <TiersTab d={d} onChange={reload} /> : null}
      {tab === 'attendees' ? <AttendeesTab event={e} /> : null}
      {tab === 'checkin' ? <CheckinTab event={e} total={t.ticketsSold} initial={t.checkedIn} /> : null}
    </>
  );
}

function OverviewTab({ d, live }) {
  const e = d.event, t = d.totals;
  return (
    <>
      <div className="statgrid" style={{ marginTop: 0 }}>
        <StatCard value={<>{t.ticketsSold}<small style={{ fontSize: '1rem', color: 'var(--mut)' }}> / {t.capacity}</small></>} label="Tickets sold" sub={t.refundedTickets ? `${t.refundedTickets} refunded` : `${pctOf(t.ticketsSold, t.capacity)}% of capacity`} />
        <StatCard value={money(t.revenue)} label="Ticket sales" sub={t.refundedAmount ? `After ${money(t.refundedAmount)} refunded` : 'Before processing fees'} />
        <StatCard value={money(Math.max(0, t.revenue - t.swipeFee))} label="You keep" sub={`Sales minus Swipe’s ${money(t.swipeFee)} fee, before processing fees`} />
        <StatCard value={String(t.checkedIn)} label="Checked in" sub={`${pctOf(t.checkedIn, t.ticketsSold)}% of tickets sold`} />
        <StatCard value={d.views.toLocaleString('en-NG')} label="Page views" sub={`${d.conversion}% bought`} />
      </div>
      <p className="note" style={{ margin: '-8px 0 20px' }}>Refunds: {e.refund.enabled ? `buyers can cancel ${refundWhen(e.refund, e.refundDeadline)}${e.refund.mode === 'start' || e.refund.mode === 'end' ? ` (${fmtDate(e.refundDeadline)})` : ''}` : 'not offered'}.</p>
      {live ? (
        <div className="panel" style={{ marginBottom: 24 }}>
          <h2>Your ticket link</h2><p className="note">Anyone with this link can open your event and buy tickets.</p>
          <div className="inline"><input readOnly value={eventLink(e.id)} aria-label="Ticket link" /><CopyButton value={eventLink(e.id)}>Copy</CopyButton></div>
          <div className="actions"><ShareButton eventId={e.id} title={e.title}>Share…</ShareButton><a className="btn ghost small" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(e.title + ': get your ticket ' + eventLink(e.id))}`}>WhatsApp</a></div>
        </div>
      ) : e.status === 'draft' ? <div className="banner">This event is a draft. Publish it to show it in search and open ticket sales.</div> : null}
      <ChartBox days={d.salesByDay} title="Ticket sales" />
      <h2 style={{ marginBottom: 14 }}>By ticket type</h2>
      <div className="tablewrap" style={{ marginBottom: 24 }}>
        <table><thead><tr><th>Type</th><th>Price</th><th style={{ minWidth: 140 }}>Sold</th><th>Checked in</th><th>Sales</th></tr></thead>
          <tbody>{d.tiers.map(x => (
            <tr key={x.id}><td><strong>{x.name}</strong></td><td>{naira(x.price)}</td>
              <td><div className="bar"><i style={{ width: `${pctOf(x.sold, x.capacity)}%` }} /></div><small className="note">{x.sold} of {x.capacity}{x.held ? ` · ${x.held} held` : ''}{x.refunded ? ` · ${x.refunded} refunded` : ''}</small></td>
              <td>{x.checkedIn}</td><td>{money(x.revenue)}</td></tr>
          ))}</tbody></table>
      </div>
      <h2 style={{ marginBottom: 14 }}>Recent orders</h2>
      {d.recent.length ? (
        <div className="tablewrap"><table><tbody>{d.recent.map((o, i) => <tr key={i}><td><strong>{o.name}</strong><div className="note">{o.quantity} × {o.tier}</div></td><td>{money(o.amount)}</td><td className="note">{fmtShort(o.at)}</td></tr>)}</tbody></table></div>
      ) : <p className="empty" style={{ padding: '16px 0' }}>No orders yet. Share your link to get the first one.</p>}
    </>
  );
}

/* ---------- ticket types ---------- */
function TierForm({ tier, eventId, onChange }) {
  const toast = useToast();
  const [f, setF] = useState({ name: tier ? tier.name : '', price: tier ? tier.price : '', capacity: tier ? tier.capacity : '', description: tier ? tier.description : '' });
  const [err, setErr] = useState('');
  const set = k => ev => setF({ ...f, [k]: ev.target.value });
  async function submit(ev) {
    ev.preventDefault(); setErr('');
    try {
      if (tier) await api('/api/host/tiers/' + encodeURIComponent(tier.id), { method: 'PUT', body: f });
      else await api(`/api/host/events/${encodeURIComponent(eventId)}/tiers`, { method: 'POST', body: f });
      toast(tier ? 'Saved' : 'Ticket type added');
      if (!tier) setF({ name: '', price: '', capacity: '', description: '' });
      onChange();
    } catch (e) { setErr(e.message); }
  }
  async function remove() {
    if (!window.confirm('Delete this ticket type?')) return;
    try { await api('/api/host/tiers/' + encodeURIComponent(tier.id), { method: 'DELETE' }); toast('Deleted'); onChange(); } catch (e) { setErr(e.message); }
  }
  return (
    <form className="tierform" noValidate onSubmit={submit}>
      <div className="head"><strong>{tier ? tier.name : 'Add a ticket type'}</strong>{tier ? <span className="note">{tier.sold} sold{tier.held ? ` · ${tier.held} held` : ''}</span> : null}</div>
      <div className="three">
        <label>Name<input name="name" required maxLength={40} value={f.name} onChange={set('name')} placeholder="e.g. VIP" /></label>
        <label>Price (₦)<input name="price" type="number" min="0" max="5000000" step="1" required value={f.price} onChange={set('price')} placeholder="0 = free" /></label>
        <label>Quantity<input name="capacity" type="number" min="1" max="100000" step="1" required value={f.capacity} onChange={set('capacity')} /></label>
      </div>
      <label>Description <small>optional</small><input name="description" maxLength={120} value={f.description} onChange={set('description')} placeholder="What does this ticket include?" /></label>
      <p className="err" role="alert">{err}</p>
      <div className="foot"><button className="btn small" type="submit">{tier ? 'Save changes' : 'Add ticket type'}</button>{tier ? <button className="btn danger small" type="button" data-del onClick={remove}>Delete</button> : null}</div>
    </form>
  );
}
function TiersTab({ d, onChange }) {
  return (
    <>
      <p className="note" style={{ marginBottom: 16 }}>Each event can have up to 10 ticket types, such as Basic, VIP and Premium. Price 0 makes a ticket free.</p>
      <div className="stack">
        {d.tiers.map(t => <TierForm key={t.id + ':' + t.name + t.price + t.capacity} tier={t} eventId={d.event.id} onChange={onChange} />)}
        {d.tiers.length < 10 ? <TierForm tier={null} eventId={d.event.id} onChange={onChange} /> : null}
      </div>
    </>
  );
}

/* ---------- attendees ---------- */
function AttendeesTab({ event }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q, 250);
  const { data, error, loading } = useAsync(() => api(`/api/host/events/${encodeURIComponent(event.id)}/attendees?q=${encodeURIComponent(dq)}`), [event.id, dq], { cache: false });
  const csv = `${import.meta.env?.VITE_API_URL || ''}/api/host/events/${event.id}/attendees.csv`;
  return (
    <>
      <div className="inline" style={{ marginBottom: 16 }}>
        <input id="aq" type="search" placeholder="Search by name, email or code" maxLength={60} aria-label="Search attendees" value={q} onChange={e => setQ(e.target.value)} />
        <a className="btn ghost" href={csv} download>Export CSV</a>
      </div>
      {loading && !data ? <Loading /> : error && !data ? <p className="empty">{error.message}</p> : data.attendees.length ? (
        <>
          <div className="tablewrap"><table><thead><tr><th>Name</th><th>Ticket</th><th>Code</th><th>Status</th></tr></thead><tbody>
            {data.attendees.map(a => (
              <tr key={a.code}><td>{a.name}<div className="note">{a.email}</div></td><td>{a.tierName}</td><td className="code">{a.code}</td>
                <td><span className={`pill ${a.refunded ? 'warn' : a.usedAt ? 'ok' : ''}`}>{a.refunded ? 'Refunded' : a.usedAt ? 'Checked in' : 'Not yet'}</span></td></tr>
            ))}</tbody></table></div>
          {data.total > data.attendees.length ? <p className="note" style={{ marginTop: 10 }}>Showing {data.attendees.length} of {data.total}. Export the CSV for everyone.</p> : null}
        </>
      ) : <p className="empty">No attendees yet.</p>}
    </>
  );
}

/* ---------- door check-in ---------- */
// Every scan ends in a full-screen verdict (green admit / amber already used / red do not admit) with a sound and a buzz, so the person
// at the door can't miss it. The camera is paused behind it and starts looking again when you continue.
const VERDICT = {
  ok: { title: 'Admit', sub: 'Valid ticket' },
  warn: { title: 'Already used', sub: 'Do not admit without checking' },
  bad: { title: 'Do not admit', sub: '' }
};
const VerdictIcon = ({ kind }) => (
  <svg viewBox="0 0 120 120" width="120" height="120" aria-hidden="true" className="vicon">
    <circle cx="60" cy="60" r="54" fill="none" stroke="currentColor" strokeWidth="6" opacity=".35" />
    {kind === 'ok' ? <path d="M34 62l17 17 36-38" fill="none" stroke="currentColor" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
      : kind === 'warn' ? <path d="M60 32v34M60 84v2" fill="none" stroke="currentColor" strokeWidth="11" strokeLinecap="round" />
      : <path d="M40 40l40 40M80 40L40 80" fill="none" stroke="currentColor" strokeWidth="11" strokeLinecap="round" />}
  </svg>
);

function CheckinTab({ event, total, initial }) {
  const toast = useToast();
  const [checked, setChecked] = useState(initial);
  const [verdict, setVerdict] = useState(null);
  const [manual, setManual] = useState('');
  const [camOn, setCamOn] = useState(false);
  const video = useRef(null);
  const stream = useRef(null);
  const timer = useRef(null);
  const checkedRef = useRef(initial);
  const audio = useRef(null);
  const busy = useRef(false);
  const auto = useRef(null);

  // a short beep pattern per verdict (made with the browser's own audio, nothing to download)
  function sound(kind) {
    try {
      const ctx = audio.current || (audio.current = new (window.AudioContext || window.webkitAudioContext)());
      if (ctx.state === 'suspended') ctx.resume();
      const beeps = kind === 'ok' ? [[880, 0, .12], [1320, .14, .2]] : kind === 'warn' ? [[660, 0, .16], [660, .22, .16]] : [[200, 0, .5]];
      for (const [f, at, len] of beeps) {
        const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
        o.type = kind === 'bad' ? 'sawtooth' : 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.4, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
        o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + len + 0.02);
      }
    } catch { /* no audio: the colour still says it */ }
    try { navigator.vibrate && navigator.vibrate(kind === 'ok' ? [90] : kind === 'warn' ? [140, 90, 140] : [450]); } catch { /* not supported */ }
  }

  const pauseCamera = () => { clearInterval(timer.current); timer.current = null; if (video.current) video.current.pause(); };
  const check = async (code, fromCamera) => {
    if (busy.current) return;
    busy.current = true;
    if (fromCamera) pauseCamera();
    let v;
    try {
      const r = await api(`/api/host/events/${encodeURIComponent(event.id)}/scan`, { method: 'POST', body: { code } });
      if (r.status === 'refunded') v = { kind: 'bad', name: r.ticket.name, tier: r.ticket.tierName, code: r.ticket.code, note: 'This ticket was refunded or the event was cancelled.' };
      else if (r.status === 'valid') { checkedRef.current += 1; setChecked(checkedRef.current); v = { kind: 'ok', name: r.ticket.name, tier: r.ticket.tierName, code: r.ticket.code, note: '' }; }
      else v = { kind: 'warn', name: r.ticket.name, tier: r.ticket.tierName, code: r.ticket.code, note: `Checked in at ${fmtClock(r.ticket.usedAt)}` };
    } catch (err) { v = { kind: 'bad', name: '', tier: '', code: '', note: err.message }; }
    sound(v.kind);
    setVerdict({ ...v, at: Date.now(), camera: !!fromCamera });
  };

  // Continue: close the verdict and let the camera look for the next ticket.
  const next = () => {
    clearTimeout(auto.current);
    const resume = verdict && verdict.camera;
    setVerdict(null); busy.current = false;
    if (resume && stream.current) { const v = video.current; v.play().then(() => startLooking()).catch(() => startLooking()); }
  };
  // admitted tickets move on by themselves after a moment; anything odd waits for a tap
  useEffect(() => {
    if (!verdict || verdict.kind !== 'ok') return undefined;
    auto.current = setTimeout(next, 3200);
    return () => clearTimeout(auto.current);
  }, [verdict]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!verdict) return undefined;
    const onKey = e => { if (e.key === 'Escape' || e.key === 'Enter') next(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [verdict]); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = () => { clearInterval(timer.current); timer.current = null; if (stream.current) { stream.current.getTracks().forEach(t => t.stop()); stream.current = null; } };
  useEffect(() => () => { stop(); clearTimeout(auto.current); if (audio.current) audio.current.close().catch(() => {}); }, []); // leaving the tab turns everything off

  function startLooking() {
    const v = video.current;
    if (!v || !stream.current) return;
    clearInterval(timer.current);
    const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    timer.current = setInterval(() => {
      if (!v.videoWidth || !window.jsQR || busy.current) return;
      c.width = v.videoWidth; c.height = v.videoHeight; x.drawImage(v, 0, 0);
      const img = x.getImageData(0, 0, c.width, c.height);
      const r = window.jsQR(img.data, c.width, c.height);
      if (r && r.data) check(r.data, true);
    }, 250);
  }

  async function toggleCamera() {
    if (camOn) { stop(); setCamOn(false); setVerdict(null); busy.current = false; return; }
    try {
      await loadScript('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js');
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    } catch { return toast('Camera unavailable. Type the ticket code instead.'); }
    // created here, on a tap, because browsers only allow sound after one
    try { audio.current = audio.current || new (window.AudioContext || window.webkitAudioContext)(); audio.current.resume(); } catch { /* ignore */ }
    const v = video.current; v.srcObject = stream.current; await v.play(); setCamOn(true);
    busy.current = false; startLooking();
  }

  return (
    <div className="split">
      <div className="panel">
        <h2>Scan tickets</h2>
        <p className="note" id="count">{checked} of {total} checked in</p>
        <video id="cam" className="scan" ref={video} playsInline muted style={{ display: camOn ? 'block' : 'none' }} />
        <button className="btn ghost" id="camBtn" type="button" onClick={toggleCamera}>{camOn ? 'Stop camera' : 'Start camera'}</button>
        <form id="manual" className="inline" onSubmit={e => { e.preventDefault(); check(manual, false).then(() => setManual('')); }}>
          <input name="code" placeholder="Or type a code, e.g. SWP-…" autoComplete="off" required maxLength={30} value={manual} onChange={e => setManual(e.target.value)} /><button className="btn" type="submit">Check</button>
        </form>
      </div>
      <div><p className="note">Each ticket works once. After every scan you get a full-screen result with a sound: green to admit, amber if it was already used, red if it must not be admitted. Tap to scan the next one (admitted tickets continue by themselves after a few seconds).</p></div>
      {verdict ? (
        <div className={`verdict ${verdict.kind}`} role="alertdialog" aria-live="assertive" aria-label={VERDICT[verdict.kind].title}>
          <div className="vbody">
            <VerdictIcon kind={verdict.kind} />
            <h2>{VERDICT[verdict.kind].title}</h2>
            {verdict.name ? <p className="vname">{verdict.name}</p> : null}
            {verdict.tier ? <p className="vtier">{verdict.tier}</p> : null}
            {verdict.code ? <p className="vcode">{verdict.code}</p> : null}
            {verdict.note || VERDICT[verdict.kind].sub ? <p className="vnote">{verdict.note || VERDICT[verdict.kind].sub}</p> : null}
            <p className="vcount">{checked} of {total} checked in</p>
          </div>
          <button type="button" className="vbtn" autoFocus onClick={next}>{verdict.camera ? 'Scan next ticket' : 'Done'}</button>
          {verdict.kind === 'ok' ? <i className="vbar" key={verdict.at} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/* ---------- cancel an event ---------- */
function CancelPanel({ event, onClose, onDone }) {
  const toast = useToast();
  const { data: p, error } = useAsync(() => api(`/api/host/events/${encodeURIComponent(event.id)}/cancel-preview`), [event.id], { cache: false });
  const [ack, setAck] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const boxRef = useRef(null);
  useEffect(() => { boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, [p]);
  if (error) return <p className="err">{error.message}</p>;
  if (!p) return <p className="empty">Checking what a cancellation would cost…</p>;
  const fee = Math.round(p.processingFee);
  async function go() {
    setBusy(true); setErr('');
    try { await api(`/api/host/events/${encodeURIComponent(event.id)}/cancel`, { method: 'POST', body: { confirmFee: true, reason } }); toast('Event cancelled. Refunds are on their way.'); onDone(); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <div ref={boxRef} className="panel warnpanel" role="alertdialog" aria-labelledby="chd" style={{ marginBottom: 24 }}>
      <h2 id="chd">Cancel “{event.title}”?</h2>
      <p>{p.tickets ? <>Everyone who bought a ticket is refunded <strong>in full</strong>, automatically: {p.paidTickets} paid ticket{p.paidTickets === 1 ? '' : 's'}, {money(p.refundTotal)} in total{p.feesRefunded > 0 ? ` (${money(p.ticketTotal)} in ticket prices plus ${money(p.feesRefunded)} in processing fees the buyers paid)` : ''}{p.freeTickets ? ` and ${p.freeTickets} free ticket${p.freeTickets === 1 ? '' : 's'} released` : ''}.</> : 'No tickets have been sold, so nothing needs refunding.'}</p>
      {p.swipeFeeBack > 0 ? <p className="note">Swipe gives back its {money(p.swipeFeeBack)} fee on these tickets too.</p> : null}
      {p.processingFee > 0 ? <div className="callout"><strong>You’ll pay about {money(fee)} in payment processing fees.</strong> Payment processing fees aren’t recovered when a refund is made, and buyers get theirs back too, so you cover the whole fee. We take it from your balance. If your balance can’t cover it yet, it’s held against your next payouts.</div> : null}
      <label className="checkrow"><input type="checkbox" id="ack" checked={ack} onChange={e => setAck(e.target.checked)} /> <span>{p.processingFee > 0 ? `I understand I’ll pay a processing fee of about ${money(fee)}, and that this can’t be undone.` : 'I understand this can’t be undone.'}</span></label>
      <label>Message for your buyers <small>optional</small><input id="creason" maxLength={200} placeholder="e.g. The venue is no longer available" value={reason} onChange={e => setReason(e.target.value)} /></label>
      <p className="err" id="cerr" role="alert">{err}</p>
      <div className="actions"><button className="btn danger" id="cgo" type="button" disabled={!ack || busy} onClick={go}>{busy ? 'Cancelling…' : `Cancel event${p.tickets ? ' and refund buyers' : ''}`}</button><button className="btn ghost" id="ckeep" type="button" onClick={onClose}>Keep event</button></div>
    </div>
  );
}
