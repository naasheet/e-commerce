// How services talk to connected browsers. REST does the writes; this only announces them.
import { afterCommit } from '../db/pool.js';
import { productRoom, userRoom } from './rooms.js';
import { queueStockUpdate } from './stockUpdates.js';

let io = null; // stays null in scripts and tests that run no socket server

export const setSocketServer = (server) => {
  io = server;
};

/** Sends once the surrounding transaction commits, and never if it rolls back. */
export function emitAfterCommit(event, room, payload) {
  afterCommit(() => {
    if (!io) return;
    if (event === 'stock:update') queueStockUpdate(io, payload.productId);
    else io.to(room).emit(event, payload);
  });
}

export function stockChanged(productIds) {
  for (const productId of productIds) emitAfterCommit('stock:update', productRoom(productId), { productId });
}

/** Drops a user's sockets after logout or a role change; they reconnect with their new identity. */
export function disconnectUser(userId) {
  afterCommit(() => io?.in(userRoom(userId)).disconnectSockets(true));
}

/** Takes a user's sockets out of a room they may no longer listen to. */
export function leaveRoom(userId, room) {
  afterCommit(() => io?.in(userRoom(userId)).socketsLeave(room));
}
