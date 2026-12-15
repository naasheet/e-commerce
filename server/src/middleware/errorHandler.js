import { ZodError } from 'zod';
import { AppError } from '../utils/AppError.js';

export function notFound(req, _res, next) {
  next(new AppError(404, 'NOT_FOUND', `No route for ${req.method} ${req.path}`));
}

function describe(error) {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) {
    const message = error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ');
    return new AppError(400, 'VALIDATION_ERROR', message);
  }
  if (error.type === 'entity.parse.failed') return new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  if (error.type === 'entity.too.large') return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  if (error.status >= 400 && error.status < 500) return new AppError(error.status, 'BAD_REQUEST', 'Bad request');
  return new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
}

// Express identifies error handlers by their four parameters.
export function errorHandler(error, req, res, next) {
  const { status, code, message, details } = describe(error);
  if (status >= 500) console.error(`[${req.id}]`, error);
  if (res.headersSent) return next(error);
  // A public route's cache header must not keep an error in browsers or Nginx.
  res.set('Cache-Control', 'private, no-store');
  res.status(status).json({ error: { code, message, ...(details && { details }) } });
}
