/**
 * Creates the cart if needed and locks it, so one user's cart and checkout requests
 * run one at a time.
 */
export async function lockCart(db, userId) {
  await db.query('INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING', [userId]);
  const { rows } = await db.query('SELECT id FROM carts WHERE user_id = $1 FOR UPDATE', [userId]);
  return rows[0].id;
}

export async function listItems(db, userId) {
  const { rows } = await db.query(
    `SELECT ci.product_id AS "productId", ci.qty
       FROM cart_items ci JOIN carts c ON c.id = ci.cart_id
      WHERE c.user_id = $1 ORDER BY ci.product_id`,
    [userId],
  );
  return rows;
}

export async function findItem(db, cartId, productId) {
  const { rows } = await db.query('SELECT qty FROM cart_items WHERE cart_id = $1 AND product_id = $2', [
    cartId,
    productId,
  ]);
  return rows[0];
}

export async function countItems(db, cartId) {
  const { rows } = await db.query('SELECT count(*) AS total FROM cart_items WHERE cart_id = $1', [cartId]);
  return rows[0].total;
}

export const upsertItem = (db, cartId, productId, qty) =>
  db.query(
    `INSERT INTO cart_items (cart_id, product_id, qty) VALUES ($1, $2, $3)
     ON CONFLICT (cart_id, product_id) DO UPDATE SET qty = EXCLUDED.qty`,
    [cartId, productId, qty],
  );

export const deleteItem = (db, cartId, productId) =>
  db.query('DELETE FROM cart_items WHERE cart_id = $1 AND product_id = $2', [cartId, productId]);

/** Everything needed to price lines now. Prices always come from here, never from the client. */
export async function findProducts(db, ids) {
  const { rows } = await db.query(
    `SELECT p.id, p.title, p.slug, p.images ->> 0 AS image, s.store_name AS "storeName",
            p.price_paise AS "pricePaise", p.mrp_paise AS "mrpPaise",
            p.stock_on_hand - p.stock_reserved AS available,
            (p.status = 'active' AND s.status = 'approved') AS sellable,
            fs.id AS "saleId", fs.sale_price_paise AS "salePricePaise", fs.per_user_limit AS "perUserLimit",
            fs.remaining AS "saleRemaining",
            ceil(extract(epoch FROM fs.ends_at - now()))::int AS "saleSecondsRemaining"
       FROM products p
       JOIN sellers s ON s.id = p.seller_id
       LEFT JOIN LATERAL (
         SELECT f.id, f.sale_price_paise, f.per_user_limit, f.ends_at,
                f.sale_qty - f.sold_qty - f.reserved_qty AS remaining
           FROM flash_sales f
          WHERE f.product_id = p.id AND f.status = 'approved'
            AND f.starts_at <= now() AND f.ends_at > now() AND f.sold_qty < f.sale_qty
          ORDER BY f.sale_price_paise LIMIT 1
       ) fs ON true
      WHERE p.id = ANY($1::uuid[])`,
    [ids],
  );
  return rows;
}

/** Unexpired holds with the price of the sale they were made under. */
export async function listLiveHolds(db, userId) {
  const { rows } = await db.query(
    `SELECT r.id, r.product_id AS "productId", r.qty, r.source, r.extended,
            f.id AS "saleId", f.sale_price_paise AS "salePricePaise", f.per_user_limit AS "perUserLimit",
            ceil(extract(epoch FROM r.expires_at - now()))::int AS "secondsRemaining"
       FROM stock_reservations r LEFT JOIN flash_sales f ON f.id = r.flash_sale_id
      WHERE r.user_id = $1 AND r.status = 'active' AND r.expires_at > now()
        AND r.source IN ('checkout', 'flash_sale')`,
    [userId],
  );
  return rows;
}
