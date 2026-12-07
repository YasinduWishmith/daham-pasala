// Connects the data service to Cloud Firestore and Firebase Authentication.
// The Firebase SDK modules are passed in (`sdk`), so the same code runs in the browser (loaded from
// www.gstatic.com) and in Node for the emulator tests (the `firebase` npm package).
import { AppError, fail_, failFields_ } from './rules.js';

/** Schools log in with a username; Firebase needs an e-mail, so the username becomes <username>@<domain>. */
export const LOGIN_EMAIL_DOMAIN = 'dhamma-school.local';
const emailOf = (username) => `${username}@${LOGIN_EMAIL_DOMAIN}`;

/** Turns Firebase errors into the app's error codes (which have translations). */
function mapError(e) {
  if (e instanceof AppError) return e;
  const code = String((e && e.code) || '');
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  switch (code) {
    case 'permission-denied':
    case 'unauthenticated':
    case 'auth/user-token-expired':
    case 'auth/user-disabled':
    case 'auth/requires-recent-login':
      return new AppError('SESSION_EXPIRED');
    case 'unavailable':
    case 'auth/network-request-failed':
      return new AppError(offline ? 'OFFLINE' : 'NETWORK');
    case 'deadline-exceeded':
      return new AppError('TIMEOUT');
    case 'resource-exhausted':
    case 'auth/quota-exceeded':
      return new AppError('QUOTA_EXCEEDED');
    case 'auth/too-many-requests':
      return new AppError('TOO_MANY_ATTEMPTS');
    case 'aborted':
      return new AppError('BUSY');
    default: {
      const err = new Error((e && e.message) || String(e));
      err.code = code;
      return err;
    }
  }
}

const guard = (fn) => async (...args) => {
  try { return await fn(...args); } catch (e) { throw mapError(e); }
};

/**
 * @param sdk {app, auth, firestore} Firebase modular SDK namespaces
 * @param config Firebase web app config
 * @param opts.emulator {host} connect to the local emulators; opts.persist keep an offline cache (browser only)
 */
export function createFirebaseAdapter(sdk, config, opts = {}) {
  const A = sdk.auth;
  const F = sdk.firestore;
  const app = sdk.app.getApps().find((a) => a.name === (opts.name || '[DEFAULT]')) || sdk.app.initializeApp(config, opts.name);
  const auth = A.getAuth(app);
  const fsSettings = { ignoreUndefinedProperties: true };
  if (opts.persist && F.persistentLocalCache) {
    fsSettings.localCache = F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() });
  }
  let fs;
  try { fs = F.initializeFirestore(app, fsSettings); } catch (e) { fs = F.getFirestore(app); }
  if (opts.emulator) {
    const host = opts.emulator.host || '127.0.0.1';
    try { A.connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true }); } catch (e) { /* already */ }
    try { F.connectFirestoreEmulator(fs, host, 8080); } catch (e) { /* already */ }
  }
  const ref = (path) => F.doc(fs, path);

  const db = {
    get: guard(async (path) => {
      const s = await F.getDoc(ref(path));
      return s.exists() ? s.data() : null;
    }),
    list: guard(async (coll) => {
      const q = await F.getDocs(F.collection(fs, coll));
      return q.docs.map((d) => ({ id: d.id, data: d.data() }));
    }),
    tx: guard((fn) => F.runTransaction(fs, (tx) => fn({
      get: async (path) => { const s = await tx.get(ref(path)); return s.exists() ? s.data() : null; },
      set: (path, data) => { tx.set(ref(path), data); },
      delete: (path) => { tx.delete(ref(path)); }
    })))
  };

  const authAdapter = {
    async uid() {
      if (auth.authStateReady) await auth.authStateReady();
      return auth.currentUser ? auth.currentUser.uid : null;
    },
    async register(username, password) {
      try {
        const c = await A.createUserWithEmailAndPassword(auth, emailOf(username), password);
        return c.user.uid;
      } catch (e) {
        if (e.code === 'auth/email-already-in-use') failFields_({ username: 'USERNAME_TAKEN' });
        if (e.code === 'auth/weak-password') failFields_({ password: 'PASSWORD_SHORT' });
        if (e.code === 'auth/invalid-email') failFields_({ username: 'USERNAME_INVALID' });
        if (e.code === 'auth/operation-not-allowed' || e.code === 'auth/configuration-not-found') {
          console.error('Firebase: turn on Authentication → Sign-in method → Email/Password.');
        }
        throw mapError(e);
      }
    },
    async login(username, password) {
      try {
        const c = await A.signInWithEmailAndPassword(auth, emailOf(username), password);
        return c.user.uid;
      } catch (e) {
        if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email',
          'auth/invalid-login-credentials'].includes(e.code)) fail_('LOGIN_INVALID');
        throw mapError(e);
      }
    },
    logout: guard(() => A.signOut(auth)),
    async changePassword(current, next) {
      const user = auth.currentUser;
      if (!user) fail_('SESSION_EXPIRED');
      try {
        await A.reauthenticateWithCredential(user, A.EmailAuthProvider.credential(user.email, current));
      } catch (e) {
        if (['auth/invalid-credential', 'auth/wrong-password', 'auth/invalid-login-credentials'].includes(e.code)) {
          failFields_({ currentPassword: 'PASSWORD_WRONG' });
        }
        throw mapError(e);
      }
      try { await A.updatePassword(user, next); } catch (e) { throw mapError(e); }
    }
  };

  return { db, auth: authAdapter, app, firestore: fs };
}
