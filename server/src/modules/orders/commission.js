/** Rounds down. BigInt keeps the multiplication exact for any amount. */
export const commissionFor = (subtotalPaise, commissionBps) =>
  Number((BigInt(subtotalPaise) * BigInt(commissionBps)) / 10000n);

/** One entry per seller from priced order lines. */
export function splitBySeller(lines) {
  const sellers = new Map();
  for (const line of lines) {
    const entry = sellers.get(line.sellerId) ?? { sellerId: line.sellerId, subtotalPaise: 0, bps: line.commissionBps };
    entry.subtotalPaise += line.unitPricePaise * line.qty;
    sellers.set(line.sellerId, entry);
  }
  return [...sellers.values()].map(({ sellerId, subtotalPaise, bps }) => {
    const commissionPaise = commissionFor(subtotalPaise, bps);
    return { sellerId, subtotalPaise, commissionPaise, payoutPaise: subtotalPaise - commissionPaise };
  });
}

const PROGRESS = ['pending_payment', 'paid', 'processing', 'shipped', 'delivered'];

/** An order has got only as far as its slowest package. */
export const leastAdvanced = (statuses) => PROGRESS.find((status) => statuses.includes(status));
