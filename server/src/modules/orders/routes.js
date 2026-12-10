import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';
import { advanceSchema, idParams, idempotencyHeader, pageQuery, placeOrderSchema } from './schemas.js';

export const orderRoutes = Router()
  .use(requireAuth)
  .post(
    '/',
    requirePermission('order:create'),
    validate({ headers: idempotencyHeader, body: placeOrderSchema }),
    controller.place,
  )
  .get('/', requirePermission('order:read:own'), validate({ query: pageQuery }), controller.list)
  // The service decides between "own" and "any".
  .get('/:id', validate({ params: idParams }), controller.get);

/** Mounted under /api/seller, which already requires a logged-in seller. */
export const sellerOrderRoutes = Router()
  .get('/earnings', requirePermission('seller_order:read:own'), controller.sellerEarnings)
  .get('/orders', requirePermission('seller_order:read:own'), validate({ query: pageQuery }), controller.sellerList)
  .patch('/orders/:id', validate({ params: idParams, body: advanceSchema }), controller.sellerAdvance);
