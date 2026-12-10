import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../utils/AppError.js';
import * as cartRepo from '../cart/repo.js';
import { getCart } from '../cart/service.js';
import * as inventoryRepo from '../inventory/repo.js';
import * as inventory from '../inventory/service.js';
import * as orderRepo from '../orders/repo.js';
import { cancelUnpaidOrder } from '../payments/finalize.js';

/** Runs a reservation, collecting what is short instead of stopping at the first failure. */
async function collect(shortages, attempt) {
  try {
    await attempt();
  } catch (error) {
    if (error.code !== 'INSUFFICIENT_STOCK') throw error;
    shortages.push(...error.details.items);
  }
}

async function describeHolds(client, userId) {
  const holds = await cartRepo.listLiveHolds(client, userId);
  return {
    reservationIds: holds.map((h) => h.id),
    // The first hold to run out ends the checkout.
    secondsRemaining: holds.length ? Math.min(...holds.map((h) => h.secondsRemaining)) : 0,
    expiresAt: holds.length
      ? new Date(Date.now() + Math.min(...holds.map((h) => h.secondsRemaining)) * 1000).toISOString()
      : null,
    serverTime: new Date().toISOString(),
    canExtend: holds.length > 0 && holds.every((h) => !h.extended),
    cart: await getCart(userId, client),
  };
}

/**
 * Holds every cart item. Calling it again returns the same holds without restarting the
 * clock; only lines that changed are reserved again, with the same deadline.
 */
export function start(userId) {
  return withTransaction(async (client) => {
    await cartRepo.lockCart(client, userId);
    const items = await cartRepo.listItems(client, userId);
    if (items.length === 0) throw new AppError(400, 'CART_EMPTY', 'Your cart is empty');

    const holds = await inventoryRepo.lockUserHolds(client, userId);
    // Lock every product involved up front, in id order, before changing any of them.
    const productIds = [...new Set([...items, ...holds].map((i) => i.productId))];
    await inventoryRepo.lockProducts(client, productIds);
    const products = new Map((await cartRepo.findProducts(client, productIds)).map((p) => [p.id, p]));

    const live = holds.filter((h) => !h.expired);
    const session = live.filter((h) => h.source === 'checkout').sort((a, b) => a.expiresAt - b.expiresAt)[0];
    const keep = new Set();
    const toReserve = [];

    for (const item of items) {
      const mine = live.filter((h) => h.productId === item.productId);
      const flash = mine.find((h) => h.source === 'flash_sale');
      const saleId = products.get(item.productId)?.saleId;
      const matching = flash ?? (saleId ? null : mine.find((h) => h.source === 'checkout'));
      if (matching && matching.qty === item.qty) keep.add(matching.id);
      else toReserve.push({ ...item, saleId, flash });
    }

    const stale = holds.filter((h) => !keep.has(h.id)).map((h) => h.id);
    if (stale.length) await inventory.release(stale, client);

    const shortages = [];
    const normal = toReserve.filter((i) => !i.saleId);
    if (normal.length) {
      await collect(shortages, () =>
        inventory.reserve(
          normal,
          { userId, source: 'checkout', expiresAt: session?.expiresAt, extended: session?.extended },
          client,
        ),
      );
    }
    for (const { productId, qty, saleId, flash } of toReserve.filter((i) => i.saleId)) {
      await collect(shortages, () =>
        inventory.reserve(
          [{ productId, qty }],
          { userId, source: 'flash_sale', flashSaleId: saleId, expiresAt: flash?.expiresAt, extended: flash?.extended },
          client,
        ),
      );
    }
    // Throwing rolls the whole transaction back: nothing is held unless everything is.
    if (shortages.length) throw inventory.insufficientStock(shortages);

    return describeHolds(client, userId);
  });
}

/** Releases the checkout holds. Flash sale holds belong to the cart and keep their own timer. */
export function cancel(userId) {
  return withTransaction(async (client) => {
    await cartRepo.lockCart(client, userId);
    for (const order of await orderRepo.listPending(client, userId)) {
      await cancelUnpaidOrder(order.id, { client, note: 'Checkout cancelled' });
    }
    const holds = await inventoryRepo.lockUserHolds(client, userId);
    const ids = holds.filter((h) => h.source === 'checkout').map((h) => h.id);
    if (ids.length) await inventory.release(ids, client);
  });
}

export function extend(userId) {
  return withTransaction(async (client) => {
    await cartRepo.lockCart(client, userId);
    const holds = await inventoryRepo.lockUserHolds(client, userId);
    await inventory.extend(holds.filter((h) => !h.expired).map((h) => h.id), client);
    return describeHolds(client, userId);
  });
}
