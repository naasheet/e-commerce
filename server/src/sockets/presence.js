// Who is on which product page, shared by every API instance through Redis.
// viewers:<id>    sorted set, viewerKey -> last seen (ms). The count is everyone seen in WINDOW_MS.
// viewertabs:<id> hash, viewerKey -> open tabs, so one person's second tab closing keeps them counted.
// viewersent:<id> SET NX PX key: whichever instance takes it sends the next count to the room.
import { KEY_PREFIX, redis } from '../lib/redis.js';
import { productRoom } from './rooms.js';

export const THROTTLE_MS = 2000;
export const WINDOW_MS = 60_000; // the client heartbeats every 25 s
const KEY_TTL_MS = 2 * WINDOW_MS;

const people = (productId) => `${KEY_PREFIX}viewers:${productId}`;
const tabs = (productId) => `${KEY_PREFIX}viewertabs:${productId}`;
const sent = (productId) => `${KEY_PREFIX}viewersent:${productId}`;

redis.defineCommand('viewerLeave', {
  numberOfKeys: 2,
  lua: `local n = redis.call('HINCRBY', KEYS[2], ARGV[1], -1)
if n <= 0 then redis.call('HDEL', KEYS[2], ARGV[1]); redis.call('ZREM', KEYS[1], ARGV[1]) end
return n`,
});
redis.defineCommand('viewerTrim', {
  numberOfKeys: 2,
  lua: `local stale = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, 1000)
if #stale > 0 then redis.call('ZREM', KEYS[1], unpack(stale)); redis.call('HDEL', KEYS[2], unpack(stale)) end
return #stale`,
});

export const countViewers = (productId) => redis.zcount(people(productId), Date.now() - WINDOW_MS, '+inf');

export function createPresence(io) {
  const scheduled = new Map(); // productId -> retry timer (null while a send is being tried)
  let closed = false;

  /** At most one message per product every two seconds across all instances; the last change is never lost. */
  function announce(productId) {
    if (closed || scheduled.has(productId)) return;
    scheduled.set(productId, null);
    attempt(productId);
  }

  async function attempt(productId) {
    try {
      if (await redis.set(sent(productId), '1', 'PX', THROTTLE_MS, 'NX')) {
        scheduled.delete(productId); // a change from now on schedules the next send
        const count = await countViewers(productId);
        if (!closed) io.to(productRoom(productId)).emit('viewers:update', { productId, count });
        return;
      }
      const wait = await redis.pttl(sent(productId));
      if (!closed) scheduled.set(productId, setTimeout(() => attempt(productId), Math.max(wait, 1)));
    } catch (error) {
      scheduled.delete(productId);
      console.error('Viewer count broadcast failed:', error.message);
    }
  }

  return {
    count: countViewers,
    async add(productId, viewerKey) {
      await redis
        .multi()
        .zadd(people(productId), Date.now(), viewerKey)
        .hincrby(tabs(productId), viewerKey, 1)
        .pexpire(people(productId), KEY_TTL_MS)
        .pexpire(tabs(productId), KEY_TTL_MS)
        .exec();
      announce(productId);
    },
    /** Keeps an open tab counted; re-announces only if the viewer had been trimmed meanwhile. */
    async heartbeat(productId, viewerKey) {
      const [[, added]] = await redis
        .multi()
        .zadd(people(productId), Date.now(), viewerKey)
        .pexpire(people(productId), KEY_TTL_MS)
        .pexpire(tabs(productId), KEY_TTL_MS)
        .exec();
      if (added) announce(productId);
    },
    async remove(productId, viewerKey) {
      if ((await redis.viewerLeave(people(productId), tabs(productId), viewerKey)) <= 0) announce(productId);
    },
    /** Drops viewers whose tabs stopped heartbeating (a crashed instance, a lost network). */
    async trim() {
      const stream = redis.scanStream({ match: `${KEY_PREFIX}viewers:*`, type: 'zset', count: 200 });
      for await (const keys of stream) {
        for (const key of keys) {
          const productId = key.slice(`${KEY_PREFIX}viewers:`.length);
          if (await redis.viewerTrim(key, tabs(productId), Date.now() - WINDOW_MS)) announce(productId);
        }
      }
    },
    close() {
      closed = true;
      for (const timer of scheduled.values()) clearTimeout(timer);
      scheduled.clear();
    },
  };
}
