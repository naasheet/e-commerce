import { randomUUID } from 'node:crypto';

// A caller-supplied id is kept only if it is safe to put in logs and audit rows.
const SAFE_ID = /^[A-Za-z0-9._-]{8,128}$/;

export function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.set('x-request-id', req.id);
  next();
}
