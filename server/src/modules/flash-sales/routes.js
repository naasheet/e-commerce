import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';
import { listQuery, requestSchema, saleParams } from './schemas.js';

export const flashSaleRoutes = Router().get('/live', controller.live).get('/upcoming', controller.upcoming);

/** Mounted under /api/seller, which already requires a logged-in seller. */
export const sellerFlashSaleRoutes = Router()
  .get('/', validate({ query: listQuery }), controller.listOwn)
  .post('/', requirePermission('flash_sale:request'), validate({ body: requestSchema }), controller.request);

export const adminFlashSaleRoutes = Router()
  .use(requireAuth, requirePermission('flash_sale:approve'))
  .get('/', validate({ query: listQuery }), controller.listAll)
  .post('/:id/approve', validate({ params: saleParams }), controller.approve)
  .post('/:id/reject', validate({ params: saleParams }), controller.reject);
