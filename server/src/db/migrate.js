import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeDbError } from './describeDbError.js';
import { pool } from './pool.js';

const thisFile = fileURLToPath(import.meta.url);
const migrationsDir = path.join(path.dirname(thisFile), 'migrations');
const LOCK_KEY = 'marketplace:migrate';

async function loadMigrations() {
  const files = (await readdir(migrationsDir)).filter((f) => /^\d{3}_\w+\.sql$/.test(f)).sort();
  const numbers = files.map((f) => f.slice(0, 3));
  if (new Set(numbers).size !== numbers.length) throw new Error('Two migrations share the same number');

  return Promise.all(
    files.map(async (name) => {
      const sql = await readFile(path.join(migrationsDir, name), 'utf8');
      // Line endings are normalised so a Windows checkout has the same checksum.
      const checksum = createHash('sha256').update(sql.replaceAll('\r\n', '\n')).digest('hex');
      return { name, sql, checksum };
    }),
  );
}

/** Names of migrations on disk that the database has not applied yet. */
export async function pendingMigrations(db = pool) {
  const migrations = await loadMigrations();
  const { rows } = await db.query('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.name));
  return migrations.filter((m) => !applied.has(m.name)).map((m) => m.name);
}

/** Applies pending migrations, one transaction each. Returns the names applied. */
export async function migrate({ log = console.log } = {}) {
  const migrations = await loadMigrations();
  const client = await pool.connect();
  try {
    // A migration may build an index for minutes, and waiting for the lock is not a stuck query.
    await client.query('SET statement_timeout = 0');
    await client.query('SET idle_in_transaction_session_timeout = 0');
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       text PRIMARY KEY,
        checksum   text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query('SELECT name, checksum FROM schema_migrations');
    const applied = new Map(rows.map((r) => [r.name, r.checksum]));

    const done = [];
    for (const { name, sql, checksum } of migrations) {
      if (applied.has(name)) {
        if (applied.get(name) !== checksum) {
          throw new Error(`${name} was edited after being applied. Add a new migration instead.`);
        }
        continue;
      }
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [name, checksum]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${name} failed: ${error.message}`, { cause: error });
      }
      log(`applied ${name}`);
      done.push(name);
    }
    if (done.length === 0) log('Nothing to migrate.');
    return done;
  } finally {
    // Destroying the connection also releases the advisory lock.
    client.release(true);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === thisFile) {
  try {
    await migrate();
  } catch (error) {
    console.error(describeDbError(error));
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
