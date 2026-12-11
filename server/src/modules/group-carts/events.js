import { emitAfterCommit } from '../../sockets/emitter.js';
import { groupRoom, userRoom } from '../../sockets/rooms.js';
import * as repo from './repo.js';

/** Counts the change and tells the group once it is committed. alsoUsers are told even if not on the page. */
export async function announce(client, groupId, event, payload = {}, alsoUsers = []) {
  const version = await repo.bumpVersion(client, groupId);
  emitAfterCommit(event, [groupRoom(groupId), ...alsoUsers.map(userRoom)], { groupId, version, ...payload });
}
