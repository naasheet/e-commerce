import { useState } from 'react';

/** Reads the form, validates it and submits; tracks field errors, server error and progress. */
export function useForm(validate, submit) {
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [pending, setPending] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    for (const key of Object.keys(values)) {
      // Spaces can be part of a password.
      if (!/password/i.test(key)) values[key] = values[key].trim();
    }

    const found = validate(values);
    setErrors(found);
    setServerError('');
    if (Object.keys(found).length > 0) return;

    setPending(true);
    try {
      await submit(values);
    } catch (error) {
      setServerError(error.message);
      setPending(false);
    }
  }

  return { errors, serverError, pending, handleSubmit };
}
