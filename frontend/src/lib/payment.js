// Sends the buyer to the payment page of the gateway they picked.
//  - Paystack: the API gives us a checkout address and we simply go there.
//  - Interswitch: the API gives us a form (address + fields) and the browser has to POST it, so we build it and submit it.
// Both addresses are checked first: we only ever leave for the gateways' own https domains.
export const GATEWAY_INFO = {
  paystack: { label: 'Paystack', note: 'Card, bank transfer or USSD' },
  interswitch: { label: 'Interswitch', note: 'Card, bank transfer or USSD' }
};
export function goToPayment(r) {
  if (r.authorizationUrl) {
    const u = new URL(r.authorizationUrl);
    if (u.protocol !== 'https:' || !u.hostname.endsWith('paystack.com')) throw new Error('Unexpected payment address. Please try again.');
    window.location.href = u.href; return;
  }
  const f = r.form;
  if (f && f.method === 'POST') {
    const u = new URL(f.action);
    if (u.protocol !== 'https:' || !u.hostname.endsWith('.interswitchng.com')) throw new Error('Unexpected payment address. Please try again.');
    const form = document.createElement('form');
    form.method = 'POST'; form.action = u.href; form.style.display = 'none';
    for (const [k, v] of Object.entries(f.fields || {})) { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = String(v); form.appendChild(i); }
    document.body.appendChild(form); form.submit(); return;
  }
  throw new Error('That payment method could not be started. Try another.');
}
