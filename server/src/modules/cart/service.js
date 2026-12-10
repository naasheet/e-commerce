import { pool, withTransaction } from '../../db/pool.js';
import { AppError } from '../../utils/AppError.js';
import * as inventoryRepo from '../inventory/repo.js';
import * as inventory from '../inventory/service.js';
import { priceCart } from './pricing.js';
import * as repo from './repo.js';

export const MAX_QTY = 20;
const MAX_LINES = 50;

export async function getCart(userId, db = pool) {
  const items = await repo.listItems(db, userId);
  const products = await repo.findProducts(db, items.map((i) => i.productId));
  const holds = await repo.listLiveHolds(db, userId);
  return priceCart(items, products, holds, { loggedIn: true });
}

/** Prices a guest's cart. Holds nothing. */
export async function preview(items) {
  const products = await repo.findProducts(pool, items.map((i) => i.productId));
  return priceCart(items, products, [], { loggedIn: false });
}

const releaseIds = (client, holds) => (holds.length ? inventory.release(holds.map((h) => h.id), client) : 0);

/**
 * Stores a line's quantity. A product in a running flash sale is held at once; replacing
 * a hold keeps its deadline, so changing the quantity cannot be used to keep stock forever.
 */
async function writeLine(client, { userId, cartId, productId, qty }) {
  if (qty > MAX_QTY) throw new AppError(400, 'QTY_TOO_LARGE', `You can buy at most ${MAX_QTY} of one item`);
  const holds = await inventoryRepo.lockUserHolds(client, userId, productId);
  const [product] = await repo.findProducts(client, [productId]);
  if (!product?.sellable) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'This product is not available');

  const flashHolds = holds.filter((h) => h.source === 'flash_sale');
  if (product.saleId) {
    const current = flashHolds.find((h) => !h.expired);
    await releaseIds(client, holds);
    await inventory.reserve(
      [{ productId, qty }],
      {
        userId,
        source: 'flash_sale',
        flashSaleId: product.saleId,
        expiresAt: current?.expiresAt,
        extended: current?.extended,
      },
      client,
    );
  } else {
    // A flash hold left over from a finished sale is given up when the line changes.
    await releaseIds(client, flashHolds);
    const available = product.available + flashHolds.reduce((sum, h) => sum + h.qty, 0);
    if (available <= 0) throw new AppError(409, 'OUT_OF_STOCK', 'This product is out of stock');
  }
  await repo.upsertItem(client, cartId, productId, qty);
}

async function changeCart(userId, work) {
  return withTransaction(async (client) => {
    const cartId = await repo.lockCart(client, userId);
    await work(client, cartId);
    return getCart(userId, client);
  });
}

export const addItem = (userId, { productId, qty }) =>
  changeCart(userId, async (client, cartId) => {
    const existing = await repo.findItem(client, cartId, productId);
    if (!existing && (await repo.countItems(client, cartId)) >= MAX_LINES) {
      throw new AppError(409, 'CART_FULL', `A cart holds at most ${MAX_LINES} different products`);
    }
    await writeLine(client, { userId, cartId, productId, qty: qty + (existing?.qty ?? 0) });
  });

export const updateItem = (userId, productId, qty) =>
  changeCart(userId, async (client, cartId) => {
    if (!(await repo.findItem(client, cartId, productId))) {
      throw new AppError(404, 'NOT_IN_CART', 'This product is not in your cart');
    }
    await writeLine(client, { userId, cartId, productId, qty });
  });

export const removeItem = (userId, productId) =>
  changeCart(userId, async (client, cartId) => {
    await releaseIds(client, await inventoryRepo.lockUserHolds(client, userId, productId));
    await repo.deleteItem(client, cartId, productId);
  });

/**
 * Adds a guest cart to the account at login. Takes the larger quantity rather than the sum,
 * so repeating it changes nothing. Items that cannot be added are reported, not fatal.
 */
export async function merge(userId, items) {
  const skipped = [];
  for (const { productId, qty } of items) {
    try {
      await changeCart(userId, async (client, cartId) => {
        const existing = await repo.findItem(client, cartId, productId);
        if (existing && existing.qty >= qty) return;
        await writeLine(client, { userId, cartId, productId, qty });
      });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      skipped.push({ productId, message: error.details?.items?.[0]?.reason ?? error.message });
    }
  }
  return { ...(await getCart(userId)), skipped };
}
