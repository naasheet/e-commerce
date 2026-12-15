/** Loading and error message for a query (or explicit props); renders nothing once data has arrived. */
export default function LoadState({ query, loading = query?.isPending, error = query?.error, reload = query?.refetch }) {
  if (error) {
    return (
      <p role="alert">
        {error.message}{' '}
        {error.status !== 404 && (
          <button type="button" onClick={() => reload()}>
            Try again
          </button>
        )}
      </p>
    );
  }
  return loading ? <p>Loading…</p> : null;
}
