const { HttpError } = require('./errors');

// Verifies a Google Sign-In ID token (the "credential" from Google Identity Services).
function createGoogle({ clientId, fetchImpl = globalThis.fetch } = {}) {
  return {
    enabled: !!clientId,
    async verify(idToken) {
      if (!clientId) throw new HttpError(503, 'Google sign-in is not set up on this server.');
      if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 4096 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(idToken)) throw new HttpError(400, 'Google sign-in failed. Try again.');
      let res;
      try { res = await fetchImpl('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { signal: AbortSignal.timeout(10000) }); }
      catch { throw new HttpError(502, 'Could not reach Google. Try again in a moment.'); }
      const t = await res.json().catch(() => null);
      if (!res.ok || !t) throw new HttpError(401, 'Google sign-in failed. Try again.');
      const issOk = t.iss === 'accounts.google.com' || t.iss === 'https://accounts.google.com';
      const verified = t.email_verified === true || t.email_verified === 'true';
      if (t.aud !== clientId || !issOk || !verified || !t.sub || !t.email || Number(t.exp) * 1000 < Date.now()) throw new HttpError(401, 'Google sign-in failed. Try again.');
      return { sub: String(t.sub), email: String(t.email).toLowerCase(), name: String(t.name || t.email.split('@')[0]).slice(0, 60) };
    }
  };
}
module.exports = { createGoogle };
