import { isBrowserTestOwner, memberName, normalizeMember, openFirebase } from '../access.js?v=5';
import { defaultTheme, newRoomKey, normalizeBackgroundImage, normalizeTheme, renderTheme, themeColors } from '../theme.js?v=8';
import { adminCopy } from './copy.js?v=10';

const byId = (id) => document.getElementById(id);
const adminStatus = byId('admin-status');
const login = byId('login');
const panel = byId('panel');
const memberList = byId('members');
const themeForm = byId('theme-form');
const submitLogin = byId('submit-login');
const submitTheme = byId('theme-save');
const backgroundImage = byId('background-image');
const languageSelect = byId('admin-language');
const groupControl = byId('group-enabled');
const colorInputs = {
  pageColor: byId('page-color'),
  surfaceColor: byId('surface-color'),
  textColor: byId('text-color'),
  barColor: byId('bar-color'),
  scrollbarColor: byId('scrollbar-color'),
};
const testLogin = new URLSearchParams(location.search).get('teste') === '1';
const validationInputs = {
  email: 'emailInvalid',
  password: 'passwordRequired',
  member: 'invalidMember',
  title: 'titleRequired',
  'text-size': 'textSizeInvalid',
  'background-image': 'imageInvalid',
};
const languageKey = 'chat-hud.admin-language';
let language = preferredLanguage();
let service;
let activeAdmin;
let stopWatching = [];
let authChange = 0;
let themeDirty = false;
let colorOverrides = {};
let savedTheme;
let roomConfig;
let groupSaving = false;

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

function themeValues() {
  return normalizeTheme({
    title: byId('title').value,
    mode: byId('mode').value,
    accent: byId('accent').value,
    textSize: byId('text-size').value,
    density: byId('density').value,
    backgroundImage: backgroundImage.value,
    backgroundOpacity: byId('background-opacity').value,
    ...colorOverrides,
  });
}

function updatePreview(theme = themeValues()) {
  const colors = themeColors(theme);
  for (const [field, input] of Object.entries(colorInputs)) {
    if (input.value !== colors[field]) input.value = colors[field];
  }
  byId('background-opacity-value').value = `${theme.backgroundOpacity}%`;
  renderTheme(theme, byId('preview'));
}

function setThemeForm(theme) {
  byId('title').value = theme.title;
  byId('mode').value = theme.mode;
  byId('accent').value = theme.accent;
  byId('text-size').value = theme.textSize;
  byId('density').value = theme.density;
  backgroundImage.value = theme.backgroundImage ?? '';
  for (const id of ['title', 'text-size', 'background-image']) byId(id).setCustomValidity('');
  byId('background-opacity').value = theme.backgroundOpacity;
  colorOverrides = Object.fromEntries(Object.keys(colorInputs).filter((field) => theme[field]).map((field) => [field, theme[field]]));
  updatePreview(theme);
}

function applySavedTheme(values) {
  savedTheme = normalizeTheme(values);
  renderTheme(savedTheme);
  if (themeDirty) updatePreview();
  else setThemeForm(savedTheme);
}

function renderGroupControl() {
  groupControl.disabled = !activeAdmin || !roomConfig || groupSaving;
  if (!groupSaving) groupControl.checked = Boolean(roomConfig && roomConfig.groupEnabled !== false);
}

function applyRoomConfig(room) {
  if (!groupSaving && roomConfig && (roomConfig.groupEnabled !== false) !== (room?.groupEnabled !== false)) {
    showStatus(byId('group-status'));
  }
  roomConfig = room;
  renderGroupControl();
  applySavedTheme(room?.theme);
}

async function revokeMember(key, version) {
  const room = await service.get('room');
  if (version !== authChange || !activeAdmin) return;
  if (!room) throw new Error('Room configuration is missing.');
  const groupEnabled = room.groupEnabled !== false;
  const changes = {
    [`members/${key}`]: null,
    'room/key': groupEnabled ? newRoomKey() : null,
    'room/directEpoch': newRoomKey(),
  };
  try {
    await service.update(changes);
  } catch (error) {
    if (version !== authChange || !activeAdmin) return;
    const current = await service.get('room');
    if (version !== authChange || !activeAdmin) return;
    if (!current || (current.groupEnabled !== false) === groupEnabled) throw error;
    changes['room/key'] = groupEnabled ? null : newRoomKey();
    await service.update(changes);
  }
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
  themeDirty = false;
  submitTheme.disabled = false;
  roomConfig = undefined;
  groupSaving = false;
  renderGroupControl();
  showStatus(byId('group-status'));
  applySavedTheme(defaultTheme);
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
      room = { key: newRoomKey(), theme: defaultTheme, groupEnabled: true, directEpoch: newRoomKey() };
      await service.set('room', room);
    }
    if (version !== authChange) return;
    if (testLogin) {
      location.replace('../?teste=1');
      return;
    }
    activeAdmin = user.uid;
    applyRoomConfig(room);
    const reportWatchFailure = () => {
      if (version === authChange) watchFailed();
    };
    stopWatching = [
      service.watch('members', (members) => {
        if (version === authChange && activeAdmin) renderMembers(members);
      }, reportWatchFailure),
      service.watch('room', (current) => {
        if (version === authChange && activeAdmin) applyRoomConfig(current);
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
  renderGroupControl();
  panel.hidden = true;
  showStatus(adminStatus, 'watchFailed');
}

groupControl.addEventListener('change', async () => {
  if (!activeAdmin || !roomConfig || groupSaving) return;
  const status = byId('group-status');
  const version = authChange;
  const enabled = groupControl.checked;
  groupSaving = true;
  renderGroupControl();
  showStatus(status, 'groupSaving');
  try {
    const current = await service.get('room');
    if (version !== authChange || !activeAdmin) return;
    if (!current) throw new Error('Room configuration is missing.');
    if ((current.groupEnabled !== false) !== enabled) {
      const changes = { 'room/groupEnabled': enabled, 'room/key': enabled ? newRoomKey() : null };
      if (!current.directEpoch) changes['room/directEpoch'] = newRoomKey();
      await service.update(changes);
    } else {
      applyRoomConfig(current);
    }
    if (version === authChange && activeAdmin) {
      showStatus(status, enabled ? 'groupEnabled' : 'groupDisabled');
    }
  } catch {
    if (version === authChange && activeAdmin) showStatus(status, 'groupSaveFailed');
  } finally {
    if (version === authChange) {
      groupSaving = false;
      renderGroupControl();
    }
  }
});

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

for (const [field, input] of Object.entries(colorInputs)) {
  input.addEventListener('input', () => {
    delete colorOverrides[field];
    const defaults = themeColors({ ...colorOverrides, mode: byId('mode').value, accent: byId('accent').value });
    if (input.value !== defaults[field]) colorOverrides[field] = input.value;
  });
}

byId('theme-reset-colors').addEventListener('click', () => {
  colorOverrides = {};
  byId('accent').value = defaultTheme.accent;
  themeDirty = true;
  updatePreview();
});

byId('bar-use-accent').addEventListener('click', () => {
  delete colorOverrides.barColor;
  themeDirty = true;
  updatePreview();
});

byId('scrollbar-use-accent').addEventListener('click', () => {
  delete colorOverrides.scrollbarColor;
  themeDirty = true;
  updatePreview();
});

themeForm.addEventListener('input', () => {
  themeDirty = true;
  updatePreview();
});

themeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!activeAdmin || submitTheme.disabled) return;
  const theme = themeValues();
  const status = byId('theme-status');
  if (!byId('title').value.trim()) {
    showStatus(status, 'titleRequired');
    return;
  }
  if (backgroundImage.value.trim() && !normalizeBackgroundImage(backgroundImage.value)) {
    backgroundImage.setCustomValidity(text('imageInvalid'));
    backgroundImage.reportValidity();
    return;
  }
  const version = authChange;
  submitTheme.disabled = true;
  try {
    await service.set('room/theme', theme);
    if (version !== authChange) return;
    themeDirty = JSON.stringify(themeValues()) !== JSON.stringify(theme);
    if (!themeDirty) setThemeForm(savedTheme);
    showStatus(status, 'themeSaved');
  } catch {
    if (version === authChange) showStatus(status, 'themeSaveFailed');
  } finally {
    if (version === authChange) submitTheme.disabled = false;
  }
});

renderLanguage();
applySavedTheme(defaultTheme);
openFirebase('hud-admin').then((connection) => {
  service = connection;
  byId('reset-password').disabled = false;
  service.onAuthChanged(updateLogin);
}).catch((error) => {
  showStatus(adminStatus, error.code === 'hud/setup' ? 'setupRequired' : 'connectFailed');
});
