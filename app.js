import { copy, languages } from './copy.js?v=8';
import { authorizeHud, isBrowserTestOwner, openFirebase } from './access.js?v=5';
import { renderTheme, roomKeyPattern } from './theme.js?v=8';

// Trystero uses this API when joining a room. Firestorm still ships CEF 118.
if (typeof Promise.withResolvers !== 'function') {
  Object.defineProperty(Promise, 'withResolvers', {
    configurable: true,
    writable: true,
    value: function withResolvers() {
      let resolve;
      let reject;
      const promise = new this((accept, decline) => {
        resolve = accept;
        reject = decline;
      });
      return { promise, resolve, reject };
    },
  });
}

const byId = (id) => document.getElementById(id);
const readLanguage = byId('language');
const writingLanguage = byId('writing-language');
const conversation = byId('conversation');
const emptyMessage = byId('empty');
const messageList = document.createElement('div');
messageList.className = 'conversation-messages';
messageList.append(emptyMessage);
conversation.classList.add('has-message-list');
conversation.append(messageList);
const messageInput = byId('message');
const sendButton = byId('send');
const attachmentButton = byId('attach');
const attachmentInput = byId('attachment');
const attachmentStatus = byId('attachment-status');
const pasteImage = byId('paste-image');
const attachmentPreview = byId('attachment-preview');
const attachmentPreviewImage = byId('attachment-preview-image');
const attachmentPreviewName = byId('attachment-preview-name');
const attachmentPreviewSend = byId('attachment-preview-send');
const attachmentPreviewRemove = byId('attachment-preview-remove');
const reconnect = byId('reconnect');
const helpOpen = byId('help-open');
const helpDialog = byId('help-dialog');
const browserTestExit = byId('browser-test-exit');
const embeddedViewer = /\b(?:SecondLife\/|Dullahan:)/i.test(navigator.userAgent);
const browserTest = !embeddedViewer && new URLSearchParams(location.search).get('teste') === '1';
const browserTestLogin = './admin/?teste=1';
let session;
let joinStatus = 'hudOnly';
let sendStatus = '';
let translator;
let firebase;
let unsubscribe;
let expiryTimer;
let accessAttempt = 0;
let pendingAuthorization = Promise.resolve();
let requestedRoom;
let pendingRoom = Promise.resolve();
const messages = [];
const imageLimit = 5 * 1024 ** 2;
const audioLimit = 20 * 1024 ** 2;
const attachmentHistoryLimit = 3 * audioLimit;
const mediaTypes = new Map([
  ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png'],
  ['gif', 'image/gif'], ['webp', 'image/webp'],
  ['mp3', 'audio/mpeg'], ['ogg', 'audio/ogg'], ['oga', 'audio/ogg'], ['opus', 'audio/ogg'],
  ['wav', 'audio/wav'], ['m4a', 'audio/mp4'],
]);
const clipboardTypes = new Map([
  ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'], ['image/gif', 'gif'],
]);
let attachmentStatusKey = '';
let attachmentProgress = 0;
let retainedAttachmentBytes = 0;
let viewedAttachment;
let activeAudio;
let pastedImage;
let followingLatest = true;
let lastAutoScrollTop;
const attachmentViewer = document.createElement('dialog');
const attachmentViewerImage = document.createElement('img');
const attachmentViewerClose = document.createElement('button');
attachmentViewer.className = 'attachment-viewer';
attachmentViewerClose.className = 'attachment-viewer-close';
attachmentViewerClose.type = 'button';
attachmentViewerClose.textContent = '×';
attachmentViewerClose.autofocus = true;
attachmentViewerClose.dataset.label = 'closeAttachment';
attachmentViewer.append(attachmentViewerClose, attachmentViewerImage);
document.querySelector('.hud').append(attachmentViewer);

function preference(value) {
  try {
    if (value === undefined) return localStorage.getItem('chat-hud.language');
    localStorage.setItem('chat-hud.language', value);
  } catch {
    // A viewer may disable local storage.
  }
}

const deviceLanguages = (navigator.languages?.length ? navigator.languages : [navigator.language])
  .map((language) => language?.toLowerCase().split('-')[0]);
readLanguage.value = [preference(), ...deviceLanguages].find((language) => languages.includes(language)) ?? 'en';
writingLanguage.value = readLanguage.value;

function t(key) {
  return copy[readLanguage.value]?.[key] ?? copy.en[key] ?? '';
}

function renderPresence() {
  if (!session) return;
  const total = Object.keys(session.room.getPeers()).length + 1;
  const key = session.networkIssue && total === 1 ? 'networkIssue' : total === 1 ? 'waiting' : 'online';
  byId('presence').textContent = t(key).replace('{count}', String(total));
  sendButton.disabled = total === 1 || session.sending;
  attachmentButton.disabled = total === 1 || Boolean(session.attachmentUpload);
  attachmentPreviewSend.disabled = attachmentButton.disabled;
}

function renderAttachmentStatus() {
  attachmentStatus.textContent = t(attachmentStatusKey).replace('{percent}', String(attachmentProgress));
}

function setAttachmentStatus(key, progress = 0) {
  if (key === attachmentStatusKey && progress === attachmentProgress) return;
  attachmentStatusKey = key;
  attachmentProgress = progress;
  renderAttachmentStatus();
}

function renderLanguage() {
  document.documentElement.lang = readLanguage.value === 'pt' ? 'pt-BR' : readLanguage.value;
  document.querySelectorAll('[data-text]').forEach((node) => { node.textContent = t(node.dataset.text); });
  document.querySelectorAll('[data-placeholder]').forEach((node) => { node.placeholder = t(node.dataset.placeholder); });
  document.querySelectorAll('[data-label]').forEach((node) => { node.setAttribute('aria-label', t(node.dataset.label)); });
  renderJoinStatus();
  byId('send-status').textContent = t(sendStatus);
  renderAttachmentStatus();
  renderPastedImage();
  renderPresence();
  messages.forEach(renderMessage);
}

function showStatus(status) {
  joinStatus = status;
  renderJoinStatus();
  reconnect.hidden = status !== 'joinFailed' || new URLSearchParams(location.hash.slice(1)).has('offline');
  byId('welcome').hidden = false;
  byId('chat').hidden = true;
}

function renderJoinStatus() {
  const title = browserTest ? 'browserTestTitle' : joinStatus === 'hudOnly' ? 'hudTitle' : 'connectionTitle';
  byId('welcome-title').textContent = t(title);
  byId('join-status').textContent = t(joinStatus);
}

function accessStatus(error, code) {
  if (error.code === 'hud/setup') return 'roomPending';
  if (error.code === 'auth/network-request-failed' || /offline|network/i.test(error.message)) return 'joinFailed';
  return code ? 'accessDenied' : 'accessExpired';
}

function queueRoom(next) {
  requestedRoom = next;
  pendingRoom = pendingRoom.then(syncRoom).catch((error) => {
    console.warn(error.message);
    showStatus(browserTest ? 'browserTestFailed' : 'joinFailed');
  });
}

async function syncRoom() {
  const next = requestedRoom;
  if (session?.key === next?.key && session?.name === next?.name) return;
  const old = session;
  session = undefined;
  sendButton.disabled = true;
  attachmentButton.disabled = true;
  messageInput.readOnly = false;
  if (old) {
    old.attachmentUpload?.abort();
    clearAttachments();
    clearPastedImage();
    setAttachmentStatus('');
    await old.room.leave().catch(console.warn);
  }
  if (!next || requestedRoom !== next) return;
  const rtc = await import('./vendor/rtc.js');
  if (requestedRoom !== next) return;
  const room = rtc.joinRoom({
    appId: 'sl-chat-hud-v2',
    password: next.key.slice(32),
    maxReceiveBytes: 2 * audioLimit,
  }, next.key.slice(0, 32));
  const channel = room.makeAction('hud-chat-v2');
  const attachmentChannel = room.makeAction('hud-media-v1', { kind: 'request' });
  const joined = { ...next, room, channel, attachmentChannel, networkIssue: false, sending: false };
  session = joined;
  channel.onReceive(({ byteLength }) => byteLength <= 4096);
  channel.onMessage((value) => {
    if (session === joined && validMessage(value)) addMessage(value, false);
  });
  attachmentChannel.onReceive(({ byteLength, kind, metadata }) => {
    if (session !== joined || requestedRoom?.key !== joined.key) return false;
    if (kind === 'response') return byteLength <= 16;
    return kind === 'request' && validAttachment(metadata, byteLength);
  });
  attachmentChannel.onRequest((bytes, { metadata }) => {
    if (session !== joined || requestedRoom?.key !== joined.key
      || !(bytes instanceof Uint8Array) || !validAttachment(metadata, bytes.byteLength)
      || !matchesMedia(bytes, metadata.mime)) return false;
    addAttachment(metadata, bytes, false);
    return true;
  });
  room.onPeerJoin(() => {
    joined.networkIssue = false;
    renderPresence();
  });
  room.onPeerLeave(renderPresence);
  room.onError(() => {
    if (session !== joined) return;
    joined.networkIssue = true;
    renderPresence();
  });
  byId('avatar-name').textContent = next.name;
  byId('welcome').hidden = true;
  byId('chat').hidden = false;
  renderPresence();
}

function stopAccess(status) {
  unsubscribe?.();
  unsubscribe = undefined;
  clearTimeout(expiryTimer);
  queueRoom(undefined);
  attachmentButton.disabled = true;
  session?.attachmentUpload?.abort();
  clearAttachments();
  clearPastedImage();
  setAttachmentStatus('');
  messageList.replaceChildren(emptyMessage);
  emptyMessage.hidden = false;
  messages.length = 0;
  followingLatest = true;
  messageInput.value = '';
  sendStatus = '';
  byId('send-status').textContent = '';
  showStatus(status);
}

function applyRoom(config, name) {
  if (!config || !roomKeyPattern.test(config.key)) {
    queueRoom(undefined);
    showStatus('roomPending');
    return;
  }
  renderTheme(config.theme);
  queueRoom({ key: config.key, name });
}

async function connectBrowserTest() {
  showStatus('browserTestChecking');
  if (!window.isSecureContext || typeof RTCPeerConnection !== 'function') return stopAccess('unsupported');
  try {
    const service = await openFirebase('hud-admin');
    const owner = service.auth.currentUser;
    if (!await isBrowserTestOwner(owner)) {
      location.replace(browserTestLogin);
      return;
    }

    let approved = false;
    const stopAuth = service.onAuthChanged((user) => {
      if (user?.uid === owner.uid) return;
      approved = false;
      stopRole();
      stopAuth();
      stopAccess('browserTestChecking');
      location.replace(browserTestLogin);
    });
    const stopRole = service.watch(`admins/${owner.uid}`, (allowed) => {
      approved = allowed === true;
      if (!approved) {
        stopAccess('browserTestDenied');
        return;
      }
      unsubscribe ??= service.watch('room', (config) => {
        if (approved) applyRoom(config, 'armani.oller');
      }, () => stopAccess('browserTestFailed'));
    }, () => {
      approved = false;
      stopAccess('browserTestFailed');
    });

    browserTestExit.hidden = false;
    browserTestExit.addEventListener('click', async () => {
      browserTestExit.disabled = true;
      try {
        await service.signOut();
      } catch {
        sendStatus = 'browserTestExitFailed';
        byId('send-status').textContent = t(sendStatus);
        browserTestExit.disabled = false;
      }
    });
  } catch {
    stopAccess('browserTestFailed');
  }
}

async function connectHud() {
  const attempt = ++accessAttempt;
  // Firestorm's CEF plugin can expose the Dullahan marker on its own.
  // A recognised browser still needs the grant issued by the attached script.
  if (!embeddedViewer) return stopAccess('hudOnly');
  if (!window.isSecureContext || typeof RTCPeerConnection !== 'function') return stopAccess('unsupported');
  const accessHash = location.hash;
  const params = new URLSearchParams(accessHash.slice(1));
  if (params.has('denied')) return stopAccess('notApproved');
  if (params.has('offline')) return stopAccess('joinFailed');
  const code = params.get('hud');
  if (!session) showStatus('joining');
  try {
    const authorization = pendingAuthorization.then(async () => {
      if (attempt !== accessAttempt) return;
      firebase ??= openFirebase('hud-player').catch((error) => {
        firebase = undefined;
        throw error;
      });
      const service = await firebase;
      const identity = await authorizeHud(service, code);
      return { service, identity };
    });
    pendingAuthorization = authorization.catch(() => {});
    const authorized = await authorization;
    if (attempt !== accessAttempt) return;
    const { service, identity } = authorized;
    unsubscribe?.();
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => stopAccess('accessExpired'), identity.expiresAt - Date.now());
    unsubscribe = service.watch('room', (config) => {
      if (attempt !== accessAttempt) return;
      if (code && location.hash === accessHash) history.replaceState(null, '', location.pathname + location.search);
      applyRoom(config, identity.name);
    }, () => {
      if (attempt === accessAttempt) stopAccess('notApproved');
    });
  } catch (error) {
    if (attempt !== accessAttempt) return;
    stopAccess(accessStatus(error, code));
  }
}

function validAuthor(name) {
  return typeof name === 'string' && name.trim().length > 0 && name.length <= 63;
}

function validMessage(value) {
  return value && validAuthor(value.name)
    && typeof value.text === 'string' && value.text.trim().length > 0 && value.text.length <= 500
    && languages.includes(value.language);
}

function filenameExtension(filename) {
  return filename.includes('.') ? filename.slice(filename.lastIndexOf('.') + 1).toLowerCase() : '';
}

function cleanFilename(filename, extension) {
  const stem = filename.slice(0, -(extension.length + 1))
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '_')
    .trim().slice(0, 100).trim();
  return `${stem || 'media'}.${extension}`;
}

function validAttachment(metadata, byteLength) {
  if (!metadata || !validAuthor(metadata.name) || typeof metadata.filename !== 'string'
    || metadata.filename.length > 105 || !Number.isSafeInteger(byteLength)
    || byteLength < 1) return false;
  const extension = filenameExtension(metadata.filename);
  const mime = mediaTypes.get(extension);
  return mime && mime === metadata.mime && cleanFilename(metadata.filename, extension) === metadata.filename
    && byteLength <= (mime.startsWith('audio/') ? audioLimit : imageLimit);
}

function hasSignature(bytes, offset, signature) {
  for (let index = 0; index < signature.length; index++) {
    if (bytes[offset + index] !== signature.charCodeAt(index)) return false;
  }
  return true;
}

function matchesMedia(bytes, mime) {
  switch (mime) {
    case 'image/jpeg': return hasSignature(bytes, 0, '\xff\xd8\xff');
    case 'image/png': return hasSignature(bytes, 0, '\x89PNG\r\n\x1a\n');
    case 'image/gif': return hasSignature(bytes, 0, 'GIF87a') || hasSignature(bytes, 0, 'GIF89a');
    case 'image/webp': return hasSignature(bytes, 0, 'RIFF') && hasSignature(bytes, 8, 'WEBP');
    case 'audio/mpeg': return hasSignature(bytes, 0, 'ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case 'audio/ogg': return hasSignature(bytes, 0, 'OggS');
    case 'audio/wav': return hasSignature(bytes, 0, 'RIFF') && hasSignature(bytes, 8, 'WAVE');
    case 'audio/mp4': return hasSignature(bytes, 4, 'ftyp');
    default: return false;
  }
}

async function sendAttachment(file) {
  const active = session;
  if (!file || !active || attachmentButton.disabled) return;
  const extension = filenameExtension(file.name);
  const mime = mediaTypes.get(extension);
  if (!mime || file.size === 0) return setAttachmentStatus('attachmentInvalid');
  const isAudio = mime.startsWith('audio/');
  if (file.size > (isAudio ? audioLimit : imageLimit)) {
    return setAttachmentStatus(isAudio ? 'audioAttachmentTooLarge' : 'imageAttachmentTooLarge');
  }

  const metadata = { name: active.name, filename: cleanFilename(file.name, extension), mime };
  const controller = new AbortController();
  active.attachmentUpload = controller;
  renderPresence();
  setAttachmentStatus('attachmentSending');
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (session !== active || controller.signal.aborted) return;
    if (!matchesMedia(bytes, mime)) return setAttachmentStatus('attachmentInvalid');
    const targets = Object.keys(active.room.getPeers());
    if (!targets.length) return setAttachmentStatus('attachmentSendFailed');
    const progressByPeer = new Map(targets.map((peerId) => [peerId, 0]));
    const results = await active.attachmentChannel.requestMany(bytes, {
      targets, metadata, signal: controller.signal, timeoutMs: isAudio ? 180000 : 60000,
      onProgress: (progress, { peerId }) => {
        if (session !== active || controller.signal.aborted || !progressByPeer.has(peerId)) return;
        progressByPeer.set(peerId, progress);
        const completed = Array.from(progressByPeer.values()).reduce((sum, value) => sum + value, 0);
        setAttachmentStatus('attachmentSending', Math.min(99, Math.floor(100 * completed / targets.length)));
      },
    });
    if (session !== active || controller.signal.aborted) return;
    const delivered = results.filter((result) => result.status === 'fulfilled' && result.value === true).length;
    if (!delivered) return setAttachmentStatus('attachmentSendFailed');
    addAttachment(metadata, bytes, true);
    setAttachmentStatus(delivered < targets.length ? 'attachmentPartial' : '');
    return true;
  } catch {
    if (session === active && !controller.signal.aborted) setAttachmentStatus('attachmentSendFailed');
  } finally {
    if (session === active) {
      active.attachmentUpload = undefined;
      renderPresence();
    }
  }
}

function renderPastedImage() {
  attachmentPreview.hidden = !pastedImage;
  if (!pastedImage) return;
  attachmentPreviewImage.alt = t('pastedImage');
  attachmentPreviewName.textContent = pastedImage.file.name;
}

function clearPastedImage() {
  if (!pastedImage) return;
  URL.revokeObjectURL(pastedImage.url);
  pastedImage = undefined;
  attachmentPreviewImage.removeAttribute('src');
  attachmentPreviewImage.hidden = true;
  renderPastedImage();
}

function stagePastedImage(blob, mime = blob.type) {
  const extension = clipboardTypes.get(mime);
  if (!extension || blob.size === 0) return setAttachmentStatus('attachmentInvalid');
  if (blob.size > imageLimit) return setAttachmentStatus('imageAttachmentTooLarge');
  const name = blob instanceof File && mediaTypes.get(filenameExtension(blob.name)) === mime
    ? cleanFilename(blob.name, filenameExtension(blob.name)) : `image.${extension}`;
  clearPastedImage();
  const file = new File([blob], name, { type: mime });
  pastedImage = { file, url: URL.createObjectURL(file) };
  attachmentPreviewImage.src = pastedImage.url;
  attachmentPreviewImage.hidden = false;
  setAttachmentStatus('attachmentReady');
  renderPastedImage();
}

function handlePastedImage(event) {
  if (!session || helpDialog.open || attachmentViewer.open) return;
  const clipboard = event.clipboardData;
  if (!clipboard) return;
  const item = Array.from(clipboard.items).find((entry) => entry.kind === 'file' && clipboardTypes.has(entry.type));
  const image = item?.getAsFile() ?? Array.from(clipboard.files).find((file) => clipboardTypes.has(file.type));
  if (!image) return;
  event.preventDefault();
  stagePastedImage(image, item?.type || image.type);
}

async function readClipboardImage() {
  const active = session;
  if (!active || pasteImage.disabled) return;
  pasteImage.disabled = true;
  try {
    const items = await navigator.clipboard.read();
    if (session !== active) return;
    for (const item of items) {
      const mime = item.types.find((type) => clipboardTypes.has(type));
      if (!mime) continue;
      const blob = await item.getType(mime);
      if (session === active) stagePastedImage(blob, mime);
      return;
    }
    setAttachmentStatus('pasteImageEmpty');
  } catch {
    if (session === active) setAttachmentStatus('pasteImageUnavailable');
  } finally {
    pasteImage.disabled = false;
  }
}

async function sendMessage(event) {
  event.preventDefault();
  const active = session;
  const text = messageInput.value.trim();
  if (!active || sendButton.disabled || !text) return;
  const value = { name: active.name, text, language: writingLanguage.value };
  sendStatus = '';
  byId('send-status').textContent = '';
  active.sending = true;
  messageInput.readOnly = true;
  renderPresence();
  try {
    await active.channel.send(value);
    if (session !== active) return;
    messageInput.value = '';
    addMessage(value, true);
  } catch (error) {
    console.warn(error);
    if (session !== active) return;
    sendStatus = 'sendFailed';
    byId('send-status').textContent = t(sendStatus);
  } finally {
    if (session === active) {
      active.sending = false;
      messageInput.readOnly = false;
      renderPresence();
      messageInput.focus();
    }
  }
}

function addMessage(value, own) {
  const element = createMessageElement(value.name, own);
  const body = document.createElement('p');
  const note = document.createElement('small');
  const toggle = document.createElement('button');
  body.className = 'message-body';
  body.dir = 'auto';
  note.className = 'translation-note';
  toggle.className = 'translation-button';
  toggle.type = 'button';
  const message = { ...value, element, body, note, toggle, results: new Map(), showOriginal: false };
  toggle.addEventListener('click', () => {
    const result = message.results.get(readLanguage.value);
    if (result?.state === 'failed') message.results.delete(readLanguage.value);
    else message.showOriginal = !message.showOriginal;
    renderMessage(message);
  });
  element.append(body, note, toggle);
  appendMessage(message);
}

function createMessageElement(name, own) {
  const element = document.createElement('article');
  const header = document.createElement('p');
  element.className = own ? 'message own' : 'message';
  header.className = 'message-meta';
  header.textContent = name;
  element.append(header);
  return element;
}

function addAttachment({ name, filename, mime }, bytes, own) {
  const element = createMessageElement(name, own);
  element.classList.add('attachment');
  const content = document.createElement('div');
  const download = document.createElement('a');
  const isImage = mime.startsWith('image/');
  const preview = document.createElement(isImage ? 'img' : 'audio');
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const attachment = { isImage, preview, url, download, byteLength: bytes.byteLength };
  const message = { element, attachment };
  content.className = 'message-attachment';
  if (isImage) {
    const enlarge = document.createElement('button');
    enlarge.type = 'button';
    enlarge.className = 'attachment-image-link';
    preview.loading = 'lazy';
    preview.decoding = 'async';
    enlarge.append(preview);
    enlarge.addEventListener('click', () => {
      viewedAttachment = message;
      attachmentViewerImage.src = url;
      attachmentViewerImage.alt = t('imageAttachment');
      attachmentViewer.setAttribute('aria-label', attachmentViewerImage.alt);
      attachmentViewer.showModal();
    });
    content.append(enlarge);
  } else {
    preview.hidden = true;
    preview.preload = 'metadata';
    content.append(preview, createAudioPlayer(attachment, filename));
  }
  preview.src = url;
  download.className = 'attachment-download';
  download.href = url;
  download.download = filename;
  download.title = filename;
  // Shared Media prims decline browser file-download requests.
  download.hidden = embeddedViewer;
  content.append(download);
  element.append(content);
  retainedAttachmentBytes += attachment.byteLength;
  appendMessage(message);
}

function formatAudioTime(seconds) {
  const elapsed = Math.max(0, Math.floor(seconds));
  return `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
}

function createAudioPlayer(attachment, filename) {
  const audio = attachment.preview;
  const group = document.createElement('div');
  const toggle = document.createElement('button');
  const track = document.createElement('div');
  const title = document.createElement('span');
  const seek = document.createElement('input');
  const times = document.createElement('span');
  const status = document.createElement('span');
  group.className = 'audio-player';
  group.setAttribute('role', 'group');
  toggle.className = 'audio-toggle';
  toggle.type = 'button';
  track.className = 'audio-track';
  title.className = 'audio-title';
  title.textContent = filename;
  seek.className = 'audio-seek';
  seek.type = 'range';
  seek.min = '0';
  seek.step = '0.01';
  times.className = 'audio-times';
  status.className = 'audio-status';
  status.setAttribute('role', 'status');
  track.append(title, seek, times, status);
  group.append(toggle, track);
  let failed = false;

  function render() {
    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    const time = duration ? Math.min(audio.currentTime, duration) : 0;
    const playing = !audio.paused && !audio.ended;
    const statusKey = failed || audio.error ? 'audioError'
      : playing && audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA ? 'audioLoading' : '';
    group.setAttribute('aria-label', t('audioAttachment'));
    toggle.textContent = playing ? 'Ⅱ' : '▶';
    toggle.setAttribute('aria-label', t(playing ? 'audioPause' : 'audioPlay'));
    toggle.disabled = Boolean(audio.error);
    seek.max = String(duration || 1);
    seek.value = String(time);
    seek.disabled = !duration || Boolean(audio.error);
    seek.style.setProperty('--audio-progress', duration ? `${100 * time / duration}%` : '0%');
    seek.setAttribute('aria-label', t('audioSeek'));
    times.textContent = `${formatAudioTime(time)} / ${formatAudioTime(duration)}`;
    seek.setAttribute('aria-valuetext', times.textContent);
    const statusText = t(statusKey);
    if (status.textContent !== statusText) status.textContent = statusText;
    status.hidden = !statusKey;
  }

  toggle.addEventListener('click', async () => {
    if (!audio.paused && !audio.ended) {
      audio.pause();
      return;
    }
    activeAudio?.pause();
    activeAudio = audio;
    failed = false;
    try {
      await audio.play();
    } catch (error) {
      if (error.name !== 'AbortError') failed = true;
    }
    if (group.isConnected) render();
  });
  seek.addEventListener('input', () => {
    audio.currentTime = Number(seek.value);
    render();
  });
  for (const event of ['loadedmetadata', 'durationchange', 'timeupdate', 'play', 'playing', 'pause', 'ended', 'waiting', 'error']) {
    audio.addEventListener(event, render);
  }
  attachment.renderAudio = render;
  return group;
}

function appendMessage(message) {
  emptyMessage.hidden = true;
  messageList.append(message.element);
  messages.push(message);
  if (messages.length > 100) disposeMessage(messages.shift());
  while (retainedAttachmentBytes > attachmentHistoryLimit) {
    const index = messages.findIndex((entry) => entry.attachment);
    disposeMessage(messages.splice(index, 1)[0]);
  }
  renderMessage(message);
  followingLatest = true;
  scrollToLatest();
}

function disposeMessage(message) {
  const attachment = message.attachment;
  if (attachment) {
    if (viewedAttachment === message) attachmentViewer.close();
    if (!attachment.isImage) {
      if (activeAudio === attachment.preview) activeAudio = undefined;
      attachment.preview.pause();
      attachment.preview.removeAttribute('src');
      attachment.preview.load();
    }
    URL.revokeObjectURL(attachment.url);
    retainedAttachmentBytes -= attachment.byteLength;
  }
  message.element.remove();
}

function clearAttachments() {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index].attachment) disposeMessage(messages.splice(index, 1)[0]);
  }
  emptyMessage.hidden = messages.length > 0;
}

function scrollToLatest() {
  if (!followingLatest) return;
  conversation.scrollTop = conversation.scrollHeight;
  lastAutoScrollTop = conversation.scrollTop;
}

function renderMessage(message) {
  if (message.attachment) {
    const { isImage, preview, download } = message.attachment;
    if (isImage) preview.alt = t('imageAttachment');
    else message.attachment.renderAudio();
    download.textContent = t('downloadAttachment');
    return;
  }
  const target = readLanguage.value;
  const translate = message.language !== target;
  const result = translate && message.results.get(target);
  if (translate && !result) {
    const pending = { state: 'pending' };
    message.results.set(target, pending);
    void translateMessage(message, target, pending);
  }

  const translated = result?.state === 'ready';
  const failed = result?.state === 'failed';
  const showTranslation = translated && !message.showOriginal;
  message.body.textContent = showTranslation ? result.text : message.text;
  message.body.lang = showTranslation ? target : message.language;
  message.note.hidden = !translate || translated;
  message.note.textContent = failed ? t('translationFailed') : t('translating');
  message.toggle.hidden = !translated && !failed;
  message.toggle.textContent = t(failed ? 'retry' : showTranslation ? 'original' : 'translation');
}

async function translateMessage(message, target, pending) {
  try {
    if (!translator) {
      translator = import('./translation.js').then(({ createTranslator }) => createTranslator());
      translator.catch(() => { translator = undefined; });
    }
    const engine = await translator;
    if (!message.element.isConnected) return;
    pending.text = await engine.translate(message.text, message.language, target);
    pending.state = 'ready';
  } catch (error) {
    console.warn(error);
    pending.state = 'failed';
  }
  if (message.element.isConnected && target === readLanguage.value) {
    renderMessage(message);
    scrollToLatest();
  }
}

conversation.addEventListener('scroll', () => {
  const position = conversation.scrollTop;
  // Resize can increase the scrollable height before an automatic scroll event is delivered.
  if (followingLatest && position === lastAutoScrollTop) return;
  followingLatest = conversation.scrollHeight - conversation.clientHeight - position < 3;
});
const scrollObserver = new ResizeObserver(scrollToLatest);
scrollObserver.observe(conversation);
scrollObserver.observe(messageList);
readLanguage.addEventListener('change', () => {
  writingLanguage.value = readLanguage.value;
  preference(readLanguage.value);
  messages.forEach((message) => { message.showOriginal = false; });
  renderLanguage();
  scrollToLatest();
});
byId('compose').addEventListener('submit', sendMessage);
attachmentButton.addEventListener('click', () => attachmentInput.click());
attachmentInput.addEventListener('change', () => {
  const file = attachmentInput.files[0];
  attachmentInput.value = '';
  void sendAttachment(file);
});
document.addEventListener('paste', handlePastedImage);
if (typeof navigator.clipboard?.read === 'function') {
  pasteImage.hidden = false;
  pasteImage.addEventListener('click', () => { void readClipboardImage(); });
}
attachmentPreviewSend.addEventListener('click', async () => {
  const image = pastedImage;
  if (image && await sendAttachment(image.file) && pastedImage === image) clearPastedImage();
});
attachmentPreviewRemove.addEventListener('click', () => {
  clearPastedImage();
  if (attachmentStatusKey === 'attachmentReady') setAttachmentStatus('');
  messageInput.focus();
});
attachmentViewerClose.addEventListener('click', () => attachmentViewer.close());
attachmentViewer.addEventListener('close', () => {
  attachmentViewerImage.removeAttribute('src');
  viewedAttachment?.attachment.preview.parentElement?.focus();
  viewedAttachment = undefined;
});
reconnect.addEventListener('click', () => { void connectHud(); });
helpOpen.addEventListener('click', () => helpDialog.showModal());
byId('help-close').addEventListener('click', () => helpDialog.close());
helpDialog.addEventListener('close', () => helpOpen.focus());
renderLanguage();
if (browserTest) {
  void connectBrowserTest();
} else {
  window.addEventListener('hashchange', () => { void connectHud(); });
  void connectHud();
}
