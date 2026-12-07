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
export const eventLink = id => `${location.origin}/e/${id}`;
