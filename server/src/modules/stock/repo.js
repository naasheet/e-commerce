import { query } from '../../db/pool.js';

/**
 * Live stock for products: available units and, during a running sale, sale units left.
 * One query on primary keys and flash_sales_product_idx. Unknown ids are left out.
 */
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
