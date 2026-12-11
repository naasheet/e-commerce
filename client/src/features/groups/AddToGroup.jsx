import { useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { describeError } from '../cart/messages.js';
import styles from './groups.module.css';

/** On the product page, for a logged-in user who has a group still open. */
export default function AddToGroup({ productId }) {
  const { data } = useApi('/group-carts');
  const [message, setMessage] = useState(null);
  const open = data?.items.filter((g) => g.status === 'open') ?? [];
  if (open.length === 0) return null;

  async function add(event) {
    event.preventDefault();
    const groupId = new FormData(event.currentTarget).get('group');
    setMessage(null);
    try {
      await apiFetch(`/group-carts/${groupId}/items`, { method: 'POST', body: { productId, qty: 1 } });
      setMessage({ ok: true, groupId, text: 'Added to the group cart.' });
    } catch (error) {
      setMessage({ ok: false, text: describeError(error) });
    }
  }

  return (
    <form className={styles.share} onSubmit={add}>
      <select name="group" aria-label="Group cart">
        {open.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      <button type="submit">Add to group cart</button>
      {message && (
        <span role="status" className={message.ok ? styles.ok : styles.warn}>
          {message.text} {message.ok && <Link to={`/groups/${message.groupId}`}>Open</Link>}
        </span>
      )}
    </form>
  );
}
