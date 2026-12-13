// Demo data for MEMORY_DB mode (try the app with no database). Never runs against MongoDB.
const { rid, hashPassword } = require('./security');
const { estimateFeeKobo } = require('./fees');

const PASSWORD = 'swipe-demo-2026';
const DEMO = { password: PASSWORD, organiser: 'demo@swipe.test', starter: 'starter@swipe.test', admin: 'admin@swipe.test' };
// Stand-in ID photo for the pending KYC example (a tiny valid PNG padded past the minimum size)
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' + 'A'.repeat(140), 'base64');

async function seed(cols, { vault } = {}) {
  const now = Date.now(), day = 86400000;
  const at = (d, h, m = 0) => { const x = new Date(now + d * day); x.setUTCHours(h, m, 0, 0); return x; };
  const passwordHash = await hashPassword(PASSWORD, { N: 4096 }); // cheap hash: demo data only
  const mkUser = (name, email, extra = {}) => ({ id: rid(8), name, email, passwordHash, googleId: null, tier: 1, role: 'user', emailVerified: true, createdAt: new Date(now - 40 * day), lastLoginAt: new Date(), ...extra });
  const org = mkUser('Demo Organiser', DEMO.organiser, { tier: 2 });
  const starter = mkUser('Starter Organiser', DEMO.starter);
  const admin = mkUser('Platform Admin', DEMO.admin, { role: 'admin' });
  for (const u of [org, starter, admin]) await cols.users.insertOne(u);

  async function makeEvent(host, e) {
    const id = rid(6), start = at(e.d, e.h);
    await cols.events.insertOne({ id, hostId: host.id, title: e.title, description: e.desc || '', category: e.category, venue: e.venue, address: '', city: e.city, cityKey: e.city.toLowerCase(), startsAt: start, endsAt: new Date(start.getTime() + 5 * 3600000), imageId: null, status: 'published', refund: e.refund || { enabled: false, cutoffHours: null }, minPrice: Math.min(...e.tiers.map(t => t[1])), views: e.views || 60, createdAt: new Date(now - Math.max(14, -e.d + 7) * day), updatedAt: new Date() });
    for (const [j, t] of e.tiers.entries()) {
      const tid = rid(6), sold = t[4] ?? 0;
      await cols.tiers.insertOne({ id: tid, eventId: id, hostId: host.id, name: t[0], description: t[3] || '', price: t[1], capacity: t[2], sold, position: j, createdAt: new Date() });
      let left = sold, n = 0;
      while (left > 0) {
        const q = Math.min(left, 1 + (n % 4)), ref = 'SW-' + rid(12), spread = e.d < 0 ? 12 + (-e.d) : 14;
        const paidAt = new Date(now - (((n * 3 + j) % spread) + (e.d < 0 ? -e.d : 0)) * day - (n % 9) * 3600000);
        const amountKobo = t[1] * q * 100, feeKobo = estimateFeeKobo(amountKobo);
        await cols.orders.insertOne({ ref, eventId: id, tierId: tid, hostId: host.id, quantity: q, unitPrice: t[1], amountKobo, feeKobo, swipeFeeKobo: Math.round(amountKobo * 0.05), swipeFeePct: 5, name: `Guest ${n + 1}`, email: `guest${n + 1}@example.com`, status: 'paid', holdUntil: paidAt, createdAt: paidAt, paidAt });
        await cols.tickets.insertMany(Array.from({ length: q }, () => ({ code: 'SWP-' + rid(8).toUpperCase(), eventId: id, tierId: tid, hostId: host.id, orderRef: ref, name: `Guest ${n + 1}`, email: `guest${n + 1}@example.com`, createdAt: paidAt, usedAt: e.d < 0 ? paidAt : null, refundState: null })));
        if (amountKobo > 0) await cols.ledger.insertOne({ key: 'sale:' + ref, hostId: host.id, eventId: id, orderRef: ref, type: 'sale', amountKobo: amountKobo - feeKobo, feeKobo, createdAt: paidAt });
        if (amountKobo > 0) await cols.ledger.insertOne({ key: 'fee:' + ref, hostId: host.id, eventId: id, orderRef: ref, type: 'swipe_fee', amountKobo: -Math.round(amountKobo * 0.05), createdAt: paidAt });
        left -= q; n++;
      }
    }
    return id;
  }
  const R = h => ({ enabled: true, cutoffHours: h });
  // upcoming events
  await makeEvent(org, { title: 'Lagos Rooftop After Dark', category: 'night-party', city: 'Lagos', venue: 'Sky Lounge, Victoria Island', d: 6, h: 21, refund: R(24), desc: 'Open-air rooftop party with two DJs, a late kitchen and a skyline you will not stop photographing.', tiers: [['Regular', 5000, 150, 'General entry', 96], ['VIP', 15000, 40, 'Fast lane and a reserved booth area', 31], ['Premium', 20000, 10, 'Table for four with bottle service', 7]] });
  await makeEvent(org, { title: 'Sunday Splash Pool Party', category: 'pool-party', city: 'Abuja', venue: 'Wuse Garden Pool', d: 3, h: 13, refund: R(48), desc: 'Afrobeats, grills and cool water. Swimwear encouraged.', tiers: [['Entry', 3000, 200, '', 88], ['Cabana', 25000, 12, 'Private cabana for six', 9]] });
  await makeEvent(org, { title: 'Ijaw Traditional Wedding Showcase', category: 'traditional-ceremony', city: 'Port Harcourt', venue: 'Pleasure Park Hall', d: 12, h: 11, desc: 'A day of music, attire and ceremony. Come dressed to celebrate.', tiers: [['Guest', 2000, 300, '', 40]] });
  await makeEvent(org, { title: 'Naija Comedy Night', category: 'comedy', city: 'Lagos', venue: 'Terra Kulture, Victoria Island', d: 9, h: 19, refund: R(24), desc: 'Five comedians, one stage, zero chill.', tiers: [['Standard', 4000, 120, '', 70], ['Front row', 10000, 24, 'First three rows', 19]] });
  await makeEvent(starter, { title: 'Ibadan Builders Meetup', category: 'networking', city: 'Ibadan', venue: 'Bodija Tech Hub', d: 15, h: 16, refund: R(48), desc: 'Free monthly meetup for developers and designers.', tiers: [['Free entry', 0, 50, '', 33]] });
  // past events so the demo organiser has history (and is 1 of 3 successful events away from the next tier)
  await makeEvent(org, { title: 'Eko Tech Brunch', category: 'networking', city: 'Lagos', venue: 'Yaba Hub', d: -20, h: 10, desc: '', refund: R(24), views: 300, tiers: [['Standard', 3500, 150, '', 120]] });
  await makeEvent(org, { title: 'Ibadan Street Food Fair', category: 'food-drink', city: 'Ibadan', venue: 'Cocoa House Grounds', d: -34, h: 12, desc: '', views: 220, tiers: [['Entry', 2500, 100, '', 64]] });

  // payout account + one payout already sent, one waiting for the admin
  if (vault && vault.enabled) {
    await cols.payoutAccounts.insertOne({ userId: org.id, bankCode: '058', bankName: 'Guaranty Trust Bank', accountNumberEnc: vault.encrypt('0123456789'), last4: '6789', accountName: 'DEMO ORGANISER', createdAt: new Date(), updatedAt: new Date(), lockedUntil: null });
    const bank = { bankName: 'Guaranty Trust Bank', last4: '6789', accountName: 'DEMO ORGANISER', accountNumberEnc: vault.encrypt('0123456789') };
    await cols.payouts.insertOne({ id: rid(8), hostId: org.id, amountKobo: 15000000, status: 'paid', paidAt: new Date(now - 10 * day), reference: 'TRF-20260401-001', bank, createdAt: new Date(now - 11 * day) });
    await cols.payouts.insertOne({ id: rid(8), hostId: org.id, amountKobo: 8000000, status: 'requested', bank, createdAt: new Date(now - 1 * day) });
    // KYC: approved for the organiser, pending for the starter (so the admin queue has something to review)
    const f1 = 'kycfile' + rid(4), f2 = 'kycfile' + rid(4);
    await cols.kycFiles.insertOne({ id: f1, userId: org.id, mime: 'image/png', data: TINY_PNG, createdAt: new Date() });
    await cols.kyc.insertOne({ userId: org.id, status: 'approved', legalName: 'Demo Organiser', dob: '1990-05-12', phone: '+2348012345678', address: { line: '12 Allen Avenue', city: 'Ikeja', state: 'Lagos' }, idType: 'nin', idNumberEnc: vault.encrypt('12345678901'), idLast4: '8901', fileId: f1, nameMatch: true, submittedAt: new Date(now - 30 * day), reviewedAt: new Date(now - 29 * day), reviewedBy: admin.id, rejectionReason: null });
    await cols.kycFiles.insertOne({ id: f2, userId: starter.id, mime: 'image/png', data: TINY_PNG, createdAt: new Date() });
    await cols.payoutAccounts.insertOne({ userId: starter.id, bankCode: '044', bankName: 'Access Bank', accountNumberEnc: vault.encrypt('0987654321'), last4: '4321', accountName: 'STARTER ORGANISER', createdAt: new Date(), updatedAt: new Date(), lockedUntil: null });
    const sf = 'kycfile' + rid(4), lf = [0, 1, 2].map(() => 'kycfile' + rid(4));
    for (const id of [sf, ...lf]) await cols.kycFiles.insertOne({ id, userId: starter.id, mime: 'image/png', data: TINY_PNG, createdAt: new Date() });
    const liveness = { challengeId: rid(6), issuedAt: new Date(now - 2 * day), steps: [['turn_left', 3100], ['open_mouth', 6400], ['blink', 9200]].map(([id, ms], i) => ({ id, ms, fileId: lf[i] })) };
    await cols.kyc.insertOne({ userId: starter.id, selfieFileId: sf, liveness, status: 'pending', legalName: 'Starter Organiser', dob: '1996-02-20', phone: '+2348098765432', address: { line: '4 Bodija Road', city: 'Ibadan', state: 'Oyo' }, idType: 'drivers_license', idNumberEnc: vault.encrypt('ABC1234567'), idLast4: '4567', fileId: f2, nameMatch: true, submittedAt: new Date(now - 2 * day), reviewedAt: null, reviewedBy: null, rejectionReason: null });
  }
  return DEMO;
}
module.exports = { seed, DEMO };
