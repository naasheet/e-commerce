import { REFRESH_COOKIE, clearAuthCookies, setAuthCookies } from './cookies.js';
import * as service from './service.js';

export async function register(req, res) {
  const { user, tokens } = await service.register(req.validated.body, req);
  setAuthCookies(res, tokens);
  res.status(201).json({ user });
}

export async function login(req, res) {
  const { user, tokens } = await service.login(req.validated.body, req);
  setAuthCookies(res, tokens);
  res.json({ user });
}

export async function refresh(req, res) {
  try {
    const { user, tokens } = await service.refresh(req.cookies?.[REFRESH_COOKIE], req);
    setAuthCookies(res, tokens);
    res.json({ user });
  } catch (error) {
    if (error.status === 401) clearAuthCookies(res);
    throw error;
  }
}

export async function logout(req, res) {
  await service.logout(req.cookies?.[REFRESH_COOKIE], req);
  clearAuthCookies(res);
  res.status(204).end();
}

export function me(req, res) {
  res.json({ user: service.toPublicUser(req.user) });
}
