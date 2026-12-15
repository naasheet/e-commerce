import { z } from 'zod';
import { cursorSchema } from '../../utils/pagination.js';

/** Treats "?min_price=" the same as leaving the filter out. */
const optional = (schema) => z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const paise = z.coerce.number().int().min(0).max(10_000_000_000);
const slug = z.string().max(120).regex(/^[a-z0-9-]+$/, 'is not a valid slug');

export const catalogQuery = z
  .object({
    q: optional(z.string().trim().max(100)),
    category: optional(slug),
    seller: optional(slug),
    min_price: optional(paise),
    max_price: optional(paise),
    in_stock: optional(z.enum(['true', 'false'])),
    sort: optional(z.enum(['relevance', 'price_asc', 'price_desc', 'newest'])),
    cursor: cursorSchema,
  })
  .refine((q) => q.min_price === undefined || q.max_price === undefined || q.min_price <= q.max_price, {
    path: ['max_price'],
    message: 'must not be less than min_price',
  });

export const slugParams = z.object({ slug });
export const productIdParams = z.object({ id: z.uuid('must be a product id') });

export const sellerListQuery = z.object({
  status: optional(z.enum(['draft', 'active', 'archived'])),
  cursor: cursorSchema,
});

const fields = {
  title: z.string().trim().min(3, 'must be at least 3 characters').max(150),
  description: z.string().trim().max(5000),
  categoryId: z.uuid('must be a category'),
  pricePaise: z.number().int().positive().max(10_000_000_000),
  mrpPaise: z.number().int().positive().max(10_000_000_000),
  images: z.array(z.url({ protocol: /^https?$/, error: 'must be an http(s) URL' }).max(2000)).max(8),
  status: z.enum(['draft', 'active']),
};

export const createProductSchema = z
  .strictObject({
    ...fields,
    description: fields.description.default(''),
    images: fields.images.default([]),
    status: fields.status.default('draft'),
    stock: z.number().int().min(0).max(1_000_000).default(0),
  })
  .refine((p) => p.mrpPaise >= p.pricePaise, { path: ['mrpPaise'], message: 'must not be less than the price' });

// No defaults here: a field left out of an update must stay as it is.
export const updateProductSchema = z
  .strictObject(fields)
  .partial()
  .refine((p) => Object.keys(p).length > 0, 'Nothing to update');

export const stockSchema = z.strictObject({
  delta: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((n) => n !== 0, 'must not be 0'),
  reason: z.string().trim().min(3, 'must be at least 3 characters').max(200),
});
