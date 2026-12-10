import { isIP } from 'node:net';
import * as repo from './repo.js';

const SENSITIVE_KEY = /password|token|secret|hash|signature|authorization|cookie/i;

/** Serialises to JSON, dropping sensitive fields at any depth. */
const toSafeJson = (value) =>
  value == null ? null : JSON.stringify(value, (key, item) => (SENSITIVE_KEY.test(key) ? undefined : item));

function clientIp(req) {
  const ip = req?.ip?.split('%')[0]; // inet does not accept an IPv6 zone id
  return ip && isIP(ip) ? ip : null;
}

/**
 * Writes one audit row. Pass the transaction client of the change being recorded,
 * so the change and its audit row commit or roll back together.
 * actor is { id, role }, or null when nobody is authenticated.
 */
export async function logAudit(client, { actor, action, entityType, entityId, before, after, req }) {
  await repo.insertAuditLog(client, {
    actorId: actor?.id ?? null,
    actorRole: actor?.role ?? null,
    action,
    entityType,
    entityId: entityId ?? null,
    before: toSafeJson(before),
    after: toSafeJson(after),
    ip: clientIp(req),
    userAgent: req?.get('user-agent')?.slice(0, 500) ?? null,
    requestId: req?.id ?? null,
  });
}
