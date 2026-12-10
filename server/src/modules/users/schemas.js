import { z } from 'zod';
import { ROLES } from '../auth/permissions.js';

export const userIdParams = z.object({ id: z.uuid('must be a user id').toLowerCase() });
export const roleBody = z.strictObject({ role: z.enum(ROLES) });
