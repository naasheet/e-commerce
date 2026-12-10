import { z } from 'zod';

const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address'));

// bcrypt ignores everything after 72 bytes, so longer passwords are refused.
const newPassword = z
  .string()
  .min(8, 'must be at least 8 characters')
  .refine((value) => Buffer.byteLength(value) <= 72, 'must be at most 72 bytes');

// Strict objects: a request that tries to send "role" is rejected.
export const registerSchema = z.strictObject({
  name: z.string().trim().min(1, 'is required').max(100),
  email,
  password: newPassword,
  phone: z
    .string()
    .trim()
    .regex(/^(\+91)?[6-9]\d{9}$/, 'must be a 10-digit Indian mobile number')
    .optional(),
});

export const loginSchema = z.strictObject({
  email,
  password: z.string().min(1, 'is required').max(200),
});
