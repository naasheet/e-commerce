/** Locks in id order so that two requests touching the same pair cannot deadlock. */
export async function lockUsers(db, ids) {
  const { rows } = await db.query(
    'SELECT id, email, name, phone, role, is_active FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE',
    [ids],
  );
  return rows;
}

export const updateRole = (db, id, role) => db.query('UPDATE users SET role = $2 WHERE id = $1', [id, role]);
