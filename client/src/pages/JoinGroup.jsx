import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apiFetch } from '../api/client.js';

/** Opening an invite link joins the group. Visitors are asked to log in first. */
export default function JoinGroup() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    apiFetch(`/group-carts/join/${encodeURIComponent(token)}`, { method: 'POST' }).then(
      ({ group }) => current && navigate(`/groups/${group.id}`, { replace: true }),
      (failure) => current && setError(failure.message),
    );
    return () => {
      current = false;
    };
  }, [token, navigate]);

  if (!error) return <p>Joining the group…</p>;
  return (
    <section>
      <h1>Could not join</h1>
      <p role="alert">{error}</p>
      <Link to="/groups">Your group carts</Link>
    </section>
  );
}
