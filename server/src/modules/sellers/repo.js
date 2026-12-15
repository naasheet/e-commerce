import { cursorValues, keysetPage } from '../../utils/pagination.js';

const COLUMNS = `s.id, s.user_id AS "userId", s.store_name AS "storeName", s.slug, s.status,
  s.commission_bps AS "commissionBps", s.gstin, s.phone, s.created_at AS "createdAt"`;

export async function findByUserId(db, userId) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM sellers s WHERE s.user_id = $1`, [userId]);
  return rows[0];
}

/** lock is 'UPDATE' to change the seller, 'SHARE' to hold its status steady while writing products. */
export async function findById(db, id, { lock } = {}) {
  const suffix = lock === 'UPDATE' ? 'FOR UPDATE' : lock === 'SHARE' ? 'FOR SHARE' : '';
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM sellers s WHERE s.id = $1 ${suffix}`, [id]);
  return rows[0];
}

/** Returns undefined when the slug is taken. */
export async function insert(db, { userId, storeName, slug, gstin, phone }) {
  const { rows } = await db.query(
    `INSERT INTO sellers AS s (user_id, store_name, slug, gstin, phone)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (slug) DO NOTHING
     RETURNING ${COLUMNS}`,
    [userId, storeName, slug, gstin, phone],
  );
  return rows[0];
}

/** Slugs of the seller's products, whose cached pages change with the seller's status. */
export async function productSlugs(db, sellerId) {
  const { rows } = await db.query('SELECT slug FROM products WHERE seller_id = $1', [sellerId]);
  return rows.map((r) => r.slug);
}

export const updateStatus = (db, id, status) => db.query('UPDATE sellers SET status = $2 WHERE id = $1', [id, status]);

export const remove = (db, id) => db.query('DELETE FROM sellers WHERE id = $1', [id]);

/** Newest first; continues after a [created_at, id] cursor. */
export async function list(db, { status, limit, cursor }) {
  const [createdAt = null, id = null] = cursorValues(cursor, 2);
  const { rows } = await db.query(
    `SELECT ${COLUMNS}, u.name AS "ownerName", u.email AS "ownerEmail",
            json_build_array(s.created_at::text, s.id) AS _cursor
       FROM sellers s JOIN users u ON u.id = s.user_id
      WHERE ($1::seller_status IS NULL OR s.status = $1)
        AND ($2::timestamptz IS NULL OR (s.created_at, s.id) < ($2, $3::uuid))
      ORDER BY s.created_at DESC, s.id DESC
      LIMIT $4`,
    [status ?? null, createdAt, id, limit + 1],
  );
  return keysetPage(rows, limit);
}

/** Public store profile; only approved sellers exist on the storefront. */
export async function findStoreBySlug(db, slug) {
  const { rows } = await db.query(
    `SELECT s.store_name AS "storeName", s.slug, s.created_at AS "createdAt",
            (SELECT count(*) FROM products p WHERE p.seller_id = s.id AND p.status = 'active') AS "productCount"
       FROM sellers s WHERE s.slug = $1 AND s.status = 'approved'`,
    [slug],
  );
  return rows[0];
}

/** Sales count paid orders only, so both figures stay 0 until checkout exists. */
export async function summary(db, sellerId) {
  const { rows } = await db.query(
    `SELECT
       (SELECT count(*) FROM products WHERE seller_id = $1 AND status <> 'archived') AS "productCount",
       (SELECT count(*) FROM products
         WHERE seller_id = $1 AND status <> 'archived' AND stock_on_hand - stock_reserved <= 5) AS "lowStockCount",
       (SELECT COALESCE(sum(oi.qty), 0)::bigint FROM order_items oi JOIN orders o ON o.id = oi.order_id
         WHERE oi.seller_id = $1 AND o.status IN ('paid', 'processing', 'shipped', 'delivered')) AS "unitsSold",
       (SELECT COALESCE(sum(so.subtotal_paise), 0)::bigint FROM seller_orders so JOIN orders o ON o.id = so.order_id
         WHERE so.seller_id = $1 AND o.status IN ('paid', 'processing', 'shipped', 'delivered')
           AND o.created_at >= now() - interval '30 days') AS "revenue30dPaise"`,
    [sellerId],
  );
  return rows[0];
}
