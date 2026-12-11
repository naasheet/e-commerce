import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../api/client.js';
import { socket } from '../live/liveStore.js';
import { toast } from './toasts.js';

const CHANGES = [
  'member_joined', 'member_left', 'item_added', 'item_updated', 'item_removed', 'locked', 'unlocked',
  'checkout_started', 'payment_update', 'completed', 'cancelled', 'updated',
];
const NOTICES = {
  'group:item_added': (e) => `${e.by} added ${e.title}`,
  'group:item_removed': (e) => `${e.by} removed ${e.title}`,
};

/**
 * The group cart, kept current. Each change carries a version: a newer one than we hold means
 * fetch again. Events can be missed while disconnected, so every connect fetches too.
 */
export function useGroup(groupId, userId) {
  const [group, setGroup] = useState(null);
  const [error, setError] = useState(null);
  const [online, setOnline] = useState([]);
  const version = useRef(-1);

  /** Takes a group from any response, ignoring one older than what is shown. */
  const apply = useCallback((next) => {
    if (next.version < version.current) return;
    version.current = next.version;
    setGroup(next);
    setError(null);
  }, []);

  const reload = useCallback(async () => {
    try {
      apply((await apiFetch(`/group-carts/${groupId}`)).group);
    } catch (failure) {
      setError(failure);
      if (failure.status === 404) setGroup(null); // removed from the group
    }
  }, [groupId, apply]);

  useEffect(() => {
    version.current = -1;
    const mine = (event) => event.groupId === groupId;

    const handlers = CHANGES.map((name) => {
      const event = `group:${name}`;
      const handler = (payload) => {
        if (!mine(payload)) return;
        if (NOTICES[event] && payload.userId !== userId) toast(NOTICES[event](payload));
        if (payload.version > version.current) reload();
      };
      socket.on(event, handler);
      return [event, handler];
    });
    const onPresence = (payload) => mine(payload) && setOnline(payload.online);
    const onConnect = () => {
      socket.emit('group:watch', { groupId });
      reload();
    };
    socket.on('group:presence', onPresence);
    socket.on('connect', onConnect);
    if (socket.connected) onConnect();
    else reload();

    return () => {
      for (const [event, handler] of handlers) socket.off(event, handler);
      socket.off('group:presence', onPresence);
      socket.off('connect', onConnect);
      if (socket.connected) socket.emit('group:unwatch', { groupId });
    };
  }, [groupId, userId, reload]);

  return { group: group?.id === groupId ? group : null, error, online, apply, reload };
}
