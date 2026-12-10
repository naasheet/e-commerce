import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useCart } from '../context/CartContext.jsx';
import styles from './Header.module.css';
import UserMenu from './UserMenu.jsx';

export default function Header() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const currentQuery = searchParams.get('q') ?? '';
  const count = useCart().cart?.itemCount ?? 0;

  function handleSearch(event) {
    event.preventDefault();
    const q = new FormData(event.currentTarget).get('q').trim();
    navigate(q ? `/products?q=${encodeURIComponent(q)}` : '/products');
  }

  return (
    <header className={styles.header}>
      <Link to="/" className={styles.brand}>
        Marketplace
      </Link>

      <form role="search" className={styles.search} onSubmit={handleSearch}>
        {/* The key resets the box when the URL query changes, e.g. on back navigation. */}
        <input key={currentQuery} type="search" name="q" defaultValue={currentQuery} placeholder="Search products" aria-label="Search products" />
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
