import { randomUUID } from 'node:crypto';
import { createAdapter } from '@socket.io/redis-adapter';
import cookieParser from 'cookie-parser';
import { Server } from 'socket.io';
import { z } from 'zod';
import { env } from '../config/env.js';
import { every } from '../jobs/withJobLock.js';
import { KEY_PREFIX, getSubscriber, redis } from '../lib/redis.js';
import { ACCESS_COOKIE } from '../modules/auth/cookies.js';
import { authenticate } from '../modules/auth/service.js';
import { setSocketServer } from './emitter.js';
import { createPresence } from './presence.js';
import { STAFF_ROOM, productRoom, userRoom } from './rooms.js';
import { readStock } from '../modules/stock/repo.js';
import { tokenBucket } from './tokenBucket.js';

export const ANON_COOKIE = 'anon_id';
export const MAX_WATCHED = 60;
const RATE = { capacity: 20, perSecond: 5 };

const id = z.uuid().toLowerCase();
const schemas = {
  'product:watch': z.strictObject({ productIds: z.array(id).min(1).max(MAX_WATCHED) }),
  'product:unwatch': z.strictObject({ productIds: z.array(id).min(1).max(MAX_WATCHED) }),
  'product:view': z.strictObject({ productId: id }),
  'product:unview': z.strictObject({ productId: id }),
  'product:heartbeat': z.strictObject({}),
};

/** Gives each visitor without one an anonymous id cookie, on the handshake response. */
function identifyVisitors(io) {
  io.engine.use(cookieParser());
  io.engine.use((req, _res, next) => {
    const existing = id.safeParse(req.cookies?.[ANON_COOKIE]);
    req.anonId = existing.success ? existing.data : randomUUID();
    req.isNewVisitor = !existing.success;
    next();
  });
  io.engine.on('initial_headers', (headers, req) => {
    if (!req.isNewVisitor) return;
    const secure = env.NODE_ENV === 'production' ? '; Secure' : '';
    headers['set-cookie'] = `${ANON_COOKIE}=${req.anonId}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`;
  });
}

async function identify(socket, next) {
  try {
    const user = await authenticate(socket.request.cookies?.[ACCESS_COOKIE]);
    socket.data.user = { id: user.id, role: user.role };
  } catch (error) {
    if (error.status !== 401) return next(error);
    socket.data.user = { anonId: socket.request.anonId };
  }
  next();
}

const handlers = {
  async 'product:watch'(socket, { productIds }) {
    const watching = socket.data.watching;
    const added = [...new Set(productIds)].filter((p) => !watching.has(p));
    const accepted = added.slice(0, MAX_WATCHED - watching.size);
    for (const productId of accepted) {
      watching.add(productId);
      socket.join(productRoom(productId));
    }
    // Current values at once, which also catches up after a reconnect.
    const wanted = productIds.filter((p) => watching.has(p));
    if (wanted.length) for (const update of await readStock(wanted)) socket.emit('stock:update', update);
    return accepted.length < added.length ? { ok: false, error: 'watch_limit' } : { ok: true };
  },

  'product:unwatch'(socket, { productIds }) {
    for (const productId of productIds) {
      socket.data.watching.delete(productId);
      // Stay in the room while the product page is still open.
      if (socket.data.viewing !== productId) socket.leave(productRoom(productId));
    }
    return { ok: true };
  },

  async 'product:view'(socket, { productId }, presence) {
    if (socket.data.viewing === productId) {
      await presence.heartbeat(productId, socket.data.viewerKey);
    } else {
      if (socket.data.viewing) await handlers['product:unview'](socket, { productId: socket.data.viewing }, presence);
      socket.data.viewing = productId;
      socket.join(productRoom(productId));
      await presence.add(productId, socket.data.viewerKey);
    }
    socket.emit('viewers:update', { productId, count: await presence.count(productId) });
    return { ok: true };
  },

  async 'product:unview'(socket, { productId }, presence) {
    if (socket.data.viewing !== productId) return { ok: true };
    socket.data.viewing = null;
    if (!socket.data.watching.has(productId)) socket.leave(productRoom(productId));
    await presence.remove(productId, socket.data.viewerKey);
    return { ok: true };
  },

  async 'product:heartbeat'(socket, _payload, presence) {
    if (socket.data.viewing) await presence.heartbeat(socket.data.viewing, socket.data.viewerKey);
    return { ok: true };
  },
};

function onConnection(socket, presence) {
  const { user } = socket.data;
  socket.data.watching = new Set();
  socket.data.viewing = null;
  socket.data.viewerKey = user.id ? `u:${user.id}` : `a:${user.anonId}`;
  if (user.id) socket.join(userRoom(user.id));
  if (user.role === 'admin' || user.role === 'support') socket.join(STAFF_ROOM);
  // Lets the browser notice it was treated as a guest because its access token had expired.
  socket.emit('session', { userId: user.id ?? null });

  const bucket = tokenBucket(RATE);
  socket.use(([event, payload, ack], next) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!bucket.take()) return reply({ ok: false, error: 'rate_limited' });
    const parsed = Object.hasOwn(schemas, event) && schemas[event].safeParse(payload);
    if (!parsed?.success) return reply({ ok: false, error: 'invalid_payload' });
    next();
  });

  for (const [event, handler] of Object.entries(handlers)) {
    socket.on(event, async (payload, ack) => {
      try {
        const result = await handler(socket, schemas[event].parse(payload), presence);
        if (typeof ack === 'function') ack(result);
      } catch (error) {
        console.error(`Socket ${event} failed:`, error.message);
        if (typeof ack === 'function') ack({ ok: false, error: 'unavailable' });
      }
    });
  }

  socket.on('disconnect', () => {
    if (!socket.data.viewing) return;
    presence.remove(socket.data.viewing, socket.data.viewerKey).catch((error) => {
      console.error('Socket disconnect cleanup failed:', error.message);
    });
  });
}

// The adapter never catches a failed publish; during a Redis outage that rejection would crash
// the process. The broadcast is lost either way, and local sockets still get it.
const safePublisher = new Proxy(redis, {
  get: (target, prop) =>
    prop === 'publish' ? (...args) => target.publish(...args).catch(() => {}) : Reflect.get(target, prop, target),
});

/** Attaches Socket.io to the HTTP server. Returns a function that closes it. */
export function createSocketServer(httpServer) {
  const io = new Server(httpServer, {
    maxHttpBufferSize: 10_000,
    // No long-polling: every instance can take any connection, so no sticky sessions are needed.
    transports: ['websocket'],
    cors: { origin: env.CLIENT_URL, credentials: true },
    // WebSockets ignore CORS, so a foreign page's handshake is refused here.
    allowRequest: (req, done) => done(null, !req.headers.origin || req.headers.origin === env.CLIENT_URL),
  });
  // Broadcasts reach sockets on every instance. Channels share the key prefix, so test runs
  // and namespaces on one Redis never hear each other.
  io.adapter(createAdapter(safePublisher, getSubscriber(), { key: `${KEY_PREFIX}socket.io` }));
  identifyVisitors(io);
  const presence = createPresence(io);
  const stopTrim = every(30_000, 'Viewer trim', presence.trim);
  io.use(identify);
  io.on('connection', (socket) => onConnection(socket, presence));
  setSocketServer(io);

  return () => {
    stopTrim();
    presence.close();
    setSocketServer(null);
    return new Promise((resolve) => io.close(resolve));
  };
}
