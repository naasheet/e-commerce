import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';
import { addItemSchema, itemsSchema, productParams, updateItemSchema } from './schemas.js';

const owner = [requireAuth, requirePermission('cart:manage:own')];

export const cartRoutes = Router()
  // Public: prices a guest's cart without storing or holding anything.
  .post('/preview', validate({ body: itemsSchema }), controller.preview)
  .get('/', owner, controller.get)
  .post('/items', owner, validate({ body: addItemSchema }), controller.add)
  .patch('/items/:productId', owner, validate({ params: productParams, body: updateItemSchema }), controller.update)
  .delete('/items/:productId', owner, validate({ params: productParams }), controller.remove)
  .post('/merge', owner, validate({ body: itemsSchema }), controller.merge);
