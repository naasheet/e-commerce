const COLUMNS = `f.id, f.product_id AS "productId", p.title AS "productTitle", p.seller_id AS "sellerId",
  f.sale_price_paise AS "salePricePaise", p.price_paise AS "pricePaise", f.sale_qty AS "saleQty",
  f.sold_qty AS "soldQty", f.reserved_qty AS "reservedQty", f.per_user_limit AS "perUserLimit",
  f.starts_at AS "startsAt", f.ends_at AS "endsAt", f.status, f.created_at AS "createdAt"`;

const FROM = 'FROM flash_sales f JOIN products p ON p.id = f.product_id';

export async function findById(db, id, { lock = false } = {}) {
  const { rows } = await db.query(`SELECT ${COLUMNS} ${FROM} WHERE f.id = $1 ${lock ? 'FOR UPDATE OF f' : ''}`, [id]);
  return rows[0];
}

export async function insert(db, sale) {
  const { rows } = await db.query(
    `INSERT INTO flash_sales
       (product_id, sale_price_paise, sale_qty, per_user_limit, starts_at, ends_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [sale.productId, sale.salePricePaise, sale.saleQty, sale.perUserLimit, sale.startsAt, sale.endsAt, sale.createdBy],
  );
  return findById(db, rows[0].id);
}

/** The newest 100; sellerId and status narrow the list. */
export async function list(db, { sellerId, status }) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} ${FROM}
      WHERE ($1::uuid IS NULL OR p.seller_id = $1) AND ($2::flash_sale_status IS NULL OR f.status = $2)
      ORDER BY f.created_at DESC, f.id LIMIT 100`,
    [sellerId ?? null, status ?? null],
  );
  return rows;
}

export async function hasOverlap(db, { id, productId, startsAt, endsAt }) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM flash_sales
      WHERE product_id = $1 AND id <> $2 AND status = 'approved' AND starts_at < $4 AND ends_at > $3`,
    [productId, id, startsAt, endsAt],
  );
  return rowCount > 0;
}

export const setStatus = (db, id, status) => db.query('UPDATE flash_sales SET status = $2 WHERE id = $1', [id, status]);
