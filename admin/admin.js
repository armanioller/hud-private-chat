import { isBrowserTestOwner, memberName, normalizeMember, openFirebase } from '../access.js?v=5';
import { defaultTheme, newRoomKey, renderTheme } from '../theme.js';

const byId = (id) => document.getElementById(id);
const adminStatus = byId('admin-status');
const login = byId('login');
const panel = byId('panel');
const memberList = byId('members');
const themeForm = byId('theme-form');
const submitLogin = byId('submit-login');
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

function themeValues() {
  return {
    title: byId('title').value.trim(),
    mode: byId('mode').value,
    accent: byId('accent').value,
    textSize: Number(byId('text-size').value),
  };
}

function setTheme(values) {
  const theme = { ...defaultTheme, ...values };
  byId('title').value = theme.title;
  byId('mode').value = theme.mode;
  byId('accent').value = theme.accent;
  byId('text-size').value = theme.textSize;
  renderTheme(theme, byId('preview'));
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
      service.watch('room/theme', (theme) => { if (!themeDirty) setTheme(theme); }, watchFailed),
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

themeForm.addEventListener('input', () => {
  themeDirty = true;
  renderTheme(themeValues(), byId('preview'));
});

themeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!activeAdmin) return;
  const theme = themeValues();
  const status = byId('theme-status');
  if (!theme.title) {
    status.textContent = 'Digite um título para o chat.';
    return;
  }
  try {
    await service.set('room/theme', theme);
    themeDirty = JSON.stringify(themeValues()) !== JSON.stringify(theme);
    status.textContent = 'Aparência salva.';
  } catch {
    status.textContent = 'Falha ao salvar a aparência.';
  }
});

setTheme(defaultTheme);
openFirebase('hud-admin').then((connection) => {
  service = connection;
  byId('reset-password').disabled = false;
  service.onAuthChanged(updateLogin);
}).catch((error) => {
  adminStatus.textContent = error.code === 'hud/setup'
    ? 'Configure o projeto Firebase para ativar o painel.'
    : 'Não foi possível conectar ao Firebase.';
});
