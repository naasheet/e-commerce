import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api/client.js';

/** GETs a path. data and error always belong to the current path; reload() fetches it again. */
export function useApi(path) {
  const [state, setState] = useState({ path: null });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch(path, { signal: controller.signal }).then(
      (data) => !controller.signal.aborted && setState({ path, data }),
      (error) => !controller.signal.aborted && setState({ path, error }),
    );
    return () => controller.abort();
  }, [path, version]);

  const current = state.path === path;
  return {
    data: current ? state.data : undefined,
    error: current ? state.error : undefined,
    loading: !current,
    reload: useCallback(() => setVersion((v) => v + 1), []),
  };
}
