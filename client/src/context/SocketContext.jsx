import { createContext, useContext, useEffect, useState } from 'react';
import { apiFetch } from '../api/client.js';
import { toast } from '../features/groups/toasts.js';
import { socket } from '../features/live/liveStore.js';
import { useAuth } from './AuthContext.jsx';

const SocketContext = createContext(null);

/** Owns the connection: reconnects when the visitor's identity changes. */
export function SocketProvider({ children }) {
  const { user, status } = useAuth();
  const userId = user?.id ?? null;
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (status !== 'ready') return undefined;
    let renewed = false;
    let retry;

    const onConnect = () => setConnected(true);
    const onDisconnect = (reason) => {
      setConnected(false);
      // Socket.io retries by itself except when the server asked it to leave.
      if (reason === 'io server disconnect') socket.connect();
    };
    const onError = () => {
      if (!socket.active) retry = setTimeout(() => socket.connect(), 3000);
    };
    // The access cookie may have expired: refresh it once and connect again as ourselves.
    const onSession = async (session) => {
      if (!userId || session.userId === userId || renewed) return;
      renewed = true;
      try {
        await apiFetch('/auth/me');
        socket.disconnect().connect();
      } catch {
        // Logged out for real; AuthContext hears about it from the failed refresh.
      }
    };

    const onCancelled = ({ name, reason }) => toast(`Group order "${name}" was cancelled. ${reason}.`);
    socket.on('group:cancelled', onCancelled);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onError);
    socket.on('session', onSession);
    socket.connect();

    return () => {
      clearTimeout(retry);
      socket.off('group:cancelled', onCancelled);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onError);
      socket.off('session', onSession);
      socket.disconnect();
      setConnected(false);
    };
  }, [status, userId]);

  return <SocketContext.Provider value={{ socket, connected }}>{children}</SocketContext.Provider>;
}

export const useSocket = () => useContext(SocketContext);
