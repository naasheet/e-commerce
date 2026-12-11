// What each person owes. Pure, so the arithmetic can be tested on its own.

/**
 * items carry addedBy, qty and unitPricePaise. Returns Map(userId -> paise) for those who pay.
 * Shipping is split equally; leftover paise go one each to the first payers, so the shares
 * always add up to exactly items plus shipping.
 */
export function computeShares({ items, splitMode, ownerId, shippingPaise = 0 }) {
  const shares = new Map();
  for (const { addedBy, qty, unitPricePaise } of items) {
    const payer = splitMode === 'owner_pays' ? ownerId : addedBy;
    shares.set(payer, (shares.get(payer) ?? 0) + qty * unitPricePaise);
  }

  const payers = [...shares.keys()].sort();
  const each = Math.floor(shippingPaise / payers.length);
  const extra = shippingPaise - each * payers.length;
  payers.forEach((payer, index) => shares.set(payer, shares.get(payer) + each + (index < extra ? 1 : 0)));
  return shares;
}
