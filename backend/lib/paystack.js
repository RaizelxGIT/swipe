const crypto = require('crypto');
const { HttpError } = require('./errors');

function createPaystack({ secret, fetchImpl = globalThis.fetch, baseUrl = 'https://api.paystack.co' } = {}) {
  const enabled = !!secret;
  let banks = { at: 0, list: [] };
  async function call(pathname, { method = 'GET', body } = {}) {
    if (!enabled) throw new HttpError(503, 'Card payments are not set up on this server yet.');
    let res;
    try {
      res = await fetchImpl(baseUrl + pathname, {
        method,
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000)
      });
    } catch { throw new HttpError(502, 'Could not reach Paystack. Try again in a moment.'); }
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || json.status !== true) {
      if (res.status === 401 || res.status === 403) { console.error('Paystack rejected our key. Check PAYSTACK_SECRET_KEY.'); throw new HttpError(502, 'Payments are temporarily unavailable.'); }
      if (res.status === 404) throw new HttpError(404, 'Transaction not found');
      if (res.status === 409) { const d = new HttpError(409, 'Already exists'); d.duplicate = true; throw d; }
      if ((res.status === 400 || res.status === 422) && json && json.message) throw new HttpError(400, String(json.message).slice(0, 160));
      throw new HttpError(502, 'Paystack could not process this right now. Try again in a moment.');
    }
    return json.data;
  }
  return {
    enabled,
    // Returns { authorization_url, access_code, reference }
    initialize: ({ email, amountKobo, reference, callbackUrl, metadata }) =>
      call('/transaction/initialize', { method: 'POST', body: { email, amount: amountKobo, currency: 'NGN', reference, callback_url: callbackUrl, metadata } }),
    // Returns { status, amount, currency, reference, ... }
    verify: reference => call(`/transaction/verify/${encodeURIComponent(reference)}`),
    // Partial or full refund. Passing our own reference makes retries safe (a repeat gets 409, which we treat as "already done").
    async refund({ transaction, amountKobo, reference, customerNote, merchantNote }) {
      try { return await call('/refund', { method: 'POST', body: { transaction, amount: amountKobo, currency: 'NGN', reference, customer_note: customerNote, merchant_note: merchantNote } }); }
      catch (e) { if (e.duplicate) return { status: 'pending', duplicate: true }; throw e; }
    },
    async listBanks() {
      if (banks.at && Date.now() - banks.at < 43200000) return banks.list;
      const d = await call('/bank?country=nigeria&currency=NGN&perPage=200');
      banks = { at: Date.now(), list: (Array.isArray(d) ? d : []).filter(b => b && b.code && b.name).map(b => ({ code: String(b.code), name: String(b.name) })) };
      return banks.list;
    },
    // Returns the account holder's name as registered with the bank.
    async resolveAccount(accountNumber, bankCode) {
      const d = await call(`/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`);
      if (!d || !d.account_name) throw new HttpError(400, 'We could not verify that account.');
      return { accountName: String(d.account_name) };
    },
    validSignature(rawBody, signature) {
      if (!enabled || typeof signature !== 'string' || !/^[a-f0-9]{128}$/i.test(signature)) return false;
      const want = crypto.createHmac('sha512', secret).update(rawBody).digest();
      return crypto.timingSafeEqual(want, Buffer.from(signature, 'hex'));
    }
  };
}
module.exports = { createPaystack };
