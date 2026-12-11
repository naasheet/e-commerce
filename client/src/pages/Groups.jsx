import { Link, useNavigate } from 'react-router-dom';
import { apiFetch } from '../api/client.js';
import formStyles from '../components/Form.module.css';
import FormField from '../components/FormField.jsx';
import LoadState from '../components/LoadState.jsx';
import styles from '../features/groups/groups.module.css';
import { useApi } from '../hooks/useApi.js';
import { useForm } from '../hooks/useForm.js';

const validate = ({ name }) => (name ? {} : { name: 'Give the group a name' });

export default function Groups() {
  const navigate = useNavigate();
  const list = useApi('/group-carts');
  const { errors, serverError, pending, handleSubmit } = useForm(validate, async (values) => {
    const { group } = await apiFetch('/group-carts', { method: 'POST', body: values });
    navigate(`/groups/${group.id}`);
  });

  return (
    <section>
      <h1>Shop together</h1>
      <div className={formStyles.card}>
        {serverError && (
          <p role="alert" className={formStyles.banner}>
            {serverError}
          </p>
        )}
        <form onSubmit={handleSubmit} noValidate>
          <FormField label="Group name" name="name" maxLength={60} error={errors.name} />
          <FormField as="select" label="Who pays" name="split_mode" defaultValue="split_by_items">
            <option value="split_by_items">Everyone pays for their own items</option>
            <option value="owner_pays">I pay for everything</option>
          </FormField>
          <button type="submit" className={formStyles.submit} disabled={pending}>
            Create group cart
          </button>
        </form>
      </div>

      <h2>Your group carts</h2>
      <LoadState {...list} />
      {list.data?.items.length === 0 && <p>None yet.</p>}
      {list.data?.items.map((group) => (
        <article key={group.id} className={styles.card}>
          <div className={styles.head}>
            <Link to={`/groups/${group.id}`}>{group.name}</Link>
            <span className={styles.muted}>
              {group.memberCount} member{group.memberCount === 1 ? '' : 's'} · {group.status.replace('_', ' ')}
              {group.isOwner && ' · yours'}
            </span>
          </div>
        </article>
      ))}
    </section>
  );
}
