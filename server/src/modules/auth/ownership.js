import { AppError } from '../../utils/AppError.js';

/**
 * Service-layer ownership check: the resource's seller_id must be the user's own store.
 * Admins pass. A permission such as product:update:own is only half the check; call this too.
 */
export function assertOwnsSeller(resource, user) {
  if (user.role === 'admin') return;
  if (!user.sellerId || resource?.seller_id !== user.sellerId) {
    throw new AppError(403, 'FORBIDDEN', 'You do not have access to this');
  }
}
