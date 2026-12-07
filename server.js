const http = require('http');
const { loadEnv } = require('./lib/env');
const { connect } = require('./lib/db');
const { buildApp } = require('./lib/app');
const { createPaystack } = require('./lib/paystack');
const { createGoogle } = require('./lib/google');

function buildConfig(env) {
  const isProd = env.NODE_ENV === 'production';
  return {
    isProd,
    port: Number(env.PORT) || 3000,
    memory: env.MEMORY_DB === '1',
    mongoUri: env.MONGODB_URI || '',
    dbName: env.MONGODB_DB || 'swipe',
    appUrl: (env.APP_URL || '').replace(/\/+$/, ''),
    trustProxy: env.TRUST_PROXY === '1',
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    paystackSecret: env.PAYSTACK_SECRET_KEY || '',
    dataKey: env.DATA_KEY || '',
    adminEmails: String(env.ADMIN_EMAILS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
  };
}

async function start(overrides = {}) {
  const config = { ...buildConfig(overrides.env || process.env), ...(overrides.config || {}) };
  if (config.isProd) {
    const problems = [];
    if (config.memory) problems.push('MEMORY_DB must be off in production');
    if (!config.memory && !config.mongoUri) problems.push('MONGODB_URI is required');
    if (!/^https:\/\//.test(config.appUrl)) problems.push('APP_URL must be your public https:// address');
    if (!config.dataKey) problems.push('DATA_KEY is required (32 random bytes as hex). Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
    if (problems.length) { console.error('Refusing to start:\n - ' + problems.join('\n - ')); process.exit(1); }
    if (!config.trustProxy) console.warn('WARNING: TRUST_PROXY is not set. On Render, Railway or Fly set TRUST_PROXY=1 so rate limits see real client IPs.');
  }
  if (!config.memory && !config.mongoUri && !overrides.db) { console.error('Set MONGODB_URI in .env (or MEMORY_DB=1 to try the app without a database).'); process.exit(1); }

  if (!config.dataKey) {
    config.dataKey = require('./lib/vault').generateKey();
    console.warn('Note: DATA_KEY is not set, so a temporary key is used. ID and bank details saved now will be unreadable after a restart. Set DATA_KEY in .env.');
  }
  const conn = overrides.db || await connect({ uri: config.mongoUri, dbName: config.dbName, memory: config.memory });
  const paystack = overrides.paystack || createPaystack({ secret: config.paystackSecret });
  const google = overrides.google || createGoogle({ clientId: config.googleClientId });
  if (!paystack.enabled) console.warn('Note: PAYSTACK_SECRET_KEY is not set. Free tickets work; paid checkout is disabled.');
  if (!google.enabled) console.warn('Note: GOOGLE_CLIENT_ID is not set. Google sign-in is hidden.');

  const built = buildApp({ config, cols: conn.cols, paystack, google });
  const server = http.createServer(built.handler);
  server.headersTimeout = 15000; server.requestTimeout = 30000; server.keepAliveTimeout = 5000; server.maxHeadersCount = 60;
  await new Promise(res => server.listen(config.port, res));
  const port = server.address().port;
  let demo = null;
  if (conn.kind === 'memory' && overrides.seed !== false) demo = await require('./lib/seed').seed(conn.cols, { vault: built.vault });
  console.log(`Swipe running at ${config.appUrl || 'http://localhost:' + port} (${conn.kind} database)`);
  if (demo) console.log(`Demo logins (password for all: ${demo.password}):\n  organiser (Verified, tier 2): ${demo.organiser}\n  starter organiser (tier 1, KYC pending): ${demo.starter}\n  platform admin: ${demo.admin}`);
  const close = async () => { built.stop(); await new Promise(r => server.close(r)); await conn.close(); };
  return { server, port, close, cols: conn.cols, core: built.core };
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
