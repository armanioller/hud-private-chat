import { isBrowserTestOwner, memberName, normalizeMember, openFirebase } from '../access.js?v=5';
import { defaultTheme, newRoomKey } from '../theme.js?v=8';
import { adminCopy } from './copy.js?v=14';

const byId = (id) => document.getElementById(id);
const adminStatus = byId('admin-status');
const login = byId('login');
const panel = byId('panel');
const memberList = byId('members');
const submitLogin = byId('submit-login');
const languageSelect = byId('admin-language');
const testLogin = new URLSearchParams(location.search).get('teste') === '1';
const validationInputs = {
  email: 'emailInvalid',
  password: 'passwordRequired',
  member: 'invalidMember',
};
const languageKey = 'chat-hud.admin-language';
let language = preferredLanguage();
let service;
let activeAdmin;
let stopWatching = [];
let authChange = 0;

function preferredLanguage() {
  let saved = [];
  try {
    saved = [localStorage.getItem(languageKey), localStorage.getItem('chat-hud.language')];
  } catch {
    // Some embedded viewers disable storage.
  }
  const candidates = [...saved, ...(navigator.languages ?? []), navigator.language];
  return candidates
    .map((code) => code?.toLowerCase().split('-')[0])
    .find((code) => Object.hasOwn(adminCopy, code)) ?? 'en';
}

function text(key) {
  return adminCopy[language][key];
}

function showStatus(element, key) {
  if (key) element.dataset.adminCopy = key;
  else delete element.dataset.adminCopy;
  element.textContent = key ? text(key) : '';
}

function localizeRemove(button) {
  button.textContent = text('remove');
  button.setAttribute('aria-label', text('removeName').replace('{name}', button.dataset.member));
}

function renderLanguage() {
  document.documentElement.lang = language === 'pt' ? 'pt-BR' : language;
  languageSelect.value = language;
  const heading = text(testLogin ? 'testTitle' : 'administration');
  byId('admin-title').textContent = heading;
  document.title = `${heading} · Chat HUD`;
  document.querySelectorAll('[data-admin-copy]').forEach((node) => {
    node.textContent = text(node.dataset.adminCopy);
  });
  document.querySelectorAll('[data-admin-label]').forEach((node) => {
    node.setAttribute('aria-label', text(node.dataset.adminLabel));
  });
  document.querySelectorAll('[data-admin-placeholder]').forEach((node) => {
    node.placeholder = text(node.dataset.adminPlaceholder);
  });
  memberList.querySelectorAll('button[data-member]').forEach(localizeRemove);
  for (const [id, key] of Object.entries(validationInputs)) {
    const input = byId(id);
    if (input.validity.customError) input.setCustomValidity(text(key));
  }
}

languageSelect.addEventListener('change', () => {
  language = languageSelect.value;
  try {
    localStorage.setItem(languageKey, language);
  } catch {
    // The language can still change for this visit.
  }
  renderLanguage();
});

for (const [id, key] of Object.entries(validationInputs)) {
  const input = byId(id);
  input.addEventListener('invalid', () => input.setCustomValidity(text(key)));
  input.addEventListener('input', () => input.setCustomValidity(''));
}

async function revokeMember(key, version) {
  const room = await service.get('room');
  if (version !== authChange || !activeAdmin) return;
  if (!room) throw new Error('Room configuration is missing.');
  await service.update({
    [`members/${key}`]: null,
    'room/key': null,
    'room/groupEnabled': false,
    'room/directEpoch': newRoomKey(),
  });
}

function renderMembers(members) {
  memberList.replaceChildren();
  for (const key of Object.keys(members ?? {}).sort()) {
    const line = document.createElement('li');
    const name = document.createElement('span');
    const remove = document.createElement('button');
    name.textContent = memberName(key);
    remove.type = 'button';
    remove.dataset.member = name.textContent;
    localizeRemove(remove);
    remove.addEventListener('click', async () => {
      if (!activeAdmin) return;
      const version = authChange;
      remove.disabled = true;
      try {
        await revokeMember(key, version);
        if (version === authChange && activeAdmin) showStatus(byId('member-status'), 'memberRemoved');
      } catch {
        if (version !== authChange || !activeAdmin) return;
        showStatus(byId('member-status'), 'removeFailed');
        remove.disabled = false;
      }
    });
    line.append(name, remove);
    memberList.append(line);
  }
}

async function updateLogin(user) {
  const version = ++authChange;
  stopWatching.forEach((stop) => stop());
  stopWatching = [];
  activeAdmin = undefined;
  panel.hidden = true;
  byId('logout').hidden = !user;
  login.hidden = Boolean(user);
  submitLogin.disabled = Boolean(user);
  if (!user) return;
  showStatus(adminStatus, 'checkingAccess');
  try {
    const isAdmin = await service.get(`admins/${user.uid}`) === true;
    const canEnter = isAdmin && (!testLogin || await isBrowserTestOwner(user));
    if (version !== authChange) return;
    if (!canEnter) {
      showStatus(adminStatus, isAdmin ? 'testDenied' : 'adminDenied');
      await service.signOut();
      return;
    }
    let room = await service.get('room');
    if (version !== authChange) return;
    if (!room) {
      room = { theme: defaultTheme, groupEnabled: false, directEpoch: newRoomKey() };
      await service.set('room', room);
    } else if (room.groupEnabled !== false || room.key) {
      const changes = { 'room/groupEnabled': false, 'room/key': null };
      if (!room.directEpoch || room.directEpoch === room.key) changes['room/directEpoch'] = newRoomKey();
      await service.update(changes);
    }
    if (version !== authChange) return;
    if (testLogin) {
      location.replace('../?teste=1');
      return;
    }
    activeAdmin = user.uid;
    const reportWatchFailure = () => {
      if (version === authChange) watchFailed();
    };
    stopWatching = [
      service.watch('members', (members) => {
        if (version === authChange && activeAdmin) renderMembers(members);
      }, reportWatchFailure),
    ];
    showStatus(adminStatus);
    panel.hidden = false;
  } catch {
    if (version !== authChange) return;
    showStatus(adminStatus, 'adminOpenFailed');
  }
}

function watchFailed() {
  activeAdmin = undefined;
  panel.hidden = true;
  showStatus(adminStatus, 'watchFailed');
}

login.addEventListener('submit', async (event) => {
  event.preventDefault();
  submitLogin.disabled = true;
  showStatus(adminStatus, 'signingIn');
  try {
    await service.signIn(byId('email').value.trim(), byId('password').value);
  } catch {
    showStatus(adminStatus, 'signInFailed');
    submitLogin.disabled = false;
  } finally {
    byId('password').value = '';
  }
});

byId('reset-password').addEventListener('click', async () => {
  const email = byId('email');
  if (!email.reportValidity()) return;
  const button = byId('reset-password');
  button.disabled = true;
  try {
    await service.resetPassword(email.value.trim());
    showStatus(adminStatus, 'resetSent');
  } catch {
    showStatus(adminStatus, 'resetFailed');
  } finally {
    button.disabled = false;
  }
});

byId('logout').addEventListener('click', async () => {
  try {
    await service.signOut();
    showStatus(adminStatus);
  } catch {
    showStatus(adminStatus, 'signOutFailed');
  }
});

byId('member-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!activeAdmin) return;
  const input = byId('member');
  const status = byId('member-status');
  const enteredName = input.value;
  const key = normalizeMember(enteredName);
  if (!key) {
    showStatus(status, 'invalidMember');
    return;
  }
  try {
    await service.set(`members/${key}`, { label: memberName(key) });
    if (input.value === enteredName) input.value = '';
    showStatus(status, 'memberAdded');
  } catch {
    showStatus(status, 'memberAddFailed');
  }
});

renderLanguage();

openFirebase('hud-admin').then((connection) => {
  service = connection;
  byId('reset-password').disabled = false;
  service.onAuthChanged(updateLogin);
}).catch((error) => {
  showStatus(adminStatus, error.code === 'hud/setup' ? 'setupRequired' : 'connectFailed');
});
