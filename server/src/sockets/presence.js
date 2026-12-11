// Who is on which product page. Kept in memory, so it is per server instance.
import { productRoom } from './rooms.js';

export const THROTTLE_MS = 2000;

export function createPresence(io) {
  const products = new Map(); // productId -> Map(viewerKey -> Set(socketId))
  const lastSent = new Map(); // productId -> time
  const timers = new Map();

  const count = (productId) => products.get(productId)?.size ?? 0;

  function send(productId) {
    timers.delete(productId);
    io.to(productRoom(productId)).emit('viewers:update', { productId, count: count(productId) });
    lastSent.set(productId, Date.now());
  }

  /** At most one message per product every two seconds; the last change is never lost. */
  function announce(productId) {
    if (timers.has(productId)) return;
    const wait = (lastSent.get(productId) ?? 0) + THROTTLE_MS - Date.now();
    if (wait <= 0) return send(productId);
    timers.set(productId, setTimeout(() => send(productId), wait));
  }

  return {
    count,
    add(productId, viewerKey, socketId) {
      const viewers = products.get(productId) ?? new Map();
      const sockets = viewers.get(viewerKey) ?? new Set();
      const isNewViewer = !viewers.has(viewerKey);
      sockets.add(socketId);
      viewers.set(viewerKey, sockets);
      products.set(productId, viewers);
      if (isNewViewer) announce(productId);
    },
    remove(productId, viewerKey, socketId) {
      const viewers = products.get(productId);
      const sockets = viewers?.get(viewerKey);
      if (!sockets?.delete(socketId) || sockets.size) return;
      viewers.delete(viewerKey);
      if (!viewers.size) products.delete(productId);
      announce(productId);
    },
    close() {
      for (const timer of timers.values()) clearTimeout(timer);
    },
  };
}
