import { checkHealth, checkReady } from './service.js';

export async function getHealth(_req, res) {
  const health = await checkHealth();
  res.status(health.db === 'up' ? 200 : 503).json(health);
}

export async function getReady(_req, res) {
  const ready = await checkReady();
  res.status(ready.status === 'ready' ? 200 : 503).json(ready);
}
