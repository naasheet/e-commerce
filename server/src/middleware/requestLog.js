import { env } from '../config/env.js';
import { requestStats } from '../db/pool.js';

const DEV = env.NODE_ENV === 'development';
const EXPOSE = env.NODE_ENV !== 'production';

/**
 * Counts the SQL queries each request runs. Outside production the count goes out as
 * x-sql-queries; in development every request is logged with it.
 */
export function requestLog(req, res, next) {
  const stats = { sql: 0, id: req.id };
  const started = process.hrtime.bigint();
  if (EXPOSE) {
    const writeHead = res.writeHead;
    res.writeHead = function writeHeadWithCount(...args) {
      if (!res.headersSent) res.setHeader('x-sql-queries', stats.sql);
      return writeHead.apply(this, args);
    };
  }
  if (DEV) {
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      console.log(`[${req.id}] ${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(1)}ms sql=${stats.sql}`);
    });
  }
  requestStats.run(stats, next);
}
