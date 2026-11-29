import { copy, languages } from './copy.js?v=19';
import { authorizeHud, isBrowserTestOwner, memberName, normalizeMember, openFirebase } from './access.js?v=13';
import { directTransportKey, endDirectConversation, removeDirectInvite, respondDirect, watchDirectContacts, watchDirectRoom } from './direct.js?v=13';
import { createRoomChats } from './room-chats.js?v=14';
import { renderTheme, normalizeTheme, normalizeBackgroundImage, themeColors, roomKeyPattern } from './theme.js?v=9';
import { createHudAlert } from './hud-alert.js?v=18';
import { createPersonalBackground } from './personal-background.js?v=19';
import { createSharedMedia, streamMime } from './shared-media.js?v=18';
import { findYouTubeVideos } from './youtube-links.js?v=15';
import { createGamesPanel } from './games-ui.js?v=18';
import { createWhiteboardPanel } from './whiteboard-ui.js?v=19';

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
const youtubeDialog = byId('youtube-dialog');
const youtubePlayer = byId('youtube-player');
const youtubeMode = byId('youtube-mode');
const youtubeExternal = byId('youtube-external');
const settingsOpen = byId('settings-open');
const settingsDialog = byId('settings-dialog');
const unreadButton = byId('unread-button');
const browserTestExit = byId('browser-test-exit');
const roomSwitch = byId('room-switch');
const directOpen = byId('direct-open');
const roomTarget = byId('room-target');
const roomHome = byId('room-home');
const roomHomeTitle = byId('room-home-title');
const manageOpen = byId('room-manage-open');
const manageDialog = byId('room-manage-dialog');
const directForm = byId('direct-form');
const directMember = byId('direct-member');
const directStatus = byId('direct-status');
const directContacts = byId('direct-contacts');
const createForm = byId('room-create-form');
const roomNameInput = byId('room-name');
const createInvite = byId('room-create-invite');
const createSubmit = byId('room-create-submit');
const manageTitle = byId('room-manage-title');
const roomMembers = byId('room-members');
const manageActions = byId('room-manage-actions');
const manageStatus = byId('room-manage-status');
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
let youtubeTrigger;
let activeAudio;
let pastedImage;
let clipboardReadSession;
let followingLatest = true;
let lastAutoScrollTop;
let unreadMessages = 0;
let unreadGameInvites = 0;
let pendingConversationInvites = [];
let seenConversationInvites = new Set();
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
const deviceLanguages = (navigator.languages?.length ? navigator.languages : [navigator.language])
  .map((language) => language?.toLowerCase().split('-')[0]);
readLanguage.value = [preference(readLanguageKey), ...deviceLanguages].find((language) => languages.includes(language)) ?? 'en';
const savedWritingLanguage = preference(writeLanguageKey);
writingLanguage.value = languages.includes(savedWritingLanguage) ? savedWritingLanguage : readLanguage.value;
if (savedWritingLanguage !== writingLanguage.value) preference(writeLanguageKey, writingLanguage.value);

const personalBackground = createPersonalBackground({ t, validateImage: validBackgroundImage });
const sharedMedia = createSharedMedia({
  panel: byId('shared-media'), player: byId('shared-player'), status: byId('shared-status'),
  accept: byId('shared-accept'), decline: byId('shared-decline'), stop: byId('shared-stop'), t, avatarLabel,
});
const gamesPanel = createGamesPanel({ t, avatarLabel, onPending(count) {
  unreadGameInvites = gamesPanel.open && pageHasAttention() ? 0 : count;
  renderUnread();
} });
const whiteboardPanel = createWhiteboardPanel({ t });

let quoteDraft;
let appearanceOwner;
let myTheme;
function savedValue(key, fallback) {
  try { return JSON.parse(preference(key)) ?? fallback; } catch { return fallback; }
}

const themeFields = { mode: 'my-mode', accent: 'my-accent', barColor: 'my-bar', scrollbarColor: 'my-scroll', pageColor: 'my-page', surfaceColor: 'my-panel', textColor: 'my-ink', textSize: 'my-size' };
function applyAppearance(values) {
  myTheme = normalizeTheme(values);
  renderTheme(myTheme);
  const colors = themeColors(myTheme);
  for (const [field, id] of Object.entries(themeFields)) byId(id).value = myTheme[field] ?? colors[field];
  const link = byId('apply-bar');
  link.hidden = !embeddedViewer;
  link.href = 'secondlife:///app/chat/578931427/color-' + colors.barColor.slice(1);
}
for (const [field, id] of Object.entries(themeFields)) byId(id).addEventListener('input', () => {
  if (!appearanceOwner) return;
  applyAppearance({ ...myTheme, [field]: byId(id).value });
  preference('chat-hud.theme.' + appearanceOwner, JSON.stringify(myTheme));
});

byId('theme-reset').addEventListener('click', () => {
  if (!appearanceOwner) return;
  applyAppearance({});
  preference('chat-hud.theme.' + appearanceOwner, '{}');
});

function roomFlag(context, id, flag) {
  return preference('chat-hud.' + context.self + '.' + flag + '.' + id) === '1';
}
function flagActions(context, row, actions, id) {
  row.dataset.pinned = String(roomFlag(context, id, 'pin'));
  for (const [flag, off] of [['pin', 'unpin'], ['mute', 'unmute']]) {
    const active = roomFlag(context, id, flag);
    const button = roomAction(context, active ? off : flag, () => {
      preference('chat-hud.' + context.self + '.' + flag + '.' + id, active ? '0' : '1');
      renderDirect();
    });
    button.setAttribute('aria-pressed', String(active));
    actions.append(button);
  }
}
function validWall(wall) {
  return wall && Number.isSafeInteger(wall.version) && wall.version > 0 && wall.version < 1e15
    && typeof wall.author === 'string' && /^[a-z0-9_~.-]{1,63}$/i.test(wall.author)
    && (wall.url === '' || Boolean(normalizeBackgroundImage(wall.url)));
}
function displayWall(active) {
  const url = active?.wall?.url;
  const style = document.querySelector('.hud').style;
  if (url) style.setProperty('--room-wall', 'url(' + JSON.stringify(url) + ')');
  else style.removeProperty('--room-wall');
  byId('wall-url').value = url ?? '';
}
function mergeWall(active, wall) {
  if (!validWall(wall)) return;
  const old = active.wall;
  if (old && (old.version > wall.version || (old.version === wall.version && (old.author > wall.author || (old.author === wall.author && old.url >= wall.url))))) return;
  active.wall = { version: wall.version, author: wall.author, url: wall.url };
  preference(active.wallKey, JSON.stringify(active.wall));
  displayWall(active);
}
async function changeWall(url) {
  const active = session;
  if (!isCurrent(active)) return;
  const wall = { url, version: Math.max(Date.now(), (active.wall?.version ?? 0) + 1), author: active.name };
  mergeWall(active, wall);
  try {
    await active.channel.send({ type: 'wall', name: active.name, wall });
    if (isCurrent(active)) byId('wall-status').textContent = t('wallSaved');
  } catch {
    if (isCurrent(active)) byId('wall-status').textContent = t('sendFailed');
  }
}
byId('room-wall').addEventListener('submit', (event) => {
  event.preventDefault();
  const url = normalizeBackgroundImage(byId('wall-url').value);
  if (url) void changeWall(url);
  else byId('wall-status').textContent = t('backgroundInvalid');
});
byId('wall-remove').addEventListener('click', () => void changeWall(''));

function setQuote(quote) {
  quoteDraft = quote;
  const preview = byId('reply-draft');
  preview.hidden = !quote;
  preview.firstElementChild.textContent = quote ? avatarLabel(quote.name) + ' · ' + quote.text : '';
}
byId('reply-cancel').addEventListener('click', () => { setQuote(null); messageInput.focus(); });

function t(key) {
  return copy[readLanguage.value]?.[key] ?? copy.en[key] ?? '';
}

function cleanDisplayName(value) {
  if (typeof value !== 'string' || value.length > 96) return '';
  const name = value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  return name === '???' || name === 'Loading...' ? '' : name;
}

function avatarLabel(username) {
  const displayName = directContext?.displayNames.get(normalizeMember(username));
  return displayName && displayName.toLowerCase() !== username.toLowerCase() ? `${displayName} (${username})` : username;
}

function rememberAvatarName(name, value) {
  const context = directContext;
  const displayName = cleanDisplayName(value);
  if (!context || !displayName) return;
  const key = normalizeMember(name);
  if (!key || key === context.self || context.displayNames.get(key) === displayName) return;
  context.displayNames.set(key, displayName);
  renderDirect();
  gamesPanel.render();
  sharedMedia.render();
}

function renderUnread() {
  unreadButton.hidden = unreadMessages === 0;
  unreadButton.textContent = t(unreadMessages === 1 ? 'oneUnreadMessage' : 'unreadMessages').replace('{count}', unreadMessages);
  const unreadInvites = pendingConversationInvites.filter((id) => !seenConversationInvites.has(id)).length;
  hudAlert.setUnread(Math.min(999, unreadInvites + (directContext && roomFlag(directContext, directContext.roomId || directContext.peer, 'mute') ? 0 : unreadMessages + unreadGameInvites)));
}

function markMessagesRead() {
  if (!unreadMessages) return;
  unreadMessages = 0;
  renderUnread();
}

function notifyMessage() {
  if (canReadMessages()) {
    markMessagesRead();
    return;
  }
  unreadMessages = Math.min(999, unreadMessages + 1);
  renderUnread();
}

function pageHasAttention(confirmed = false) {
  return !document.hidden && (confirmed || document.hasFocus());
}

function canReadMessages(confirmed = false) {
  return isCurrent(session) && !conversation.closest('#chat').hidden && followingLatest
    && !document.querySelector('dialog:modal') && pageHasAttention(confirmed);
}

function setConversationInviteAlerts(pending) {
  const known = new Set(pending);
  pendingConversationInvites = pending;
  seenConversationInvites = byId('room-home')?.hidden === false && pageHasAttention()
    ? known : new Set([...seenConversationInvites].filter((id) => known.has(id)));
  renderUnread();
}

function markVisibleNotificationsRead(confirmed = false) {
  if (!pageHasAttention(confirmed)) return;
  if (gamesPanel.open) {
    if (!unreadGameInvites) return;
    unreadGameInvites = 0;
    renderUnread();
  } else if (!document.querySelector('dialog:modal') && byId('room-home')?.hidden === false) {
    seenConversationInvites = new Set(pendingConversationInvites);
    renderUnread();
  } else if (canReadMessages(confirmed)) markMessagesRead();
}

function sameRoom(first, second) {
  return first?.key === second?.key && first?.name === second?.name && first?.peer === second?.peer
    && first?.roomId === second?.roomId;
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
  gamesPanel.render();
  messages.forEach(renderMessage);
}

function showStatus(status) {
  joinStatus = status;
  renderJoinStatus();
  reconnect.hidden = status !== 'joinFailed' || new URLSearchParams(location.hash.slice(1)).has('offline');
  hudRetry.hidden = !embeddedViewer || !['accessDenied', 'accessExpired', 'joinFailed'].includes(status);
  const welcome = byId('welcome');
  welcome.hidden = false;
  welcome.dataset.loading = String(status === 'joining' || status === 'browserTestChecking');
  roomHome.hidden = true;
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
    if (directContext?.peer || directContext?.roomId) {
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
  displayWall(null);
  byId('wall-status').textContent = '';
  if (old) {
    sharedMedia.detach();
    gamesPanel.detach();
    whiteboardPanel.detach();
    closeYouTubePlayer();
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
    appId: next.roomId ? 'sl-chat-hud-invited-v1' : 'sl-chat-hud-direct-v1',
    password: next.key.slice(32),
    maxReceiveBytes: 2 * audioLimit,
  }, next.key.slice(0, 32));
  const channel = room.makeAction('hud-chat-v2');
  const attachmentChannel = room.makeAction('hud-media-v1', { kind: 'request' });
  const joined = { ...next, room, channel, attachmentChannel, networkIssue: false, sending: false };
  joined.wallKey = 'chat-hud.wall.' + joined.name + '.' + (joined.roomId ?? joined.key);
  const cachedWall = savedValue(joined.wallKey, null);
  if (validWall(cachedWall)) joined.wall = cachedWall;
  displayWall(joined);
  session = joined;
  messageInput.readOnly = false;
  const isPeer = (name) => {
    if (!isCurrent(joined)) return false;
    const member = normalizeMember(name);
    if (!joined.roomId) return member === joined.peer;
    const active = directContext?.roomState?.active;
    return active?.id === joined.roomId && Object.hasOwn(active.members, member) && active.members[member] === 'accepted';
  };
  const sendProfile = (peerId, reply) => {
    if (!isCurrent(joined) || !peerId) return;
    const displayName = directContext?.displayNames.get(normalizeMember(joined.name)) ?? '';
    void channel.send({ type: 'profile', name: joined.name, displayName, reply, wall: joined.wall }, { target: peerId }).catch(() => {});
  };
  channel.onReceive(({ byteLength }) => byteLength <= 4096);
  channel.onMessage((value, { peerId }) => {
    if (!isCurrent(joined) || !validAuthor(value?.name) || !isPeer(value.name)) return;
    if (value.type === 'wall') {
      if (value.wall?.author === value.name) mergeWall(joined, value.wall);
      return;
    }
    if (value.type === 'profile') {
      mergeWall(joined, value.wall);
      rememberAvatarName(value.name, value.displayName);
      if (value.reply === true) sendProfile(peerId, false);
      return;
    }
    if (!validMessage(value)) return;
    rememberAvatarName(value.name, value.displayName);
    addMessage(value, false);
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
    rememberAvatarName(metadata.name, metadata.displayName);
    addAttachment(metadata, bytes, false);
    notifyMessage();
    return true;
  });
  room.onPeerJoin(({ peerId }) => {
    joined.networkIssue = false;
    sendProfile(peerId, true);
    renderPresence();
  });
  room.onPeerLeave(renderPresence);
  room.onError(() => {
    if (!isCurrent(joined)) return;
    joined.networkIssue = true;
    renderPresence();
  });
  sharedMedia.attach(room, { name: joined.name, isPeer });
  gamesPanel.attach(room, { name: joined.name, isPeer });
  whiteboardPanel.attach(room, { name: joined.name, isPeer });
  for (const peerId of Object.keys(room.getPeers())) sendProfile(peerId, true);
  renderPresence();
}

function stopAccess(status) {
  appearanceOwner = undefined;
  personalBackground.bind('');
  applyAppearance({});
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
  setQuote(null);
  closeYouTubePlayer();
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

function applyRoom(config, service, name, displayName = '') {
  const directEpoch = config?.directEpoch ?? config?.key;
  if (!roomKeyPattern.test(directEpoch)) {
    clearDirectContext();
    queueRoom(undefined);
    clearConversation();
    showStatus('roomPending');
    return false;
  }
  if (appearanceOwner !== name) {
    appearanceOwner = name;
    applyAppearance(savedValue('chat-hud.theme.' + name, {}));
    personalBackground.bind(name);
    readLanguage.value = [preference(readLanguageKey + '.' + name), ...deviceLanguages].find(lang => languages.includes(lang)) ?? 'en';
    const writing = preference(writeLanguageKey + '.' + name);
    writingLanguage.value = languages.includes(writing) ? writing : readLanguage.value;
    renderLanguage();
  }
  const context = attachDirectContext(service, name);
  if (displayName) context.displayNames.set(context.self, displayName);
  const epochChanged = context.directEpoch !== directEpoch;
  context.directEpoch = directEpoch;
  if (epochChanged) updateConversation(context);
  byId('welcome').hidden = true;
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
    displayNames: new Map(),
    roomState: { rooms: new Map(), active: null, loading: true },
  };
  directContext = context;
  void service.get('features/directRemoval').then(() => {
    if (directContext !== context) return;
    context.canRemove = true;
    renderDirect();
  }).catch(() => {});
  void service.get('features/privateRooms').then(() => {
    if (directContext !== context) return;
    context.chats = createRoomChats(service, context.self, (state) => {
      if (directContext !== context) return;
      context.roomState = state;
      if (context.roomId) {
        if (state.active?.id === context.roomId) context.openRoomSeen = true;
        if (context.openRoomSeen && !state.rooms.has(context.roomId)) {
          leaveEndedConversation(context, 'roomUnavailable');
        } else updateConversation(context);
      }
      renderDirect();
    });
    renderDirect();
  }).catch(() => {
    if (directContext !== context) return;
    context.roomsUnavailable = true;
    renderDirect();
  });
  context.stop = watchDirectContacts(service, context.self, (values) => {
    if (directContext !== context) return;
    const peers = new Set(Object.entries(values ?? {})
      .filter(([key, present]) => present === true && key !== context.self && normalizeMember(memberName(key)) === key)
      .map(([key]) => key));
    for (const [key, contact] of context.contacts) {
      if (peers.has(key)) continue;
      contact.stop?.();
      context.contacts.delete(key);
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
        if (context.peer === key) {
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
  context?.chats?.destroy();
  if (manageDialog.open) manageDialog.close();
  createForm.reset();
  directMember.value = '';
  renderDirect();
}

function updateConversation(context) {
  const { peer, roomId, name, directEpoch } = context;
  if (!peer && !roomId) {
    context.route = undefined;
    context.connectionStatus = '';
    queueRoom(undefined);
    return;
  }
  const active = context.roomState.active;
  const direct = context.contacts.get(peer)?.room;
  const key = roomId ? (active?.id === roomId ? active.key : undefined) : (direct?.status === 'accepted' ? direct.key : undefined);
  if (!roomKeyPattern.test(key)) {
    context.route = undefined;
    context.connectionStatus = roomId && !context.openRoomSeen ? 'directOpening' : 'directUnavailable';
    queueRoom(undefined);
    clearConversation();
    renderPresence();
    return;
  }
  const route = `${roomId ?? peer}|${directEpoch}|${key}`;
  if (context.route === route) return;
  context.route = route;
  context.connectionStatus = 'directOpening';
  queueRoom(undefined);
  renderPresence();
  directTransportKey(directEpoch, key).then((transportKey) => {
    if (directContext !== context || context.route !== route) return;
    queueRoom({ key: transportKey, name, peer, roomId });
  }).catch(() => {
    if (directContext !== context || context.route !== route) return;
    context.route = undefined;
    context.connectionStatus = 'directUnavailable';
    renderPresence();
  });
}

function chooseConversation(context, peer) {
  if (directContext !== context || !context.directEpoch) return;
  if (context.contacts.get(peer)?.room?.status !== 'accepted') return;
  if (context.peer !== peer || context.roomId) {
    context.chats?.watchActive(null);
    context.roomId = undefined;
    context.peer = peer;
    queueRoom(undefined);
    clearConversation();
  } else if (!isCurrent(session)) {
    context.route = undefined;
  }
  updateConversation(context);
  showChat(context);
}

function chooseRoomChat(context, roomId) {
  if (directContext !== context || !context.chats || !context.directEpoch) return;
  if (context.roomState.rooms.get(roomId)?.status !== 'accepted') return;
  if (context.roomId !== roomId || context.peer) {
    context.peer = '';
    context.roomId = roomId;
    context.openRoomSeen = false;
    context.route = undefined;
    context.confirmMember = undefined;
    directMember.value = '';
    queueRoom(undefined);
    clearConversation();
    context.chats.watchActive(roomId);
  } else if (!isCurrent(session)) {
    context.route = undefined;
  }
  updateConversation(context);
  showChat(context);
}

function showChat(context) {
  context.chatVisible = true;
  context.feedback = '';
  renderDirect();
  directOpen.focus({ preventScroll: true });
  markVisibleNotificationsRead(true);
}

function showRoomHome(context) {
  if (!context?.directEpoch) return;
  context.chatVisible = false;
  context.feedback = '';
  context.confirmEnd = '';
  renderDirect();
  roomHomeTitle.focus({ preventScroll: true });
  markVisibleNotificationsRead(true);
}

function leaveEndedConversation(context, feedback = 'directEnded') {
  context.peer = '';
  context.roomId = undefined;
  context.chatVisible = false;
  if (manageDialog.open) manageDialog.close();
  context.chats?.watchActive(null);
  context.feedback = feedback;
  clearConversation();
  updateConversation(context);
  renderDirect();
}

function renderDirect() {
  const context = directContext;
  const peer = context?.peer;
  const ready = Boolean(context?.directEpoch) && byId('welcome').hidden;
  const chatVisible = ready && Boolean(context?.chatVisible);
  roomHome.hidden = !ready || chatVisible;
  byId('chat').hidden = !chatVisible;
  roomSwitch.hidden = !chatVisible;
  const named = context?.roomId && (context.roomState.rooms.get(context.roomId) ?? context.roomState.active);
  roomTarget.textContent = peer ? t('roomPrivateWith').replace('{name}', () => avatarLabel(memberName(peer))) : named?.title ?? '';
  byId('avatar-name').textContent = context ? avatarLabel(context.name) : '';
  manageOpen.hidden = !context?.roomId;
  manageOpen.disabled = context?.roomState.active?.id !== context?.roomId;
  roomSwitch.classList.toggle('is-private', Boolean(peer || context?.roomId));
  const known = context ? [...context.contacts.entries()].filter(([, { room }]) => room && room.status !== 'removed') : [];
  const chats = context ? [...context.roomState.rooms.values()] : [];
  const pending = [
    ...known.filter(([, { room }]) => room.status === 'pending' && room.from !== context.self)
      .map(([name, { room }]) => `direct:${name}:${room.key}`),
    ...chats.filter(({ status }) => status === 'pending').map(({ id }) => `room:${id}`),
  ];
  directOpen.dataset.count = pending.length ? String(pending.length) : '';
  setConversationInviteAlerts(pending);
  const hasConversations = Boolean(known.length || chats.length);
  directStatus.textContent = t(context?.feedback || (context?.roomsUnavailable || context?.roomState.error ? 'roomFeatureUnavailable'
    : !hasConversations && !context?.roomState.loading ? 'directNoContacts' : ''));
  createSubmit.disabled = !context?.chats || Boolean(context.submitting);
  createInvite.disabled = Boolean(context?.submitting);
  roomNameInput.disabled = Boolean(context?.submitting);
  if (!context) return;
  if (manageDialog.open) {
    manageStatus.textContent = t(context.feedback);
    renderRoomManagement(context, named);
  }
  if (!roomHome.hidden) directContacts.replaceChildren(...[
    ...chats.sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || a.title.localeCompare(b.title))
      .map((chat) => roomChatItem(context, chat)),
    ...known.map(([other, contact]) => directContactItem(context, other, contact.room)),
  ].sort((a, b) => Number(b.dataset.pinned === 'true') - Number(a.dataset.pinned === 'true')));
}

function roomAction(context, label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = t(label);
  button.disabled = Boolean(context.submitting);
  if (label === 'directOpen' || label === 'directAccept') button.className = 'primary';
  button.addEventListener('click', action);
  return button;
}

function roomChatItem(context, chat) {
  const row = document.createElement('li');
  const title = document.createElement('strong');
  const status = document.createElement('span');
  const actions = document.createElement('div');
  row.className = 'direct-contact';
  title.textContent = chat.title;
  status.className = 'direct-contact-status';
  actions.className = 'direct-contact-actions';
  if (chat.status === 'pending') {
    status.textContent = t('roomInvitedBy').replace('{name}', () => avatarLabel(memberName(chat.owner)));
    const answer = (accept) => runDirectAction(context, async () => {
      await context.chats.respond(chat.id, accept);
    });
    actions.append(roomAction(context, 'directAccept', () => { void answer(true); }));
    actions.append(roomAction(context, 'directDecline', () => { void answer(false); }));
  } else {
    actions.append(roomAction(context, 'directOpen', () => chooseRoomChat(context, chat.id)));
  }
  if (chat.status === 'accepted') flagActions(context, row, actions, chat.id);
  row.append(title, status, actions);
  return row;
}

function renderRoomManagement(context, named) {
  const active = context.roomState.active;
  const room = active?.id === context.roomId ? active : undefined;
  const owner = room?.owner === context.self;
  manageTitle.textContent = named?.title ?? '';
  directForm.hidden = !owner;
  directForm.querySelector('button[type="submit"]').disabled = Boolean(context.submitting);
  roomMembers.replaceChildren();
  manageActions.replaceChildren();
  if (!room) return;

  for (const [key, status] of Object.entries(room.members).sort(([a], [b]) => a.localeCompare(b))) {
    const row = document.createElement('li');
    const name = document.createElement('strong');
    const role = document.createElement('span');
    row.className = 'direct-contact';
    name.textContent = avatarLabel(memberName(key));
    role.className = 'direct-contact-status';
    role.textContent = t(key === room.owner ? 'roomOwner' : status === 'pending' ? 'roomPendingMember' : 'roomParticipant');
    row.append(name, role);
    if (owner && key !== context.self) {
      const label = status === 'pending' ? 'directCancelInvite' : 'roomRemoveMember';
      row.append(roomAction(context, label, () => {
        void runDirectAction(context, async () => {
          await context.chats.remove(room.id, key, status);
          if (directContext === context) context.feedback = status === 'pending' ? 'directInviteCancelled' : 'roomRemovedMember';
        });
      }));
    }
    roomMembers.append(row);
  }

  if (context.confirmMember === room.id) {
    const hint = document.createElement('p');
    hint.className = 'direct-contact-status';
    hint.textContent = t(owner ? 'roomCloseHint' : 'roomLeaveHint');
    manageActions.append(hint, roomAction(context, owner ? 'roomCloseConfirm' : 'roomLeaveConfirm', () => {
      void runDirectAction(context, async () => {
        if (owner) await context.chats.close(room.id);
        else await context.chats.leave(room.id);
        if (directContext === context) leaveEndedConversation(context, owner ? 'roomClosed' : 'roomLeft');
      });
    }), roomAction(context, 'directEndCancel', () => { context.confirmMember = undefined; renderDirect(); }));
  } else {
    manageActions.append(roomAction(context, owner ? 'roomClose' : 'roomLeave', () => {
      context.confirmMember = room.id;
      renderDirect();
    }));
  }
}

function directContactItem(context, peer, room) {
  const li = document.createElement('li');
  const name = document.createElement('strong');
  const status = document.createElement('span');
  const actions = document.createElement('div');
  li.className = 'direct-contact';
  name.textContent = avatarLabel(memberName(peer));
  status.className = 'direct-contact-status';
  actions.className = 'direct-contact-actions';
  const button = (label, select) => actions.append(roomAction(context, label, select));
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
  if (room.status === 'accepted') flagActions(context, li, actions, peer);
  li.append(name, status, actions);
  return li;
}

function openRoomManagement() {
  const context = directContext;
  const active = context?.roomState.active;
  if (!context?.chatVisible || !active || active.id !== context.roomId || manageDialog.open) return;
  context.feedback = '';
  context.confirmMember = undefined;
  directMember.value = '';
  manageTitle.textContent = active.title;
  manageDialog.showModal();
  renderDirect();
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
  });
}

async function removeInvite(context, peer, room) {
  await runDirectAction(context, async () => {
    await removeDirectInvite(context.service, context.self, peer, room);
    if (directContext !== context) return;
    context.feedback = room.status === 'pending' ? 'directInviteCancelled' : 'directInviteRemoved';
    if (!roomHome.hidden) roomHomeTitle.focus({ preventScroll: true });
  });
}

async function endConversation(context, peer, room) {
  await runDirectAction(context, async () => {
    context.confirmEnd = '';
    await endDirectConversation(context.service, context.self, peer, room);
    if (directContext !== context) return;
    context.feedback = 'directEnded';
    if (!roomHome.hidden) roomHomeTitle.focus({ preventScroll: true });
  });
}

async function handleRoomCreate(event) {
  event.preventDefault();
  const context = directContext;
  if (!context?.chats || roomHome.hidden) return;
  const title = roomNameInput.value.trim();
  if (!title || title.length > roomNameInput.maxLength) {
    context.feedback = 'roomInvalidName';
    renderDirect();
    return;
  }
  const invite = createInvite.value.trim();
  const peer = normalizeMember(invite);
  if (invite && (!peer || peer === context.self)) {
    context.feedback = 'directInvalid';
    renderDirect();
    createInvite.focus();
    return;
  }
  await runDirectAction(context, async () => {
    await context.chats.create(title, peer ? [peer] : []);
    if (directContext !== context) return;
    createForm.reset();
    context.feedback = 'roomCreated';
  });
}

async function handleRoomInvite(event) {
  event.preventDefault();
  const context = directContext;
  const room = context?.roomState.active;
  if (!context?.chats || !room || room.id !== context.roomId || room.owner !== context.self) return;
  const peer = normalizeMember(directMember.value);
  if (!peer || peer === context.self) {
    context.feedback = 'directInvalid';
    renderDirect();
    return;
  }
  await runDirectAction(context, async () => {
    await context.chats.invite(room.id, peer);
    if (directContext !== context) return;
    directMember.value = '';
    context.feedback = 'directInvited';
    if (manageDialog.open) directMember.focus();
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
        if (directContext) {
          directContext.feedback = 'browserTestExitFailed';
          renderDirect();
        }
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
    const displayKey = `chat-hud.display-name.${identity.name}`;
    const displayFromHud = code && code === identity.grant ? cleanDisplayName(params.get('display')) : '';
    if (displayFromHud) preference(displayKey, displayFromHud);
    const displayName = displayFromHud || cleanDisplayName(preference(displayKey));
    hudAlert.connect(service, identity.grant);
    unsubscribe?.();
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => stopAccess('accessExpired'), identity.expiresAt - Date.now());
    unsubscribe = service.watch('room', (config) => {
      if (attempt !== accessAttempt) return;
      if (applyRoom(config, service, identity.name, displayName) && code && location.hash === accessHash) {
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

  const metadata = {
    name: active.name, displayName: directContext.displayNames.get(normalizeMember(active.name)),
    filename: cleanFilename(file.name, extension), mime,
  };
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
  if (!isCurrent(session) || !roomHome.hidden || manageDialog.open || helpDialog.open || attachmentViewer.open
    || gamesPanel.open || whiteboardPanel.open || youtubeDialog.matches(':modal')) return;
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
  const value = {
    name: active.name, displayName: directContext.displayNames.get(normalizeMember(active.name)),
    text, language: writingLanguage.value, ...(quoteDraft ? { quote: quoteDraft } : {}),
  };
  sendStatus = '';
  byId('send-status').textContent = '';
  active.sending = true;
  messageInput.readOnly = true;
  renderPresence();
  try {
    await active.channel.send(value);
    if (!isCurrent(active)) return;
    messageInput.value = '';
    setQuote(null);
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
  const element = createMessageElement(value.name, own, value.text);
  if (validAuthor(value.quote?.name) && typeof value.quote.text === 'string' && value.quote.text.length <= 160) {
    const quoted = document.createElement('blockquote');
    quoted.textContent = avatarLabel(value.quote.name) + ' · ' + value.quote.text;
    element.append(quoted);
  }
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
  for (const video of findYouTubeVideos(value.text)) element.append(createYouTubePreview(video));
  appendMessage(message);
}

function createYouTubePreview(video) {
  const button = document.createElement('button');
  const icon = document.createElement('span');
  const label = document.createElement('span');
  button.type = 'button';
  button.className = 'youtube-preview';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', 'youtube-dialog');
  icon.className = 'youtube-play-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '▶';
  label.dataset.text = 'youtubePlay';
  label.textContent = t('youtubePlay');
  button.append(icon, label);
  button.addEventListener('click', () => openYouTubePlayer(video, button));
  return button;
}

function openYouTubePlayer({ id, start }, trigger) {
  if (youtubeDialog.open && youtubeTrigger === trigger) {
    setYouTubePlayerMode(false);
    return;
  }
  const embed = new URL(`https://www.youtube-nocookie.com/embed/${id}`);
  const watch = new URL('https://www.youtube.com/watch');
  embed.search = new URLSearchParams({ autoplay: '1', playsinline: '1' });
  watch.searchParams.set('v', id);
  if (start > 0) {
    embed.searchParams.set('start', String(start));
    watch.searchParams.set('t', `${start}s`);
  }

  const frame = document.createElement('iframe');
  frame.title = t('youtubeVideo');
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
  frame.allowFullscreen = true;
  youtubeTrigger = trigger;
  youtubeExternal.href = watch.href;
  setYouTubePlayerMode(true);
  frame.src = embed.href;
  youtubePlayer.replaceChildren(frame);
}

function setYouTubePlayerMode(minimized) {
  if (youtubeDialog.open) {
    if (youtubeDialog.classList.contains('is-mini') === minimized) return;
    youtubeDialog.close();
  }
  youtubeDialog.classList.toggle('is-mini', minimized);
  youtubeMode.dataset.text = minimized ? 'youtubeExpand' : 'youtubeMinimize';
  youtubeMode.textContent = t(youtubeMode.dataset.text);
  if (minimized) {
    youtubeDialog.show();
    if (!messageInput.disabled) messageInput.focus({ preventScroll: true });
  } else {
    youtubeDialog.showModal();
  }
}

function closeYouTubePlayer() {
  if (youtubeDialog.open) youtubeDialog.close();
  youtubePlayer.replaceChildren();
  youtubeExternal.removeAttribute('href');
  youtubeTrigger = undefined;
}

function createMessageElement(name, own, excerpt) {
  const element = document.createElement('article');
  const header = document.createElement('p');
  element.className = own ? 'message own' : 'message';
  header.className = 'message-meta';
  header.dir = 'auto';
  header.textContent = avatarLabel(name);
  const reply = document.createElement('button');
  reply.type = 'button';
  reply.className = 'reply-action';
  reply.dataset.label = 'quote';
  reply.setAttribute('aria-label', t('quote'));
  reply.textContent = '↩';
  reply.addEventListener('click', () => {
    setQuote({ name, text: excerpt.slice(0, 160) });
    messageInput.focus();
  });
  element.append(reply, header);
  return element;
}

function addAttachment({ name, filename, mime }, bytes, own) {
  const element = createMessageElement(name, own, filename);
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
  if (youtubeTrigger && message.element.contains(youtubeTrigger)) closeYouTubePlayer();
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
      translator = import('./translation.js?v=14').then(({ createTranslator }) => createTranslator());
      translator.catch(() => { translator = undefined; });
    }
    const engine = await translator;
    if (!message.element.isConnected) return;
    pending.text = await engine.translate(message.text, message.language, target);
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
  if (followingLatest) markVisibleNotificationsRead();
});
const scrollObserver = new ResizeObserver(scrollToLatest);
scrollObserver.observe(conversation);
scrollObserver.observe(messageList);
readLanguage.addEventListener('change', () => {
  preference(appearanceOwner ? readLanguageKey + '.' + appearanceOwner : readLanguageKey, readLanguage.value);
  messages.forEach((message) => { message.showOriginal = false; });
  renderLanguage();
  scrollToLatest();
});
writingLanguage.addEventListener('change', () => { preference(appearanceOwner ? writeLanguageKey + '.' + appearanceOwner : writeLanguageKey, writingLanguage.value); });
unreadButton.addEventListener('click', () => {
  followingLatest = true;
  scrollToLatest();
  markMessagesRead();
});
for (const event of ['pointerenter', 'pointerdown', 'focusin']) {
  conversation.addEventListener(event, () => markVisibleNotificationsRead(true));
}
messageInput.addEventListener('focus', () => markVisibleNotificationsRead(true));
byId('room-home').addEventListener('pointerdown', () => markVisibleNotificationsRead(true));
byId('games-open').addEventListener('click', () => markVisibleNotificationsRead(true));
document.addEventListener('close', () => markVisibleNotificationsRead(), true);
document.addEventListener('visibilitychange', () => markVisibleNotificationsRead());
window.addEventListener('focus', () => markVisibleNotificationsRead());
settingsOpen.addEventListener('click', () => {
  byId('room-wall').hidden = !directContext?.chatVisible || !isCurrent(session);
  displayWall(session);
  settingsDialog.showModal();
});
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
byId('youtube-close').addEventListener('click', closeYouTubePlayer);
youtubeMode.addEventListener('click', () => setYouTubePlayerMode(!youtubeDialog.classList.contains('is-mini')));
youtubeDialog.addEventListener('close', () => { if (!youtubeDialog.open) closeYouTubePlayer(); });
attachmentViewer.addEventListener('close', () => {
  attachmentViewerImage.removeAttribute('src');
  viewedAttachment?.attachment.preview.parentElement?.focus();
  viewedAttachment = undefined;
});
reconnect.addEventListener('click', () => { void connectHud(); });
hudRetry.href = 'secondlife:///app/chat/578931427/hud-refresh-v9';
directOpen.addEventListener('click', () => showRoomHome(directContext));
manageOpen.addEventListener('click', openRoomManagement);
createForm.addEventListener('submit', (event) => { void handleRoomCreate(event); });
directForm.addEventListener('submit', (event) => { void handleRoomInvite(event); });
byId('room-manage-close').addEventListener('click', () => manageDialog.close());
manageDialog.addEventListener('close', () => {
  if (!roomSwitch.hidden && !manageOpen.hidden) manageOpen.focus();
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
