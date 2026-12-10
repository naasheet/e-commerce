import * as repo from './repo.js';

export async function checkHealth() {
  try {
    await repo.ping();
    return { status: 'ok', db: 'up' };
  } catch (error) {
    console.error('Health check: database unreachable:', error.message);
    return { status: 'degraded', db: 'down' };
  }
}
