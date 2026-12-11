import { withTransaction } from '../../db/pool.js';
import { disconnectUser } from '../../sockets/emitter.js';
import { AppError } from '../../utils/AppError.js';
import { logAudit } from '../audit/service.js';
import { toPublicUser } from '../auth/service.js';
import * as repo from './repo.js';

export async function changeRole({ actor, userId, role, req }) {
  if (userId === actor.id) {
    throw new AppError(403, 'CANNOT_CHANGE_OWN_ROLE', 'You cannot change your own role');
  }

  return withTransaction(async (client) => {
    const users = await repo.lockUsers(client, [actor.id, userId]);
    // Re-checked under the lock, so two admins demoting each other cannot both succeed.
    const current = users.find((u) => u.id === actor.id);
    if (current?.role !== 'admin' || !current.is_active) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this');
    }

    const target = users.find((u) => u.id === userId);
    if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    if (target.role === role) return toPublicUser(target);

    await repo.updateRole(client, userId, role);
    disconnectUser(userId);
    await logAudit(client, {
      actor,
      action: 'user.role_change',
      entityType: 'user',
      entityId: userId,
      before: { role: target.role },
      after: { role },
      req,
    });
    return toPublicUser({ ...target, role });
  });
}
