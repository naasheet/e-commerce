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

/** Whether this instance can serve traffic: database up and migrated, Redis answering. */
export async function checkReady() {
  const [db, migrations, redis] = await Promise.allSettled([repo.ping(), repo.pending(), repo.pingRedis()]);
  const checks = {
    db: db.status === 'fulfilled' ? 'up' : 'down',
    // A database that is down cannot say what it has applied.
    migrations: migrations.status === 'rejected' ? 'unknown' : migrations.value.length ? 'pending' : 'applied',
    redis: redis.status === 'fulfilled' ? 'up' : 'down',
  };
  if (migrations.value?.length) checks.pending = migrations.value;
  const ready = checks.db === 'up' && checks.migrations === 'applied' && checks.redis === 'up';
  return { status: ready ? 'ready' : 'not_ready', ...checks };
}
