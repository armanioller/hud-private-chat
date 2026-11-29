const strokeId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const inkColor = /^#[a-f0-9]{6}$/i;
const packetLimit = 10 * 1024;
const maxBatch = 32;
const snapshotBatch = 256;
const maxStrokePoints = 2048;
const maxHistoryPoints = 36_000;
const maxRecords = 256;
const maxOrder = 4_000_000_000;
const discoveryDelay = 1500;

function validName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 63 && name.trim() === name;
}

function validId(id) {
  return typeof id === 'string' && strokeId.test(id);
}

function validOrder(order) {
  return Number.isInteger(order) && order > 0 && order <= maxOrder;
}

function validBrush({ color, width, tool }) {
  return typeof color === 'string' && inkColor.test(color) && Number.isFinite(width)
    && width >= 0.002 && width <= 0.12 && (tool === 'pen' || tool === 'eraser');
}

function validPoints(points, limit) {
  return Array.isArray(points) && points.length > 0 && points.length <= limit
    && points.every((point) => Array.isArray(point) && point.length === 2
      && point.every((coordinate) => Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1));
}

function roundPoint(point) {
  return point.map((coordinate) => Math.round(coordinate * 10_000) / 10_000);
}

function paintOrder(a, b) {
  return a.order - b.order || (a.id < b.id ? -1 : Number(a.id > b.id));
}

export function createWhiteboardSession({ onChange = () => {}, onEnd = () => {} } = {}) {
  let connected;

  function notify() {
    const records = connected ? [...connected.records.values()].sort(paintOrder) : [];
    const strokes = records.filter((stroke) => !stroke.removed && stroke.contiguous > 0).map((stroke) => ({
      id: stroke.id, name: stroke.name, color: stroke.color, width: stroke.width, tool: stroke.tool,
      points: stroke.contiguous === stroke.points.length ? stroke.points : stroke.points.slice(0, stroke.contiguous),
    }));
    onChange({ strokes, canUndo: strokes.some(({ name }) => name === connected?.name) });
  }

  function trim(context) {
    if (context.records.size <= maxRecords && context.pointCount <= maxHistoryPoints) return;
    const oldestFirst = [...context.records.values()].sort(paintOrder);
    for (const stroke of oldestFirst) {
      if (context.records.size <= maxRecords && context.pointCount <= maxHistoryPoints) break;
      context.records.delete(stroke.id);
      context.pointCount -= stroke.points?.length ?? 0;
      context.floor = { id: stroke.id, order: stroke.order };
    }
  }

  function canRemember(context, { id, name, order }) {
    if (!validId(id) || !validOrder(order) || !validName(name) || (name !== context.name && !context.isPeer(name))) return false;
    if (context.floor && paintOrder({ id, order }, context.floor) <= 0) return false;
    const current = context.records.get(id);
    return !current || (current.name === name && current.order === order);
  }

  function addPoints(context, value, pointLimit, local = false) {
    const { id, name, order, offset, points, color, width, tool } = value;
    if (!canRemember(context, value) || !validBrush(value) || !validPoints(points, pointLimit)
      || !Number.isInteger(offset) || offset < 0 || offset + points.length > maxStrokePoints) return false;
    let stroke = context.records.get(id);
    if (stroke?.removed || (stroke && (stroke.color !== color || stroke.width !== width || stroke.tool !== tool))) return false;
    if (!stroke) {
      stroke = { id, name, order, color, width, tool, points: [], contiguous: 0, local };
      context.records.set(id, stroke);
    }
    const oldLength = stroke.points.length;
    const wasVisible = stroke.contiguous;
    for (let index = 0; index < points.length; index += 1) {
      // A late-join snapshot can overlap points that already arrived live.
      if (!stroke.points[offset + index]) stroke.points[offset + index] = roundPoint(points[index]);
    }
    while (stroke.points[stroke.contiguous]) stroke.contiguous += 1;
    context.pointCount += stroke.points.length - oldLength;
    context.order = Math.max(context.order, order);
    trim(context);
    if (oldLength !== stroke.points.length || stroke.contiguous !== wasVisible) notify();
    return context.records.has(id);
  }

  function removeStroke(context, value) {
    const { id, name, order } = value;
    if (!canRemember(context, value)) return false;
    const current = context.records.get(id);
    if (current?.removed) return false;
    context.pointCount -= current?.points.length ?? 0;
    context.records.set(id, { id, name, order, removed: true, local: current?.local });
    context.order = Math.max(context.order, order);
    trim(context);
    notify();
    return true;
  }

  function resetBoard(context, epoch) {
    context.epoch = epoch;
    context.records.clear();
    context.floor = undefined;
    context.pointCount = context.order = 0;
    onEnd();
    notify();
  }

  function closeBoard() {
    if (!connected) return;
    resetBoard(connected, connected.epoch + 1);
    broadcast(connected, { type: 'closed' });
  }

  function send(context, peerId, message) {
    return context.action.send({ epoch: context.epoch, ...message }, { target: peerId }).catch(() => {});
  }

  function canShare(context, peerId) {
    const name = context.peers.get(peerId);
    return connected === context && name && context.isPeer(name) && Object.hasOwn(context.room.getPeers(), peerId);
  }

  function broadcast(context, message) {
    for (const peerId of context.peers.keys()) {
      if (canShare(context, peerId)) void send(context, peerId, message);
    }
  }

  async function sendSnapshot(context, peerId) {
    const epoch = context.epoch;
    const records = [...context.records.values()].sort(paintOrder);
    for (const stroke of records) {
      if (!canShare(context, peerId)) return;
      if (stroke.name !== context.name && !context.isPeer(stroke.name)) continue;
      const { id, name, order, color, width, tool } = stroke;
      if (stroke.removed) {
        await send(context, peerId, { epoch, type: 'snapshotUndo', id, name, order });
      } else {
        const end = stroke.contiguous;
        for (let offset = 0; offset < end; offset += snapshotBatch) {
          if (!canShare(context, peerId)) return;
          const points = stroke.points.slice(offset, Math.min(end, offset + snapshotBatch));
          await send(context, peerId, { epoch, type: 'snapshotStroke', id, name, order, offset, points, color, width, tool });
        }
      }
    }
  }

  function cancelDiscovery(context, peerId) {
    clearTimeout(context.discovery.get(peerId));
    context.discovery.delete(peerId);
  }

  function discover(context, peerId, retries = 2) {
    if (connected !== context || context.peers.has(peerId)) return;
    cancelDiscovery(context, peerId);
    void send(context, peerId, { type: 'hello', name: context.name, reply: true });
    if (retries > 0) {
      context.discovery.set(peerId, setTimeout(() => discover(context, peerId, retries - 1), discoveryDelay));
    }
  }

  function receive(context, value, { peerId }) {
    if (connected !== context || !value || !Object.hasOwn(context.room.getPeers(), peerId)) return;
    if (!Number.isSafeInteger(value.epoch) || value.epoch < 0 || value.epoch > 1e12) return;
    if (value.type === 'hello') {
      const { name } = value;
      const known = context.peers.get(peerId);
      if (!validName(name) || name === context.name || !context.isPeer(name) || (known && known !== name)) return;
      context.peers.set(peerId, name);
      if (value.epoch > context.epoch) resetBoard(context, value.epoch);
      cancelDiscovery(context, peerId);
      if (value.reply === true) void send(context, peerId, { type: 'hello', name: context.name, reply: false });
      const lastSync = context.lastSync.get(peerId) ?? 0;
      if ((!known || value.reply === true) && Date.now() - lastSync >= discoveryDelay / 2) {
        context.lastSync.set(peerId, Date.now());
        void sendSnapshot(context, peerId);
      }
      return;
    }
    if (!canShare(context, peerId)) return;
    if (value.epoch < context.epoch) return;
    if (value.epoch > context.epoch) resetBoard(context, value.epoch);
    const author = context.peers.get(peerId);
    switch (value.type) {
      case 'stroke':
        addPoints(context, { ...value, name: author }, maxBatch);
        break;
      case 'undo':
        removeStroke(context, { ...value, name: author });
        break;
      case 'snapshotStroke':
        if (!context.records.get(value.id)?.local) addPoints(context, value, snapshotBatch);
        break;
      case 'snapshotUndo':
        if (!context.records.get(value.id)?.local) removeStroke(context, value);
        break;
    }
  }

  function detach() {
    const old = connected;
    connected = undefined;
    old?.unsubscribe.forEach((stop) => stop());
    old?.discovery.forEach((timer) => clearTimeout(timer));
    notify();
  }

  function attach(room, { name, isPeer }) {
    detach();
    if (!validName(name) || typeof isPeer !== 'function') return;
    const action = room.makeAction('hud-board-v2');
    const context = {
      room, action, name, isPeer, peers: new Map(), records: new Map(), discovery: new Map(), lastSync: new Map(),
      epoch: 0, pointCount: 0, order: 0, unsubscribe: [],
    };
    connected = context;
    context.unsubscribe.push(
      action.onReceive(({ byteLength }) => connected === context && byteLength <= packetLimit),
      action.onMessage((value, peer) => receive(context, value, peer)),
      room.onPeerJoin(({ peerId }) => discover(context, peerId)),
      room.onPeerLeave(({ peerId }) => {
        context.peers.delete(peerId);
        context.lastSync.delete(peerId);
        cancelDiscovery(context, peerId);
      }),
    );
    for (const peerId of Object.keys(room.getPeers())) discover(context, peerId);
  }

  function draw(value) {
    const context = connected;
    if (!context || !value || !validPoints(value.points, maxBatch)) return null;
    const current = value.id === undefined ? undefined : context.records.get(value.id);
    if (value.id !== undefined && (!current || current.removed || current.name !== context.name)) return null;
    const id = current?.id ?? crypto.randomUUID();
    const order = current?.order ?? Math.min(context.order + 1, maxOrder);
    const { color, tool, width } = current ?? value;
    const points = value.points.map(roundPoint);
    const next = { id, order, color, tool, width, points, offset: current?.contiguous ?? 0 };
    if (!addPoints(context, { ...next, name: context.name }, maxBatch, true)) return null;
    broadcast(context, { type: 'stroke', ...next });
    return id;
  }

  function undo() {
    const context = connected;
    if (!context) return false;
    const stroke = [...context.records.values()].filter((item) => !item.removed && item.name === context.name).sort(paintOrder).at(-1);
    if (!stroke) return false;
    const { id, order } = stroke;
    if (!removeStroke(context, { id, order, name: context.name })) return false;
    broadcast(context, { type: 'undo', id, order });
    return true;
  }

  return { attach, detach, draw, undo, closeBoard };
}
