export const TZ = 'Africa/Lagos';
export const naira = n => (Number(n) > 0 ? '₦' + Number(n).toLocaleString('en-NG') : 'Free');
export const money = n => '₦' + Number(n || 0).toLocaleString('en-NG', { maximumFractionDigits: 2 });
export const fmtDate = d => new Date(d).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ });
export const fmtShort = d => new Date(d).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ });
export const fmtClock = d => new Date(d).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ });
export const fmtChartDay = s => new Date(s + 'T12:00:00Z').toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'UTC' });
// Lagos wall clock for <input type="datetime-local">
export const toInput = iso => new Date(new Date(iso).getTime() + 3600000).toISOString().slice(0, 16);
export const lagosDate = (offset = 0) => new Date(Date.now() + 3600000 + offset * 86400000).toISOString().slice(0, 10);
export const pct = (a, b) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
export const cutoffLabel = h => (h === 0 ? 'until the event starts' : h === 1 ? '1 hour before' : h % 24 === 0 ? `${h / 24 === 1 ? '24 hours' : h / 24 + ' days'} before` : `${h} hours before`);
export const daysText = h => (h % 24 === 0 ? `${h / 24} day${h === 24 ? '' : 's'}` : `${h} hours`);
export const eventLink = id => `${location.origin}/e/${id}`;

/* ---- day grouping and date badges (all in Lagos time) ---- */
const lagosDay = d => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ }); // YYYY-MM-DD
export const dayParts = d => ({ day: new Date(d).toLocaleDateString('en-NG', { day: 'numeric', timeZone: TZ }), month: new Date(d).toLocaleDateString('en-NG', { month: 'short', timeZone: TZ }) });
export const fmtWhen = d => new Date(d).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: TZ }).replace(',', '');
// "Today", "Tomorrow", "Saturday, 12 December" ... for the headings in the events feed
export function dayLabel(d) {
  const day = lagosDay(d), today = lagosDay(Date.now()), tomorrow = lagosDay(Date.now() + 86400000);
  if (day < today) return 'Happening now';
  if (day === today) return 'Today';
  if (day === tomorrow) return 'Tomorrow';
  return new Date(d).toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ });
}
export const groupByDay = events => {
  const out = [];
  for (const e of events) { const label = dayLabel(e.startsAt); const last = out[out.length - 1]; if (last && last.label === label) last.events.push(e); else out.push({ label, events: [e] }); }
  return out;
};
export const mapsLink = e => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([e.venue, e.address, e.city].filter(Boolean).join(', '))}`;
// A calendar file (.ics) for "Add to calendar"
export function icsFor(e, url) {
  const z = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const esc = s => String(s || '').replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Swipe//Events//EN', 'BEGIN:VEVENT', `UID:${e.id}@swipe`, `DTSTAMP:${z(Date.now())}`, `DTSTART:${z(e.startsAt)}`, `DTEND:${z(e.endsAt)}`,
    `SUMMARY:${esc(e.title)}`, `LOCATION:${esc([e.venue, e.address, e.city].filter(Boolean).join(', '))}`, `DESCRIPTION:${esc('Your ticket: ' + url)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}

// "until the event starts" / "until the event ends" / "until Sat 20 Dec, 5:00 PM" for a refund policy
export const refundWhen = (policy, deadline) => (!policy ? 'not offered' : policy.mode === 'start' ? 'until the event starts' : policy.mode === 'end' ? 'until the event ends' : `until ${fmtDate(deadline)}`);
