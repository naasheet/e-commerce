const COLUMNS = `r.id, r.order_id AS "orderId", r.payment_id AS "paymentId", r.amount_paise AS "amountPaise",
  r.reason, r.status, r.razorpay_refund_id AS "razorpayRefundId", r.requested_by AS "requestedBy",
  r.decided_by AS "decidedBy", r.created_at AS "createdAt", r.processed_at AS "processedAt"`;

export async function findById(db, id, { lock = false } = {}) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM refund_requests r WHERE r.id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
  return rows[0];
}

export async function findByRazorpayId(db, razorpayRefundId) {
  const { rows } = await db.query(`SELECT ${COLUMNS} FROM refund_requests r WHERE r.razorpay_refund_id = $1`, [
    razorpayRefundId,
  ]);
  return rows[0];
}

export async function insert(db, r) {
  const { rows } = await db.query(
    `INSERT INTO refund_requests AS r (order_id, payment_id, amount_paise, reason, requested_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING ${COLUMNS}`,
    [r.orderId, r.paymentId, r.amountPaise, r.reason, r.requestedBy ?? null],
  );
  return rows[0];
}

/** Amount already promised to requests that have not finished. */
export async function openAmount(db, paymentId) {
  const { rows } = await db.query(
    `SELECT COALESCE(sum(amount_paise), 0)::bigint AS amount FROM refund_requests
      WHERE payment_id = $1 AND status IN ('requested', 'processing', 'failed')`,
    [paymentId],
  );
  return rows[0].amount;
}

export async function setStatus(db, id, status, { decidedBy, razorpayRefundId } = {}) {
  const { rows } = await db.query(
    `UPDATE refund_requests AS r
        SET status = $2::refund_status,
            decided_by = COALESCE($3, decided_by),
            razorpay_refund_id = COALESCE($4, razorpay_refund_id),
            processed_at = CASE WHEN $2::refund_status = 'processed' THEN now() ELSE processed_at END
      WHERE r.id = $1 RETURNING ${COLUMNS}`,
    [id, status, decidedBy ?? null, razorpayRefundId ?? null],
  );
  return rows[0];
}

export async function list(db, status) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM refund_requests r
      WHERE $1::refund_status IS NULL OR r.status = $1 ORDER BY r.created_at DESC, r.id LIMIT 100`,
    [status ?? null],
  );
  return rows;
}

/** Refunds of cancelled group orders that have not gone through yet. Nobody requested these. */
export async function listAutomatic(db) {
  const { rows } = await db.query(
    `SELECT r.id, p.razorpay_payment_id AS "paymentRef"
       FROM refund_requests r
       JOIN payments p ON p.id = r.payment_id
       JOIN orders o ON o.id = r.order_id AND o.group_cart_id IS NOT NULL AND o.status = 'cancelled'
      WHERE r.requested_by IS NULL AND r.status IN ('processing', 'failed')
      ORDER BY r.created_at LIMIT 100`,
  );
  return rows;
}
