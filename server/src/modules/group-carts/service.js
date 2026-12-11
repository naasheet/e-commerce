import { randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { pool, withTransaction } from '../../db/pool.js';
import { leaveRoom } from '../../sockets/emitter.js';
import { groupRoom } from '../../sockets/rooms.js';
import { AppError } from '../../utils/AppError.js';
import * as cartRepo from '../cart/repo.js';
import * as inventory from '../inventory/service.js';
import { splitBySeller } from '../orders/commission.js';
import * as orderRepo from '../orders/repo.js';
import { gateway } from '../payments/gateway.js';
import * as paymentRepo from '../payments/repo.js';
import { announce } from './events.js';
import * as repo from './repo.js';
import { computeShares } from './shares.js';

export const MAX_QTY = 20;
const MAX_ITEMS = 50;
/** Holds outlive the deadline a little, so the deadline job is what releases them. */
const HOLD_GRACE_SECONDS = 5 * 60;

const newToken = () => randomBytes(32).toString('base64url');
const forbidden = (message) => new AppError(403, 'FORBIDDEN', message);
const conflict = (code, message) => new AppError(409, code, message);
/** A group you are not in looks the same as one that does not exist. */
const notFound = () => new AppError(404, 'GROUP_NOT_FOUND', 'Group cart not found');

/** Runs work with the group row locked, for a member (or only the owner). */
function asMember(groupId, user, work, { owner = false } = {}) {
  return withTransaction(async (client) => {
    const group = await repo.findById(client, groupId, { lock: true });
    if (!group || !(await repo.isMember(client, groupId, user.id))) throw notFound();
    if (owner && group.ownerId !== user.id) throw forbidden('Only the owner can do this');
    return work(client, group);
  });
}

const asOwner = (groupId, user, work) => asMember(groupId, user, work, { owner: true });

const requireStatus = (group, allowed, message) => {
  if (!allowed.includes(group.status)) throw conflict('INVALID_GROUP_STATUS', message);
};
const requireOpen = (group) => requireStatus(group, ['open'], 'The cart is locked, so items cannot be changed');

async function view(db, groupId, user) {
  const group = await repo.findById(db, groupId);
  const members = await repo.listMembers(db, groupId);
  const items = await repo.listItems(db, groupId);
  const subtotals = computeShares({ items, splitMode: 'split_by_items', ownerId: group.ownerId });
  const owed = computeShares({ items, splitMode: group.splitMode, ownerId: group.ownerId });
  const payments = group.orderId ? await paymentRepo.listByOrder(db, group.orderId) : [];

  return {
    ...group,
    you: user.id,
    totalPaise: items.reduce((sum, i) => sum + i.qty * i.unitPricePaise, 0),
    items: items.map(({ sellerId: _s, commissionBps: _c, ...item }) => item),
    members: members.map((member) => ({
      ...member,
      subtotalPaise: subtotals.get(member.userId) ?? 0,
      duePaise: owed.get(member.userId) ?? 0,
      // Only meaningful once checkout has started.
      paymentStatus:
        group.orderId && owed.has(member.userId)
          ? (payments.find((p) => p.payerUserId === member.userId)?.status ?? 'created')
          : null,
    })),
  };
}

export async function get(groupId, user) {
  if (!(await repo.isMember(pool, groupId, user.id))) throw notFound();
  return view(pool, groupId, user);
}

export const listMine = (user) => repo.listForUser(pool, user.id);

export function create({ user, name, splitMode, maxMembers }) {
  return withTransaction(async (client) => {
    const group = await repo.insert(client, { ownerId: user.id, name, splitMode, maxMembers, inviteToken: newToken() });
    await repo.addMember(client, group.id, user.id, 'owner');
    return view(client, group.id, user);
  });
}

export function join({ user, token }) {
  return withTransaction(async (client) => {
    const group = await repo.findByToken(client, token);
    if (!group) throw new AppError(404, 'INVITE_NOT_FOUND', 'This invite link is not valid any more');
    if (!(await repo.isMember(client, group.id, user.id))) {
      requireStatus(group, ['open', 'locked'], 'This group is no longer taking new members');
      const members = await repo.listMembers(client, group.id);
      if (members.length >= group.maxMembers) throw conflict('GROUP_FULL', 'This group is full');
      await repo.addMember(client, group.id, user.id);
      await announce(client, group.id, 'group:member_joined', { userId: user.id, name: user.name });
    }
    return view(client, group.id, user);
  });
}

export const updateSettings = ({ user, groupId, changes }) =>
  asOwner(groupId, user, async (client, group) => {
    requireStatus(group, ['open', 'locked'], 'Settings cannot change after checkout has started');
    const members = await repo.listMembers(client, groupId);
    if (changes.maxMembers < members.length) throw conflict('TOO_MANY_MEMBERS', 'More people have already joined');
    await repo.update(client, groupId, changes);
    await announce(client, groupId, 'group:updated');
    return view(client, groupId, user);
  });

export const regenerateInvite = ({ user, groupId }) =>
  asOwner(groupId, user, async (client) => {
    await repo.update(client, groupId, { inviteToken: newToken() });
    await announce(client, groupId, 'group:updated');
    return view(client, groupId, user);
  });

/** The owner removes someone, or a member leaves. Their items go with them. */
export const removeMember = ({ user, groupId, userId }) =>
  asMember(groupId, user, async (client, group) => {
    if (userId !== user.id && group.ownerId !== user.id) throw forbidden('Only the owner can remove members');
    if (userId === group.ownerId) throw conflict('OWNER_CANNOT_LEAVE', 'The owner cannot leave the group');
    requireStatus(group, ['open', 'locked'], 'Nobody can leave once payment has started');
    const members = await repo.listMembers(client, groupId);
    if (!(await repo.removeMember(client, groupId, userId))) throw new AppError(404, 'NOT_A_MEMBER', 'Not a member');
    const name = members.find((m) => m.userId === userId).name;
    await announce(client, groupId, 'group:member_left', { userId, name }, [userId]);
    leaveRoom(userId, groupRoom(groupId));
  });

export const addItem = ({ user, groupId, productId, qty }) =>
  asMember(groupId, user, async (client, group) => {
    requireOpen(group);
    const [product] = await cartRepo.findProducts(client, [productId]);
    if (!product?.sellable) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'This product is not available');
    if (product.available <= 0) throw conflict('OUT_OF_STOCK', 'This product is out of stock');
    if ((await repo.listItems(client, groupId)).length >= MAX_ITEMS) {
      throw conflict('CART_FULL', `A group cart holds at most ${MAX_ITEMS} lines`);
    }
    const itemId = await repo.upsertItem(client, { groupId, productId, userId: user.id, qty, max: MAX_QTY });
    await announce(client, groupId, 'group:item_added', { itemId, userId: user.id, by: user.name, title: product.title });
    return view(client, groupId, user);
  });

/** Members change only what they added; the owner can change anything. */
function changeItem({ user, groupId, itemId, event, change }) {
  return asMember(groupId, user, async (client, group) => {
    requireOpen(group);
    const item = await repo.findItem(client, groupId, itemId);
    if (!item) throw new AppError(404, 'ITEM_NOT_FOUND', 'That item is not in this cart');
    if (item.addedBy !== user.id && group.ownerId !== user.id) throw forbidden('You can only change items you added');
    await change(client);
    await announce(client, groupId, event, { itemId, userId: user.id, by: user.name, title: item.title });
    return view(client, groupId, user);
  });
}

export const updateItem = ({ user, groupId, itemId, qty }) =>
  changeItem({ user, groupId, itemId, event: 'group:item_updated', change: (db) => repo.setItemQty(db, itemId, qty) });

export const removeItem = ({ user, groupId, itemId }) =>
  changeItem({ user, groupId, itemId, event: 'group:item_removed', change: (db) => repo.deleteItem(db, itemId) });

export const lock = ({ user, groupId }) =>
  asOwner(groupId, user, async (client, group) => {
    requireStatus(group, ['open'], 'The cart is not open');
    if (!(await repo.listItems(client, groupId)).length) throw conflict('CART_EMPTY', 'Add something first');
    await repo.update(client, groupId, { status: 'locked' });
    await announce(client, groupId, 'group:locked');
    return view(client, groupId, user);
  });

export const unlock = ({ user, groupId }) =>
  asOwner(groupId, user, async (client, group) => {
    requireStatus(group, ['locked'], 'The cart can only be unlocked before checkout starts');
    await repo.update(client, groupId, { status: 'open' });
    await announce(client, groupId, 'group:unlocked');
    return view(client, groupId, user);
  });

/** Holds everything, creates the one order, and starts the payment deadline. */
function openOrder({ user, groupId, shippingAddress }) {
  return asOwner(groupId, user, async (client, group) => {
    requireStatus(group, ['locked'], 'Lock the cart before checking out');
    const items = await repo.listItems(client, groupId);
    if (!items.length) throw conflict('CART_EMPTY', 'Add something first');

    // Throws with the list of shortages, and holds nothing, if anything is unavailable.
    const reservations = await inventory.reserve(
      items.map(({ productId, qty }) => ({ productId, qty })),
      { userId: user.id, source: 'group_cart', groupCartId: groupId },
      client,
    );

    // One order line per product, whoever added it. Prices are read after the stock is locked.
    const lines = [];
    for (const item of await repo.listItems(client, groupId)) {
      const line = lines.find((l) => l.productId === item.productId);
      if (line) line.qty += item.qty;
      else lines.push({ ...item, flashSaleId: null });
    }
    const sellers = splitBySeller(lines);
    const order = await orderRepo.insertOrder(client, {
      userId: user.id,
      totalPaise: sellers.reduce((sum, s) => sum + s.subtotalPaise, 0),
      shippingAddress,
      groupCartId: groupId,
    });
    for (const line of lines) await orderRepo.insertItem(client, order.id, line);
    for (const seller of sellers) await orderRepo.insertSellerOrder(client, order.id, seller);
    await orderRepo.insertEvent(client, { orderId: order.id, status: order.status, actorId: user.id, note: 'Group checkout' });

    const holdSeconds = env.GROUP_PAYMENT_SECONDS + HOLD_GRACE_SECONDS;
    await inventory.linkToOrder(reservations.map((r) => r.id), order.id, holdSeconds, client);
    await repo.startPayment(client, groupId, order.id, env.GROUP_PAYMENT_SECONDS);
    await announce(client, groupId, 'group:checkout_started');
  });
}

/** The Razorpay order for one person's share, created once. */
function ensureShare(groupId, userId) {
  return withTransaction(async (client) => {
    const group = await repo.findById(client, groupId, { lock: true });
    if (group.status !== 'awaiting_payments' || group.secondsRemaining <= 0) {
      throw conflict('PAYMENT_CLOSED', 'This group is not taking payments');
    }
    const items = await repo.listItems(client, groupId);
    const amountPaise = computeShares({ items, splitMode: group.splitMode, ownerId: group.ownerId }).get(userId);
    if (!amountPaise) throw conflict('NOTHING_TO_PAY', 'You have nothing to pay in this group');

    const existing = (await paymentRepo.listByOrder(client, group.orderId)).find((p) => p.payerUserId === userId);
    if (existing) return { group, payment: existing };
    // Razorpay receipts are limited to 40 characters.
    const receipt = `${group.orderId.slice(0, 27)}_${userId.slice(0, 8)}`;
    const created = await gateway.createOrder({ amountPaise, receipt });
    const payment = await paymentRepo.insert(client, {
      orderId: group.orderId,
      payerUserId: userId,
      razorpayOrderId: created.id,
      amountPaise,
      raw: created,
    });
    return { group, payment };
  });
}

export async function checkout({ user, groupId, shippingAddress }) {
  await openOrder({ user, groupId, shippingAddress });
  // Create everyone's Razorpay order now; any that fails is retried when that person pays.
  const state = await view(pool, groupId, user);
  for (const member of state.members.filter((m) => m.duePaise > 0)) {
    try {
      await ensureShare(groupId, member.userId);
    } catch (error) {
      console.error(`Could not prepare a payment share: ${error.message}`);
    }
  }
  return view(pool, groupId, user);
}

/** What the browser needs to open Razorpay for this person's share. */
export async function pay({ user, groupId }) {
  if (!(await repo.isMember(pool, groupId, user.id))) throw notFound();
  const { group, payment } = await ensureShare(groupId, user.id);
  if (payment.status === 'captured') throw conflict('ALREADY_PAID', 'You have already paid your share');
  return {
    keyId: env.RAZORPAY_KEY_ID,
    razorpayOrderId: payment.razorpayOrderId,
    amountPaise: payment.amountPaise,
    currency: 'INR',
    paymentWindowSeconds: group.secondsRemaining,
    prefill: { name: user.name, email: user.email, contact: user.phone ?? undefined },
  };
}
