import bcrypt from 'bcrypt';
import { pool, withTransaction } from '../../db/pool.js';
import { disconnectUser } from '../../sockets/emitter.js';
import { AppError } from '../../utils/AppError.js';
import { logAudit } from '../audit/service.js';
import * as repo from './repo.js';
import { REFRESH_TTL_SECONDS, hashToken, newRefreshToken, signAccessToken, verifyAccessToken } from './tokens.js';

const BCRYPT_COST = 12;
// Compared against when the email is unknown, so response time does not reveal which emails exist.
const DUMMY_HASH = await bcrypt.hash('no-such-user', BCRYPT_COST);
// A token revoked for these reasons should never be seen again; if it is, someone copied it.
const REPLAY_REASONS = ['rotated', 'logout'];

export const toPublicUser = ({ id, email, name, phone, role }) => ({ id, email, name, phone, role });

const sessionExpired = () => new AppError(401, 'SESSION_EXPIRED', 'Your session has ended. Please log in again.');

async function startSession(client, user, req, familyId) {
  const refreshToken = newRefreshToken();
  const sessionId = await repo.insertRefreshToken(client, {
    userId: user.id,
    tokenHash: hashToken(refreshToken),
    familyId,
    userAgent: req.get('user-agent')?.slice(0, 500),
    ttlSeconds: REFRESH_TTL_SECONDS,
  });
  return { accessToken: signAccessToken({ userId: user.id, sessionId }), refreshToken };
}

const auditUser = (client, req, action, user, { actor = user, after } = {}) =>
  logAudit(client, { actor, action, entityType: 'user', entityId: user?.id, after, req });

export async function register({ password, ...input }, req) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  try {
    return await withTransaction(async (client) => {
      const user = await repo.insertUser(client, { ...input, passwordHash });
      const tokens = await startSession(client, user, req);
      await auditUser(client, req, 'auth.register', user, { after: toPublicUser(user) });
      return { user: toPublicUser(user), tokens };
    });
  } catch (error) {
    if (error.constraint === 'users_email_key') {
      throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
    }
    throw error;
  }
}

export async function login({ email, password }, req) {
  const user = await repo.findUserByEmail(pool, email);
  const passwordMatches = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);

  // A failure is returned, not thrown, so that its audit row is committed.
  const result = await withTransaction(async (client) => {
    if (!user || !passwordMatches || !user.is_active) {
      const reason = !user || !passwordMatches ? 'invalid_credentials' : 'inactive';
      await auditUser(client, req, 'auth.login_failed', user, { actor: null, after: { email, reason } });
      return { reason };
    }
    const tokens = await startSession(client, user, req);
    await auditUser(client, req, 'auth.login', user);
    return { user: toPublicUser(user), tokens };
  });

  if (result.reason === 'inactive') throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled');
  if (result.reason) throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');
  return result;
}

/** Rotates the refresh token. A replayed token ends every session the user has. */
export async function refresh(rawToken, req) {
  if (!rawToken) throw sessionExpired();
  const tokenHash = hashToken(rawToken);

  const result = await withTransaction(async (client) => {
    const found = await repo.findRefreshToken(client, tokenHash);
    if (!found) return null;

    // Lock the user first, then read the token again: a parallel request may have just used it.
    const user = await repo.lockUser(client, found.user_id);
    const token = await repo.findRefreshToken(client, tokenHash, { lock: true });

    if (token.revoked_at) {
      if (REPLAY_REASONS.includes(token.revoked_reason)) {
        await repo.revokeAllForUser(client, user.id, 'reuse_detected');
        await repo.markSessionReused(client, token.family_id);
        disconnectUser(user.id);
        // The sender could be the thief or the owner, so no actor is recorded.
        await auditUser(client, req, 'auth.token_reuse', user, { actor: null });
      }
      return null;
    }
    if (token.expired) return null;
    if (!user.is_active) {
      await repo.revokeAllForUser(client, user.id, 'user_inactive');
      return null;
    }

    await repo.revokeToken(client, token.id, 'rotated');
    return { user: toPublicUser(user), tokens: await startSession(client, user, req, token.family_id) };
  });

  if (!result) throw sessionExpired();
  return result;
}

/** Safe to call with a missing or stale token. */
export async function logout(rawToken, req) {
  if (!rawToken) return;
  const tokenHash = hashToken(rawToken);

  await withTransaction(async (client) => {
    const found = await repo.findRefreshToken(client, tokenHash);
    if (!found) return;
    const user = await repo.lockUser(client, found.user_id);
    const token = await repo.findRefreshToken(client, tokenHash, { lock: true });
    if (token.revoked_at) return;

    await repo.revokeToken(client, token.id, 'logout');
    disconnectUser(user.id);
    await auditUser(client, req, 'auth.logout', user);
  });
}

/** Checks the database on each request, so logout, deactivation and role changes apply at once. */
export async function authenticate(accessToken) {
  const claims = verifyAccessToken(accessToken);
  const user = claims && (await repo.findSessionUser(pool, claims.userId, claims.sessionId));
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Please log in');
  return user;
}
