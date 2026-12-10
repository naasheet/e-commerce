/** Loading and error message for a useApi result; renders nothing once data has arrived. */
export default function LoadState({ loading, error, reload }) {
  if (loading) return <p>Loading…</p>;
  if (!error) return null;
  return (
    <p role="alert">
      {error.message}{' '}
      {error.status !== 404 && (
        <button type="button" onClick={reload}>
          Try again
        </button>
      )}
    </p>
  );
}
