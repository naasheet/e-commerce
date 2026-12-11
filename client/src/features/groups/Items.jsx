import { Link } from 'react-router-dom';
import { useLiveStock } from '../../hooks/useLiveStock.js';
import { formatPrice } from '../../utils/money.js';
import styles from './groups.module.css';

const MAX_QTY = 20;

function Item({ item, live, editable, held, onQty, onRemove }) {
  const available = live?.available ?? item.available;
  return (
    <li className={styles.item}>
      {item.image ? <img src={item.image} alt="" /> : <span />}
      <div>
        <Link to={`/products/${item.slug}`}>{item.title}</Link>
        <p className={styles.muted}>{formatPrice(item.unitPricePaise)} each</p>
        {/* Once checkout has started the units are held for the group. */}
        {!held && (!item.sellable || available < item.qty) && (
          <p className={styles.warn}>{available > 0 && item.sellable ? `Only ${available} available` : 'Out of stock'}</p>
        )}
        {editable ? (
          <div className={styles.qty}>
            <button type="button" aria-label={`Fewer of ${item.title}`} disabled={item.qty <= 1} onClick={() => onQty(item, item.qty - 1)}>
              −
            </button>
            <span>{item.qty}</span>
            <button type="button" aria-label={`More of ${item.title}`} disabled={item.qty >= MAX_QTY} onClick={() => onQty(item, item.qty + 1)}>
              +
            </button>
            <button type="button" onClick={() => onRemove(item)}>
              Remove
            </button>
          </div>
        ) : (
          <p>Quantity: {item.qty}</p>
        )}
      </div>
      <strong>{formatPrice(item.unitPricePaise * item.qty)}</strong>
    </li>
  );
}

/** Items grouped by who added them. */
export default function Items({ group, onQty, onRemove }) {
  const live = useLiveStock([...new Set(group.items.map((i) => i.productId))]);
  const held = ['awaiting_payments', 'completed'].includes(group.status);

  return group.members
    .filter((member) => group.items.some((item) => item.addedBy === member.userId))
    .map((member) => (
      <section key={member.userId} className={styles.card}>
        <div className={styles.head}>
          <strong>{member.userId === group.you ? 'Your items' : `${member.name}'s items`}</strong>
          <span>{formatPrice(member.subtotalPaise)}</span>
        </div>
        <ul className={styles.items}>
          {group.items
            .filter((item) => item.addedBy === member.userId)
            .map((item) => (
              <Item
                key={item.id}
                item={item}
                live={live[item.productId]}
                held={held}
                editable={group.status === 'open' && (item.addedBy === group.you || group.ownerId === group.you)}
                onQty={onQty}
                onRemove={onRemove}
              />
            ))}
        </ul>
      </section>
    ));
}
