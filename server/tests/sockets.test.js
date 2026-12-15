import './env.js';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { after, afterEach, before, describe, it } from 'node:test';
import bcrypt from 'bcrypt';
import { io as connectClient } from 'socket.io-client';

const { env } = await import('../src/config/env.js');
const { createApp } = await import('../src/app.js');
const { migrate } = await import('../src/db/migrate.js');
const { pool, withTransaction } = await import('../src/db/pool.js');
const { closeRedis } = await import('../src/lib/redis.js');
const { createSocketServer } = await import('../src/sockets/index.js');
const { emitAfterCommit } = await import('../src/sockets/emitter.js');
const { expireReservations } = await import('../src/jobs/reservationExpiry.js');
const inventory = await import('../src/modules/inventory/service.js');

const run = randomUUID().slice(0, 8);
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let server;
let closeSockets;
let base;
let sellerId;
let categoryId;
const clients = [];

/** A connected socket that remembers everything it was sent. */
async function connect({ cookie, origin = env.CLIENT_URL, url = base } = {}) {
  const socket = connectClient(url, {
    forceNew: true,
    reconnection: false,
    transports: ['websocket'],
    extraHeaders: { origin, ...(cookie && { cookie }) },
  });
  const inbox = { 'stock:update': [], 'viewers:update': [], session: [] };
  socket.onAny((event, payload) => (inbox[event] ??= []).push(payload));
  clients.push(socket);
  await new Promise((resolve, reject) => {
    socket.once('session', resolve);
    socket.once('connect_error', reject);
  });
  return {
    socket,
    inbox,
    send: (event, payload) => socket.timeout(2000).emitWithAck(event, payload),
    /** Waits for a message of this type that satisfies check. */
    async until(event, check, ms = 4000) {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const found = (inbox[event] ?? []).find(check);
        if (found) return found;
        await sleep(20);
      }
      assert.fail(`no matching ${event}; got ${JSON.stringify(inbox[event])}`);
    },
  };
}

async function makeProduct(stock = 10) {
  const slug = `ws-${randomUUID().slice(0, 12)}`;
  return one(
    `INSERT INTO products (seller_id, category_id, title, slug, price_paise, mrp_paise, stock_on_hand, status)
     VALUES ($1, $2, $3, $3, 10000, 10000, $4, 'active') RETURNING id`,
    [sellerId, categoryId, slug, stock],
  );
}

async function makeUser(name, role = 'customer') {
  const email = `${name}-${run}@ws.test`;
  const { id } = await one('INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4) RETURNING id', [
    email,
    await bcrypt.hash('Correct-horse-1', 4),
    name,
    role,
  ]);
  const response = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Correct-horse-1' }),
  });
  return { id, cookie: response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
}

before(async () => {
  await migrate({ log: () => {} });
  server = createApp({ authRateLimit: 1000 }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  closeSockets = createSocketServer(server);
  base = `http://127.0.0.1:${server.address().port}`;

  const owner = await makeUser('owner', 'seller');
  sellerId = (await one(
    `INSERT INTO sellers (user_id, store_name, slug, status) VALUES ($1, $2, $2, 'approved') RETURNING id`,
    [owner.id, `ws-${run}`],
  )).id;
  categoryId = (await one('INSERT INTO categories (name, slug) VALUES ($1, $1) RETURNING id', [`ws-${run}`])).id;
});

afterEach(() => {
  for (const socket of clients.splice(0)) socket.disconnect();
});

after(async () => {
  await closeSockets();
  const products = 'SELECT id FROM products WHERE seller_id = $1';
  await pool.query(`DELETE FROM stock_reservations WHERE product_id IN (${products})`, [sellerId]);
  await pool.query(`DELETE FROM cart_items WHERE product_id IN (${products})`, [sellerId]);
  await pool.query('DELETE FROM products WHERE seller_id = $1', [sellerId]);
  await pool.query('DELETE FROM sellers WHERE id = $1', [sellerId]);
  await pool.query('DELETE FROM categories WHERE id = $1', [categoryId]);
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%-${run}@ws.test`]);
  await Promise.all([pool.end(), closeRedis()]);
});

describe('handshake', () => {
  it('identifies logged-in users, gives guests a cookie and refuses foreign origins', async () => {
    const user = await makeUser('shopper');
    assert.equal((await connect({ cookie: user.cookie })).inbox.session[0].userId, user.id);
    assert.equal((await connect({ cookie: 'access_token=forged' })).inbox.session[0].userId, null);

    // The cookie rides on the WebSocket upgrade response, as there is no polling handshake.
    const setCookie = await new Promise((resolve, reject) => {
      const request = http.request(`${base}/socket.io/?EIO=4&transport=websocket`, {
        headers: {
          connection: 'Upgrade',
          upgrade: 'websocket',
          origin: env.CLIENT_URL,
          'sec-websocket-key': randomBytes(16).toString('base64'),
          'sec-websocket-version': '13',
        },
      });
      request.on('upgrade', (response, socket) => {
        socket.destroy();
        resolve(response.headers['set-cookie'][0]);
      });
      request.on('error', reject);
      request.end();
    });
    assert.match(setCookie, /^anon_id=[0-9a-f-]{36};.*HttpOnly; SameSite=Lax/);
    const polling = await fetch(`${base}/socket.io/?EIO=4&transport=polling`, { headers: { origin: env.CLIENT_URL } });
    assert.equal(polling.status, 400, 'long-polling is off');
    await assert.rejects(connect({ origin: 'http://evil.example' }));
  });

  it('validates payloads, caps the watch list and rate limits', async () => {
    const client = await connect();
    assert.deepEqual(await client.send('product:watch', { productIds: ['nope'] }), { ok: false, error: 'invalid_payload' });
    assert.deepEqual(await client.send('nonsense', {}), { ok: false, error: 'invalid_payload' });

    const ids = () => Array.from({ length: 40 }, () => randomUUID());
    assert.deepEqual(await client.send('product:watch', { productIds: ids() }), { ok: true });
    assert.deepEqual(await client.send('product:watch', { productIds: ids() }), { ok: false, error: 'watch_limit' });

    const replies = await Promise.all(
      Array.from({ length: 40 }, () => client.send('product:unwatch', { productIds: [randomUUID()] })),
    );
    assert.ok(replies.some((r) => r.error === 'rate_limited'));
  });
});

describe('live stock', () => {
  const available = (productId, value) => (u) => u.productId === productId && u.available === value;

  it('sends current stock on watch, then one coalesced update within a second', async () => {
    const product = await makeProduct(10);
    const client = await connect();
    await client.send('product:watch', { productIds: [product.id] });
    await client.until('stock:update', available(product.id, 10));
    client.inbox['stock:update'].length = 0;

    const user = await makeUser('burst');
    const started = Date.now();
    await Promise.all(
      [1, 2, 3].map(() => inventory.reserve([{ productId: product.id, qty: 1 }], { userId: user.id, source: 'checkout' })),
    );
    await client.until('stock:update', available(product.id, 7));
    assert.ok(Date.now() - started < 1000);
    await sleep(400);
    assert.equal(client.inbox['stock:update'].length, 1, 'three changes, one message');
  });

  it('says nothing for a change that was rolled back, or to those not watching', async () => {
    const product = await makeProduct(5);
    const [watcher, bystander] = [await connect(), await connect()];
    await watcher.send('product:watch', { productIds: [product.id] });
    await watcher.until('stock:update', available(product.id, 5));
    watcher.inbox['stock:update'].length = 0;

    const user = await makeUser('rollback');
    await assert.rejects(
      withTransaction(async (client) => {
        await inventory.reserve([{ productId: product.id, qty: 2 }], { userId: user.id, source: 'checkout' }, client);
        emitAfterCommit('test:event', `product:${product.id}`, {});
        throw new Error('undo');
      }),
    );
    await sleep(500);
    assert.deepEqual([watcher.inbox['stock:update'], watcher.inbox['test:event'], bystander.inbox['stock:update']], [[], undefined, []]);
  });

  it('announces stock given back by the expiry worker', async () => {
    const product = await makeProduct(3);
    const user = await makeUser('expiry');
    await inventory.reserve([{ productId: product.id, qty: 3 }], { userId: user.id, source: 'checkout' });
    const client = await connect();
    await client.send('product:watch', { productIds: [product.id] });
    await client.until('stock:update', available(product.id, 0));

    await pool.query(`UPDATE stock_reservations SET expires_at = now() - interval '1 second' WHERE user_id = $1`, [user.id]);
    await expireReservations();
    await client.until('stock:update', available(product.id, 3));
  });
});

describe('viewers', () => {
  it('counts people rather than tabs, and goes down when they leave', async () => {
    const product = await makeProduct();
    const user = await makeUser('viewer');
    const count = (n) => (u) => u.productId === product.id && u.count === n;
    const view = async (options) => {
      const client = await connect(options);
      await client.send('product:view', { productId: product.id });
      return client;
    };

    const first = await view({ cookie: user.cookie });
    await first.until('viewers:update', count(1));
    const secondTab = await view({ cookie: user.cookie });
    await secondTab.until('viewers:update', count(1));
    const guestA = await view({ cookie: `anon_id=${randomUUID()}` });
    const guestB = await view({ cookie: `anon_id=${randomUUID()}` });
    await first.until('viewers:update', count(3), 5000);
    assert.ok(!first.inbox['viewers:update'].some((u) => u.count > 3));

    first.inbox['viewers:update'].length = 0;
    secondTab.socket.disconnect(); // the same person still has a tab open
    guestA.socket.disconnect();
    await guestB.send('product:unview', { productId: product.id });
    await first.until('viewers:update', count(1), 5000);
  });

  it('sends the room at most one count every two seconds', async () => {
    const product = await makeProduct();
    const watcher = await connect();
    await watcher.send('product:watch', { productIds: [product.id] });
    const times = [];
    watcher.socket.on('viewers:update', () => times.push(Date.now()));
    for (let i = 0; i < 5; i += 1) {
      await (await connect({ cookie: `anon_id=${randomUUID()}` })).send('product:view', { productId: product.id });
    }
    await watcher.until('viewers:update', (u) => u.count === 5, 6000);
    assert.equal(times.length, 2);
    assert.ok(times[1] - times[0] >= 1900);
  });
});

describe('presence trim', () => {
  it('drops viewers whose tabs stopped heartbeating, and their tab counts', async () => {
    const { KEY_PREFIX, redis } = await import('../src/lib/redis.js');
    const { countViewers, createPresence } = await import('../src/sockets/presence.js');
    const productId = randomUUID();
    const presence = createPresence({ to: () => ({ emit: () => {} }) });
    await presence.add(productId, 'a:fresh');
    await presence.add(productId, 'a:gone');
    await redis.zadd(`${KEY_PREFIX}viewers:${productId}`, Date.now() - 61_000, 'a:gone');
    assert.equal(await countViewers(productId), 1, 'outside the window is not counted');

    await presence.trim();
    assert.deepEqual(await redis.zrange(`${KEY_PREFIX}viewers:${productId}`, 0, -1), ['a:fresh']);
    assert.deepEqual(await redis.hkeys(`${KEY_PREFIX}viewertabs:${productId}`), ['a:fresh']);
    presence.close();
  });
});

describe('two instances', () => {
  let child;
  let other;

  /** Starts a second API process (src/index.js) on a free port, sharing the database and Redis. */
  async function startInstance() {
    const probe = http.createServer().listen(0);
    await new Promise((resolve) => probe.once('listening', resolve));
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    const cwd = fileURLToPath(new URL('..', import.meta.url));
    child = spawn(process.execPath, ['src/index.js'], { cwd, env: { ...process.env, PORT: String(port) } });
    let output = '';
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (chunk) => {
        output += chunk;
        if (output.includes('API listening')) resolve();
      });
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('exit', (code) => reject(new Error(`instance exited with ${code}: ${output}`)));
    });
    return `http://127.0.0.1:${port}`;
  }

  before(async () => {
    other = await startInstance();
  });

  after(() => {
    if (child.exitCode === null) child.kill();
  });

  function login(url, cookie) {
    return async (method, path, body) => {
      const res = await fetch(`${url}/api${path}`, {
        method,
        headers: { cookie, ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    };
  }

  it('sends stock changes and viewer counts to clients on both, and survives one dying', async () => {
    const product = await makeProduct(10);
    const available = (value) => (u) => u.productId === product.id && u.available === value;
    const count = (n) => (u) => u.productId === product.id && u.count === n;
    const guest = () => `anon_id=${randomUUID()}`;

    // One watcher on each instance.
    const onA = await connect();
    const onB = await connect({ url: other });
    for (const client of [onA, onB]) {
      await client.send('product:watch', { productIds: [product.id] });
      await client.until('stock:update', available(10));
    }

    // Bought on A, heard on B.
    const buyerA = await makeUser('buyer-a');
    await inventory.reserve([{ productId: product.id, qty: 1 }], { userId: buyerA.id, source: 'checkout' });
    await onB.until('stock:update', available(9));

    // Bought over HTTP on B, heard on A.
    const buyerB = login(other, (await makeUser('buyer-b')).cookie);
    assert.equal((await buyerB('POST', '/cart/items', { productId: product.id, qty: 2 })).status, 201);
    assert.equal((await buyerB('POST', '/checkout/start')).status, 200);
    await onA.until('stock:update', available(7));

    // Three people viewing: two on A, one on B. Everyone sees 3.
    const cookieC = guest();
    const viewers = [await connect({ cookie: guest() }), await connect({ cookie: guest() }), await connect({ url: other, cookie: cookieC })];
    for (const viewer of viewers) await viewer.send('product:view', { productId: product.id });
    for (const client of [onA, onB, ...viewers]) await client.until('viewers:update', count(3), 5000);

    // B dies without a goodbye. Its clients come back through A (in production, Nginx sends them there).
    child.kill();
    await new Promise((resolve) => child.once('exit', resolve));
    const back = await connect({ cookie: cookieC });
    await back.send('product:watch', { productIds: [product.id] });
    await back.until('stock:update', available(7));
    assert.deepEqual(await back.send('product:view', { productId: product.id }), { ok: true });
    await back.until('viewers:update', count(3), 5000); // the same person, not a fourth

    await inventory.reserve([{ productId: product.id, qty: 1 }], { userId: buyerA.id, source: 'checkout' });
    await back.until('stock:update', available(6));
  });
});
