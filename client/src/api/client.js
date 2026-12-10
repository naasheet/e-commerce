const BASE_URL = '/api';
// A 401 from these is the answer itself, not an expired access token.
const NO_REFRESH = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout'];

export class ApiError extends Error {
  constructor({ status, code, message, details, requestId }) {
    super(message);
    this.name = 'ApiError';
    this.status = status; // 0 when the server could not be reached
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

async function request(path, { body, headers, ...options } = {}) {
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      ...options,
      credentials: 'include',
      headers: {
        accept: 'application/json',
        ...(body !== undefined && { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'Could not reach the server' });
  }

  if (response.status === 204) return null;
  const data = await response.json().catch(() => undefined);

  if (!response.ok || data === undefined) {
    throw new ApiError({
      status: response.status,
      code: data?.error?.code ?? 'BAD_RESPONSE',
      message: data?.error?.message ?? 'Unexpected response from the server',
      details: data?.error?.details,
      requestId: response.headers.get('x-request-id'),
    });
  }
  return data;
}

/**
 * Runs one session-changing call at a time, across all tabs. Two refreshes sending the same
 * token would look like token theft to the server and log the user out everywhere.
 */
export const withSessionLock = (task) =>
  navigator.locks ? navigator.locks.request('auth-session', task) : task();

let refreshing = null;
function refreshSession() {
  refreshing ??= withSessionLock(() => request('/auth/refresh', { method: 'POST' })).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

let sessionExpiredListener = null;
/** Called when the session can no longer be refreshed. Returns an unsubscribe function. */
export function onSessionExpired(listener) {
  sessionExpiredListener = listener;
  return () => {
    sessionExpiredListener = null;
  };
}

/**
 * Calls the API with cookies included and returns the parsed JSON (null for 204).
 * On a 401 it refreshes the session once and retries. Throws ApiError for network
 * failures and non-2xx responses; aborts are rethrown as is.
 */
export async function apiFetch(path, options) {
  try {
    return await request(path, options);
  } catch (error) {
    if (error.status !== 401 || NO_REFRESH.includes(path)) throw error;
    try {
      await refreshSession();
    } catch (refreshError) {
      if (refreshError.status !== 401) throw refreshError;
      sessionExpiredListener?.();
      throw error;
    }
    return request(path, options);
  }
}
