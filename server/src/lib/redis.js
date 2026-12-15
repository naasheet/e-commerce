import Redis from 'ioredis';
import { env } from '../config/env.js';

/** Every key this app writes starts with this, so databases sharing one Redis stay apart. */
export const KEY_PREFIX = `v1:${env.CACHE_NAMESPACE ? `${env.CACHE_NAMESPACE}:` : ''}`;

const options = {
  // Connects on first use, so scripts and tests that never touch Redis never open a socket.
  lazyConnect: true,
  // Redis is a cache here: a command fails fast instead of waiting for a reconnect.
  commandTimeout: 1000,
  // An unreachable host fails the first use in 2 s, not the default 10.
  connectTimeout: 2000,
  maxRetriesPerRequest: 1,
};

function create(name) {
  const client = new Redis(env.REDIS_URL, { ...options, connectionName: name });
  let warned = false;
  client.on('ready', () => (warned = false));
  // Without a listener ioredis logs every failed reconnect; one line per outage is enough.
  client.on('error', (error) => {
    if (!warned) console.error(`Redis (${name}) unavailable:`, error.message);
    warned = true;
  });
  return client;
}

/** The shared client for commands. */
export const redis = create('api');

let subscriber;
/** A second connection for pub/sub, which cannot run other commands. Created on first call. */
export const getSubscriber = () => (subscriber ??= create('api-sub'));

/** Closes both connections; safe to call when they were never opened. */
export async function closeRedis() {
  await Promise.all(
    [redis, subscriber].filter(Boolean).map((client) => (client.status === 'ready' ? client.quit() : client.disconnect())),
  );
}
