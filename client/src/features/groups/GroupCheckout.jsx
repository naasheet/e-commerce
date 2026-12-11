import { apiFetch } from '../../api/client.js';
import formStyles from '../../components/Form.module.css';
import { useAuth } from '../../context/AuthContext.jsx';
import { useForm } from '../../hooks/useForm.js';
import { formatPrice } from '../../utils/money.js';
import { describeError } from '../cart/messages.js';
import AddressFields from '../checkout/AddressFields.jsx';
import { validateAddress } from '../checkout/validation.js';

/** The owner's last step: one address, then everyone pays. */
export default function GroupCheckout({ group, apply }) {
  const { user } = useAuth();
  const { errors, serverError, pending, handleSubmit } = useForm(validateAddress, async ({ line2, ...values }) => {
    const shippingAddress = { ...values, ...(line2 && { line2 }) };
    try {
      apply((await apiFetch(`/group-carts/${group.id}/checkout`, { method: 'POST', body: { shippingAddress } })).group);
    } catch (error) {
      throw new Error(describeError(error));
    }
  });

  return (
    <div className={formStyles.card}>
      <h2>Check out for the group</h2>
      {serverError && (
        <p role="alert" className={formStyles.banner}>
          {serverError}
        </p>
      )}
      <form onSubmit={handleSubmit} noValidate>
        <AddressFields user={user} errors={errors} />
        <button type="submit" className={formStyles.submit} disabled={pending}>
          {group.splitMode === 'owner_pays'
            ? `Reserve and pay ${formatPrice(group.totalPaise)}`
            : 'Reserve and ask everyone to pay'}
        </button>
      </form>
    </div>
  );
}
