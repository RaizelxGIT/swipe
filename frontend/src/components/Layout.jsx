import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Link, useLocation, useNavigate } from '../router.jsx';
import { useSession } from '../session.jsx';
import { useToast } from '../toast.jsx';
import { acceptInstall, dismissInstall, showInstall, useInstall } from '../install.js';
import Icon from './Icons.jsx';
import Logo from './Logo.jsx';

// Phones get a compact top bar and a bottom tab bar (thumb reach). Desktop gets the classic top navigation.
function Header() {
  const { me, logout } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const { canInstall } = useInstall();
  const on = (p, exact) => ((exact ? pathname === p : pathname.startsWith(p)) ? 'on' : '');
  return (
    <>
      <header className="top">
        <Link className="logo" to="/" aria-label="Swipe home"><Logo height={30} /></Link>
        <nav aria-label="Main">
          <Link to="/" className={on('/', true)}>Discover</Link>
          <Link to="/tickets" className={on('/tickets')}>My tickets</Link>
          {me ? (
            <>
              <Link to="/host" className={on('/host')}>Dashboard</Link>
              {me.role === 'admin' ? <Link to="/admin" className={on('/admin')}>Admin</Link> : null}
              <Link className="btn small" to="/host/new">Create event</Link>
              {canInstall ? <button className="linkbtn" id="navinstall" type="button" onClick={() => showInstall(true)}>Install app</button> : null}
              <button className="linkbtn" id="logout" type="button" onClick={async () => { await logout(); navigate('/'); toast('Logged out'); }}>Log out</button>
            </>
          ) : (
            <>
              <Link to="/login" className={on('/login')}>Log in</Link>
              {canInstall ? <button className="linkbtn" id="navinstall" type="button" onClick={() => showInstall(true)}>Install app</button> : null}
              <Link className="btn small" to="/signup">Host an event</Link>
            </>
          )}
        </nav>
      </header>
      <header className="mtop">
        <Link className="logo" to="/" aria-label="Swipe home"><Logo height={26} /></Link>
        {me ? <Link className="who" to="/host/account" aria-label="Your account">{(me.name || me.email || '?').trim()[0].toUpperCase()}</Link> : <Link className="login" to="/login">Log in</Link>}
      </header>
    </>
  );
}

function TabBar() {
  const { me } = useSession();
  const { pathname } = useLocation();
  const tabs = [
    ['/', 'Discover', 'compass', pathname === '/' || pathname.startsWith('/event/')],
    ['/tickets', 'Tickets', 'ticket', pathname.startsWith('/tickets') || pathname.startsWith('/ticket/')],
    [me ? '/host' : '/signup', 'Host', 'host', (pathname.startsWith('/host') && !pathname.startsWith('/host/account')) || pathname === '/signup' || pathname.startsWith('/admin')],
    [me ? '/host/account' : '/login', me ? 'Account' : 'Log in', 'user', pathname.startsWith('/host/account') || pathname === '/login']
  ];
  return (
    <nav className="tabbar" aria-label="Main">
      {tabs.map(([to, label, icon, active]) => <Link key={to + label} to={to} className={active ? 'on' : ''} aria-current={active ? 'page' : undefined}><Icon name={icon} />{label}</Link>)}
    </nav>
  );
}

function InstallBanner() {
  const { bannerOpen, ios } = useInstall();
  if (!bannerOpen) return null;
  return (
    <div id="install" className="install" role="dialog" aria-label="Install Swipe">
      <img src="/icons/icon-192.png" alt="" width="44" height="44" />
      <div className="it">
        <strong>Install Swipe</strong>
        {ios ? (
          <p>Tap <svg className="shareico" viewBox="0 0 24 24" width="16" height="16" aria-label="Share"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg> then “Add to Home Screen”. Your tickets will be one tap away.</p>
        ) : <p>Keep your tickets one tap away, even without signal.</p>}
      </div>
      <div className="ib">
        {ios ? null : <button className="btn small" id="inst" type="button" onClick={acceptInstall}>Install</button>}
        <button className="linkbtn" id="instno" type="button" onClick={dismissInstall}>{ios ? 'Got it' : 'Not now'}</button>
      </div>
    </div>
  );
}

// Asks people to accept the CURRENT documents: new Google accounts, everybody after we change the text, and organisers before they host.
const LEGAL_PATHS = ['/terms', '/privacy', '/ticket-terms', '/organiser-terms'];
function TermsGate() {
  const { me, setMe, cfg } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const hosting = pathname.startsWith('/host') && pathname !== '/host/money'; // paying off a debt is never blocked
  const general = !!(me && me.needsTerms);
  const organiser = !!(me && me.needsOrganiserTerms && hosting);
  const reading = LEGAL_PATHS.includes(pathname);
  // The documents themselves are never covered: you can always read what you are being asked to accept.
  if (reading && (general || (me && me.needsOrganiserTerms))) {
    return (
      <div className="banner readbar" role="status">
        <span>Read as long as you like, then go back to accept.</span>{' '}
        <button className="linkbtn" type="button" style={{ minHeight: 0, display: 'inline', fontWeight: 700, textDecoration: 'underline' }} onClick={() => navigate(general ? '/' : '/host')}>Back to accept</button>
      </div>
    );
  }
  if (!general && !organiser) return null;
  async function accept() {
    setErr(''); setBusy(true);
    try {
      const body = {};
      if (general) body.terms = cfg.legal.terms;
      if (organiser) body.organiser = cfg.legal.organiser;
      setMe((await api('/api/auth/accept-terms', { method: 'POST', body })).user); toast('Thanks, you’re all set');
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  return (
    <div className="termsgate" role="dialog" aria-modal="true" aria-labelledby="tgh">
      <div className="box">
        <h2 id="tgh">{general ? 'Please review our terms' : 'Before you host'}</h2>
        <p className="note">{general ? 'To keep using Swipe, please read and accept our current documents.' : 'To create events and receive payouts, please read and accept the Organiser Terms. They cover our fees, payouts, refunds and cancellations.'}</p>
        <ul className="steps" style={{ paddingLeft: 20 }}>
          {general ? <><li><Link to="/terms">Terms of Service</Link></li><li><Link to="/privacy">Privacy Policy</Link></li></> : null}
          {organiser ? <li><Link to="/organiser-terms">Organiser Terms</Link> ({cfg.swipeFeePercent}% service fee on paid tickets)</li> : null}
        </ul>
        <label className="agree"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} /> <span>I’ve read and agree to {general && organiser ? 'these documents' : general ? 'the Terms of Service and Privacy Policy' : 'the Organiser Terms'}.</span></label>
        <p className="err" role="alert">{err}</p>
        <button className="btn block big" type="button" disabled={!ok || busy} onClick={accept}>{busy ? 'Saving…' : 'Accept and continue'}</button>
        <button className="linkbtn" type="button" onClick={() => { api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {}).then(() => { setMe(null); }); }}>No thanks, log me out</button>
      </div>
    </div>
  );
}

function LegalFooter() {
  return (
    <footer className="legalfoot">
      <Link to="/terms">Terms</Link><Link to="/privacy">Privacy</Link><Link to="/ticket-terms">Ticket terms</Link><Link to="/organiser-terms">Organisers</Link>
    </footer>
  );
}

// Shown to signed-in people whose email isn't confirmed yet. Tickets bought with that address only follow the account to other devices once it is.
function VerifyBanner() {
  const { me } = useSession();
  const { pathname } = useLocation();
  if (!me || me.emailVerified || pathname === '/verify') return null;
  return <div className="banner verifybar" role="status"><span>Confirm your email to see your tickets on every device.</span> <Link to={'/verify?next=' + encodeURIComponent(pathname)}>Enter code</Link></div>;
}

// Tab titles: "Page · Swipe". Pages that know their own title (an event, the event form) set it themselves.
const TITLES = { '/': 'Swipe · Event ticketing', '/tickets': 'My tickets', '/login': 'Log in', '/signup': 'Create account', '/forgot': 'Reset password', '/verify': 'Confirm email', '/host': 'Dashboard', '/host/account': 'Account', '/host/money': 'Money', '/admin': 'Admin' };
const ownTitle = p => p.startsWith('/event/') || p === '/host/new' || /^\/host\/[^/]+\/edit$/.test(p);
function usePageTitle(pathname) {
  useEffect(() => {
    if (ownTitle(pathname)) return;
    const t = TITLES[pathname] || (pathname.startsWith('/ticket/') ? 'Your ticket' : pathname.startsWith('/admin') ? 'Admin' : pathname.startsWith('/host') ? 'Dashboard' : null);
    document.title = !t ? 'Swipe · Event ticketing' : t.startsWith('Swipe') ? t : `${t} · Swipe`;
  }, [pathname]);
}

export default function Layout({ children }) {
  const { pathname } = useLocation();
  usePageTitle(pathname);
  // The event page has its own sticky "Get tickets" bar, so the tab bar steps aside there.
  const hideBar = pathname.startsWith('/event/');
  useEffect(() => { document.body.classList.toggle('nobar', hideBar); return () => document.body.classList.remove('nobar'); }, [hideBar]);
  return (
    <>
      <Header />
      <VerifyBanner />
      <TermsGate />
      <main id="app" tabIndex={-1}>{children}<LegalFooter /></main>
      {hideBar ? null : <TabBar />}
      <InstallBanner />
    </>
  );
}
