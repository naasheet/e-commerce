import * as service from './service.js';

export async function stats(_req, res) {
  res.set('Cache-Control', 'private, no-store');
  res.json({ stats: await service.getStats() });
}
