import { formatPrice } from '../../utils/money.js';
import styles from './groups.module.css';

const STATUS = { created: 'Not paid yet', captured: 'Paid', failed: 'Payment failed', refunded: 'Refunded' };

export default function Members({ group, online, onRemove }) {
  const isOwner = group.ownerId === group.you;
  const canChange = ['open', 'locked'].includes(group.status);

  return (
    <ul className={styles.members}>
      {group.members.map((member) => (
        <li key={member.userId}>
          <span className={styles.avatar} aria-hidden="true">
            {member.name.charAt(0).toUpperCase()}
            {online.includes(member.userId) && <i className={styles.online} />}
          </span>
          <span>
            <strong>{member.userId === group.you ? 'You' : member.name}</strong>
            {member.role === 'owner' && <small> · owner</small>}
            <small className={styles.muted}> {online.includes(member.userId) ? 'online' : 'offline'}</small>
            {member.paymentStatus && (
              <span className={`${styles.chip} ${styles[member.paymentStatus] ?? ''}`}>
                {STATUS[member.paymentStatus]} · {formatPrice(member.duePaise)}
              </span>
            )}
          </span>
          {isOwner && canChange && member.role !== 'owner' && (
            <button type="button" onClick={() => onRemove(member)}>
              Remove
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
