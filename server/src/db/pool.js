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

/** Runs fn(client) in a transaction: commits if it resolves, rolls back if it throws. */
export async function withTransaction(fn) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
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
