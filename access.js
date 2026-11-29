import { firebaseConfig } from './firebase-config.js?v=5';

const grantPattern = /^[a-f0-9-]{36}$/;
const sessionLifetime = 12 * 60 * 60;

export function normalizeMember(value) {
  const name = value.trim().toLowerCase().replace(/[ .]+/g, '~').replace(/~resident$/, '');
  return /^[a-z0-9_~-]{1,63}$/.test(name) ? name : '';
}

export function memberName(key) {
  return key.replaceAll('~', '.');
}

export async function isBrowserTestOwner(user) {
  if (!user || !firebaseConfig.browserTestOwnerHash) return false;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(user.uid));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return hash === firebaseConfig.browserTestOwnerHash;
}

export async function openFirebase(appName) {
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId || !firebaseConfig.databaseURL) {
    throw Object.assign(new Error('Firebase project is missing'), { code: 'hud/setup' });
  }
  const sdk = await import('./vendor/firebase.js?v=4');
  const app = sdk.initializeApp(firebaseConfig, appName);
  const persistence = appName === 'hud-player'
    ? [sdk.browserLocalPersistence, sdk.browserSessionPersistence]
    : sdk.browserSessionPersistence;
  const auth = sdk.initializeAuth(app, { persistence });
  const database = sdk.getDatabase(app);
  if (firebaseConfig.emulator && ['127.0.0.1', 'localhost'].includes(location.hostname)) {
    sdk.connectAuthEmulator(auth, `http://${location.hostname}:9099`, { disableWarnings: true });
    sdk.connectDatabaseEmulator(database, location.hostname, 9000);
  }
  await auth.authStateReady();
  const root = sdk.ref(database, 'privateChatHud');
  const child = (path) => sdk.ref(database, `${root.key}/${path}`);
  const watch = (path, value, error) => sdk.onValue(child(path), (snapshot) => value(snapshot.val()), error);
  return {
    auth,
    signIn: (email, password) => sdk.signInWithEmailAndPassword(auth, email, password),
    resetPassword: (email) => sdk.sendPasswordResetEmail(auth, email),
    signOut: () => sdk.signOut(auth),
    onAuthChanged: (callback) => sdk.onAuthStateChanged(auth, callback),
    anonymous: () => sdk.signInAnonymously(auth),
    get: async (path) => (await sdk.get(child(path))).val(),
    set: (path, value) => sdk.set(child(path), value),
    update: (values) => sdk.update(root, values),
    watch,
  };
}

export async function authorizeHud(service, code) {
  if (code && !grantPattern.test(code)) throw new Error('Invalid access request');
  let user = service.auth.currentUser;
  if (!user?.isAnonymous && code) user = (await service.anonymous()).user;
  if (!user?.isAnonymous) throw new Error('Open the attached HUD');
  const sessionPath = `sessions/${user.uid}`;
  let session = await service.get(sessionPath);

  if (code && session?.grant !== code) {
    const grantPath = `grants/${code}`;
    await service.set(`${grantPath}/claimedBy`, user.uid);
    const grant = await service.get(grantPath);
    if (!grant) throw new Error('Access request expired');
    session = { grant: code, memberKey: grant.memberKey, issuedAt: grant.issuedAt };
    await service.set(sessionPath, session);
  }

  const expiresAt = (session?.issuedAt + sessionLifetime) * 1000;
  if (typeof session?.memberKey !== 'string' || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new Error('Access expired');
  }
  return { name: memberName(session.memberKey), expiresAt, grant: session.grant };
}
