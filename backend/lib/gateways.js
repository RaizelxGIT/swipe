// One interface over the payment gateways, so checkout, verification and refunds don't care which one the buyer picked.
//   initialize(...) -> { authorizationUrl } (redirect) or { form } (browser POSTs a form)
//   verify(order)   -> { status: 'success'|'failed'|'pending', amount, currency, fees?, paymentId? }   (404 = no payment yet)
//   refund(...)     -> { status: 'processed'|'pending'|'failed'|'manual' }
const { estimateFeeKobo } = require('./fees');

function createGateways({ paystack, interswitch }) {
  const ps = {
    id: 'paystack', label: 'Paystack',
    get enabled() { return paystack.enabled; },
    estimateFeeKobo,
    async initialize({ reference, amountKobo, email, urls, metadata }) {
      const init = await paystack.initialize({ email, amountKobo, reference, callbackUrl: urls.web, metadata });
      return { authorizationUrl: init.authorization_url, accessCode: init.access_code };
    },
    async verify(order) {
      const d = await paystack.verify(order.ref);
      const status = d.status === 'success' ? 'success' : ['failed', 'abandoned', 'reversed'].includes(d.status) ? 'failed' : 'pending';
      return { status, amount: d.amount, currency: d.currency, fees: d.fees, requestedAmount: d.requested_amount };
    },
    refund: ({ order, amountKobo, reference, customerNote, merchantNote }) => paystack.refund({ transaction: order.ref, amountKobo, reference, customerNote, merchantNote })
  };

  const isw = interswitch ? {
    id: 'interswitch', label: 'Interswitch',
    get enabled() { return interswitch.enabled; },
    estimateFeeKobo: interswitch.estimateFeeKobo,
    canRefund: interswitch.canRefund,
    async initialize({ reference, amountKobo, email, name, urls, itemName }) {
      return { form: interswitch.checkoutForm({ reference, amountKobo, email, name, callbackUrl: urls.api, itemName }) };
    },
    verify: order => interswitch.requery(order.ref, order.amountKobo),
    refund: ({ order, amountKobo, reference }) => interswitch.refund({ paymentId: order.gatewayPaymentId, reference, amountKobo })
  } : null;

  const all = { paystack: ps, ...(isw ? { interswitch: isw } : {}) };
  return {
    all,
    ids: Object.keys(all),
    enabled: () => Object.values(all).filter(g => g.enabled),
    // Orders created before Interswitch existed have no gateway field: they were Paystack.
    forOrder: order => all[(order && order.gateway) || 'paystack'] || ps,
    // The buyer's choice, or the first available gateway when they didn't pick. null when nothing is set up.
    pick(id) { if (id) { const g = all[id]; return g && g.enabled ? g : null; } return this.enabled()[0] || null; },
    interswitch: isw
  };
}
module.exports = { createGateways };
