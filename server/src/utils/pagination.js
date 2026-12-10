import { z } from 'zod';

export const pageSchema = z.coerce.number().int().min(1).max(10000).default(1);

export const paginate = (items, total, page, pageSize) => ({
  items,
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});
