// Lock order, everywhere: reservations, then products by id, then flash sales by id.
// Following it is what keeps concurrent requests from deadlocking.

export async function lockProducts(db, ids) {
  const { rows } = await db.query(
    `SELECT p.id, p.title, p.price_paise, p.stock_on_hand, p.stock_reserved,
            (p.status = 'active' AND s.status = 'approved') AS sellable
       FROM products p JOIN sellers s ON s.id = p.seller_id
      WHERE p.id = ANY($1::uuid[])
      ORDER BY p.id
        FOR UPDATE OF p`,
    [ids],
  );
  return rows;
}

export async function lockFlashSales(db, ids) {
  const { rows } = await db.query(
    `SELECT id, product_id, sale_qty, sold_qty, reserved_qty, per_user_limit,
            (status = 'approved' AND starts_at <= now() AND ends_at > now()) AS running
       FROM flash_sales WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
    [ids],
  );
  return rows;
}

/** Units of a sale this user is holding or has already bought. */
export async function userSaleQty(db, flashSaleId, userId) {
  const { rows } = await db.query(
    `SELECT COALESCE(sum(qty), 0)::int AS qty FROM stock_reservations
      WHERE flash_sale_id = $1 AND user_id = $2 AND status IN ('active', 'converted')`,
    [flashSaleId, userId],
  );
  return rows[0].qty;
}

export const addReserved = (db, productId, delta) =>
  db.query('UPDATE products SET stock_reserved = stock_reserved + $2 WHERE id = $1', [productId, delta]);

export const addSaleReserved = (db, saleId, delta) =>
  db.query('UPDATE flash_sales SET reserved_qty = reserved_qty + $2 WHERE id = $1', [saleId, delta]);

export const sellReserved = (db, productId, qty) =>
  db.query(
    'UPDATE products SET stock_reserved = stock_reserved - $2, stock_on_hand = stock_on_hand - $2 WHERE id = $1',
    [productId, qty],
  );

export const sellSaleReserved = (db, saleId, qty) =>
  db.query('UPDATE flash_sales SET reserved_qty = reserved_qty - $2, sold_qty = sold_qty + $2 WHERE id = $1', [
    saleId,
    qty,
  ]);

const COLUMNS = `id, product_id AS "productId", user_id AS "userId", qty, source,
  flash_sale_id AS "flashSaleId", group_cart_id AS "groupCartId", order_id AS "orderId",
  status, extended, expires_at AS "expiresAt"`;

export async function insertReservation(db, r) {
  const { rows } = await db.query(
    `INSERT INTO stock_reservations
       (product_id, user_id, qty, source, flash_sale_id, group_cart_id, extended, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, now() + make_interval(secs => $9)))
     RETURNING ${COLUMNS}`,
    [r.productId, r.userId, r.qty, r.source, r.flashSaleId ?? null, r.groupCartId ?? null,
      r.extended ?? false, r.expiresAt ?? null, r.ttlSeconds],
  );
  return rows[0];
}

export async function lockActive(db, ids) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM stock_reservations
      WHERE id = ANY($1::uuid[]) AND status = 'active' ORDER BY id FOR UPDATE`,
    [ids],
  );
  return rows;
}

/** The user's active holds, optionally for one product. expired marks ones not yet swept. */
export async function lockUserHolds(db, userId, productId) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS}, expires_at <= now() AS expired FROM stock_reservations
      WHERE user_id = $1 AND status = 'active' AND source IN ('checkout', 'flash_sale')
        AND ($2::uuid IS NULL OR product_id = $2)
      ORDER BY id FOR UPDATE`,
    [userId, productId ?? null],
  );
  return rows;
}

/** Rows another transaction is working on are skipped, not waited for. */
export async function lockExpired(db, limit) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM stock_reservations
      WHERE status = 'active' AND expires_at <= now()
      ORDER BY expires_at LIMIT $1 FOR UPDATE SKIP LOCKED`,
    [limit],
  );
  return rows;
}

export const setStatus = (db, ids, status, orderId = null) =>
  db.query(
    `UPDATE stock_reservations SET status = $2, order_id = COALESCE($3, order_id) WHERE id = ANY($1::uuid[])`,
    [ids, status, orderId],
  );

export async function extend(db, ids, ttlSeconds) {
  const { rows } = await db.query(
    `UPDATE stock_reservations SET expires_at = now() + make_interval(secs => $2), extended = true
      WHERE id = ANY($1::uuid[]) RETURNING ${COLUMNS}`,
    [ids, ttlSeconds],
  );
  return rows;
}

/** Ties holds to an order and keeps them alive long enough to pay for it. */
export const linkToOrder = (db, ids, orderId, minSeconds) =>
  db.query(
    `UPDATE stock_reservations
        SET order_id = $2, expires_at = GREATEST(expires_at, now() + make_interval(secs => $3))
      WHERE id = ANY($1::uuid[])`,
    [ids, orderId, minSeconds],
  );

export async function lockByOrder(db, orderId) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM stock_reservations WHERE order_id = $1 AND status = 'active' ORDER BY id FOR UPDATE`,
    [orderId],
  );
  return rows;
}

/** Sells units that nobody is holding. */
export async function sellDirect(db, { productId, flashSaleId, qty }) {
  await db.query('UPDATE products SET stock_on_hand = stock_on_hand - $2 WHERE id = $1', [productId, qty]);
  if (flashSaleId) await db.query('UPDATE flash_sales SET sold_qty = sold_qty + $2 WHERE id = $1', [flashSaleId, qty]);
}

export const restock = (db, productId, qty) =>
  db.query('UPDATE products SET stock_on_hand = stock_on_hand + $2 WHERE id = $1', [productId, qty]);
