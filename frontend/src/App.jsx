import { Link, Navigate, Routes, useLocation } from './router.jsx';
import { useSession } from './session.jsx';
import Layout from './components/Layout.jsx';
import { Loading } from './components/ui.jsx';
import Discover from './pages/Discover.jsx';
import EventPage from './pages/EventPage.jsx';
import PayReturn from './pages/PayReturn.jsx';
import Auth from './pages/Auth.jsx';
import { Forgot, VerifyEmail } from './pages/Account2.jsx';
import { OrganiserTerms, Privacy, TicketTerms, Terms } from './pages/Legal.jsx';
import { MyTickets, TicketPage } from './pages/Tickets.jsx';
import HostOverview from './pages/host/Overview.jsx';
import EventDash from './pages/host/EventDash.jsx';
import EventForm from './pages/host/EventForm.jsx';
import Account from './pages/host/Account.jsx';
import Money from './pages/host/Money.jsx';
import Admin from './pages/admin/Admin.jsx';

// Order matters: the first match wins.
const routes = [
  { path: '/', element: <Discover /> },
  { path: '/event/:id', element: <EventPage /> },
  { path: '/e/:id', element: <ShareRedirect /> },
  { path: '/pay/return', element: <PayReturn /> },
  { path: '/tickets', element: <MyTickets /> },
  { path: '/ticket/:code', element: <TicketPage /> },
  { path: '/login', element: <Auth /> },
  { path: '/signup', element: <Auth /> },
  { path: '/forgot', element: <Forgot /> },
  { path: '/terms', element: <Terms /> },
  { path: '/privacy', element: <Privacy /> },
  { path: '/ticket-terms', element: <TicketTerms /> },
  { path: '/organiser-terms', element: <OrganiserTerms /> },
  { path: '/verify', element: <VerifyEmail />, auth: true },
  { path: '/host', element: <HostOverview />, auth: true },
  { path: '/host/new', element: <EventForm />, auth: true },
  { path: '/host/account', element: <Account />, auth: true },
  { path: '/host/money', element: <Money />, auth: true },
  { path: '/host/:id/edit', element: <EventForm />, auth: true },
  { path: '/host/:id', element: <EventDash />, auth: true },
  { path: '/host/:id/:tab', element: <EventDash />, auth: true },
  { path: '/admin', element: <Admin />, auth: true },
  { path: '/admin/:tab', element: <Admin />, auth: true }
];

// If a share link reaches the app directly (no reverse proxy), send people to the event page.
function ShareRedirect() {
  const { pathname } = useLocation();
  return <Navigate to={'/event/' + pathname.split('/')[2]} />;
}

function RequireAuth({ children }) {
  const { me } = useSession();
  const { pathname, search } = useLocation();
  if (!me) return <Navigate to={'/login?next=' + encodeURIComponent(pathname + search)} />;
  return children;
}

export default function App() {
  const { ready } = useSession();
  if (!ready) return <Layout><Loading /></Layout>;
  return (
    <Layout>
      <Routes routes={routes} wrap={(r, el) => (r.auth ? <RequireAuth>{el}</RequireAuth> : el)}
        fallback={<p className="empty">Page not found. <Link to="/">Back to events</Link></p>} />
    </Layout>
  );
}
