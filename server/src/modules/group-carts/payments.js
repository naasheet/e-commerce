// Money for group orders. Runs inside the caller's transaction. Lock order: group cart,
// order, reservations, products, flash sales.
import { logAudit } from '../audit/service.js';
import * as inventory from '../inventory/service.js';
import * as orderRepo from '../orders/repo.js';
import * as paymentRepo from '../payments/repo.js';
import * as refundRepo from '../refunds/repo.js';
import { announce } from './events.js';
import * as repo from './repo.js';
import { computeShares } from './shares.js';

export async function lockGroupOrder(db, found) {
  const group = await repo.findById(db, found.groupCartId, { lock: true });
  return { group, order: await orderRepo.findById(db, found.id, { lock: true }) };
}

/** Everything captured goes back; the refunds are sent to Razorpay after this commits. */
async function queueRefund(db, payment, reason) {
  const amountPaise = payment.amountPaise - payment.refundedPaise;
  const refund = await refundRepo.insert(db, { orderId: payment.orderId, paymentId: payment.id, amountPaise, reason });
  await refundRepo.setStatus(db, refund.id, 'processing');
}

export async function cancelGroup(db, group, order, reason) {
  await inventory.releaseForOrder(order.id, db);
  for (const payment of await paymentRepo.listByOrder(db, order.id)) {
    if (payment.status === 'captured') await queueRefund(db, payment, reason);
  }
  await paymentRepo.markFailed(db, order.id);
  await orderRepo.setStatus(db, order.id, 'cancelled');
  await orderRepo.setSellerOrderStatuses(db, order.id, 'cancelled');
  await orderRepo.insertEvent(db, { orderId: order.id, status: 'cancelled', note: reason });
  await repo.update(db, group.id, { status: 'cancelled' });
  const members = await repo.listMembers(db, group.id);
  await announce(db, group.id, 'group:cancelled', { name: group.name, reason }, members.map((m) => m.userId));
  await logAudit(db, {
    actor: null,
    action: 'group_cart.cancel',
    entityType: 'group_cart',
    entityId: group.id,
    after: { orderId: order.id, reason },
  });
}

/** One person's payment arrived. The last one completes the order. Safe to repeat. */
export async function captureShare(db, found, { razorpayOrderId, razorpayPaymentId, req }) {
  const { group, order } = await lockGroupOrder(db, found);
  const payment = await paymentRepo.findBy(db, 'razorpay_order_id', razorpayOrderId);
  if (payment?.orderId !== order.id || ['captured', 'refunded'].includes(payment.status)) return order;

  await paymentRepo.markCaptured(db, payment.id, razorpayPaymentId);
  if (order.status !== 'pending_payment') {
    await queueRefund(db, { ...payment, status: 'captured' }, 'Paid after the group order was closed');
    return order;
  }
  await announce(db, group.id, 'group:payment_update', { userId: payment.payerUserId, status: 'captured' });

  const items = await repo.listItems(db, group.id);
  const owed = computeShares({ items, splitMode: group.splitMode, ownerId: group.ownerId });
  const payments = await paymentRepo.listByOrder(db, order.id);
  const paid = new Set(payments.filter((p) => p.status === 'captured').map((p) => p.payerUserId));
  if ([...owed.keys()].some((userId) => !paid.has(userId))) return order;

  if (!(await inventory.sellForOrder(order.id, await orderRepo.listItems(db, order.id), db))) {
    await cancelGroup(db, group, order, 'The items are no longer in stock');
    return { ...order, status: 'cancelled' };
  }
  await orderRepo.setStatus(db, order.id, 'paid');
  await orderRepo.setSellerOrderStatuses(db, order.id, 'paid');
  await orderRepo.insertEvent(db, { orderId: order.id, status: 'paid', note: 'All group payments received' });
  await repo.update(db, group.id, { status: 'completed' });
  await announce(db, group.id, 'group:completed');
  await logAudit(db, {
    actor: null,
    action: 'order.paid',
    entityType: 'order',
    entityId: order.id,
    after: { groupCartId: group.id },
    req,
  });
  return { ...order, status: 'paid' };
}

/** A declined attempt does not end the group: the person can try again until the deadline. */
export async function failShare(db, found, razorpayOrderId) {
  const { group, order } = await lockGroupOrder(db, found);
  const payment = await paymentRepo.findBy(db, 'razorpay_order_id', razorpayOrderId);
  if (order.status !== 'pending_payment' || payment?.status !== 'created') return;
  await paymentRepo.setFailed(db, payment.id);
  await announce(db, group.id, 'group:payment_update', { userId: payment.payerUserId, status: 'failed' });
}
