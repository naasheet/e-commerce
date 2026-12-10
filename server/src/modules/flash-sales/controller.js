import { getLiveFlashSales } from '../products/catalogService.js';

export async function live(_req, res) {
  res.json({ items: await getLiveFlashSales() });
}
