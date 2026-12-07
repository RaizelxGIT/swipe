import { Link, useLocation, useNavigate } from '../router.jsx';
import { useSession } from '../session.jsx';
import { useToast } from '../toast.jsx';
import { acceptInstall, dismissInstall, showInstall, useInstall } from '../install.js';

function Header() {
  const { me, logout } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const { canInstall } = useInstall();
  const on = (p, exact) => ((exact ? pathname === p : pathname.startsWith(p)) ? 'on' : '');
  return (
    <header className="top">
      <Link className="logo" to="/">swipe</Link>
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

export default function Layout({ children }) {
  return (
    <>
      <Header />
      <main id="app" tabIndex={-1}>{children}</main>
      <InstallBanner />
    </>
  );
}
