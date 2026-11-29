import { copy, languages } from './copy.js?v=13';
import { authorizeHud, isBrowserTestOwner, memberName, normalizeMember, openFirebase } from './access.js?v=13';
import { directTransportKey, endDirectConversation, inviteDirect, removeDirectInvite, respondDirect, watchDirectContacts, watchDirectRoom } from './direct.js?v=13';
import { renderTheme, roomKeyPattern } from './theme.js?v=9';
import { createHudAlert } from './hud-alert.js?v=13';
import { createPersonalBackground } from './personal-background.js?v=13';
import { createSharedMedia, streamMime } from './shared-media.js?v=13';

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
const hudRetry = byId('hud-retry');
const helpOpen = byId('help-open');
const helpDialog = byId('help-dialog');
const settingsOpen = byId('settings-open');
const settingsDialog = byId('settings-dialog');
const googleTranslation = byId('google-translation');
const unreadButton = byId('unread-button');
const browserTestExit = byId('browser-test-exit');
const roomSwitch = byId('room-switch');
const groupOpen = byId('group-open');
const directOpen = byId('direct-open');
const roomTarget = byId('room-target');
const directDialog = byId('direct-dialog');
const directForm = byId('direct-form');
const directMember = byId('direct-member');
const directStatus = byId('direct-status');
const directContacts = byId('direct-contacts');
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
let directContext;
let pickerSession;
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
let clipboardReadSession;
let followingLatest = true;
let lastAutoScrollTop;
let unreadMessages = 0;
let unreadInvites = 0;
const hudAlert = createHudAlert();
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

function preference(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch {
    // A viewer may disable local storage.
  }
}

const readLanguageKey = 'chat-hud.language';
const writeLanguageKey = 'chat-hud.writing-language';
const googleTranslationKey = 'chat-hud.group-google';
const deviceLanguages = (navigator.languages?.length ? navigator.languages : [navigator.language])
  .map((language) => language?.toLowerCase().split('-')[0]);
readLanguage.value = [preference(readLanguageKey), ...deviceLanguages].find((language) => languages.includes(language)) ?? 'en';
const savedWritingLanguage = preference(writeLanguageKey);
writingLanguage.value = languages.includes(savedWritingLanguage) ? savedWritingLanguage : readLanguage.value;
if (savedWritingLanguage !== writingLanguage.value) preference(writeLanguageKey, writingLanguage.value);
googleTranslation.checked = preference(googleTranslationKey) === 'yes';

const personalBackground = createPersonalBackground({ t, validateImage: validBackgroundImage });
const sharedMedia = createSharedMedia({
  panel: byId('shared-media'), player: byId('shared-player'), status: byId('shared-status'),
  accept: byId('shared-accept'), decline: byId('shared-decline'), stop: byId('shared-stop'), t,
});

function t(key) {
  return copy[readLanguage.value]?.[key] ?? copy.en[key] ?? '';
}

function renderUnread() {
  unreadButton.hidden = unreadMessages === 0;
  unreadButton.textContent = t(unreadMessages === 1 ? 'oneUnreadMessage' : 'unreadMessages').replace('{count}', unreadMessages);
  hudAlert.setUnread(Math.min(999, unreadMessages + unreadInvites));
}

function markMessagesRead() {
  if (!unreadMessages) return;
  unreadMessages = 0;
  renderUnread();
}

function notifyMessage() {
  unreadMessages = Math.min(999, unreadMessages + 1);
  renderUnread();
}

function sameRoom(first, second) {
  return first?.key === second?.key && first?.name === second?.name && first?.peer === second?.peer;
}

function isCurrent(candidate) {
  return Boolean(candidate && candidate === session && sameRoom(candidate, requestedRoom));
}

function renderPresence() {
  if (!isCurrent(session)) {
    messageInput.disabled = true;
    sendButton.disabled = true;
    attachmentButton.disabled = true;
    attachmentPreviewSend.disabled = true;
    pasteImage.disabled = true;
    byId('presence').textContent = t(directContext?.connectionStatus ?? '');
    return;
  }
  messageInput.disabled = false;
  const total = Object.keys(session.room.getPeers()).length + 1;
  const key = session.networkIssue && total === 1 ? 'networkIssue' : total === 1 ? 'waiting' : 'online';
  byId('presence').textContent = t(key).replace('{count}', String(total));
  sendButton.disabled = total === 1 || session.sending;
  attachmentButton.disabled = total === 1 || Boolean(session.attachmentUpload);
  attachmentPreviewSend.disabled = attachmentButton.disabled;
  pasteImage.disabled = clipboardReadSession === session;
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
  renderDirect();
  renderPresence();
  personalBackground.render();
  sharedMedia.render();
  messages.forEach(renderMessage);
  for (const author of messageList.querySelectorAll('[data-private-author]')) {
    author.setAttribute('aria-label', t('directMessageUser').replace('{name}', author.dataset.privateAuthor));
  }
}

function showStatus(status) {
  joinStatus = status;
  renderJoinStatus();
  reconnect.hidden = status !== 'joinFailed' || new URLSearchParams(location.hash.slice(1)).has('offline');
  hudRetry.hidden = !embeddedViewer || !['accessDenied', 'accessExpired', 'joinFailed'].includes(status);
  const welcome = byId('welcome');
  welcome.hidden = false;
  welcome.dataset.loading = String(status === 'joining' || status === 'browserTestChecking');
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
  if (sameRoom(requestedRoom, next)) return;
  requestedRoom = next;
  session?.attachmentUpload?.abort();
  renderPresence();
  pendingRoom = pendingRoom.then(() => syncRoom(next)).catch((error) => {
    console.warn(error.message);
    if (requestedRoom !== next) return;
    requestedRoom = undefined;
    if (directContext?.peer) {
      directContext.connectionStatus = 'directUnavailable';
      renderPresence();
    } else {
      showStatus(browserTest ? 'browserTestFailed' : 'joinFailed');
    }
  });
}

async function syncRoom(next) {
  if (requestedRoom !== next) return;
  if (sameRoom(session, next)) {
    renderPresence();
    return;
  }
  const old = session;
  session = undefined;
  renderPresence();
  if (old) {
    sharedMedia.detach();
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
    appId: next.peer ? 'sl-chat-hud-direct-v1' : 'sl-chat-hud-v2',
    password: next.key.slice(32),
    maxReceiveBytes: 2 * audioLimit,
  }, next.key.slice(0, 32));
  const channel = room.makeAction('hud-chat-v2');
  const attachmentChannel = room.makeAction('hud-media-v1', { kind: 'request' });
  const joined = { ...next, room, channel, attachmentChannel, networkIssue: false, sending: false };
  session = joined;
  messageInput.readOnly = false;
  const isPeer = (name) => !joined.peer || normalizeMember(name) === joined.peer;
  channel.onReceive(({ byteLength }) => byteLength <= 4096);
  channel.onMessage((value) => {
    if (!isCurrent(joined) || !validMessage(value) || !isPeer(value.name)) return;
    addMessage({ ...value, googleAllowed: !joined.peer && value.googleAllowed === true }, false);
    notifyMessage();
  });
  attachmentChannel.onReceive(({ byteLength, kind, metadata }) => {
    if (!isCurrent(joined)) return false;
    if (kind === 'response') return byteLength <= 16;
    return kind === 'request' && validAttachment(metadata, byteLength) && isPeer(metadata.name);
  });
  attachmentChannel.onRequest((bytes, { metadata }) => {
    if (!isCurrent(joined) || !(bytes instanceof Uint8Array) || !validAttachment(metadata, bytes.byteLength)
      || !isPeer(metadata.name)
      || !matchesMedia(bytes, metadata.mime)) return false;
    addAttachment(metadata, bytes, false);
    notifyMessage();
    return true;
  });
  room.onPeerJoin(() => {
    joined.networkIssue = false;
    renderPresence();
  });
  room.onPeerLeave(renderPresence);
  room.onError(() => {
    if (!isCurrent(joined)) return;
    joined.networkIssue = true;
    renderPresence();
  });
  sharedMedia.attach(room, { name: joined.name, isPeer });
  showConversation(next.name);
  renderPresence();
}

function showConversation(name) {
  byId('avatar-name').textContent = name;
  byId('welcome').hidden = true;
  byId('chat').hidden = false;
}

function stopAccess(status) {
  unsubscribe?.();
  unsubscribe = undefined;
  clearTimeout(expiryTimer);
  clearDirectContext();
  queueRoom(undefined);
  clearConversation();
  hudAlert.disconnect();
  showStatus(status);
}

function clearConversation() {
  clearAttachments();
  clearPastedImage();
  setAttachmentStatus('');
  messageList.replaceChildren(emptyMessage);
  emptyMessage.hidden = false;
  messages.length = 0;
  markMessagesRead();
  followingLatest = true;
  messageInput.value = '';
  sendStatus = '';
  byId('send-status').textContent = '';
}

function applyRoom(config, service, name) {
  const groupEnabled = config?.groupEnabled !== false;
  const groupKey = groupEnabled ? config?.key : undefined;
  const directEpoch = config?.directEpoch ?? groupKey;
  if (!roomKeyPattern.test(directEpoch) || (groupEnabled && !roomKeyPattern.test(groupKey))) {
    clearDirectContext();
    queueRoom(undefined);
    clearConversation();
    showStatus('roomPending');
    return false;
  }
  renderTheme(config.theme);
  const context = attachDirectContext(service, name);
  const groupChanged = context.groupKey !== groupKey;
  const epochChanged = context.directEpoch !== directEpoch;
  context.groupKey = groupKey;
  context.directEpoch = directEpoch;
  if (epochChanged || (!context.peer && groupChanged)) {
    updateConversation(context);
  }
  if (!context.peer && !groupKey) {
    if (groupChanged) clearConversation();
    showConversation(name);
  }
  renderDirect();
  return true;
}

function attachDirectContext(service, name) {
  if (directContext?.service === service && directContext.name === name) return directContext;
  if (directContext) {
    queueRoom(undefined);
    clearConversation();
  }
  clearDirectContext();
  const context = {
    service, name, self: normalizeMember(name), peer: '', contacts: new Map(), feedback: '', connectionStatus: '',
  };
  directContext = context;
  void service.get('features/directRemoval').then(() => {
    if (directContext !== context) return;
    context.canRemove = true;
    renderDirect();
  }).catch(() => {});
  context.stop = watchDirectContacts(service, context.self, (values) => {
    if (directContext !== context) return;
    const peers = new Set(Object.entries(values ?? {})
      .filter(([key, present]) => present === true && key !== context.self && normalizeMember(memberName(key)) === key)
      .map(([key]) => key));
    for (const [key, contact] of context.contacts) {
      if (peers.has(key)) continue;
      contact.stop?.();
      context.contacts.delete(key);
      if (context.waitingPeer === key) context.waitingPeer = '';
      if (context.confirmEnd === key) context.confirmEnd = '';
      if (context.peer === key) leaveEndedConversation(context);
    }
    for (const key of peers) {
      if (context.contacts.has(key)) continue;
      const contact = {};
      context.contacts.set(key, contact);
      const onRoom = (room) => {
        if (directContext !== context || context.contacts.get(key) !== contact) return;
        contact.room = room;
        if (context.waitingPeer === key && ['declined', 'removed'].includes(room?.status)) context.waitingPeer = '';
        if (directDialog.open && context.waitingPeer === key && room?.status === 'accepted') {
          chooseConversation(context, key);
        } else if (context.peer === key) {
          if (room?.status === 'removed') leaveEndedConversation(context);
          else updateConversation(context);
        }
        renderDirect();
      };
      contact.stop = watchDirectRoom(service, context.self, key, onRoom, () => onRoom(null));
    }
    if (context.peer && !peers.has(context.peer)) updateConversation(context);
    renderDirect();
  }, () => {
    if (directContext !== context) return;
    for (const contact of context.contacts.values()) contact.stop?.();
    context.contacts.clear();
    context.feedback = 'directUnavailable';
    if (context.peer) updateConversation(context);
    renderDirect();
  });
  return context;
}

function clearDirectContext() {
  const context = directContext;
  directContext = undefined;
  context?.stop?.();
  context?.contacts.forEach((contact) => contact.stop?.());
  if (directDialog.open) directDialog.close();
  directMember.value = '';
  renderDirect();
}

function updateConversation(context) {
  const { peer, name, groupKey, directEpoch } = context;
  if (!peer) {
    context.route = undefined;
    context.connectionStatus = '';
    queueRoom(groupKey ? { key: groupKey, name, peer } : undefined);
    return;
  }
  const direct = context.contacts.get(peer)?.room;
  if (direct?.status !== 'accepted' || !roomKeyPattern.test(direct.key)) {
    context.route = undefined;
    context.connectionStatus = 'directUnavailable';
    queueRoom(undefined);
    clearConversation();
    renderPresence();
    return;
  }
  const route = `${peer}|${directEpoch}|${direct.key}`;
  if (context.route === route) return;
  context.route = route;
  context.connectionStatus = 'directOpening';
  queueRoom(undefined);
  renderPresence();
  directTransportKey(directEpoch, direct.key).then((key) => {
    if (directContext !== context || context.route !== route) return;
    queueRoom({ key, name, peer });
  }).catch(() => {
    if (directContext !== context || context.route !== route) return;
    context.route = undefined;
    context.connectionStatus = 'directUnavailable';
    renderPresence();
  });
}

function chooseConversation(context, peer = '') {
  if (directContext !== context || !context.directEpoch) return;
  if (peer ? context.contacts.get(peer)?.room?.status !== 'accepted' : !context.groupKey) return;
  context.waitingPeer = '';
  if (context.peer !== peer) {
    context.peer = peer;
    queueRoom(undefined);
    clearConversation();
  } else if (!isCurrent(session)) {
    context.route = undefined;
  }
  updateConversation(context);
  if (directDialog.open) directDialog.close();
  renderDirect();
}

function leaveEndedConversation(context) {
  context.peer = '';
  context.feedback = 'directEnded';
  clearConversation();
  updateConversation(context);
}

function renderDirect() {
  const context = directContext;
  const peer = context?.peer;
  const groupEnabled = Boolean(context?.groupKey);
  roomSwitch.hidden = !context?.directEpoch;
  const groupLabel = groupEnabled ? 'roomGroup' : 'roomGroupDisabled';
  roomTarget.textContent = peer ? t('roomPrivateWith').replace('{name}', memberName(peer)) : t(groupLabel);
  emptyMessage.textContent = t(context?.directEpoch && !peer && !groupEnabled ? 'roomGroupDisabledHint' : 'empty');
  roomSwitch.classList.toggle('is-private', Boolean(peer));
  groupOpen.disabled = !groupEnabled;
  groupOpen.setAttribute('aria-pressed', String(groupEnabled && !peer));
  const known = context ? [...context.contacts.entries()].filter(([, { room }]) => room && room.status !== 'removed') : [];
  const pending = known.filter(([, contact]) => contact.room.status === 'pending' && contact.room.from !== context.self).length;
  directOpen.dataset.count = pending ? String(pending) : '';
  unreadInvites = pending;
  renderUnread();
  directStatus.textContent = t(context?.feedback || (known.length ? '' : 'directNoContacts'));
  directForm.querySelector('button[type="submit"]').disabled = Boolean(context?.submitting);
  if (!directDialog.open) return;
  // Preserve the typed address while the list updates in the background.
  directContacts.replaceChildren(...known.map(([other, contact]) => directContactItem(context, other, contact.room)));
}

function directContactItem(context, peer, room) {
  const li = document.createElement('li');
  const name = document.createElement('strong');
  const status = document.createElement('span');
  const actions = document.createElement('div');
  li.className = 'direct-contact';
  name.textContent = memberName(peer);
  status.className = 'direct-contact-status';
  actions.className = 'direct-contact-actions';
  const button = (label, select) => {
    const action = document.createElement('button');
    action.type = 'button';
    action.textContent = t(label);
    action.disabled = Boolean(context.submitting);
    action.addEventListener('click', select);
    actions.append(action);
  };
  if (room.status === 'accepted') {
    if (context.confirmEnd === peer) {
      status.textContent = t('directEndHint');
      button('directEndConfirm', () => { void endConversation(context, peer, room); });
      button('directEndCancel', () => { context.confirmEnd = ''; renderDirect(); });
    } else {
      button('directOpen', () => chooseConversation(context, peer));
      if (context.canRemove) button('directEnd', () => { context.confirmEnd = peer; renderDirect(); });
    }
  } else if (room.status === 'pending' && room.from !== context.self) {
    status.textContent = t('directIncoming');
    button('directAccept', () => { void answerDirect(context, peer, room, 'accepted'); });
    button('directDecline', () => { void answerDirect(context, peer, room, 'declined'); });
  } else {
    const declined = room.status === 'declined';
    status.textContent = t(declined ? 'directDeclined' : 'directPending');
    if (context.canRemove) button(declined ? 'directRemoveInvite' : 'directCancelInvite', () => { void removeInvite(context, peer, room); });
  }
  li.append(name, status, actions);
  return li;
}

function openDirectDialog(name = '') {
  if (!directContext?.directEpoch) return;
  directContext.feedback = '';
  directContext.waitingPeer = '';
  directContext.confirmEnd = '';
  if (name) directMember.value = name;
  if (!directDialog.open) directDialog.showModal();
  renderDirect();
  directMember.focus();
}

async function runDirectAction(context, perform) {
  if (directContext !== context || context.submitting) return;
  context.submitting = true;
  context.feedback = '';
  renderDirect();
  try {
    await perform();
  } catch {
    if (directContext === context) context.feedback = 'directFailed';
  } finally {
    if (directContext === context) {
      context.submitting = false;
      renderDirect();
    }
  }
}

async function answerDirect(context, peer, original, status) {
  await runDirectAction(context, async () => {
    const next = await respondDirect(context.service, context.self, peer, original, status);
    if (directContext !== context) return;
    const contact = context.contacts.get(peer);
    if (!contact) return;
    contact.room = next;
    if (status === 'accepted') chooseConversation(context, peer);
  });
}

async function removeInvite(context, peer, room) {
  await runDirectAction(context, async () => {
    await removeDirectInvite(context.service, context.self, peer, room);
    if (directContext !== context) return;
    context.feedback = room.status === 'pending' ? 'directInviteCancelled' : 'directInviteRemoved';
    if (directDialog.open) directMember.focus();
  });
}

async function endConversation(context, peer, room) {
  await runDirectAction(context, async () => {
    context.confirmEnd = '';
    await endDirectConversation(context.service, context.self, peer, room);
    if (directContext !== context) return;
    context.feedback = 'directEnded';
    if (directDialog.open) directMember.focus();
  });
}

async function handleDirectInvite(event) {
  event.preventDefault();
  const context = directContext;
  if (!context) return;
  const peer = normalizeMember(directMember.value);
  if (!peer || peer === context.self) {
    context.feedback = 'directInvalid';
    renderDirect();
    return;
  }
  if (context.contacts.get(peer)?.room?.status === 'accepted') {
    chooseConversation(context, peer);
    return;
  }
  await runDirectAction(context, async () => {
    context.waitingPeer = peer;
    const room = await inviteDirect(context.service, context.self, peer).catch((error) => {
      context.waitingPeer = '';
      throw error;
    });
    if (directContext !== context || context.peer === peer) return;
    if (room?.status === 'accepted' && context.waitingPeer === peer
      && context.contacts.get(peer)?.room?.status === 'accepted' && directDialog.open) {
      chooseConversation(context, peer);
      return;
    }
    directMember.value = '';
    context.feedback = room?.from && room.from !== context.self ? 'directIncoming' : 'directInvited';
  });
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
        if (approved) applyRoom(config, service, 'armani.oller');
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
    hudAlert.connect(service, identity.grant);
    unsubscribe?.();
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => stopAccess('accessExpired'), identity.expiresAt - Date.now());
    unsubscribe = service.watch('room', (config) => {
      if (attempt !== accessAttempt) return;
      if (applyRoom(config, service, identity.name) && code && location.hash === accessHash) {
        history.replaceState(null, '', location.pathname + location.search);
        void service.set(`grants/${code}/ready`, true).catch(() => {});
      }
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

async function validBackgroundImage(file) {
  const mime = mediaTypes.get(filenameExtension(file.name));
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) return false;
  return matchesMedia(new Uint8Array(await file.slice(0, 16).arrayBuffer()), mime);
}

async function sendAttachment(file) {
  const active = session;
  if (!file || !isCurrent(active) || attachmentButton.disabled) return;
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
    if (!isCurrent(active) || controller.signal.aborted) return;
    if (!matchesMedia(bytes, mime)) return setAttachmentStatus('attachmentInvalid');
    const targets = Object.keys(active.room.getPeers());
    if (!targets.length) return setAttachmentStatus('attachmentSendFailed');
    const progressByPeer = new Map(targets.map((peerId) => [peerId, 0]));
    const results = await active.attachmentChannel.requestMany(bytes, {
      targets, metadata, signal: controller.signal, timeoutMs: isAudio ? 180000 : 60000,
      onProgress: (progress, { peerId }) => {
        if (!isCurrent(active) || controller.signal.aborted || !progressByPeer.has(peerId)) return;
        progressByPeer.set(peerId, progress);
        const completed = Array.from(progressByPeer.values()).reduce((sum, value) => sum + value, 0);
        setAttachmentStatus('attachmentSending', Math.min(99, Math.floor(100 * completed / targets.length)));
      },
    });
    if (!isCurrent(active) || controller.signal.aborted) return;
    const delivered = results.filter((result) => result.status === 'fulfilled' && result.value === true).length;
    if (!delivered) return setAttachmentStatus('attachmentSendFailed');
    addAttachment(metadata, bytes, true);
    setAttachmentStatus(delivered < targets.length ? 'attachmentPartial' : '');
    return true;
  } catch {
    if (isCurrent(active) && !controller.signal.aborted) setAttachmentStatus('attachmentSendFailed');
  } finally {
    if (isCurrent(active)) {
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
  if (!isCurrent(session) || directDialog.open || helpDialog.open || attachmentViewer.open) return;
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
  if (!isCurrent(active) || pasteImage.disabled) return;
  clipboardReadSession = active;
  renderPresence();
  try {
    const items = await navigator.clipboard.read();
    if (!isCurrent(active)) return;
    for (const item of items) {
      const mime = item.types.find((type) => clipboardTypes.has(type));
      if (!mime) continue;
      const blob = await item.getType(mime);
      if (isCurrent(active)) stagePastedImage(blob, mime);
      return;
    }
    setAttachmentStatus('pasteImageEmpty');
  } catch {
    if (isCurrent(active)) setAttachmentStatus('pasteImageUnavailable');
  } finally {
    if (clipboardReadSession === active) {
      clipboardReadSession = undefined;
      renderPresence();
    }
  }
}

async function sendMessage(event) {
  event.preventDefault();
  const active = session;
  const text = messageInput.value.trim();
  if (!isCurrent(active) || sendButton.disabled || !text) return;
  const value = { name: active.name, text, language: writingLanguage.value };
  if (!active.peer && googleTranslation.checked) value.googleAllowed = true;
  sendStatus = '';
  byId('send-status').textContent = '';
  active.sending = true;
  messageInput.readOnly = true;
  renderPresence();
  try {
    await active.channel.send(value);
    if (!isCurrent(active)) return;
    messageInput.value = '';
    addMessage(value, true);
  } catch (error) {
    console.warn(error);
    if (!isCurrent(active)) return;
    sendStatus = 'sendFailed';
    byId('send-status').textContent = t(sendStatus);
  } finally {
    if (isCurrent(active)) {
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
  const member = normalizeMember(name);
  const offerPrivate = !own && !session?.peer && member && member !== directContext?.self;
  const header = document.createElement(offerPrivate ? 'button' : 'p');
  element.className = own ? 'message own' : 'message';
  header.className = 'message-meta';
  header.textContent = name;
  if (offerPrivate) {
    header.type = 'button';
    header.classList.add('message-author');
    header.dataset.privateAuthor = name;
    header.setAttribute('aria-label', t('directMessageUser').replace('{name}', name));
    header.addEventListener('click', () => openDirectDialog(name));
  }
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
      translator = import('./translation.js?v=13').then(({ createTranslator }) => createTranslator());
      translator.catch(() => { translator = undefined; });
    }
    const engine = await translator;
    if (!message.element.isConnected) return;
    const useGoogle = message.googleAllowed === true && googleTranslation.checked;
    pending.text = await engine.translate(message.text, message.language, target, useGoogle);
    pending.state = 'ready';
  } catch {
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
  preference(readLanguageKey, readLanguage.value);
  messages.forEach((message) => { message.showOriginal = false; });
  renderLanguage();
  scrollToLatest();
});
writingLanguage.addEventListener('change', () => { preference(writeLanguageKey, writingLanguage.value); });
googleTranslation.addEventListener('change', () => { preference(googleTranslationKey, googleTranslation.checked ? 'yes' : 'no'); });
unreadButton.addEventListener('click', () => {
  followingLatest = true;
  scrollToLatest();
  markMessagesRead();
});
conversation.addEventListener('pointerdown', markMessagesRead);
messageInput.addEventListener('focus', markMessagesRead);
settingsOpen.addEventListener('click', () => settingsDialog.showModal());
byId('settings-close').addEventListener('click', () => settingsDialog.close());
settingsDialog.addEventListener('close', () => settingsOpen.focus());
byId('compose').addEventListener('submit', sendMessage);
attachmentButton.addEventListener('click', () => {
  if (!isCurrent(session)) return;
  pickerSession = session;
  attachmentInput.click();
});
attachmentInput.addEventListener('change', () => {
  const file = attachmentInput.files[0];
  const target = pickerSession;
  pickerSession = undefined;
  attachmentInput.value = '';
  if (target && !isCurrent(target)) return;
  if (!file) return;
  if (streamMime(file.name)) void sharedMedia.offer(file);
  else void sendAttachment(file);
});
attachmentInput.addEventListener('cancel', () => { pickerSession = undefined; });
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
hudRetry.href = 'secondlife:///app/chat/578931427/hud-refresh-v9';
groupOpen.addEventListener('click', () => { if (directContext) chooseConversation(directContext); });
directOpen.addEventListener('click', () => openDirectDialog());
directForm.addEventListener('submit', (event) => { void handleDirectInvite(event); });
byId('direct-close').addEventListener('click', () => directDialog.close());
directDialog.addEventListener('close', () => {
  if (directContext) directContext.waitingPeer = '';
  if (!roomSwitch.hidden) directOpen.focus();
});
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
