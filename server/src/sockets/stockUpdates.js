// Many changes to one product within the batch window become one message, carrying the
// values read from the database at the moment of sending.
import { readStock } from '../modules/stock/repo.js';
import { productRoom } from './rooms.js';

export const BATCH_MS = 250;

const pending = new Set();
let timer = null;

export function queueStockUpdate(io, productId) {
  pending.add(productId);
  timer ??= setTimeout(async () => {
    timer = null;
    // Nothing is read for products nobody is looking at.
    const ids = [...pending].filter((id) => io.sockets.adapter.rooms.has(productRoom(id)));
    pending.clear();
    if (!ids.length) return;
    try {
      for (const update of await readStock(ids)) io.to(productRoom(update.productId)).emit('stock:update', update);
    } catch (error) {
      console.error('Stock broadcast failed:', error.message);
    }
  }, BATCH_MS);
}
