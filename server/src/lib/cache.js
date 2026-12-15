// Cache-aside in Redis (docs/PERF.md rules 2-4). Values are JSON with a soft expiry inside:
// past it the stale copy is still served while one request refreshes it in the background.
// Tags are version stamps folded into the key, so bumping a tag orphans every key built on it.
// Redis trouble never fails a request: the loader is called instead.
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { redis } from './redis.js';

const PREFIX = `v1:${env.CACHE_NAMESPACE ? `${env.CACHE_NAMESPACE}:` : ''}`;
const STATS_KEY = `${PREFIX}stats`;
const LOCK_MS = 5000;
const WAIT_MS = 200;
const POLL_MS = 25;
// Longer than any value lives; an expired tag just gets a fresh stamp.
const TAG_TTL_SEC = 24 * 3600;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = () => `${Date.now().toString(36)}${randomUUID().slice(0, 4)}`;

/** Ready to use, or skipped at once so a Redis outage costs nothing per request. */
let firstConnect;
async function available() {
  // The first use opens the lazy connection, once for everyone; after that a down Redis is
  // skipped without waiting.
  if (redis.status === 'wait') firstConnect ??= redis.connect().catch(() => {});
  if (firstConnect) await firstConnect;
  return redis.status === 'ready';
}

function count(key, outcome) {
  redis.hincrby(STATS_KEY, `${key.split(':')[0]}:${outcome}`, 1).catch(() => {});
}

/**
 * A missing tag gets a fresh random stamp, never a reused one: if LRU evicted a tag, keys built
 * on its old stamp must not come back to life.
 */
async function tagStamps(tags) {
  if (!tags.length) return [];
  const keys = tags.map((tag) => `${PREFIX}tag:${tag}`);
  const stamps = await redis.mget(keys);
  return Promise.all(
    stamps.map(async (value, i) => {
      if (value) return value;
      await redis.set(keys[i], stamp(), 'EX', TAG_TTL_SEC, 'NX');
      return redis.get(keys[i]);
    }),
  );
}

async function store(fullKey, ttlSec, value) {
  const entry = JSON.stringify({ v: value, s: Date.now() + ttlSec * 1000 });
  // Kept for twice the TTL: the second half is the stale-while-revalidate window.
  await redis.set(fullKey, entry, 'PX', ttlSec * 2000);
}

/**
 * Loads under the key's lock and stores the result: { value }, or undefined when another request
 * holds the lock. If Redis fails at the lock, a request still gets its value; a background
 * refresh just gives up.
 */
async function refresh(fullKey, ttlSec, loader, { background = false } = {}) {
  const lockKey = `${fullKey}:lock`;
  const token = stamp();
  let locked;
  try {
    locked = (await redis.set(lockKey, token, 'PX', LOCK_MS, 'NX')) === 'OK';
  } catch {
    return background ? undefined : { value: await loader() };
  }
  if (!locked) return undefined;
  try {
    const value = await loader();
    await store(fullKey, ttlSec, value).catch(() => {});
    return { value };
  } finally {
    // Only our own lock: a slow load may have outlived it and someone else may hold it now.
    redis
      .eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end", 1, lockKey, token)
      .catch(() => {});
  }
}

/**
 * Returns the cached value of key, or loader() stored for ttlSec. tags: names such as
 * 'listing' or 'product:<slug>' whose invalidation must drop this key.
 */
export async function getOrSet(key, ttlSec, loader, { tags = [] } = {}) {
  if (!(await available())) return loader();
  let fullKey;
  let cached;
  try {
    fullKey = [`${PREFIX}${key}`, ...(await tagStamps(tags))].join('|');
    cached = await redis.get(fullKey);
  } catch {
    return loader();
  }

  if (cached) {
    const { v, s } = JSON.parse(cached);
    if (Date.now() < s) {
      count(key, 'hit');
      return v;
    }
    count(key, 'stale');
    refresh(fullKey, ttlSec, loader, { background: true }).catch((error) =>
      console.error(`Cache refresh of ${key} failed:`, error.message),
    );
    return v;
  }

  count(key, 'miss');
  const loaded = await refresh(fullKey, ttlSec, loader);
  if (loaded) return loaded.value;

  // Someone else is building it: wait briefly for their copy rather than loading again.
  for (let waited = 0; waited < WAIT_MS; waited += POLL_MS) {
    await sleep(POLL_MS);
    const value = await redis.get(fullKey).catch(() => null);
    if (value) return JSON.parse(value).v;
  }
  return loader();
}

/** Drops every key built on these tags. Call after the transaction commits. Never throws. */
export async function invalidateTags(...tags) {
  if (!tags.length) return;
  if (!(await available())) {
    console.error(`Cache invalidation of ${tags.join(', ')} skipped: Redis is not connected`);
    return;
  }
  try {
    const pipeline = redis.pipeline();
    for (const tag of tags) pipeline.set(`${PREFIX}tag:${tag}`, stamp(), 'EX', TAG_TTL_SEC);
    await pipeline.exec();
  } catch (error) {
    // The keys still expire on their own, within their TTL.
    console.error(`Cache invalidation of ${tags.join(', ')} failed:`, error.message);
  }
}

/** { [prefix]: { hit, miss, stale } } since the counters were last reset. */
export async function stats() {
  const raw = await redis.hgetall(STATS_KEY);
  const result = {};
  for (const [field, value] of Object.entries(raw)) {
    const [prefix, outcome] = field.split(':');
    result[prefix] ??= { hit: 0, miss: 0, stale: 0 };
    result[prefix][outcome] = Number(value);
  }
  return result;
}

/** Deletes every key of this namespace, e.g. after the database was reseeded. */
export async function clearCache() {
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', `${PREFIX}*`, 'COUNT', 500);
    if (keys.length) await redis.unlink(...keys);
    cursor = next;
  } while (cursor !== '0');
}
