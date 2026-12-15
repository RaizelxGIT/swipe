const { HttpError } = require('../lib/errors');
const { LEGAL } = require('../lib/legal');
const { str, email: emailOf } = require('../lib/validate');
const { rid, hashPassword, verifyPassword, dummyHash, checkPassword } = require('../lib/security');

module.exports = function authRoutes(app) {
  const { router, cols, core, limit, limiter, google } = app;
  const P = core.P;

  async function startSession(ctx, userId) {
    const { token, maxAge } = await core.createSession(userId);
    ctx.setCookie(app.cookieName(ctx.secure), token, { maxAge });
  }

  // Emails a fresh one-time code. { wait } when one was sent a moment ago. Never reveals whether an account exists.
  async function sendCode({ email, name, userId, purpose }) {
    const r = await app.otp.issue({ email, purpose, userId });
    if (r.wait) return { wait: r.wait };
    await app.notify.otp({ email, name, code: r.code, purpose, minutes: r.ttlMinutes });
    return { sent: true };
  }
  const mailReady = () => { if (!app.mailer.enabled && app.config.isProd) throw new HttpError(503, 'Email isn’t set up on this server yet, so we can’t send codes.'); };

  router.get('/api/auth/me', ctx => ({ user: ctx.user }));

  router.post('/api/auth/signup', async ctx => {
    limit(ctx, 'signup', 8, 3600000);
    const name = str(ctx.body.name, { min: 2, max: 60, name: 'Name' });
    const email = emailOf(ctx.body.email);
    const password = checkPassword(ctx.body.password, email);
    if (ctx.body.acceptTerms !== true) throw new HttpError(400, 'Please agree to the Terms and Privacy Policy to create an account.');
    if (await cols.users.findOne({ email }, P)) throw new HttpError(409, 'An account with this email already exists. Log in instead.');
    const user = { id: rid(8), name, email, termsVersion: LEGAL.terms, termsAcceptedAt: new Date(), passwordHash: await hashPassword(password), googleId: null, tier: 1, role: 'user', emailVerified: false, marketingOptOut: false, createdAt: new Date(), lastLoginAt: new Date() };
    try { await cols.users.insertOne({ ...user }); }
    catch (e) { if (e && e.code === 11000) throw new HttpError(409, 'An account with this email already exists. Log in instead.'); throw e; }
    await cols.legalAcceptances.insertOne({ userId: user.id, kind: 'terms', version: LEGAL.terms, at: new Date(), via: 'signup' });
    await startSession(ctx, user.id);
    app.notify.safe('signup code', () => sendCode({ email, name, userId: user.id, purpose: 'verify' })); // the page then asks for the code; "Resend" is there if this fails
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
        user = { id: rid(8), name: str(g.name, { min: 1, max: 60, name: 'Name' }), email: g.email, passwordHash: null, googleId: g.sub, tier: 1, role: 'user', emailVerified: true, marketingOptOut: false, createdAt: new Date(), lastLoginAt: new Date() };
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

  // Accepting the current documents: the general Terms and Privacy Policy, and (to host) the Organiser Terms.
  // The page sends the version it showed, so a person can only ever accept the text they were looking at.
  router.post('/api/auth/accept-terms', async ctx => {
    if (!ctx.user) throw new HttpError(401, 'Please log in');
    limit(ctx, 'accept-terms', 20, 3600000, ctx.user.id);
    const set = {}, logs = [], now = new Date();
    if (ctx.body.terms !== undefined) {
      if (ctx.body.terms !== LEGAL.terms) throw new HttpError(409, 'The Terms were just updated. Reload the page and read the new version.');
      set.termsVersion = LEGAL.terms; set.termsAcceptedAt = now; logs.push({ userId: ctx.user.id, kind: 'terms', version: LEGAL.terms, at: now, via: 'prompt' });
    }
    if (ctx.body.organiser !== undefined) {
      if (ctx.body.organiser !== LEGAL.organiser) throw new HttpError(409, 'The Organiser Terms were just updated. Reload the page and read the new version.');
      set.organiserTermsVersion = LEGAL.organiser; set.organiserTermsAcceptedAt = now; logs.push({ userId: ctx.user.id, kind: 'organiser', version: LEGAL.organiser, at: now, via: 'prompt' });
    }
    if (!logs.length) throw new HttpError(400, 'Nothing to accept');
    await cols.users.updateOne({ id: ctx.user.id }, { $set: set });
    for (const l of logs) await cols.legalAcceptances.insertOne(l);
    const u = await cols.users.findOne({ id: ctx.user.id }, P);
    return { user: core.publicUser(u) };
  });

  /* ----- verify your email with a one-time code ----- */
  router.post('/api/auth/verify-email/send', async ctx => {
    if (!ctx.user) throw new HttpError(401, 'Please log in');
    limit(ctx, 'verify-send', 6, 3600000, ctx.user.id);
    if (ctx.user.emailVerified) return { ok: true, verified: true };
    mailReady();
    const r = await sendCode({ email: ctx.user.email, name: ctx.user.name, userId: ctx.user.id, purpose: 'verify' });
    if (r.wait) throw new HttpError(429, `A code was just sent. You can ask for another in ${r.wait} seconds.`, { retryAfter: r.wait });
    return { ok: true, sent: true };
  });
  router.post('/api/auth/verify-email', async ctx => {
    if (!ctx.user) throw new HttpError(401, 'Please log in');
    limit(ctx, 'verify-check', 20, 3600000, ctx.user.id);
    if (ctx.user.emailVerified) return { user: ctx.user };
    if (!(await app.otp.check({ email: ctx.user.email, purpose: 'verify', code: ctx.body.code }))) throw new HttpError(400, 'That code is wrong or has expired. Ask for a new one.');
    await cols.users.updateOne({ id: ctx.user.id }, { $set: { emailVerified: true } });
    return { user: { ...ctx.user, emailVerified: true } };
  });

  /* ----- forgot password: code by email, then a new password ----- */
  router.post('/api/auth/forgot', async ctx => {
    limit(ctx, 'forgot-ip', 10, 3600000);
    const email = emailOf(ctx.body.email);
    limit(ctx, 'forgot-acct', 4, 3600000, email);
    mailReady();
    const user = await cols.users.findOne({ email }, P);
    // Same answer whether or not the account exists, and the email goes out after we reply.
    if (user) app.notify.safe('reset code', () => sendCode({ email, name: user.name, userId: user.id, purpose: 'reset' }));
    return { ok: true };
  });
  router.post('/api/auth/reset', async ctx => {
    limit(ctx, 'reset-ip', 15, 900000);
    const email = emailOf(ctx.body.email);
    const password = checkPassword(ctx.body.password, email); // checked first so a weak password doesn't burn the code
    const bad = () => new HttpError(400, 'That code is wrong or has expired. Ask for a new one.');
    if (!(await app.otp.check({ email, purpose: 'reset', code: ctx.body.code }))) throw bad();
    const user = await cols.users.findOne({ email }, P);
    if (!user) throw bad();
    // They just proved they control this mailbox: that also settles email verification. Every old session is ended.
    await cols.users.updateOne({ id: user.id }, { $set: { passwordHash: await hashPassword(password), emailVerified: true, lastLoginAt: new Date() } });
    await cols.sessions.deleteMany({ userId: user.id });
    limiter.clear(`login-acct:${email}`);
    await startSession(ctx, user.id);
    app.notify.passwordChanged(user.id);
    return { user: core.publicUser({ ...user, emailVerified: true }) };
  });

  /* ----- announcement emails: opt out / back in ----- */
  router.get('/api/auth/email-prefs', async ctx => {
    if (!ctx.user) throw new HttpError(401, 'Please log in');
    const u = await cols.users.findOne({ id: ctx.user.id }, P);
    return { announcements: !u.marketingOptOut };
  });
  router.post('/api/auth/email-prefs', async ctx => {
    if (!ctx.user) throw new HttpError(401, 'Please log in');
    await cols.users.updateOne({ id: ctx.user.id }, { $set: { marketingOptOut: ctx.body.announcements === false } });
    return { announcements: ctx.body.announcements !== false };
  });
  // The link at the bottom of every announcement (also used by mail apps' one-click unsubscribe, which POSTs).
  const unsub = async ctx => {
    limit(ctx, 'unsub', 30, 600000);
    const u = String(ctx.query.u || ''), t = String(ctx.query.t || '');
    const ok = /^[a-f0-9]{8,40}$/.test(u) && app.broadcasts.validUnsub(u, t);
    if (ok) await cols.users.updateOne({ id: u }, { $set: { marketingOptOut: true } });
    const site = app.origin(ctx);
    ctx.html(ok ? 200 : 400, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Swipe</title><body style="font-family:sans-serif"><h1>${ok ? 'You’re unsubscribed' : 'This link isn’t valid'}</h1><p>${ok ? 'You won’t get announcement emails from Swipe any more. Tickets, receipts and security emails still arrive. You can switch announcements back on in your account.' : 'Open the unsubscribe link from the email again.'}</p><p><a href="${site}/">Back to Swipe</a></p></body>`);
  };
  router.get('/api/unsubscribe', { auth: false }, unsub);
  router.post('/api/unsubscribe', { auth: false, csrf: false }, unsub);

  router.post('/api/auth/logout', async ctx => {
    const token = app.tokenFrom(ctx.req);
    if (token) await core.destroySession(token);
    ctx.setCookie('__Host-sid', '', { maxAge: 0 });
    ctx.setCookie('sid', '', { maxAge: 0 });
    return { ok: true };
  });
};
