import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apiFetch } from '../api/client.js';
import LoadState from '../components/LoadState.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { describeError } from '../features/cart/messages.js';
import GroupCheckout from '../features/groups/GroupCheckout.jsx';
import Items from '../features/groups/Items.jsx';
import Members from '../features/groups/Members.jsx';
import Payment from '../features/groups/Payment.jsx';
import ShareLink from '../features/groups/ShareLink.jsx';
import styles from '../features/groups/groups.module.css';
import { useGroup } from '../features/groups/useGroup.js';
import { formatPrice } from '../utils/money.js';

const STATUS = {
  open: 'Open: everyone can add items',
  locked: 'Locked: waiting for checkout',
  awaiting_payments: 'Waiting for payment',
  completed: 'Order placed',
  cancelled: 'Cancelled',
};

export default function GroupCart() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { group, error, online, apply, reload } = useGroup(id, user.id);
  const [problem, setProblem] = useState('');

  if (!group) {
    return error ? (
      <section>
        <p role="alert">{error.status === 404 ? 'You are not in this group cart.' : error.message}</p>
        <Link to="/groups">Your group carts</Link>
      </section>
    ) : (
      <LoadState loading />
    );
  }

  const isOwner = group.ownerId === group.you;
  const editable = ['open', 'locked'].includes(group.status);

  /** Runs a change; the response (or the broadcast) brings the page up to date. */
  async function run(path, method = 'POST', body) {
    setProblem('');
    try {
      const data = await apiFetch(`/group-carts/${group.id}${path}`, { method, body });
      if (data?.group) apply(data.group);
      else reload();
    } catch (failure) {
      setProblem(describeError(failure));
      reload();
    }
  }

  async function leave() {
    try {
      await apiFetch(`/group-carts/${group.id}/members/${group.you}`, { method: 'DELETE' });
      navigate('/groups');
    } catch (failure) {
      setProblem(failure.message);
    }
  }

  return (
    <section>
      <div className={styles.head}>
        <h1>{group.name}</h1>
        <strong>{STATUS[group.status]}</strong>
      </div>
      <p className={styles.muted}>
        {isOwner && editable ? (
          <select value={group.splitMode} aria-label="Who pays" onChange={(e) => run('', 'PATCH', { split_mode: e.target.value })}>
            <option value="split_by_items">Everyone pays for their own items</option>
            <option value="owner_pays">I pay for everything</option>
          </select>
        ) : group.splitMode === 'owner_pays' ? (
          'The owner pays for everything'
        ) : (
          'Everyone pays for the items they added'
        )}
      </p>

      <Members group={group} online={online} onRemove={(m) => run(`/members/${m.userId}`, 'DELETE')} />
      {problem && (
        <p role="alert" className={styles.warn}>
          {problem}
        </p>
      )}

      {group.status === 'awaiting_payments' && <Payment group={group} onDone={reload} />}
      {group.status === 'completed' && (
        <p className={styles.banner}>
          Everyone is done and the order is placed.
          {isOwner && <Link to={`/orders/${group.orderId}`}>Track order</Link>}
        </p>
      )}
      {group.status === 'cancelled' && (
        <p className={styles.banner}>The group order was cancelled. Anyone who paid is refunded automatically.</p>
      )}
      {editable && <ShareLink group={group} onRegenerate={() => run('/invite')} />}

      {group.items.length === 0 ? (
        <p>
          No items yet. <Link to="/products">Find something</Link> and use “Add to group cart”.
        </p>
      ) : (
        <Items
          group={group}
          onQty={(item, qty) => run(`/items/${item.id}`, 'PATCH', { qty })}
          onRemove={(item) => run(`/items/${item.id}`, 'DELETE')}
        />
      )}
      <p className={styles.head}>
        <strong>Total</strong>
        <strong>{formatPrice(group.totalPaise)}</strong>
      </p>

      <div className={styles.share}>
        {isOwner && group.status === 'open' && (
          <button type="button" className={styles.primary} disabled={!group.items.length} onClick={() => run('/lock')}>
            Lock cart
          </button>
        )}
        {isOwner && group.status === 'locked' && (
          <button type="button" onClick={() => run('/unlock')}>
            Unlock cart
          </button>
        )}
        {!isOwner && editable && (
          <button type="button" onClick={leave}>
            Leave group
          </button>
        )}
      </div>

      {isOwner && group.status === 'locked' && <GroupCheckout group={group} apply={apply} />}
    </section>
  );
}
