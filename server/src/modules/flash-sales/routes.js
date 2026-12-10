import { Router } from 'express';
import { live } from './controller.js';

export const flashSaleRoutes = Router().get('/live', live);
