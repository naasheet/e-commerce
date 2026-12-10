import { pool } from '../db/pool.js';

/** Runs work only if no other instance holds the job's advisory lock; returns null if one does. */
export async function withJobLock(key, work) {
  const client = await pool.connect();
  let broken;
  try {
    const lock = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS held', [key]);
    if (!lock.rows[0].held) return null;
    try {
      return await work(client);
    } finally {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [key]);
    }
  } catch (error) {
    broken = error; // drop the connection, which also frees the lock
    throw error;
  } finally {
    client.release(broken);
  }
}

/** Runs task now and every intervalMs, never overlapping. Returns a function that stops it. */
export function every(intervalMs, label, task) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await task();
    } catch (error) {
      console.error(`${label} failed:`, error.message);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  tick();
  return () => clearInterval(timer);
}
