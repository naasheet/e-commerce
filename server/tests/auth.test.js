import './env.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import bcrypt from 'bcrypt';

const { createApp } = await import('../src/app.js');
const { clearCache } = await import('../src/lib/cache.js');
const { migrate } = await import('../src/db/migrate.js');
const { pool } = await import('../src/db/pool.js');
const { closeRedis } = await import('../src/lib/redis.js');
const { assertOwnsSeller } = await import('../src/modules/auth/ownership.js');

const run = randomUUID().slice(0, 8);
const email = (name) => `${name}-${run}@auth.test`;
const PASSWORD = 'Correct-horse-1';

let server;
let base;

/** A minimal cookie jar, so each test client behaves like its own browser. */
function browser(cookies = {}) {
  const send = async (method, path, body, headers = {}) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; '),
        ...(body && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body && JSON.stringify(body),
    });
    for (const header of response.headers.getSetCookie()) {
      const [name, value] = header.split(';')[0].split('=');
      if (value) cookies[name] = value;
      else delete cookies[name];
    }
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
  };
  return { cookies, send };
}

async function createUser(name, role = 'customer') {
  const { rows } = await pool.query(
    'INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4) RETURNING id',
    [email(name), await bcrypt.hash(PASSWORD, 4), name, role],
  );
  return rows[0].id;
}

async function loggedIn(name) {
  const client = browser();
  const response = await client.send('POST', '/api/auth/login', { email: email(name), password: PASSWORD });
  assert.equal(response.status, 200);
  return client;
}

const auditRows = async (action, userId) => {
  const { rows } = await pool.query(
    'SELECT *, host(ip) AS ip_text FROM audit_logs WHERE action = $1 AND entity_id = $2 ORDER BY id',
    [action, userId],
  );
  return rows;
};

before(async () => {
  await migrate({ log: () => {} });
  server = createApp({ authRateLimit: 1000 }).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await pool.query('DELETE FROM users WHERE email LIKE $1', [`%-${run}@auth.test`]);
  await Promise.all([pool.end(), closeRedis()]);
});

describe('register and login', () => {
  const input = { name: 'Asha', email: email('asha'), password: PASSWORD, phone: '9876543210' };

  it('registers a customer, sets httpOnly cookies and returns no password data', async () => {
    const client = browser();
    const response = await client.send('POST', '/api/auth/register', input);
    assert.equal(response.status, 201);
    assert.equal(response.body.user.role, 'customer');
    assert.equal('password_hash' in response.body.user, false);
    for (const cookie of response.headers.getSetCookie()) {
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /SameSite=Lax/);
    }
    assert.equal((await client.send('GET', '/api/auth/me')).body.user.email, input.email);

    const { rows } = await pool.query(
      'SELECT u.password_hash, t.token_hash FROM users u JOIN refresh_tokens t ON t.user_id = u.id WHERE u.email = $1',
      [input.email],
    );
    assert.match(rows[0].password_hash, /^\$2b\$12\$/);
    assert.notEqual(rows[0].token_hash, client.cookies.refresh_token);
  });

  it('rejects a duplicate email, an attempt to choose a role, and weak input', async () => {
    const send = (body) => browser().send('POST', '/api/auth/register', body);
    const duplicate = await send({ ...input, email: input.email.toUpperCase() });
    assert.equal(duplicate.body.error.code, 'EMAIL_TAKEN');
    assert.equal((await send({ ...input, email: email('mallory'), role: 'admin' })).status, 400);
    assert.equal((await send({ ...input, email: email('short'), password: 'abc' })).status, 400);
  });

  it('audits successful and failed logins with ip and request id', async () => {
    const id = await createUser('ravi');
    const headers = { 'x-request-id': `req-${run}-login` };
    const attempt = (password) =>
      browser().send('POST', '/api/auth/login', { email: email('ravi'), password }, headers);

    const failed = await attempt('wrong-password');
    assert.equal(failed.status, 401);
    assert.equal(failed.body.error.code, 'INVALID_CREDENTIALS');
    assert.equal((await attempt(PASSWORD)).status, 200);

    const [failure] = await auditRows('auth.login_failed', id);
    assert.equal(failure.actor_id, null);
    assert.equal(failure.after.email, email('ravi'));
    const [success] = await auditRows('auth.login', id);
    assert.equal(success.actor_id, id);
    for (const row of [failure, success]) {
      assert.ok(row.ip_text.endsWith('127.0.0.1'));
      assert.equal(row.request_id, `req-${run}-login`);
    }
  });

  it('refuses an inactive user at login, refresh and on existing sessions', async () => {
    const id = await createUser('inactive');
    const client = await loggedIn('inactive');
    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [id]);

    assert.equal((await client.send('GET', '/api/auth/me')).status, 401);
    assert.equal((await client.send('POST', '/api/auth/refresh')).status, 401);
    const login = await browser().send('POST', '/api/auth/login', { email: email('inactive'), password: PASSWORD });
    assert.equal(login.body.error.code, 'ACCOUNT_DISABLED');
  });
});

describe('sessions', () => {
  it('rotates the refresh token on every refresh', async () => {
    await createUser('rotate');
    const client = await loggedIn('rotate');
    const first = client.cookies.refresh_token;

    assert.equal((await client.send('POST', '/api/auth/refresh')).status, 200);
    assert.notEqual(client.cookies.refresh_token, first);
    assert.equal((await client.send('GET', '/api/auth/me')).status, 200);
  });

  it('logs the user out everywhere when an old refresh token is reused', async () => {
    const id = await createUser('victim');
    const laptop = await loggedIn('victim');
    const phone = await loggedIn('victim');
    const stolen = laptop.cookies.refresh_token;
    await laptop.send('POST', '/api/auth/refresh');

    const thief = browser({ refresh_token: stolen });
    assert.equal((await thief.send('POST', '/api/auth/refresh')).status, 401);

    for (const client of [laptop, phone]) {
      assert.equal((await client.send('GET', '/api/auth/me')).status, 401);
      assert.equal((await client.send('POST', '/api/auth/refresh')).status, 401);
    }
    assert.equal((await auditRows('auth.token_reuse', id)).length, 1);

    // Presenting the same old token again must not end the owner's next session.
    const relogin = await loggedIn('victim');
    await browser({ refresh_token: stolen }).send('POST', '/api/auth/refresh');
    assert.equal((await relogin.send('GET', '/api/auth/me')).status, 200);
  });

  it('lets only one of two simultaneous uses of a token succeed', async () => {
    await createUser('racer');
    const { cookies } = await loggedIn('racer');
    const results = await Promise.all([1, 2].map(() => browser({ ...cookies }).send('POST', '/api/auth/refresh')));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
  });

  it('logout ends only the current session', async () => {
    const id = await createUser('leaver');
    const laptop = await loggedIn('leaver');
    const phone = await loggedIn('leaver');
    const copy = { ...laptop.cookies };

    assert.equal((await laptop.send('POST', '/api/auth/logout')).status, 204);
    assert.deepEqual(laptop.cookies, {});
    // The old access token stops working at once, not after 15 minutes.
    assert.equal((await browser(copy).send('GET', '/api/auth/me')).status, 401);
    assert.equal((await phone.send('GET', '/api/auth/me')).status, 200);
    assert.equal((await auditRows('auth.logout', id)).length, 1);
  });
});

describe('permissions', () => {
  const patchRole = (client, id, role) => client.send('PATCH', `/api/admin/users/${id}/role`, { role });

  it('returns 401 when logged out and 403 to non-admins', async () => {
    const target = await createUser('target');
    assert.equal((await patchRole(browser(), target, 'admin')).status, 401);
    assert.equal((await patchRole(browser({ access_token: 'forged' }), target, 'admin')).status, 401);

    for (const role of ['customer', 'seller', 'support']) {
      await createUser(`plain-${role}`, role);
      const response = await patchRole(await loggedIn(`plain-${role}`), target, 'admin');
      assert.equal(response.status, 403, role);
      assert.equal(response.body.error.code, 'FORBIDDEN');
    }
  });

  it('lets an admin change a role, audits it, and applies it immediately', async () => {
    const adminId = await createUser('boss', 'admin');
    const userId = await createUser('promoted');
    const admin = await loggedIn('boss');
    const user = await loggedIn('promoted');

    const response = await patchRole(admin, userId, 'support');
    assert.equal(response.status, 200);
    assert.equal(response.body.user.role, 'support');
    assert.equal((await user.send('GET', '/api/auth/me')).body.user.role, 'support');

    const [row] = await auditRows('user.role_change', userId);
    assert.equal(row.actor_id, adminId);
    assert.deepEqual(row.before, { role: 'customer' });
    assert.deepEqual(row.after, { role: 'support' });
    assert.ok(row.ip_text && row.request_id);

    assert.equal((await patchRole(admin, adminId, 'customer')).body.error.code, 'CANNOT_CHANGE_OWN_ROLE');
    assert.equal((await patchRole(admin, randomUUID(), 'support')).status, 404);
    assert.equal((await patchRole(admin, userId, 'superuser')).status, 400);
  });

  it('assertOwnsSeller allows the owner and admins only', () => {
    const product = { seller_id: 'store-1' };
    assert.doesNotThrow(() => assertOwnsSeller(product, { role: 'seller', sellerId: 'store-1' }));
    assert.doesNotThrow(() => assertOwnsSeller(product, { role: 'admin' }));
    assert.throws(() => assertOwnsSeller(product, { role: 'seller', sellerId: 'store-2' }), { status: 403 });
    assert.throws(() => assertOwnsSeller({}, { role: 'seller', sellerId: undefined }), { status: 403 });
  });
});

describe('rate limiting', () => {
  const start = async () => {
    const server = createApp().listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    return { server, attempt: () => fetch(`http://127.0.0.1:${server.address().port}/api/auth/login`, { method: 'POST' }) };
  };

  it('blocks the 11th login attempt from one address, also after a restart', async () => {
    // The other suites log in from this address too; their counts are not this test's.
    await clearCache();
    const first = await start();
    try {
      for (let i = 0; i < 10; i += 1) assert.equal((await first.attempt()).status, 400);
      const blocked = await first.attempt();
      assert.equal(blocked.status, 429);
      assert.equal((await blocked.json()).error.code, 'RATE_LIMITED');
    } finally {
      first.server.close();
    }
    // A new instance (a restart, or the other API container) reads the same counter from Redis.
    const second = await start();
    try {
      assert.equal((await second.attempt()).status, 429);
    } finally {
      second.server.close();
    }
  });
});
