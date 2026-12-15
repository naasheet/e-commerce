import { pool } from '../../db/pool.js';
import { getOrSet } from '../../lib/cache.js';
import * as repo from './repo.js';

const TTL_SEC = 600;

export const getTree = () => getOrSet('categories', TTL_SEC, buildTree, { tags: ['categories'] });

async function buildTree() {
  const rows = await repo.findAll(pool);
  const byId = new Map(rows.map(({ parentId, ...category }) => [category.id, { ...category, children: [] }]));
  const roots = [];
  for (const { id, parentId } of rows) {
    const siblings = byId.get(parentId)?.children ?? roots;
    siblings.push(byId.get(id));
  }
  return roots;
}
