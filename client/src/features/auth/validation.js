// Mirrors the server's rules so mistakes show next to the field. The server still validates.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^(\+91)?[6-9]\d{9}$/;

const emailError = (email) => (EMAIL.test(email) ? undefined : 'Enter a valid email address');

const withoutEmpty = (errors) => Object.fromEntries(Object.entries(errors).filter(([, message]) => message));

export const validateLogin = ({ email, password }) =>
  withoutEmpty({
    email: emailError(email),
    password: password ? undefined : 'Enter your password',
  });

export function validateRegister({ name, email, phone, password, confirmPassword }) {
  let passwordError;
  if (password.length < 8) passwordError = 'Use at least 8 characters';
  else if (new TextEncoder().encode(password).length > 72) passwordError = 'Use a shorter password';

  return withoutEmpty({
    name: name ? undefined : 'Enter your name',
    email: emailError(email),
    phone: !phone || PHONE.test(phone) ? undefined : 'Enter a 10-digit Indian mobile number',
    password: passwordError,
    confirmPassword: confirmPassword === password ? undefined : 'Passwords do not match',
  });
}
