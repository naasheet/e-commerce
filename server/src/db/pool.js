import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { env } from '../config/env.js';

// int8 (money in paise, count(*), bigserial) arrives as a string by default.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new RangeError(`int8 value out of safe range: ${value}`);
  return number;
});

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
});

// An idle client losing its connection must not crash the process.
pool.on('error', (error) => console.error('Idle database client error:', error.message));

export const query = (text, params) => pool.query(text, params);

/** Per-request counters; the request log reads them. */
export const requestStats = new AsyncLocalStorage();
const clientQuery = pg.Client.prototype.query;
pg.Client.prototype.query = function countedQuery(...args) {
  const stats = requestStats.getStore();
  if (stats) stats.sql += 1;
  return clientQuery.apply(this, args);
};

const commitHooks = new AsyncLocalStorage();

/** Runs task when the current transaction commits, or now if there is none. */
export function afterCommit(task) {
  const hooks = commitHooks.getStore();
  if (hooks) hooks.push(task);
  else task();
}

/** Runs fn(client) in a transaction: commits if it resolves, rolls back if it throws. */
export async function withTransaction(fn) {
  const client = await pool.connect();
  let broken;
  const hooks = [];
  try {
    await client.query('BEGIN');
    const result = await commitHooks.run(hooks, () => fn(client));
    await client.query('COMMIT');
    // Awaited, so a cache dropped after commit is gone before the caller answers.
    for (const task of hooks) {
      try {
        await task();
      } catch (error) {
        console.error('After-commit task failed:', error.message); // the data is already saved
      }
    }
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      broken = rollbackError; // discard this connection instead of returning it to the pool
    }
    throw error;
  } finally {
    client.release(broken);
  }
}
