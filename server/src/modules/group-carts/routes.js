import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { placeOrderSchema } from '../orders/schemas.js';
import * as service from './service.js';

const id = z.uuid('must be an id').toLowerCase();
const qty = z.number().int().min(1).max(service.MAX_QTY);
const fields = {
  name: z.string().trim().min(1, 'is required').max(60),
  split_mode: z.enum(['owner_pays', 'split_by_items']),
  max_members: z.number().int().min(2).max(50),
};

const createBody = z.strictObject({ ...fields, max_members: fields.max_members.default(10) });
const settingsBody = z.strictObject(fields).partial().refine((b) => Object.keys(b).length > 0, 'Nothing to update');
const tokenParams = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'is not valid') });
const byId = z.object({ id });
const byItem = z.object({ id, itemId: id });

const camel = ({ split_mode: splitMode, max_members: maxMembers, ...rest }) => ({ ...rest, splitMode, maxMembers });

/** Runs a service call for the signed-in user and returns the group. */
const group = (action, status = 200) => async (req, res) => {
  const { id: groupId, ...params } = req.validated.params ?? {};
  res.status(status).json({ group: await action({ user: req.user, groupId, ...params, body: req.validated.body }) });
};

export const groupCartRoutes = Router()
  .use(requireAuth, requirePermission('group_cart:manage:own'))
  .get('/', async (req, res) => res.json({ items: await service.listMine(req.user) }))
  .post('/', validate({ body: createBody }), group(({ user, body }) => service.create({ user, ...camel(body) }), 201))
  .post('/join/:token', validate({ params: tokenParams }), group(({ user, token }) => service.join({ user, token })))
  .get('/:id', validate({ params: byId }), group(({ user, groupId }) => service.get(groupId, user)))
  .patch(
    '/:id',
    validate({ params: byId, body: settingsBody }),
    group(({ body, ...args }) => service.updateSettings({ ...args, changes: camel(body) })),
  )
  .post('/:id/invite', validate({ params: byId }), group(service.regenerateInvite))
  .delete('/:id/members/:userId', validate({ params: z.object({ id, userId: id }) }), async (req, res) => {
    const { id: groupId, userId } = req.validated.params;
    await service.removeMember({ user: req.user, groupId, userId });
    res.status(204).end();
  })
  .post(
    '/:id/items',
    validate({ params: byId, body: z.strictObject({ productId: id, qty: qty.default(1) }) }),
    group(({ body, ...args }) => service.addItem({ ...args, ...body }), 201),
  )
  .patch(
    '/:id/items/:itemId',
    validate({ params: byItem, body: z.strictObject({ qty }) }),
    group(({ body, ...args }) => service.updateItem({ ...args, qty: body.qty })),
  )
  .delete('/:id/items/:itemId', validate({ params: byItem }), group(service.removeItem))
  .post('/:id/lock', validate({ params: byId }), group(service.lock))
  .post('/:id/unlock', validate({ params: byId }), group(service.unlock))
  .post(
    '/:id/checkout',
    validate({ params: byId, body: placeOrderSchema }),
    group(({ body, ...args }) => service.checkout({ ...args, shippingAddress: body.shippingAddress })),
  )
  .post('/:id/pay', validate({ params: byId }), async (req, res) => {
    res.json(await service.pay({ user: req.user, groupId: req.validated.params.id }));
  });
