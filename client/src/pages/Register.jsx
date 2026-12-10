import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import styles from '../components/Form.module.css';
import FormField from '../components/FormField.jsx';
import { useForm } from '../hooks/useForm.js';
import { validateRegister } from '../features/auth/validation.js';

export default function Register() {
  const { user, register } = useAuth();
  const location = useLocation();
  const { errors, serverError, pending, handleSubmit } = useForm(
    validateRegister,
    ({ name, email, phone, password }) => register({ name, email, password, ...(phone && { phone }) }),
  );

  if (user) return <Navigate to={location.state?.from ?? '/'} replace />;

  return (
    <section className={styles.card}>
      <h1>Create an account</h1>
      {serverError && (
        <p role="alert" className={styles.banner}>
          {serverError}
        </p>
      )}
      <form onSubmit={handleSubmit} noValidate>
        <FormField label="Name" name="name" autoComplete="name" error={errors.name} />
        <FormField label="Email" name="email" type="email" autoComplete="email" error={errors.email} />
        <FormField label="Mobile number (optional)" name="phone" type="tel" autoComplete="tel" error={errors.phone} />
        <FormField label="Password" name="password" type="password" autoComplete="new-password" error={errors.password} />
        <FormField label="Confirm password" name="confirmPassword" type="password" autoComplete="new-password" error={errors.confirmPassword} />
        <button type="submit" className={styles.submit} disabled={pending}>
          {pending ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <p>
        Already registered? <Link to="/login" state={location.state}>Log in</Link>
      </p>
    </section>
  );
}
