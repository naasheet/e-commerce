import { Router } from 'express';
import { tree } from './controller.js';

export const categoryRoutes = Router().get('/', tree);
