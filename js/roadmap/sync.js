import { app } from '../core/firebase.js';

async function pushToken(enable) {
  if (!globalThis.LT9_VAPID || !('Notification' in window) || !navigator.serviceWorker) return null;
  if (enable && await Notification.requestPermission() !== 'granted') return false;
  const sdk = await import('https://www.gstatic.com/firebasejs/9.23.0/firebase-messaging.js');
  if (!await sdk.isSupported()) return null;
  const messaging = sdk.getMessaging(app);
  if (!enable) return sdk.deleteToken(messaging);
  return sdk.getToken(messaging, {
    vapidKey: globalThis.LT9_VAPID,
    serviceWorkerRegistration: await navigator.serviceWorker.ready
  });
}

function preserveResults(target, source) {
  const merged = structuredClone(target);
  for (const row of source?.sessions || []) {
    if (row.status !== 'done' || !row.result) continue;
    const i = merged.sessions.findIndex(s => s.id === row.id);
    if (i < 0) merged.sessions.push(row);
    else if (!merged.sessions[i].result) merged.sessions[i] = row;
  }
  return merged;
}

// Serialize writes per browser and account. A pending snapshot supersedes older edits.
export async function syncLT9(user, state, options = {}) {
  if (!user?.uid) return { status: 'pending', state };
  const key = 'lt9:sync:' + user.uid;
  const permission = options.enable && globalThis.LT9_API ? pushToken(true).catch(() => null) : null;
  const run = async () => {
    const saved = JSON.parse(localStorage.getItem(key) || '{}');
    const save = () => localStorage.setItem(key, JSON.stringify(saved));
    const branch = key + ':conflict';
    const revision = () => saved.state ? saved.op : String(saved.version || 0);
    const latest = () => saved.state || saved.cached;
    const tagged = () => latest() && { ...latest(), _lt9Revision: revision() };
    const stale = JSON.parse(sessionStorage.getItem(branch) || 'null');
    if (stale && options.resolve && stale.base === revision()) {
      state = options.resolve === 'local'
        ? preserveResults(stale.state, latest())
        : preserveResults(latest(), stale.state);
      state._lt9Revision = revision();
      sessionStorage.removeItem(branch);
    } else if (stale && !options.unlink) {
      state ||= stale.state;
    }
    if (state && !options.unlink) {
      if ((state._lt9Revision ?? '0') !== revision()) {
        sessionStorage.setItem(branch, JSON.stringify({ state, base: revision() }));
        return { status: 'conflict', state, remote: tagged() };
      }
      state = preserveResults(state, latest());
      delete state._lt9Revision;
      saved.state = state;
      delete saved.cached;
      saved.op = crypto.randomUUID();
    }
    if (options.restore) saved.restore = options.restore;
    if (!stale && options.resolve && saved.remoteState) {
      saved.state = options.resolve === 'local'
        ? preserveResults(saved.state, saved.remoteState)
        : preserveResults(saved.remoteState, saved.state);
      saved.version = saved.remote;
      saved.op = crypto.randomUUID();
      delete saved.remoteState;
      delete saved.remote;
    }
    save();
    const payload = options.unlink ? { unlink: true } : { ...saved, test: !!options.test };
    delete payload.cached;
    delete payload.remoteState;
    let deviceId = localStorage.getItem('lt9:device');
    if (!deviceId) localStorage.setItem('lt9:device', deviceId = crypto.randomUUID());
    payload.deviceId = deviceId;
    try {
      if (options.unlink && globalThis.caches) {
        await (await caches.open('lt9-device')).delete('./lt9-owner');
        if (saved.push) await pushToken(false).catch(() => {});
        delete saved.push;
        save();
      }
      if (!globalThis.LT9_API) return { status: 'pending', state: tagged() };
      if (permission) {
        payload.token = await permission;
        if (!payload.token) return { status: payload.token === false ? 'denied' : 'unsupported', state };
      }
      const response = await fetch(globalThis.LT9_API, {
        method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { Authorization: 'Bearer ' + await user.getIdToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (options.unlink) return result;
      if (result.status === 'conflict') {
        saved.remote = result.version;
        saved.remoteState = result.state;
        save();
        return { ...result, remote: result.state, state: tagged() };
      }
      if (permission && result.status === 'ok') {
        await (await caches.open('lt9-device')).put('./lt9-owner', new Response(user.uid));
        saved.push = true;
      }
      localStorage.setItem(key, JSON.stringify({ version: result.version, push: saved.push, cached: result.state }));
      if (result.state) result.state._lt9Revision = String(result.version);
      return result;
    } catch {
      return { status: 'pending', state: tagged() };
    }
  };
  return navigator.locks ? navigator.locks.request(key, run) : run();
}


// The client never receives the private catalog or an answer key.
export async function privateExam(user, sessionId, answers = null, attemptId = null) {
  if (!globalThis.LT9_API || !user?.uid) return { status: 'unavailable' };
  try {
    const response = await fetch(globalThis.LT9_API, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + await user.getIdToken(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ exam: { sessionId, answers, attemptId } })
    });
    if (response.ok) return await response.json();
  } catch { /* Preserve the same attempt for a retry. */ }
  return { status: 'pending' };
}
