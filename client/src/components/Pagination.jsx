import styles from './Pagination.module.css';

/** Keyset pages: Next follows the server's cursor; the browser's Back returns to the page before. */
export default function Pagination({ cursor, nextCursor, onChange }) {
  if (!cursor && !nextCursor) return null;
  return (
    <nav className={styles.pagination} aria-label="Pagination">
      <button type="button" disabled={!cursor} onClick={() => onChange(null)}>
        First page
      </button>
      <button type="button" disabled={!nextCursor} onClick={() => onChange(nextCursor)}>
        Next
      </button>
    </nav>
  );
}
