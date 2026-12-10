import { Router } from 'express';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';
import {
  catalogQuery,
  createProductSchema,
  productIdParams,
  sellerListQuery,
  slugParams,
  stockSchema,
  updateProductSchema,
} from './schemas.js';

export const catalogRoutes = Router()
  .get('/', validate({ query: catalogQuery }), controller.search)
  .get('/:slug', validate({ params: slugParams }), controller.detail);

const byId = { params: productIdParams };

/** Mounted under /api/seller, which already requires a logged-in seller. */
export const sellerProductRoutes = Router()
  .get('/', validate({ query: sellerListQuery }), controller.list)
  .post('/', requirePermission('product:create'), validate({ body: createProductSchema }), controller.create)
  .get('/:id', validate(byId), controller.get)
  .patch(
    '/:id',
    requirePermission('product:update:own'),
    validate({ ...byId, body: updateProductSchema }),
    controller.update,
  )
  .post('/:id/archive', requirePermission('product:update:own'), validate(byId), controller.archive)
  .post(
    '/:id/stock',
    requirePermission('product:update:own'),
    validate({ ...byId, body: stockSchema }),
    controller.adjustStock,
  );
