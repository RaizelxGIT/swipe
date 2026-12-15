const { createMemoryDb } = require('./memdb');
const COLLECTIONS = ['users', 'sessions', 'events', 'tiers', 'orders', 'tickets', 'images', 'ledger', 'refunds', 'payouts', 'kyc', 'kycFiles', 'kycChallenges', 'payoutAccounts', 'audit', 'otps', 'broadcasts', 'debtPayments', 'searchPresets', 'platformClaims', 'legalAcceptances'];

async function ensureIndexes(cols) {
  await Promise.all([
    cols.users.createIndex({ email: 1 }, { unique: true }),
    cols.users.createIndex({ id: 1 }, { unique: true }),
    cols.sessions.createIndex({ tokenHash: 1 }, { unique: true }),
    cols.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    cols.events.createIndex({ id: 1 }, { unique: true }),
    cols.events.createIndex({ status: 1, endsAt: 1 }),
    cols.events.createIndex({ hostId: 1, createdAt: -1 }),
    cols.tiers.createIndex({ id: 1 }, { unique: true }),
    cols.tiers.createIndex({ eventId: 1 }),
    cols.orders.createIndex({ ref: 1 }, { unique: true }),
    cols.orders.createIndex({ status: 1, holdUntil: 1 }),
    cols.orders.createIndex({ hostId: 1, status: 1 }),
    cols.tickets.createIndex({ code: 1 }, { unique: true }),
    cols.tickets.createIndex({ eventId: 1 }),
    cols.tickets.createIndex({ orderRef: 1 }),
    cols.images.createIndex({ id: 1 }, { unique: true }),
    cols.ledger.createIndex({ key: 1 }, { unique: true }),
    cols.ledger.createIndex({ hostId: 1 }),
    cols.refunds.createIndex({ ref: 1 }, { unique: true }),
    cols.refunds.createIndex({ eventId: 1 }),
    cols.refunds.createIndex({ hostId: 1 }),
    cols.payouts.createIndex({ id: 1 }, { unique: true }),
    cols.payouts.createIndex({ hostId: 1, status: 1 }),
    cols.kyc.createIndex({ userId: 1 }, { unique: true }),
    cols.kycFiles.createIndex({ id: 1 }, { unique: true }),
    cols.kycChallenges.createIndex({ id: 1 }, { unique: true }),
    cols.kycChallenges.createIndex({ userId: 1, createdAt: -1 }),
    cols.kycChallenges.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 86400 }),
    cols.payoutAccounts.createIndex({ userId: 1 }, { unique: true }),
    cols.audit.createIndex({ at: -1 }),
    cols.otps.createIndex({ id: 1 }, { unique: true }),
    cols.otps.createIndex({ email: 1, purpose: 1 }),
    cols.otps.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 3600 }),
    cols.broadcasts.createIndex({ id: 1 }, { unique: true }),
    cols.debtPayments.createIndex({ ref: 1 }, { unique: true }),
    cols.platformClaims.createIndex({ id: 1 }, { unique: true }),
    cols.legalAcceptances.createIndex({ userId: 1, at: -1 }),
    cols.searchPresets.createIndex({ userId: 1, id: 1 }, { unique: true }),
    cols.debtPayments.createIndex({ hostId: 1, createdAt: -1 }),
    cols.tickets.createIndex({ buyerId: 1 }),
    cols.tickets.createIndex({ email: 1 })
  ]);
}

async function connect({ uri, dbName, memory }) {
  if (memory) {
    const db = createMemoryDb();
    const cols = Object.fromEntries(COLLECTIONS.map(n => [n, db[n]]));
    await ensureIndexes(cols);
    return { cols, close: async () => {}, kind: 'memory' };
  }
  const { MongoClient } = require('mongodb');
  const open = async () => {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000, maxPoolSize: 20 });
    await client.connect();
    return client;
  };
  let client;
  try { client = await open(); }
  catch (e) {
    // "querySrv ECONNREFUSED" means this network's DNS refuses the SRV lookup Atlas needs. Retry with public DNS.
    if (uri.startsWith('mongodb+srv://') && /querySrv|ENOTFOUND|ECONNREFUSED|ETIMEOUT|ESERVFAIL/.test(String(e.message))) {
      require('dns').setServers(['8.8.8.8', '1.1.1.1']);
      client = await open();
    } else throw e;
  }
  const db = client.db(dbName);
  const cols = Object.fromEntries(COLLECTIONS.map(n => [n, db.collection(n)]));
  await ensureIndexes(cols);
  return { cols, close: () => client.close(), kind: 'mongodb' };
}
module.exports = { connect };
