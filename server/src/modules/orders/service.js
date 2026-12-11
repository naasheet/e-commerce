import { env } from '../../config/env.js';
import { pool, withTransaction } from '../../db/pool.js';
import { AppError } from '../../utils/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { logAudit } from '../audit/service.js';
import { assertOwnsSeller } from '../auth/ownership.js';
import { can } from '../auth/permissions.js';
import * as cartRepo from '../cart/repo.js';
import * as inventoryRepo from '../inventory/repo.js';
import * as inventory from '../inventory/service.js';
import { cancelUnpaidOrder } from '../payments/finalize.js';
import { gateway } from '../payments/gateway.js';
import * as paymentRepo from '../payments/repo.js';
import { leastAdvanced, splitBySeller } from './commission.js';
import * as repo from './repo.js';

const PAGE_SIZE = 10;
/** Holds outlast the 15 minutes after which reconciliation decides an unpaid order's fate. */
export const PAYMENT_WINDOW_SECONDS = 20 * 60;

const reservationRequired = () =>
  new AppError(409, 'RESERVATION_REQUIRED', 'Your items are no longer reserved. Please start checkout again.');

/** Prices the cart from the database, using the holds that cover it. */
async function priceFromHolds(client, items, holds) {
  const live = holds.filter((h) => !h.expired);
  const products = await inventoryRepo.lockProducts(client, items.map((i) => i.productId));
  const { rows: details } = await client.query(
    `SELECT p.id, p.seller_id AS "sellerId", s.commission_bps AS "commissionBps"
       FROM products p JOIN sellers s ON s.id = p.seller_id WHERE p.id = ANY($1::uuid[])`,
    [items.map((i) => i.productId)],
  );
  const { rows: sales } = await client.query('SELECT id, sale_price_paise FROM flash_sales WHERE id = ANY($1::uuid[])', [
    live.map((h) => h.flashSaleId).filter(Boolean),
  ]);

  const reservationIds = [];
  const lines = items.map(({ productId, qty }) => {
    const mine = live.filter((h) => h.productId === productId);
    const product = products.find((p) => p.id === productId);
    if (mine.reduce((sum, h) => sum + h.qty, 0) !== qty || !product?.sellable) throw reservationRequired();
    reservationIds.push(...mine.map((h) => h.id));

    const flashSaleId = mine.find((h) => h.flashSaleId)?.flashSaleId ?? null;
    const detail = details.find((d) => d.id === productId);
    const unitPricePaise = flashSaleId ? sales.find((s) => s.id === flashSaleId).sale_price_paise : product.price_paise;
    return { productId, qty, flashSaleId, unitPricePaise, ...detail };
  });
  return { lines, reservationIds };
}

const sameLines = (a, b) => {
  const key = (l) => `${l.productId}:${l.qty}:${l.unitPricePaise}:${l.flashSaleId ?? ''}`;
  return a.map(key).sort().join() === b.map(key).sort().join();
};

async function createOrder({ userId, shippingAddress, idempotencyKey }) {
  return withTransaction(async (client) => {
    await cartRepo.lockCart(client, userId);
    const existing = await repo.findByKey(client, userId, idempotencyKey);
    if (existing) return existing;

    const items = await cartRepo.listItems(client, userId);
    if (!items.length) throw new AppError(400, 'CART_EMPTY', 'Your cart is empty');
    const pending = await repo.listPending(client, userId);
    const holds = await inventoryRepo.lockUserHolds(client, userId);
    const { lines, reservationIds } = await priceFromHolds(client, items, holds);

    // Only one unpaid order at a time: reuse an identical one, replace a different one.
    for (const order of pending) {
      const sameAddress = JSON.stringify(order.shippingAddress) === JSON.stringify(shippingAddress);
      if (sameAddress && sameLines(await repo.listItems(client, order.id), lines)) return order;
      await cancelUnpaidOrder(order.id, { client, releaseStock: false, note: 'Replaced by a newer order' });
    }

    const sellers = splitBySeller(lines);
    const totalPaise = sellers.reduce((sum, s) => sum + s.subtotalPaise, 0);
    const order = await repo.insertOrder(client, { userId, totalPaise, shippingAddress, idempotencyKey });
    for (const line of lines) await repo.insertItem(client, order.id, line);
    for (const seller of sellers) await repo.insertSellerOrder(client, order.id, seller);
    await repo.insertEvent(client, { orderId: order.id, status: order.status, actorId: userId, note: 'Order placed' });
    await inventory.linkToOrder(reservationIds, order.id, PAYMENT_WINDOW_SECONDS, client);
    return order;
  });
}

/** Creates the Razorpay order once; the order row lock stops two requests doing it together. */
async function ensurePayment(orderId) {
  return withTransaction(async (client) => {
    const order = await repo.findById(client, orderId, { lock: true });
    const existing = await paymentRepo.findByOrder(client, orderId);
    if (existing) return { order, payment: existing };
    if (order.status !== 'pending_payment') return { order };

    const created = await gateway.createOrder({ amountPaise: order.totalPaise, receipt: order.id });
    const payment = await paymentRepo.insert(client, {
      orderId,
      payerUserId: order.userId,
      razorpayOrderId: created.id,
      amountPaise: order.totalPaise,
      raw: created,
    });
    return { order, payment };
  });
}

export async function placeOrder({ user, shippingAddress, idempotencyKey }) {
  const created = await createOrder({ userId: user.id, shippingAddress, idempotencyKey });
  const { order, payment } = await ensurePayment(created.id);
  if (order.status === 'cancelled') {
    throw new AppError(409, 'ORDER_CANCELLED', 'That order was cancelled. Please place it again.');
  }
  return {
    orderId: order.id,
    status: order.status,
    keyId: env.RAZORPAY_KEY_ID,
    razorpayOrderId: payment?.razorpayOrderId ?? null,
    amountPaise: order.totalPaise,
    currency: 'INR',
    paymentWindowSeconds: PAYMENT_WINDOW_SECONDS,
    prefill: { name: user.name, email: user.email, contact: user.phone ?? shippingAddress.phone },
  };
}

export async function list(userId, page) {
  const { rows, total } = await repo.listByUser(pool, { userId, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  return paginate(rows.map(({ userId: _owner, ...order }) => order), total, page, PAGE_SIZE);
}

export async function get(user, orderId) {
  const order = await repo.findById(pool, orderId);
  // Someone else's order looks the same as a missing one.
  if (!order || (order.userId !== user.id && !can(user, 'order:read:any'))) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
  }
  const [items, packages, events, payment] = await Promise.all([
    repo.listItems(pool, orderId),
    repo.listPackages(pool, orderId),
    repo.listEvents(pool, orderId),
    paymentRepo.listByOrder(pool, orderId),
  ]);
  const captured = payment.filter((p) => ['captured', 'refunded'].includes(p.status));
  return {
    ...order,
    // Orders from the old group carts have one payment per person.
    payment: payment.length
      ? {
          status: (captured[0] ?? payment.at(-1)).status,
          refundedPaise: captured.reduce((sum, p) => sum + p.refundedPaise, 0),
        }
      : null,
    packages: packages.map((p) => ({ ...p, items: items.filter((i) => i.sellerId === p.sellerId) })),
    events,
  };
}

// Seller side -------------------------------------------------------------------

const requireStore = (user) => {
  if (!user.sellerId) throw new AppError(403, 'NO_STORE', 'Your account has no store');
};

export async function listForSeller(user, page) {
  requireStore(user);
  const limit = PAGE_SIZE;
  const { rows, total } = await repo.listForSeller(pool, { sellerId: user.sellerId, limit, offset: (page - 1) * limit });
  return paginate(rows, total, page, limit);
}

export async function earnings(user) {
  requireStore(user);
  return repo.earnings(pool, user.sellerId);
}

const NEXT_STATUS = { paid: 'processing', processing: 'shipped', shipped: 'delivered' };

/** A seller moves a package one step; the order follows its slowest package. */
export function advance({ user, sellerOrderId, status, trackingNumber, req }) {
  requireStore(user);
  return withTransaction(async (client) => {
    const found = await repo.findSellerOrder(client, sellerOrderId);
    if (!found) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    assertOwnsSeller(found, user);

    // Order before package, so two sellers of one order take turns.
    const order = await repo.findById(client, found.order_id, { lock: true });
    const before = await repo.findSellerOrder(client, sellerOrderId, { lock: true });
    if (NEXT_STATUS[before.status] !== status) {
      throw new AppError(409, 'INVALID_STATUS_CHANGE', `A ${before.status} package cannot become ${status}`);
    }

    await repo.updateSellerOrder(client, sellerOrderId, { status, trackingNumber });
    const packages = await repo.listPackages(client, order.id);
    const orderStatus = leastAdvanced(packages.map((p) => p.status));
    if (orderStatus !== order.status) await repo.setStatus(client, order.id, orderStatus);

    const store = packages.find((p) => p.sellerId === user.sellerId).storeName;
    await repo.insertEvent(client, {
      orderId: order.id,
      status,
      actorId: user.id,
      note: trackingNumber ? `${store}: tracking ${trackingNumber}` : store,
    });
    await logAudit(client, {
      actor: user,
      action: 'seller_order.status_change',
      entityType: 'seller_order',
      entityId: sellerOrderId,
      before: { status: before.status },
      after: { status, trackingNumber, orderStatus },
      req,
    });
    return { id: sellerOrderId, status, trackingNumber: trackingNumber ?? before.trackingNumber, orderStatus };
  });
}
