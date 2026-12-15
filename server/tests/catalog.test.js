import './env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import bcrypt from 'bcrypt';

const { createApp } = await import('../src/app.js');
const { migrate } = await import('../src/db/migrate.js');
const { pool } = await import('../src/db/pool.js');
const { closeRedis, redis } = await import('../src/lib/redis.js');

const run = randomUUID().slice(0, 8);
const email = (name) => `${name}-${run}@catalog.test`;
const PASSWORD = 'Correct-horse-1';

let server;
let base;
let categoryId;
let childCategoryId;
let admin;
let anon;

function client(cookie = '') {
  return async (method, path, body) => {
    const response = await fetch(`${base}/api${path}`, {
      method,
      headers: { cookie, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
  };
}

async function signIn(name, role = 'customer') {
  const { rows } = await pool.query(
    'INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4) RETURNING id',
    [email(name), await bcrypt.hash(PASSWORD, 4), name, role],
  );
  const response = await client()('POST', '/auth/login', { email: email(name), password: PASSWORD });
  const cookie = response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { id: rows[0].id, send: client(cookie) };
}

const application = (storeName) => ({ storeName, gstin: '29ABCDE1234F1Z5', phone: '9876543210' });

/** A customer who applied and was approved. */
async function makeSeller(name) {
  const user = await signIn(name);
  const applied = await user.send('POST', '/sellers/apply', application(`${name} ${run}`));
  assert.equal(applied.status, 201);
  const approved = await admin.send('POST', `/admin/sellers/${applied.body.seller.id}/approve`);
  assert.equal(approved.status, 200);
  return { ...user, store: approved.body.seller };
}

async function makeProduct(seller, overrides = {}) {
  const response = await seller.send('POST', '/seller/products', {
    title: 'Steel bottle',
    categoryId,
    pricePaise: 50000,
    mrpPaise: 60000,
    stock: 10,
    status: 'active',
    ...overrides,
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.product;
}

const actions = async (entityId) => {
  const { rows } = await pool.query('SELECT action, before, after FROM audit_logs WHERE entity_id = $1 ORDER BY id', [
    entityId,
  ]);
  return rows;
};

before(async () => {
  await migrate({ log: () => {} });
  server = createApp({ authRateLimit: 1000 }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  const insertCategory = async (slug, parent) =>
    (await pool.query('INSERT INTO categories (name, slug, parent_id) VALUES ($1, $1, $2) RETURNING id', [slug, parent]))
      .rows[0].id;
  categoryId = await insertCategory(`parent-${run}`, null);
  childCategoryId = await insertCategory(`child-${run}`, categoryId);

  admin = await signIn('admin', 'admin');
  anon = client();
});

after(async () => {
  server.close();
  const mine = `SELECT s.id FROM sellers s JOIN users u ON u.id = s.user_id WHERE u.email LIKE '%-${run}@catalog.test'`;
  await pool.query(`DELETE FROM flash_sales WHERE product_id IN (SELECT id FROM products WHERE seller_id IN (${mine}))`);
  await pool.query(`DELETE FROM products WHERE seller_id IN (${mine})`);
  await pool.query(`DELETE FROM sellers WHERE id IN (${mine})`);
  await pool.query('DELETE FROM categories WHERE id = $1', [childCategoryId]);
  await pool.query('DELETE FROM categories WHERE id = $1', [categoryId]);
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%-${run}@catalog.test`]);
  await Promise.all([pool.end(), closeRedis()]);
});

describe('seller onboarding', () => {
  it('keeps the applicant a customer until approval, then grants the seller role', async () => {
    const user = await signIn('applicant');
    const applied = await user.send('POST', '/sellers/apply', application(`Applicant ${run}`));
    assert.equal(applied.body.seller.status, 'pending');
    assert.equal((await user.send('GET', '/auth/me')).body.user.role, 'customer');
    assert.equal((await user.send('GET', '/seller/summary')).status, 403);
    assert.equal((await user.send('POST', '/sellers/apply', application('Again'))).body.error.code, 'ALREADY_APPLIED');

    const { id } = applied.body.seller;
    assert.equal((await user.send('POST', `/admin/sellers/${id}/approve`)).status, 403);
    assert.equal((await anon('GET', '/admin/sellers')).status, 401);
    const pending = await admin.send('GET', '/admin/sellers?status=pending');
    assert.ok(pending.body.items.some((s) => s.id === id));

    assert.equal((await admin.send('POST', `/admin/sellers/${id}/approve`)).status, 200);
    assert.equal((await user.send('GET', '/auth/me')).body.user.role, 'seller');
    assert.equal((await user.send('GET', '/seller/summary')).status, 200);
    assert.deepEqual((await actions(id)).map((a) => a.action), ['seller.apply', 'seller.approve']);
    assert.ok((await actions(user.id)).some((a) => a.action === 'user.role_change'));
  });

  it('validates the application and lets a rejected applicant apply again', async () => {
    const user = await signIn('rejected');
    assert.equal((await user.send('POST', '/sellers/apply', { ...application('Shop'), gstin: 'nope' })).status, 400);

    const { body } = await user.send('POST', '/sellers/apply', application(`Rejected ${run}`));
    assert.equal((await admin.send('POST', `/admin/sellers/${body.seller.id}/reject`)).status, 204);
    assert.equal((await user.send('GET', '/sellers/me')).body.seller, null);
    assert.equal((await user.send('POST', '/sellers/apply', application(`Rejected ${run}`))).status, 201);
  });
});

describe('seller products', () => {
  let owner;
  let other;

  before(async () => {
    owner = await makeSeller('owner');
    other = await makeSeller('other');
  });

  it('generates unique slugs and rejects bad prices, images and categories', async () => {
    const first = await makeProduct(owner, { title: `Twin ${run}` });
    const second = await makeProduct(owner, { title: `Twin ${run}` });
    assert.equal(first.slug, `twin-${run}`);
    assert.match(second.slug, new RegExp(`^twin-${run}-[0-9a-f]{6}$`));

    const create = (overrides) =>
      owner.send('POST', '/seller/products', { title: 'Bad', categoryId, pricePaise: 100, mrpPaise: 100, ...overrides });
    assert.equal((await create({ mrpPaise: 99 })).status, 400);
    assert.equal((await create({ images: ['javascript:alert(1)'] })).status, 400);
    assert.equal((await create({ categoryId: randomUUID() })).body.error.code, 'UNKNOWN_CATEGORY');
  });

  it('forbids a seller from reading or changing another seller\'s product', async () => {
    const product = await makeProduct(owner);
    for (const [method, path, body] of [
      ['GET', ''],
      ['PATCH', '', { title: 'Taken over' }],
      ['POST', '/archive'],
      ['POST', '/stock', { delta: -5, reason: 'sabotage' }],
    ]) {
      const response = await other.send(method, `/seller/products/${product.id}${path}`, body);
      assert.equal(response.status, 403, `${method} ${path}`);
    }
    const unchanged = (await owner.send('GET', `/seller/products/${product.id}`)).body.product;
    assert.equal(unchanged.title, product.title);
    assert.equal(unchanged.stockOnHand, 10);
  });

  it('updates and archives with before and after in the audit log', async () => {
    const product = await makeProduct(owner);
    const updated = await owner.send('PATCH', `/seller/products/${product.id}`, { pricePaise: 45000 });
    assert.equal(updated.body.product.pricePaise, 45000);
    assert.equal(updated.body.product.status, 'active', 'fields left out must not change');
    assert.equal((await owner.send('PATCH', `/seller/products/${product.id}`, { pricePaise: 70000 })).status, 400);
    await owner.send('POST', `/seller/products/${product.id}/archive`);
    assert.equal((await anon('GET', `/products/${product.slug}`)).status, 404);

    const log = await actions(product.id);
    assert.deepEqual(log.map((a) => a.action), ['product.create', 'product.update', 'product.archive']);
    assert.equal(log[1].before.pricePaise, 50000);
    assert.equal(log[1].after.pricePaise, 45000);
  });

  it('adjusts stock under a row lock and never below the reserved quantity', async () => {
    const product = await makeProduct(owner);
    await pool.query('UPDATE products SET stock_reserved = 4 WHERE id = $1', [product.id]);
    const adjust = (delta) => owner.send('POST', `/seller/products/${product.id}/stock`, { delta, reason: 'recount' });

    assert.equal((await adjust(-7)).body.error.code, 'STOCK_BELOW_RESERVED');
    assert.equal((await adjust(-6)).body.product.stockOnHand, 4);
    await Promise.all(Array.from({ length: 5 }, () => adjust(3)));
    const { body } = await owner.send('GET', `/seller/products/${product.id}`);
    assert.equal(body.product.stockOnHand, 19, 'no adjustment may be lost');
    assert.equal(body.product.available, 15);

    const entry = (await actions(product.id)).find((a) => a.action === 'product.stock_adjust');
    assert.deepEqual([entry.before.stockOnHand, entry.after.stockOnHand, entry.after.reason], [10, 4, 'recount']);
  });
});

describe('storefront', () => {
  let seller;
  let titled;
  let described;
  let cheap;

  before(async () => {
    seller = await makeSeller('shopfront');
    titled = await makeProduct(seller, { title: 'Rugged phone', pricePaise: 90000, mrpPaise: 99000 });
    described = await makeProduct(seller, {
      title: 'Car mount',
      description: 'Holds your phone on the dashboard',
      categoryId: childCategoryId,
      pricePaise: 30000,
      mrpPaise: 30000,
    });
    cheap = await makeProduct(seller, { title: 'Lanyard', pricePaise: 10000, mrpPaise: 12000, stock: 0 });
    await makeProduct(seller, { title: 'Unreleased phone', status: 'draft' });
  });

  const titles = async (query) => {
    const { status, body } = await anon('GET', `/products?seller=${seller.store.slug}&${query}`);
    assert.equal(status, 200, JSON.stringify(body));
    return body.items.map((p) => p.title);
  };

  it('ranks title matches above description matches and hides drafts', async () => {
    assert.deepEqual(await titles('q=phone'), ['Rugged phone', 'Car mount']);
    assert.deepEqual(await titles('q=phones'), ['Rugged phone', 'Car mount'], 'stemmed');
  });

  it('finds smartphones and iPhones when searching for "phone"', async () => {
    const store = await makeSeller('gadgets');
    await makeProduct(store, { title: 'iPhone 9' });
    await makeProduct(store, { title: 'Galaxy A1', description: 'A budget smartphone' });
    await makeProduct(store, { title: 'Notebook' });
    const { body } = await anon('GET', `/products?seller=${store.store.slug}&q=phone`);
    assert.deepEqual(body.items.map((p) => p.title), ['iPhone 9', 'Galaxy A1']);
  });

  it('combines search, filters and sorting', async () => {
    assert.deepEqual(await titles('sort=price_asc'), ['Lanyard', 'Car mount', 'Rugged phone']);
    assert.deepEqual(await titles('sort=price_desc&in_stock=true'), ['Rugged phone', 'Car mount']);
    assert.deepEqual(await titles('q=phone&sort=price_asc&max_price=50000'), ['Car mount']);
    assert.deepEqual(await titles('min_price=20000&max_price=40000'), ['Car mount']);
    assert.deepEqual(await titles(`category=child-${run}`), ['Car mount']);
    assert.equal((await titles(`category=parent-${run}`)).length, 3, 'a parent includes its children');
    assert.equal((await anon('GET', '/products?min_price=5&max_price=1')).status, 400);
    assert.equal((await anon('GET', '/products?sort=random')).status, 400);
  });

  it('shows a live flash price and filters by what the customer would pay', async () => {
    await pool.query(
      `INSERT INTO flash_sales (product_id, sale_price_paise, sale_qty, starts_at, ends_at, created_by, status)
       VALUES ($1, 20000, 5, now() - interval '1 minute', now() + interval '1 hour', $2, 'approved')`,
      [titled.id, admin.id],
    );
    assert.deepEqual(await titles('sort=price_asc&in_stock=true'), ['Rugged phone', 'Car mount']);
    const { body } = await anon('GET', `/products/${titled.slug}`);
    assert.equal(body.product.flashSale.salePricePaise, 20000);
    assert.equal(body.product.storeName, seller.store.storeName);
    assert.ok((await anon('GET', '/flash-sales/live')).body.items.some((p) => p.id === titled.id));
  });

  it('returns details with related products, the store and the category tree', async () => {
    const { body } = await anon('GET', `/products/${titled.slug}`);
    assert.ok(body.related.length >= 1 && body.related.length <= 8);
    assert.ok(body.related.every((p) => p.id !== titled.id));
    assert.equal((await anon('GET', `/stores/${seller.store.slug}`)).body.store.productCount, 3);
    const tree = (await anon('GET', '/categories')).body.categories;
    assert.equal(tree.find((c) => c.slug === `parent-${run}`).children[0].slug, `child-${run}`);
  });

  it('hides everything of a suspended seller without touching product rows', async () => {
    await admin.send('POST', `/admin/sellers/${seller.store.id}/suspend`);

    assert.deepEqual(await titles(''), []);
    for (const product of [titled, described, cheap]) {
      assert.equal((await anon('GET', `/products/${product.slug}`)).status, 404);
    }
    assert.equal((await anon('GET', `/stores/${seller.store.slug}`)).status, 404);
    assert.ok(!(await anon('GET', '/flash-sales/live')).body.items.some((p) => p.id === titled.id));
    const write = await seller.send('POST', `/seller/products/${titled.id}/stock`, { delta: 1, reason: 'restock' });
    assert.equal(write.body.error.code, 'SELLER_SUSPENDED');
    const { rows } = await pool.query('SELECT status FROM products WHERE id = $1', [titled.id]);
    assert.equal(rows[0].status, 'active');

    await admin.send('POST', `/admin/sellers/${seller.store.id}/approve`);
    assert.equal((await anon('GET', `/products/${titled.slug}`)).status, 200);
  });
});

describe('catalog cache', () => {
  let seller;
  let product;
  const sql = (response) => Number(response.headers.get('x-sql-queries'));

  before(async () => {
    seller = await makeSeller('cached');
    product = await makeProduct(seller, { title: 'Cached kettle' });
  });

  it('serves a product page from Redis after the first request, without SQL or stock', async () => {
    const first = await anon('GET', `/products/${product.slug}`);
    const second = await anon('GET', `/products/${product.slug}`);
    assert.equal(second.status, 200);
    assert.ok(sql(first) > 0);
    assert.equal(sql(second), 0);
    assert.deepEqual(second.body, first.body);
    assert.equal(second.body.product.available, undefined, 'stock is never cached');

    const stats = await admin.send('GET', '/admin/cache-stats');
    assert.ok(stats.body.stats.product.hit >= 1 && stats.body.stats.product.miss >= 1);
    assert.equal((await seller.send('GET', '/admin/cache-stats')).status, 403);
  });

  it('shows a new price on the very next request after the seller edits it', async () => {
    const listing = `/products?seller=${seller.store.slug}`;
    await anon('GET', `/products/${product.slug}`);
    await anon('GET', listing);
    const edit = await seller.send('PATCH', `/seller/products/${product.id}`, { pricePaise: 45000 });
    assert.equal(edit.status, 200);
    assert.equal((await anon('GET', `/products/${product.slug}`)).body.product.pricePaise, 45000);
    assert.equal((await anon('GET', listing)).body.items[0].pricePaise, 45000);
  });

  it('still answers from the database when Redis fails', async (t) => {
    const down = () => Promise.reject(new Error('Connection is closed.'));
    t.mock.method(redis, 'get', down);
    t.mock.method(redis, 'mget', down);
    t.mock.method(redis, 'set', down);
    const page = await anon('GET', `/products/${product.slug}`);
    assert.equal(page.status, 200);
    assert.equal(page.body.product.title, 'Cached kettle');
    assert.ok(sql(page) > 0);
    assert.equal((await anon('GET', `/products?seller=${seller.store.slug}`)).status, 200);
    assert.equal((await anon('GET', '/categories')).status, 200);
    assert.equal((await anon('GET', '/flash-sales/live')).status, 200);
  });

  it('reports live stock for up to 60 products, uncached', async () => {
    const { status, body, headers } = await anon('GET', `/stock?ids=${product.id},${randomUUID()}`);
    assert.equal(status, 200);
    assert.deepEqual(body.stock, [{ productId: product.id, available: 10, flashSale: null }]);
    assert.equal(headers.get('cache-control'), 'no-store');

    await seller.send('POST', `/seller/products/${product.id}/stock`, { delta: -3, reason: 'damaged' });
    assert.equal((await anon('GET', `/stock?ids=${product.id}`)).body.stock[0].available, 7);

    const tooMany = Array.from({ length: 61 }, () => randomUUID()).join(',');
    assert.equal((await anon('GET', `/stock?ids=${tooMany}`)).status, 400);
    assert.equal((await anon('GET', '/stock?ids=not-a-uuid')).status, 400);
  });
});

describe('HTTP caching and keyset pages', () => {
  let seller;
  const sql = (response) => Number(response.headers.get('x-sql-queries'));

  before(async () => {
    seller = await makeSeller('paged');
    // One more than a page (24), with prices out of creation order.
    for (let i = 0; i < 25; i += 1) {
      await makeProduct(seller, { title: `Paged item ${i}`, pricePaise: 10000 + ((i * 7) % 25) * 100 });
    }
  });

  it('lets browsers cache catalog reads, revalidates with an ETag, and never stores user data', async () => {
    const [product] = (await anon('GET', `/products?seller=${seller.store.slug}`)).body.items;
    const url = `${base}/api/products/${product.slug}`;
    const first = await fetch(url);
    assert.match(first.headers.get('cache-control'), /^public, max-age=\d+, stale-while-revalidate=\d+$/);
    const etag = first.headers.get('etag');
    assert.ok(etag);
    // fetch adds Cache-Control: no-cache to a conditional request unless one is given (curl and browsers do not).
    const again = await fetch(url, { headers: { 'if-none-match': etag, 'cache-control': 'max-age=0' } });
    assert.equal(again.status, 304);

    const missing = await fetch(`${base}/api/products/no-such-product-${run}`);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get('cache-control'), 'private, no-store');
    assert.equal((await seller.send('GET', '/cart')).headers.get('cache-control'), 'private, no-store');
    assert.equal((await seller.send('GET', '/auth/me')).headers.get('cache-control'), 'private, no-store');
  });

  it('pages a listing with a cursor in one query, without gaps or repeats', async () => {
    const listing = `/products?seller=${seller.store.slug}&sort=price_asc`;
    const first = await anon('GET', listing);
    assert.equal(sql(first), 1);
    assert.equal(first.body.items.length, 24);
    assert.ok(first.body.nextCursor);
    const second = await anon('GET', `${listing}&cursor=${first.body.nextCursor}`);
    assert.equal(second.body.items.length, 1);
    assert.equal(second.body.nextCursor, null);

    const all = [...first.body.items, ...second.body.items];
    assert.equal(new Set(all.map((p) => p.id)).size, 25);
    const prices = all.map((p) => p.pricePaise);
    assert.deepEqual(prices, [...prices].sort((a, b) => a - b));

    const own = await seller.send('GET', '/seller/products');
    const rest = await seller.send('GET', `/seller/products?cursor=${own.body.nextCursor}`);
    assert.equal(new Set([...own.body.items, ...rest.body.items].map((p) => p.id)).size, 25);

    // A cursor from another sort order, or garbage, is the caller's mistake.
    assert.equal((await anon('GET', `/products?seller=${seller.store.slug}&q=paged&cursor=${first.body.nextCursor}`)).status, 400);
    assert.equal((await anon('GET', '/products?cursor=bm90LWpzb24')).status, 400);
    const badValue = Buffer.from(JSON.stringify(['yesterday', 'x'])).toString('base64url');
    assert.equal((await anon('GET', `/products?cursor=${badValue}`)).status, 400);
  });
});
