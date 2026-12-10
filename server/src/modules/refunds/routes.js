import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import * as service from './service.js';

const requestSchema = z.strictObject({
  orderId: z.uuid('must be an order id'),
  amount_paise: z.number().int().positive(),
  reason: z.string().trim().min(3).max(500),
});
const listQuery = z.object({ status: z.enum(['requested', 'processing', 'processed', 'failed', 'rejected']).optional() });
const idParams = z.object({ id: z.uuid('must be a refund id') });

export const refundRoutes = Router().post(
  '/requests',
  requireAuth,
  requirePermission('refund:request'),
  validate({ body: requestSchema }),
  async (req, res) => {
    const { orderId, amount_paise: amountPaise, reason } = req.validated.body;
    res.status(201).json({ refund: await service.request({ actor: req.user, orderId, amountPaise, reason, req }) });
  },
);

const decide = (action) => [
  validate({ params: idParams }),
  async (req, res) => {
    res.json({ refund: await action({ actor: req.user, refundId: req.validated.params.id, req }) });
  },
];

export const adminRefundRoutes = Router()
  .use(requireAuth, requirePermission('refund:approve'))
  .get('/', validate({ query: listQuery }), async (req, res) => {
    res.json({ items: await service.list(req.validated.query.status) });
  })
  .post('/:id/approve', decide(service.approve))
  .post('/:id/reject', decide(service.reject));
