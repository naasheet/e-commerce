import { pool } from '../../db/pool.js';
import * as repo from './repo.js';

export async function getTree() {
  const rows = await repo.findAll(pool);
  const byId = new Map(rows.map(({ parentId, ...category }) => [category.id, { ...category, children: [] }]));
  const roots = [];
  for (const { id, parentId } of rows) {
    const siblings = byId.get(parentId)?.children ?? roots;
    siblings.push(byId.get(id));
  }
  return roots;
}
