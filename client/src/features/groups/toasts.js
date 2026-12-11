// Short messages shown for a few seconds, from anywhere in the app.
let toasts = [];
let nextId = 0;
const listeners = new Set();
const changed = () => listeners.forEach((listener) => listener());

export function toast(message) {
  const id = ++nextId;
  toasts = [...toasts.slice(-3), { id, message }];
  changed();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    changed();
  }, 4000);
}

export const subscribeToasts = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const getToasts = () => toasts;
