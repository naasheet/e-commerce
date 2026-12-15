import { readStock } from './repo.js';

export const getStock = (productIds) => readStock([...new Set(productIds)]);
