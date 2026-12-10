import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import * as controller from './controller.js';

export const checkoutRoutes = Router()
  .use(requireAuth, requirePermission('cart:manage:own'))
  .post('/start', controller.start)
  .post('/extend', controller.extend)
  .post('/cancel', controller.cancel);
