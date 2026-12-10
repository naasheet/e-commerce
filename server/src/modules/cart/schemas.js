import { z } from 'zod';
import { MAX_QTY } from './service.js';

const productId = z.uuid('must be a product id').toLowerCase();
const qty = z.number().int().min(1).max(MAX_QTY);
const items = z
  .array(z.strictObject({ productId, qty }))
  .max(50)
  .refine((list) => new Set(list.map((i) => i.productId)).size === list.length, 'must not repeat a product');

export const addItemSchema = z.strictObject({ productId, qty: qty.default(1) });
export const updateItemSchema = z.strictObject({ qty });
export const productParams = z.object({ productId });
export const itemsSchema = z.strictObject({ items });
