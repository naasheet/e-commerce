import { Router } from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';
import { roleBody, userIdParams } from './schemas.js';

export const adminUserRoutes = Router().patch(
  '/:id/role',
  requireAuth,
  requirePermission('user:role:change'),
  validate({ params: userIdParams, body: roleBody }),
  controller.changeRole,
);
