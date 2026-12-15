import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { cachePublic, noStore } from './middleware/cacheControl.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { requestLog } from './middleware/requestLog.js';
import { createAuthRoutes } from './modules/auth/routes.js';
import { cartRoutes } from './modules/cart/routes.js';
import { categoryRoutes } from './modules/categories/routes.js';
import { checkoutRoutes } from './modules/checkout/routes.js';
import { adminFlashSaleRoutes, flashSaleRoutes } from './modules/flash-sales/routes.js';
import { healthRoutes, readyRoutes } from './modules/health/routes.js';
import { orderRoutes } from './modules/orders/routes.js';
import { paymentRoutes, webhookRoute } from './modules/payments/routes.js';
import { adminRefundRoutes, refundRoutes } from './modules/refunds/routes.js';
import { catalogRoutes } from './modules/products/routes.js';
import { stockRoutes } from './modules/stock/routes.js';
import { adminCacheRoutes } from './modules/cache/routes.js';
import { sellerDashboardRoutes } from './modules/sellers/dashboardRoutes.js';
import { adminSellerRoutes, sellerApplicationRoutes, storeRoutes } from './modules/sellers/routes.js';
import { adminUserRoutes } from './modules/users/routes.js';

export function createApp({ authRateLimit } = {}) {
  const app = express();
  // Number of reverse proxies in front of the API; needed for correct client IPs.
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestId);
  app.use(requestLog);
  app.use(helmet());
  app.use(cors({ origin: env.CLIENT_URL, credentials: true, exposedHeaders: ['x-request-id'] }));
  if (env.COMPRESSION) app.use(compression({ threshold: 1024 }));
  app.use(cookieParser());
  app.use('/api', noStore);
  // The Razorpay webhook needs the raw body, so it is mounted above the JSON parser.
  app.post('/api/payments/webhook', webhookRoute);
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', healthRoutes);
  app.use('/api/ready', readyRoutes);
  app.use('/api/stock', stockRoutes);
  app.use('/api/auth', createAuthRoutes({ rateLimitMax: authRateLimit }));
  app.use('/api/admin/users', adminUserRoutes);
  app.use('/api/admin/sellers', adminSellerRoutes);
  app.use('/api/sellers', sellerApplicationRoutes);
  app.use('/api/seller', sellerDashboardRoutes);
  // Public catalog reads (GET only; the routers have no writes).
  app.use('/api/products', cachePublic(), catalogRoutes);
  app.use('/api/categories', cachePublic(), categoryRoutes);
  app.use('/api/stores', cachePublic(), storeRoutes);
  app.use('/api/flash-sales', cachePublic(), flashSaleRoutes);
  app.use('/api/admin/flash-sales', adminFlashSaleRoutes);
  app.use('/api/cart', cartRoutes);
  app.use('/api/checkout', checkoutRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/refunds', refundRoutes);
  app.use('/api/admin/refunds', adminRefundRoutes);
  app.use('/api/admin/cache-stats', adminCacheRoutes);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
