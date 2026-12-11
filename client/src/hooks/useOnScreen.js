import { useEffect, useRef, useState } from 'react';

/** [ref, visible]: whether the element is on, or nearly on, the screen. */
export function useOnScreen() {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '100px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);

  return [ref, visible];
}
