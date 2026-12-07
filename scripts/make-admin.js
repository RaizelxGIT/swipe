// Usage: node scripts/make-admin.js you@example.com
// Grants platform-admin rights. Needs access to your database, which is what makes it safe: nobody can sign up their way into admin.
const { loadEnv } = require('../lib/env');
loadEnv();
const { connect } = require('../lib/db');
(async () => {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  if (!email) { console.error('Usage: node scripts/make-admin.js you@example.com'); process.exit(1); }
  if (!process.env.MONGODB_URI) { console.error('Set MONGODB_URI in .env first.'); process.exit(1); }
  const { cols, close } = await connect({ uri: process.env.MONGODB_URI, dbName: process.env.MONGODB_DB || 'swipe' });
  const r = await cols.users.updateOne({ email }, { $set: { role: 'admin' } });
  console.log(r.matchedCount ? `${email} is now an admin.` : `No account with email ${email}. Sign up first, then run this again.`);
  await close();
})().catch(e => { console.error(e.message); process.exit(1); });
