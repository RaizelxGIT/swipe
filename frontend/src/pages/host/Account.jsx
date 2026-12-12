import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useAsync } from '../../hooks.js';
import { Link, useNavigate } from '../../router.jsx';
import { useSession } from '../../session.jsx';
import { useToast } from '../../toast.jsx';
import { daysText, fmtDate, money } from '../../lib/format.js';
import { prepImage } from '../../lib/image.js';
import { ErrorNote, Loading } from '../../components/ui.jsx';
import SelfieCheck from '../../components/SelfieCheck.jsx';
import Icon from '../../components/Icons.jsx';
import { showInstall, useInstall } from '../../install.js';

export default function Account() {
  const { me, setMe, logout } = useSession();
  const navigate = useNavigate();
  const { canInstall } = useInstall();
  const toast = useToast();
  const { data: d, error, loading, reload } = useAsync(() => api('/api/host/account'), []);
  useEffect(() => {
    if (!d) return;
    setMe(d.user);
    if (d.promotedTo) toast(`You moved up to Tier ${d.promotedTo}: ${d.tier.name}`);
  }, [d]); // eslint-disable-line react-hooks/exhaustive-deps
  if (loading && !d) return <Loading />;
  if (error && !d) return <ErrorNote error={error} />;
  const t = d.tier, next = d.progress ? d.tiers[d.progress.tier - 1] : null;
  return (
    <>
      {me ? (
        <div className="me">
          <span className="av" aria-hidden="true">{(me.name || me.email || '?').trim()[0].toUpperCase()}</span>
          <div className="mi"><b>{me.name}</b><span>{me.email}</span></div>
          <div className="actions" style={{ justifyContent: 'flex-end' }}>
            {canInstall ? <button className="btn ghost small" type="button" onClick={() => showInstall(true)}>Install app</button> : null}
            <button className="btn ghost small" type="button" id="logout2" onClick={async () => { await logout(); navigate('/'); toast('Logged out'); }}>Log out</button>
          </div>
        </div>
      ) : null}
      <Link className="back" to="/host"><Icon name="back" />Dashboard</Link>
      <div className="page-head"><div><h1 style={{ fontSize: '2rem' }}>Account & tier</h1><p>Your tier sets how much you can sell and when you get paid.</p></div><Link className="btn ghost" to="/host/money">Payouts</Link></div>
      <div className="stack" style={{ maxWidth: 860 }}>
        <div className="panel">
          <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}><span className="pill dark">Tier {t.id}</span><h2>{t.name}</h2>{d.pinned ? <span className="pill">Set by Swipe</span> : null}</div>
          <dl className="kv">
            <dt>Tickets per event</dt><dd>Up to {t.maxTicketsPerEvent.toLocaleString('en-NG')}</dd>
            <dt>Price per ticket</dt><dd>Up to {money(t.maxPrice)}</dd>
            <dt>Live events</dt><dd>{d.usage.liveEvents} of {t.maxLiveEvents}</dd>
            <dt>Refund deadline you can set</dt><dd>{daysText(t.minRefundCutoffHours)} to {daysText(t.maxRefundCutoffHours)} before the event</dd>
            <dt>Schedule events up to</dt><dd>{t.maxAdvanceText} ahead</dd>
            <dt>You get paid</dt><dd>{t.payout}</dd>
          </dl>
        </div>
        {d.progress ? (
          <div className="panel"><h2>Next: Tier {next.id} · {next.name}</h2>
            <p className="note">You’ll be able to sell up to {next.maxTicketsPerEvent.toLocaleString('en-NG')} tickets per event at {money(next.maxPrice)} each. {next.payout}.</p>
            <div>{d.progress.items.map((i, k) => <div key={k} className={`check ${i.done ? 'done' : ''}`}><span className="dot">{i.done ? '✓' : ''}</span><span>{i.label}{i.target !== undefined ? <> <span className="note">({i.current} of {i.target})</span></> : null}</span></div>)}</div>
          </div>
        ) : <div className="panel"><h2>You’re at the top tier</h2><p className="note">Thanks for hosting on Swipe. Nothing is capped at this level.</p></div>}
        <div className="panel"><h2>Emails</h2><EmailPrefs /></div>
        <div className="panel"><h2>Identity verification</h2><Kyc d={d} onDone={reload} /></div>
        <div className="panel" id="payout"><h2>Payout bank account</h2><PayoutAccount account={d.payoutAccount} onDone={reload} /></div>
        <div className="panel"><h2>All tiers</h2>
          <div className="tablewrap" style={{ border: 0, padding: 0 }}><table className="ladder"><thead><tr><th>Tier</th><th>Tickets / event</th><th>Max price</th><th>Live events</th><th>Refund deadline</th><th>Schedule ahead</th><th>Payout</th><th>How to unlock</th></tr></thead><tbody>
            {d.tiers.map(x => (
              <tr key={x.id} className={x.id === t.id ? 'cur' : ''}><td><strong>{x.id} · {x.name}</strong></td><td>{x.maxTicketsPerEvent.toLocaleString('en-NG')}</td><td>{money(x.maxPrice)}</td><td>{x.maxLiveEvents}</td><td>{daysText(x.minRefundCutoffHours)} to {daysText(x.maxRefundCutoffHours)}</td><td>{x.maxAdvanceText}</td><td style={{ whiteSpace: 'normal', minWidth: 200 }}>{x.payout}</td><td style={{ whiteSpace: 'normal', minWidth: 180 }}>{x.requires}</td></tr>
            ))}</tbody></table></div>
        </div>
      </div>
    </>
  );
}

// Tickets, receipts and security emails always arrive. Announcements from Swipe can be switched off.
function EmailPrefs() {
  const toast = useToast();
  const { me } = useSession();
  const { data, reload } = useAsync(() => api('/api/auth/email-prefs'), []);
  if (!data) return <p className="note">Loading…</p>;
  return (
    <div className="stack">
      <p className="note">Tickets, receipts and security emails always arrive at <strong>{me.email}</strong>{me.emailVerified ? '' : ' (not confirmed yet)'}.</p>
      {me.emailVerified ? null : <div><Link className="btn ghost small" to="/verify?next=/host/account">Confirm your email</Link></div>}
      <label className="checkrow"><input type="checkbox" checked={data.announcements} onChange={async e => { try { await api('/api/auth/email-prefs', { method: 'POST', body: { announcements: e.target.checked } }); toast(e.target.checked ? 'Announcements are on' : 'Announcements are off'); reload(); } catch (er) { toast(er.message); } }} /> <span>Send me announcements and tips from Swipe</span></label>
    </div>
  );
}

function Kyc({ d, onDone }) {
  const toast = useToast();
  const [f, setF] = useState({ legalName: '', dob: '', phone: '', idType: 'nin', idNumber: '', addressLine: '', city: '', state: '' });
  const [file, setFile] = useState(null);
  const [selfie, setSelfie] = useState(null); // { selfie, liveness, issuedAt } once the selfie check has passed
  const [camera, setCamera] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  if (!d.kycAvailable) return <p className="note">Identity verification isn’t switched on for this server yet.</p>;
  if (d.kyc && d.kyc.status === 'approved') return <p><span className="pill ok">Verified</span> &nbsp;Your identity was approved on {fmtDate(d.kyc.reviewedAt)}.</p>;
  if (d.kyc && d.kyc.status === 'pending') return <p><span className="pill warn">In review</span> &nbsp;We received your documents on {fmtDate(d.kyc.submittedAt)}. Reviews usually take 1 to 2 working days.</p>;
  async function submit(ev) {
    ev.preventDefault(); setErr(''); setBusy(true);
    try {
      if (!file) throw new Error('Add a photo of your ID');
      if (!selfie) throw new Error('Do the selfie check first');
      if (Date.now() - selfie.issuedAt > 13 * 60000) { setSelfie(null); throw new Error('Your selfie check expired. Please do it again.'); }
      const idImage = await prepImage(file);
      await api('/api/host/kyc', { method: 'POST', body: { ...f, idImage, selfie: selfie.selfie, liveness: selfie.liveness } });
      toast('Submitted. We’ll review it shortly.'); onDone();
    } catch (e) {
      // a selfie check can only be used once: if the server refused it, the person has to do it again
      if (/selfie check/i.test(e.message)) setSelfie(null);
      setErr(e.message); setBusy(false);
    }
  }
  return (
    <>
      {d.kyc && d.kyc.status === 'rejected' ? <div className="banner bad">Your last submission wasn’t approved: {d.kyc.rejectionReason || 'please check your details'}. You can submit again below.</div> : null}
      <p className="note">Tier 2 needs a government ID and a quick selfie check. We use them only to confirm who you are, store the ID number encrypted, and never show anything to anyone but our review team.</p>
      <form id="kf" className="stack" noValidate onSubmit={submit}>
        <label>Full legal name <small>exactly as on your ID</small><input name="legalName" required maxLength={100} autoComplete="name" value={f.legalName} onChange={set('legalName')} /></label>
        <div className="two"><label>Date of birth<input name="dob" type="date" required autoComplete="bday" value={f.dob} onChange={set('dob')} /></label><label>Phone number<input name="phone" type="tel" required maxLength={20} placeholder="+234…" autoComplete="tel" value={f.phone} onChange={set('phone')} /></label></div>
        <div className="two"><label>ID type<select name="idType" value={f.idType} onChange={set('idType')}><option value="nin">National ID (NIN)</option><option value="passport">International passport</option><option value="drivers_license">Driver’s licence</option><option value="voters_card">Voter’s card</option></select></label><label>ID number<input name="idNumber" required maxLength={30} autoComplete="off" value={f.idNumber} onChange={set('idNumber')} /></label></div>
        <label>Home address<input name="addressLine" required maxLength={160} autoComplete="street-address" value={f.addressLine} onChange={set('addressLine')} /></label>
        <div className="two"><label>City<input name="city" required maxLength={60} value={f.city} onChange={set('city')} /></label><label>State<input name="state" required maxLength={60} value={f.state} onChange={set('state')} /></label></div>
        <label>Photo of your ID<small>A clear picture of the front. JPG, PNG or WebP.</small><input name="idImage" type="file" accept="image/jpeg,image/png,image/webp" required onChange={e => setFile(e.target.files[0] || null)} /></label>
        <div className="fgroup"><b style={{ fontSize: '.92rem' }}>Selfie check</b>
          <div className={`selfiebox ${selfie ? 'done' : ''}`}>
            <div className="sp">{selfie ? <img src={selfie.selfie} alt="Your selfie" /> : <Icon name="camera" />}</div>
            <div className="st">
              {selfie ? <><div><b>Verified as live</b><span className="n">Your selfie and the three moves were captured.</span></div><button className="btn ghost small" type="button" onClick={() => setCamera(true)}>Retake</button></>
                : <><div><b>Take a quick selfie</b><span className="n">We’ll ask you to turn your head, blink or open your mouth so we know it’s really you.</span></div><button className="btn small" type="button" id="selfiego" onClick={() => setCamera(true)}>Open camera</button></>}
            </div>
          </div>
        </div>
        <p className="err" id="kerr" role="alert">{err}</p>
        <div><button className="btn" type="submit" disabled={busy}>{busy ? 'Uploading…' : 'Submit for review'}</button></div>
      </form>
      {camera ? <SelfieCheck onClose={() => setCamera(false)} onDone={r => { setSelfie(r); setCamera(false); setErr(''); }} /> : null}
    </>
  );
}

function PayoutAccount({ account: pa, onDone }) {
  const toast = useToast();
  const { data: banks } = useAsync(() => api('/api/host/banks'), []);
  const [bankCode, setBankCode] = useState('');
  const [num, setNum] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const list = banks ? [...banks.banks].sort((a, b) => a.name.localeCompare(b.name)) : [];
  async function submit(ev) {
    ev.preventDefault(); setErr(''); setBusy(true);
    try { const r = await api('/api/host/payout-account', { method: 'POST', body: { bankCode, accountNumber: num.trim() } }); toast(`Saved: ${r.accountName}`); setNum(''); onDone(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <>
      {pa ? <><p><strong>{pa.bankName}</strong> ••••{pa.last4} · {pa.accountName}</p>{pa.lockedUntil ? <div className="banner">Payouts are paused until {fmtDate(pa.lockedUntil)} because the account was changed.</div> : null}</> : <p className="note">Add the account where you want your money sent.</p>}
      <form id="pf" className="stack" noValidate onSubmit={submit}>
        <label>{pa ? 'Change bank' : 'Bank'}<select name="bankCode" required value={bankCode} onChange={e => setBankCode(e.target.value)}>
          <option value="">{banks ? (list.length ? 'Choose your bank' : 'Banks unavailable right now') : 'Loading banks…'}</option>
          {list.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
        </select></label>
        <label>Account number<input name="accountNumber" inputMode="numeric" maxLength={10} placeholder="10 digits" autoComplete="off" value={num} onChange={e => setNum(e.target.value)} /></label>
        <p className="note">We check the account with the bank and show you the name on it. {pa ? 'Changing your account pauses payouts for 24 hours, to protect you from account takeover.' : ''}</p>
        <p className="err" id="perr" role="alert">{err}</p>
        <div><button className="btn" type="submit" disabled={busy}>{pa ? 'Update account' : 'Verify and save'}</button></div>
      </form>
    </>
  );
}
