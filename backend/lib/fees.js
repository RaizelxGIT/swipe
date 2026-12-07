// Paystack Nigeria local pricing: 1.5% + ₦100 (the ₦100 is waived under ₦2,500), capped at ₦2,000.
// Refunds are free but the original transaction fee is NOT returned by Paystack.
const estimateFeeKobo = amountKobo => {
  if (!(amountKobo > 0)) return 0;
  return Math.min(200000, Math.round(amountKobo * 0.015) + (amountKobo >= 250000 ? 10000 : 0));
};

// What one ticket costs to refund. Buyer-requested refunds pass the (non-refundable) processing fee share to the buyer.
// Organiser-cancelled events refund buyers in full, so the organiser carries that fee instead.
function refundBreakdown({ unitKobo, orderAmountKobo, orderFeeKobo, mode }) {
  const fee = orderFeeKobo === undefined || orderFeeKobo === null ? estimateFeeKobo(orderAmountKobo) : orderFeeKobo;
  const feeShare = orderAmountKobo > 0 ? Math.round(fee * (unitKobo / orderAmountKobo)) : 0;
  if (mode === 'organizer') return { refundKobo: unitKobo, feeKobo: feeShare, organizerCostKobo: feeShare };
  const refundKobo = Math.max(0, unitKobo - feeShare);
  return { refundKobo, feeKobo: unitKobo - refundKobo, organizerCostKobo: 0 };
}
module.exports = { estimateFeeKobo, refundBreakdown };
