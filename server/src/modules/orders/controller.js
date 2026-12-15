import * as service from './service.js';

export async function place(req, res) {
  const order = await service.placeOrder({
    user: req.user,
    shippingAddress: req.validated.body.shippingAddress,
    idempotencyKey: req.validated.headers['idempotency-key'],
  });
  res.status(201).json(order);
}

export async function list(req, res) {
  res.json(await service.list(req.user.id, req.validated.query.cursor));
}

export async function get(req, res) {
  res.json({ order: await service.get(req.user, req.validated.params.id) });
}

export async function sellerList(req, res) {
  res.json(await service.listForSeller(req.user, req.validated.query.cursor));
}

export async function sellerAdvance(req, res) {
  const { params, body } = req.validated;
  res.json({ sellerOrder: await service.advance({ user: req.user, sellerOrderId: params.id, ...body, req }) });
}

export async function sellerEarnings(req, res) {
  res.json(await service.earnings(req.user));
}
