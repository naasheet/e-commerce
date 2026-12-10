/** Adds what to do next to the connection errors people hit during setup. */
export function describeDbError(error) {
  const hints = {
    '28P01': 'Check the password in DATABASE_URL (server/.env).',
    '3D000': 'Create the database named in DATABASE_URL first (createdb).',
    ECONNREFUSED: 'Is PostgreSQL running on the host and port in DATABASE_URL (server/.env)?',
  };
  const message = error.message || String(error);
  return hints[error.code] ? `${message || error.code}\n${hints[error.code]}` : message;
}
