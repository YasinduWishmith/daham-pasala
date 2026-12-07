// Stores the data service's documents in memory (optionally saved to localStorage).
// Used by demo mode and the tests; behaves like the Firestore adapter, including all-or-nothing transactions.
import { fail_, failFields_, randomHex_ } from './rules.js';

const clone = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));

export function createMemoryAdapter({ storage = null, key = 'dsm-demo-db' } = {}) {
  let docs = {};
  let session = null;
  const fails = {};
  try {
    const saved = storage && JSON.parse(storage.getItem(key));
    if (saved) { docs = saved.docs || {}; session = saved.session || null; }
  } catch (e) { /* start empty */ }

  const persist = () => {
    if (!storage) return;
    try { storage.setItem(key, JSON.stringify({ docs, session })); } catch (e) { /* quota: ignore */ }
  };

  const db = {
    async get(path) { return clone(docs[path]); },
    async list(coll) {
      const prefix = coll + '/';
      return Object.keys(docs).filter((p) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/'))
        .map((p) => ({ id: p.slice(prefix.length), data: clone(docs[p]) }));
    },
    async tx(fn) {
      const writes = [];
      let wrote = false;
      const t = {
        get: async (path) => {
          if (wrote) throw new Error('Transaction reads must come before writes');
          return clone(docs[path]);
        },
        set: (path, data) => { wrote = true; writes.push([path, clone(data)]); },
        delete: (path) => { wrote = true; writes.push([path, null]); }
      };
      const out = await fn(t);
      writes.forEach(([p, v]) => { if (v === null) delete docs[p]; else docs[p] = v; });
      persist();
      return out;
    }
  };

  async function hash(password, salt) {
    let h = salt + '|' + password;
    for (let i = 0; i < 50; i++) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(h + '|' + salt));
      h = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return h;
  }
  const userPath = (u) => '_auth/' + u;

  const auth = {
    async uid() { return session; },
    async register(username, password) {
      if (docs[userPath(username)]) failFields_({ username: 'USERNAME_TAKEN' });
      const salt = randomHex_(16);
      const uid = 'u' + randomHex_(20);
      docs[userPath(username)] = { uid, salt, hash: await hash(password, salt) };
      session = uid;
      persist();
      return uid;
    },
    async login(username, password) {
      if ((fails[username] || 0) >= 5) fail_('TOO_MANY_ATTEMPTS');
      const u = docs[userPath(username)];
      if (!u || (await hash(password, u.salt)) !== u.hash) {
        fails[username] = (fails[username] || 0) + 1;
        fail_('LOGIN_INVALID');
      }
      delete fails[username];
      session = u.uid;
      persist();
      return u.uid;
    },
    async logout() { session = null; persist(); },
    async changePassword(current, next) {
      const entry = Object.entries(docs).find(([p, v]) => p.startsWith('_auth/') && v.uid === session);
      if (!entry) fail_('SESSION_EXPIRED');
      const u = entry[1];
      if ((await hash(current, u.salt)) !== u.hash) failFields_({ currentPassword: 'PASSWORD_WRONG' });
      u.salt = randomHex_(16);
      u.hash = await hash(next, u.salt);
      persist();
    }
  };

  return {
    db, auth,
    reset() { docs = {}; session = null; persist(); }
  };
}
