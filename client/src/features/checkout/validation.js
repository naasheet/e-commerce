// Mirrors the server's rules; the server still validates.
const required = { name: 'your name', line1: 'the address', city: 'the city', state: 'the state' };

export function validateAddress(values) {
  const errors = {};
  for (const [field, label] of Object.entries(required)) {
    if (!values[field]) errors[field] = `Enter ${label}`;
  }
  if (!/^(\+91)?[6-9]\d{9}$/.test(values.phone)) errors.phone = 'Enter a 10-digit Indian mobile number';
  if (!/^[1-9]\d{5}$/.test(values.pincode)) errors.pincode = 'Enter a 6-digit PIN code';
  return errors;
}
