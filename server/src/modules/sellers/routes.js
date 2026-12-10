import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';
import { applySchema, listSellersQuery, sellerIdParams } from './schemas.js';

export const sellerApplicationRoutes = Router()
  .post(
    '/apply',
    requireAuth,
    requireRole('customer'),
    requirePermission('seller:apply'),
    validate({ body: applySchema }),
    controller.apply,
  )
  .get('/me', requireAuth, controller.mine);

const decisionChecks = [validate({ params: sellerIdParams })];

export const adminSellerRoutes = Router()
  .use(requireAuth, requirePermission('seller:approve'))
  .get('/', validate({ query: listSellersQuery }), controller.list)
  .post('/:id/approve', decisionChecks, controller.approve)
  .post('/:id/reject', decisionChecks, controller.reject)
  .post('/:id/suspend', decisionChecks, controller.suspend);

export const storeRoutes = Router().get('/:slug', controller.store);
