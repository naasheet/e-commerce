// The only code that talks to Razorpay. Tests replace these methods.
import Razorpay from 'razorpay';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';

const client = new Razorpay({ key_id: env.RAZORPAY_KEY_ID, key_secret: env.RAZORPAY_KEY_SECRET });
const TIMEOUT_MS = 10_000;

/** Adds a timeout and turns the SDK's plain error objects into a 502. */
async function call(label, request) {
  let timer;
  try {
    return await Promise.race([
      request(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    console.error(`Razorpay ${label} failed:`, error.error?.description ?? error.message ?? error.statusCode);
    throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'The payment service did not respond. Please try again.');
  } finally {
    clearTimeout(timer);
  }
}

export const gateway = {
  createOrder: ({ amountPaise, receipt }) =>
    call('createOrder', () =>
      client.orders.create({ amount: amountPaise, currency: 'INR', receipt, payment_capture: 1 }),
    ),
  listPayments: (razorpayOrderId) =>
    call('listPayments', async () => (await client.orders.fetchPayments(razorpayOrderId)).items),
  capture: (paymentId, amountPaise) => call('capture', () => client.payments.capture(paymentId, amountPaise, 'INR')),
  listRefunds: (paymentId) =>
    call('listRefunds', async () => (await client.payments.fetchMultipleRefund(paymentId)).items),
  refund: (paymentId, { amountPaise, notes }) =>
    call('refund', () => client.payments.refund(paymentId, { amount: amountPaise, notes })),
};
