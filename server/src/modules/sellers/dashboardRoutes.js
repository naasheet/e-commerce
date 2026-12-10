import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth.js';
import { sellerFlashSaleRoutes } from '../flash-sales/routes.js';
import { sellerOrderRoutes } from '../orders/routes.js';
import { sellerProductRoutes } from '../products/routes.js';
import * as controller from './controller.js';

/** Everything under /api/seller needs a logged-in user with the seller role. */
export const sellerDashboardRoutes = Router()
  .use(requireAuth, requireRole('seller'))
  .get('/summary', controller.summary)
  .use('/products', sellerProductRoutes)
  .use('/flash-sales', sellerFlashSaleRoutes)
  .use(sellerOrderRoutes);
