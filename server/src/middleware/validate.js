/**
 * Parses request parts with zod schemas into req.validated. A failure throws a ZodError,
 * which the error handler turns into a 400.
 */
export const validate = (schemas) => (req, _res, next) => {
  req.validated = {};
  for (const [part, schema] of Object.entries(schemas)) req.validated[part] = schema.parse(req[part] ?? {});
  next();
};
