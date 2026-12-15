import { cursorValues, keysetPage } from '../../utils/pagination.js';

const COLUMNS = `o.id, o.user_id AS "userId", o.status, o.total_paise AS "totalPaise",
  o.shipping_address AS "shippingAddress", o.created_at AS "createdAt"`;

export async function findById(db, id, { lock = false } = {}) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM orders o WHERE o.id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
  return rows[0];
}

export async function findByKey(db, userId, key) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM orders o WHERE o.user_id = $1 AND o.idempotency_key = $2`, [
    userId,
    key,
  ]);
  return rows[0];
}

export async function listPending(db, userId) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM orders o WHERE o.user_id = $1 AND o.status = 'pending_payment' ORDER BY o.id FOR UPDATE`,
    [userId],
  );
  return rows;
}

export async function insertOrder(db, { userId, totalPaise, shippingAddress, idempotencyKey }) {
  const { rows } = await db.query(
    `INSERT INTO orders AS o (user_id, total_paise, shipping_address, idempotency_key)
     VALUES ($1, $2, $3, $4) RETURNING ${COLUMNS}`,
    [userId, totalPaise, JSON.stringify(shippingAddress), idempotencyKey],
  );
  return rows[0];
}

export const insertItem = (db, orderId, i) =>
  db.query(
    `INSERT INTO order_items (order_id, product_id, seller_id, qty, unit_price_paise, flash_sale_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [orderId, i.productId, i.sellerId, i.qty, i.unitPricePaise, i.flashSaleId],
  );

export const insertSellerOrder = (db, orderId, s) =>
  db.query(
    `INSERT INTO seller_orders (order_id, seller_id, subtotal_paise, commission_paise, payout_paise)
     VALUES ($1, $2, $3, $4, $5)`,
    [orderId, s.sellerId, s.subtotalPaise, s.commissionPaise, s.payoutPaise],
  );

export const insertEvent = (db, { orderId, status, actorId = null, note = null }) =>
  db.query('INSERT INTO order_events (order_id, status, actor_id, note) VALUES ($1, $2, $3, $4)', [
    orderId,
    status,
    actorId,
    note,
  ]);

export const setStatus = (db, id, status) => db.query('UPDATE orders SET status = $2 WHERE id = $1', [id, status]);

export const setSellerOrderStatuses = (db, orderId, status) =>
  db.query('UPDATE seller_orders SET status = $2 WHERE order_id = $1', [orderId, status]);

/** Locks the user's cart row, the first lock of every order-changing transaction. */
export const lockCartOf = (db, userId) =>
  db.query('SELECT id FROM carts WHERE user_id = $1 FOR UPDATE', [userId]);

export async function removePurchased(db, userId, items) {
  for (const { productId, qty } of items) {
    const params = [userId, productId, qty];
    const mine = 'cart_id = (SELECT id FROM carts WHERE user_id = $1) AND product_id = $2';
    // Delete when fully bought, otherwise leave the extra the customer added since.
    await db.query(`DELETE FROM cart_items WHERE ${mine} AND qty <= $3`, params);
    await db.query(`UPDATE cart_items SET qty = qty - $3 WHERE ${mine} AND qty > $3`, params);
  }
}

export async function listItems(db, orderId) {
  const { rows } = await db.query(
    `SELECT oi.product_id AS "productId", oi.seller_id AS "sellerId", oi.qty,
            oi.unit_price_paise AS "unitPricePaise", oi.flash_sale_id AS "flashSaleId",
            p.title, p.slug, p.images ->> 0 AS image
       FROM order_items oi JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = $1 ORDER BY p.title, oi.id`,
    [orderId],
  );
  return rows;
}

/** One package per seller. */
export async function listPackages(db, orderId) {
  const { rows } = await db.query(
    `SELECT so.id, so.seller_id AS "sellerId", s.store_name AS "storeName", s.slug AS "storeSlug",
            so.subtotal_paise AS "subtotalPaise", so.status, so.tracking_number AS "trackingNumber"
       FROM seller_orders so JOIN sellers s ON s.id = so.seller_id
      WHERE so.order_id = $1 ORDER BY s.store_name`,
    [orderId],
  );
  return rows;
}

/** The order page in one query: lines, packages, history and payments as JSON. */
export async function findDetail(db, id) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS},
       COALESCE((SELECT json_agg(json_build_object(
           'productId', oi.product_id, 'sellerId', oi.seller_id, 'qty', oi.qty,
           'unitPricePaise', oi.unit_price_paise, 'flashSaleId', oi.flash_sale_id,
           'title', p.title, 'slug', p.slug, 'image', p.images ->> 0) ORDER BY p.title, oi.id)
         FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = o.id), '[]') AS items,
       COALESCE((SELECT json_agg(json_build_object(
           'id', so.id, 'sellerId', so.seller_id, 'storeName', s.store_name, 'storeSlug', s.slug,
           'subtotalPaise', so.subtotal_paise, 'status', so.status, 'trackingNumber', so.tracking_number)
           ORDER BY s.store_name)
         FROM seller_orders so JOIN sellers s ON s.id = so.seller_id WHERE so.order_id = o.id), '[]') AS packages,
       COALESCE((SELECT json_agg(json_build_object('status', e.status, 'note', e.note, 'createdAt', e.created_at)
           ORDER BY e.created_at, e.id)
         FROM order_events e WHERE e.order_id = o.id), '[]') AS events,
       COALESCE((SELECT json_agg(json_build_object('status', py.status, 'refundedPaise', py.refunded_paise)
           ORDER BY py.created_at, py.id)
         FROM payments py WHERE py.order_id = o.id), '[]') AS payments
       FROM orders o WHERE o.id = $1`,
    [id],
  );
  return rows[0];
}

/** Newest first; continues after a [created_at, id] cursor. */
export async function listByUser(db, { userId, limit, cursor }) {
  const [createdAt = null, id = null] = cursorValues(cursor, 2);
  const { rows } = await db.query(
    `SELECT ${COLUMNS}, (SELECT COALESCE(sum(qty), 0)::int FROM order_items WHERE order_id = o.id) AS "itemCount",
            json_build_array(o.created_at::text, o.id) AS _cursor
       FROM orders o
      WHERE o.user_id = $1 AND ($2::timestamptz IS NULL OR (o.created_at, o.id) < ($2, $3::uuid))
      ORDER BY o.created_at DESC, o.id DESC LIMIT $4`,
    [userId, createdAt, id, limit + 1],
  );
  return keysetPage(rows, limit);
}

// Seller side. Orders that were never paid for are not shown.

const SELLER_VISIBLE = `so.seller_id = $1 AND so.status <> 'pending_payment'
  AND NOT (so.status = 'cancelled')`;

export async function listForSeller(db, { sellerId, limit, cursor }) {
  const [createdAt = null, id = null] = cursorValues(cursor, 2);
  const { rows } = await db.query(
    `SELECT so.id, so.order_id AS "orderId", so.status, so.tracking_number AS "trackingNumber",
            so.subtotal_paise AS "subtotalPaise", so.commission_paise AS "commissionPaise",
            so.payout_paise AS "payoutPaise", o.created_at AS "createdAt",
            o.shipping_address AS "shippingAddress", json_build_array(o.created_at::text, so.id) AS _cursor,
            (SELECT json_agg(json_build_object('title', p.title, 'qty', oi.qty) ORDER BY p.title)
               FROM order_items oi JOIN products p ON p.id = oi.product_id
              WHERE oi.order_id = so.order_id AND oi.seller_id = so.seller_id) AS items
       FROM seller_orders so JOIN orders o ON o.id = so.order_id
      WHERE ${SELLER_VISIBLE} AND ($2::timestamptz IS NULL OR (o.created_at, so.id) < ($2, $3::uuid))
      ORDER BY o.created_at DESC, so.id DESC LIMIT $4`,
    [sellerId, createdAt, id, limit + 1],
  );
  return keysetPage(rows, limit);
}

export async function findSellerOrder(db, id, { lock = false } = {}) {
  const { rows } = await db.query(
    `SELECT id, order_id, seller_id, status, tracking_number AS "trackingNumber"
       FROM seller_orders WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [id],
  );
  return rows[0];
}

export const updateSellerOrder = (db, id, { status, trackingNumber }) =>
  db.query('UPDATE seller_orders SET status = $2, tracking_number = COALESCE($3, tracking_number) WHERE id = $1', [
    id,
    status,
    trackingNumber ?? null,
  ]);

export async function earnings(db, sellerId) {
  const { rows } = await db.query(
    `SELECT COALESCE(sum(subtotal_paise), 0)::bigint AS "grossPaise",
            COALESCE(sum(commission_paise), 0)::bigint AS "commissionPaise",
            COALESCE(sum(payout_paise), 0)::bigint AS "payoutPaise"
       FROM seller_orders
      WHERE seller_id = $1 AND status IN ('paid', 'processing', 'shipped', 'delivered')`,
    [sellerId],
  );
  return rows[0];
}
