// Imported first by every test. Tests run against their own database (TEST_DATABASE_URL, or
// the configured one with "_test" added), which is created if missing.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env'), quiet: true });

process.env.NODE_ENV = 'test';

const defaults = {
  PORT: '4000',
  CLIENT_URL: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef',
  JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef',
  RAZORPAY_KEY_ID: 'rzp_test_x',
  RAZORPAY_KEY_SECRET: 'x',
  RAZORPAY_WEBHOOK_SECRET: 'x',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_USER: 'x',
  SMTP_PASS: 'x',
  SMTP_FROM: 'test@marketplace.test',
};
for (const [key, value] of Object.entries(defaults)) process.env[key] ||= value;

function testDatabaseUrl() {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL or TEST_DATABASE_URL to run the tests');
  const url = new URL(process.env.DATABASE_URL);
  url.pathname += '_test';
  return url.href;
}

async function createIfMissing(url) {
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const client = new pg.Client({ connectionString: adminUrl.href });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (!rowCount) await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`);
  } catch (error) {
    // Test files run in parallel; another one may have created it first.
    if (!['42P04', '23505'].includes(error.code)) throw error;
  } finally {
    await client.end();
  }
}

process.env.DATABASE_URL = testDatabaseUrl();
// Redis database 15, and a namespace per test process so runs never see each other's cache.
const redisUrl = new URL(process.env.TEST_REDIS_URL || process.env.REDIS_URL || 'redis://localhost:6379');
if (!process.env.TEST_REDIS_URL) redisUrl.pathname = '/15';
process.env.REDIS_URL = redisUrl.href;
process.env.CACHE_NAMESPACE = `test-${process.pid}`;
await createIfMissing(process.env.DATABASE_URL);
