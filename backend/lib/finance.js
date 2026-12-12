// Organiser balance and debt.
//
// Debt happens when an organiser cancels an event: buyers are refunded in full (ticket price AND the processing fee they paid), but
// the gateway never returns its fee, so Swipe has paid out more than the organiser earned. Money from the organiser's other events is
// netted against it automatically. Whatever is left is a debt: it blocks withdrawals and publishing new events until it is paid.
//
// The organiser pays it from their dashboard through the same gateways buyers use. We ask the gateway for the debt PLUS the gateway's own
// fee, so that after the gateway keeps its fee Swipe receives the full debt (with Paystack's "Pass fees to customers" on, Paystack adds
// that fee itself). What actually reaches Swipe (amount charged minus the fee the gateway kept) is what reduces the debt.
const { HttpError } = require('./errors');
const { rid } = require('./security');
const { computeBalance } = require('./ledger');
const { tierById } = require('./tiers');
const { estimatePassedFeeKobo, estimateFeeKobo } = require('./fees');

const DEBT_REF_RE = /^DP-[a-f0-9]{20}$/;
const MIN_DEBT_PAYMENT_KOBO = 10000;   // ₦100, unless the whole debt is smaller
const DUST_KOBO = 100;                 // a leftover under ₦1 (rounding of the fee estimate) is written off
const P = { projection: { _id: 0 } };

function createFinance({ cols, gateways, config, notify }) {
  async function balanceFor(userId) {
    const [events, entries, payouts, debtPayments, u] = await Promise.all([
      cols.events.find({ hostId: userId }, P).toArray(), cols.ledger.find({ hostId: userId }, P).toArray(),
      cols.payouts.find({ hostId: userId }, P).sort({ createdAt: -1 }).toArray(),
      cols.debtPayments.find({ hostId: userId, status: 'paid' }, P).toArray(), cols.users.findOne({ id: userId }, P)
    ]);
    const tier = tierById((u && u.tier) || 1);
    return { bal: computeBalance({ events, entries, payouts, debtPayments, tier }), payouts, tier };
  }
  const debtOf = async userId => (await balanceFor(userId)).bal.debt;

  // What the organiser is charged to clear `debtKobo` through `gateway`.
  //   requestedKobo  the amount we ask the gateway for
  //   chargeKobo     what the organiser's card is charged (Paystack adds its fee on top when fee passing is on)
  //   feeKobo        the gateway's fee, which is included in what they pay so that Swipe still receives the full debt
  function quote(debtKobo, gateway) {
    if (!(debtKobo > 0)) return { requestedKobo: 0, chargeKobo: 0, feeKobo: 0 };
    if (gateway && gateway.id === 'paystack') {
      const fee = estimatePassedFeeKobo(debtKobo);
      return config.paystackPassFees ? { requestedKobo: debtKobo, chargeKobo: debtKobo + fee, feeKobo: fee } : { requestedKobo: debtKobo + fee, chargeKobo: debtKobo + fee, feeKobo: fee };
    }
    const fee = gateway && gateway.estimateFeeKobo ? gateway.estimateFeeKobo(debtKobo) : estimateFeeKobo(debtKobo);
    return { requestedKobo: debtKobo + fee, chargeKobo: debtKobo + fee, feeKobo: fee };
  }

  async function start({ user, amountKobo, gateway, urls }) {
    const debt = await debtOf(user.id);
    if (!(debt > 0)) throw new HttpError(409, 'You don’t owe anything right now.');
    const pay = amountKobo === undefined || amountKobo === null ? debt : amountKobo;
    if (!Number.isInteger(pay) || pay <= 0) throw new HttpError(400, 'Enter an amount to pay.');
    if (pay > debt) throw new HttpError(409, `You owe ₦${(debt / 100).toLocaleString('en-NG')}. You can’t pay more than that here.`);
    if (pay < Math.min(MIN_DEBT_PAYMENT_KOBO, debt)) throw new HttpError(400, `The smallest payment is ₦${MIN_DEBT_PAYMENT_KOBO / 100}.`);
    if (!gateway || !gateway.enabled) throw new HttpError(503, 'Card payments are not set up on this server yet.');
    const open = await cols.debtPayments.countDocuments({ hostId: user.id, status: 'pending', createdAt: { $gt: new Date(Date.now() - 3600000) } });
    if (open >= 5) throw new HttpError(429, 'You have several payments waiting. Finish or wait a few minutes before starting another.');
    const q = quote(pay, gateway), ref = 'DP-' + rid(10), now = new Date();
    // `amountKobo` is what the gateway is asked for; the gateways' verify() reads it like it reads an order.
    const doc = { ref, hostId: user.id, gateway: gateway.id, creditKobo: pay, amountKobo: q.requestedKobo, estFeeKobo: q.feeKobo, status: 'pending', createdAt: now };
    await cols.debtPayments.insertOne({ ...doc });
    try {
      const init = await gateway.initialize({ reference: ref, amountKobo: q.requestedKobo, email: user.email, name: user.name, urls, itemName: 'Swipe: cancelled event balance', metadata: { type: 'debt', hostId: user.id } });
      return { reference: ref, gateway: gateway.id, charge: q.chargeKobo / 100, ...(init.authorizationUrl ? { authorizationUrl: init.authorizationUrl } : {}), ...(init.form ? { form: init.form } : {}) };
    } catch (e) { await cols.debtPayments.updateOne({ ref }, { $set: { status: 'failed' } }); throw e; }
  }

  // Same rules as buying a ticket: the amount must match what we asked for, and only the first confirmation counts.
  async function confirm(ref, { amount, currency, fees, requestedAmount, gatewayPaymentId }) {
    const dp = await cols.debtPayments.findOne({ ref }, P);
    if (!dp) throw new HttpError(404, 'Payment not found');
    if (dp.status === 'paid') return dp;
    const requested = Number.isInteger(requestedAmount) && requestedAmount > 0 ? requestedAmount : null;
    const fine = currency === 'NGN' && Number.isInteger(amount) && (requested === null ? amount === dp.amountKobo : requested === dp.amountKobo && amount >= requested);
    if (!fine) {
      console.error(`Debt payment mismatch for ${ref}: paid ${amount} ${currency} (asked for ${requested ?? amount}), expected ${dp.amountKobo} NGN`);
      await cols.debtPayments.updateOne({ ref, status: 'pending' }, { $set: { flag: 'amount_mismatch' } });
      throw new HttpError(402, 'The amount paid does not match this payment. Contact support with your reference.');
    }
    const customerFeeKobo = requested === null ? 0 : amount - requested;
    const gw = gateways.forOrder(dp);
    const feeKobo = Number.isInteger(fees) && fees >= 0 ? Math.max(fees, customerFeeKobo) : customerFeeKobo > 0 ? customerFeeKobo : gw.estimateFeeKobo(amount);
    let credit = Math.max(0, amount - feeKobo);                      // what really reached Swipe
    if (credit < dp.creditKobo && dp.creditKobo - credit <= DUST_KOBO) credit = dp.creditKobo;
    const won = await cols.debtPayments.findOneAndUpdate({ ref, status: { $in: ['pending', 'expired'] } }, { $set: { status: 'paid', paidKobo: amount, feeKobo, customerFeeKobo, creditKobo: credit, paidAt: new Date(), ...(gatewayPaymentId ? { gatewayPaymentId: String(gatewayPaymentId) } : {}) } }, { returnDocument: 'before', ...P });
    if (!won) return cols.debtPayments.findOne({ ref }, P); // someone confirmed it a moment ago
    const left = await debtOf(dp.hostId);
    if (notify && notify.debtPaid) notify.debtPaid(dp.hostId, { paidKobo: amount, creditKobo: credit, leftKobo: left, ref });
    return { ...dp, status: 'paid', creditKobo: credit };
  }

  async function verifyAndConfirm(dp) {
    const gw = gateways.forOrder(dp);
    let data;
    try { data = await gw.verify(dp); }
    catch (e) { if (e.status === 404) throw new HttpError(402, 'We have not received this payment yet.'); throw e; }
    if (data.status !== 'success') {
      if (data.status === 'failed') { await cols.debtPayments.updateOne({ ref: dp.ref, status: 'pending' }, { $set: { status: 'failed' } }); throw new HttpError(402, 'The payment was not completed.'); }
      throw new HttpError(409, 'Your payment is still processing. Check again in a moment.');
    }
    return confirm(dp.ref, { amount: data.amount, currency: data.currency, fees: data.fees, requestedAmount: data.requestedAmount, gatewayPaymentId: data.paymentId });
  }

  async function sweepPending() { // payments left open for a day are closed (a late webhook can still settle them)
    await cols.debtPayments.updateMany({ status: 'pending', createdAt: { $lt: new Date(Date.now() - 86400000) } }, { $set: { status: 'expired' } });
  }
  return { balanceFor, debtOf, quote, start, confirm, verifyAndConfirm, sweepPending, DEBT_REF_RE };
}
module.exports = { createFinance, DEBT_REF_RE, MIN_DEBT_PAYMENT_KOBO };
