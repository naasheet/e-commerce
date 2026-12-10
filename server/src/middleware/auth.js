import { ACCESS_COOKIE } from '../modules/auth/cookies.js';
import { authenticate } from '../modules/auth/service.js';
import { AppError } from '../utils/AppError.js';

/** Sets req.user ({ id, email, name, phone, role, sellerId }) or fails with 401. */
export async function requireAuth(req, _res, next) {
  req.user = await authenticate(req.cookies?.[ACCESS_COOKIE]);
  next();
}

/** Use after requireAuth. */
export const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (!roles.includes(req.user.role)) throw new AppError(403, 'FORBIDDEN', 'You do not have access to this');
    next();
  };
