import { getTree } from './service.js';

export async function tree(_req, res) {
  res.json({ categories: await getTree() });
}
