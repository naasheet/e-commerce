import { pool, withTransaction } from '../../db/pool.js';
import { AppError } from '../../utils/AppError.js';
import { logAudit } from '../audit/service.js';
import { announce } from '../group-carts/events.js';
import * as inventory from '../inventory/service.js';
import * as orderRepo from '../orders/repo.js';
import { gateway } from '../payments/gateway.js';
import * as paymentRepo from '../payments/repo.js';
import * as repo from './repo.js';

const audit = (client, { actor, action, refund, before, req }) =>
  logAudit(client, { actor, action, entityType: 'refund_request', entityId: refund.id, before, after: refund, req });

const notFound = () => new AppError(404, 'REFUND_NOT_FOUND', 'Refund request not found');

export function request({ actor, orderId, amountPaise, reason, req }) {
  return withTransaction(async (client) => {
    const order = await orderRepo.findById(client, orderId, { lock: true });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const captured = (await paymentRepo.listByOrder(client, orderId)).filter((p) => p.status === 'captured');
    if (!captured.length) throw new AppError(409, 'NOT_REFUNDABLE', 'This order has no payment to refund');

    // A refund comes out of one payment; a group order has several.
    let payment;
    let most = 0;
    for (const candidate of captured) {
      const left = candidate.amountPaise - candidate.refundedPaise - (await repo.openAmount(client, candidate.id));
      most = Math.max(most, left);
      if (!payment && amountPaise <= left) payment = candidate;
    }
    if (!payment) throw new AppError(409, 'REFUND_TOO_LARGE', `At most ${most} paise can still be refunded`);
    const refund = await repo.insert(client, { orderId, paymentId: payment.id, amountPaise, reason, requestedBy: actor.id });
    await audit(client, { actor, action: 'refund.request', refund, req });
    return refund;
  });
}

export const list = (status) => repo.list(pool, status);

export function reject({ actor, refundId, req }) {
  return withTransaction(async (client) => {
    const before = await repo.findById(client, refundId, { lock: true });
    if (!before) throw notFound();
    if (!['requested', 'failed'].includes(before.status)) {
      throw new AppError(409, 'INVALID_REFUND_STATUS', `This refund is ${before.status}`);
    }
    const refund = await repo.setStatus(client, refundId, 'rejected', { decidedBy: actor.id });
    await audit(client, { actor, action: 'refund.reject', refund, before, req });
    return refund;
  });
}

/**
 * Records money returned. Safe to repeat. When the whole payment is back the order becomes
 * refunded, and packages that never left return to stock.
 */
async function complete(client, refundId, razorpayRefundId, actor, req) {
  const found = await repo.findById(client, refundId);
  const order = await orderRepo.findById(client, found.orderId, { lock: true });
  const before = await repo.findById(client, refundId, { lock: true });
  if (before.status === 'processed') return before;

  const refund = await repo.setStatus(client, refundId, 'processed', { razorpayRefundId });
  await paymentRepo.addRefunded(client, refund.paymentId, refund.amountPaise);
  const payments = await paymentRepo.listByOrder(client, order.id);
  const full = payments
    .filter((p) => ['captured', 'refunded'].includes(p.status))
    .every((p) => p.refundedPaise >= p.amountPaise);

  if (order.groupCartId) {
    const payer = payments.find((p) => p.id === refund.paymentId).payerUserId;
    await announce(client, order.groupCartId, 'group:payment_update', { userId: payer, status: 'refunded' }, [payer]);
  }

  // A cancelled group order stays cancelled; it never took any stock.
  if (full && !(order.groupCartId && order.status === 'cancelled')) {
    // A cancelled order never took stock, so there is none to return.
    if (order.status !== 'cancelled') {
      const unshipped = (await orderRepo.listPackages(client, order.id))
        .filter((p) => ['paid', 'processing'].includes(p.status))
        .map((p) => p.sellerId);
      const items = await orderRepo.listItems(client, order.id);
      const returning = items.filter((i) => unshipped.includes(i.sellerId));
      if (returning.length) await inventory.restock(returning, client);
    }
    await orderRepo.setStatus(client, order.id, 'refunded');
    await orderRepo.setSellerOrderStatuses(client, order.id, 'refunded');
  }
  await orderRepo.insertEvent(client, {
    orderId: order.id,
    status: full && !order.groupCartId ? 'refunded' : order.status,
    actorId: actor?.id,
    note: `Refunded ₹${(refund.amountPaise / 100).toFixed(2)}`,
  });
  await audit(client, { actor, action: 'refund.processed', refund, before, req });
  return refund;
}

/**
 * Sends an approved refund to Razorpay. The call is made outside a transaction, so the request
 * is first marked processing; a retry looks for an existing refund before making another.
 */
export async function approve({ actor, refundId, req }) {
  const { refund, paymentRef } = await withTransaction(async (client) => {
    const before = await repo.findById(client, refundId, { lock: true });
    if (!before) throw notFound();
    if (!['requested', 'failed'].includes(before.status)) {
      throw new AppError(409, 'INVALID_REFUND_STATUS', `This refund is ${before.status}`);
    }
    const payment = await paymentRepo.findByOrder(client, before.orderId);
    const updated = await repo.setStatus(client, refundId, 'processing', { decidedBy: actor.id });
    await audit(client, { actor, action: 'refund.approve', refund: updated, before, req });
    return { refund: updated, paymentRef: payment.razorpayPaymentId };
  });

  return send(refund, paymentRef, actor, req);
}

/** Sends a refund already marked processing, without ever sending the same one twice. */
async function send(refund, paymentRef, actor, req) {
  let result;
  try {
    const earlier = await gateway.listRefunds(paymentRef);
    result =
      earlier.find((r) => r.notes?.refundRequestId === refund.id) ??
      (await gateway.refund(paymentRef, { amountPaise: refund.amountPaise, notes: { refundRequestId: refund.id } }));
  } catch (error) {
    await withTransaction(async (client) => {
      const failed = await repo.setStatus(client, refund.id, 'failed');
      await audit(client, { actor, action: 'refund.failed', refund: failed, before: refund, req });
    });
    throw error;
  }
  return withTransaction((client) => complete(client, refund.id, result.id, actor, req));
}

/** Refunds the system owes for cancelled group orders; failed ones are tried again. */
export async function sendQueuedRefunds() {
  for (const { id, paymentRef } of await repo.listAutomatic(pool)) {
    try {
      await send(await repo.findById(pool, id), paymentRef, null);
    } catch (error) {
      console.error(`Could not send refund ${id}:`, error.message);
    }
  }
}

/** A refund.processed webhook: finishes our request, or records one made in the dashboard. */
export async function recordProviderRefund(entity, client, req) {
  const known =
    (await repo.findByRazorpayId(client, entity.id)) ??
    (entity.notes?.refundRequestId ? await repo.findById(client, entity.notes.refundRequestId) : undefined);
  if (known) return complete(client, known.id, entity.id, null, req);

  const payment = await paymentRepo.findBy(client, 'razorpay_payment_id', entity.payment_id);
  if (!payment || entity.amount > payment.amountPaise - payment.refundedPaise) return null;
  const refund = await repo.insert(client, {
    orderId: payment.orderId,
    paymentId: payment.id,
    amountPaise: entity.amount,
    reason: 'Refunded in the Razorpay dashboard',
  });
  return complete(client, refund.id, entity.id, null, req);
}
