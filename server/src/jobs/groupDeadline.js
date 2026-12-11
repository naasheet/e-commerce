import { pool, withTransaction } from '../db/pool.js';
import { cancelGroup, lockGroupOrder } from '../modules/group-carts/payments.js';
import * as orderRepo from '../modules/orders/repo.js';
import { finalizePayment } from '../modules/payments/finalize.js';
import { gateway } from '../modules/payments/gateway.js';
import * as paymentRepo from '../modules/payments/repo.js';
import { sendQueuedRefunds } from '../modules/refunds/service.js';
import { every, withJobLock } from './withJobLock.js';

/** A share may have been paid with the browser closed and no webhook: ask before cancelling. */
async function collectPaidShares(orderId) {
  for (const share of await paymentRepo.listByOrder(pool, orderId)) {
    if (share.status === 'captured') continue;
    const attempts = await gateway.listPayments(share.razorpayOrderId);
    let paid = attempts.find((p) => p.status === 'captured');
    const authorized = !paid && attempts.find((p) => p.status === 'authorized');
    if (authorized) paid = await gateway.capture(authorized.id, share.amountPaise);
    if (paid) await finalizePayment(orderId, { razorpayOrderId: share.razorpayOrderId, razorpayPaymentId: paid.id });
  }
}

async function expire(orderId) {
  await collectPaidShares(orderId);
  await withTransaction(async (client) => {
    const { group, order } = await lockGroupOrder(client, await orderRepo.findById(client, orderId));
    if (order.status !== 'pending_payment') return; // the last share arrived in time
    await cancelGroup(client, group, order, 'Not everyone paid before the deadline');
  });
}

/** Cancels group orders past their deadline and sends the refunds that are owed. */
export function closeOverdueGroups() {
  return withJobLock('job:group-deadline', async () => {
    const { rows } = await pool.query(
      `SELECT order_id FROM group_carts WHERE status = 'awaiting_payments' AND payment_deadline <= now()
        ORDER BY payment_deadline LIMIT 50`,
    );
    for (const { order_id: orderId } of rows) {
      try {
        await expire(orderId);
      } catch (error) {
        // Razorpay unreachable, for instance: the next pass tries again.
        console.error(`Could not close group order ${orderId}:`, error.message);
      }
    }
    await sendQueuedRefunds();
  });
}

export const startGroupDeadlines = ({ intervalMs = 10_000 } = {}) =>
  every(intervalMs, 'Group deadlines', closeOverdueGroups);
