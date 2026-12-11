// Many changes to one product within the batch window become one message, carrying the
// values read from the database at the moment of sending.
import { query } from '../db/pool.js';
import { productRoom } from './rooms.js';

export const BATCH_MS = 250;

const pending = new Set();
let timer = null;

export async function readStock(productIds) {
  const { rows } = await query(
    `SELECT p.id AS "productId", p.stock_on_hand - p.stock_reserved AS available, fs.remaining
       FROM products p
       LEFT JOIN LATERAL (
         SELECT f.sale_qty - f.sold_qty - f.reserved_qty AS remaining FROM flash_sales f
          WHERE f.product_id = p.id AND f.status = 'approved'
            AND f.starts_at <= now() AND f.ends_at > now() AND f.sold_qty < f.sale_qty
          ORDER BY f.sale_price_paise LIMIT 1
       ) fs ON true
      WHERE p.id = ANY($1::uuid[])`,
    [productIds],
  );
  return rows.map(({ productId, available, remaining }) => ({
    productId,
    available,
    flashSale: remaining === null ? null : { remaining },
  }));
}

export function queueStockUpdate(io, productId) {
  pending.add(productId);
  timer ??= setTimeout(async () => {
    timer = null;
    // Nothing is read for products nobody is looking at.
    const ids = [...pending].filter((id) => io.sockets.adapter.rooms.has(productRoom(id)));
    pending.clear();
    if (!ids.length) return;
    try {
      for (const update of await readStock(ids)) io.to(productRoom(update.productId)).emit('stock:update', update);
    } catch (error) {
      console.error('Stock broadcast failed:', error.message);
    }
  }, BATCH_MS);
}
