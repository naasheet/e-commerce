import * as service from './service.js';

export async function apply(req, res) {
  const seller = await service.apply({ actor: req.user, input: req.validated.body, req });
  res.status(201).json({ seller });
}

export async function mine(req, res) {
  res.json({ seller: await service.getOwnApplication(req.user.id) });
}

export async function list(req, res) {
  res.json(await service.listSellers(req.validated.query));
}

const decision = (action) => async (req, res) => {
  const seller = await action({ actor: req.user, sellerId: req.validated.params.id, req });
  if (!seller) return res.status(204).end();
  res.json({ seller });
};

export const approve = decision(service.approve);
export const reject = decision(service.reject);
export const suspend = decision(service.suspend);

export async function store(req, res) {
  res.json({ store: await service.getStore(req.params.slug) });
}

export async function summary(req, res) {
  res.json(await service.getSummary(req.user));
}
