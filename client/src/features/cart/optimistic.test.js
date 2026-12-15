import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCartChange } from './optimistic.js';

const line = (productId, qty, unit, mrp, purchasable = true) => ({
  productId, qty, unitPricePaise: unit, mrpPaise: mrp, lineTotalPaise: unit * qty,
  savingsPaise: (mrp - unit) * qty, purchasable, warnings: [],
});
const cart = { items: [line('a', 1, 100, 150), line('b', 2, 50, 50, false)], itemCount: 3, subtotalPaise: 100, savingsPaise: 50 };

test('add to an existing line, capped, with totals over purchasable lines only', () => {
  const next = applyCartChange(cart, { type: 'add', productId: 'a', qty: 2 }, 20);
  assert.deepEqual([next.itemCount, next.subtotalPaise, next.savingsPaise], [5, 300, 150]);
  assert.equal(applyCartChange(cart, { type: 'add', productId: 'a', qty: 30 }, 20).items[0].qty, 20);
});

test('add a new product from its card, at the sale price when there is one', () => {
  const product = { id: 'c', title: 'C', slug: 'c', pricePaise: 400, mrpPaise: 500, flashSale: { salePricePaise: 300 } };
  const next = applyCartChange(cart, { type: 'add', productId: 'c', qty: 1, product }, 20);
  assert.deepEqual([next.items.length, next.itemCount, next.subtotalPaise, next.savingsPaise], [3, 4, 400, 250]);
  assert.equal(applyCartChange(cart, { type: 'add', productId: 'c', qty: 1 }, 20), cart, 'unknown product: unchanged');
});

test('set and remove', () => {
  assert.deepEqual(applyCartChange(cart, { type: 'set', productId: 'a', qty: 3 }).subtotalPaise, 300);
  const removed = applyCartChange(cart, { type: 'remove', productId: 'a' });
  assert.deepEqual([removed.items.length, removed.itemCount, removed.subtotalPaise], [1, 2, 0]);
});
