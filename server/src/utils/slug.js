import { randomBytes } from 'node:crypto';

export const slugify = (text) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

/**
 * Calls insert(slug) until one is free: the plain slug first, then with a random suffix.
 * insert must use ON CONFLICT (slug) DO NOTHING and return nothing when the slug is taken,
 * because a unique violation would abort the surrounding transaction.
 */
export async function insertWithUniqueSlug(text, fallback, insert) {
  const base = slugify(text) || fallback;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const row = await insert(attempt === 0 ? base : `${base}-${randomBytes(3).toString('hex')}`);
    if (row) return row;
  }
  throw new Error(`No free slug for "${base}"`);
}
