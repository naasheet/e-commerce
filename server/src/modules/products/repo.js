import { cursorValues, keysetPage } from '../../utils/pagination.js';

// Seller side: the seller's own rows in any status.

const COLUMNS = `id, seller_id, category_id AS "categoryId", title, slug, description,
  price_paise AS "pricePaise", mrp_paise AS "mrpPaise", images,
  stock_on_hand AS "stockOnHand", stock_reserved AS "stockReserved", status,
  created_at AS "createdAt", updated_at AS "updatedAt"`;

// Only these fields can be updated; the keys come from the validated request.
const UPDATABLE = {
  title: 'title',
  description: 'description',
  categoryId: 'category_id',
  pricePaise: 'price_paise',
  mrpPaise: 'mrp_paise',
  images: 'images',
  status: 'status',
};

export async function findById(db, id, { lock = false } = {}) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM products WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
  return rows[0];
}

/** Newest first; continues after a [created_at, id] cursor. */
export async function listBySeller(db, { sellerId, status, limit, cursor }) {
  const [createdAt = null, id = null] = cursorValues(cursor, 2);
  const { rows } = await db.query(
    `SELECT ${COLUMNS}, json_build_array(created_at::text, id) AS _cursor FROM products
      WHERE seller_id = $1 AND ($2::product_status IS NULL OR status = $2)
        AND ($3::timestamptz IS NULL OR (created_at, id) < ($3, $4::uuid))
      ORDER BY created_at DESC, id DESC LIMIT $5`,
    [sellerId, status ?? null, createdAt, id, limit + 1],
  );
  return keysetPage(rows, limit);
}

/** Returns undefined when the slug is taken. */
export async function insert(db, p) {
  const { rows } = await db.query(
    `INSERT INTO products
       (seller_id, category_id, title, slug, description, price_paise, mrp_paise, images, stock_on_hand, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT (slug) DO NOTHING
     RETURNING ${COLUMNS}`,
    [p.sellerId, p.categoryId, p.title, p.slug, p.description, p.pricePaise, p.mrpPaise,
      JSON.stringify(p.images), p.stock, p.status],
  );
  return rows[0];
}

export async function update(db, id, changes) {
  const keys = Object.keys(changes).filter((key) => Object.hasOwn(UPDATABLE, key));
  const assignments = keys.map((key, i) => `${UPDATABLE[key]} = $${i + 2}`);
  const values = keys.map((key) => (key === 'images' ? JSON.stringify(changes[key]) : changes[key]));
  const { rows } = await db.query(
    `UPDATE products SET ${assignments.join(', ')} WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, ...values],
  );
  return rows[0];
}

export async function setStockOnHand(db, id, stockOnHand) {
  const { rows } = await db.query(`UPDATE products SET stock_on_hand = $2 WHERE id = $1 RETURNING ${COLUMNS}`, [
    id,
    stockOnHand,
  ]);
  return rows[0];
}
