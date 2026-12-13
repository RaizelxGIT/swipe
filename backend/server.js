const http = require('http');
const { loadEnv } = require('./lib/env');
const { connect } = require('./lib/db');
const { buildApp } = require('./lib/app');
const { createPaystack } = require('./lib/paystack');
const { createInterswitch } = require('./lib/interswitch');
const { createGoogle } = require('./lib/google');
const { createMailer } = require('./lib/mailer');

function buildConfig(env) {
  const isProd = env.NODE_ENV === 'production';
  const origin = u => { try { return new URL(u).origin; } catch { return ''; } };
  const extra = String(env.CORS_ORIGINS || '').split(',').map(x => origin(x.trim())).filter(Boolean);
  const cfg = {
    isProd,
    port: Number(env.PORT) || 3000,
    memory: env.MEMORY_DB === '1',
    mongoUri: env.MONGODB_URI || '',
    dbName: env.MONGODB_DB || 'swipe',
    appUrl: (env.APP_URL || '').replace(/\/+$/, ''),
    trustProxy: Math.max(0, parseInt(env.TRUST_PROXY, 10) || 0),
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    apiUrl: (env.API_URL || '').replace(/\/+$/, ''),
    paystackSecret: env.PAYSTACK_SECRET_KEY || '',
    // Mirrors the switch in Paystack's dashboard (Settings > Preferences > Transaction fees > "Pass fees to customers").
    // It only decides whether checkout PREVIEWS the fee; the amounts that count always come from Paystack.
    paystackPassFees: ['1', 'true', 'yes', 'on'].includes(String(env.PAYSTACK_PASS_FEES || '').toLowerCase()),
    // Email switches (1 = on, 0 = off). Handy on Resend's free plan, which only allows a small number of emails a day.
    sendTicketEmails: !['0', 'false', 'no', 'off'].includes(String(env.SEND_TICKET_EMAILS ?? '1').toLowerCase()),
    sendBuyerAlerts: !['0', 'false', 'no', 'off'].includes(String(env.SEND_BUYER_ALERTS ?? '1').toLowerCase()),
    // Swipe's cut of ticket sales, in percent. Taken from the organiser's earnings (buyers pay nothing extra), and only claimable by Swipe once the event is over.
    swipeFeePercent: (() => { const n = Number(env.SWIPE_FEE_PERCENT ?? 5); return Number.isFinite(n) && n >= 0 && n <= 30 ? n : 5; })(),
    resendKey: env.RESEND_API_KEY || '',
    mailFrom: env.MAIL_FROM || '',
    mailReplyTo: env.MAIL_REPLY_TO || '',
    interswitch: {
      merchantCode: env.INTERSWITCH_MERCHANT_CODE || '', payItemId: env.INTERSWITCH_PAY_ITEM_ID || '',
      mode: String(env.INTERSWITCH_MODE || 'TEST').toUpperCase() === 'LIVE' ? 'LIVE' : 'TEST',
      clientId: env.INTERSWITCH_CLIENT_ID || '', clientSecret: env.INTERSWITCH_CLIENT_SECRET || '', webhookSecret: env.INTERSWITCH_WEBHOOK_SECRET || '',
      urls: { checkout: env.INTERSWITCH_CHECKOUT_URL, requery: env.INTERSWITCH_REQUERY_URL, token: env.INTERSWITCH_TOKEN_URL, refund: env.INTERSWITCH_REFUND_URL },
      fee: { percent: Number(env.INTERSWITCH_FEE_PERCENT) || undefined, flat: env.INTERSWITCH_FEE_FLAT_NGN ? Number(env.INTERSWITCH_FEE_FLAT_NGN) : undefined, cap: Number(env.INTERSWITCH_FEE_CAP_NGN) || undefined }
    },
    cookieSameSite: String(env.COOKIE_SAMESITE || 'lax').toLowerCase(),
    frontendDist: env.FRONTEND_DIST ? require('path').resolve(__dirname, env.FRONTEND_DIST) : '', // relative paths are relative to this folder
    corsOrigins: [],
    dataKey: env.DATA_KEY || '',
    adminEmails: String(env.ADMIN_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
  };
  // Browsers may call the API from the website's origin, any CORS_ORIGINS, and (in development) the Vite dev server.
  cfg.corsOrigins = [...new Set([origin(cfg.appUrl), ...extra, ...(isProd ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173'])].filter(Boolean))];
  return cfg;
}

async function start(overrides = {}) {
  const config = { ...buildConfig(overrides.env || process.env), ...(overrides.config || {}) };
  if (config.isProd) {
    const problems = [];
    if (config.memory) problems.push('MEMORY_DB must be off in production');
    if (!config.memory && !config.mongoUri) problems.push('MONGODB_URI is required');
    if (!/^https:\/\//.test(config.appUrl)) problems.push('APP_URL must be your public https:// address');
    if (!(/^[a-f0-9]{64}$/i.test(String(config.dataKey)) || (/^[A-Za-z0-9+/=_-]+$/.test(String(config.dataKey)) && Buffer.from(String(config.dataKey), 'base64').length === 32))) problems.push('DATA_KEY is required (32 random bytes as hex). Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
    if (problems.length) { console.error('Refusing to start:\n - ' + problems.join('\n - ')); process.exit(1); }
    if (config.cookieSameSite === 'none') console.warn('Note: COOKIE_SAMESITE=none lets the website and API live on different domains, but Safari and some privacy browsers block those cookies. Serve both from one domain (see README) for the most reliable sign-in.');
    if (!config.trustProxy) console.warn('WARNING: TRUST_PROXY is not set. Behind Render, Railway or Fly set TRUST_PROXY=1 (or 2 with a second proxy such as Vercel in front) so rate limits see real client IPs.');
  }
  if (!config.memory && !config.mongoUri && !overrides.db) { console.error('Set MONGODB_URI in .env (or MEMORY_DB=1 to try the app without a database).'); process.exit(1); }

  if (!config.dataKey) {
    config.dataKey = require('./lib/vault').generateKey();
    console.warn('Note: DATA_KEY is not set, so a temporary key is used. ID and bank details saved now will be unreadable after a restart. Set DATA_KEY in .env.');
  }
  const conn = overrides.db || await connect({ uri: config.mongoUri, dbName: config.dbName, memory: config.memory });
  const paystack = overrides.paystack || createPaystack({ secret: config.paystackSecret });
  const interswitch = overrides.interswitch || createInterswitch(config.interswitch);
  const google = overrides.google || createGoogle({ clientId: config.googleClientId });
  const mailer = overrides.mailer || createMailer({ apiKey: config.resendKey, from: config.mailFrom, replyTo: config.mailReplyTo, isProd: config.isProd });
  if (mailer.enabled && !config.sendTicketEmails) console.log('Ticket emails are OFF (SEND_TICKET_EMAILS=0). Buyers see their tickets in the app and at their ticket link.');
  if (!mailer.enabled) console.warn('Note: RESEND_API_KEY and MAIL_FROM are not both set, so no email is sent (ticket emails, verification codes, password resets, alerts, announcements). ' + (config.isProd ? 'Set both in production.' : 'Codes are printed here instead.'));
  else if (!/@/.test(config.mailFrom)) console.warn('Note: MAIL_FROM should look like  Swipe <tickets@your-verified-domain.com>');
  if (paystack.enabled && !config.paystackPassFees) console.warn('Note: PAYSTACK_PASS_FEES is not set. If you switch on "Pass fees to customers" in the Paystack dashboard (Settings > Preferences), also set PAYSTACK_PASS_FEES=1 so checkout shows buyers the fee up front.');
  if (!paystack.enabled && !interswitch.enabled) console.warn('Note: no payment gateway is set up (PAYSTACK_SECRET_KEY, or INTERSWITCH_MERCHANT_CODE + INTERSWITCH_PAY_ITEM_ID). Free tickets work; paid checkout is disabled.');
  else {
    if (!paystack.enabled) console.warn('Note: PAYSTACK_SECRET_KEY is not set, so Paystack is hidden at checkout. Bank-account name checks for payouts also need it.');
    if (!interswitch.enabled) console.warn('Note: INTERSWITCH_MERCHANT_CODE / INTERSWITCH_PAY_ITEM_ID are not set, so Interswitch is hidden at checkout.');
    else {
      if (interswitch.mode === 'TEST' && config.isProd) console.warn('WARNING: Interswitch is in TEST mode while NODE_ENV=production. Set INTERSWITCH_MODE=LIVE with your live merchant code.');
      if (!config.interswitch.webhookSecret) console.warn('Note: INTERSWITCH_WEBHOOK_SECRET is not set. Buyers who close the tab right after paying will only get tickets when they come back to the site.');
      if (!interswitch.canRefund) console.warn('Note: Interswitch refunds are recorded for an admin to send from Quickteller Business (set INTERSWITCH_CLIENT_ID/SECRET and INTERSWITCH_REFUND_URL to automate).');
    }
  }
  if (!google.enabled) console.warn('Note: GOOGLE_CLIENT_ID is not set. Google sign-in is hidden.');

  const built = buildApp({ config, cols: conn.cols, paystack, interswitch, google, mailer });
  // A forgotten .catch() somewhere must never take the whole payment server down: log it and keep serving.
  if (!process.listenerCount('unhandledRejection')) process.on('unhandledRejection', e => console.error('Unhandled rejection:', e && e.stack || e));
  const server = http.createServer(built.handler);
  server.headersTimeout = 15000; server.requestTimeout = 30000; server.keepAliveTimeout = 5000; server.maxHeadersCount = 60;
  server.maxRequestsPerSocket = 500; server.timeout = 60000; // slow or endless connections are closed
  await new Promise(res => server.listen(config.port, res));
  const port = server.address().port;
  let demo = null;
  if (conn.kind === 'memory' && overrides.seed !== false) demo = await require('./lib/seed').seed(conn.cols, { vault: built.vault });
  console.log(`Swipe API running at http://localhost:${port} (${conn.kind} database)${config.frontendDist ? ', serving the website from ' + config.frontendDist : ''}`);
  if (demo) console.log(`Demo logins (password for all: ${demo.password}):\n  organiser (Verified, tier 2): ${demo.organiser}\n  starter organiser (tier 1, KYC pending): ${demo.starter}\n  platform admin: ${demo.admin}`);
  const close = async () => { built.stop(); await new Promise(r => server.close(r)); await conn.close(); };
  return { server, port, close, cols: conn.cols, core: built.core, mailer, app: built.app };
}

module.exports = { start, buildConfig };

if (require.main === module) {
  loadEnv();
  if (process.argv.includes('--memory')) process.env.MEMORY_DB = '1'; // try the app with no database
  start().then(({ close }) => {
    const bye = () => close().finally(() => process.exit(0));
    process.on('SIGTERM', bye); process.on('SIGINT', bye);
  }).catch(e => { console.error('Failed to start:', e.message); process.exit(1); });
  process.on('unhandledRejection', e => console.error('Unhandled rejection:', e && e.stack || e));
}
