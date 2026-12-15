/**
 * Public, shareable responses: browsers and Nginx may keep them maxAge seconds and serve them
 * stale for swr more while refetching. Express adds a weak ETag to every JSON body, so a repeat
 * with If-None-Match gets a 304. Only for routes that read nothing about the caller.
 */
export const cachePublic =
  (maxAge = 30, swr = 60) =>
  (_req, res, next) => {
    res.set('Cache-Control', `public, max-age=${maxAge}, stale-while-revalidate=${swr}`);
    next();
  };

/** The default for the API: nothing user-specific is ever stored by a browser or a proxy. */
export const noStore = (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
};
