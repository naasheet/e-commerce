import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiFetch, onSessionExpired, withSessionLock } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading'); // 'loading' | 'ready' | 'error'

  const loadUser = useCallback(async () => {
    setStatus('loading');
    try {
      const data = await apiFetch('/auth/me');
      setUser(data.user);
      setStatus('ready');
    } catch (error) {
      // Only a 401 means "logged out"; anything else means we could not find out.
      setStatus(error.status === 401 ? 'ready' : 'error');
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onSessionExpired(() => setUser(null));
    loadUser();
    return unsubscribe;
  }, [loadUser]);

  const authenticate = useCallback(async (path, body) => {
    const data = await withSessionLock(() => apiFetch(path, { method: 'POST', body }));
    setUser(data.user);
    setStatus('ready');
    return data.user;
  }, []);

  const value = useMemo(
    () => ({
      user,
      status,
      reload: loadUser,
      login: (credentials) => authenticate('/auth/login', credentials),
      register: (details) => authenticate('/auth/register', details),
      logout: async () => {
        await withSessionLock(() => apiFetch('/auth/logout', { method: 'POST' }));
        setUser(null);
      },
    }),
    [user, status, loadUser, authenticate],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
