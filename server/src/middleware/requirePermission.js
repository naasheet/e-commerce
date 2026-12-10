import { can } from '../modules/auth/permissions.js';
import { AppError } from '../utils/AppError.js';

/** Use after requireAuth. */
export const requirePermission = (permission) => (req, _res, next) => {
  if (!can(req.user, permission)) throw new AppError(403, 'FORBIDDEN', 'You do not have access to this');
  next();
};
