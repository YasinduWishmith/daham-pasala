import { FIREBASE_CONFIG, FIREBASE_SDK_VERSION, REQUEST_TIMEOUT } from './config.js';

const params = new URLSearchParams(location.search);
/** ?emulator on localhost uses the Firebase emulators (npm run emulators) instead of the real project. */
export const EMULATOR = params.has('emulator') && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
export const DEMO = !EMULATOR && (!FIREBASE_CONFIG.apiKey || params.has('demo'));

export class ApiError extends Error {
  constructor(code, fields, detail) {
    super(code);
    this.code = code;
    this.fields = fields || null;
    this.detail = detail || null;
  }
}

// The "token" only remembers on this device that someone is logged in (the login itself is kept by Firebase).
const TOKEN_KEY = DEMO ? 'dsm-token-demo' : EMULATOR ? 'dsm-token-emu' : 'dsm-token';
let token = null;
try { token = localStorage.getItem(TOKEN_KEY); } catch (e) { /* storage blocked */ }

export const getToken = () => token;
export function setToken(v) {
  token = v || null;
  try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ }
}

let onAuthLost = () => {};
export function setAuthLostHandler(fn) { onAuthLost = fn; }

let servicePromise = null;

async function createService() {
  const { createService: make } = await import('./backend/service.js');
  if (DEMO) {
    const demo = await import('./demo/demo-backend.js');
    return demo.service;
  }
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/`;
  const [app, auth, firestore, { createFirebaseAdapter }] = await Promise.all([
    import(base + 'firebase-app.js'), import(base + 'firebase-auth.js'), import(base + 'firebase-firestore.js'),
    import('./backend/firebase-adapter.js')
  ]);
  const config = EMULATOR
    ? { apiKey: 'demo-key', authDomain: 'demo-dsm.firebaseapp.com', projectId: 'demo-dsm', appId: 'demo-app' }
    : FIREBASE_CONFIG;
  const adapter = createFirebaseAdapter({ app, auth, firestore }, config, {
    persist: true,
    emulator: EMULATOR ? { host: location.hostname } : null
  });
  return make(adapter);
}

function service() {
  if (!servicePromise) {
    servicePromise = createService().catch((e) => {
      servicePromise = null;
      console.error('Could not load the data service:', e);
      throw new ApiError(navigator.onLine === false ? 'OFFLINE' : 'NETWORK');
    });
  }
  return servicePromise;
}

function withTimeout(promise) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new ApiError('TIMEOUT')), REQUEST_TIMEOUT); })
  ]).finally(() => clearTimeout(timer));
}

/**
 * Calls a data action. Resolves with `data`; rejects with ApiError
 * (code VALIDATION carries `fields` = {field: errorCode}).
 */
export async function api(action, data = {}) {
  const svc = await service();
  // Copy in and out so screens never share objects with the data layer.
  const res = await withTimeout(svc.handle(action, JSON.parse(JSON.stringify(data))));
  if (!res || typeof res !== 'object') throw new ApiError('SERVER_ERROR');
  if (!res.ok) {
    if (res.code === 'SESSION_EXPIRED' || res.code === 'AUTH_REQUIRED') {
      setToken(null);
      onAuthLost(res.code);
    }
    if (res.detail) console.error('Server error:', res.detail);
    throw new ApiError(res.code || 'SERVER_ERROR', res.extra && res.extra.fields, res.detail);
  }
  return res.data === undefined ? res.data : JSON.parse(JSON.stringify(res.data));
}

export const isDemo = () => DEMO;
export const demoModule = () => import('./demo/demo-backend.js');
