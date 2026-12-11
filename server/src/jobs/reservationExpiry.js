import { withTransaction } from '../db/pool.js';
import * as repo from '../modules/inventory/repo.js';
import { giveBack } from '../modules/inventory/service.js';
import { every, withJobLock } from './withJobLock.js';

const BATCH_SIZE = 200;

/** One pass. Returns how many holds expired, or null if another instance is doing it. */
export function expireReservations() {
  return withJobLock('job:reservation-expiry', async () => {
    let total = 0;
    for (;;) {
      const count = await withTransaction(async (client) => {
        const rows = await repo.lockExpired(client, BATCH_SIZE);
        await giveBack(client, rows, 'expired');
        return rows.length;
      });
      total += count;
      if (count < BATCH_SIZE) return total;
    }
  });
}

export const startReservationExpiry = ({ intervalMs = 30_000 } = {}) =>
  every(intervalMs, 'Reservation expiry', expireReservations);
