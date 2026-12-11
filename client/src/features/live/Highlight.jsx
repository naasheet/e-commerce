import { useEffect, useRef, useState } from 'react';
import styles from './live.module.css';

/** Briefly highlights its content whenever value changes (not when first shown). */
export default function Highlight({ value, as: Element = 'span', children }) {
  const previous = useRef(value);
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    setChanges((n) => n + 1);
  }, [value]);

  // A new key restarts the animation.
  return (
    <Element key={changes} className={changes ? styles.changed : undefined}>
      {children}
    </Element>
  );
}
