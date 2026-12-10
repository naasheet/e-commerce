import { z } from 'zod';

const MAX_DAYS = 7;
const dateTime = z.iso.datetime({ offset: true, error: 'must be an ISO date and time with a time zone' }).pipe(z.coerce.date());

export const requestSchema = z
  .strictObject({
    productId: z.uuid('must be a product id'),
    salePricePaise: z.number().int().positive().max(10_000_000_000),
    saleQty: z.number().int().min(1).max(100_000),
    perUserLimit: z.number().int().min(1).max(20),
    startsAt: dateTime,
    endsAt: dateTime,
  })
  .refine((s) => s.perUserLimit <= s.saleQty, { path: ['perUserLimit'], message: 'cannot exceed the sale quantity' })
  .refine((s) => s.endsAt > s.startsAt, { path: ['endsAt'], message: 'must be after the start' })
  .refine((s) => s.endsAt > new Date(), { path: ['endsAt'], message: 'must be in the future' })
  .refine((s) => s.endsAt - s.startsAt <= MAX_DAYS * 86_400_000, {
    path: ['endsAt'],
    message: `a sale can last at most ${MAX_DAYS} days`,
  });

export const listQuery = z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional() });
export const saleParams = z.object({ id: z.uuid('must be a flash sale id') });
