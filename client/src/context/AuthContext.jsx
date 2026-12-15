import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo } from 'react';
import { apiFetch, onSessionExpired, withSessionLock } from '../api/client.js';
import { keys } from '../api/keys.js';

const AuthContext = createContext(null);

/** The signed-in user, or null for a guest. Only a 401 means "logged out". */
async function loadUser({ signal }) {
  try {
    return (await apiFetch('/auth/me', { signal })).user;
  } catch (error) {
    if (error.status === 401) return null;
    throw error;
  }
}

/** Sets who is signed in. Another person's cart, orders or store must never show afterwards. */
function setUser(queryClient, user) {
  for (const queryKey of [['cart'], keys.orders.all, keys.seller.all]) queryClient.removeQueries({ queryKey });
  queryClient.setQueryData(keys.auth, user);
}

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: keys.auth, queryFn: loadUser });

  useEffect(() => onSessionExpired(() => setUser(queryClient, null)), [queryClient]);

  const value = useMemo(() => {
    const authenticate = async (path, body) => {
      const data = await withSessionLock(() => apiFetch(path, { method: 'POST', body }));
      setUser(queryClient, data.user);
      return data.user;
    };
    return {
      user: me.data ?? null,
      status: me.data !== undefined ? 'ready' : me.isError ? 'error' : 'loading',
      reload: me.refetch,
      login: (credentials) => authenticate('/auth/login', credentials),
      register: (details) => authenticate('/auth/register', details),
      logout: async () => {
        await withSessionLock(() => apiFetch('/auth/logout', { method: 'POST' }));
        setUser(queryClient, null);
      },
    };
  }, [me.data, me.isError, me.refetch, queryClient]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
