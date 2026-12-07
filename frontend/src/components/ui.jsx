import { Link } from '../router.jsx';
import { assetUrl } from '../api.js';
import { fmtChartDay, fmtShort, money } from '../lib/format.js';
import { copyText } from '../lib/image.js';
import { eventLink } from '../lib/format.js';
import { useToast } from '../toast.jsx';

export const Loading = () => <p className="empty">Loading…</p>;
export const ErrorNote = ({ error }) => <p className="empty">{error?.message || 'Something went wrong.'} <Link to="/">Back to events</Link></p>;
export const Pill = ({ tone = '', children }) => <span className={`pill ${tone}`.trim()}>{children}</span>;
export const StatCard = ({ value, label, sub }) => (
  <div className="stat"><b>{value}</b><span>{label}</span>{sub ? <em>{sub}</em> : null}</div>
);
export const pctOf = (a, b) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);

export function StatusPill({ event }) {
  if (event.status === 'cancelled') return <Pill tone="bad">Cancelled</Pill>;
  if (event.status !== 'published') return <Pill tone="warn">Draft</Pill>;
  return new Date(event.endsAt) < new Date() ? <Pill>Ended</Pill> : <Pill tone="ok">Live</Pill>;
}

export function EventCard({ e }) {
  const price = e.minPrice === null ? '' : e.minPrice === 0 ? 'Free' : 'From ' + money(e.minPrice);
  return (
    <Link className="ev" to={`/event/${e.id}`}>
      <div className="img">{e.imageUrl ? <img src={assetUrl(e.imageUrl)} alt="" loading="lazy" /> : <div className="ph">{e.categoryLabel}</div>}</div>
      <div className="body">
        <span className="pill">{e.categoryLabel}</span>
        <h3>{e.title}</h3>
        <div className="meta"><span>{fmtShort(e.startsAt)}</span><span>{e.venue}, {e.city}</span></div>
        <div className="row"><span className="price">{price}</span>{e.soldOut ? <span className="pill bad">Sold out</span> : null}</div>
      </div>
    </Link>
  );
}

export function Cover({ imageUrl, label }) {
  return <div className="cover">{imageUrl ? <img src={assetUrl(imageUrl)} alt="" /> : <div className="ph">{label}</div>}</div>;
}

// Opens the phone's share sheet when there is one, otherwise copies the link.
export function ShareButton({ eventId, title, text, className = 'btn ghost small', children = 'Share' }) {
  const toast = useToast();
  return (
    <button type="button" className={className} data-share={eventId} onClick={async () => {
      const url = eventLink(eventId);
      if (navigator.share) { try { await navigator.share({ title, text: text || title, url }); } catch { /* cancelled */ } return; }
      toast((await copyText(url)) ? 'Link copied' : url);
    }}>{children}</button>
  );
}
export function CopyButton({ value, className = 'btn', children = 'Copy' }) {
  const toast = useToast();
  return <button type="button" className={className} onClick={async () => toast((await copyText(value)) ? 'Link copied' : 'Press and hold the link to copy it')}>{children}</button>;
}

export function BarChart({ days, label }) {
  const W = 900, H = 150, n = days.length, bw = W / n;
  const max = Math.max(1, ...days.map(d => d.tickets));
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H + 22}`} role="img" aria-label={`${label} per day for the last ${n} days`}>
      {days.map((d, i) => {
        const h = d.tickets ? Math.max(4, Math.round((d.tickets / max) * H)) : 2;
        return (
          <rect key={d.date} className={d.tickets ? '' : 'zero'} x={(i * bw + 2).toFixed(1)} y={H - h} width={(bw - 4).toFixed(1)} height={h} rx="2">
            <title>{`${fmtChartDay(d.date)}: ${d.tickets} ticket${d.tickets === 1 ? '' : 's'}, ${money(d.revenue)}`}</title>
          </rect>
        );
      })}
      <text x="0" y={H + 16}>{fmtChartDay(days[0].date)}</text>
      <text x={W} y={H + 16} textAnchor="end">{fmtChartDay(days[n - 1].date)}</text>
    </svg>
  );
}
export function ChartBox({ days, title }) {
  const t = days.reduce((s, d) => s + d.tickets, 0), r = days.reduce((s, d) => s + d.revenue, 0);
  return (
    <div className="chartbox"><h2>{title}</h2><p className="note">{t} ticket{t === 1 ? '' : 's'} and {money(r)} in the last 30 days</p><BarChart days={days} label="Tickets sold" /></div>
  );
}
