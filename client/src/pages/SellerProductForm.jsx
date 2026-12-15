import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { apiFetch } from '../api/client.js';
import { keys } from '../api/keys.js';
import { categoriesQuery, get } from '../api/queryClient.js';
import styles from '../components/Form.module.css';
import FormField from '../components/FormField.jsx';
import LoadState from '../components/LoadState.jsx';
import { flattenCategories } from '../features/products/catalogParams.js';
import { useSellerChanged } from '../features/sellers/useSellerChanged.js';
import { imageUrls, validateProduct } from '../features/sellers/validation.js';
import { useForm } from '../hooks/useForm.js';
import { paiseToRupees, rupeesToPaise } from '../utils/money.js';

function ProductForm({ product, categories }) {
  const navigate = useNavigate();
  const changed = useSellerChanged();
  const { errors, serverError, pending, handleSubmit } = useForm(validateProduct, async (values) => {
    const body = {
      title: values.title,
      categoryId: values.categoryId,
      description: values.description,
      pricePaise: rupeesToPaise(values.price),
      mrpPaise: rupeesToPaise(values.mrp),
      images: imageUrls(values.images),
      // An archived product stays archived unless a status is chosen.
      ...(values.status && { status: values.status }),
    };
    await apiFetch(product ? `/seller/products/${product.id}` : '/seller/products', {
      method: product ? 'PATCH' : 'POST',
      body: product ? body : { ...body, stock: Number(values.stock) },
    });
    changed();
    navigate('/seller');
  });

  return (
    <section className={styles.card}>
      <h1>{product ? 'Edit product' : 'New product'}</h1>
      {serverError && (
        <p role="alert" className={styles.banner}>
          {serverError}
        </p>
      )}
      <form onSubmit={handleSubmit} noValidate>
        <FormField label="Title" name="title" defaultValue={product?.title} error={errors.title} />
        <FormField as="select" label="Category" name="categoryId" defaultValue={product?.categoryId ?? ''} error={errors.categoryId}>
          <option value="">Choose a category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {'\u00a0\u00a0'.repeat(c.depth) + c.name}
            </option>
          ))}
        </FormField>
        <FormField label="Price (₹)" name="price" inputMode="decimal" defaultValue={product && paiseToRupees(product.pricePaise)} error={errors.price} />
        <FormField label="MRP (₹)" name="mrp" inputMode="decimal" defaultValue={product && paiseToRupees(product.mrpPaise)} error={errors.mrp} />
        {!product && <FormField label="Opening stock" name="stock" type="number" min="0" defaultValue="0" error={errors.stock} />}
        <FormField as="textarea" label="Description" name="description" rows={5} maxLength={5000} defaultValue={product?.description} />
        <FormField as="textarea" label="Image URLs (one per line)" name="images" rows={3} defaultValue={product?.images.join('\n')} error={errors.images} />
        <FormField as="select" label="Status" name="status" defaultValue={product?.status === 'archived' ? '' : (product?.status ?? 'draft')}>
          {product?.status === 'archived' && <option value="">Archived (keep)</option>}
          <option value="draft">Draft (hidden)</option>
          <option value="active">Active (on sale)</option>
        </FormField>
        <button type="submit" className={styles.submit} disabled={pending}>
          {pending ? 'Saving…' : 'Save product'}
        </button>
      </form>
      <p>
        <Link to="/seller">Back to dashboard</Link>
      </p>
    </section>
  );
}

function EditProduct({ id, categories }) {
  const result = useQuery({ queryKey: keys.seller.product(id), queryFn: get(`/seller/products/${id}`) });
  if (!result.data) return <LoadState query={result} />;
  return <ProductForm product={result.data.product} categories={categories} />;
}

export default function SellerProductForm() {
  const { id } = useParams();
  const categories = useQuery(categoriesQuery);
  if (!categories.data) return <LoadState query={categories} />;
  const options = flattenCategories(categories.data.categories);
  return id ? <EditProduct id={id} categories={options} /> : <ProductForm categories={options} />;
}
