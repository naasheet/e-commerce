import { z } from 'zod';
import { cursorSchema } from '../../utils/pagination.js';

export const applySchema = z.strictObject({
  storeName: z.string().trim().min(3, 'must be at least 3 characters').max(60),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'must be a 15-character GSTIN'),
  phone: z
    .string()
    .trim()
    .regex(/^(\+91)?[6-9]\d{9}$/, 'must be a 10-digit Indian mobile number'),
});

export const listSellersQuery = z.object({
  status: z.enum(['pending', 'approved', 'suspended']).optional(),
  cursor: cursorSchema,
});

export const sellerIdParams = z.object({ id: z.uuid('must be a seller id') });
