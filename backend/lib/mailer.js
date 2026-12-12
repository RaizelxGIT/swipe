// Email through Resend (https://resend.com). No SDK: one fetch call to their REST API.
//
//   send({ to, subject, html, text, attachments?, headers?, idempotencyKey? })  -> { id }
//   sendBatch([{ to, subject, html, text, headers? }, ...])                     -> { sent, failed }
//
// Batches go through Resend's /emails/batch endpoint (up to 100 messages per request, no attachments).
// If a batch is refused (for example one bad address fails the whole request), we fall back to one-by-one so a single typo
// can't block everybody else.
//
// With no RESEND_API_KEY the mailer is "disabled": messages are kept in `outbox` and, outside production, printed to the console
// so you can read OTP codes while developing. Nothing is ever sent.
const { HttpError } = require('./errors');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const list = v => (Array.isArray(v) ? v : [v]).filter(Boolean);

function createMailer({ apiKey, from, replyTo, fetchImpl = globalThis.fetch, baseUrl = 'https://api.resend.com', log = true, isProd = false, wait = sleep, retries = 2 } = {}) {
  const enabled = !!(apiKey && from);
  const outbox = [];

  async function call(path, body, { idempotencyKey } = {}) {
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      let res;
      try {
        res = await fetchImpl(baseUrl + path, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'User-Agent': 'swipe-api/1.0', ...(idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey).slice(0, 256) } : {}) },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15000)
        });
      } catch { lastErr = new HttpError(502, 'Could not reach the email service.'); await wait(400 * (attempt + 1)); continue; }
      const json = await res.json().catch(() => null);
      if (res.ok) return json || {};
      const msg = json && (json.message || json.error) ? String(json.message || json.error).slice(0, 200) : 'Email could not be sent.';
      if (res.status === 401 || res.status === 403) { console.error('Resend rejected our key or sender. Check RESEND_API_KEY and that MAIL_FROM uses a verified domain:', msg); throw new HttpError(502, 'Email is temporarily unavailable.'); }
      if (res.status === 429 || res.status >= 500) {
        lastErr = new HttpError(res.status === 429 ? 429 : 502, 'The email service is busy. Try again shortly.');
        const ra = Number(res.headers && res.headers.get && res.headers.get('retry-after'));
        await wait(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 5) * 1000 : 600 * (attempt + 1));
        continue;
      }
      const e = new HttpError(400, msg); e.rejected = true; throw e; // a 4xx that retrying won't fix (bad address, bad payload ...)
    }
    throw lastErr || new HttpError(502, 'Email could not be sent.');
  }

  const payload = m => ({
    from, to: list(m.to), subject: String(m.subject || '').replace(/[\r\n]+/g, ' ').slice(0, 200), html: m.html, text: m.text,
    ...(replyTo ? { reply_to: replyTo } : {}),
    ...(m.headers ? { headers: m.headers } : {}),
    ...(m.attachments && m.attachments.length ? { attachments: m.attachments.map(a => ({ filename: a.filename, content: Buffer.isBuffer(a.content) ? a.content.toString('base64') : a.content, ...(a.contentId ? { content_id: a.contentId } : {}), ...(a.contentType ? { content_type: a.contentType } : {}) })) } : {}),
    ...(m.tags ? { tags: m.tags } : {})
  });

  function offline(m) {
    outbox.push({ ...m, to: list(m.to) });
    if (outbox.length > 200) outbox.shift();
    if (log && !isProd) console.log(`[email not sent: RESEND_API_KEY / MAIL_FROM not set] to ${list(m.to).join(', ')} | ${m.subject}${m.devNote ? ' | ' + m.devNote : ''}`);
    return { id: null, skipped: true };
  }

  async function send(m) {
    if (!m || !list(m.to).length) throw new HttpError(400, 'No recipient');
    if (!enabled) return offline(m);
    const r = await call('/emails', payload(m), { idempotencyKey: m.idempotencyKey });
    return { id: r.id || null };
  }

  async function sendBatch(messages, { idempotencyKey } = {}) {
    const out = { sent: 0, failed: 0, errors: [] };
    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100);
      if (!enabled) { chunk.forEach(offline); out.sent += chunk.length; continue; }
      try {
        await call('/emails/batch', chunk.map(payload), { idempotencyKey: idempotencyKey ? `${idempotencyKey}-${i / 100}` : undefined });
        out.sent += chunk.length;
      } catch (e) {
        if (!e.rejected) { out.failed += chunk.length; out.errors.push(e.message); continue; }
        for (const m of chunk) { // isolate the bad one(s)
          try { await send(m); out.sent++; } catch (e2) { out.failed++; if (out.errors.length < 5) out.errors.push(e2.message); }
          await wait(550); // Resend allows about 2 requests per second by default
        }
      }
      if (i + 100 < messages.length) await wait(600);
    }
    return out;
  }

  return { enabled, outbox, send, sendBatch, from };
}
module.exports = { createMailer };
