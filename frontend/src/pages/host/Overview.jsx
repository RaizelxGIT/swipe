import { api, assetUrl } from '../../api.js';
import { useAsync } from '../../hooks.js';
import { useSession } from '../../session.jsx';
import { Link } from '../../router.jsx';
import { fmtShort, money } from '../../lib/format.js';
import { ChartBox, ErrorNote, Loading, StatCard, StatusPill, pctOf } from '../../components/ui.jsx';

export default function HostOverview() {
  const { me, refreshMe, tierName } = useSession();
  const { data: d, error, loading } = useAsync(async () => { const [r] = await Promise.all([api('/api/host/events'), refreshMe()]); return r; }, []);
  if (loading && !d) return <Loading />;
  if (error && !d) return <ErrorNote error={error} />;
  const t = d.totals;
  return (
    <>
      <div className="page-head">
        <div>
          <h1 style={{ fontSize: '2rem' }}>Dashboard</h1>
          <p>Hi {me.name.split(' ')[0]}. Here’s how your events are doing. <Link to="/host/account" className="tierlink"><span className="pill dark">Tier {me.tier} · {tierName(me.tier)}</span></Link></p>
        </div>
        <div className="actions"><Link className="btn" to="/host/new">Create event</Link><Link className="btn ghost" to="/host/money">Payouts</Link><Link className="btn ghost" to="/host/account">Account & tier</Link></div>
      </div>
      {d.events.length ? (
        <>
          <div className="statgrid">
            <StatCard value={money(t.revenue)} label="Ticket sales" sub={t.refundedAmount ? `After ${money(t.refundedAmount)} refunded` : 'Before processing fees'} />
            <StatCard value={t.ticketsSold.toLocaleString('en-NG')} label="Tickets sold" sub={`of ${t.capacity.toLocaleString('en-NG')} available`} />
            <StatCard value={t.checkedIn.toLocaleString('en-NG')} label="Checked in" sub={`${pctOf(t.checkedIn, t.ticketsSold)}% of tickets sold`} />
            <StatCard value={t.views.toLocaleString('en-NG')} label="Event page views" sub={`${t.live} live event${t.live === 1 ? '' : 's'}`} />
          </div>
          <ChartBox days={d.salesByDay} title="Ticket sales" />
          <h2 style={{ margin: '8px 0 14px' }}>Your events</h2>
          <div className="stack">
            {d.events.map(e => (
              <Link key={e.id} className="erow" to={`/host/${e.id}`}>
                <div className="th">{e.imageUrl ? <img src={assetUrl(e.imageUrl)} alt="" loading="lazy" /> : <div className="ph">{e.categoryLabel}</div>}</div>
                <div><strong>{e.title}</strong> <StatusPill event={e} /><small>{fmtShort(e.startsAt)} · {e.city}</small></div>
                <div className="prog"><div className="bar"><i style={{ width: `${pctOf(e.ticketsSold, e.capacity)}%` }} /></div><small>{e.ticketsSold} of {e.capacity} tickets</small></div>
                <div className="rev">{money(e.revenue)}<small>sales</small></div>
                <span className="chev" aria-hidden="true">›</span>
              </Link>
            ))}
          </div>
        </>
      ) : (
        <div className="panel"><h2>Create your first event</h2><p className="note">Add the details, a cover image and your ticket types. You can save a draft and publish when you’re ready.</p><div><Link className="btn" to="/host/new">Create event</Link></div></div>
      )}
    </>
  );
}
