import FormField from '../../components/FormField.jsx';

export default function AddressFields({ user, errors }) {
  return (
    <>
      <FormField label="Full name" name="name" autoComplete="name" defaultValue={user.name} error={errors.name} />
      <FormField label="Mobile number" name="phone" type="tel" autoComplete="tel" defaultValue={user.phone ?? ''} error={errors.phone} />
      <FormField label="Address" name="line1" autoComplete="address-line1" error={errors.line1} />
      <FormField label="Landmark or area (optional)" name="line2" autoComplete="address-line2" />
      <FormField label="City" name="city" autoComplete="address-level2" error={errors.city} />
      <FormField label="State" name="state" autoComplete="address-level1" error={errors.state} />
      <FormField label="PIN code" name="pincode" inputMode="numeric" maxLength={6} autoComplete="postal-code" error={errors.pincode} />
    </>
  );
}
