import { exam, verified } from './lt9-exam.js';
import { isAllowedOrigin, buildCorsHeaders, verifyFirebaseIdToken } from './gemini-proxy.js';
import { storage } from './lt9-store.js';
import { jobs, update, nextDue, silent } from './lt9-model.js';

const bankCache = new WeakMap();
export async function loadCatalog(bank, now = Date.now()) {
  const hit = bankCache.get(bank);
  if (hit && hit.until > now) return hit.catalog;
  const raw = await bank.get('catalog.json');
  if (raw == null) return [];
  const parsed = typeof raw === 'string'
    ? JSON.parse(raw)
    : typeof raw.json === 'function'
      ? await raw.json()
      : raw;
  if (!Array.isArray(parsed)) return null;
  bankCache.set(bank, { catalog: parsed, until: now + 300000 });
  return parsed;
}

export async function deliver(db, account, now) {
  const batch = jobs(account, now).filter(j => j.at <= now);
  if (!batch.length || silent(account.state, now)) {
    account.sent = account.sent.concat(batch.map(j => j.id)).slice(-500);
    return db.write(account, nextDue(account, now));
  }
  // Only the winner of the updateTime compare-and-set may send for this lease.
  const claimed = await db.write(account, now + 60000);
  if (!claimed) return;
  const latest = await db.read(account.uid);
  if (latest.stamp !== claimed.stamp) return;
  // 6 accounts × (claim + recheck + up to 5 sends + commit) + query + OAuth.
  const groups = new Map();
  for (const job of batch) {
    if (!groups.has(job.device)) groups.set(job.device, []);
    const list = groups.get(job.device);
    if (!list.length || list[0].at === job.at) list.push(job);
  }
  latest.retries ||= {};
  await Promise.all([...groups.values()].map(async group => {
    const first = group[0];
    const data = { type: 'lt9', title: 'Ôn Tập', uid: account.uid, sessionId: String(first.sessionId),
      body: group.map(j => j.body).join(' · ').slice(0, 240), tag: 'lt9-' + first.at };
    const status = await db.send(latest.devices[first.device], data).catch(() => 'retry');
    if (status === 'invalid') delete latest.devices[first.device];
    const tries = (latest.retries[first.id] || 0) + 1;
    if (status === 'retry' && tries < 3) {
      latest.retries[first.id] = tries;
      return;
    }
    delete latest.retries[first.id];
    latest.sent = latest.sent.concat(group.map(j => j.id)).slice(-500);
  }));
  return db.write(latest, nextDue(latest, now));
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (!isAllowedOrigin(origin, env)) return new Response(null, { status: 403 });
    const headers = buildCorsHeaders(origin, true);
    headers['Cache-Control']='private, no-store';
    const respond = (value, status = 200) => Response.json(value, { status, headers });
    if (request.method === 'OPTIONS') return new Response(null, { headers });
    if (request.method !== 'POST') return respond({}, 405);
    const uid = await verifyFirebaseIdToken(request.headers.get('Authorization'), env.FIREBASE_PROJECT_ID);
    if (!uid || uid.includes('/') || uid.startsWith('.')) return respond({}, 401);
    try {
      const req = await request.json();
      if (!req.exam && (!/^[a-f0-9-]{36}$/.test(req.deviceId) || (req.state && !req.op))) return respond({}, 400);
      const db = await storage(env);
      let catalog;
      for (let i = 0; i < 3; i++) {
        let a = await db.read(uid);
        const now = Date.now();
        if ((req.exam || a.attempts?.length || a.attemptArchive?.records?.length) && env.LT9_BANK && !catalog) {
          catalog = await loadCatalog(env.LT9_BANK, now);
          if (!Array.isArray(catalog)) return respond({},503);
        }
        if (req.exam) {
          if (!catalog) return respond({status:'unavailable'});
          const {changed,...output}=exam(a,req.exam,catalog,now);
          if (changed && !await db.write(a,nextDue(a,now))) continue;
          return respond({...output,serverNow:Date.now(),verified:verified(a,catalog,now)});
        }
        let status = update(a, req, now);
        if (a.state) a.state.verified = verified(a,catalog||[],now);
        if (status !== 'conflict' && (req.state || req.token || req.unlink || req.restore || req.test)) {
          if (req.test && now - (a.testAt || 0) < 60000) { status = 'limit'; req.test = false; }
          if (req.test) a.testAt = now;
          a = await db.write(a, nextDue(a, now));
          if (!a) continue;
          if (req.test) {
            const token = a.devices[req.deviceId];
            if (!token || env.LT9_SEND !== 'true') status = 'unsupported';
            else status = await db.send(token, { uid, type: 'lt9', sessionId: '', title: 'Ôn Tập',
              body: 'Đã bật nhắc học', tag: 'lt9-test' }) === 'sent' ? 'ok' : 'unsupported';
          }
        }
        return respond({ status, state: a.state ?? null, version: a.version });
      }
      return respond({}, 409);
    } catch {
      return respond({}, 503);
    }
  },
  async scheduled(event, env) {
    if (env.LT9_SEND !== 'true') return;
    const db = await storage(env);
    const now = Date.now();
    const accounts = await db.due(now);
    const outcomes = await Promise.allSettled(accounts.map(a => deliver(db, a, now)));
    console.log(JSON.stringify({ due: accounts.length, errors: outcomes.filter(r => r.status === 'rejected').length }));
  }
};
