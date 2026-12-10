import { getLiveFlashSales, getUpcomingFlashSales } from '../products/catalogService.js';
import * as service from './service.js';

export async function live(_req, res) {
  res.json({ items: await getLiveFlashSales() });
}

export async function upcoming(_req, res) {
  res.json({ items: await getUpcomingFlashSales() });
}

export async function request(req, res) {
  res.status(201).json({ flashSale: await service.request({ user: req.user, input: req.validated.body, req }) });
}

export async function listOwn(req, res) {
  res.json({ items: await service.listOwn(req.user, req.validated.query.status) });
}

export async function listAll(req, res) {
  res.json({ items: await service.listAll(req.validated.query.status) });
}

const decision = (action) => async (req, res) => {
  res.json({ flashSale: await action({ actor: req.user, saleId: req.validated.params.id, req }) });
};

export const approve = decision(service.approve);
export const reject = decision(service.reject);
