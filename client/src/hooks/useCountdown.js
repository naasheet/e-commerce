import { useEffect, useState } from 'react';

/**
 * Counts down from a number of seconds worked out by the server. Only elapsed time is read
 * from this device, so a wrong clock does not matter. source restarts the count when new
 * server data arrives, even with the same number.
 */
export function useCountdown(seconds, source) {
  const [remaining, setRemaining] = useState(seconds);

  useEffect(() => {
    const start = { monotonic: performance.now(), wall: Date.now() };
    const tick = () => {
      // performance.now can stop while the computer sleeps; take whichever saw more time pass.
      const elapsed = Math.max(performance.now() - start.monotonic, Date.now() - start.wall);
      setRemaining(Math.max(0, Math.ceil(seconds - elapsed / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [seconds, source]);

  return remaining;
}

/** 605 -> "10:05", 3725 -> "1:02:05" */
export function formatDuration(total) {
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}
