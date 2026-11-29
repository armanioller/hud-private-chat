import { normalizeMember } from './access.js?v=13';
import { newRoomKey, roomKeyPattern } from './theme.js?v=9';

const roomIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const roomTitleMaxLength = 48;

function failure(code) {
  return Object.assign(new Error(code), { code: `rooms/${code}` });
}

function memberKey(value) {
  const key = typeof value === 'string' ? normalizeMember(value) : '';
  if (!key) throw failure('invalid-avatar');
  return key;
}

function roomPath(id) {
  if (typeof id !== 'string' || !roomIdPattern.test(id)) throw failure('invalid-room');
  return `roomChats/${id}`;
}

function indexPath(member, id) {
  return `roomChatIndex/${member}/${id}`;
}

function memberStatus(members, member) {
  return members && Object.hasOwn(members, member) ? members[member] : undefined;
}

function validMeta(meta) {
  return meta && meta.closed !== true && typeof meta.title === 'string'
    && meta.title.trim() !== '' && meta.title.length <= roomTitleMaxLength
    && typeof meta.owner === 'string' && normalizeMember(meta.owner) === meta.owner;
}

function visible(entry) {
  return validMeta(entry?.meta) && (entry.status === 'accepted' || entry.status === 'pending');
}

export function createRoomChats(service, name, onChange) {
  const self = memberKey(name);
  const index = `roomChatIndex/${self}`;
  const entries = new Map();
  let selected;
  let active = null;
  let activeWatch;
  let indexLoaded = false;
  let error;
  let destroyed = false;
  let notifyQueued = false;

  function notify() {
    if (destroyed || notifyQueued) return;
    notifyQueued = true;
    queueMicrotask(() => {
      notifyQueued = false;
      if (destroyed) return;
      const rooms = new Map();
      let loading = !indexLoaded;
      for (const [id, entry] of entries) {
        if (entry.meta === undefined || entry.status === undefined) loading = true;
        if (visible(entry)) rooms.set(id, { id, title: entry.meta.title, owner: entry.meta.owner, status: entry.status });
      }
      onChange({ rooms, active, selected, loading, error });
    });
  }

  function stopActive() {
    const watching = activeWatch;
    activeWatch = undefined;
    active = null;
    watching?.stop?.();
  }

  function syncActive() {
    const entry = entries.get(selected);
    const target = visible(entry) && entry.status === 'accepted' ? selected : undefined;
    if (activeWatch?.id === target) return;
    stopActive();
    if (!target) return;

    const watching = { id: target };
    activeWatch = watching;
    watching.stop = service.watch(roomPath(target), (value) => {
      if (activeWatch !== watching || destroyed) return;
      active = validMeta(value?.meta) && typeof value.key === 'string' && roomKeyPattern.test(value.key)
        && memberStatus(value.members, self) === 'accepted'
        ? { id: target, title: value.meta.title, owner: value.meta.owner, key: value.key, members: value.members }
        : null;
      notify();
    }, () => {
      if (activeWatch !== watching || destroyed) return;
      active = null;
      notify();
    });
  }

  function unwatch(id, entry) {
    entries.delete(id);
    entry.stop.splice(0).forEach((stop) => stop());
  }

  function watchEntry(id) {
    const entry = { meta: undefined, status: undefined, stop: [] };
    entries.set(id, entry);
    const path = roomPath(id);
    const receive = (field) => (value) => {
      if (entries.get(id) !== entry || destroyed || entry.meta?.closed === true) return;
      entry[field] = value ?? null;
      if (entry.meta?.closed === true) {
        entry.status = null;
        entry.stop.splice(0).forEach((stop) => stop());
      }
      syncActive();
      notify();
    };
    const receiveMeta = receive('meta');
    const receiveStatus = receive('status');
    const stopMeta = service.watch(`${path}/meta`, receiveMeta, () => receiveMeta(null));
    if (entry.meta?.closed === true) stopMeta();
    else {
      entry.stop.push(stopMeta);
      entry.stop.push(service.watch(`${path}/members/${self}`, receiveStatus, () => receiveStatus(null)));
    }
  }

  const stopIndex = service.watch(index, (value) => {
    if (destroyed) return;
    indexLoaded = true;
    error = undefined;
    const ids = new Set(Object.entries(value ?? {})
      .filter(([id, enabled]) => enabled === true && roomIdPattern.test(id))
      .map(([id]) => id));
    for (const [id, entry] of entries) if (!ids.has(id)) unwatch(id, entry);
    for (const id of ids) if (!entries.has(id)) watchEntry(id);
    syncActive();
    notify();
  }, (reason) => {
    if (destroyed) return;
    indexLoaded = true;
    error = reason;
    for (const [id, entry] of entries) unwatch(id, entry);
    stopActive();
    notify();
  });
  notify();

  async function create(title, people = []) {
    const cleaned = typeof title === 'string' ? title.trim() : '';
    if (!cleaned || cleaned.length > roomTitleMaxLength) throw failure('invalid-title');
    const id = crypto.randomUUID();
    const members = Object.fromEntries([...people.map((person) => [memberKey(person), 'pending']), [self, 'accepted']]);
    const updates = { [roomPath(id)]: { meta: { title: cleaned, owner: self }, key: newRoomKey(), members } };
    for (const member of Object.keys(members)) updates[indexPath(member, id)] = true;
    await service.update(updates);
    return id;
  }

  async function invite(id, value) {
    const path = roomPath(id);
    const peer = memberKey(value);
    if (self === peer) throw failure('invalid-avatar');
    const room = await service.get(path);
    if (!validMeta(room?.meta) || room.meta.owner !== self) throw failure('room-changed');
    const status = memberStatus(room.members, peer);
    if (status === 'pending' || status === 'accepted') return status;
    await service.update({ [`${path}/members/${peer}`]: 'pending', [indexPath(peer, id)]: true });
    return 'pending';
  }

  async function respond(id, accept) {
    const path = `${roomPath(id)}/members/${self}`;
    const status = await service.get(path);
    if (accept && status === 'accepted') return;
    if (!accept && status == null) return;
    if (status !== 'pending') throw failure('room-changed');
    if (accept) await service.set(path, 'accepted');
    else await service.update({ [path]: null, [indexPath(self, id)]: null });
  }

  async function remove(id, value, expectedStatus) {
    const path = roomPath(id);
    const peer = memberKey(value);
    const room = await service.get(path);
    if (!validMeta(room?.meta) || room.meta.owner !== self || peer === self) throw failure('room-changed');
    const status = memberStatus(room.members, peer);
    if (status == null) return;
    if (expectedStatus && status !== expectedStatus) throw failure('room-changed');
    const updates = { [`${path}/members/${peer}`]: null, [indexPath(peer, id)]: null };
    if (status === 'accepted') updates[`${path}/key`] = newRoomKey();
    await service.update(updates);
  }

  async function leave(id) {
    const path = roomPath(id);
    const status = await service.get(`${path}/members/${self}`);
    if (status == null) return;
    if (status !== 'accepted') throw failure('room-changed');
    const meta = await service.get(`${path}/meta`);
    if (!validMeta(meta) || meta.owner === self) throw failure('room-changed');
    await service.update({ [`${path}/members/${self}`]: null, [indexPath(self, id)]: null, [`${path}/key`]: newRoomKey() });
  }

  async function close(id) {
    const path = roomPath(id);
    const meta = await service.get(`${path}/meta`);
    if (meta?.closed === true && meta.owner === self) return;
    if (!validMeta(meta) || meta.owner !== self) throw failure('room-changed');
    await service.update({ [`${path}/meta/closed`]: true, [`${path}/key`]: newRoomKey() });
  }

  return {
    create, invite, respond, remove, leave, close,
    watchActive(id) {
      if (id != null) roomPath(id);
      selected = id ?? undefined;
      syncActive();
      notify();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopIndex();
      for (const [id, entry] of entries) unwatch(id, entry);
      stopActive();
    },
  };
}
