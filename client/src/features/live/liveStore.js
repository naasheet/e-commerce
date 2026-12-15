// One socket for the whole app, what the page wants to watch, and what the server last said.
import { io } from 'socket.io-client';
import { apiFetch } from '../../api/client.js';

const MAX_WATCHED = 60;
const HEARTBEAT_MS = 25_000; // the server counts a viewer seen in the last 60 s

// WebSocket only: any API instance can take the connection, so no sticky sessions.
export const socket = io({ autoConnect: false, withCredentials: true, transports: ['websocket'] });

const watchers = new Map(); // productId -> how many components want it
const viewers = new Map(); // productId -> how many components show its product page
const stock = new Map();
const viewerCounts = new Map();
const listeners = new Set();
let version = 0;
let watched = new Set(); // what the server has been told
let viewed = null;
let timer = null;

function changed() {
  version += 1;
  for (const listener of listeners) listener();
}

export const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const getVersion = () => version;
export const getStock = (productId) => stock.get(productId);
export const getViewerCount = (productId) => viewerCounts.get(productId) ?? 0;

/** Tells the server the difference between what it knows and what is wanted now. */
function sync() {
  timer = null;
  if (!socket.connected) return; // everything is sent again on connect
  const wanted = new Set([...watchers.keys()].slice(0, MAX_WATCHED));
  const add = [...wanted].filter((id) => !watched.has(id));
  const drop = [...watched].filter((id) => !wanted.has(id));
  const send = (event, payload, undo) =>
    socket.emit(event, payload, (reply) => {
      if (reply?.error !== 'rate_limited') return;
      undo();
      timer ??= setTimeout(sync, 1000);
    });

  if (drop.length) send('product:unwatch', { productIds: drop }, () => drop.forEach((id) => watched.add(id)));
  if (add.length) send('product:watch', { productIds: add }, () => add.forEach((id) => watched.delete(id)));
  watched = wanted;

  const [wantedView = null] = viewers.keys();
  if (wantedView !== viewed) {
    const previous = viewed;
    viewed = wantedView;
    if (wantedView) send('product:view', { productId: wantedView }, () => (viewed = previous));
    else send('product:unview', { productId: previous }, () => (viewed = previous));
  }
}

const scheduleSync = () => {
  timer ??= setTimeout(sync, 100);
};

function hold(map, ids, forget) {
  for (const id of ids) map.set(id, (map.get(id) ?? 0) + 1);
  scheduleSync();
  return () => {
    for (const id of ids) {
      const left = map.get(id) - 1;
      if (left > 0) map.set(id, left);
      else {
        map.delete(id);
        forget.delete(id); // an old value must not reappear later
      }
    }
    scheduleSync();
  };
}

const fetchQueue = new Set();
let fetchTimer = null;

async function fetchStock() {
  fetchTimer = null;
  const ids = [...fetchQueue];
  fetchQueue.clear();
  for (let i = 0; i < ids.length; i += MAX_WATCHED) {
    try {
      const { stock: rows } = await apiFetch(`/stock?ids=${ids.slice(i, i + MAX_WATCHED).join(',')}`);
      for (const row of rows) if (watchers.has(row.productId)) stock.set(row.productId, row);
      changed();
    } catch {
      // The socket sends current values too, once it is connected.
    }
  }
}

/** Reads stock over HTTP (product pages are cached without it), batching nearby calls. */
export function refreshStock(ids) {
  for (const id of ids) fetchQueue.add(id);
  fetchTimer ??= setTimeout(fetchStock, 50);
}

export const watch = (ids) => {
  refreshStock(ids.filter((id) => !stock.has(id)));
  return hold(watchers, ids, stock);
};
export const view = (id) => hold(viewers, [id], viewerCounts);

// Keeps this tab counted among the product's viewers.
setInterval(() => {
  if (socket.connected && viewed) socket.emit('product:heartbeat', {});
}, HEARTBEAT_MS);

socket.on('connect', () => {
  watched = new Set();
  viewed = null;
  sync();
});
socket.on('disconnect', () => {
  viewerCounts.clear();
  changed();
});
socket.on('stock:update', (update) => {
  stock.set(update.productId, update);
  changed();
});
socket.on('viewers:update', ({ productId, count }) => {
  viewerCounts.set(productId, count);
  changed();
});

/** A cached product from the API plus its live stock; available is undefined until that arrives. */
export function mergeLive(product, update) {
  if (!update) return product;
  const sale = product.flashSale;
  return {
    ...product,
    available: update.available,
    flashSale: sale && update.flashSale ? { ...sale, remaining: update.flashSale.remaining } : null,
  };
}
