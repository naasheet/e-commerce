import './env.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

const { createApp } = await import('../src/app.js');
const { pool } = await import('../src/db/pool.js');
const { migrate } = await import('../src/db/migrate.js');
const { redis, closeRedis } = await import('../src/lib/redis.js');

describe('HTTP skeleton', () => {
  let server;
  let base;

  before(async () => {
    await migrate({ log: () => {} });
    server = createApp().listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    server.close();
    await Promise.all([pool.end(), closeRedis()]);
  });

  it('reports health with the database up', async () => {
    const response = await fetch(`${base}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok', db: 'up' });
  });

  it('is ready with the database migrated and Redis answering', async () => {
    const response = await fetch(`${base}/api/ready`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ready', db: 'up', migrations: 'applied', redis: 'up' });
  });

  it('is not ready without Redis, while health stays up', async (t) => {
    t.mock.method(redis, 'ping', () => Promise.reject(new Error('Connection is closed.')));
    const ready = await fetch(`${base}/api/ready`);
    assert.equal(ready.status, 503);
    assert.equal((await ready.json()).redis, 'down');
    assert.equal((await fetch(`${base}/api/health`)).status, 200);
  });

  it('keeps a safe x-request-id and replaces an unsafe one', async () => {
    const kept = await fetch(`${base}/api/health`, { headers: { 'x-request-id': 'trace-12345678' } });
    assert.equal(kept.headers.get('x-request-id'), 'trace-12345678');

    const replaced = await fetch(`${base}/api/health`, { headers: { 'x-request-id': 'bad id <script>' } });
    assert.match(replaced.headers.get('x-request-id'), /^[0-9a-f-]{36}$/);
  });

  it('allows credentials only for the configured client origin', async () => {
    const response = await fetch(`${base}/api/health`, { headers: { origin: 'http://evil.example' } });
    assert.equal(response.headers.get('access-control-allow-origin'), process.env.CLIENT_URL);
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
  });

  it('returns the error shape for unknown routes, bad JSON and large bodies', async () => {
    const post = (body) =>
      fetch(`${base}/api/missing`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });

    for (const [response, status, code] of [
      [await fetch(`${base}/api/missing`), 404, 'NOT_FOUND'],
      [await post('{'), 400, 'INVALID_JSON'],
      [await post(JSON.stringify({ blob: 'x'.repeat(200_000) })), 413, 'PAYLOAD_TOO_LARGE'],
    ]) {
      assert.equal(response.status, status);
      assert.equal((await response.json()).error.code, code);
    }
  });

  it('no longer serves group carts', async () => {
    const response = await fetch(`${base}/api/group-carts`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'NOT_FOUND');
  });
});
