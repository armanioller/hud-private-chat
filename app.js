import { copy, languages } from './copy.js?v=5';
import { authorizeHud, isBrowserTestOwner, openFirebase } from './access.js?v=5';
import { renderTheme, roomKeyPattern } from './theme.js';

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
const messageInput = byId('message');
const sendButton = byId('send');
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

function preference(value) {
  try {
    if (value === undefined) return localStorage.getItem('chat-hud.language');
    localStorage.setItem('chat-hud.language', value);
  } catch {
    // A viewer may disable local storage.
  }
}

const deviceLanguage = navigator.language?.toLowerCase().split('-')[0];
readLanguage.value = [preference(), deviceLanguage, 'en'].find((language) => languages.includes(language));
writingLanguage.value = readLanguage.value;

function t(key) {
  return copy[readLanguage.value][key] ?? '';
}

function renderPresence() {
  if (!session) return;
  const total = Object.keys(session.room.getPeers()).length + 1;
  const key = session.networkIssue && total === 1 ? 'networkIssue' : total === 1 ? 'waiting' : 'online';
  byId('presence').textContent = t(key).replace('{count}', String(total));
  sendButton.disabled = total === 1 || session.sending;
}

function renderLanguage() {
  document.documentElement.lang = readLanguage.value === 'pt' ? 'pt-BR' : readLanguage.value;
  document.querySelectorAll('[data-text]').forEach((node) => { node.textContent = t(node.dataset.text); });
  document.querySelectorAll('[data-placeholder]').forEach((node) => { node.placeholder = t(node.dataset.placeholder); });
  document.querySelectorAll('[data-label]').forEach((node) => { node.setAttribute('aria-label', t(node.dataset.label)); });
  renderJoinStatus();
  byId('send-status').textContent = t(sendStatus);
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
  messageInput.readOnly = false;
  if (old) await old.room.leave().catch(console.warn);
  if (!next || requestedRoom !== next) return;
  const rtc = await import('./vendor/rtc.js');
  if (requestedRoom !== next) return;
  const room = rtc.joinRoom({ appId: 'sl-chat-hud-v2', password: next.key.slice(32) }, next.key.slice(0, 32));
  const channel = room.makeAction('hud-chat-v2');
  const joined = { ...next, room, channel, networkIssue: false, sending: false };
  session = joined;
  channel.onReceive(({ byteLength }) => byteLength <= 4096);
  channel.onMessage((value) => {
    if (session === joined && validMessage(value)) addMessage(value, false);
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
  const empty = byId('empty');
  conversation.replaceChildren(empty);
  empty.hidden = false;
  messages.length = 0;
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

function validMessage(value) {
  return value && typeof value.name === 'string' && value.name.trim().length > 0 && value.name.length <= 63
    && typeof value.text === 'string' && value.text.trim().length > 0 && value.text.length <= 500
    && languages.includes(value.language);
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
  const sticky = own || nearBottom();
  const element = document.createElement('article');
  const header = document.createElement('p');
  const body = document.createElement('p');
  const note = document.createElement('small');
  const toggle = document.createElement('button');
  element.className = own ? 'message own' : 'message';
  header.className = 'message-meta';
  body.className = 'message-body';
  body.dir = 'auto';
  note.className = 'translation-note';
  toggle.className = 'translation-button';
  toggle.type = 'button';
  const message = { ...value, own, element, header, body, note, toggle, results: new Map(), showOriginal: false };
  toggle.addEventListener('click', () => {
    const result = message.results.get(readLanguage.value);
    if (result?.state === 'failed') message.results.delete(readLanguage.value);
    else message.showOriginal = !message.showOriginal;
    renderMessage(message);
  });
  element.append(header, body, note, toggle);
  byId('empty').hidden = true;
  conversation.append(element);
  messages.push(message);
  if (messages.length > 100) messages.shift().element.remove();
  renderMessage(message);
  if (sticky) conversation.scrollTop = conversation.scrollHeight;
}

function nearBottom() {
  return conversation.scrollHeight - conversation.clientHeight - conversation.scrollTop < 40;
}

function renderMessage(message) {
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
  message.header.textContent = message.own ? t('you') : message.name;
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
    const sticky = nearBottom();
    renderMessage(message);
    if (sticky) conversation.scrollTop = conversation.scrollHeight;
  }
}

readLanguage.addEventListener('change', () => {
  writingLanguage.value = readLanguage.value;
  preference(readLanguage.value);
  messages.forEach((message) => { message.showOriginal = false; });
  renderLanguage();
  conversation.scrollTop = conversation.scrollHeight;
});
byId('compose').addEventListener('submit', sendMessage);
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
