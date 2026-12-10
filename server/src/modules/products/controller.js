import * as catalog from './catalogService.js';
import * as service from './service.js';

export async function search(req, res) {
  res.json(await catalog.search(req.validated.query));
}

export async function detail(req, res) {
  res.json(await catalog.getBySlug(req.validated.params.slug));
}

export async function list(req, res) {
  res.json(await service.list({ user: req.user, ...req.validated.query }));
}

export async function get(req, res) {
  res.json({ product: await service.get({ user: req.user, productId: req.validated.params.id }) });
}

export async function create(req, res) {
  res.status(201).json({ product: await service.create({ user: req.user, input: req.validated.body, req }) });
}

const change = (action) => async (req, res) => {
  const product = await action({ user: req.user, productId: req.validated.params.id, req });
  res.json({ product });
};

export const update = change((args) => service.update({ ...args, changes: args.req.validated.body }));
export const archive = change(service.archive);
export const adjustStock = change((args) => service.adjustStock({ ...args, ...args.req.validated.body }));
