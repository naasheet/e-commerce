import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

const JWT_CLAIMS = { issuer: 'marketplace', audience: 'marketplace-api' };

export const signAccessToken = ({ userId, sessionId }) =>
  jwt.sign({ sid: sessionId }, env.JWT_ACCESS_SECRET, {
    ...JWT_CLAIMS,
    algorithm: 'HS256',
    subject: userId,
    expiresIn: ACCESS_TTL_SECONDS,
  });

/** Returns { userId, sessionId }, or null if the token is missing, forged or expired. */
export function verifyAccessToken(token) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { ...JWT_CLAIMS, algorithms: ['HS256'] });
    return { userId: payload.sub, sessionId: payload.sid };
  } catch {
    return null;
  }
}

export const newRefreshToken = () => randomBytes(64).toString('base64url');

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
