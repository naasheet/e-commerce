import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import * as controller from './controller.js';

export const MAX_IDS = 60;

const query = z.strictObject({
  ids: z
    .string()
    .transform((value) => value.split(','))
    .pipe(z.array(z.uuid().toLowerCase()).min(1).max(MAX_IDS)),
});

export const stockRoutes = Router().get('/', validate({ query }), controller.get);
