const { HttpError } = require('../lib/errors');
const { str, email: emailOf } = require('../lib/validate');
const { rid, hashPassword, verifyPassword, dummyHash, checkPassword } = require('../lib/security');

module.exports = function authRoutes(app) {
  const { router, cols, core, limit, limiter, google } = app;
  const P = core.P;

  async function startSession(ctx, userId) {
    const { token, maxAge } = await core.createSession(userId);
    ctx.setCookie(app.cookieName(ctx.secure), token, { maxAge });
  }

  router.get('/api/auth/me', ctx => ({ user: ctx.user }));

  router.post('/api/auth/signup', async ctx => {
    limit(ctx, 'signup', 8, 3600000);
    const name = str(ctx.body.name, { min: 2, max: 60, name: 'Name' });
    const email = emailOf(ctx.body.email);
    const password = checkPassword(ctx.body.password, email);
    if (await cols.users.findOne({ email }, P)) throw new HttpError(409, 'An account with this email already exists. Log in instead.');
    const user = { id: rid(8), name, email, passwordHash: await hashPassword(password), googleId: null, tier: 1, role: 'user', emailVerified: false, createdAt: new Date(), lastLoginAt: new Date() };
    try { await cols.users.insertOne({ ...user }); }
    catch (e) { if (e && e.code === 11000) throw new HttpError(409, 'An account with this email already exists. Log in instead.'); throw e; }
    await startSession(ctx, user.id);
    ctx.json(201, { user: core.publicUser(user) });
  });

  router.post('/api/auth/login', async ctx => {
    limit(ctx, 'login-ip', 20, 900000);
    const email = emailOf(ctx.body.email);
    const password = typeof ctx.body.password === 'string' ? ctx.body.password.slice(0, 200) : '';
    const acctKey = `login-acct:${email}`;
    if (limiter.count(acctKey) >= 8) throw new HttpError(429, 'Too many failed attempts for this account. Try again in a few minutes.', { retryAfter: limiter.retryAfter(acctKey) });
    const user = await cols.users.findOne({ email }, P);
    const ok = await verifyPassword(password, user && user.passwordHash ? user.passwordHash : await dummyHash());
    if (!user || !user.passwordHash || !ok) {
      limiter.hit(acctKey, 8, 900000);
      throw new HttpError(401, 'Wrong email or password. If you signed up with Google, use the Google button.');
    }
    limiter.clear(acctKey);
    await cols.users.updateOne({ id: user.id }, { $set: { lastLoginAt: new Date() } });
    await startSession(ctx, user.id);
    return { user: core.publicUser(user) };
  });

  router.post('/api/auth/google', async ctx => {
    limit(ctx, 'google', 30, 900000);
    const g = await google.verify(ctx.body.credential);
    let user = await cols.users.findOne({ googleId: g.sub }, P);
    if (!user) {
      user = await cols.users.findOne({ email: g.email }, P);
      if (user) {
        // Google verified this email. If the existing account was a password signup, that email was never verified, so the
        // password may belong to someone else (pre-registration takeover). Drop it and end every old session.
        const patch = { googleId: g.sub, lastLoginAt: new Date() };
        if (!user.emailVerified) { patch.passwordHash = null; await cols.sessions.deleteMany({ userId: user.id }); }
        await cols.users.updateOne({ id: user.id }, { $set: patch });
      }
      else {
        user = { id: rid(8), name: str(g.name, { min: 1, max: 60, name: 'Name' }), email: g.email, passwordHash: null, googleId: g.sub, tier: 1, role: 'user', emailVerified: true, createdAt: new Date(), lastLoginAt: new Date() };
        try { await cols.users.insertOne({ ...user }); }
        catch (e) { if (e && e.code === 11000) user = await cols.users.findOne({ email: g.email }, P); else throw e; }
      }
    } else await cols.users.updateOne({ id: user.id }, { $set: { lastLoginAt: new Date() } });
    // Google verified this address, so it can safely be trusted for admin bootstrap (password signups are not email-verified).
    const patch = { emailVerified: true };
    if (app.config.adminEmails.includes(user.email)) patch.role = 'admin';
    await cols.users.updateOne({ id: user.id }, { $set: patch });
    user = { ...user, ...patch };
    await startSession(ctx, user.id);
    return { user: core.publicUser(user) };
  });

  router.post('/api/auth/logout', async ctx => {
    const token = app.tokenFrom(ctx.req);
    if (token) await core.destroySession(token);
    ctx.setCookie('__Host-sid', '', { maxAge: 0 });
    ctx.setCookie('sid', '', { maxAge: 0 });
    return { ok: true };
  });
};
