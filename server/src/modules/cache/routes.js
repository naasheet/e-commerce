import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import * as controller from './controller.js';

/** Hits, misses and stale serves per key prefix, counted in Redis across all instances. */
export const adminCacheRoutes = Router().get('/', requireAuth, requirePermission('cache:read'), controller.stats);
