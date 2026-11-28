import { normalizeMember } from './access.js?v=5';
import { newRoomKey, roomKeyPattern } from './theme.js?v=8';

function memberKey(value) {
  const normalized = normalizeMember(value);
  if (!normalized) throw new Error('Invalid avatar name');
  return normalized;
}

function directPaths(self, other) {
  const selfKey = memberKey(self);
  const otherKey = memberKey(other);
  if (selfKey === otherKey) throw new Error('Choose another avatar');

  const [first, second] = [selfKey, otherKey].sort();
  return {
    selfKey,
    otherKey,
    room: `directRooms/${first}/${second}`,
    ownContact: `directContacts/${selfKey}/${otherKey}`,
    otherContact: `directContacts/${otherKey}/${selfKey}`,
  };
}

export function watchDirectContacts(service, selfKey, onValue, onError) {
  return service.watch(`directContacts/${memberKey(selfKey)}`, (contacts) => onValue(contacts ?? {}), onError);
}

export function watchDirectRoom(service, selfKey, otherKey, onValue, onError) {
  return service.watch(directPaths(selfKey, otherKey).room, onValue, onError);
}

export async function inviteDirect(service, self, other) {
  const { selfKey, room, ownContact, otherContact } = directPaths(self, other);
  const current = await service.get(room);
  if (current && current.status !== 'declined') return current;

  const invite = { key: newRoomKey(), from: selfKey, status: 'pending' };
  try {
    await service.update({ [room]: invite, [ownContact]: true, [otherContact]: true });
    return invite;
  } catch (error) {
    // Both avatars can open the same conversation at once. Reuse the winning invitation.
    const winner = await service.get(room);
    if (winner && winner.status !== 'declined') return winner;
    throw error;
  }
}

export async function respondDirect(service, self, other, room, status) {
  const paths = directPaths(self, other);
  if (room?.status !== 'pending' || room.from !== paths.otherKey || !['accepted', 'declined'].includes(status)) {
    throw new Error('Invalid invitation response');
  }
  const response = { key: room.key, from: room.from, status };
  await service.set(paths.room, response);
  return response;
}

export async function directTransportKey(groupKey, privateKey) {
  if (!roomKeyPattern.test(groupKey) || !roomKeyPattern.test(privateKey)) {
    throw new Error('Invalid conversation key');
  }
  // A group key rotation also revokes transport credentials for old direct sessions.
  const input = new TextEncoder().encode(`hud-direct-v1:${groupKey}:${privateKey}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
