import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { requestId } from './middleware/requestId.js';
import { createAuthRoutes } from './modules/auth/routes.js';
import { categoryRoutes } from './modules/categories/routes.js';
import { flashSaleRoutes } from './modules/flash-sales/routes.js';
import { healthRoutes } from './modules/health/routes.js';
import { catalogRoutes } from './modules/products/routes.js';
import { sellerDashboardRoutes } from './modules/sellers/dashboardRoutes.js';
import { adminSellerRoutes, sellerApplicationRoutes, storeRoutes } from './modules/sellers/routes.js';
import { adminUserRoutes } from './modules/users/routes.js';

export function createApp({ authRateLimit } = {}) {
  const app = express();
  // Number of reverse proxies in front of the API; needed for correct client IPs.
  app.set('trust proxy', env.TRUST_PROXY);

  app.use(requestId);
  app.use(helmet());
  app.use(cors({ origin: env.CLIENT_URL, credentials: true, exposedHeaders: ['x-request-id'] }));
  app.use(cookieParser());
  // The Razorpay webhook needs the raw body, so it must be mounted above this parser.
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', healthRoutes);
  app.use('/api/auth', createAuthRoutes({ rateLimitMax: authRateLimit }));
  app.use('/api/admin/users', adminUserRoutes);
  app.use('/api/admin/sellers', adminSellerRoutes);
  app.use('/api/sellers', sellerApplicationRoutes);
  app.use('/api/seller', sellerDashboardRoutes);
  app.use('/api/products', catalogRoutes);
  app.use('/api/categories', categoryRoutes);
  app.use('/api/stores', storeRoutes);
  app.use('/api/flash-sales', flashSaleRoutes);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
