// One-time email codes (6 digits). Used to verify an email address and to reset a password.
// Only a keyed hash of the code is stored. A code lives 10 minutes, allows 5 wrong guesses, and works once.
const crypto = require('crypto');
const { rid, safeEqual } = require('./security');

const TTL_MS = 10 * 60000, MAX_ATTEMPTS = 5, RESEND_GAP_MS = 45000;

function createOtp({ cols, secret }) {
  const P = { projection: { _id: 0 } };
  const hash = (id, email, purpose, code) => crypto.createHmac('sha256', String(secret)).update(`${id}|${purpose}|${email}|${code}`).digest('hex');

  // Returns { code } or { wait: seconds } when a code was sent very recently.
  async function issue({ email, purpose, userId }) {
    const now = Date.now();
    const last = await cols.otps.findOne({ email, purpose, usedAt: null }, { ...P, sort: { createdAt: -1 } });
    if (last && now - new Date(last.createdAt).getTime() < RESEND_GAP_MS) return { wait: Math.ceil((RESEND_GAP_MS - (now - new Date(last.createdAt).getTime())) / 1000) };
    await cols.otps.updateMany({ email, purpose, usedAt: null }, { $set: { usedAt: new Date(now) } }); // older codes stop working
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0'), id = rid(8);
    await cols.otps.insertOne({ id, email, purpose, userId: userId || null, codeHash: hash(id, email, purpose, code), attempts: 0, usedAt: null, createdAt: new Date(now), expiresAt: new Date(now + TTL_MS) });
    return { code, ttlMinutes: TTL_MS / 60000 };
  }

  // true when the code is right (and burns it). false for wrong, expired, used or too many guesses.
  async function check({ email, purpose, code }) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) return false;
    const live = await cols.otps.findOne({ email, purpose, usedAt: null, expiresAt: { $gt: new Date() } }, { ...P, sort: { createdAt: -1 } });
    if (!live) return false;
    const tried = await cols.otps.findOneAndUpdate({ id: live.id, usedAt: null, attempts: { $lt: MAX_ATTEMPTS } }, { $inc: { attempts: 1 } }, { returnDocument: 'after', ...P });
    if (!tried) return false;
    if (!safeEqual(hash(live.id, email, purpose, code.trim()), live.codeHash)) return false;
    const burned = await cols.otps.findOneAndUpdate({ id: live.id, usedAt: null }, { $set: { usedAt: new Date() } }, { returnDocument: 'before', ...P });
    return !!burned;
  }
  return { issue, check, TTL_MS };
}
module.exports = { createOtp };
