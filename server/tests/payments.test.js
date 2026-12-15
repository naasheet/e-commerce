import './env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import bcrypt from 'bcrypt';

const { env } = await import('../src/config/env.js');
const { AppError } = await import('../src/utils/AppError.js');
const { createApp } = await import('../src/app.js');
const { migrate } = await import('../src/db/migrate.js');
const { pool } = await import('../src/db/pool.js');
const { closeRedis } = await import('../src/lib/redis.js');
const { gateway } = await import('../src/modules/payments/gateway.js');
const { sign } = await import('../src/modules/payments/signature.js');
const { reconcilePayments } = await import('../src/jobs/paymentReconciliation.js');
const { expireReservations } = await import('../src/jobs/reservationExpiry.js');
const { commissionFor } = await import('../src/modules/orders/commission.js');

const run = randomUUID().slice(0, 8);
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const all = async (sql, params) => (await pool.query(sql, params)).rows;

/** Stands in for Razorpay: records calls and lets a test decide what was paid. */
const razorpay = { orders: [], refunds: [], payments: new Map(), failRefunds: false };
Object.assign(gateway, {
  createOrder: async ({ amountPaise, receipt }) => {
    const order = { id: `order_${randomUUID().slice(0, 14)}`, amount: amountPaise, receipt };
    razorpay.orders.push(order);
    return order;
  },
  listPayments: async (orderId) => razorpay.payments.get(orderId) ?? [],
  capture: async (id) => ({ id, status: 'captured' }),
  listRefunds: async (paymentId) => razorpay.refunds.filter((r) => r.payment_id === paymentId),
  refund: async (paymentId, { amountPaise, notes }) => {
    if (razorpay.failRefunds) throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Razorpay is down');
    const refund = { id: `rfnd_${randomUUID().slice(0, 14)}`, payment_id: paymentId, amount: amountPaise, notes };
    razorpay.refunds.push(refund);
    return refund;
  },
});

let server;
let base;
let categoryId;
let passwordHash;
let admin;
let support;
let stores;
let counter = 0;

async function signIn(role = 'customer') {
  counter += 1;
  const email = `u${counter}-${run}@pay.test`;
  const { id } = await one('INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4) RETURNING id', [
    email,
    passwordHash,
    'Test',
    role,
  ]);
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Correct-horse-1' }),
  });
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return {
    id,
    async send(method, path, body, headers = {}) {
      const response = await fetch(`${base}/api${path}`, {
        method,
        headers: { cookie, ...(body && { 'content-type': 'application/json' }), ...headers },
        body: body && JSON.stringify(body),
      });
      const text = await response.text();
      const sql = Number(response.headers.get('x-sql-queries'));
      return { status: response.status, body: text ? JSON.parse(text) : null, sql };
    },
  };
}

async function makeStore(commissionBps) {
  const user = await signIn('seller');
  const { id } = await one(
    `INSERT INTO sellers (user_id, store_name, slug, status, commission_bps) VALUES ($1, $2, $2, 'approved', $3) RETURNING id`,
    [user.id, `store-${commissionBps}-${counter}-${run}`, commissionBps],
  );
  return { ...user, sellerId: id };
}

async function makeProduct(store, price, stock = 10) {
  counter += 1;
  return one(
    `INSERT INTO products (seller_id, category_id, title, slug, price_paise, mrp_paise, stock_on_hand, status)
     VALUES ($1, $2, $3, $3, $4, $4, $5, 'active') RETURNING id`,
    [store.sellerId, categoryId, `item-${counter}-${run}`, price, stock],
  );
}

const address = { name: 'Asha', phone: '9876543210', line1: '1 MG Road', city: 'Pune', state: 'MH', pincode: '411001' };

/** A customer with the given lines in the cart, checked out and with an order placed. */
async function placeOrder(lines, { user, key = randomUUID() } = {}) {
  const buyer = user ?? (await signIn());
  for (const [product, qty] of lines) await buyer.send('POST', '/cart/items', { productId: product.id, qty });
  const checkout = await buyer.send('POST', '/checkout/start');
  assert.equal(checkout.status, 200, JSON.stringify(checkout.body));
  const place = () => buyer.send('POST', '/orders', { shippingAddress: address }, { 'idempotency-key': key });
  const response = await place();
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return { buyer, place, ...response.body };
}

const proof = (order, paymentId = `pay_${randomUUID().slice(0, 14)}`) => ({
  razorpay_order_id: order.razorpayOrderId,
  razorpay_payment_id: paymentId,
  razorpay_signature: sign(`${order.razorpayOrderId}|${paymentId}`, env.RAZORPAY_KEY_SECRET),
});

async function pay(order) {
  const body = proof(order);
  const response = await order.buyer.send('POST', '/payments/verify', body);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return body.razorpay_payment_id;
}

async function deliver(event, payload, { eventId = `evt-${run}-${randomUUID()}`, signature } = {}) {
  const raw = JSON.stringify({ event, payload });
  const response = await fetch(`${base}/api/payments/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-razorpay-event-id': eventId,
      'x-razorpay-signature': signature ?? sign(raw, env.RAZORPAY_WEBHOOK_SECRET),
    },
    body: raw,
  });
  return response.status;
}

const captured = (order, paymentId) => ({
  payment: { entity: { id: paymentId, order_id: order.razorpayOrderId, amount: order.amountPaise } },
});

const stock = (p) => one('SELECT stock_on_hand AS "onHand", stock_reserved AS reserved FROM products WHERE id = $1', [p.id]);
const status = async (order) => (await one('SELECT status FROM orders WHERE id = $1', [order.orderId])).status;
const eventCount = async (order) =>
  (await one('SELECT count(*)::int AS n FROM order_events WHERE order_id = $1', [order.orderId])).n;
const auditActions = async (entityId) =>
  (await all('SELECT action FROM audit_logs WHERE entity_id = $1 ORDER BY id', [entityId])).map((r) => r.action);

/** Makes an order's holds run out, as if the customer took too long. */
async function lapse(order) {
  await pool.query(`UPDATE stock_reservations SET expires_at = now() - interval '1 second' WHERE order_id = $1`, [
    order.orderId,
  ]);
  await expireReservations();
}

before(async () => {
  await migrate({ log: () => {} });
  server = createApp({ authRateLimit: 1000 }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  passwordHash = await bcrypt.hash('Correct-horse-1', 4);
  categoryId = (await one('INSERT INTO categories (name, slug) VALUES ($1, $1) RETURNING id', [`pay-${run}`])).id;
  admin = await signIn('admin');
  support = await signIn('support');
  stores = [await makeStore(1000), await makeStore(1250)];
});

beforeEach(() => {
  razorpay.failRefunds = false;
});

after(async () => {
  server.close();
  const users = `SELECT id FROM users WHERE email LIKE '%-${run}@pay.test'`;
  const orders = `SELECT id FROM orders WHERE user_id IN (${users})`;
  const products = `SELECT p.id FROM products p JOIN sellers s ON s.id = p.seller_id WHERE s.user_id IN (${users})`;
  for (const sql of [
    `DELETE FROM order_events WHERE order_id IN (${orders})`,
    `DELETE FROM refund_requests WHERE order_id IN (${orders})`,
    `DELETE FROM payments WHERE order_id IN (${orders})`,
    `DELETE FROM seller_orders WHERE order_id IN (${orders})`,
    `DELETE FROM order_items WHERE order_id IN (${orders})`,
    `DELETE FROM stock_reservations WHERE product_id IN (${products})`,
    `DELETE FROM orders WHERE user_id IN (${users})`,
    `DELETE FROM carts WHERE user_id IN (${users})`,
    `DELETE FROM flash_sales WHERE product_id IN (${products})`,
    `DELETE FROM products WHERE id IN (${products})`,
    `DELETE FROM sellers WHERE user_id IN (${users})`,
    `DELETE FROM webhook_events WHERE event_id LIKE 'evt-${run}%'`,
    `DELETE FROM categories WHERE slug = 'pay-${run}'`,
    `DELETE FROM users WHERE email LIKE '%-${run}@pay.test'`,
  ]) {
    await pool.query(sql);
  }
  await Promise.all([pool.end(), closeRedis()]);
});

describe('placing an order', () => {
  it('splits a two-seller cart with exact commission, rounding down', async () => {
    const [a, b] = [await makeProduct(stores[0], 33333), await makeProduct(stores[1], 99999)];
    const order = await placeOrder([[a, 2], [b, 1]]);
    assert.equal(order.amountPaise, 66666 + 99999);
    assert.equal(razorpay.orders.at(-1).receipt, order.orderId);

    const split = await all(
      `SELECT seller_id, subtotal_paise AS s, commission_paise AS c, payout_paise AS p FROM seller_orders WHERE order_id = $1`,
      [order.orderId],
    );
    const bySeller = Object.fromEntries(split.map((r) => [r.seller_id, [r.s, r.c, r.p]]));
    assert.deepEqual(bySeller[stores[0].sellerId], [66666, 6666, 60000]);
    assert.deepEqual(bySeller[stores[1].sellerId], [99999, 12499, 87500]);
    assert.equal(commissionFor(9_000_000_000_001, 1250), 1_125_000_000_000);
  });

  it('is idempotent, even when the same key is sent at once', async () => {
    const product = await makeProduct(stores[0], 10000);
    const key = randomUUID();
    const order = await placeOrder([[product, 1]], { key });
    const repeats = await Promise.all([order.place(), order.place(), order.place()]);
    assert.ok(repeats.every((r) => r.body.orderId === order.orderId && r.body.razorpayOrderId === order.razorpayOrderId));
    const { n } = await one('SELECT count(*)::int AS n FROM orders WHERE user_id = $1', [order.buyer.id]);
    assert.equal(n, 1);
    assert.equal(razorpay.orders.filter((o) => o.receipt === order.orderId).length, 1);
  });

  it('needs a key, a valid address and an active reservation', async () => {
    const product = await makeProduct(stores[0], 10000);
    const buyer = await signIn();
    await buyer.send('POST', '/cart/items', { productId: product.id, qty: 1 });
    const post = (body, headers) => buyer.send('POST', '/orders', body, headers);
    const key = { 'idempotency-key': randomUUID() };
    assert.equal((await post({ shippingAddress: address })).status, 400);
    assert.equal((await post({ shippingAddress: { ...address, pincode: '12' } }, key)).status, 400);
    assert.equal((await post({ shippingAddress: address }, key)).body.error.code, 'RESERVATION_REQUIRED');
  });
});

describe('verifying a payment', () => {
  it('marks the order paid, takes the stock, empties the cart and is safe to repeat', async () => {
    const product = await makeProduct(stores[0], 10000);
    const order = await placeOrder([[product, 3]]);
    assert.deepEqual(await stock(product), { onHand: 10, reserved: 3 });

    const body = proof(order);
    const [first, second] = await Promise.all([1, 2].map(() => order.buyer.send('POST', '/payments/verify', body)));
    assert.deepEqual([first.body.status, second.body.status], ['paid', 'paid']);
    assert.deepEqual(await stock(product), { onHand: 7, reserved: 0 });
    assert.equal((await order.buyer.send('GET', '/cart')).body.items.length, 0);
    assert.equal(await eventCount(order), 2);
  });

  it('rejects and logs a tampered signature, and hides other people\'s payments', async () => {
    const product = await makeProduct(stores[0], 10000);
    const order = await placeOrder([[product, 1]]);
    const body = { ...proof(order), razorpay_payment_id: 'pay_someone_else' };
    const response = await order.buyer.send('POST', '/payments/verify', body);
    assert.equal(response.body.error.code, 'INVALID_SIGNATURE');
    assert.equal(await status(order), 'pending_payment');
    const payment = await one('SELECT id FROM payments WHERE order_id = $1', [order.orderId]);
    assert.deepEqual(await auditActions(payment.id), ['payment.signature_invalid']);

    const stranger = await signIn();
    assert.equal((await stranger.send('POST', '/payments/verify', proof(order))).status, 404);
    assert.equal((await stranger.send('GET', `/orders/${order.orderId}`)).status, 404);
    assert.equal((await support.send('GET', `/orders/${order.orderId}`)).status, 200);
  });
});

describe('webhook', () => {
  it('finalises a payment the browser never reported, and ignores a redelivery', async () => {
    const product = await makeProduct(stores[0], 10000);
    const order = await placeOrder([[product, 2]]);
    const eventId = `evt-${run}-once`;
    assert.equal(await deliver('payment.captured', captured(order, 'pay_hook_1'), { eventId }), 200);
    assert.equal(await status(order), 'paid');
    const before = [await stock(product), await eventCount(order)];

    assert.equal(await deliver('payment.captured', captured(order, 'pay_hook_1'), { eventId }), 200);
    // A second event about the same payment changes nothing either.
    assert.equal(await deliver('payment.captured', captured(order, 'pay_hook_1')), 200);
    assert.deepEqual([await stock(product), await eventCount(order)], before);
  });

  it('refuses a bad signature and stores nothing', async () => {
    const eventId = `evt-${run}-forged`;
    assert.equal(await deliver('payment.captured', {}, { eventId, signature: 'f'.repeat(64) }), 400);
    assert.equal((await all('SELECT 1 FROM webhook_events WHERE event_id = $1', [eventId])).length, 0);
  });

  it('cancels and releases on failure, then still honours a successful retry', async () => {
    const product = await makeProduct(stores[0], 10000);
    const order = await placeOrder([[product, 2]]);
    await deliver('payment.failed', captured(order, 'pay_declined'));
    assert.equal(await status(order), 'cancelled');
    assert.deepEqual(await stock(product), { onHand: 10, reserved: 0 });

    await deliver('payment.captured', captured(order, 'pay_second_try'));
    assert.equal(await status(order), 'paid');
    assert.deepEqual(await stock(product), { onHand: 8, reserved: 0 });
  });

  it('never sells an order for a payment smaller than its total (an old group share)', async () => {
    const product = await makeProduct(stores[0], 10000);
    const order = await placeOrder([[product, 2]]);
    const share = order.amountPaise / 2;
    await pool.query('UPDATE payments SET amount_paise = $2 WHERE order_id = $1', [order.orderId, share]);

    const event = captured(order, 'pay_share');
    event.payment.entity.amount = share;
    await deliver('payment.captured', event);
    assert.equal(await status(order), 'cancelled');
    assert.deepEqual(await stock(product), { onHand: 10, reserved: 0 });
    const refunds = await all('SELECT amount_paise::int AS amount, status FROM refund_requests WHERE order_id = $1', [
      order.orderId,
    ]);
    assert.deepEqual(refunds, [{ amount: share, status: 'requested' }]);
  });

  it('requests a refund when money arrives after the stock has gone', async () => {
    const product = await makeProduct(stores[0], 10000, 2);
    const order = await placeOrder([[product, 2]]);
    await lapse(order);
    await pool.query('UPDATE products SET stock_on_hand = 0 WHERE id = $1', [product.id]);

    await deliver('payment.captured', captured(order, 'pay_late'));
    assert.equal(await status(order), 'cancelled');
    assert.deepEqual(await stock(product), { onHand: 0, reserved: 0 });
    const refund = await one('SELECT status, amount_paise FROM refund_requests WHERE order_id = $1', [order.orderId]);
    assert.deepEqual(refund, { status: 'requested', amount_paise: 20000 });
  });
});

describe('reconciliation', () => {
  it('finalises paid orders and cancels unpaid ones', async () => {
    const product = await makeProduct(stores[0], 10000);
    const paid = await placeOrder([[product, 1]]);
    const abandoned = await placeOrder([[product, 1]]);
    razorpay.payments.set(paid.razorpayOrderId, [{ id: 'pay_closed_tab', status: 'captured' }]);

    await reconcilePayments();
    assert.equal(await status(paid), 'pending_payment', 'too recent to decide');
    await reconcilePayments({ olderThanSeconds: 0 });

    assert.equal(await status(paid), 'paid');
    assert.equal(await status(abandoned), 'cancelled');
    assert.deepEqual(await stock(product), { onHand: 9, reserved: 0 });
  });
});

describe('fulfilment', () => {
  it('moves the order with its slowest package, only for the owning seller', async () => {
    const [a, b] = [await makeProduct(stores[0], 10000), await makeProduct(stores[1], 20000)];
    const order = await placeOrder([[a, 1], [b, 1]]);
    await pay(order);
    const [mine] = (await stores[0].send('GET', '/seller/orders')).body.items.filter((o) => o.orderId === order.orderId);
    const [theirs] = (await stores[1].send('GET', '/seller/orders')).body.items.filter((o) => o.orderId === order.orderId);
    const move = (store, target, body) => store.send('PATCH', `/seller/orders/${target.id}`, body);

    assert.equal((await move(stores[1], mine, { status: 'processing' })).status, 403);
    assert.equal((await move(stores[0], mine, { status: 'delivered' })).status, 409);
    await move(stores[0], mine, { status: 'processing' });
    assert.equal((await move(stores[0], mine, { status: 'shipped' })).status, 400, 'tracking number required');
    await move(stores[0], mine, { status: 'shipped', trackingNumber: 'TRK123' });
    assert.equal(await status(order), 'paid');
    await move(stores[1], theirs, { status: 'processing' });
    assert.equal(await status(order), 'processing');

    const response = await order.buyer.send('GET', `/orders/${order.orderId}`);
    assert.ok(response.sql <= 2, `order page took ${response.sql} queries`);
    const detail = response.body.order;
    assert.equal(detail.packages.length, 2);
    assert.ok(detail.packages.every((p) => p.items.length === 1 && p.items[0].sellerId === p.sellerId));
    assert.ok(detail.events.length > 0 && detail.payment.status === 'captured');
    const list = await order.buyer.send('GET', '/orders');
    assert.ok(list.sql <= 2 && list.body.items.some((o) => o.id === order.orderId));
    assert.ok(detail.packages.some((p) => p.trackingNumber === 'TRK123'));
    assert.deepEqual((await stores[1].send('GET', '/seller/earnings')).body.commissionPaise % 1, 0);
    assert.ok((await auditActions(mine.id)).includes('seller_order.status_change'));
  });
});

describe('refunds', () => {
  it('goes from support request to admin approval, restocking only unshipped packages', async () => {
    const [a, b] = [await makeProduct(stores[0], 10000), await makeProduct(stores[1], 20000)];
    const order = await placeOrder([[a, 2], [b, 1]]);
    await pay(order);
    const [shipped] = (await stores[0].send('GET', '/seller/orders')).body.items.filter((o) => o.orderId === order.orderId);
    await stores[0].send('PATCH', `/seller/orders/${shipped.id}`, { status: 'processing' });
    await stores[0].send('PATCH', `/seller/orders/${shipped.id}`, { status: 'shipped', trackingNumber: 'TRK9' });

    const ask = (user, amount) =>
      user.send('POST', '/refunds/requests', { orderId: order.orderId, amount_paise: amount, reason: 'Damaged' });
    assert.equal((await ask(order.buyer, 100)).status, 403);
    assert.equal((await ask(support, 40001)).body.error.code, 'REFUND_TOO_LARGE');
    const { body } = await ask(support, 40000);
    assert.equal((await ask(support, 1)).body.error.code, 'REFUND_TOO_LARGE', 'already promised');

    const approve = () => admin.send('POST', `/admin/refunds/${body.refund.id}/approve`);
    assert.equal((await support.send('POST', `/admin/refunds/${body.refund.id}/approve`)).status, 403);
    razorpay.failRefunds = true;
    assert.equal((await approve()).status, 502);
    razorpay.failRefunds = false;
    const done = await approve();
    assert.equal(done.body.refund.status, 'processed', JSON.stringify(done.body));
    assert.equal((await approve()).status, 409);

    assert.equal(await status(order), 'refunded');
    assert.deepEqual([(await stock(a)).onHand, (await stock(b)).onHand], [8, 10]);
    await deliver('refund.processed', {
      refund: { entity: { id: done.body.refund.razorpayRefundId, amount: 40000 } },
    });
    assert.equal((await stock(b)).onHand, 10, 'the webhook must not restock again');
    assert.deepEqual(await auditActions(body.refund.id), [
      'refund.request', 'refund.approve', 'refund.failed', 'refund.approve', 'refund.processed',
    ]);
  });
});
