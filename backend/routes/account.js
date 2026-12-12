// Organiser account: tier and progress, identity (KYC), payout bank account, balance and payout requests.
const { HttpError } = require('../lib/errors');
const { str, int, oneOf } = require('../lib/validate');
const crypto = require('crypto');
const { rid } = require('../lib/security');
const { parseImageDataUrl } = require('../lib/images');
const { TIERS, tierById, publicTier, metricsFor, earnedTier, progressTo } = require('../lib/tiers');
const { computeBalance } = require('../lib/ledger');

const MIN_PAYOUT = 1000;
// Active liveness: the server picks a random sequence per attempt, the camera screen asks the person to do each action,
// and the page sends back one small photo per completed action plus the selfie. Admins review those photos next to the ID.
const LIVENESS_ACTIONS = ['turn_left', 'turn_right', 'blink', 'open_mouth'];
const LIVENESS_STEPS = 3, CHALLENGE_TTL_MS = 10 * 60000, STEP_MIN_GAP_MS = 500, FIRST_STEP_MIN_MS = 1200, SESSION_MAX_MS = 5 * 60000;
const FRAME_MAX_BYTES = 150 * 1024;
const shuffled = a => { const x = [...a]; for (let i = x.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [x[i], x[j]] = [x[j], x[i]]; } return x; };
const ID_TYPES = ['nin', 'passport', 'drivers_license', 'voters_card'];
const norm = s => String(s).toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter(Boolean);
// Loose name match: at least two name parts in common (order and middle names don't matter).
const namesMatch = (a, b) => { const x = new Set(norm(a)), y = norm(b); return y.filter(w => x.has(w)).length >= Math.min(2, x.size, y.length); };

module.exports = function accountRoutes(app) {
  const { router, cols, core, limit, paystack, vault } = app;
  const P = core.P;
  const auth = ctx => { if (!ctx.user) throw new HttpError(401, 'Please log in'); };
  const naira = k => Math.round(k) / 100;

  async function accountSnapshot(userId) {
    const u = await cols.users.findOne({ id: userId }, P);
    const [kyc, events, tickets] = await Promise.all([
      cols.kyc.findOne({ userId }, P),
      cols.events.find({ hostId: userId }, P).toArray(),
      cols.tickets.find({ hostId: userId }, { projection: { _id: 0, eventId: 1, refundState: 1 } }).toArray()
    ]);
    const m = metricsFor({ events, tickets });
    const approved = !!kyc && kyc.status === 'approved';
    let tierNo = u.tier || 1, promotedTo = null;
    if (!u.tierPinned) {
      const earned = earnedTier(m, approved);
      if (earned > tierNo) { await cols.users.updateOne({ id: userId }, { $set: { tier: earned } }); app.notify.tierChanged(userId, { from: tierNo, to: earned }); tierNo = earned; promotedTo = earned; }
    }
    return { u, kyc, events, m, approved, tierNo, promotedTo };
  }

  router.get('/api/host/account', auth, async ctx => {
    const s = await accountSnapshot(ctx.user.id);
    const pa = await cols.payoutAccounts.findOne({ userId: ctx.user.id }, P);
    const live = s.events.filter(e => e.status === 'published' && e.endsAt >= new Date()).length;
    return {
      user: core.publicUser({ ...s.u, tier: s.tierNo }),
      tier: publicTier(tierById(s.tierNo)), tiers: Object.values(TIERS).map(publicTier),
      usage: { liveEvents: live },
      metrics: { successful: s.m.successful, cancelRate: Math.round(s.m.cancelRate * 100) },
      progress: progressTo(s.tierNo + 1, s.m, s.approved),
      pinned: !!s.u.tierPinned, promotedTo: s.promotedTo,
      kyc: s.kyc ? { status: s.kyc.status, submittedAt: s.kyc.submittedAt, reviewedAt: s.kyc.reviewedAt || null, rejectionReason: s.kyc.status === 'rejected' ? s.kyc.rejectionReason : null, legalName: s.kyc.legalName } : null,
      kycAvailable: vault.enabled,
      payoutAccount: pa ? { bankName: pa.bankName, last4: pa.last4, accountName: pa.accountName, lockedUntil: pa.lockedUntil && pa.lockedUntil > new Date() ? pa.lockedUntil : null } : null
    };
  });

  /* ----- identity verification ----- */
  // Step 1 of the selfie check: a fresh random sequence of actions, different from the person's last attempt.
  router.post('/api/host/kyc/challenge', auth, async ctx => {
    limit(ctx, 'kyc-challenge', 20, 3600000, ctx.user.id);
    if (!vault.enabled) throw new HttpError(503, 'Identity verification is not set up on this server yet.');
    const existing = await cols.kyc.findOne({ userId: ctx.user.id }, P);
    if (existing && (existing.status === 'pending' || existing.status === 'approved')) throw new HttpError(409, existing.status === 'approved' ? 'You are already verified.' : 'Your verification is already being reviewed.');
    const last = await cols.kycChallenges.find({ userId: ctx.user.id }, P).sort({ createdAt: -1 }).limit(1).toArray();
    let steps, tries = 0;
    do { steps = shuffled(LIVENESS_ACTIONS).slice(0, LIVENESS_STEPS); tries++; } while (last[0] && last[0].steps.join() === steps.join() && tries < 20);
    const now = new Date(), id = rid(12);
    await cols.kycChallenges.insertOne({ id, userId: ctx.user.id, steps, createdAt: now, expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS), usedAt: null });
    return { challengeId: id, steps, expiresInSeconds: CHALLENGE_TTL_MS / 1000 };
  });

  // Checks the evidence against the challenge we issued (right actions, right order, plausible timing, real images).
  // This stops replays and hand-edited requests; it cannot prove a live face by itself, which is why admins see the frames too.
  function readLiveness(b) {
    const lv = b.liveness;
    if (!lv || typeof lv !== 'object' || typeof lv.challengeId !== 'string' || !Array.isArray(lv.steps)) throw new HttpError(400, 'Do the selfie check before submitting.');
    if (lv.steps.length !== LIVENESS_STEPS) throw new HttpError(400, 'The selfie check was incomplete. Try it again.');
    if (typeof b.selfie !== 'string') throw new HttpError(400, 'Take your selfie before submitting.');
    const selfie = parseImageDataUrl(b.selfie);
    const steps = lv.steps.map(x => {
      if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !Number.isFinite(x.ms)) throw new HttpError(400, 'The selfie check was incomplete. Try it again.');
      return { id: x.id, ms: Math.round(x.ms), img: parseImageDataUrl(x.frame, { maxBytes: FRAME_MAX_BYTES }) };
    });
    return { challengeId: lv.challengeId, selfie, steps };
  }
  async function consumeChallenge(userId, lv, now) {
    const ch = await cols.kycChallenges.findOneAndUpdate({ id: lv.challengeId, userId, usedAt: null, expiresAt: { $gt: now } }, { $set: { usedAt: now } }, { returnDocument: 'before', ...P });
    if (!ch) throw new HttpError(400, 'That selfie check expired or was already used. Start it again.');
    const bad = () => { throw new HttpError(400, 'The selfie check didn’t match what we asked for. Start it again.'); };
    if (lv.steps.map(x => x.id).join() !== ch.steps.join()) bad();
    let prev = 0;
    for (const [i, x] of lv.steps.entries()) {
      if (x.ms < (i === 0 ? FIRST_STEP_MIN_MS : prev + STEP_MIN_GAP_MS) || x.ms > SESSION_MAX_MS) bad();
      prev = x.ms;
    }
    if (now.getTime() - new Date(ch.createdAt).getTime() < prev - 1500) bad(); // the camera session can't have lasted longer than the time since we issued the challenge
    return ch;
  }

  router.post('/api/host/kyc', { bodyLimit: 3.4 * 1024 * 1024 }, auth, async ctx => {
    limit(ctx, 'kyc', 6, 86400000, ctx.user.id);
    if (!vault.enabled) throw new HttpError(503, 'Identity verification is not set up on this server yet.');
    const existing = await cols.kyc.findOne({ userId: ctx.user.id }, P);
    if (existing && (existing.status === 'pending' || existing.status === 'approved')) throw new HttpError(409, existing.status === 'approved' ? 'You are already verified.' : 'Your verification is already being reviewed.');
    const b = ctx.body;
    const legalName = str(b.legalName, { min: 4, max: 100, name: 'Full legal name' });
    const dob = str(b.dob, { max: 10, name: 'Date of birth' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(Date.parse(dob))) throw new HttpError(400, 'Enter your date of birth');
    const age = (Date.now() - Date.parse(dob)) / (365.25 * 86400000);
    if (age < 18) throw new HttpError(400, 'Organisers must be 18 or older.');
    if (age > 110) throw new HttpError(400, 'Enter a valid date of birth');
    const phone = str(b.phone, { name: 'Phone number', max: 20 }).replace(/[\s-]/g, '');
    if (!/^\+?\d{10,15}$/.test(phone)) throw new HttpError(400, 'Enter a valid phone number');
    const idType = oneOf(b.idType, ID_TYPES, 'ID type');
    const idNumber = str(b.idNumber, { min: 5, max: 30, name: 'ID number' }).toUpperCase();
    if (!/^[A-Z0-9-]+$/.test(idNumber)) throw new HttpError(400, 'Enter a valid ID number');
    const address = { line: str(b.addressLine, { min: 5, max: 160, name: 'Address' }), city: str(b.city, { min: 2, max: 60, name: 'City' }), state: str(b.state, { min: 2, max: 60, name: 'State' }) };
    const { mime, buf } = parseImageDataUrl(b.idImage);
    const live = readLiveness(b);
    const pa = await cols.payoutAccounts.findOne({ userId: ctx.user.id }, P);
    const now = new Date();
    const ch = await consumeChallenge(ctx.user.id, live, now);
    const save = async (img) => { const id = rid(12); await cols.kycFiles.insertOne({ id, userId: ctx.user.id, mime: img.mime, data: img.buf, createdAt: now }); return id; };
    const fileId = await save({ mime, buf });
    const selfieFileId = await save(live.selfie);
    const liveness = { challengeId: ch.id, issuedAt: ch.createdAt, steps: [] };
    for (const x of live.steps) liveness.steps.push({ id: x.id, ms: x.ms, fileId: await save(x.img) });
    const doc = { userId: ctx.user.id, status: 'pending', legalName, dob, phone, address, idType, idNumberEnc: vault.encrypt(idNumber), idLast4: idNumber.slice(-4), fileId, selfieFileId, liveness, nameMatch: pa ? namesMatch(legalName, pa.accountName) : null, submittedAt: now, reviewedAt: null, reviewedBy: null, rejectionReason: null };
    if (existing) {
      const old = [existing.fileId, existing.selfieFileId, ...((existing.liveness && existing.liveness.steps) || []).map(x => x.fileId)].filter(Boolean);
      for (const id of old) await cols.kycFiles.deleteOne({ id });
      await cols.kyc.updateOne({ userId: ctx.user.id }, { $set: doc });
    } else await cols.kyc.insertOne({ ...doc });
    ctx.json(201, { status: 'pending' });
  });

  /* ----- payout bank account ----- */
  router.get('/api/host/banks', auth, async () => {
    try { return { banks: await paystack.listBanks() }; } catch { return { banks: [] }; }
  });
  router.post('/api/host/payout-account', auth, async ctx => {
    limit(ctx, 'payout-acct', 10, 86400000, ctx.user.id);
    if (!vault.enabled) throw new HttpError(503, 'Payout accounts are not set up on this server yet.');
    const bankCode = str(ctx.body.bankCode, { max: 10, name: 'Bank' });
    const accountNumber = str(ctx.body.accountNumber, { max: 10, name: 'Account number' });
    if (!/^\d{10}$/.test(accountNumber)) throw new HttpError(400, 'Account numbers have 10 digits');
    if (!/^[A-Za-z0-9]{2,10}$/.test(bankCode)) throw new HttpError(400, 'Choose your bank');
    const { accountName } = await paystack.resolveAccount(accountNumber, bankCode);
    let bankName = bankCode;
    try { bankName = (await paystack.listBanks()).find(b => b.code === bankCode)?.name || bankCode; } catch { /* keep the code */ }
    const existing = await cols.payoutAccounts.findOne({ userId: ctx.user.id }, P);
    const doc = { userId: ctx.user.id, bankCode, bankName, accountNumberEnc: vault.encrypt(accountNumber), last4: accountNumber.slice(-4), accountName, updatedAt: new Date(), lockedUntil: null };
    // Changing where money goes is the classic account-takeover move, so payouts pause for 24 hours after a change.
    if (existing && existing.last4 + existing.bankCode !== doc.last4 + doc.bankCode) doc.lockedUntil = new Date(Date.now() + 86400000);
    else if (existing) doc.lockedUntil = existing.lockedUntil || null;
    if (existing) await cols.payoutAccounts.updateOne({ userId: ctx.user.id }, { $set: doc }); else await cols.payoutAccounts.insertOne({ ...doc, createdAt: new Date() });
    const k = await cols.kyc.findOne({ userId: ctx.user.id }, P);
    if (k) await cols.kyc.updateOne({ userId: ctx.user.id }, { $set: { nameMatch: namesMatch(k.legalName, accountName) } });
    return { bankName, last4: doc.last4, accountName, lockedUntil: doc.lockedUntil };
  });

  /* ----- money ----- */
  async function balanceFor(ctx) {
    const [events, entries, payouts] = await Promise.all([cols.events.find({ hostId: ctx.user.id }, P).toArray(), cols.ledger.find({ hostId: ctx.user.id }, P).toArray(), cols.payouts.find({ hostId: ctx.user.id }, P).sort({ createdAt: -1 }).toArray()]);
    const u = await cols.users.findOne({ id: ctx.user.id }, P);
    return { bal: computeBalance({ events, entries, payouts, tier: tierById(u.tier || 1) }), payouts, tier: tierById(u.tier || 1) };
  }
  router.get('/api/host/finance', auth, async ctx => {
    const { bal, payouts, tier } = await balanceFor(ctx);
    const pa = await cols.payoutAccounts.findOne({ userId: ctx.user.id }, P);
    return {
      tier: publicTier(tier), minPayout: MIN_PAYOUT,
      balance: { available: naira(bal.available), locked: naira(bal.locked), paidOut: naira(bal.paidOut), requested: naira(bal.requested), earned: naira(bal.earned), debt: naira(bal.debt) },
      events: bal.perEvent.map(e => ({ eventId: e.eventId, title: e.title, status: e.status, net: naira(e.net), released: naira(e.released), locked: naira(e.locked), note: e.note })),
      payouts: payouts.map(p => ({ id: p.id, amount: naira(p.amountKobo), status: p.status, createdAt: p.createdAt, paidAt: p.paidAt || null, reference: p.reference || null, rejectionReason: p.rejectionReason || null })),
      payoutAccount: pa ? { bankName: pa.bankName, last4: pa.last4, accountName: pa.accountName, lockedUntil: pa.lockedUntil && pa.lockedUntil > new Date() ? pa.lockedUntil : null } : null
    };
  });
  router.post('/api/host/payouts', auth, async ctx => {
    limit(ctx, 'payout', 10, 3600000, ctx.user.id);
    const amount = int(ctx.body.amount, { min: MIN_PAYOUT, max: 50000000, name: 'Amount' });
    const pa = await cols.payoutAccounts.findOne({ userId: ctx.user.id }, P);
    if (!pa) throw new HttpError(400, 'Add your payout bank account first.');
    if (pa.lockedUntil && pa.lockedUntil > new Date()) throw new HttpError(403, 'Payouts are paused for 24 hours after you change your bank account.');
    const { bal } = await balanceFor(ctx);
    if (amount * 100 > bal.available) throw new HttpError(409, `You can withdraw up to ₦${naira(Math.max(0, bal.available)).toLocaleString('en-NG')} right now.`);
    const payout = { id: rid(8), hostId: ctx.user.id, amountKobo: amount * 100, status: 'requested', bank: { bankName: pa.bankName, last4: pa.last4, accountName: pa.accountName, accountNumberEnc: pa.accountNumberEnc }, createdAt: new Date() };
    await cols.payouts.insertOne({ ...payout });
    // Optimistic double-spend guard: if two requests raced, the loser backs out.
    const after = (await balanceFor(ctx)).bal;
    if (after.available < 0) { await cols.payouts.deleteOne({ id: payout.id }); throw new HttpError(409, 'Your balance changed. Try again.'); }
    ctx.json(201, { id: payout.id, status: 'requested' });
  });
};
