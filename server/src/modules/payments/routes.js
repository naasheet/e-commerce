import express, { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

const field = z.string().min(1).max(200);
const verifySchema = z.object({
  razorpay_order_id: field,
  razorpay_payment_id: field,
  razorpay_signature: field,
});

export const paymentRoutes = Router().post('/verify', requireAuth, validate({ body: verifySchema }), controller.verify);

/** Needs the exact bytes Razorpay signed, so it is mounted before the JSON parser. */
export const webhookRoute = [express.raw({ type: () => true, limit: '1mb' }), controller.webhook];
