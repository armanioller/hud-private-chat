import { copy, languages } from './copy.js';

const byId = (id) => document.getElementById(id);
const readLanguage = byId('language');
const writingLanguage = byId('writing-language');
const nickname = byId('nickname');
const pastedInvite = byId('pasted-invite');
const joinButton = byId('join-button');
const conversation = byId('conversation');
const messageInput = byId('message');
const sendButton = byId('send');
const invitePanel = byId('invite-panel');
const inviteLink = byId('invite-link');

const tokenPattern = /^[a-f0-9]{64}$/;
const readHash = () => new URLSearchParams(location.hash.slice(1)).get('room') ?? '';
const supported = window.isSecureContext && typeof RTCPeerConnection === 'function' && Boolean(window.crypto?.subtle);
let inviteToken = readHash();
let pasteMode = false;
let joining = false;
let leaving = false;
let session;
let joinStatus = '';
let copyStatus = '';
let sendStatus = '';
let translator;
const messages = [];

function preference(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(`chat-hud.${key}`);
    localStorage.setItem(`chat-hud.${key}`, value);
  } catch {
    // A viewer may disable persistent browser storage.
  }
}

const deviceLanguage = navigator.language?.toLowerCase().split('-')[0];
readLanguage.value = [preference('language'), deviceLanguage, 'en'].find((language) => languages.includes(language));
writingLanguage.value = readLanguage.value;
nickname.value = preference('name') ?? '';

function t(key) {
  return copy[readLanguage.value][key] ?? '';
}

function roomLink(token) {
  const url = new URL(location.href);
  url.hash = token ? `room=${token}` : '';
  return url.href;
}

function renderEntry() {
  const invalid = Boolean(inviteToken) && !tokenPattern.test(inviteToken);
  const invited = Boolean(inviteToken) || pasteMode;
  byId('welcome-title').textContent = t(invited ? 'joinTitle' : 'createTitle');
  byId('welcome-description').textContent = t(invited ? 'joinDescription' : 'createDescription');
  byId('paste-invite').hidden = !pasteMode;
  pastedInvite.required = pasteMode;
  byId('have-invite').hidden = invited || !supported;
  byId('reset-invite').hidden = !invited;
  byId('reset-invite').disabled = joining || leaving;
  joinButton.textContent = t(joining ? 'joining' : invited ? 'enterRoom' : 'createRoom');
  joinButton.disabled = !supported || invalid || joining || leaving;
  byId('join-status').textContent = t(!supported ? 'unsupported' : invalid ? 'badInvite' : joinStatus);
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
  byId('copy-status').textContent = t(copyStatus);
  byId('send-status').textContent = t(sendStatus);
  renderEntry();
  renderPresence();
  messages.forEach(renderMessage);
}

function pastedToken(value) {
  const candidate = value.trim();
  if (tokenPattern.test(candidate)) return candidate;
  try {
    const url = new URL(candidate);
    return new URLSearchParams(url.hash.slice(1)).get('room') ?? '';
  } catch {
    return '';
  }
}

function createToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function joinRoom(event) {
  event.preventDefault();
  if (joining || leaving || session || !supported) return;
  const name = nickname.value.trim();
  if (!name) {
    nickname.focus();
    joinStatus = 'missingName';
    renderEntry();
    return;
  }
  const creating = !inviteToken && !pasteMode;
  const token = creating ? createToken() : inviteToken || pastedToken(pastedInvite.value);
  if (!tokenPattern.test(token)) {
    joinStatus = 'badInvite';
    renderEntry();
    pastedInvite.focus();
    return;
  }

  joining = true;
  joinStatus = '';
  renderEntry();
  let room;
  try {
    const rtc = await import('./vendor/rtc.js');
    room = rtc.joinRoom({ appId: 'sl-chat-hud-v1', password: token.slice(32) }, token.slice(0, 32));
    const channel = room.makeAction('hud-chat-v1');
    const joined = { room, channel, name, networkIssue: false, sending: false };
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
    room.onError((error) => {
      if (session !== joined) return;
      console.warn(error.message);
      joined.networkIssue = true;
      renderPresence();
    });

    inviteToken = token;
    pasteMode = false;
    pastedInvite.value = '';
    preference('name', name);
    history.replaceState(null, '', roomLink(token));
    inviteLink.value = roomLink(token);
    byId('welcome').hidden = true;
    byId('chat').hidden = false;
    renderPresence();
    toggleInvite(creating);
    messageInput.focus();
  } catch (error) {
    console.warn(error);
    session = undefined;
    if (room) await room.leave().catch(console.warn);
    joinStatus = 'joinFailed';
  } finally {
    joining = false;
    renderEntry();
  }
}

function toggleInvite(open) {
  invitePanel.hidden = !open;
  byId('invite').setAttribute('aria-expanded', String(open));
  copyStatus = '';
  byId('copy-status').textContent = '';
}

async function leaveRoom(clearInvite = true) {
  if (!session || leaving) return;
  const { room } = session;
  session = undefined;
  leaving = true;
  if (clearInvite) history.replaceState(null, '', roomLink(''));
  inviteToken = readHash();
  pasteMode = false;
  joinStatus = '';
  sendStatus = '';
  byId('send-status').textContent = '';
  messageInput.value = '';
  messageInput.readOnly = false;
  const empty = byId('empty');
  conversation.replaceChildren(empty);
  empty.hidden = false;
  messages.length = 0;
  toggleInvite(false);
  byId('chat').hidden = true;
  byId('welcome').hidden = false;
  renderEntry();
  nickname.focus();
  try {
    await room.leave();
  } finally {
    leaving = false;
    renderEntry();
  }
}

function validMessage(value) {
  return value && typeof value.name === 'string' && value.name.trim().length > 0 && value.name.length <= 32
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
  preference('language', readLanguage.value);
  messages.forEach((message) => { message.showOriginal = false; });
  renderLanguage();
  conversation.scrollTop = conversation.scrollHeight;
});
byId('join-form').addEventListener('submit', joinRoom);
byId('have-invite').addEventListener('click', () => {
  joinStatus = '';
  pasteMode = true;
  renderEntry();
  pastedInvite.focus();
});
byId('reset-invite').addEventListener('click', () => {
  history.replaceState(null, '', roomLink(''));
  inviteToken = '';
  pasteMode = false;
  pastedInvite.value = '';
  joinStatus = '';
  renderEntry();
  nickname.focus();
});
byId('invite').addEventListener('click', () => {
  toggleInvite(invitePanel.hidden);
  if (!invitePanel.hidden) inviteLink.focus();
});
byId('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(inviteLink.value);
    copyStatus = 'copied';
  } catch {
    inviteLink.focus();
    inviteLink.select();
    copyStatus = 'copyManually';
  }
  byId('copy-status').textContent = t(copyStatus);
});
byId('compose').addEventListener('submit', sendMessage);
byId('leave').addEventListener('click', () => { void leaveRoom().catch(console.warn); });
window.addEventListener('hashchange', () => {
  if (session && inviteToken !== readHash()) {
    void leaveRoom(false).catch(console.warn);
  } else if (!session) {
    inviteToken = readHash();
    pasteMode = false;
    joinStatus = '';
    renderEntry();
  }
});
renderLanguage();
