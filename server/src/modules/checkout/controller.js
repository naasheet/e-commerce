import * as service from './service.js';

export async function start(req, res) {
  res.json(await service.start(req.user.id));
}

export async function extend(req, res) {
  res.json(await service.extend(req.user.id));
}

export async function cancel(req, res) {
  await service.cancel(req.user.id);
  res.status(204).end();
}
