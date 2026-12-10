import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import styles from '../components/Form.module.css';
import FormField from '../components/FormField.jsx';
import { useForm } from '../hooks/useForm.js';
import { validateLogin } from '../features/auth/validation.js';

export default function Login() {
  const { user, login } = useAuth();
  const location = useLocation();
  const { errors, serverError, pending, handleSubmit } = useForm(validateLogin, login);

  // Covers both an already logged-in visitor and a login that just succeeded.
  if (user) return <Navigate to={location.state?.from ?? '/'} replace />;

  return (
    <section className={styles.card}>
      <h1>Log in</h1>
      {serverError && (
        <p role="alert" className={styles.banner}>
          {serverError}
        </p>
      )}
      <form onSubmit={handleSubmit} noValidate>
        <FormField label="Email" name="email" type="email" autoComplete="email" error={errors.email} />
        <FormField label="Password" name="password" type="password" autoComplete="current-password" error={errors.password} />
        <button type="submit" className={styles.submit} disabled={pending}>
          {pending ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <p>
        New here? <Link to="/register" state={location.state}>Create an account</Link>
      </p>
    </section>
  );
}
