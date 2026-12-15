import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../api/client.js';
import { keys } from '../api/keys.js';
import { get } from '../api/queryClient.js';
import styles from '../components/Form.module.css';
import FormField from '../components/FormField.jsx';
import LoadState from '../components/LoadState.jsx';
import Placeholder from '../components/Placeholder.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { validateApplication } from '../features/sellers/validation.js';
import { useForm } from '../hooks/useForm.js';

function ApplicationForm({ onApplied }) {
  const { user } = useAuth();
  const { errors, serverError, pending, handleSubmit } = useForm(validateApplication, async (values) => {
    await apiFetch('/sellers/apply', { method: 'POST', body: values });
    onApplied();
  });

  return (
    <section className={styles.card}>
      <h1>Become a seller</h1>
      {serverError && (
        <p role="alert" className={styles.banner}>
          {serverError}
        </p>
      )}
      <form onSubmit={handleSubmit} noValidate>
        <FormField label="Store name" name="storeName" maxLength={60} error={errors.storeName} />
        <FormField label="GSTIN" name="gstin" maxLength={15} autoCapitalize="characters" error={errors.gstin} />
        <FormField label="Mobile number" name="phone" type="tel" defaultValue={user.phone ?? ''} error={errors.phone} />
        <button type="submit" className={styles.submit} disabled={pending}>
          {pending ? 'Sending…' : 'Apply'}
        </button>
      </form>
    </section>
  );
}

export default function BecomeSeller() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const application = useQuery({ queryKey: keys.seller.application, queryFn: get('/sellers/me') });
  if (!application.data) return <LoadState query={application} />;
  const { seller } = application.data;

  if (seller?.status === 'pending') {
    return <Placeholder title="Application received">{seller.storeName} is waiting for an admin to review it.</Placeholder>;
  }
  if (seller) {
    return (
      <Placeholder title={seller.storeName}>
        {/* A full page load picks up the new role. */}
        Your store is {seller.status}. <a href="/seller">Open the Seller Dashboard</a>
      </Placeholder>
    );
  }
  if (user.role !== 'customer') {
    return <Placeholder title="Become a seller">Only customer accounts can apply.</Placeholder>;
  }
  return <ApplicationForm onApplied={() => queryClient.invalidateQueries({ queryKey: keys.seller.application })} />;
}
