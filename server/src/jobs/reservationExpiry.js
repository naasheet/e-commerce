import * as repo from '../modules/inventory/repo.js';
import { giveBack } from '../modules/inventory/service.js';
import { every, withJobLock } from './withJobLock.js';

const BATCH_SIZE = 200;

/** One pass. Returns how many holds expired, or null if another instance is doing it. */
export function expireReservations() {
  return withJobLock('job:reservation-expiry', async (client) => {
    let total = 0;
    for (;;) {
      try {
        await client.query('BEGIN');
        const rows = await repo.lockExpired(client, BATCH_SIZE);
        await giveBack(client, rows, 'expired');
        await client.query('COMMIT');
        total += rows.length;
        if (rows.length < BATCH_SIZE) return total;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  });
}

export const startReservationExpiry = ({ intervalMs = 30_000 } = {}) =>
  every(intervalMs, 'Reservation expiry', expireReservations);
