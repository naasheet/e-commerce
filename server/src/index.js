import { createApp } from './app.js';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { startGroupDeadlines } from './jobs/groupDeadline.js';
import { reconcilePayments } from './jobs/paymentReconciliation.js';
import { startReservationExpiry } from './jobs/reservationExpiry.js';
import { createSocketServer } from './sockets/index.js';
import { every } from './jobs/withJobLock.js';

const server = createApp().listen(env.PORT, (error) => {
  if (error) {
    console.error(`Could not listen on port ${env.PORT}: ${error.message}`);
    process.exit(1);
  }
  console.log(`API listening on http://localhost:${env.PORT}`);
});

const closeSockets = createSocketServer(server);
const stopExpiry = startReservationExpiry();
const stopGroupDeadlines = startGroupDeadlines();
const stopReconciliation = every(5 * 60_000, 'Payment reconciliation', reconcilePayments);

function shutdown() {
  stopExpiry();
  stopGroupDeadlines();
  stopReconciliation();
  // Closing Socket.io also closes the HTTP server it is attached to.
  closeSockets().then(() => pool.end()).finally(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
