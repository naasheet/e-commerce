import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useCart } from '../context/CartContext.jsx';
import styles from './Header.module.css';
import UserMenu from './UserMenu.jsx';

export default function Header() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { pathname } = useLocation();
  const currentQuery = searchParams.get('q') ?? '';
  const count = useCart().cart?.itemCount ?? 0;
  const [text, setText] = useState(currentQuery);
  const [shownQuery, setShownQuery] = useState(currentQuery);
  const typing = useRef(null);

  // Follow the URL (back button, a category link), but not the echo of our own typing.
  if (currentQuery !== shownQuery) {
    setShownQuery(currentQuery);
    if (currentQuery !== text.trim()) setText(currentQuery);
  }
  useEffect(() => () => clearTimeout(typing.current), []);

  const search = (q, options) => navigate(q ? `/products?q=${encodeURIComponent(q)}` : '/products', options);

  /** Results follow the typing 250 ms after it pauses; the older request is cancelled by React Query. */
  function handleChange(event) {
    setText(event.target.value);
    clearTimeout(typing.current);
    const q = event.target.value.trim();
    const onResults = pathname === '/products';
    typing.current = setTimeout(() => {
      if (q === currentQuery || (!onResults && q.length < 2)) return;
      search(q, { replace: onResults }); // one history entry per search, not per keystroke
    }, 250);
  }

  function handleSearch(event) {
    event.preventDefault();
    clearTimeout(typing.current);
    search(text.trim());
  }

  return (
    <header className={styles.header}>
      <Link to="/" className={styles.brand}>
        Marketplace
      </Link>

      <form role="search" className={styles.search} onSubmit={handleSearch}>
        <input type="search" name="q" value={text} onChange={handleChange} placeholder="Search products" aria-label="Search products" />
        <button type="submit">Search</button>
      </form>

      <nav className={styles.nav}>
        <Link to="/cart" aria-label={`Cart, ${count} item${count === 1 ? '' : 's'}`} className={styles.cart}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h8.7a1 1 0 0 0 1-.8L20 8H6" />
            <circle cx="9.5" cy="20" r="1.2" />
            <circle cx="17" cy="20" r="1.2" />
          </svg>
          {count > 0 && <span className={styles.badge}>{count}</span>}
        </Link>
        <UserMenu />
      </nav>
    </header>
  );
}
