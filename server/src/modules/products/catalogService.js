import { pool } from '../../db/pool.js';
import { AppError } from '../../utils/AppError.js';
import { paginate } from '../../utils/pagination.js';
import * as repo from './catalogRepo.js';

export const PAGE_SIZE = 24;
const RELATED_LIMIT = 8;
const LIVE_SALES_LIMIT = 12;

export async function search({ page, ...filters }) {
  const { rows, total } = await repo.search(pool, filters, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
  return paginate(rows, total, page, PAGE_SIZE);
}

export async function getBySlug(slug) {
  const product = await repo.findBySlug(pool, slug);
  if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
  product.boughtLastHour = await repo.boughtLastHour(pool, product.id);
  const related = await repo.related(pool, {
    categoryId: product.categoryId,
    productId: product.id,
    limit: RELATED_LIMIT,
  });
  return { product, related };
}

export const getLiveFlashSales = () => repo.liveFlashSales(pool, LIVE_SALES_LIMIT);
export const getUpcomingFlashSales = () => repo.upcomingFlashSales(pool, LIVE_SALES_LIMIT);
