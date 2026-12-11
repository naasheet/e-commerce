import { Outlet } from 'react-router-dom';
import Footer from './Footer.jsx';
import Header from './Header.jsx';
import Toaster from './Toaster.jsx';
import styles from './Layout.module.css';

export default function Layout() {
  return (
    <div className={styles.page}>
      <Header />
      <main className={styles.main}>
        <Outlet />
      </main>
      <Footer />
      <Toaster />
    </div>
  );
}
