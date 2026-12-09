import { useEffect, useState } from 'react';
import { api, assetUrl } from '../../api.js';
import { useAsync } from '../../hooks.js';
import { Link, useNavigate, useParams } from '../../router.jsx';
import { useSession } from '../../session.jsx';
import { useToast } from '../../toast.jsx';
import { cutoffLabel, money, toInput } from '../../lib/format.js';
import { prepImage } from '../../lib/image.js';
import { ErrorNote, Loading } from '../../components/ui.jsx';

let rowId = 0;
const newRow = (name = '') => ({ key: ++rowId, name, price: '', capacity: '' });

export default function EventForm() {
  const { id } = useParams();
  const { refreshMe } = useSession();
  const { data, error, loading } = useAsync(async () => { const [ev] = await Promise.all([id ? api('/api/host/events/' + encodeURIComponent(id)) : null, refreshMe()]); return { ev }; }, [id]);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorNote error={error} />;
  return <Form ev={data.ev} />;
}

function Form({ ev }) {
  const { me, cfg } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const tier = cfg.tiers[me.tier - 1] || cfg.tiers[0];
  const allowed = cfg.refundCutoffOptions.filter(h => h >= tier.minRefundCutoffHours);
  const initialRefund = ev ? (ev.refund && ev.refund.enabled ? String(ev.refund.cutoffHours) : 'none') : String(allowed.includes(48) ? 48 : allowed[0]);
  const [f, setF] = useState({
    title: ev ? ev.title : '', category: ev ? ev.category : cfg.categories[0]?.id || 'other', description: ev ? ev.description : '',
    startsAt: ev ? toInput(ev.startsAt) : '', endsAt: ev ? toInput(ev.endsAt) : '', venue: ev ? ev.venue : '', city: ev ? ev.city : '', address: ev ? ev.address : '', refund: initialRefund
  });
  const [image, setImage] = useState({ id: ev ? ev.imageId : null, url: ev ? ev.imageUrl : null, busy: false });
  const [rows, setRows] = useState([newRow('Basic')]);
  const [err, setErr] = useState({ message: '', upgrade: false });
  const [busy, setBusy] = useState(false);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  useEffect(() => { document.title = (ev ? 'Edit event' : 'Create an event') + ' | Swipe'; }, [ev]);

  async function onFile(e) {
    const file = e.target.files[0]; if (!file) return;
    setImage(i => ({ ...i, busy: true }));
    try { const r = await api('/api/host/images', { method: 'POST', body: { data: await prepImage(file) } }); setImage({ id: r.id, url: r.url, busy: false }); }
    catch (er) { toast(er.message); setImage(i => ({ ...i, busy: false })); }
    e.target.value = '';
  }
  const setRow = (key, patch) => setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)));

  async function submit(e) {
    e.preventDefault();
    const publish = e.nativeEvent.submitter?.dataset.publish ?? (ev ? 'keep' : '1');
    setErr({ message: '', upgrade: false }); setBusy(true);
    const body = { title: f.title, category: f.category, description: f.description, venue: f.venue, city: f.city, address: f.address, startsAt: f.startsAt, endsAt: f.endsAt || undefined, imageId: image.id, refund: f.refund === 'none' ? { enabled: false } : { enabled: true, cutoffHours: Number(f.refund) } };
    try {
      if (ev) { await api('/api/host/events/' + encodeURIComponent(ev.id), { method: 'PUT', body }); toast('Saved'); navigate('/host/' + ev.id); }
      else {
        body.tiers = rows.map(r => ({ name: r.name, price: r.price === '' ? 0 : r.price, capacity: r.capacity }));
        body.publish = publish === '1';
        const r = await api('/api/host/events', { method: 'POST', body });
        toast(r.status === 'published' ? 'Event published' : 'Draft saved'); navigate('/host/' + r.id);
      }
    } catch (er) { setErr({ message: er.message, upgrade: !!(er.data && er.data.upgrade) }); setBusy(false); }
  }
  async function remove() {
    if (!window.confirm('Delete this event? This cannot be undone.')) return;
    try { await api('/api/host/events/' + encodeURIComponent(ev.id), { method: 'DELETE' }); toast('Event deleted'); navigate('/host'); }
    catch (er) { setErr({ message: er.message, upgrade: false }); }
  }

  return (
    <>
      <Link className="back" to={ev ? '/host/' + ev.id : '/host'}>‹ {ev ? 'Back to event' : 'Dashboard'}</Link>
      <div className="page-head"><h1 style={{ fontSize: '2rem' }}>{ev ? 'Edit event' : 'Create an event'}</h1></div>
      <div className="tiernote"><strong>{tier.name} limits:</strong> up to {tier.maxTicketsPerEvent.toLocaleString('en-NG')} tickets per event · {money(tier.maxPrice)} max per ticket · {tier.maxLiveEvents} live events. {tier.id < 5 ? <Link to="/host/account">See how to unlock more</Link> : null}</div>
      <form id="ef" className="formgrid" noValidate onSubmit={submit}>
        <div className="panel"><h2>The basics</h2>
          <label>Event title<input name="title" required maxLength={100} value={f.title} onChange={set('title')} placeholder="Give it a name people will remember" /></label>
          <label>Category<select name="category" required value={f.category} onChange={set('category')}>{cfg.categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></label>
          <label>Description <small>optional</small><textarea maxLength={3000} value={f.description} onChange={set('description')} placeholder="What should guests expect? Dress code, line-up, what’s included…" /></label>
        </div>
        <div className="panel"><h2>Cover image</h2>
          <div className={`imgup ${image.url ? 'has' : ''}`} id="imgup">
            {image.busy ? <span>Uploading…</span> : image.url ? <img src={assetUrl(image.url)} alt="Cover preview" /> : <span>Tap to add a cover image<br /><small>JPG, PNG or WebP. Wide images look best.</small></span>}
            <input type="file" id="file" accept="image/jpeg,image/png,image/webp" aria-label="Cover image" onChange={onFile} />
          </div>
          {image.url ? <div><button className="btn ghost small" type="button" id="rmimg" onClick={() => setImage({ id: null, url: null, busy: false })}>Remove image</button></div> : null}
        </div>
        <div className="panel"><h2>When and where</h2>
          <div className="two"><label>Starts<input name="startsAt" type="datetime-local" required value={f.startsAt} onChange={set('startsAt')} /></label><label>Ends <small>optional</small><input name="endsAt" type="datetime-local" value={f.endsAt} onChange={set('endsAt')} /></label></div>
          <p className="note">Times are Lagos time (WAT).</p>
          <label>Venue<input name="venue" required maxLength={120} value={f.venue} onChange={set('venue')} placeholder="e.g. Wave Resort" /></label>
          <div className="two"><label>City<input name="city" list="cities" required maxLength={40} autoComplete="off" value={f.city} onChange={set('city')} placeholder="e.g. Lagos" /></label><label>Street address <small>optional</small><input name="address" maxLength={160} value={f.address} onChange={set('address')} /></label></div>
          <datalist id="cities">{cfg.cities.map(c => <option key={c} value={c} />)}</datalist>
        </div>
        <div className="panel"><h2>Refunds</h2>
          <p className="note">Let buyers cancel and get their money back until a cut-off you choose. We treat the payment processing fee (about 1.5% on card payments, plus ₦100 on Paystack) as non-refundable, so it is deducted from refunds buyers ask for. If <em>you</em> cancel the event, every buyer is refunded in full and you cover the fees.</p>
          <label>Refund policy<select name="refund" value={f.refund} onChange={set('refund')}>
            <option value="none">No refunds</option>
            {cfg.refundCutoffOptions.map(h => <option key={h} value={String(h)} disabled={h < tier.minRefundCutoffHours}>Refundable {cutoffLabel(h)}</option>)}
          </select></label>
          <p className="note">{tier.name} organisers must close refunds at least {tier.minRefundCutoffHours} hours before the event{tier.id < 5 ? '. Move up a tier to allow later refunds' : ''}.{ev ? ' If tickets are already sold you can extend the window but not shorten it.' : ''}</p>
        </div>
        {ev ? (
          <div className="panel"><h2>Tickets</h2><p className="note">Add, price or remove ticket types in the <Link to={`/host/${ev.id}/tickets`}>Ticket types</Link> tab.</p></div>
        ) : (
          <div className="panel"><h2>Tickets</h2><p className="note">Add one or more ticket types, for example Basic, VIP and Premium. Price 0 makes a ticket free.</p>
            <div className="stack" id="trows">
              {rows.map(r => (
                <div className="trow" key={r.key}>
                  <label className="name">Name<input name="tname" value={r.name} maxLength={40} placeholder="e.g. VIP" required onChange={e => setRow(r.key, { name: e.target.value })} /></label>
                  <label>Price (₦)<input name="tprice" type="number" min="0" max="5000000" step="1" value={r.price} placeholder="0 = free" onChange={e => setRow(r.key, { price: e.target.value })} /></label>
                  <label>Quantity<input name="tcap" type="number" min="1" max="100000" step="1" value={r.capacity} onChange={e => setRow(r.key, { capacity: e.target.value })} /></label>
                  <button className="btn ghost x" type="button" aria-label="Remove ticket type" disabled={rows.length < 2} onClick={() => setRows(rs => rs.filter(x => x.key !== r.key))}>×</button>
                </div>
              ))}
            </div>
            <div className="actions">
              <button className="btn ghost small" type="button" id="addt" onClick={() => (rows.length >= 10 ? toast('Up to 10 ticket types') : setRows(rs => [...rs, newRow()]))}>Add ticket type</button>
              {['VIP', 'Premium'].map(n => <button key={n} className="chip" type="button" data-preset={n} onClick={() => (rows.length >= 10 ? toast('Up to 10 ticket types') : setRows(rs => [...rs, newRow(n)]))}>+ {n}</button>)}
            </div>
          </div>
        )}
        <p className="err" id="err" role="alert">{err.message}{err.upgrade ? <> <Link to="/host/account">Unlock higher limits</Link></> : null}</p>
        <div className="actions">
          {ev ? <button className="btn" type="submit" data-publish="keep" disabled={busy}>Save changes</button> : <><button className="btn" type="submit" data-publish="1" disabled={busy}>Publish event</button><button className="btn ghost" type="submit" data-publish="0" disabled={busy}>Save as draft</button></>}
          {ev ? <button className="btn danger" type="button" id="del" onClick={remove}>Delete event</button> : null}
        </div>
      </form>
    </>
  );
}
