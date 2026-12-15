import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import Footer from './Footer.jsx';
import Header from './Header.jsx';
import styles from './Layout.module.css';
import Toaster from './Toaster.jsx';

export default function Layout() {
  return (
    <div className={styles.page}>
      <Header />
      <main className={styles.main}>
        {/* Pages load as separate chunks (App.jsx). */}
        <Suspense fallback={<p>Loading…</p>}>
          <Outlet />
        </Suspense>
      </main>
      <Footer />
      <Toaster />
    </div>
  );
}
