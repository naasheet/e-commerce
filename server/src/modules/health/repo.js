import { query } from '../../db/pool.js';

export const ping = () => query('SELECT 1');
