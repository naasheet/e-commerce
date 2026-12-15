// One socket for the whole app and what the page wants to watch. Stock values live in the
// query cache (keys.stock(id)); viewer counts stay here, as only the socket knows them.
import { io } from 'socket.io-client';
import { apiFetch } from '../../api/client.js';
import { keys } from '../../api/keys.js';
import { queryClient } from '../../api/queryClient.js';

const MAX_WATCHED = 60;
const HEARTBEAT_MS = 25_000; // the server counts a viewer seen in the last 60 s

// WebSocket only: any API instance can take the connection, so no sticky sessions.
export const socket = io({ autoConnect: false, withCredentials: true, transports: ['websocket'] });

const watchers = new Map(); // productId -> how many components want it
const viewers = new Map(); // productId -> how many components show its product page
const viewerCounts = new Map();
const listeners = new Set();
let socketDown = false; // true after a failed connect or a disconnect, until connected again
let watched = new Set(); // what the server has been told
let viewed = null;
let timer = null;

function changed() {
  for (const listener of listeners) listener();
}

export const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const isSocketDown = () => socketDown;
export const getViewerCount = (productId) => viewerCounts.get(productId) ?? 0;

/** Tells the server the difference between what it knows and what is wanted now. */
function sync() {
  timer = null;
  if (!socket.connected) return; // everything is sent again on connect
  const wanted = new Set([...watchers.keys()].slice(0, MAX_WATCHED));
  // Also asks again for watched ids whose value was dropped from the cache (a card unmounted
  // while the product page took over): the server answers every watch with current values.
  const add = [...wanted].filter((id) => !watched.has(id) || queryClient.getQueryData(keys.stock(id)) === undefined);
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

function hold(map, ids, forget = new Map()) {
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

let batch = null; // productId -> { resolve, reject }

async function fetchBatch() {
  const waiting = batch;
  batch = null;
  const ids = [...waiting.keys()];
  for (let i = 0; i < ids.length; i += MAX_WATCHED) {
    const chunk = ids.slice(i, i + MAX_WATCHED);
    try {
      const { stock: rows } = await apiFetch(`/stock?ids=${chunk.join(',')}`);
      const byId = new Map(rows.map((row) => [row.productId, row]));
      for (const id of chunk) waiting.get(id).resolve(byId.get(id) ?? null);
    } catch (error) {
      for (const id of chunk) waiting.get(id).reject(error);
    }
  }
}

/**
 * Stock over HTTP, for when the socket is down. Calls within 50 ms share one request.
 * While the socket is up it sends the current values on watch, so no request is made.
 */
export function loadStock(productId) {
  if (!batch) {
    batch = new Map();
    setTimeout(fetchBatch, 50);
  }
  return new Promise((resolve, reject) => batch.set(productId, { resolve, reject }));
}

export const watch = (ids) => hold(watchers, ids);
export const view = (id) => hold(viewers, [id], viewerCounts);

// Keeps this tab counted among the product's viewers.
setInterval(() => {
  if (socket.connected && viewed) socket.emit('product:heartbeat', {});
}, HEARTBEAT_MS);

socket.on('connect', () => {
  socketDown = false;
  watched = new Set();
  viewed = null;
  sync();
});
socket.on('disconnect', () => {
  socketDown = true;
  viewerCounts.clear();
  changed();
});
socket.on('connect_error', () => {
  socketDown = true;
  changed();
});
socket.on('stock:update', (update) => queryClient.setQueryData(keys.stock(update.productId), update));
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
