import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { KEY_PREFIX, redis } from '../../lib/redis.js';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { AppError } from '../../utils/AppError.js';
import * as controller from './controller.js';
import { loginSchema, registerSchema } from './schemas.js';

/** Counters live in Redis, so every API instance shares them and a restart keeps them. */
function redisStore(name) {
  const store = new RedisStore({ sendCommand: (...args) => redis.call(...args), prefix: `${KEY_PREFIX}rl:${name}:` });
  // The store loads its script at once; if Redis is down that fails and is retried on first use.
  store.incrementScriptSha.catch(() => {});
  return store;
}

/** Per IP address and route. */
const limiter = (name, limit) =>
  rateLimit({
    store: redisStore(name),
    // shortcut: with Redis down the limit is not enforced (logins keep working), alert on it once metrics exist.
    passOnStoreError: true,
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, _res, next) =>
      next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please try again in 15 minutes.')),
  });

export function createAuthRoutes({ rateLimitMax = 10 } = {}) {
  const router = Router();
  router.post('/register', limiter('register', rateLimitMax), validate({ body: registerSchema }), controller.register);
  router.post('/login', limiter('login', rateLimitMax), validate({ body: loginSchema }), controller.login);
  router.post('/refresh', controller.refresh);
  router.post('/logout', controller.logout);
  router.get('/me', requireAuth, controller.me);
  return router;
}
