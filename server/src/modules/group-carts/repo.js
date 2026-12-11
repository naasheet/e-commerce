const COLUMNS = `g.id, g.name, g.owner_id AS "ownerId", g.invite_token AS "inviteToken", g.status,
  g.split_mode AS "splitMode", g.max_members AS "maxMembers", g.version, g.order_id AS "orderId",
  g.payment_deadline AS "paymentDeadline",
  ceil(extract(epoch FROM g.payment_deadline - now()))::int AS "secondsRemaining"`;

export async function findById(db, id, { lock = false } = {}) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM group_carts g WHERE g.id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
  return rows[0];
}

export async function findByToken(db, token) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM group_carts g WHERE g.invite_token = $1 FOR UPDATE`, [token]);
  return rows[0];
}

export async function insert(db, { ownerId, name, splitMode, maxMembers, inviteToken }) {
  const { rows } = await db.query(
    `INSERT INTO group_carts AS g (owner_id, name, split_mode, max_members, invite_token)
     VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
    [ownerId, name, splitMode, maxMembers, inviteToken],
  );
  return rows[0];
}

export async function listForUser(db, userId) {
  const { rows } = await db.query(
    `SELECT g.id, g.name, g.status, g.owner_id = $1 AS "isOwner",
            (SELECT count(*) FROM group_cart_members x WHERE x.group_cart_id = g.id) AS "memberCount"
       FROM group_carts g JOIN group_cart_members m ON m.group_cart_id = g.id AND m.user_id = $1
      ORDER BY g.created_at DESC, g.id LIMIT 50`,
    [userId],
  );
  return rows;
}

export async function isMember(db, groupId, userId) {
  const { rowCount } = await db.query('SELECT 1 FROM group_cart_members WHERE group_cart_id = $1 AND user_id = $2', [
    groupId,
    userId,
  ]);
  return rowCount > 0;
}

/** The owner first, then in order of joining. */
export async function listMembers(db, groupId) {
  const { rows } = await db.query(
    `SELECT m.user_id AS "userId", u.name, m.role FROM group_cart_members m JOIN users u ON u.id = m.user_id
      WHERE m.group_cart_id = $1 ORDER BY (m.role = 'owner') DESC, m.joined_at, m.user_id`,
    [groupId],
  );
  return rows;
}

export const addMember = (db, groupId, userId, role = 'member') =>
  db.query('INSERT INTO group_cart_members (group_cart_id, user_id, role) VALUES ($1, $2, $3)', [groupId, userId, role]);

export async function removeMember(db, groupId, userId) {
  await db.query('DELETE FROM group_cart_items WHERE group_cart_id = $1 AND added_by = $2', [groupId, userId]);
  const { rowCount } = await db.query('DELETE FROM group_cart_members WHERE group_cart_id = $1 AND user_id = $2', [
    groupId,
    userId,
  ]);
  return rowCount > 0;
}

/** Prices come from the order once there is one, and from the product until then. */
export async function listItems(db, groupId) {
  const { rows } = await db.query(
    `SELECT i.id, i.product_id AS "productId", i.added_by AS "addedBy", i.qty,
            p.title, p.slug, p.images ->> 0 AS image, p.seller_id AS "sellerId", s.commission_bps AS "commissionBps",
            COALESCE(oi.unit_price_paise, p.price_paise) AS "unitPricePaise",
            p.stock_on_hand - p.stock_reserved AS available,
            (p.status = 'active' AND s.status = 'approved') AS sellable
       FROM group_cart_items i
       JOIN group_carts g ON g.id = i.group_cart_id
       JOIN products p ON p.id = i.product_id
       JOIN sellers s ON s.id = p.seller_id
       LEFT JOIN order_items oi ON oi.order_id = g.order_id AND oi.product_id = i.product_id
      WHERE i.group_cart_id = $1
      ORDER BY p.title, i.id`,
    [groupId],
  );
  return rows;
}

export async function findItem(db, groupId, itemId) {
  const { rows } = await db.query(
    `SELECT i.id, i.added_by AS "addedBy", i.qty, p.title FROM group_cart_items i JOIN products p ON p.id = i.product_id
      WHERE i.group_cart_id = $1 AND i.id = $2`,
    [groupId, itemId],
  );
  return rows[0];
}

/** Adding a product you already added increases your line, up to the maximum. */
export async function upsertItem(db, { groupId, productId, userId, qty, max }) {
  const { rows } = await db.query(
    `INSERT INTO group_cart_items AS i (group_cart_id, product_id, added_by, qty) VALUES ($1, $2, $3, $4)
     ON CONFLICT (group_cart_id, product_id, added_by) DO UPDATE SET qty = LEAST(i.qty + EXCLUDED.qty, $5::int)
     RETURNING id`,
    [groupId, productId, userId, qty, max],
  );
  return rows[0].id;
}

export const setItemQty = (db, itemId, qty) => db.query('UPDATE group_cart_items SET qty = $2 WHERE id = $1', [itemId, qty]);
export const deleteItem = (db, itemId) => db.query('DELETE FROM group_cart_items WHERE id = $1', [itemId]);

export async function update(db, id, { name, maxMembers, splitMode, status, inviteToken }) {
  await db.query(
    `UPDATE group_carts SET name = COALESCE($2, name), max_members = COALESCE($3, max_members),
            split_mode = COALESCE($4::split_mode, split_mode), status = COALESCE($5::group_cart_status, status),
            invite_token = COALESCE($6, invite_token) WHERE id = $1`,
    [id, name ?? null, maxMembers ?? null, splitMode ?? null, status ?? null, inviteToken ?? null],
  );
}

export const startPayment = (db, id, orderId, seconds) =>
  db.query(
    `UPDATE group_carts SET status = 'awaiting_payments', order_id = $2,
            payment_deadline = now() + make_interval(secs => $3) WHERE id = $1`,
    [id, orderId, seconds],
  );

export async function bumpVersion(db, id) {
  const { rows } = await db.query('UPDATE group_carts SET version = version + 1 WHERE id = $1 RETURNING version', [id]);
  return rows[0].version;
}
