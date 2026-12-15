// What the cart will look like once the server agrees, shown before it answers.
// Totals follow the server's rule (server/src/modules/cart/pricing.js): itemCount counts every
// unit; subtotal and savings count purchasable lines only.

const totals = (items) => {
  const buyable = items.filter((line) => line.purchasable);
  const sum = (key) => buyable.reduce((total, line) => total + line[key], 0);
  return {
    items,
    itemCount: items.reduce((total, line) => total + line.qty, 0),
    subtotalPaise: sum('lineTotalPaise'),
    savingsPaise: sum('savingsPaise'),
  };
};

const withQty = (line, qty) => ({
  ...line,
  qty,
  lineTotalPaise: line.unitPricePaise * qty,
  savingsPaise: Math.max(0, line.mrpPaise - line.unitPricePaise) * qty,
});

/** A line for a product not yet in the cart, from what its card or page already shows. */
const newLine = (product, qty) =>
  withQty(
    {
      productId: product.id,
      title: product.title,
      slug: product.slug,
      image: product.image ?? product.images?.[0] ?? null,
      unitPricePaise: product.flashSale?.salePricePaise ?? product.pricePaise,
      mrpPaise: product.mrpPaise,
      flashSale: null,
      holdSecondsRemaining: null,
      purchasable: true,
      warnings: [],
    },
    qty,
  );

/**
 * change is { type: 'add', productId, qty, product? } | { type: 'set', productId, qty }
 * | { type: 'remove', productId }. qty is capped at max.
 */
export function applyCartChange(cart, change, max) {
  const items = cart?.items ?? [];
  const current = items.find((line) => line.productId === change.productId);
  if (change.type === 'remove') return totals(items.filter((line) => line !== current));
  if (change.type === 'set') return totals(items.map((line) => (line === current ? withQty(line, change.qty) : line)));
  if (current) return totals(items.map((line) => (line === current ? withQty(line, Math.min(max, line.qty + change.qty)) : line)));
  return change.product ? totals([...items, newLine(change.product, Math.min(max, change.qty))]) : cart;
}
