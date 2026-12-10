import { checkHealth } from './service.js';

export async function getHealth(_req, res) {
  const health = await checkHealth();
  res.status(health.db === 'up' ? 200 : 503).json(health);
}
