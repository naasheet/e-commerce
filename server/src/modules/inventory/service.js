// Stock reservations. The only code that changes stock_reserved or a flash sale's counters.
// Every function takes an optional client so it can join the caller's transaction.
import { env } from '../../config/env.js';
import { withTransaction } from '../../db/pool.js';
import { stockChanged } from '../../sockets/emitter.js';
import { AppError } from '../../utils/AppError.js';
import * as repo from './repo.js';

const inTransaction = (client, work) => (client ? work(client) : withTransaction(work));

export const insufficientStock = (items) =>
  new AppError(409, 'INSUFFICIENT_STOCK', 'Some items are not available in the quantity requested', { items });

const expired = () => new AppError(409, 'RESERVATION_EXPIRED', 'Your hold has expired');

/** Adds up quantities by product (or sale), giving one entry per row to be updated. */
function totals(rows, key) {
  const sums = new Map();
  for (const row of rows) {
    if (row[key]) sums.set(row[key], (sums.get(row[key]) ?? 0) + row.qty);
  }
  return sums;
}

/** Locks the product and sale rows behind some reservations, then applies a change to each. */
async function updateStock(client, rows, { product, sale }) {
  const productQty = totals(rows, 'productId');
  const saleQty = totals(rows, 'flashSaleId');
  await repo.lockProducts(client, [...productQty.keys()]);
  if (saleQty.size) await repo.lockFlashSales(client, [...saleQty.keys()]);
  for (const [id, qty] of productQty) await product(client, id, qty);
  for (const [id, qty] of saleQty) await sale(client, id, qty);
  stockChanged(productQty.keys());
}

/** Gives the stock back for rows already locked by the caller. Used by release and expiry. */
export async function giveBack(client, rows, status) {
  if (rows.length === 0) return;
  await updateStock(client, rows, {
    product: (db, id, qty) => repo.addReserved(db, id, -qty),
    sale: (db, id, qty) => repo.addSaleReserved(db, id, -qty),
  });
  await repo.setStatus(client, rows.map((r) => r.id), status);
}

async function findShortages(client, items, products, { userId, flashSaleId }) {
  const byId = new Map(products.map((p) => [p.id, p]));
  let sale;
  let alreadyTaken = 0;
  if (flashSaleId) {
    [sale] = await repo.lockFlashSales(client, [flashSaleId]);
    alreadyTaken = await repo.userSaleQty(client, flashSaleId, userId);
  }

  return items.flatMap(({ productId, qty }) => {
    const product = byId.get(productId);
    const short = (reason, available) => [
      { productId, title: product?.title, requested: qty, available: Math.max(0, available), reason },
    ];
    if (!product?.sellable) return short('unavailable', 0);

    const inStock = product.stock_on_hand - product.stock_reserved;
    if (flashSaleId) {
      if (!sale?.running || sale.product_id !== productId) return short('sale_not_running', 0);
      const withinLimit = sale.per_user_limit - alreadyTaken;
      if (qty > withinLimit) return short('per_user_limit', withinLimit);
      const inSale = sale.sale_qty - sale.sold_qty - sale.reserved_qty;
      if (qty > inSale) return short('sale_sold_out', Math.min(inSale, inStock));
    }
    return qty > inStock ? short('out_of_stock', inStock) : [];
  });
}

/**
 * Holds stock for all items or none. items: [{ productId, qty }]. A flash sale reservation
 * takes one item. expiresAt keeps an existing deadline instead of starting a new one.
 * Throws INSUFFICIENT_STOCK with details.items listing what is short.
 */
export function reserve(items, { userId, source, flashSaleId, groupCartId, expiresAt, extended }, client) {
  const merged = [...totals(items, 'productId')].map(([productId, qty]) => ({ productId, qty }));
  if (merged.some((item) => !Number.isInteger(item.qty) || item.qty < 1)) {
    throw new TypeError('reserve needs positive whole quantities');
  }
  if (flashSaleId && merged.length !== 1) throw new TypeError('A flash sale reservation takes one product');

  return inTransaction(client, async (db) => {
    const products = await repo.lockProducts(db, merged.map((i) => i.productId));
    const shortages = await findShortages(db, merged, products, { userId, flashSaleId });
    if (shortages.length) throw insufficientStock(shortages);

    const created = [];
    for (const item of merged) {
      await repo.addReserved(db, item.productId, item.qty);
      if (flashSaleId) await repo.addSaleReserved(db, flashSaleId, item.qty);
      created.push(
        await repo.insertReservation(db, {
          ...item,
          userId,
          source,
          flashSaleId,
          groupCartId,
          expiresAt,
          extended,
          ttlSeconds: env.RESERVATION_TTL_SECONDS,
        }),
      );
    }
    stockChanged(merged.map((i) => i.productId));
    return created;
  });
}

/** Safe to repeat: reservations that are no longer active are ignored. */
export function release(reservationIds, client) {
  return inTransaction(client, async (db) => {
    const rows = await repo.lockActive(db, reservationIds);
    await giveBack(db, rows, 'released');
    return rows.length;
  });
}

/** Turns holds into sales after payment. All of them must still be active. */
export function convert(reservationIds, orderId, client) {
  return inTransaction(client, async (db) => {
    const rows = await repo.lockActive(db, reservationIds);
    if (rows.length !== new Set(reservationIds).size) throw expired();
    await updateStock(db, rows, { product: repo.sellReserved, sale: repo.sellSaleReserved });
    await repo.setStatus(db, rows.map((r) => r.id), 'converted', orderId);
  });
}

/** Gives holds a fresh deadline, once. The stock is already held, so none needs to be taken. */
export function extend(reservationIds, client) {
  return inTransaction(client, async (db) => {
    const rows = await repo.lockActive(db, reservationIds);
    const now = Date.now();
    if (!rows.length || rows.length !== new Set(reservationIds).size || rows.some((r) => r.expiresAt <= now)) {
      throw expired();
    }
    if (rows.some((r) => r.extended)) {
      throw new AppError(409, 'ALREADY_EXTENDED', 'A hold can only be extended once');
    }

    const products = await repo.lockProducts(db, [...totals(rows, 'productId').keys()]);
    const saleIds = [...totals(rows, 'flashSaleId').keys()];
    const sales = saleIds.length ? await repo.lockFlashSales(db, saleIds) : [];
    if (products.some((p) => !p.sellable) || sales.some((s) => !s.running)) {
      throw new AppError(409, 'CANNOT_EXTEND', 'An item in your hold is no longer on sale');
    }
    return repo.extend(db, rows.map((r) => r.id), env.RESERVATION_TTL_SECONDS);
  });
}

/** Attaches holds to an order awaiting payment. */
export const linkToOrder = (reservationIds, orderId, minSeconds, client) =>
  inTransaction(client, (db) => repo.linkToOrder(db, reservationIds, orderId, minSeconds));

/**
 * Turns an order's lines into sales once it is paid, using its holds where they still exist
 * and free stock where they have run out. lines: [{ productId, flashSaleId, qty }].
 * Returns false, having sold nothing, if the stock is gone.
 */
export function sellForOrder(orderId, lines, client) {
  return inTransaction(client, async (db) => {
    const holds = await repo.lockByOrder(db, orderId);
    const products = await repo.lockProducts(db, lines.map((l) => l.productId));
    const saleIds = lines.map((l) => l.flashSaleId).filter(Boolean);
    const sales = saleIds.length ? await repo.lockFlashSales(db, saleIds) : [];

    const unheld = lines
      .map((line) => ({
        ...line,
        qty: line.qty - holds.filter((h) => h.productId === line.productId).reduce((sum, h) => sum + h.qty, 0),
      }))
      .filter((line) => line.qty > 0);

    const available = unheld.every((line) => {
      const product = products.find((p) => p.id === line.productId);
      const sale = line.flashSaleId && sales.find((s) => s.id === line.flashSaleId);
      return (
        product.stock_on_hand - product.stock_reserved >= line.qty &&
        (!sale || sale.sale_qty - sale.sold_qty - sale.reserved_qty >= line.qty)
      );
    });
    if (!available) {
      await giveBack(db, holds, 'released');
      return false;
    }

    if (holds.length) await convert(holds.map((h) => h.id), orderId, db);
    for (const line of unheld) await repo.sellDirect(db, line);
    stockChanged(unheld.map((l) => l.productId));
    return true;
  });
}

/** Gives back whatever an order is still holding. */
export function releaseForOrder(orderId, client) {
  return inTransaction(client, async (db) => giveBack(db, await repo.lockByOrder(db, orderId), 'released'));
}

/** Returns refunded units to the shelf. lines: [{ productId, qty }]. */
export function restock(lines, client) {
  return inTransaction(client, async (db) => {
    const sums = totals(lines, 'productId');
    await repo.lockProducts(db, [...sums.keys()]);
    for (const [productId, qty] of sums) await repo.restock(db, productId, qty);
    stockChanged(sums.keys());
  });
}
