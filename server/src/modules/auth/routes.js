import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../utils/AppError.js';
import * as controller from './controller.js';
import { loginSchema, registerSchema } from './schemas.js';

/** Per IP address. Counters are in memory, so each server instance counts separately. */
const limiter = (limit) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please try again in 15 minutes.')),
  });

export function createAuthRoutes({ rateLimitMax = 10 } = {}) {
  const router = Router();
  router.post('/register', limiter(rateLimitMax), validate({ body: registerSchema }), controller.register);
  router.post('/login', limiter(rateLimitMax), validate({ body: loginSchema }), controller.login);
  router.post('/refresh', controller.refresh);
  router.post('/logout', controller.logout);
  router.get('/me', requireAuth, controller.me);
  return router;
}
