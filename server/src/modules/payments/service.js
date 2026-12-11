import { createHash } from 'node:crypto';
import { env } from '../../config/env.js';
import { pool, withTransaction } from '../../db/pool.js';
import { AppError } from '../../utils/AppError.js';
import { logAudit } from '../audit/service.js';
import { failShare } from '../group-carts/payments.js';
import * as orderRepo from '../orders/repo.js';
import { recordProviderRefund } from '../refunds/service.js';
import { cancelUnpaidOrder, finalizePayment } from './finalize.js';
import * as repo from './repo.js';
import { isValidSignature } from './signature.js';

const badSignature = () => new AppError(400, 'INVALID_SIGNATURE', 'The payment could not be verified');

const logBadSignature = (action, actor, entityId, after, req) =>
  withTransaction((client) =>
    logAudit(client, { actor, action, entityType: 'payment', entityId, after, req }),
  );

/** Called by the browser after Checkout. The signature proves Razorpay saw the payment. */
export async function verify({ user, orderRef, paymentRef, signature, req }) {
  const payment = await repo.findBy(pool, 'razorpay_order_id', orderRef);
  if (!payment || payment.payerUserId !== user.id) {
    throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found');
  }
  if (!isValidSignature(`${orderRef}|${paymentRef}`, signature, env.RAZORPAY_KEY_SECRET)) {
    console.warn(`[${req.id}] rejected payment signature for ${orderRef}`);
    await logBadSignature('payment.signature_invalid', user, payment.id, { orderRef, paymentRef }, req);
    throw badSignature();
  }
  const order = await finalizePayment(payment.orderId, { razorpayOrderId: orderRef, razorpayPaymentId: paymentRef, req });
  return { orderId: order.id, status: order.status };
}

const handlers = {
  async 'payment.captured'({ payment }, client, req) {
    const entity = payment.entity;
    const ours = await repo.findBy(client, 'razorpay_order_id', entity.order_id);
    if (!ours) return;
    if (entity.amount !== ours.amountPaise) {
      console.warn(`Webhook amount ${entity.amount} does not match order ${ours.orderId}`);
      return;
    }
    await finalizePayment(ours.orderId, { razorpayOrderId: entity.order_id, razorpayPaymentId: entity.id, client, req });
  },

  async 'payment.failed'({ payment }, client) {
    const ours = await repo.findBy(client, 'razorpay_order_id', payment.entity.order_id);
    if (!ours) return;
    const order = await orderRepo.findById(client, ours.orderId);
    if (order.groupCartId) await failShare(client, order, ours.razorpayOrderId);
    else await cancelUnpaidOrder(ours.orderId, { client, note: 'Payment failed' });
  },

  async 'refund.processed'({ refund }, client, req) {
    await recordProviderRefund(refund.entity, client, req);
  },
};

/**
 * Stores each event once and handles it in one transaction. A redelivery of a handled event
 * does nothing; one whose handling failed is tried again.
 */
export async function webhook({ rawBody, signature, eventId, req }) {
  if (!Buffer.isBuffer(rawBody) || !isValidSignature(rawBody, signature, env.RAZORPAY_WEBHOOK_SECRET)) {
    console.warn(`[${req.id}] rejected webhook signature`);
    await logBadSignature('payment.webhook_signature_invalid', null, null, { eventId }, req);
    throw badSignature();
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
  const id = eventId || createHash('sha256').update(rawBody).digest('hex');

  await repo.storeWebhook(pool, id, event);
  return withTransaction(async (client) => {
    const stored = await repo.lockWebhook(client, id);
    if (stored.processed_at) return { duplicate: true };
    await handlers[event.event]?.(event.payload, client, req);
    await repo.markWebhookProcessed(client, id);
    return { duplicate: false };
  });
}
