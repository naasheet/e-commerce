import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.env');
dotenv.config({ path: envFile, quiet: true });

const required = z.string().trim().min(1);
const secret = z.string().min(32, 'must be at least 32 characters');
const port = z.coerce.number().int().min(1).max(65535);

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: port,
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
    CLIENT_URL: z.url().transform((value) => new URL(value).origin),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    PG_POOL_MAX: z.coerce.number().int().min(1).max(100).default(20),
    // Off behind Nginx, which compresses instead.
    COMPRESSION: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }).default('redis://localhost:6379'),
    // Lets several databases share one Redis without seeing each other's cache (tests use it).
    CACHE_NAMESPACE: z.string().regex(/^[\w-]*$/).default(''),
    JWT_ACCESS_SECRET: secret,
    JWT_REFRESH_SECRET: secret,
    RAZORPAY_KEY_ID: required,
    RAZORPAY_KEY_SECRET: required,
    RAZORPAY_WEBHOOK_SECRET: required,
    SMTP_HOST: required,
    SMTP_PORT: port,
    SMTP_USER: required,
    SMTP_PASS: required,
    SMTP_FROM: required,
    RESERVATION_TTL_SECONDS: z.coerce.number().int().min(1).max(3600).default(600),
  })
  .refine((env) => env.JWT_ACCESS_SECRET !== env.JWT_REFRESH_SECRET, {
    path: ['JWT_REFRESH_SECRET'],
    message: 'must differ from JWT_ACCESS_SECRET',
  });

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
  // Only names and reasons are printed, never values.
  console.error(`Invalid environment (see server/.env.example):\n${problems}`);
  process.exit(1);
}

export const env = Object.freeze(parsed.data);
