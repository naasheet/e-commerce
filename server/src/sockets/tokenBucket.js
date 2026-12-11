/** capacity messages at once, refilled at perSecond. take() is false when the bucket is empty. */
export function tokenBucket({ capacity, perSecond }) {
  let tokens = capacity;
  let last = Date.now();
  return {
    take() {
      const now = Date.now();
      tokens = Math.min(capacity, tokens + ((now - last) / 1000) * perSecond);
      last = now;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
}
