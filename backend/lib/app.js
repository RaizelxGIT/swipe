// Wires config, database, integrations and routes into one request handler.
const path = require('path');
const { Router, createHandler } = require('./http');
const { HttpError } = require('./errors');
const { RateLimiter, parseCookies } = require('./security');
const { createCore } = require('./core');
const { createRefunds } = require('./refunds');
const { createVault } = require('./vault');
const { createGateways } = require('./gateways');
const { createMailer } = require('./mailer');
const { createNotifier } = require('./notify');
const { createOtp } = require('./otp');
const { createBroadcasts } = require('./broadcast');
const { createFinance } = require('./finance');
const { createPlatform } = require('./platform');

function buildApp({ config, cols, paystack, interswitch, google, mailer: injectedMailer }) {
  const router = new Router();
  const limiter = new RateLimiter();
  const gateways = createGateways({ paystack, interswitch });
  const mailer = injectedMailer || createMailer({ apiKey: config.resendKey, from: config.mailFrom, replyTo: config.mailReplyTo, isProd: config.isProd });
  const notify = createNotifier({ cols, mailer, config });
  const core = createCore({ cols, gateways, config, notify });
  const refunds = createRefunds({ cols, gateways, core, notify });
  const otp = createOtp({ cols, secret: config.dataKey });
  const finance = createFinance({ cols, gateways, config, notify });
  const platform = createPlatform({ cols });
  const broadcasts = createBroadcasts({ cols, mailer, config, secret: config.dataKey });
  const vault = createVault(config.dataKey);
  const isSecure = req => config.isProd || !!req.socket.encrypted || (config.trustProxy && req.headers['x-forwarded-proto'] === 'https');
  const app = {
    config, cols, core, router, limiter, paystack, interswitch, gateways, google, refunds, vault, mailer, notify, otp, broadcasts, finance, platform,
    cookieName: secure => (secure ? '__Host-sid' : 'sid'),
    tokenFrom(req) { const c = parseCookies(req.headers.cookie); return c['__Host-sid'] || c.sid || null; },
    // Public address of the website (front end). Used for Paystack's return URL and share links.
    origin(ctx) { return config.appUrl || `${ctx.secure ? 'https' : 'http'}://${ctx.req.headers.host}`; },
    // Public address of the API, for gateways that send the customer's browser back to us with a POST (Interswitch).
    // Same as the website unless API_URL is set (website and API on different domains).
    apiOrigin(ctx) { return config.apiUrl || this.origin(ctx); },
    limit(ctx, bucket, max, windowMs, key) {
      const r = limiter.hit(`${bucket}:${key ?? ctx.ip}`, max * (config.limitScale || 1), windowMs);
      if (!r.ok) throw new HttpError(429, 'Too many attempts. Please wait a bit and try again.', { retryAfter: r.retryAfter });
    }
  };
  require('../routes/auth')(app);
  require('../routes/public')(app);
  require('../routes/orders')(app);
  require('../routes/host')(app);
  require('../routes/account')(app);
  require('../routes/debt')(app);
  require('../routes/presets')(app);
  require('../routes/admin')(app);
  const handler = createHandler({
    router, publicDir: config.frontendDist || null, corsOrigins: new Set(config.corsOrigins || []), sameSite: config.cookieSameSite === 'none' ? 'None' : 'Lax', trustProxy: config.trustProxy, isSecure, limiter, globalLimit: 600 * (config.limitScale || 1),
    resolveUser: ctx => core.userFromToken(app.tokenFrom(ctx.req))
  });
  const sweeper = setInterval(() => { core.sweepHolds().catch(e => console.error('hold sweep failed', e.message)); refunds.sweep().catch(e => console.error('refund sweep failed', e.message)); broadcasts.markStale().catch(() => {}); finance.sweepPending().catch(() => {}); }, 60000);
  sweeper.unref();
  return { handler, core, app, refunds, vault, stop: () => { clearInterval(sweeper); limiter.stop(); } };
}
module.exports = { buildApp };
