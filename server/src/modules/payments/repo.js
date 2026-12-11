const COLUMNS = `id, order_id AS "orderId", payer_user_id AS "payerUserId",
  razorpay_order_id AS "razorpayOrderId", razorpay_payment_id AS "razorpayPaymentId",
  amount_paise AS "amountPaise", refunded_paise AS "refundedPaise", status`;

export async function findByOrder(db, orderId) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM payments WHERE order_id = $1 ORDER BY created_at DESC, id LIMIT 1`,
    [orderId],
  );
  return rows[0];
}

export async function findBy(db, column, value) {
  if (!['razorpay_order_id', 'razorpay_payment_id'].includes(column)) throw new TypeError('unknown column');
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM payments WHERE ${column} = $1`, [value]);
  return rows[0];
}

export async function insert(db, { orderId, payerUserId, razorpayOrderId, amountPaise, raw }) {
  const { rows } = await db.query(
    `INSERT INTO payments (order_id, payer_user_id, razorpay_order_id, amount_paise, raw)
     VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
    [orderId, payerUserId, razorpayOrderId, amountPaise, JSON.stringify(raw)],
  );
  return rows[0];
}

export const markCaptured = (db, id, razorpayPaymentId) =>
  db.query(`UPDATE payments SET status = 'captured', razorpay_payment_id = $2 WHERE id = $1`, [id, razorpayPaymentId]);

export const markFailed = (db, orderId) =>
  db.query(`UPDATE payments SET status = 'failed' WHERE order_id = $1 AND status = 'created'`, [orderId]);

export const addRefunded = (db, id, amountPaise) =>
  db.query(
    `UPDATE payments SET refunded_paise = refunded_paise + $2,
            status = CASE WHEN refunded_paise + $2 >= amount_paise THEN 'refunded'::payment_status ELSE status END
      WHERE id = $1`,
    [id, amountPaise],
  );

export const storeWebhook = (db, eventId, payload) =>
  db.query(
    `INSERT INTO webhook_events (provider, event_id, payload) VALUES ('razorpay', $1, $2)
     ON CONFLICT (event_id) DO NOTHING`,
    [eventId, payload],
  );

export async function lockWebhook(db, eventId) {
  const { rows } = await db.query('SELECT processed_at FROM webhook_events WHERE event_id = $1 FOR UPDATE', [eventId]);
  return rows[0];
}

export const markWebhookProcessed = (db, eventId) =>
  db.query('UPDATE webhook_events SET processed_at = now() WHERE event_id = $1', [eventId]);

export async function listByOrder(db, orderId) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM payments WHERE order_id = $1 ORDER BY created_at, id`, [orderId]);
  return rows;
}

export const setFailed = (db, id) => db.query(`UPDATE payments SET status = 'failed' WHERE id = $1`, [id]);
