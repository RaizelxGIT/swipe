import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from '../router.jsx';
import { useSession } from '../session.jsx';
import { useToast } from '../toast.jsx';
import { loadScript } from '../lib/image.js';
import Logo from '../components/Logo.jsx';

export default function Auth() {
  const { pathname } = useLocation();
  const signup = pathname === '/signup';
  const { me, setMe, cfg } = useSession();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const rawNext = params.get('next') || '';
  const next = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/host';
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);
  const gbtn = useRef(null);
  // New email sign-ups get a code by email; the confirm page comes first, and can be skipped. Google accounts are already verified.
  const done = user => {
    setMe(user); toast(signup ? 'Welcome to Swipe' : 'Logged in');
    navigate(user.emailVerified ? next : signup ? `/verify?sent=1&next=${encodeURIComponent(next)}` : next, { replace: true });
  };

  useEffect(() => {
    if (!cfg.googleClientId) return undefined;
    let alive = true;
    loadScript('https://accounts.google.com/gsi/client').then(() => {
      if (!alive || !window.google || !gbtn.current) return;
      window.google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: async resp => { try { done((await api('/api/auth/google', { method: 'POST', body: { credential: resp.credential } })).user); } catch (e) { setErr(e.message); } }
      });
      window.google.accounts.id.renderButton(gbtn.current, { theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular', width: Math.min(340, gbtn.current.clientWidth || 340) });
    }).catch(() => { if (gbtn.current) gbtn.current.innerHTML = '<p class="note">Google sign-in could not load. Use your email instead.</p>'; });
    return () => { alive = false; };
  }, [cfg.googleClientId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (me) return <Navigate to="/host" />;
  const other = (signup ? '/login' : '/signup') + (rawNext ? '?next=' + encodeURIComponent(rawNext) : '');
  return (
    <div className="panel narrow auth">
      <div className="brand"><Logo variant="stack" height={92} /></div>
      <div style={{ textAlign: 'center' }}><h1>{signup ? 'Host on Swipe' : 'Welcome back'}</h1><p className="note" style={{ marginTop: 6 }}>{signup ? 'Create an organiser account to publish events and sell tickets. Buying tickets never needs an account.' : 'Log in to manage your events.'}</p></div>
      {cfg.googleClientId ? <><div id="gbtn" ref={gbtn} /><div className="or">or use your email</div></> : null}
      <form id="af" className="stack" noValidate onSubmit={async ev => {
        ev.preventDefault(); setErr(''); setBusy(true);
        try { const body = { email: f.email, password: f.password }; if (signup) { body.name = f.name; body.acceptTerms = true; } done((await api('/api/auth/' + (signup ? 'signup' : 'login'), { method: 'POST', body })).user); }
        catch (e) { setErr(e.message); setBusy(false); }
      }}>
        {signup ? <label>Your name<input name="name" autoComplete="name" required maxLength={60} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label> : null}
        <label>Email<input name="email" type="email" inputMode="email" autoComplete="email" required maxLength={254} value={f.email} onChange={e => setF({ ...f, email: e.target.value })} /></label>
        <label>Password{signup ? <> <small>at least 10 characters</small></> : null}<input name="password" type="password" autoComplete={signup ? 'new-password' : 'current-password'} required maxLength={128} value={f.password} onChange={e => setF({ ...f, password: e.target.value })} /></label>
        {signup ? <label className="agree"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} /> <span>I’m 18 or over, and I agree to the <Link to="/terms" target="_blank">Terms of Service</Link> and <Link to="/privacy" target="_blank">Privacy Policy</Link>.</span></label> : null}
        <p className="err" id="err" role="alert">{err}</p>
        <button className="btn block big" type="submit" disabled={busy || (signup && !agree)}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}</button>
        {signup ? null : <p className="note" style={{ textAlign: 'center' }}><Link to="/forgot">Forgot your password?</Link></p>}
      </form>
      {signup ? null : <p className="hint" style={{ textAlign: 'center' }}>By logging in you agree to our <Link to="/terms" target="_blank">Terms of Service</Link> and <Link to="/privacy" target="_blank">Privacy Policy</Link>.</p>}
      {signup && cfg.googleClientId ? <p className="hint" style={{ textAlign: 'center' }}>Continuing with Google also means you agree to the <Link to="/terms" target="_blank">Terms</Link> and <Link to="/privacy" target="_blank">Privacy Policy</Link>; you’ll be asked to confirm.</p> : null}
      <p className="note" style={{ textAlign: 'center' }}>{signup ? <>Already have an account? <Link to={other}>Log in</Link></> : <>New here? <Link to={other}>Create an organiser account</Link></>}</p>
    </div>
  );
}
