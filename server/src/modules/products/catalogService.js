import { pool } from '../../db/pool.js';
import { getOrSet } from '../../lib/cache.js';
import { AppError } from '../../utils/AppError.js';
import { paginate } from '../../utils/pagination.js';
import * as repo from './catalogRepo.js';

export const PAGE_SIZE = 24;
const RELATED_LIMIT = 8;
const LIVE_SALES_LIMIT = 12;

// TTLs from docs/PERF.md rule 2.
export const TTL = { product: 60, listing: 30, homeRow: 60 };

const secondsUntil = (time, now) => Math.ceil((Date.parse(time) - now) / 1000);

/**
 * Brings a cached card up to the moment: a sale that ended since is dropped, and the seconds
 * left are counted from now. shortcut: a sale that starts shows up only when the entry
 * expires (up to the TTL); invalidate on sale start if that ever matters.
 */
function fresh(card, now) {
  const sale = card.flashSale;
  if (!sale) return card;
  const secondsRemaining = secondsUntil(sale.endsAt, now);
  return { ...card, flashSale: secondsRemaining > 0 ? { ...sale, secondsRemaining } : null };
}

/** Same filters in any order, and defaults left out, give the same key. */
const listingKey = (filters, page) =>
  `listing:${new URLSearchParams(
    Object.entries({ ...filters, page })
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => a.localeCompare(b)),
  )}`;

export async function search({ page, ...filters }) {
  const result = await getOrSet(
    listingKey(filters, page),
    TTL.listing,
    async () => {
      const { rows, total } = await repo.search(pool, filters, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
      return paginate(rows, total, page, PAGE_SIZE);
    },
    { tags: ['listing'] },
  );
  const now = Date.now();
  return { ...result, items: result.items.map((card) => fresh(card, now)) };
}

async function loadProduct(slug) {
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

/** Related cards change with other products, so they can be up to TTL.product old. */
export async function getBySlug(slug) {
  const { product, related } = await getOrSet(`product:${slug}`, TTL.product, () => loadProduct(slug), {
    tags: [`product:${slug}`],
  });
  const now = Date.now();
  return { product: fresh(product, now), related: related.map((card) => fresh(card, now)) };
}

export async function getLiveFlashSales() {
  const rows = await getOrSet('flash:live', TTL.homeRow, () => repo.liveFlashSales(pool, LIVE_SALES_LIMIT), {
    tags: ['listing'],
  });
  const now = Date.now();
  return rows.map((card) => fresh(card, now)).filter((card) => card.flashSale);
}

export async function getUpcomingFlashSales() {
  const rows = await getOrSet('flash:upcoming', TTL.homeRow, () => repo.upcomingFlashSales(pool, LIVE_SALES_LIMIT), {
    tags: ['listing'],
  });
  const now = Date.now();
  return rows
    .map((sale) => ({ ...sale, secondsUntilStart: secondsUntil(sale.startsAt, now) }))
    .filter((sale) => sale.secondsUntilStart > 0);
}
