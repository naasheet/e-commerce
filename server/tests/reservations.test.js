import './env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import bcrypt from 'bcrypt';

// A short hold, so expiry can be watched. Set before the server config is loaded.
process.env.RESERVATION_TTL_SECONDS = '5';

const { createApp } = await import('../src/app.js');
const { migrate } = await import('../src/db/migrate.js');
const { pool } = await import('../src/db/pool.js');
const { closeRedis } = await import('../src/lib/redis.js');
const { startReservationExpiry } = await import('../src/jobs/reservationExpiry.js');
const inventory = await import('../src/modules/inventory/service.js');

const run = randomUUID().slice(0, 8);
let server;
let base;
let sellerId;
let categoryId;
let passwordHash;
let admin;
let seller;
let counter = 0;

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];

async function makeUser(role = 'customer') {
  counter += 1;
  const email = `u${counter}-${run}@reserve.test`;
  const { id } = await one(
    'INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4) RETURNING id',
    [email, passwordHash, 'Test', role],
  );
  return { id, email };
}

const makeUsers = (count) => Promise.all(Array.from({ length: count }, () => makeUser()));

async function makeProduct(stock, price = 10000) {
  counter += 1;
  return one(
    `INSERT INTO products (seller_id, category_id, title, slug, price_paise, mrp_paise, stock_on_hand, status)
     VALUES ($1, $2, $3, $3, $4, $4::bigint + 500, $5, 'active') RETURNING id, slug`,
    [sellerId, categoryId, `item-${counter}-${run}`, price, stock],
  );
}

async function makeSale(productId, { qty = 10, limit = 2, price = 5000 } = {}) {
  const { id } = await one(
    `INSERT INTO flash_sales (product_id, sale_price_paise, sale_qty, per_user_limit, starts_at, ends_at, created_by, status)
     VALUES ($1, $2, $3, $4, now() - interval '1 minute', now() + interval '1 hour', $5, 'approved') RETURNING id`,
    [productId, price, qty, limit, admin.id],
  );
  return id;
}

const stock = (id) => one('SELECT stock_on_hand AS "onHand", stock_reserved AS reserved FROM products WHERE id = $1', [id]);
const saleCounts = (id) => one('SELECT sold_qty AS sold, reserved_qty AS reserved FROM flash_sales WHERE id = $1', [id]);

async function signIn(user) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: user.email, password: 'Correct-horse-1' }),
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return {
    ...user,
    async send(method, path, body) {
      const res = await fetch(`${base}/api${path}`, {
        method,
        headers: { cookie, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    },
  };
}

const shopper = async () => signIn(await makeUser());

/** Fires all attempts at once and checks that every failure is a clean "short of stock". */
async function race(attempts) {
  const results = await Promise.allSettled(attempts);
  for (const r of results.filter((x) => x.status === 'rejected')) {
    assert.equal(r.reason.code, 'INSUFFICIENT_STOCK', r.reason.message);
  }
  return results.filter((r) => r.status === 'fulfilled').length;
}

before(async () => {
  await migrate({ log: () => {} });
  server = createApp({ authRateLimit: 1000 }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  passwordHash = await bcrypt.hash('Correct-horse-1', 4);

  admin = await signIn(await makeUser('admin'));
  const owner = await makeUser('seller');
  sellerId = (await one(
    `INSERT INTO sellers (user_id, store_name, slug, status) VALUES ($1, $2, $2, 'approved') RETURNING id`,
    [owner.id, `store-${run}`],
  )).id;
  seller = await signIn(owner);
  categoryId = (await one('INSERT INTO categories (name, slug) VALUES ($1, $1) RETURNING id', [`reserve-${run}`])).id;
});

after(async () => {
  server.close();
  const products = 'SELECT id FROM products WHERE seller_id = $1';
  await pool.query(`DELETE FROM stock_reservations WHERE product_id IN (${products})`, [sellerId]);
  await pool.query('DELETE FROM users WHERE email LIKE $1 AND role = $2', [`%-${run}@reserve.test`, 'customer']);
  await pool.query(`DELETE FROM flash_sales WHERE product_id IN (${products})`, [sellerId]);
  await pool.query('DELETE FROM products WHERE seller_id = $1', [sellerId]);
  await pool.query('DELETE FROM sellers WHERE id = $1 OR slug = $2', [sellerId, `rival-${run}`]);
  await pool.query('DELETE FROM categories WHERE id = $1', [categoryId]);
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%-${run}@reserve.test`]);
  await Promise.all([pool.end(), closeRedis()]);
});

describe('no overselling under load', () => {
  it('gives 50 parallel requests for 5 units exactly 5 successes', async () => {
    const product = await makeProduct(5);
    const users = await makeUsers(50);
    const won = await race(
      users.map((u) => inventory.reserve([{ productId: product.id, qty: 1 }], { userId: u.id, source: 'checkout' })),
    );
    assert.equal(won, 5);
    assert.deepEqual(await stock(product.id), { onHand: 5, reserved: 5 });
  });

  it('sells a flash sale of 10, limit 2, to exactly 5 of 50 users asking for 2', async () => {
    const product = await makeProduct(100);
    const saleId = await makeSale(product.id, { qty: 10, limit: 2 });
    const users = await makeUsers(50);
    const won = await race(
      users.map((u) =>
        inventory.reserve([{ productId: product.id, qty: 2 }], { userId: u.id, source: 'flash_sale', flashSaleId: saleId }),
      ),
    );
    assert.equal(won, 5);
    assert.deepEqual(await saleCounts(saleId), { sold: 0, reserved: 10 });
    assert.equal((await stock(product.id)).reserved, 10);
  });

  it('holds one user to the limit across 50 parallel requests', async () => {
    const product = await makeProduct(100);
    const saleId = await makeSale(product.id, { qty: 10, limit: 2 });
    const { id: userId } = await makeUser();
    const won = await race(
      Array.from({ length: 50 }, () =>
        inventory.reserve([{ productId: product.id, qty: 1 }], { userId, source: 'flash_sale', flashSaleId: saleId }),
      ),
    );
    assert.equal(won, 2);
    assert.equal((await saleCounts(saleId)).reserved, 2);
  });

  it('survives 30 simultaneous checkouts of two products in opposite order', async () => {
    const [a, b] = [await makeProduct(10), await makeProduct(10)];
    const users = await makeUsers(30);
    const won = await race(
      users.map((u, i) => {
        const items = [a, b].map((p) => ({ productId: p.id, qty: 1 }));
        return inventory.reserve(i % 2 ? items.reverse() : items, { userId: u.id, source: 'checkout' });
      }),
    );
    assert.equal(won, 10);
    assert.deepEqual([(await stock(a.id)).reserved, (await stock(b.id)).reserved], [10, 10]);
  });
});

describe('reservation lifecycle', () => {
  it('rolls back every item when one is short, and says which', async () => {
    const [plenty, scarce] = [await makeProduct(10), await makeProduct(1)];
    const { id: userId } = await makeUser();
    await assert.rejects(
      inventory.reserve(
        [{ productId: plenty.id, qty: 2 }, { productId: scarce.id, qty: 2 }],
        { userId, source: 'checkout' },
      ),
      (error) => {
        assert.deepEqual(error.details.items.map((i) => [i.productId, i.available]), [[scarce.id, 1]]);
        return true;
      },
    );
    assert.equal((await stock(plenty.id)).reserved, 0);
  });

  it('releases once, and converts holds into sales', async () => {
    const product = await makeProduct(10);
    const saleId = await makeSale(product.id);
    const { id: userId } = await makeUser();
    const hold = () =>
      inventory.reserve([{ productId: product.id, qty: 2 }], { userId, source: 'flash_sale', flashSaleId: saleId });

    const [first] = await hold();
    assert.equal(await inventory.release([first.id]), 1);
    assert.equal(await inventory.release([first.id]), 0);
    assert.deepEqual(await stock(product.id), { onHand: 10, reserved: 0 });

    const [second] = await hold();
    await inventory.convert([second.id], null);
    assert.deepEqual(await stock(product.id), { onHand: 8, reserved: 0 });
    assert.deepEqual(await saleCounts(saleId), { sold: 2, reserved: 0 });
    await assert.rejects(hold(), { code: 'INSUFFICIENT_STOCK' }, 'bought units count towards the limit');
    await assert.rejects(inventory.convert([first.id], null), { code: 'RESERVATION_EXPIRED' });
  });

  it('the worker expires an abandoned hold and returns the stock', async () => {
    const product = await makeProduct(3);
    const saleId = await makeSale(product.id);
    const user = await shopper();
    assert.equal((await user.send('POST', '/cart/items', { productId: product.id, qty: 2 })).status, 201);
    assert.equal((await stock(product.id)).reserved, 2);

    const stopWorker = startReservationExpiry({ intervalMs: 500 });
    try {
      const deadline = Date.now() + 15_000;
      while ((await stock(product.id)).reserved > 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } finally {
      stopWorker();
    }
    assert.deepEqual(await stock(product.id), { onHand: 3, reserved: 0 });
    assert.equal((await saleCounts(saleId)).reserved, 0);
    const { status } = await one('SELECT status FROM stock_reservations WHERE user_id = $1', [user.id]);
    assert.equal(status, 'expired');
  });
});

describe('cart', () => {
  it('reserves nothing for a normal product and always prices from the database', async () => {
    const product = await makeProduct(10, 10000);
    const user = await shopper();
    const added = await user.send('POST', '/cart/items', { productId: product.id, qty: 2 });
    assert.equal(added.body.subtotalPaise, 20000);
    assert.equal(added.body.savingsPaise, 1000);
    assert.equal((await stock(product.id)).reserved, 0);

    await pool.query('UPDATE products SET price_paise = 7000 WHERE id = $1', [product.id]);
    assert.equal((await user.send('GET', '/cart')).body.subtotalPaise, 14000);

    const tampered = await user.send('PATCH', `/cart/items/${product.id}`, { qty: 1, unitPricePaise: 1 });
    assert.equal(tampered.status, 400);
    await pool.query('UPDATE products SET stock_on_hand = 1 WHERE id = $1', [product.id]);
    const [line] = (await user.send('GET', '/cart')).body.items;
    assert.equal(line.purchasable, false);
    assert.equal(line.warnings[0].code, 'NOT_ENOUGH_STOCK');
    assert.equal((await user.send('DELETE', `/cart/items/${product.id}`)).body.items.length, 0);
  });

  it('holds flash items on add without restarting the clock on a quantity change', async () => {
    const product = await makeProduct(10);
    const saleId = await makeSale(product.id, { limit: 3, price: 4000 });
    const user = await shopper();
    const added = await user.send('POST', '/cart/items', { productId: product.id, qty: 1 });
    assert.equal(added.body.subtotalPaise, 4000);
    const expiry = () =>
      one(`SELECT expires_at FROM stock_reservations WHERE user_id = $1 AND status = 'active'`, [user.id]);
    const before = await expiry();

    await user.send('PATCH', `/cart/items/${product.id}`, { qty: 3 });
    assert.deepEqual(await expiry(), before);
    assert.equal((await saleCounts(saleId)).reserved, 3);

    const over = await user.send('PATCH', `/cart/items/${product.id}`, { qty: 4 });
    assert.equal(over.body.error.details.items[0].reason, 'per_user_limit');
    assert.equal((await saleCounts(saleId)).reserved, 3, 'a refused change keeps the old hold');

    await user.send('DELETE', `/cart/items/${product.id}`);
    assert.equal((await saleCounts(saleId)).reserved, 0);
    assert.equal((await stock(product.id)).reserved, 0);
  });

  it('previews a guest cart and merges it once at login', async () => {
    const product = await makeProduct(10);
    const items = [{ productId: product.id, qty: 2 }];
    const preview = await fetch(`${base}/api/cart/preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    assert.equal((await preview.json()).subtotalPaise, 20000);

    const user = await shopper();
    await user.send('POST', '/cart/merge', { items });
    const again = await user.send('POST', '/cart/merge', { items });
    assert.equal(again.body.itemCount, 2);
    assert.equal((await fetch(`${base}/api/cart`)).status, 401);
  });
});

describe('checkout', () => {
  it('holds the cart, keeps the clock on repeat, extends once and cancels', async () => {
    const [normal, flash] = [await makeProduct(5), await makeProduct(5)];
    await makeSale(flash.id);
    const user = await shopper();
    assert.equal((await user.send('POST', '/checkout/start')).body.error.code, 'CART_EMPTY');
    await user.send('POST', '/cart/items', { productId: normal.id, qty: 2 });
    await user.send('POST', '/cart/items', { productId: flash.id, qty: 1 });

    const [first, second] = await Promise.all([user.send('POST', '/checkout/start'), user.send('POST', '/checkout/start')]);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.deepEqual(first.body.reservationIds.sort(), second.body.reservationIds.sort());
    assert.equal(first.body.reservationIds.length, 2);
    assert.ok(first.body.secondsRemaining > 0 && first.body.secondsRemaining <= 5);
    assert.deepEqual([(await stock(normal.id)).reserved, (await stock(flash.id)).reserved], [2, 1]);

    const extended = await user.send('POST', '/checkout/extend');
    assert.equal(extended.status, 200, JSON.stringify(extended.body));
    assert.equal(extended.body.canExtend, false);
    assert.equal((await user.send('POST', '/checkout/extend')).body.error.code, 'ALREADY_EXTENDED');

    assert.equal((await user.send('POST', '/checkout/cancel')).status, 204);
    assert.deepEqual([(await stock(normal.id)).reserved, (await stock(flash.id)).reserved], [0, 1]);
  });

  it('holds nothing when any line is short', async () => {
    const [fine, gone] = [await makeProduct(5), await makeProduct(2)];
    const user = await shopper();
    await user.send('POST', '/cart/items', { productId: fine.id, qty: 1 });
    await user.send('POST', '/cart/items', { productId: gone.id, qty: 2 });
    await pool.query('UPDATE products SET stock_on_hand = 1 WHERE id = $1', [gone.id]);

    const response = await user.send('POST', '/checkout/start');
    assert.equal(response.status, 409);
    assert.deepEqual(response.body.error.details.items.map((i) => i.productId), [gone.id]);
    assert.equal((await stock(fine.id)).reserved, 0);
  });

  it('lets exactly 5 of 50 simultaneous HTTP checkouts hold the last 5 units', async () => {
    const product = await makeProduct(5);
    const users = await Promise.all((await makeUsers(50)).map(signIn));
    await Promise.all(users.map((u) => u.send('POST', '/cart/items', { productId: product.id, qty: 1 })));
    const responses = await Promise.all(users.map((u) => u.send('POST', '/checkout/start')));
    assert.equal(responses.filter((r) => r.status === 200).length, 5);
    assert.ok(responses.every((r) => r.status === 200 || r.status === 409));
    assert.deepEqual(await stock(product.id), { onHand: 5, reserved: 5 });
  });
});

describe('flash sale approval', () => {
  const request = (productId, overrides = {}) => ({
    productId,
    salePricePaise: 5000,
    saleQty: 4,
    perUserLimit: 2,
    startsAt: new Date(Date.now() - 1000).toISOString(),
    endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    ...overrides,
  });

  it('is requested by the owner, approved by an admin within available stock, and audited', async () => {
    const product = await makeProduct(4);
    assert.equal((await seller.send('POST', '/seller/flash-sales', request(product.id, { salePricePaise: 10000 }))).status, 400);

    const tooBig = await seller.send('POST', '/seller/flash-sales', request(product.id, { saleQty: 5 }));
    const refused = await admin.send('POST', `/admin/flash-sales/${tooBig.body.flashSale.id}/approve`);
    assert.equal(refused.body.error.code, 'CANNOT_APPROVE');

    const created = await seller.send('POST', '/seller/flash-sales', request(product.id));
    assert.equal(created.body.flashSale.status, 'pending');
    const { id } = created.body.flashSale;
    assert.equal((await seller.send('POST', `/admin/flash-sales/${id}/approve`)).status, 403);
    assert.equal((await admin.send('POST', `/admin/flash-sales/${id}/approve`)).status, 200);

    const detail = await admin.send('GET', `/products/${product.slug}`);
    assert.ok(detail.body.product.flashSale.secondsRemaining > 3500);
    const overlapping = await seller.send('POST', '/seller/flash-sales', request(product.id));
    const second = await admin.send('POST', `/admin/flash-sales/${overlapping.body.flashSale.id}/approve`);
    assert.equal(second.body.error.code, 'CANNOT_APPROVE');

    const { rows } = await pool.query('SELECT action FROM audit_logs WHERE entity_id = $1 ORDER BY id', [id]);
    assert.deepEqual(rows.map((r) => r.action), ['flash_sale.request', 'flash_sale.approve']);
  });

  it('lists upcoming sales and forbids another seller\'s product', async () => {
    const product = await makeProduct(10);
    const later = {
      startsAt: new Date(Date.now() + 3_600_000).toISOString(),
      endsAt: new Date(Date.now() + 7_200_000).toISOString(),
    };
    const { body } = await seller.send('POST', '/seller/flash-sales', request(product.id, later));
    await admin.send('POST', `/admin/flash-sales/${body.flashSale.id}/approve`);
    const upcoming = await admin.send('GET', '/flash-sales/upcoming');
    assert.ok(upcoming.body.items.some((s) => s.id === product.id && s.secondsUntilStart > 3500));

    // A second approved seller may not put the first seller's product on sale.
    const rival = await makeUser('seller');
    await pool.query(`INSERT INTO sellers (user_id, store_name, slug, status) VALUES ($1, $2, $2, 'approved')`, [
      rival.id,
      `rival-${run}`,
    ]);
    const response = await (await signIn(rival)).send('POST', '/seller/flash-sales', request(product.id));
    assert.equal(response.status, 403);
  });
});
