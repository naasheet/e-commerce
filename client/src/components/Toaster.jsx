import { useSyncExternalStore } from 'react';
import styles from './Toaster.module.css';

const SHOW_MS = 5000;
let toasts = [];
let nextId = 0;
const listeners = new Set();
const publish = (next) => {
  toasts = next;
  for (const listener of listeners) listener();
};

/** Shows a short message at the bottom of the screen, from anywhere (no hook needed). */
export function toast(message) {
  const id = ++nextId;
  publish([...toasts, { id, message }].slice(-3));
  setTimeout(() => publish(toasts.filter((t) => t.id !== id)), SHOW_MS);
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export default function Toaster() {
  const items = useSyncExternalStore(subscribe, () => toasts);
  return (
    <div className={styles.toaster} role="alert" aria-live="assertive">
      {items.map((t) => (
        <p key={t.id} className={styles.toast}>
          {t.message}
        </p>
      ))}
    </div>
  );
}
