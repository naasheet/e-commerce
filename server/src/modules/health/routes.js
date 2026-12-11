import { Router } from 'express';
import { getHealth, getReady } from './controller.js';

export const healthRoutes = Router().get('/', getHealth);
export const readyRoutes = Router().get('/', getReady);
