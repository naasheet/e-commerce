import { useSyncExternalStore } from 'react';
import { getToasts, subscribeToasts } from '../features/groups/toasts.js';
import styles from './Toaster.module.css';

export default function Toaster() {
  const toasts = useSyncExternalStore(subscribeToasts, getToasts);
  return (
    <div className={styles.toaster} aria-live="polite">
      {toasts.map((t) => (
        <p key={t.id} className={styles.toast}>
          {t.message}
        </p>
      ))}
    </div>
  );
}
