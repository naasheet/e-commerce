import styles from './Footer.module.css';

export default function Footer() {
  return <footer className={styles.footer}>Marketplace · Prices in INR · {new Date().getFullYear()}</footer>;
}
