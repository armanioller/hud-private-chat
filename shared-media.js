const formats = new Map([
  ['mp3', 'audio/mpeg'],
  ['ogg', 'audio/ogg'], ['oga', 'audio/ogg'], ['opus', 'audio/ogg'],
  ['wav', 'audio/wav'], ['m4a', 'audio/mp4'],
  ['mp4', 'video/mp4'], ['webm', 'video/webm'],
]);

export const streamFileAccept = [...new Set(formats.values()), ...Array.from(formats.keys(), (extension) => `.${extension}`)].join(',');

export function streamMime(filename) {
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1]?.toLowerCase();
  return formats.get(extension);
}

function hasSignature(bytes, offset, signature) {
  return Array.from(signature).every((character, index) => bytes[offset + index] === character.charCodeAt(0));
}

function matchesSignature(bytes, mime) {
  switch (mime) {
    case 'audio/mpeg': return hasSignature(bytes, 0, 'ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case 'audio/ogg': return hasSignature(bytes, 0, 'OggS');
    case 'audio/wav': return hasSignature(bytes, 0, 'RIFF') && hasSignature(bytes, 8, 'WAVE');
    case 'audio/mp4':
    case 'video/mp4': return hasSignature(bytes, 4, 'ftyp');
    case 'video/webm': return hasSignature(bytes, 0, '\x1a\x45\xdf\xa3') && String.fromCharCode(...bytes).includes('webm');
    default: return false;
  }
}

function cleanFileName(name) {
  return name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 100);
}

function waitForMedia(player, signal) {
  return new Promise((resolve, reject) => {
    const listeners = new AbortController();
    const finish = (error) => {
      clearTimeout(timer);
      listeners.abort();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error('Media decoding timed out')), 20_000);
    const options = { signal: listeners.signal };
    signal.addEventListener('abort', () => finish(signal.reason), options);
    player.addEventListener('loadeddata', () => finish(), options);
    player.addEventListener('error', () => finish(new Error('Media could not be decoded')), options);
  });
}

const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const signalLimit = 2048;

export function createSharedMedia({ panel, player, status, accept, decline, stop, t, onOffer, avatarLabel = (name) => name }) {
  let connected;
  let media;
  let feedback = '';

  function render() {
    const source = media?.type === 'source' ? media : undefined;
    const incoming = media?.type === 'incoming' ? media : undefined;
    let key = feedback;
    if (source) {
      if (!source.stream) key = 'sharedPreparing';
      else if (!source.ready.size) key = 'sharedWaiting';
      else key = player.paused ? 'sharedReady' : 'sharedPlaying';
    }
    if (incoming) key = incoming.phase;
    const opening = incoming?.phase === 'sharedOffer';
    panel.hidden = !key;
    status.textContent = opening
      ? t(key).replace('{name}', () => avatarLabel(incoming.name)).replace('{file}', () => incoming.filename)
      : t(key);
    player.hidden = !source?.stream && !incoming?.stream;
    player.controls = Boolean(source?.ready.size);
    player.dataset.kind = media?.kind ?? '';
    accept.hidden = !opening && !incoming?.needsPlay;
    accept.textContent = t(opening ? 'sharedAccept' : 'sharedPlay');
    decline.hidden = !opening;
    decline.textContent = t('sharedDecline');
    stop.hidden = Boolean(opening);
    stop.textContent = t('sharedStop');
  }

  function signal(context, peer, message) {
    return context.action.send(message, { target: peer });
  }

  function clear(next = '', notify = false) {
    const active = media;
    media = undefined;
    feedback = next;
    if (active) {
      clearTimeout(active.timeout);
      active.controller.abort();
      if (active.type === 'source') {
        if (active.stream) {
          active.context.room.removeStream(active.stream);
          active.stream.getTracks().forEach((track) => track.stop());
        }
        if (notify) for (const peer of active.offered) {
          void signal(active.context, peer, { type: 'stop', id: active.id }).catch(() => {});
        }
      } else if (notify) {
        const type = active.phase === 'sharedOffer' ? 'decline' : 'leave';
        void signal(active.context, active.peer, { type, id: active.id }).catch(() => {});
      }
      player.pause();
      player.srcObject = null;
      player.removeAttribute('src');
      player.load();
      if (active.url) URL.revokeObjectURL(active.url);
    }
    render();
  }

  function postOffer(source, peer) {
    if (source.offered.has(peer)) return;
    source.offered.add(peer);
    void signal(source.context, peer, {
      type: 'offer', id: source.id, kind: source.kind, name: source.context.name, filename: source.filename,
    }).catch(() => {
      source.offered.delete(peer);
      if (media === source && !source.offered.size) clear('sharedFailed');
    });
  }

  function removeViewer(source, peer) {
    source.offered.delete(peer);
    if (source.accepted.delete(peer)) source.context.room.removeStream(source.stream, { target: peer });
    source.ready.delete(peer);
    if (!source.ready.size) player.pause();
    render();
  }

  async function addViewer(source, peer) {
    if (!source.offered.has(peer) || source.accepted.has(peer) || !source.stream) return;
    source.accepted.add(peer);
    try {
      await source.context.room.addStream(source.stream, { target: peer, metadata: { id: source.id, kind: source.kind } });
      if (media !== source || !source.accepted.has(peer)) source.context.room.removeStream(source.stream, { target: peer });
    } catch {
      if (media !== source) return;
      removeViewer(source, peer);
      void signal(source.context, peer, { type: 'stop', id: source.id }).catch(() => {});
      if (!source.offered.size) clear('sharedFailed');
    }
  }

  function receiveSignal(context, value, { peerId }) {
    if (connected !== context || !value || typeof value.id !== 'string' || !idPattern.test(value.id)) return;
    if (value.type === 'offer') {
      if (!['audio', 'video'].includes(value.kind) || typeof value.name !== 'string' || !value.name.trim()
        || value.name.length > 63 || !context.isPeer(value.name) || typeof value.filename !== 'string'
        || value.filename.length > 100 || !cleanFileName(value.filename)) return;
      if (media) {
        if (media.type === 'incoming' && media.peer === peerId && media.id === value.id) return;
        void signal(context, peerId, { type: 'decline', id: value.id }).catch(() => {});
        return;
      }
      const incoming = {
        type: 'incoming', id: value.id, kind: value.kind, name: value.name, filename: cleanFileName(value.filename),
        peer: peerId, phase: 'sharedOffer', context, controller: new AbortController(),
      };
      incoming.timeout = setTimeout(() => { if (media === incoming) clear('', true); }, 90_000);
      media = incoming;
      feedback = '';
      render();
      onOffer?.();
      return;
    }
    if (media?.id !== value.id) return;
    if (media.type === 'incoming') {
      if (media.peer === peerId && value.type === 'stop') clear('sharedStopped');
      return;
    }
    if (value.type === 'accept') void addViewer(media, peerId);
    if (value.type === 'ready' && media.accepted.has(peerId)) {
      media.ready.add(peerId);
      render();
    }
    if ((value.type === 'decline' || value.type === 'leave') && media.offered.has(peerId)) {
      const source = media;
      removeViewer(source, peerId);
      if (!source.offered.size) clear('sharedStopped');
    }
  }

  function playIncoming(incoming) {
    void player.play().then(() => {
      if (media === incoming) {
        incoming.needsPlay = false;
        render();
      }
    }).catch(() => {
      if (media === incoming) {
        incoming.needsPlay = true;
        render();
      }
    });
  }

  function receiveStream(context, stream, { peerId, metadata }) {
    const incoming = media;
    if (connected !== context || incoming?.type !== 'incoming' || incoming.peer !== peerId
      || incoming.phase !== 'sharedConnecting' || incoming.id !== metadata?.id || incoming.kind !== metadata.kind) return;
    const hasVideo = stream.getVideoTracks().length > 0;
    if (hasVideo !== (incoming.kind === 'video') || (!hasVideo && !stream.getAudioTracks().length)) {
      clear('sharedFailed', true);
      return;
    }
    clearTimeout(incoming.timeout);
    incoming.stream = stream;
    incoming.phase = 'sharedReceiving';
    player.srcObject = stream;
    render();
    playIncoming(incoming);
    void signal(context, peerId, { type: 'ready', id: incoming.id }).catch(() => {
      if (media === incoming) clear('sharedFailed', true);
    });
  }

  function detach() {
    connected?.unsubscribe.forEach((unsubscribe) => unsubscribe());
    connected = undefined;
    clear();
  }

  function attach(room, { name, isPeer }) {
    detach();
    const action = room.makeAction('hud-live-v1');
    const context = { room, action, name, isPeer, unsubscribe: [] };
    connected = context;
    context.unsubscribe.push(
      action.onReceive(({ byteLength }) => connected === context && byteLength <= signalLimit),
      action.onMessage((value, peer) => receiveSignal(context, value, peer)),
      room.onPeerStream((stream, peer) => receiveStream(context, stream, peer)),
      room.onPeerJoin(({ peerId }) => { if (media?.type === 'source' && media.stream) postOffer(media, peerId); }),
      room.onPeerLeave(({ peerId }) => {
        if (media?.type === 'source' && media.offered.has(peerId)) {
          const source = media;
          removeViewer(source, peerId);
          if (!source.offered.size) clear('sharedStopped');
        } else if (media?.type === 'incoming' && media.peer === peerId) clear('sharedStopped');
      }),
    );
  }

  async function offer(file) {
    const context = connected;
    if (!context || typeof player.captureStream !== 'function' || !Object.keys(context.room.getPeers()).length) {
      if (!media) clear('sharedUnavailable');
      return false;
    }
    const mime = streamMime(file.name);
    const filename = cleanFileName(file.name);
    if (!mime || !filename || file.size < 4) {
      if (!media) clear('sharedInvalid');
      return false;
    }
    if (media) clear('', true);
    const source = {
      type: 'source', id: crypto.randomUUID(), kind: mime.split('/')[0], filename, context,
      controller: new AbortController(), offered: new Set(), accepted: new Set(), ready: new Set(),
    };
    media = source;
    feedback = '';
    render();
    try {
      const signature = new Uint8Array(await file.slice(0, 64).arrayBuffer());
      if (media !== source) return false;
      if (!matchesSignature(signature, mime)) {
        clear('sharedInvalid');
        return false;
      }
      if (!player.canPlayType(mime)) {
        clear('sharedUnavailable');
        return false;
      }
      source.url = URL.createObjectURL(file.slice(0, file.size, mime));
      const ready = waitForMedia(player, source.controller.signal);
      player.src = source.url;
      await ready;
      if (media !== source) return false;
      const stream = player.captureStream();
      source.stream = stream;
      const hasVideo = stream.getVideoTracks().length > 0;
      if (hasVideo !== (source.kind === 'video') || (!hasVideo && !stream.getAudioTracks().length)) {
        clear('sharedInvalid');
        return false;
      }
      const peers = Object.keys(context.room.getPeers());
      if (!peers.length) {
        clear('sharedUnavailable');
        return false;
      }
      for (const peer of peers) postOffer(source, peer);
      render();
      return true;
    } catch {
      if (media === source) clear('sharedFailed', true);
      return false;
    }
  }

  accept.addEventListener('click', () => {
    const incoming = media;
    if (incoming?.type !== 'incoming') return;
    if (incoming.phase === 'sharedReceiving') {
      if (incoming.needsPlay) playIncoming(incoming);
      return;
    }
    if (incoming.phase !== 'sharedOffer') return;
    clearTimeout(incoming.timeout);
    incoming.phase = 'sharedConnecting';
    incoming.timeout = setTimeout(() => { if (media === incoming) clear('sharedFailed', true); }, 30_000);
    render();
    void signal(incoming.context, incoming.peer, { type: 'accept', id: incoming.id }).catch(() => {
      if (media === incoming) clear('sharedFailed', true);
    });
  });
  decline.addEventListener('click', () => { if (media?.phase === 'sharedOffer') clear('', true); });
  stop.addEventListener('click', () => clear('', true));
  player.addEventListener('play', () => {
    if (media?.type === 'source' && !media.ready.size) player.pause();
    render();
  });
  player.addEventListener('pause', render);
  player.addEventListener('ended', () => {
    if (!media || media.type !== 'source') return;
    const source = media;
    source.timeout = setTimeout(() => { if (media === source) clear('sharedStopped', true); }, 500);
  });
  render();
  return { attach, detach, offer, render };
}
