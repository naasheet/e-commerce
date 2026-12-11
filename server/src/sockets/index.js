import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import { Server } from 'socket.io';
import { z } from 'zod';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { ACCESS_COOKIE } from '../modules/auth/cookies.js';
import { authenticate } from '../modules/auth/service.js';
import * as groupRepo from '../modules/group-carts/repo.js';
import { setSocketServer } from './emitter.js';
import { createPresence } from './presence.js';
import { STAFF_ROOM, groupRoom, productRoom, userRoom } from './rooms.js';
import { readStock } from './stockUpdates.js';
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
  'group:watch': z.strictObject({ groupId: id }),
  'group:unwatch': z.strictObject({ groupId: id }),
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

/** Tells a group which of its members have the page open. */
async function sendPresence(io, groupId) {
  const sockets = await io.in(groupRoom(groupId)).fetchSockets();
  const online = [...new Set(sockets.map((s) => s.data.user.id))];
  io.to(groupRoom(groupId)).emit('group:presence', { groupId, online });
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

  'product:view'(socket, { productId }, presence) {
    if (socket.data.viewing && socket.data.viewing !== productId) {
      handlers['product:unview'](socket, { productId: socket.data.viewing }, presence);
    }
    socket.data.viewing = productId;
    socket.join(productRoom(productId));
    presence.add(productId, socket.data.viewerKey, socket.id);
    socket.emit('viewers:update', { productId, count: presence.count(productId) });
    return { ok: true };
  },

  async 'group:watch'(socket, { groupId }, _presence, io) {
    const { id: userId } = socket.data.user;
    // Membership is checked on every join: the room carries the group's private activity.
    if (!userId || !(await groupRepo.isMember(pool, groupId, userId))) return { ok: false, error: 'forbidden' };
    socket.data.groups.add(groupId);
    await socket.join(groupRoom(groupId));
    await sendPresence(io, groupId);
    return { ok: true };
  },

  async 'group:unwatch'(socket, { groupId }, _presence, io) {
    socket.data.groups.delete(groupId);
    await socket.leave(groupRoom(groupId));
    await sendPresence(io, groupId);
    return { ok: true };
  },

  'product:unview'(socket, { productId }, presence) {
    if (socket.data.viewing !== productId) return { ok: true };
    socket.data.viewing = null;
    presence.remove(productId, socket.data.viewerKey, socket.id);
    if (!socket.data.watching.has(productId)) socket.leave(productRoom(productId));
    return { ok: true };
  },
};

function onConnection(socket, presence, io) {
  const { user } = socket.data;
  socket.data.watching = new Set();
  socket.data.groups = new Set();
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
        const result = await handler(socket, schemas[event].parse(payload), presence, io);
        if (typeof ack === 'function') ack(result);
      } catch (error) {
        console.error(`Socket ${event} failed:`, error.message);
      }
    });
  }

  socket.on('disconnect', () => {
    if (socket.data.viewing) presence.remove(socket.data.viewing, socket.data.viewerKey, socket.id);
    for (const groupId of socket.data.groups) {
      sendPresence(io, groupId).catch((error) => console.error('Group presence failed:', error.message));
    }
  });
}

/** Attaches Socket.io to the HTTP server. Returns a function that closes it. */
export function createSocketServer(httpServer) {
  const io = new Server(httpServer, {
    maxHttpBufferSize: 10_000,
    cors: { origin: env.CLIENT_URL, credentials: true },
    // WebSockets ignore CORS, so a foreign page's handshake is refused here.
    allowRequest: (req, done) => done(null, !req.headers.origin || req.headers.origin === env.CLIENT_URL),
  });
  identifyVisitors(io);
  const presence = createPresence(io);
  io.use(identify);
  io.on('connection', (socket) => onConnection(socket, presence, io));
  setSocketServer(io);

  return () => {
    presence.close();
    setSocketServer(null);
    return new Promise((resolve) => io.close(resolve));
  };
}
