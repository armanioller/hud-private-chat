import { isBrowserTestOwner, memberName, normalizeMember, openFirebase } from '../access.js?v=5';
import { defaultTheme, newRoomKey, normalizeBackgroundImage, normalizeTheme, renderTheme, themeColors } from '../theme.js?v=7';

const byId = (id) => document.getElementById(id);
const adminStatus = byId('admin-status');
const login = byId('login');
const panel = byId('panel');
const memberList = byId('members');
const themeForm = byId('theme-form');
const submitLogin = byId('submit-login');
const submitTheme = byId('theme-save');
const backgroundImage = byId('background-image');
const colorInputs = {
  pageColor: byId('page-color'),
  surfaceColor: byId('surface-color'),
  textColor: byId('text-color'),
  barColor: byId('bar-color'),
};
const testLogin = new URLSearchParams(location.search).get('teste') === '1';
if (testLogin) {
  byId('admin-title').textContent = 'Teste do chat no navegador';
  document.title = 'Teste do chat · Chat HUD';
}
let service;
let activeAdmin;
let stopWatching = [];
let authChange = 0;
let themeDirty = false;
let colorOverrides = {};
let savedTheme;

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
  backgroundImage.setCustomValidity('');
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

function renderMembers(members) {
  memberList.replaceChildren();
  for (const key of Object.keys(members ?? {}).sort()) {
    const line = document.createElement('li');
    const name = document.createElement('span');
    const remove = document.createElement('button');
    name.textContent = memberName(key);
    remove.type = 'button';
    remove.textContent = 'Remover';
    remove.setAttribute('aria-label', `Remover ${name.textContent}`);
    remove.addEventListener('click', async () => {
      if (!activeAdmin) return;
      remove.disabled = true;
      try {
        await service.update({ [`members/${key}`]: null, 'room/key': newRoomKey() });
        byId('member-status').textContent = 'Acesso removido.';
      } catch {
        byId('member-status').textContent = 'Falha ao remover o avatar.';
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
  applySavedTheme(defaultTheme);
  if (!user) return;
  adminStatus.textContent = 'Verificando acesso…';
  try {
    const isAdmin = await service.get(`admins/${user.uid}`) === true;
    const canEnter = isAdmin && (!testLogin || await isBrowserTestOwner(user));
    if (version !== authChange) return;
    if (!canEnter) {
      adminStatus.textContent = isAdmin ? 'Esta conta não tem acesso ao teste.' : 'Esta conta não tem acesso ao painel.';
      await service.signOut();
      return;
    }
    if (!await service.get('room')) await service.set('room', { key: newRoomKey(), theme: defaultTheme });
    if (version !== authChange) return;
    if (testLogin) {
      location.replace('../?teste=1');
      return;
    }
    activeAdmin = user.uid;
    stopWatching = [
      service.watch('members', renderMembers, watchFailed),
      service.watch('room/theme', applySavedTheme, watchFailed),
    ];
    adminStatus.textContent = '';
    panel.hidden = false;
  } catch {
    if (version !== authChange) return;
    adminStatus.textContent = 'Falha ao abrir o painel. Saia e entre novamente.';
  }
}

function watchFailed() {
  activeAdmin = undefined;
  panel.hidden = true;
  adminStatus.textContent = 'Acesso ao painel indisponível. Saia e entre novamente.';
}

login.addEventListener('submit', async (event) => {
  event.preventDefault();
  submitLogin.disabled = true;
  adminStatus.textContent = 'Entrando…';
  try {
    await service.signIn(byId('email').value.trim(), byId('password').value);
  } catch {
    adminStatus.textContent = 'Não foi possível entrar. Confira o e-mail e a senha.';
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
    adminStatus.textContent = 'Se o e-mail estiver cadastrado, você receberá um link para definir sua senha.';
  } catch {
    adminStatus.textContent = 'Não foi possível pedir o link. Tente novamente.';
  } finally {
    button.disabled = false;
  }
});

byId('logout').addEventListener('click', async () => {
  try {
    await service.signOut();
    adminStatus.textContent = '';
  } catch {
    adminStatus.textContent = 'Não foi possível sair. Tente novamente.';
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
    status.textContent = 'Digite o nome de usuário do avatar, sem apelidos ou símbolos.';
    return;
  }
  try {
    await service.set(`members/${key}`, { label: memberName(key) });
    if (input.value === enteredName) input.value = '';
    status.textContent = 'Avatar autorizado.';
  } catch {
    status.textContent = 'Falha ao adicionar o avatar.';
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

themeForm.addEventListener('input', () => {
  backgroundImage.setCustomValidity('');
  themeDirty = true;
  updatePreview();
});

themeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!activeAdmin || submitTheme.disabled) return;
  const theme = themeValues();
  const status = byId('theme-status');
  if (!byId('title').value.trim()) {
    status.textContent = 'Digite um título para o chat.';
    return;
  }
  if (backgroundImage.value.trim() && !normalizeBackgroundImage(backgroundImage.value)) {
    backgroundImage.setCustomValidity('Informe um link HTTPS direto da imagem, com até 500 caracteres.');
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
    status.textContent = 'Aparência salva.';
  } catch {
    if (version === authChange) status.textContent = 'Falha ao salvar a aparência.';
  } finally {
    if (version === authChange) submitTheme.disabled = false;
  }
});

applySavedTheme(defaultTheme);
openFirebase('hud-admin').then((connection) => {
  service = connection;
  byId('reset-password').disabled = false;
  service.onAuthChanged(updateLogin);
}).catch((error) => {
  adminStatus.textContent = error.code === 'hud/setup'
    ? 'Configure o projeto Firebase para ativar o painel.'
    : 'Não foi possível conectar ao Firebase.';
});
