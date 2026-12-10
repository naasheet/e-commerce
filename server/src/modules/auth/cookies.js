import { env } from '../../config/env.js';
import { ACCESS_TTL_SECONDS, REFRESH_TTL_SECONDS } from './tokens.js';

export const ACCESS_COOKIE = 'access_token';
export const REFRESH_COOKIE = 'refresh_token';

const base = { httpOnly: true, secure: env.NODE_ENV === 'production', sameSite: 'lax' };
const accessOptions = { ...base, path: '/' };
// The refresh token is only sent to the auth routes.
const refreshOptions = { ...base, path: '/api/auth' };

export function setAuthCookies(res, { accessToken, refreshToken }) {
  res.cookie(ACCESS_COOKIE, accessToken, { ...accessOptions, maxAge: ACCESS_TTL_SECONDS * 1000 });
  res.cookie(REFRESH_COOKIE, refreshToken, { ...refreshOptions, maxAge: REFRESH_TTL_SECONDS * 1000 });
}

export function clearAuthCookies(res) {
  res.clearCookie(ACCESS_COOKIE, accessOptions);
  res.clearCookie(REFRESH_COOKIE, refreshOptions);
}
