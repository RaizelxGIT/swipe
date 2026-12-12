// Paystack Nigeria local pricing: 1.5% + ₦100 (the ₦100 is waived under ₦2,500), capped at ₦2,000.
// Refunds are free but the original transaction fee is NOT returned by Paystack.
const RATE = 0.015, FLAT_KOBO = 10000, FLAT_FREE_BELOW_KOBO = 250000, CAP_KOBO = 200000;

const estimateFeeKobo = amountKobo => {
  if (!(amountKobo > 0)) return 0;
  return Math.min(CAP_KOBO, Math.round(amountKobo * RATE) + (amountKobo >= FLAT_FREE_BELOW_KOBO ? FLAT_KOBO : 0));
};

// Paystack's own "Pass fees to customers" setting (Dashboard > Settings > Preferences > Transaction fees) adds the processing fee
// to what the customer pays, so the organiser still receives the full ticket price. Paystack grosses the amount up so that the fee
// is also covered on the extra amount: charge = ceil((price + flat) / (1 - rate)), or price + cap when the cap applies.
// (Checked against two real Paystack payments: ₦27,500 -> ₦28,020.31 and ₦50,000 -> ₦50,862.95.)
// This estimate is only used to SHOW the customer the fee before they pay; the real figure always comes back from Paystack.
function estimatePassedFeeKobo(amountKobo) {
  if (!(amountKobo > 0)) return 0;
  const flat = amountKobo >= FLAT_FREE_BELOW_KOBO ? FLAT_KOBO : 0;
  if (amountKobo * RATE + flat >= CAP_KOBO) return CAP_KOBO;
  return Math.min(CAP_KOBO, Math.ceil((amountKobo + flat) / (1 - RATE)) - amountKobo);
}

// Who paid the processing fee of an order?
//   totalKobo     what the gateway kept
//   customerKobo  the part the customer paid on top of the ticket price (Paystack fee passing)
//   organizerKobo the part that came out of the organiser's sale (fee passing off, or Interswitch)
function feeParts(order) {
  const amount = (order && order.amountKobo) || 0;
  const total = order && Number.isInteger(order.feeKobo) ? order.feeKobo : estimateFeeKobo(amount);
  const customer = Math.min(total, Math.max(0, (order && order.customerFeeKobo) || 0));
  return { totalKobo: total, customerKobo: customer, organizerKobo: Math.max(0, total - customer) };
}

// What one ticket refunds, and what happens to the processing fee.
//   mode 'buyer'     the customer cancels. They get the TICKET price back; the processing fee they paid is never refunded.
//                    (If the organiser was the one who paid the fee, because fee passing was off, that share is deducted instead.)
//   mode 'organizer' the organiser cancels the event. The customer gets everything back: ticket price AND the processing fee
//                    they paid. The organiser carries the whole fee.
// Returns kobo: refundKobo (sent to the customer), ticketKobo (the ticket-price part of it), customerFeeKobo (the fee part of it),
// feeKobo (processing fee the customer does NOT get back), organizerCostKobo (what the organiser pays for the fee).
function refundBreakdown({ unitKobo, orderAmountKobo, orderFeeKobo, orderCustomerFeeKobo = 0, mode }) {
  const parts = feeParts({ amountKobo: orderAmountKobo, feeKobo: orderFeeKobo, customerFeeKobo: orderCustomerFeeKobo });
  const share = x => (orderAmountKobo > 0 ? Math.round(x * (unitKobo / orderAmountKobo)) : 0);
  const customerShare = share(parts.customerKobo), organizerShare = share(parts.organizerKobo);
  if (mode === 'organizer') return { refundKobo: unitKobo + customerShare, ticketKobo: unitKobo, customerFeeKobo: customerShare, feeKobo: 0, organizerCostKobo: customerShare + organizerShare };
  const ticketKobo = Math.max(0, unitKobo - organizerShare);
  return { refundKobo: ticketKobo, ticketKobo, customerFeeKobo: 0, feeKobo: customerShare + (unitKobo - ticketKobo), organizerCostKobo: 0 };
}
module.exports = { estimateFeeKobo, estimatePassedFeeKobo, feeParts, refundBreakdown };
