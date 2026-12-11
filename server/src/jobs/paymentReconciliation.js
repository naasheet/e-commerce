// Catches payments whose browser closed and whose webhook never arrived.
import { pool } from '../db/pool.js';
import { cancelUnpaidOrder, finalizePayment } from '../modules/payments/finalize.js';
import { gateway } from '../modules/payments/gateway.js';
import * as paymentRepo from '../modules/payments/repo.js';
import { withJobLock } from './withJobLock.js';

const OLDER_THAN_SECONDS = 15 * 60;
const BATCH_SIZE = 50;

async function settle(orderId) {
  const payment = await paymentRepo.findByOrder(pool, orderId);
  const attempts = payment ? await gateway.listPayments(payment.razorpayOrderId) : [];
  let paid = attempts.find((p) => p.status === 'captured');
  const authorized = !paid && attempts.find((p) => p.status === 'authorized');
  if (authorized) paid = await gateway.capture(authorized.id, payment.amountPaise);

  if (paid) await finalizePayment(orderId, { razorpayPaymentId: paid.id });
  else await cancelUnpaidOrder(orderId, { note: 'No payment received in time' });
}

/** One pass. If Razorpay cannot be reached for an order, it is left for the next pass. */
export function reconcilePayments({ olderThanSeconds = OLDER_THAN_SECONDS } = {}) {
  return withJobLock('job:payment-reconciliation', async () => {
    const { rows } = await pool.query(
      `SELECT id FROM orders
        WHERE status = 'pending_payment' AND group_cart_id IS NULL AND created_at <= now() - make_interval(secs => $1)
        ORDER BY created_at LIMIT $2`,
      [olderThanSeconds, BATCH_SIZE],
    );
    let settled = 0;
    for (const { id } of rows) {
      try {
        await settle(id);
        settled += 1;
      } catch (error) {
        console.error(`Could not reconcile order ${id}:`, error.message);
      }
    }
    return settled;
  });
}
