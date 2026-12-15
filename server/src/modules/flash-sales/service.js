import { afterCommit, pool, withTransaction } from '../../db/pool.js';
import { invalidateTags } from '../../lib/cache.js';
import { AppError } from '../../utils/AppError.js';
import { logAudit } from '../audit/service.js';
import { assertOwnsSeller } from '../auth/ownership.js';
import * as inventoryRepo from '../inventory/repo.js';
import * as sellerRepo from '../sellers/repo.js';
import * as repo from './repo.js';

const audit = (client, { actor, action, sale, before, req }) =>
  logAudit(client, { actor, action, entityType: 'flash_sale', entityId: sale.id, before, after: sale, req });

export function request({ user, input, req }) {
  return withTransaction(async (client) => {
    if (!user.sellerId) throw new AppError(403, 'NO_STORE', 'Your account has no store');
    const seller = await sellerRepo.findById(client, user.sellerId, { lock: 'SHARE' });
    if (seller?.status !== 'approved') throw new AppError(403, 'SELLER_SUSPENDED', 'Your store is not active');

    const { rows } = await client.query('SELECT seller_id, status, price_paise FROM products WHERE id = $1', [
      input.productId,
    ]);
    const product = rows[0];
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    assertOwnsSeller(product, user);
    if (product.status !== 'active') throw new AppError(409, 'PRODUCT_NOT_ACTIVE', 'The product is not on sale');
    if (input.salePricePaise >= product.price_paise) {
      throw new AppError(400, 'VALIDATION_ERROR', 'salePricePaise: must be lower than the current price');
    }

    const sale = await repo.insert(client, { ...input, createdBy: user.id });
    await audit(client, { actor: user, action: 'flash_sale.request', sale, req });
    return sale;
  });
}

export function listOwn(user, status) {
  if (!user.sellerId) throw new AppError(403, 'NO_STORE', 'Your account has no store');
  return repo.list(pool, { sellerId: user.sellerId, status });
}

export const listAll = (status) => repo.list(pool, { status });

function decide({ actor, saleId, status, action, req, check }) {
  return withTransaction(async (client) => {
    const found = await repo.findById(client, saleId);
    if (!found) throw new AppError(404, 'FLASH_SALE_NOT_FOUND', 'Flash sale not found');
    // Product before sale, the same lock order that reservations use.
    const [product] = await inventoryRepo.lockProducts(client, [found.productId]);
    const sale = await repo.findById(client, saleId, { lock: true });
    if (sale.status !== 'pending') {
      throw new AppError(409, 'INVALID_SALE_STATUS', `This sale is already ${sale.status}`);
    }
    if (check) await check(client, sale, product);

    await repo.setStatus(client, saleId, status);
    const updated = { ...sale, status };
    await audit(client, { actor, action, sale: updated, before: sale, req });
    // An approved sale changes the product's price and the sale rows; a rejected one changes nothing shown.
    if (status === 'approved') afterCommit(() => invalidateTags('listing', `product:${product.slug}`));
    return updated;
  });
}

const refuse = (message) => new AppError(409, 'CANNOT_APPROVE', message);

/** Checked now, not at request time: stock and price may have changed since. */
async function checkApprovable(client, sale, product) {
  if (!product.sellable) throw refuse('The product or its store is not active');
  if (sale.endsAt <= new Date()) throw refuse('The sale has already ended');
  const available = product.stock_on_hand - product.stock_reserved;
  if (sale.saleQty > available) throw refuse(`Sale quantity ${sale.saleQty} exceeds the ${available} available`);
  if (sale.salePricePaise >= product.price_paise) throw refuse('The sale price is no longer below the price');
  if (await repo.hasOverlap(client, sale)) throw refuse('Another approved sale overlaps this period');
}

export const approve = ({ actor, saleId, req }) =>
  decide({ actor, saleId, status: 'approved', action: 'flash_sale.approve', req, check: checkApprovable });

export const reject = ({ actor, saleId, req }) =>
  decide({ actor, saleId, status: 'rejected', action: 'flash_sale.reject', req });
