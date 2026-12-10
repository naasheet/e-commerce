import * as service from './service.js';

export async function get(req, res) {
  res.json(await service.getCart(req.user.id));
}

export async function preview(req, res) {
  res.json(await service.preview(req.validated.body.items));
}

export async function add(req, res) {
  res.status(201).json(await service.addItem(req.user.id, req.validated.body));
}

export async function update(req, res) {
  res.json(await service.updateItem(req.user.id, req.validated.params.productId, req.validated.body.qty));
}

export async function remove(req, res) {
  res.json(await service.removeItem(req.user.id, req.validated.params.productId));
}

export async function merge(req, res) {
  res.json(await service.merge(req.user.id, req.validated.body.items));
}
