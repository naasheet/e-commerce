import { z } from 'zod';
import { cursorSchema } from '../../utils/pagination.js';

const text = (max) => z.string().trim().min(1, 'is required').max(max);
const phone = z.string().trim().regex(/^(\+91)?[6-9]\d{9}$/, 'must be a 10-digit Indian mobile number');

export const placeOrderSchema = z.strictObject({
  shippingAddress: z.strictObject({
    name: text(100),
    phone,
    line1: text(200),
    line2: z.string().trim().max(200).optional(),
    city: text(80),
    state: text(80),
    pincode: z.string().trim().regex(/^[1-9]\d{5}$/, 'must be a 6-digit PIN code'),
  }),
});

export const idempotencyHeader = z.object({
  'idempotency-key': z
    .string({ error: 'the Idempotency-Key header is required' })
    .regex(/^[A-Za-z0-9_-]{8,100}$/, 'must be 8 to 100 letters, digits, - or _'),
});

export const pageQuery = z.object({ cursor: cursorSchema });
export const idParams = z.object({ id: z.uuid('must be an id') });

export const advanceSchema = z
  .strictObject({
    status: z.enum(['processing', 'shipped', 'delivered']),
    trackingNumber: z.string().trim().min(3).max(60).optional(),
  })
  .refine((b) => b.status !== 'shipped' || b.trackingNumber, {
    path: ['trackingNumber'],
    message: 'is required when shipping',
  });
