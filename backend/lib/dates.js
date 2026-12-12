// How far ahead an organiser may schedule an event, by tier. The same numbers are sent to the website (GET /api/host/event-limits)
// so the date picker and the server always agree.
const { HttpError } = require('./errors');
const { advanceText } = require('./tiers');

// Add calendar months without spilling over (31 Aug + 6 months = 28 Feb, not 3 Mar).
function addMonths(date, n) {
  const d = new Date(date.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

const latestStart = (tier, now = new Date()) => (tier.maxAdvance.days ? new Date(now.getTime() + tier.maxAdvance.days * 86400000) : addMonths(now, tier.maxAdvance.months));

// Throws a clear error when the start time is in the past or further ahead than the tier allows.
function assertStartAllowed(tier, startsAt, now = new Date()) {
  if (!(startsAt.getTime() > now.getTime())) throw new HttpError(400, 'The start time is in the past. Pick a date and time that hasn’t happened yet.');
  if (startsAt.getTime() > latestStart(tier, now).getTime())
    throw new HttpError(400, `${tier.name} organisers can schedule events up to ${advanceText(tier)} ahead.` + (tier.id < 5 && tier.maxAdvance.months !== 12 ? ' Move up a tier to plan further ahead.' : ''), { upgrade: tier.id < 4, tier: tier.id });
}
module.exports = { addMonths, latestStart, assertStartAllowed };
