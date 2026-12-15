import * as service from './service.js';

export async function get(req, res) {
  // Stock changes all the time: never stored by browsers or proxies.
  res.set('Cache-Control', 'no-store');
  res.json({ stock: await service.getStock(req.validated.query.ids) });
}
