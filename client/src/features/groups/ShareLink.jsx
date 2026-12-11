import { useRef, useState } from 'react';
import styles from './groups.module.css';

export default function ShareLink({ group, onRegenerate }) {
  const input = useRef(null);
  const [copiedLink, setCopiedLink] = useState('');
  const link = `${window.location.origin}/g/${group.inviteToken}`;
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`Shop with me in "${group.name}": ${link}`)}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(link);
    } catch {
      input.current.select(); // clipboard blocked: leave it selected to copy by hand
    }
  }

  return (
    <div className={styles.card}>
      <strong>Invite friends</strong>
      <div className={styles.share}>
        <input ref={input} readOnly value={link} aria-label="Invite link" onFocus={(e) => e.target.select()} />
        <button type="button" onClick={copy}>
          {copiedLink === link ? 'Copied' : 'Copy'}
        </button>
        <a href={whatsapp} target="_blank" rel="noreferrer">
          Share on WhatsApp
        </a>
        {group.ownerId === group.you && (
          <button type="button" onClick={onRegenerate}>
            New link
          </button>
        )}
      </div>
    </div>
  );
}
