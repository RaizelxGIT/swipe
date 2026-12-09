// Interswitch Web Checkout (Quickteller Business), "Web Redirect" flow.
//   1. We give the browser a form that POSTs to Interswitch's payment page.
//   2. Interswitch POSTs the customer back to our return URL. That POST is NOT trusted.
//   3. We ask Interswitch directly ("requery") what happened and for how much, then issue tickets.
// Sources: docs.interswitchgroup.com (Web Checkout, Webhooks, Refunds, Response codes).
const crypto = require('crypto');
const { HttpError } = require('./errors');

// Response codes from Interswitch's "Response codes" page.
const SUCCESS = new Set(['00', '11', '10']); // 10 = approved for a partial amount; the amount check then refuses it
const PENDING = new Set(['09', 'Z0', 'T0', 'T1', 'Z61', 'Z62']); // in progress, unconfirmed, or waiting on authentication/token
const NOT_FOUND = 'Z25';

const DEFAULT_URLS = {
  TEST: {
    checkout: 'https://newwebpay-sandbox.interswitchng.com/collections/w/pay',
    requery: 'https://sandbox.interswitchng.com/collections/api/v1/gettransaction.json',
    token: 'https://passport-sandbox.interswitchng.com/passport/oauth/token',
    refund: 'https://sandbox.interswitchng.com/paymentgateway/api/v1/refunds'
  },
  LIVE: {
    checkout: 'https://newwebpay.interswitchng.com/collections/w/pay',
    requery: 'https://webpay.interswitchng.com/collections/api/v1/gettransaction.json',
    token: 'https://passport.interswitchng.com/passport/oauth/token',
    refund: '' // the live refund address is not in the public docs: set INTERSWITCH_REFUND_URL to enable API refunds
  }
};

// Interswitch fees depend on your merchant agreement and are not returned by the requery API, so this is only an estimate
// (it feeds the organiser's "earned" figure). Defaults mirror a 1.5% rate capped at ₦2,000. Override with INTERSWITCH_FEE_*.
function makeFeeEstimator({ percent = 1.5, flat = 0, cap = 2000 } = {}) {
  return amountKobo => (amountKobo > 0 ? Math.min(Math.round(cap * 100), Math.round((amountKobo * percent) / 100) + Math.round(flat * 100)) : 0);
}

function createInterswitch({ merchantCode, payItemId, mode = 'TEST', urls = {}, clientId, clientSecret, webhookSecret, fee, fetchImpl = globalThis.fetch } = {}) {
  const live = String(mode).toUpperCase() === 'LIVE';
  const u = { ...DEFAULT_URLS[live ? 'LIVE' : 'TEST'], ...Object.fromEntries(Object.entries(urls).filter(([, v]) => v)) };
  const enabled = !!(merchantCode && payItemId);
  const canRefund = !!(u.refund && clientId && clientSecret);
  const estimateFeeKobo = makeFeeEstimator(fee);
  let token = { value: '', exp: 0 };

  async function http(url, init = {}) {
    try { return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(15000) }); }
    catch { throw new HttpError(502, 'Could not reach Interswitch. Try again in a moment.'); }
  }

  async function accessToken() {
    if (token.value && token.exp > Date.now() + 60000) return token.value;
    const res = await http(u.token, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials&scope=profile'
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j || !j.access_token) { console.error('Interswitch rejected our client credentials. Check INTERSWITCH_CLIENT_ID / SECRET and the token URL.'); throw new HttpError(502, 'Payments are temporarily unavailable.'); }
    token = { value: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
    return token.value;
  }

  return {
    id: 'interswitch', label: 'Interswitch', enabled, canRefund, estimateFeeKobo, mode: live ? 'LIVE' : 'TEST', urls: u,

    // The browser submits this form to Interswitch (amount is in kobo, currency 566 = NGN).
    checkoutForm({ reference, amountKobo, email, name, callbackUrl, itemName }) {
      if (!enabled) throw new HttpError(503, 'Interswitch payments are not set up on this server yet.');
      const fields = {
        merchant_code: merchantCode, pay_item_id: payItemId, txn_ref: reference, amount: String(amountKobo), currency: '566',
        site_redirect_url: callbackUrl, cust_email: email, cust_id: email
      };
      if (name) fields.cust_name = String(name).slice(0, 80);
      if (itemName) fields.pay_item_name = String(itemName).slice(0, 100);
      return { method: 'POST', action: u.checkout, fields };
    },

    // Server-side requery. Never trust the browser's redirect POST. Returns the same shape as the Paystack adapter.
    async requery(reference, amountKobo) {
      if (!enabled) throw new HttpError(503, 'Interswitch payments are not set up on this server yet.');
      const url = `${u.requery}?merchantcode=${encodeURIComponent(merchantCode)}&transactionreference=${encodeURIComponent(reference)}&amount=${encodeURIComponent(amountKobo)}`;
      const res = await http(url, { headers: { 'Content-Type': 'application/json' } });
      const j = await res.json().catch(() => null);
      if (!j || typeof j !== 'object') throw new HttpError(502, 'Interswitch could not confirm this right now. Try again in a moment.');
      const code = String(j.ResponseCode ?? '');
      if (code === NOT_FOUND) throw new HttpError(404, 'Transaction not found');
      const status = SUCCESS.has(code) ? 'success' : PENDING.has(code) ? 'pending' : 'failed';
      // PaymentReference looks like "BANK|CHANNEL|MX123|DD-MM-YYYY|<paymentId>|<n>"; the id is what the refund API wants.
      const parts = String(j.PaymentReference || '').split('|');
      const paymentId = /^\d{3,}$/.test(parts[4] || '') ? parts[4] : null;
      return { status, amount: Number(j.Amount), currency: 'NGN', reference: String(j.MerchantReference || reference), paymentId, code, description: String(j.ResponseDescription || '') };
    },

    // Interswitch signs webhook bodies with HMAC-SHA512 (hex) using the webhook secret from the Quickteller Business dashboard.
    validSignature(rawBody, signature) {
      if (!webhookSecret || typeof signature !== 'string' || !/^[a-f0-9]{128}$/i.test(signature)) return false;
      const want = crypto.createHmac('sha512', webhookSecret).update(rawBody).digest();
      return crypto.timingSafeEqual(want, Buffer.from(signature, 'hex'));
    },

    // Without API credentials (or a refund URL) the caller records the refund as "manual": an admin sends it from the dashboard.
    async refund({ paymentId, reference, amountKobo }) {
      if (!canRefund || !paymentId) return { status: 'manual' };
      const res = await http(u.refund, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + (await accessToken()), 'Content-Type': 'application/json' },
        body: JSON.stringify({ refundReference: reference, parentPaymentId: String(paymentId), refundType: 'PARTIAL', refundAmount: amountKobo })
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j) {
        const dup = j && /exist|duplicate/i.test(String(j.description || ''));
        if (dup) return { status: 'pending', duplicate: true };
        throw new HttpError(502, 'Interswitch could not start this refund. Try again shortly.');
      }
      const s = String(j.refundStatus || '').toUpperCase();
      return { status: s === 'FAILED' ? 'failed' : s === 'COMPLETE' ? 'processed' : 'pending' };
    }
  };
}
module.exports = { createInterswitch, makeFeeEstimator, SUCCESS, PENDING };
