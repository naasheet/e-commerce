// db is the pool or a transaction client.

export async function findUserByEmail(db, email) {
  const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
  return rows[0];
}

export async function insertUser(db, { email, passwordHash, name, phone }) {
  const { rows } = await db.query(
    `INSERT INTO users (email, password_hash, name, phone, role)
     VALUES ($1, $2, $3, $4, 'customer') RETURNING *`,
    [email, passwordHash, name, phone ?? null],
  );
  return rows[0];
}

/** Locks the user row so that session changes for one user happen one at a time. */
export async function lockUser(db, userId) {
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId]);
  return rows[0];
}

/** The user behind an access token, only while the account and that session are still live. */
export async function findSessionUser(db, userId, sessionId) {
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.name, u.phone, u.role, s.id AS "sellerId"
       FROM users u
       LEFT JOIN sellers s ON s.user_id = u.id
      WHERE u.id = $1 AND u.is_active
        AND EXISTS (SELECT 1 FROM refresh_tokens t
                     WHERE t.user_id = u.id AND t.family_id = $2
                       AND t.revoked_at IS NULL AND t.expires_at > now())`,
    [userId, sessionId],
  );
  return rows[0];
}

/** Without a familyId the database starts a new session. */
export async function insertRefreshToken(db, { userId, tokenHash, familyId, userAgent, ttlSeconds }) {
  const { rows } = await db.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, family_id, user_agent, expires_at)
     VALUES ($1, $2, COALESCE($3::uuid, gen_random_uuid()), $4, now() + make_interval(secs => $5))
     RETURNING family_id`,
    [userId, tokenHash, familyId ?? null, userAgent ?? null, ttlSeconds],
  );
  return rows[0].family_id;
}

export async function findRefreshToken(db, tokenHash, { lock = false } = {}) {
  const { rows } = await db.query(
    `SELECT id, user_id, family_id, revoked_at, revoked_reason, expires_at <= now() AS expired
       FROM refresh_tokens WHERE token_hash = $1 ${lock ? 'FOR UPDATE' : ''}`,
    [tokenHash],
  );
  return rows[0];
}

export const revokeToken = (db, id, reason) =>
  db.query('UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = $2 WHERE id = $1', [id, reason]);

export const revokeAllForUser = (db, userId, reason) =>
  db.query(
    'UPDATE refresh_tokens SET revoked_at = now(), revoked_reason = $2 WHERE user_id = $1 AND revoked_at IS NULL',
    [userId, reason],
  );

/** Marks a replayed session so that presenting its tokens again does not log the user out again. */
export const markSessionReused = (db, familyId) =>
  db.query(`UPDATE refresh_tokens SET revoked_reason = 'reuse_detected' WHERE family_id = $1`, [familyId]);
