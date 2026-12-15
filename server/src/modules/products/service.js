import { afterCommit, pool, withTransaction } from '../../db/pool.js';
import { invalidateTags } from '../../lib/cache.js';
import { stockChanged } from '../../sockets/emitter.js';
import { AppError } from '../../utils/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { insertWithUniqueSlug } from '../../utils/slug.js';
import { logAudit } from '../audit/service.js';
import { assertOwnsSeller } from '../auth/ownership.js';
import * as sellerRepo from '../sellers/repo.js';
import * as repo from './repo.js';

const PAGE_SIZE = 24;

const toProduct = ({ seller_id: sellerId, ...product }) => ({
  ...product,
  sellerId,
  available: product.stockOnHand - product.stockReserved,
});

const requireStore = (user) => {
  if (!user.sellerId) throw new AppError(403, 'NO_STORE', 'Your account has no store');
};

/** Holds the seller's status steady for the transaction and refuses suspended sellers. */
async function requireActiveStore(client, user) {
  requireStore(user);
  const seller = await sellerRepo.findById(client, user.sellerId, { lock: 'SHARE' });
  if (seller?.status !== 'approved') throw new AppError(403, 'SELLER_SUSPENDED', 'Your store is not active');
}

/** Loads a product for changing: 404 if absent, 403 if it belongs to another seller. */
async function lockOwnProduct(client, productId, user) {
  await requireActiveStore(client, user);
  const product = await repo.findById(client, productId, { lock: true });
  if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
  assertOwnsSeller(product, user);
  return product;
}

/** Storefront caches that show this product; dropped once the change is committed. */
const forget = (product) => afterCommit(() => invalidateTags('listing', `product:${product.slug}`));

const audit = (client, { actor, action, before, after, req }) =>
  logAudit(client, { actor, action, entityType: 'product', entityId: after.id, before, after, req });

function translate(error) {
  if (error.constraint === 'products_category_id_fkey') {
    return new AppError(400, 'UNKNOWN_CATEGORY', 'That category does not exist');
  }
  if (error.constraint === 'products_mrp_check') {
    return new AppError(400, 'VALIDATION_ERROR', 'mrpPaise: must not be less than the price');
  }
  return error;
}

const writing = (work) =>
  withTransaction(work).catch((error) => {
    throw translate(error);
  });

export async function list({ user, status, page }) {
  requireStore(user);
  const { rows, total } = await repo.listBySeller(pool, {
    sellerId: user.sellerId,
    status,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  return paginate(rows.map(toProduct), total, page, PAGE_SIZE);
}

export async function get({ user, productId }) {
  requireStore(user);
  const product = await repo.findById(pool, productId);
  if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
  assertOwnsSeller(product, user);
  return toProduct(product);
}

export const create = ({ user, input, req }) =>
  writing(async (client) => {
    await requireActiveStore(client, user);
    const product = await insertWithUniqueSlug(input.title, 'product', (slug) =>
      repo.insert(client, { ...input, slug, sellerId: user.sellerId }),
    );
    await audit(client, { actor: user, action: 'product.create', after: product, req });
    forget(product);
    return toProduct(product);
  });

/** The slug stays as first generated, so links to the product keep working. */
export const update = ({ user, productId, changes, req }) =>
  writing(async (client) => {
    const before = await lockOwnProduct(client, productId, user);
    const after = await repo.update(client, productId, changes);
    await audit(client, { actor: user, action: 'product.update', before, after, req });
    forget(after);
    return toProduct(after);
  });

export const archive = ({ user, productId, req }) =>
  writing(async (client) => {
    const before = await lockOwnProduct(client, productId, user);
    if (before.status === 'archived') return toProduct(before);
    const after = await repo.update(client, productId, { status: 'archived' });
    await audit(client, { actor: user, action: 'product.archive', before, after, req });
    forget(after);
    return toProduct(after);
  });

/** The row lock makes simultaneous adjustments apply one after another. */
export const adjustStock = ({ user, productId, delta, reason, req }) =>
  writing(async (client) => {
    const before = await lockOwnProduct(client, productId, user);
    const stockOnHand = before.stockOnHand + delta;
    if (stockOnHand < before.stockReserved) {
      throw new AppError(
        409,
        'STOCK_BELOW_RESERVED',
        before.stockReserved ? `Stock cannot go below the ${before.stockReserved} reserved unit(s)` : 'Stock cannot go below zero',
      );
    }
    const after = await repo.setStockOnHand(client, productId, stockOnHand);
    stockChanged([productId]);
    // The page itself holds no stock, but listings filter and order by it.
    afterCommit(() => invalidateTags('listing'));
    await audit(client, {
      actor: user,
      action: 'product.stock_adjust',
      before: { id: productId, stockOnHand: before.stockOnHand },
      after: { id: productId, stockOnHand, delta, reason },
      req,
    });
    return toProduct(after);
  });
