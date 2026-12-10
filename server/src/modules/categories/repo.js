export async function findAll(db) {
  const { rows } = await db.query('SELECT id, name, slug, parent_id AS "parentId" FROM categories ORDER BY name');
  return rows;
}
