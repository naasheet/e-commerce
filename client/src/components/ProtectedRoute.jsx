import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import Placeholder from './Placeholder.jsx';

/** Hides pages from the wrong users. The API enforces access; this only guides the browser. */
export default function ProtectedRoute({ roles }) {
  const { user, status, reload } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <p>Loading…</p>;
  if (status === 'error') {
    return (
      <Placeholder title="Could not reach the server">
        <button type="button" onClick={reload}>
          Try again
        </button>
      </Placeholder>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  if (roles && !roles.includes(user.role)) {
    return <Placeholder title="Access denied">Your account cannot open this page.</Placeholder>;
  }
  return <Outlet />;
}
