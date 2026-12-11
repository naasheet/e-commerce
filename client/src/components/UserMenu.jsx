import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import styles from './UserMenu.module.css';

const ROLE_LINKS = {
  customer: [{ to: '/sell', label: 'Become a Seller' }],
  seller: [{ to: '/seller', label: 'Seller Dashboard' }],
  admin: [{ to: '/admin', label: 'Admin Panel' }],
};

export default function UserMenu() {
  const { user, status, logout } = useAuth();
  const { key } = useLocation();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);

  if (status === 'loading') return null;
  if (!user) return <Link to="/login">Log in</Link>;

  async function handleLogout() {
    try {
      await logout();
      navigate('/');
    } catch {
      setFailed(true); // still logged in, so say so
    }
  }

  return (
    // The key closes the menu after navigating.
    <details key={key} className={styles.menu}>
      <summary>{user.name}</summary>
      <div className={styles.panel}>
        <Link to="/orders">My Orders</Link>
        <Link to="/groups">Group carts</Link>
        {(ROLE_LINKS[user.role] ?? []).map((link) => (
          <Link key={link.to} to={link.to}>
            {link.label}
          </Link>
        ))}
        <button type="button" onClick={handleLogout}>
          Log out
        </button>
        {failed && <span role="alert">Could not log out. Try again.</span>}
      </div>
    </details>
  );
}
