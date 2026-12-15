import { afterCommit, pool, withTransaction } from '../../db/pool.js';
import { getOrSet, invalidateTags } from '../../lib/cache.js';
import { AppError } from '../../utils/AppError.js';
import { paginate } from '../../utils/pagination.js';
import { insertWithUniqueSlug } from '../../utils/slug.js';
import { logAudit } from '../audit/service.js';
import * as userRepo from '../users/repo.js';
import * as repo from './repo.js';

const ADMIN_PAGE_SIZE = 24;

const notFound = () => new AppError(404, 'SELLER_NOT_FOUND', 'Seller not found');

export async function apply({ actor, input, req }) {
  try {
    return await withTransaction(async (client) => {
      const seller = await insertWithUniqueSlug(input.storeName, 'store', (slug) =>
        repo.insert(client, { userId: actor.id, slug, ...input }),
      );
      await logAudit(client, { actor, action: 'seller.apply', entityType: 'seller', entityId: seller.id, after: seller, req });
      return seller;
    });
  } catch (error) {
    if (error.constraint === 'sellers_user_id_key') {
      throw new AppError(409, 'ALREADY_APPLIED', 'You have already applied to sell');
    }
    throw error;
  }
}

export const getOwnApplication = async (userId) => (await repo.findByUserId(pool, userId)) ?? null;

export async function listSellers({ status, page }) {
  const { rows, total } = await repo.list(pool, {
    status,
    limit: ADMIN_PAGE_SIZE,
    offset: (page - 1) * ADMIN_PAGE_SIZE,
  });
  return paginate(rows, total, page, ADMIN_PAGE_SIZE);
}

/** Runs an admin decision with the seller row locked, allowed only from the given states. */
function decide(sellerId, allowedStatuses, work) {
  return withTransaction(async (client) => {
    const seller = await repo.findById(client, sellerId, { lock: 'UPDATE' });
    if (!seller) throw notFound();
    if (!allowedStatuses.includes(seller.status)) {
      throw new AppError(409, 'INVALID_SELLER_STATUS', `Not possible while the seller is ${seller.status}`);
    }
    return work(client, seller);
  });
}

/** Approving or suspending shows or hides the whole store, so its cached pages go. */
async function forgetStore(client, sellerId) {
  const slugs = await repo.productSlugs(client, sellerId);
  afterCommit(() => invalidateTags('listing', ...slugs.map((slug) => `product:${slug}`)));
}

const auditSeller = (client, { actor, action, seller, after, req }) =>
  logAudit(client, { actor, action, entityType: 'seller', entityId: seller.id, before: seller, after, req });

/** Approves an application, or reinstates a suspended seller. */
export const approve = ({ actor, sellerId, req }) =>
  decide(sellerId, ['pending', 'suspended'], async (client, seller) => {
    const [owner] = await userRepo.lockUsers(client, [seller.userId]);
    if (!['customer', 'seller'].includes(owner.role)) {
      throw new AppError(409, 'INVALID_SELLER_ROLE', `A ${owner.role} account cannot become a seller`);
    }

    await repo.updateStatus(client, seller.id, 'approved');
    const updated = { ...seller, status: 'approved' };
    await auditSeller(client, { actor, action: 'seller.approve', seller, after: updated, req });
    await forgetStore(client, seller.id);

    if (owner.role !== 'seller') {
      await userRepo.updateRole(client, owner.id, 'seller');
      await logAudit(client, {
        actor,
        action: 'user.role_change',
        entityType: 'user',
        entityId: owner.id,
        before: { role: owner.role },
        after: { role: 'seller' },
        req,
      });
    }
    return updated;
  });

/**
 * A rejected application is removed so the person can apply again; the audit log keeps it.
 * A pending seller has no products, so nothing else refers to the row.
 */
export const reject = ({ actor, sellerId, req }) =>
  decide(sellerId, ['pending'], async (client, seller) => {
    await repo.remove(client, seller.id);
    await auditSeller(client, { actor, action: 'seller.reject', seller, req });
  });

/** Product rows are untouched: storefront queries only show approved sellers. */
export const suspend = ({ actor, sellerId, req }) =>
  decide(sellerId, ['approved'], async (client, seller) => {
    await repo.updateStatus(client, seller.id, 'suspended');
    const updated = { ...seller, status: 'suspended' };
    await auditSeller(client, { actor, action: 'seller.suspend', seller, after: updated, req });
    await forgetStore(client, seller.id);
    return updated;
  });

const STORE_TTL_SEC = 60;

/** Its product count changes with the listing, so it shares the listing tag. */
export async function getStore(slug) {
  const store = await getOrSet(`store:${slug}`, STORE_TTL_SEC, async () => (await repo.findStoreBySlug(pool, slug)) ?? null, {
    tags: ['listing'],
  });
  if (!store) throw new AppError(404, 'STORE_NOT_FOUND', 'Store not found');
  return store;
}

export async function getSummary(user) {
  if (!user.sellerId) throw new AppError(403, 'NO_STORE', 'Your account has no store');
  const seller = await repo.findById(pool, user.sellerId);
  return { store: seller, ...(await repo.summary(pool, user.sellerId)) };
}
