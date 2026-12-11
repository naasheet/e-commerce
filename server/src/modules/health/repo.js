import { pool, query } from '../../db/pool.js';
import { pendingMigrations } from '../../db/migrate.js';
import { redis } from '../../lib/redis.js';

export const ping = () => query('SELECT 1');
export const pending = () => pendingMigrations(pool);
export const pingRedis = () => redis.ping();
