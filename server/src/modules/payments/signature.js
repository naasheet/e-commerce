import { createHmac, timingSafeEqual } from 'node:crypto';

export const sign = (data, secret) => createHmac('sha256', secret).update(data).digest('hex');

/** Timing-safe, so response time reveals nothing about the expected signature. */
export function isValidSignature(data, signature, secret) {
  const expected = Buffer.from(sign(data, secret));
  const actual = Buffer.from(String(signature ?? ''));
  return actual.length === expected.length && timingSafeEqual(expected, actual);
}
