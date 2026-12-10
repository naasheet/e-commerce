import { useId } from 'react';
import styles from './Form.module.css';

/** as: 'input' (default), 'textarea' or 'select'; select options are passed as children. */
export default function FormField({ label, error, as: Control = 'input', ...input }) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <Control id={id} aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} {...input} />
      {error && (
        <span id={errorId} className={styles.fieldError}>
          {error}
        </span>
      )}
    </div>
  );
}
