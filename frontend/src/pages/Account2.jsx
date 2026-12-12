// Email codes: confirm your email address, and reset a forgotten password.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Link, Navigate, useNavigate, useSearchParams } from '../router.jsx';
import { useSession } from '../session.jsx';
import { useToast } from '../toast.jsx';
import Logo from '../components/Logo.jsx';

const safeNext = raw => (raw && raw.startsWith('/') && !raw.startsWith('//') ? raw : '/tickets');

// A resend button that waits a little between taps (the server enforces it too).
function useCooldown(start = 0) {
  const [left, setLeft] = useState(start);
  useEffect(() => { if (left <= 0) return undefined; const t = setTimeout(() => setLeft(left - 1), 1000); return () => clearTimeout(t); }, [left]);
  return [left, setLeft];
}

export function VerifyEmail() {
  const { me, setMe } = useSession();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const next = safeNext(params.get('next'));
  const [sent, setSent] = useState(params.get('sent') === '1');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useCooldown(params.get('sent') === '1' ? 45 : 0);
  if (me && me.emailVerified) return <Navigate to={next} />;

  async function send() {
    setErr(''); setBusy(true);
    try { await api('/api/auth/verify-email/send', { method: 'POST', body: {} }); setSent(true); setWait(45); toast('Code sent. Check your inbox and spam folder.'); }
    catch (e) { setErr(e.message); if (e.status === 429) setSent(true); }
    setBusy(false);
  }
  async function verify(ev) {
    ev.preventDefault(); setErr(''); setBusy(true);
    try { const r = await api('/api/auth/verify-email', { method: 'POST', body: { code: code.trim() } }); setMe(r.user); toast('Email confirmed'); navigate(next, { replace: true }); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <div className="panel narrow auth">
      <div className="brand"><Logo variant="stack" height={72} /></div>
      <div style={{ textAlign: 'center' }}><h1>Confirm your email</h1>
        <p className="note" style={{ marginTop: 6 }}>{sent ? <>We sent a 6-digit code to <strong>{me && me.email}</strong>. It works for 10 minutes.</> : <>We’ll email a 6-digit code to <strong>{me && me.email}</strong>.</>}</p></div>
      {sent ? (
        <form className="stack" noValidate onSubmit={verify}>
          <label>Your code<input className="codein" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} autoFocus /></label>
          <p className="err" role="alert">{err}</p>
          <button className="btn block big" type="submit" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Confirm'}</button>
          <button className="linkbtn" type="button" disabled={busy || wait > 0} onClick={send}>{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}</button>
        </form>
      ) : (
        <div className="stack"><p className="err" role="alert">{err}</p><button className="btn block big" type="button" disabled={busy} onClick={send}>{busy ? 'Sending…' : 'Email me a code'}</button></div>
      )}
      <p className="note" style={{ textAlign: 'center' }}><Link to={next}>Do this later</Link></p>
    </div>
  );
}

export function Forgot() {
  const { me, setMe } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const [step, setStep] = useState(1);
  const [f, setF] = useState({ email: '', code: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useCooldown(0);
  if (me) return <Navigate to="/host" />;

  async function ask(ev) {
    ev && ev.preventDefault(); setErr(''); setBusy(true);
    try { await api('/api/auth/forgot', { method: 'POST', body: { email: f.email } }); setStep(2); setWait(45); }
    catch (e) { setErr(e.message); }
    setBusy(false);
  }
  async function reset(ev) {
    ev.preventDefault(); setErr(''); setBusy(true);
    try { const r = await api('/api/auth/reset', { method: 'POST', body: { email: f.email, code: f.code.trim(), password: f.password } }); setMe(r.user); toast('Password changed. You’re logged in.'); navigate('/host', { replace: true }); }
    catch (e) { setErr(e.message); setBusy(false); }
  }
  return (
    <div className="panel narrow auth">
      <div className="brand"><Logo variant="stack" height={72} /></div>
      <div style={{ textAlign: 'center' }}><h1>Reset your password</h1>
        <p className="note" style={{ marginTop: 6 }}>{step === 1 ? 'Enter your email and we’ll send you a 6-digit code.' : <>If <strong>{f.email}</strong> has an account, a code is on its way. It works for 10 minutes.</>}</p></div>
      {step === 1 ? (
        <form className="stack" noValidate onSubmit={ask}>
          <label>Email<input type="email" inputMode="email" autoComplete="email" required maxLength={254} value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></label>
          <p className="err" role="alert">{err}</p>
          <button className="btn block big" type="submit" disabled={busy || !f.email.trim()}>{busy ? 'Sending…' : 'Send code'}</button>
        </form>
      ) : (
        <form className="stack" noValidate onSubmit={reset}>
          <label>Your code<input className="codein" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" value={f.code} onChange={e => setF({ ...f, code: e.target.value.replace(/\D/g, '') })} autoFocus /></label>
          <label>New password <small>at least 10 characters</small><input type="password" autoComplete="new-password" maxLength={128} value={f.password} onChange={e => setF({ ...f, password: e.target.value })} /></label>
          <p className="err" role="alert">{err}</p>
          <button className="btn block big" type="submit" disabled={busy || f.code.length !== 6 || f.password.length < 10}>{busy ? 'Saving…' : 'Change password'}</button>
          <button className="linkbtn" type="button" disabled={busy || wait > 0} onClick={ask}>{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}</button>
        </form>
      )}
      <p className="note" style={{ textAlign: 'center' }}><Link to="/login">Back to log in</Link></p>
    </div>
  );
}
