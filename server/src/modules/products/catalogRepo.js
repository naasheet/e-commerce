// Read side of the storefront. Every query goes through VISIBLE, which is what hides
// drafts, archived products and the products of sellers who are not approved.

import { searchVariants } from './searchTerms.js';

const VISIBLE = `
  FROM products p
  JOIN sellers s ON s.id = p.seller_id AND s.status = 'approved'
  LEFT JOIN LATERAL (
    SELECT f.id, f.sale_price_paise, f.sale_qty - f.sold_qty - f.reserved_qty AS remaining, f.per_user_limit,
           f.sale_qty,
           f.ends_at
      FROM flash_sales f
     WHERE f.product_id = p.id AND f.status = 'approved'
       AND f.starts_at <= now() AND f.ends_at > now() AND f.sold_qty < f.sale_qty
     ORDER BY f.sale_price_paise
     LIMIT 1
  ) fs ON true`;

// What the customer would pay right now; used for price filters and sorting.
const EFFECTIVE_PRICE = 'COALESCE(fs.sale_price_paise, p.price_paise)';

const CARD = `
  p.id, p.title, p.slug, p.images ->> 0 AS image,
  p.price_paise AS "pricePaise", p.mrp_paise AS "mrpPaise",
  p.stock_on_hand - p.stock_reserved AS available,
  s.store_name AS "storeName", s.slug AS "storeSlug",
  CASE WHEN fs.id IS NOT NULL THEN json_build_object(
    'id', fs.id, 'salePricePaise', fs.sale_price_paise, 'remaining', fs.remaining, 'saleQty', fs.sale_qty,
    'perUserLimit', fs.per_user_limit, 'endsAt', fs.ends_at,
    'secondsRemaining', ceil(extract(epoch FROM fs.ends_at - now()))::int) END AS "flashSale"`;

const ORDER_BY = {
  price_asc: `${EFFECTIVE_PRICE} ASC`,
  price_desc: `${EFFECTIVE_PRICE} DESC`,
  newest: 'p.created_at DESC',
};

export async function search(db, filters, { limit, offset }) {
  const params = [];
  const param = (value) => `$${params.push(value)}`;
  const where = ["p.status = 'active'"];
  let tsQuery;

  if (filters.q) {
    const variants = searchVariants(filters.q).map((text) => `websearch_to_tsquery('english', ${param(text)})`);
    tsQuery = `(${variants.join(' || ')})`;
    where.push(`p.search_vector @@ ${tsQuery}`);
  }
  if (filters.category) {
    // Includes subcategories.
    where.push(`p.category_id IN (
      WITH RECURSIVE tree AS (
        SELECT id FROM categories WHERE slug = ${param(filters.category)}
        UNION
        SELECT c.id FROM categories c JOIN tree ON c.parent_id = tree.id
      ) SELECT id FROM tree)`);
  }
  if (filters.seller) where.push(`s.slug = ${param(filters.seller)}`);
  if (filters.min_price !== undefined) where.push(`${EFFECTIVE_PRICE} >= ${param(filters.min_price)}`);
  if (filters.max_price !== undefined) where.push(`${EFFECTIVE_PRICE} <= ${param(filters.max_price)}`);
  if (filters.in_stock === 'true') where.push('p.stock_on_hand > p.stock_reserved');

  const body = `${VISIBLE} WHERE ${where.join(' AND ')}`;
  const count = await db.query(`SELECT count(*) AS total ${body}`, params);

  // Relevance needs a search term; without one it falls back to newest.
  const sort = filters.sort ?? (tsQuery ? 'relevance' : 'newest');
  const order =
    sort === 'relevance' && tsQuery
      ? `ts_rank_cd(p.search_vector, ${tsQuery}) DESC, p.created_at DESC`
      : (ORDER_BY[sort] ?? ORDER_BY.newest);

  const { rows } = await db.query(
    // The id tiebreaker keeps pages stable when sort values are equal.
    `SELECT ${CARD} ${body} ORDER BY ${order}, p.id LIMIT ${param(limit)} OFFSET ${param(offset)}`,
    params,
  );
  return { rows, total: count.rows[0].total };
}

export async function findBySlug(db, slug) {
  const { rows } = await db.query(
    `SELECT ${CARD}, p.description, p.images, p.category_id AS "categoryId",
            json_build_object('name', c.name, 'slug', c.slug) AS category,
            s.created_at AS "sellerSince"
       ${VISIBLE}
       JOIN categories c ON c.id = p.category_id
      WHERE p.status = 'active' AND p.slug = $1`,
    [slug],
  );
  return rows[0];
}

export async function related(db, { categoryId, productId, limit }) {
  const { rows } = await db.query(
    `SELECT ${CARD} ${VISIBLE}
      WHERE p.status = 'active' AND p.category_id = $1 AND p.id <> $2
      ORDER BY (p.stock_on_hand > p.stock_reserved) DESC, p.created_at DESC, p.id
      LIMIT $3`,
    [categoryId, productId, limit],
  );
  return rows;
}

export async function liveFlashSales(db, limit) {
  const { rows } = await db.query(
    `SELECT ${CARD} ${VISIBLE}
      WHERE p.status = 'active' AND fs.id IS NOT NULL AND p.stock_on_hand > p.stock_reserved
      ORDER BY fs.ends_at, p.id
      LIMIT $1`,
    [limit],
  );
  return rows;
}

/** Approved sales that have not started, soonest first. */
export async function upcomingFlashSales(db, limit) {
  const { rows } = await db.query(
    `SELECT p.id, p.title, p.slug, p.images ->> 0 AS image,
            p.price_paise AS "pricePaise", p.mrp_paise AS "mrpPaise", s.store_name AS "storeName",
            s.slug AS "storeSlug", f.sale_price_paise AS "salePricePaise", f.starts_at AS "startsAt",
            ceil(extract(epoch FROM f.starts_at - now()))::int AS "secondsUntilStart"
       FROM flash_sales f
       JOIN products p ON p.id = f.product_id AND p.status = 'active'
       JOIN sellers s ON s.id = p.seller_id AND s.status = 'approved'
      WHERE f.status = 'approved' AND f.starts_at > now()
      ORDER BY f.starts_at, f.id LIMIT $1`,
    [limit],
  );
  return rows;
}

/** Units paid for in the last hour, leaving out orders that were cancelled or refunded since. */
export async function boughtLastHour(db, productId) {
  const { rows } = await db.query(
    `SELECT COALESCE(sum(oi.qty), 0)::int AS qty
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id AND o.status IN ('paid', 'processing', 'shipped', 'delivered')
      WHERE oi.product_id = $1
        AND EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = o.id AND e.status = 'paid'
                       AND e.created_at > now() - interval '1 hour')`,
    [productId],
  );
  return rows[0].qty;
}
