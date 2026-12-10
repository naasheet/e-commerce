import './env.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

const { migrate } = await import('../src/db/migrate.js');
const { pool, withTransaction } = await import('../src/db/pool.js');

const ROLLBACK = new Error('rollback test data');

/** Runs fn in a transaction that is always rolled back, so tests leave no rows. */
const scratch = (fn) =>
  assert.rejects(
    withTransaction(async (client) => {
      await fn(client);
      throw ROLLBACK;
    }),
    (error) => error === ROLLBACK,
  );

async function makeProduct(client) {
  const { rows } = await client.query(`
    WITH u AS (
      INSERT INTO users (email, password_hash, name, role)
      VALUES ('schema-test@marketplace.test', 'x', 'Schema Test', 'seller') RETURNING id
    ), s AS (
      INSERT INTO sellers (user_id, store_name, slug) SELECT id, 'Test', 'schema-test-store' FROM u RETURNING id
    ), c AS (
      INSERT INTO categories (name, slug) VALUES ('Test', 'schema-test-category') RETURNING id
    )
    INSERT INTO products (seller_id, category_id, title, slug, price_paise, mrp_paise, stock_on_hand)
    SELECT s.id, c.id, 'Test', 'schema-test-product', 100, 120, 5 FROM s, c
    RETURNING id`);
  return rows[0].id;
}

describe('database schema', () => {
  before(() => migrate({ log: () => {} }));
  after(() => pool.end());

  it('applies nothing on a second migration run', async () => {
    assert.deepEqual(await migrate({ log: () => {} }), []);
  });

  for (const sql of ["UPDATE audit_logs SET action = 'x'", 'DELETE FROM audit_logs', 'TRUNCATE audit_logs']) {
    it(`rejects: ${sql}`, async () => {
      await assert.rejects(pool.query(sql), /append-only/);
    });
  }

  it('rejects reserving more stock than is on hand', async () => {
    await scratch(async (client) => {
      const id = await makeProduct(client);
      await client.query('SAVEPOINT s');
      await assert.rejects(client.query('UPDATE products SET stock_reserved = 6 WHERE id = $1', [id]), {
        constraint: 'products_stock_reserved_check',
      });
      await client.query('ROLLBACK TO SAVEPOINT s');
      await client.query('UPDATE products SET stock_reserved = 5 WHERE id = $1', [id]);
    });
  });

  it('creates flash sales as pending until approved', async () => {
    await scratch(async (client) => {
      const productId = await makeProduct(client);
      const { rows } = await client.query(
        `INSERT INTO flash_sales (product_id, sale_price_paise, sale_qty, starts_at, ends_at, created_by)
         SELECT $1, 50, 1, now(), now() + interval '1 hour', id FROM users WHERE email = 'schema-test@marketplace.test'
         RETURNING status`,
        [productId],
      );
      assert.equal(rows[0].status, 'pending');
    });
  });

  it('refreshes products.updated_at on update', async () => {
    await scratch(async (client) => {
      const id = await makeProduct(client);
      const { rows } = await client.query(
        `UPDATE products SET updated_at = '2000-01-01' WHERE id = $1 RETURNING updated_at = now() AS refreshed`,
        [id],
      );
      assert.equal(rows[0].refreshed, true);
    });
  });
});
