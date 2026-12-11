import './env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import bcrypt from 'bcrypt';
import { io as connectClient } from 'socket.io-client';

// A short deadline so that missing it can be watched. Set before the config is loaded.
process.env.GROUP_PAYMENT_SECONDS = '6';

const { env } = await import('../src/config/env.js');
const { createApp } = await import('../src/app.js');
const { migrate } = await import('../src/db/migrate.js');
const { pool } = await import('../src/db/pool.js');
const { createSocketServer } = await import('../src/sockets/index.js');
const { gateway } = await import('../src/modules/payments/gateway.js');
const { sign } = await import('../src/modules/payments/signature.js');
const { computeShares } = await import('../src/modules/group-carts/shares.js');
const { closeOverdueGroups } = await import('../src/jobs/groupDeadline.js');

const run = randomUUID().slice(0, 8);
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const all = async (sql, params) => (await pool.query(sql, params)).rows;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const razorpay = { refunds: [], payments: new Map() };
Object.assign(gateway, {
  createOrder: async ({ amountPaise, receipt }) => {
    assert.ok(receipt.length <= 40);
    return { id: `order_${randomUUID().slice(0, 14)}`, amount: amountPaise };
  },
  listPayments: async (orderId) => razorpay.payments.get(orderId) ?? [],
  listRefunds: async (paymentId) => razorpay.refunds.filter((r) => r.payment_id === paymentId),
  refund: async (paymentId, { amountPaise, notes }) => {
    const refund = { id: `rfnd_${randomUUID().slice(0, 14)}`, payment_id: paymentId, amount: amountPaise, notes };
    razorpay.refunds.push(refund);
    return refund;
  },
});

let server;
let closeSockets;
let base;
let categoryId;
let sellerId;
let passwordHash;
let counter = 0;
const sockets = [];

async function signIn(name) {
  counter += 1;
  const email = `${name.toLowerCase()}-${counter}-${run}@group.test`;
  const { id } = await one('INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3) RETURNING id', [
    email,
    passwordHash,
    name,
  ]);
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Correct-horse-1' }),
  });
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return {
    id,
    name,
    cookie,
    async send(method, path, body) {
      const response = await fetch(`${base}/api${path}`, {
        method,
        headers: { cookie, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
  };
}

async function makeProduct(price, stock = 10) {
  counter += 1;
  return one(
    `INSERT INTO products (seller_id, category_id, title, slug, price_paise, mrp_paise, stock_on_hand, status)
     VALUES ($1, $2, $3, $3, $4, $4, $5, 'active') RETURNING id`,
    [sellerId, categoryId, `g-${counter}-${run}`, price, stock],
  );
}

/** Owner and two members, each of whom has added one item. */
async function makeGroup(splitMode = 'split_by_items') {
  const [riya, arjun, meera] = [await signIn('Riya'), await signIn('Arjun'), await signIn('Meera')];
  const created = await riya.send('POST', '/group-carts', { name: 'Diwali', split_mode: splitMode });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { id, inviteToken } = created.body.group;
  for (const user of [arjun, meera]) {
    assert.equal((await user.send('POST', `/group-carts/join/${inviteToken}`)).status, 200);
  }
  const products = [await makeProduct(10000), await makeProduct(20000), await makeProduct(30000)];
  const items = [];
  for (const [i, user] of [riya, arjun, meera].entries()) {
    const response = await user.send('POST', `/group-carts/${id}/items`, { productId: products[i].id, qty: 1 });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    items.push(response.body.group.items.find((item) => item.addedBy === user.id));
  }
  return { id, inviteToken, riya, arjun, meera, products, items };
}

const address = { name: 'Riya', phone: '9876543210', line1: '1 MG Road', city: 'Pune', state: 'MH', pincode: '411001' };

async function startCheckout(group) {
  assert.equal((await group.riya.send('POST', `/group-carts/${group.id}/lock`)).status, 200);
  const response = await group.riya.send('POST', `/group-carts/${group.id}/checkout`, { shippingAddress: address });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.group;
}

const read = async (user, group) => (await user.send('GET', `/group-carts/${group.id}`)).body.group;

async function payShare(group, user) {
  const share = await user.send('POST', `/group-carts/${group.id}/pay`);
  assert.equal(share.status, 200, JSON.stringify(share.body));
  const paymentId = `pay_${randomUUID().slice(0, 14)}`;
  const response = await user.send('POST', '/payments/verify', {
    razorpay_order_id: share.body.razorpayOrderId,
    razorpay_payment_id: paymentId,
    razorpay_signature: sign(`${share.body.razorpayOrderId}|${paymentId}`, env.RAZORPAY_KEY_SECRET),
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return { ...share.body, paymentId };
}

const stockOf = async (products) =>
  (
    await all('SELECT stock_on_hand AS h, stock_reserved AS r FROM products WHERE id = ANY($1) ORDER BY price_paise', [
      products.map((p) => p.id),
    ])
  ).map((x) => [x.h, x.r]);

async function listen(user, groupId) {
  const socket = connectClient(base, {
    forceNew: true,
    reconnection: false,
    transports: ['polling'],
    extraHeaders: { origin: env.CLIENT_URL, cookie: user.cookie },
  });
  const inbox = [];
  socket.onAny((event, payload) => inbox.push({ event, ...payload, at: Date.now() }));
  sockets.push(socket);
  await new Promise((resolve) => socket.once('session', resolve));
  const reply = await socket.timeout(2000).emitWithAck('group:watch', { groupId });
  return { socket, inbox, reply };
}

before(async () => {
  await migrate({ log: () => {} });
  server = createApp({ authRateLimit: 1000 }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  closeSockets = createSocketServer(server);
  base = `http://127.0.0.1:${server.address().port}`;
  passwordHash = await bcrypt.hash('Correct-horse-1', 4);
  const owner = await signIn('Seller');
  await pool.query(`UPDATE users SET role = 'seller' WHERE id = $1`, [owner.id]);
  sellerId = (
    await one(
      `INSERT INTO sellers (user_id, store_name, slug, status) VALUES ($1, $2, $2, 'approved') RETURNING id`,
      [owner.id, `grp-${run}`],
    )
  ).id;
  categoryId = (await one('INSERT INTO categories (name, slug) VALUES ($1, $1) RETURNING id', [`grp-${run}`])).id;
});

after(async () => {
  for (const socket of sockets) socket.disconnect();
  await closeSockets();
  const users = `SELECT id FROM users WHERE email LIKE '%-${run}@group.test'`;
  const orders = `SELECT id FROM orders WHERE user_id IN (${users})`;
  const products = `SELECT p.id FROM products p JOIN sellers s ON s.id = p.seller_id WHERE s.user_id IN (${users})`;
  for (const sql of [
    `UPDATE group_carts SET order_id = NULL WHERE owner_id IN (${users})`,
    `DELETE FROM order_events WHERE order_id IN (${orders})`,
    `DELETE FROM refund_requests WHERE order_id IN (${orders})`,
    `DELETE FROM payments WHERE order_id IN (${orders})`,
    `DELETE FROM seller_orders WHERE order_id IN (${orders})`,
    `DELETE FROM order_items WHERE order_id IN (${orders})`,
    `DELETE FROM stock_reservations WHERE product_id IN (${products})`,
    `DELETE FROM orders WHERE user_id IN (${users})`,
    `DELETE FROM group_carts WHERE owner_id IN (${users})`,
    `DELETE FROM products WHERE id IN (${products})`,
    `DELETE FROM sellers WHERE user_id IN (${users})`,
    `DELETE FROM categories WHERE slug = 'grp-${run}'`,
    `DELETE FROM users WHERE email LIKE '%-${run}@group.test'`,
  ]) {
    await pool.query(sql);
  }
  await pool.end();
});

describe('shares', () => {
  it('always add up exactly, with shipping split equally', () => {
    const items = [
      { addedBy: 'a', qty: 2, unitPricePaise: 333 },
      { addedBy: 'b', qty: 1, unitPricePaise: 1000 },
      { addedBy: 'c', qty: 1, unitPricePaise: 1 },
    ];
    const split = computeShares({ items, splitMode: 'split_by_items', ownerId: 'a', shippingPaise: 100 });
    assert.deepEqual([...split.entries()].sort(), [['a', 700], ['b', 1033], ['c', 34]]);
    assert.equal([...split.values()].reduce((x, y) => x + y), 666 + 1000 + 1 + 100);
    assert.deepEqual([...computeShares({ items, splitMode: 'owner_pays', ownerId: 'a' })], [['a', 1667]]);
  });
});

describe('membership and editing', () => {
  it('lets members change only their own items, and the owner any', async () => {
    const { id, riya, arjun, meera, items } = await makeGroup();
    const path = (item) => `/group-carts/${id}/items/${item.id}`;
    assert.equal((await arjun.send('PATCH', path(items[2]), { qty: 5 })).status, 403);
    assert.equal((await arjun.send('DELETE', path(items[2]))).status, 403);
    assert.equal((await meera.send('PATCH', path(items[2]), { qty: 2 })).status, 200);
    assert.equal((await riya.send('DELETE', path(items[1]))).status, 200);

    assert.equal((await arjun.send('POST', `/group-carts/${id}/lock`)).status, 403);
    await riya.send('POST', `/group-carts/${id}/lock`);
    assert.equal((await meera.send('PATCH', path(items[2]), { qty: 3 })).body.error.code, 'INVALID_GROUP_STATUS');
    assert.equal((await riya.send('POST', `/group-carts/${id}/unlock`)).status, 200);
  });

  it('replaces the invite link, enforces the member limit and hides the group from outsiders', async () => {
    const { id, inviteToken, riya, arjun } = await makeGroup();
    const outsider = await signIn('Kabir');
    assert.equal((await outsider.send('GET', `/group-carts/${id}`)).status, 404);
    assert.equal((await arjun.send('POST', `/group-carts/${id}/invite`)).status, 403);

    const fresh = (await riya.send('POST', `/group-carts/${id}/invite`)).body.group.inviteToken;
    assert.equal(Buffer.from(fresh, 'base64url').length, 32);
    assert.equal((await outsider.send('POST', `/group-carts/join/${inviteToken}`)).body.error.code, 'INVITE_NOT_FOUND');
    await riya.send('PATCH', `/group-carts/${id}`, { max_members: 3 });
    assert.equal((await outsider.send('POST', `/group-carts/join/${fresh}`)).body.error.code, 'GROUP_FULL');

    assert.equal((await riya.send('DELETE', `/group-carts/${id}/members/${arjun.id}`)).status, 204);
    assert.equal((await arjun.send('GET', `/group-carts/${id}`)).status, 404);
    const group = await read(riya, { id });
    assert.ok(group.items.every((item) => item.addedBy !== arjun.id), 'their items leave with them');
    assert.equal((await outsider.send('POST', `/group-carts/join/${fresh}`)).status, 200);
  });
});

describe('real time', () => {
  it('tells members within a second, with a rising version, and refuses outsiders', async () => {
    const { id, riya, arjun, products } = await makeGroup();
    const watcher = await listen(riya, id);
    assert.deepEqual(watcher.reply, { ok: true });
    assert.deepEqual((await listen(await signIn('Spy'), id)).reply, { ok: false, error: 'forbidden' });

    const started = Date.now();
    await arjun.send('POST', `/group-carts/${id}/items`, { productId: products[0].id, qty: 1 });
    await arjun.send('POST', `/group-carts/${id}/items`, { productId: products[0].id, qty: 1 });
    await sleep(300);
    const added = watcher.inbox.filter((m) => m.event === 'group:item_added');
    assert.equal(added.length, 2);
    assert.equal(added[1].version, added[0].version + 1);
    assert.equal(added[0].by, 'Arjun');
    assert.ok(added[0].at - started < 1000);

    await listen(arjun, id);
    await sleep(200);
    const presence = watcher.inbox.filter((m) => m.event === 'group:presence').at(-1);
    assert.deepEqual(presence.online.sort(), [riya.id, arjun.id].sort());
  });
});

describe('split payment', () => {
  it('creates one order, completes on the last share and takes stock once', async () => {
    const group = await makeGroup();
    const { riya, arjun, meera, products } = group;
    const state = await startCheckout(group);
    assert.equal(state.status, 'awaiting_payments');
    assert.deepEqual(
      state.members.map((m) => [m.duePaise, m.paymentStatus]),
      [[10000, 'created'], [20000, 'created'], [30000, 'created']],
    );
    assert.deepEqual(await stockOf(products), [[10, 1], [10, 1], [10, 1]]);

    // Nobody can leave or edit once payment has started.
    assert.equal((await arjun.send('DELETE', `/group-carts/${group.id}/members/${arjun.id}`)).status, 409);
    assert.equal((await riya.send('POST', `/group-carts/${group.id}/unlock`)).status, 409);

    await payShare(group, riya);
    await payShare(group, arjun);
    assert.equal((await arjun.send('POST', `/group-carts/${group.id}/pay`)).body.error.code, 'ALREADY_PAID');
    assert.deepEqual(await stockOf(products), [[10, 1], [10, 1], [10, 1]], 'nothing sold until everyone pays');
    await payShare(group, meera);

    assert.equal((await read(riya, group)).status, 'completed');
    assert.deepEqual(await stockOf(products), [[9, 0], [9, 0], [9, 0]]);
    const orders = await all('SELECT id, status, total_paise FROM orders WHERE group_cart_id = $1', [group.id]);
    assert.deepEqual(orders.map((o) => [o.status, o.total_paise]), [['paid', 60000]]);
    assert.equal((await all('SELECT 1 FROM order_items WHERE order_id = $1', [orders[0].id])).length, 3);
    assert.equal((await riya.send('GET', `/orders/${orders[0].id}`)).body.order.payment.status, 'captured');
  });

  it('lets the owner pay for everyone with one payment', async () => {
    const group = await makeGroup('owner_pays');
    await startCheckout(group);
    assert.equal((await group.arjun.send('POST', `/group-carts/${group.id}/pay`)).body.error.code, 'NOTHING_TO_PAY');
    assert.equal((await payShare(group, group.riya)).amountPaise, 60000);
    assert.equal((await read(group.riya, group)).status, 'completed');
  });

  it('refunds those who paid and releases stock when the deadline passes', async () => {
    const group = await makeGroup();
    const { riya, arjun, meera, products } = group;
    await startCheckout(group);
    const watcher = await listen(meera, group.id);
    const first = await payShare(group, riya);
    const second = await payShare(group, arjun);

    await closeOverdueGroups();
    assert.equal((await read(riya, group)).status, 'awaiting_payments');
    await sleep(6500);
    await closeOverdueGroups();

    const state = await read(riya, group);
    assert.equal(state.status, 'cancelled');
    assert.deepEqual(state.members.map((m) => m.paymentStatus), ['refunded', 'refunded', 'failed']);
    assert.deepEqual(await stockOf(products), [[10, 0], [10, 0], [10, 0]]);
    const refunded = razorpay.refunds.filter((r) => [first.paymentId, second.paymentId].includes(r.payment_id));
    assert.deepEqual(refunded.map((r) => r.amount).sort(), [10000, 20000]);
    assert.ok(watcher.inbox.some((m) => m.event === 'group:cancelled'));

    await closeOverdueGroups();
    assert.equal(razorpay.refunds.filter((r) => r.payment_id === first.paymentId).length, 1);
  });

  it('counts a share paid with the browser closed before giving up on it', async () => {
    const group = await makeGroup('owner_pays');
    await startCheckout(group);
    const share = (await group.riya.send('POST', `/group-carts/${group.id}/pay`)).body;
    razorpay.payments.set(share.razorpayOrderId, [{ id: `pay_closed_${run}`, status: 'captured' }]);
    await sleep(6500);
    await closeOverdueGroups();
    assert.equal((await read(group.riya, group)).status, 'completed');
  });

  it("keeps the owner's own checkout from touching the group order", async () => {
    const group = await makeGroup('owner_pays');
    await startCheckout(group);
    const product = await makeProduct(5000);
    await group.riya.send('POST', '/cart/items', { productId: product.id, qty: 1 });
    await group.riya.send('POST', '/checkout/start');
    await group.riya.send('POST', '/checkout/cancel');
    const { status } = await one('SELECT status FROM orders WHERE group_cart_id = $1', [group.id]);
    assert.equal(status, 'pending_payment');
    await pool.query('DELETE FROM carts WHERE user_id = $1', [group.riya.id]);
  });
});
