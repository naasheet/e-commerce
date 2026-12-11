// The only two ways an unpaid order ends. Verify, the webhook and reconciliation all come
// through here, so each is safe to run any number of times.
import { withTransaction } from '../../db/pool.js';
import { logAudit } from '../audit/service.js';
import * as inventory from '../inventory/service.js';
import * as orderRepo from '../orders/repo.js';
import * as refundRepo from '../refunds/repo.js';
import * as repo from './repo.js';

const inTransaction = (client, work) => (client ? work(client) : withTransaction(work));

const SETTLED = ['paid', 'processing', 'shipped', 'delivered', 'refunded'];

/** Cart row first, then the order: the lock order of every transaction that changes orders. */
async function lockOrder(db, orderId) {
  const order = await orderRepo.findById(db, orderId);
  if (!order) return null;
  await orderRepo.lockCartOf(db, order.userId);
  return orderRepo.findById(db, orderId, { lock: true });
}

/**
 * Marks a captured payment's order as paid. Also accepts a cancelled order, because money can
 * arrive late: it is honoured if the stock is still there, and queued for refund if not.
 */
export function finalizePayment(orderId, { razorpayPaymentId, razorpayOrderId, client, req } = {}) {
  return inTransaction(client, async (db) => {
    const order = await lockOrder(db, orderId);
    if (!order) return null;
    const payment = razorpayOrderId
      ? await repo.findBy(db, 'razorpay_order_id', razorpayOrderId)
      : await repo.findByOrder(db, orderId);
    // A cancelled order with a captured payment has already been dealt with.
    if (payment?.orderId !== orderId || SETTLED.includes(order.status) || payment.status === 'captured') return order;

    const items = await orderRepo.listItems(db, orderId);
    // Orders from the old group carts were paid in shares: one share never pays for the whole order.
    const sold = payment.amountPaise >= order.totalPaise && (await inventory.sellForOrder(orderId, items, db));
    if (!sold) await inventory.releaseForOrder(orderId, db);
    await repo.markCaptured(db, payment.id, razorpayPaymentId);

    const status = sold ? 'paid' : 'cancelled';
    const note = sold ? 'Payment received' : 'Paid after the stock was gone. A refund has been requested.';
    await orderRepo.setStatus(db, orderId, status);
    await orderRepo.setSellerOrderStatuses(db, orderId, status);
    await orderRepo.insertEvent(db, { orderId, status, note });
    if (sold) {
      await orderRepo.removePurchased(db, order.userId, items);
    } else {
      await refundRepo.insert(db, {
        orderId,
        paymentId: payment.id,
        amountPaise: payment.amountPaise,
        reason: note,
      });
    }
    await logAudit(db, {
      actor: null,
      action: sold ? 'order.paid' : 'order.paid_without_stock',
      entityType: 'order',
      entityId: orderId,
      before: { status: order.status },
      after: { status, razorpayPaymentId },
      req,
    });
    return { ...order, status };
  });
}

/** Cancels an order still awaiting payment. releaseStock is false when a newer order takes over its holds. */
export function cancelUnpaidOrder(orderId, { note, client, releaseStock = true } = {}) {
  return inTransaction(client, async (db) => {
    const order = await lockOrder(db, orderId);
    if (!order || order.status !== 'pending_payment') return order;
    if (releaseStock) await inventory.releaseForOrder(orderId, db);
    await repo.markFailed(db, orderId);
    await orderRepo.setStatus(db, orderId, 'cancelled');
    await orderRepo.setSellerOrderStatuses(db, orderId, 'cancelled');
    await orderRepo.insertEvent(db, { orderId, status: 'cancelled', note });
    return { ...order, status: 'cancelled' };
  });
}
