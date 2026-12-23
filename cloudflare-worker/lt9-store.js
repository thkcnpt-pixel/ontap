// Firestore REST. updateTime preconditions protect the entire account document.
import { compact } from '../js/roadmap/core.js';
import { compactAttempts } from './lt9-exam.js';

const enc = new TextEncoder();
const sizeOf = obj => enc.encode(JSON.stringify(obj)).length;

export function paginate(account, limit = 700000, now = Date.now()) {
  if (sizeOf(account) <= limit) return null;
  const sessions = [...compact(account.state, 8)];
  const attempts = [...compactAttempts(account, now, 2)];
  if (sizeOf(account) > limit) {
    sessions.push(...compact(account.state, 2));
    attempts.push(...compactAttempts(account, now, 1));
  }
  if (!sessions.length && !attempts.length) return null;
  const page = (account.pageCount || 0) + 1;
  account.pageCount = page;
  if (account.state?.archive) account.state.archive.pages = page;
  return { page, id: String(page).padStart(6, '0'), createdAt: now, sessions, attempts };
}
const base64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const encode = obj => base64(enc.encode(JSON.stringify(obj)));
let cached;
async function access(env) {
  const now = Math.floor(Date.now() / 1000);
  if (cached?.until > now) return cached.token;
  const { client_email, private_key } = JSON.parse(env.LT9_SERVICE_ACCOUNT);
  const aud = 'https://oauth2.googleapis.com/token';
  const claims = { iss: client_email, aud, iat: now, exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging' };
  const assertion = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode(claims);
  const key = await crypto.subtle.importKey('pkcs8',
    Uint8Array.from(atob(private_key.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(assertion));
  const response = await fetch(aud, { method: 'POST', body: new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: assertion + '.' + base64(new Uint8Array(signature))
  }) });
  if (!response.ok) throw Error('oauth');
  cached = { until: now + 3300, token: (await response.json()).access_token };
  return cached.token;
}

export async function storage(env) {
  const headers = { Authorization: 'Bearer ' + await access(env), 'Content-Type': 'application/json' };
  const project = env.FIREBASE_PROJECT_ID;
  const root = 'https://firestore.googleapis.com/v1/projects/' + project + '/databases/(default)/documents';
  const parse = doc => ({ ...JSON.parse(doc.fields.payload.stringValue), stamp: doc.updateTime });
  const url = uid => root + '/lt9Accounts/' + encodeURIComponent(uid);
  return {
    async read(uid) {
      const res = await fetch(url(uid), { headers });
      if (res.status === 404) return { uid, version: 0, devices: {}, restores: [], sent: [] };
      if (!res.ok) throw Error('read');
      return parse(await res.json());
    },
    async write({ stamp, ...account }, due) {
      const pageLimit = Number(env.LT9_PAGE_BYTES) || 700000;
      const overflow = paginate(account, pageLimit);
      if (overflow) {
        const pageStr = JSON.stringify(overflow);
        if (enc.encode(pageStr).length > 950000) throw Error('size');
        const pageFields = { payload: { stringValue: pageStr }, createdAt: { integerValue: String(overflow.createdAt) } };
        const pageRes = await fetch(url(account.uid) + '/pages/' + overflow.id,
          { headers, method: 'PATCH', body: JSON.stringify({ fields: pageFields }) });
        if (!pageRes.ok) throw Error('page');
      }
      const condition = stamp ? 'updateTime=' + encodeURIComponent(stamp) : 'exists=false';
      const fields = { payload: { stringValue: JSON.stringify(account) }, due: { integerValue: String(due) } };
      if (enc.encode(fields.payload.stringValue).length > 950000) throw Error('size');
      const res = await fetch(url(account.uid) + '?currentDocument.' + condition,
        { headers, method: 'PATCH', body: JSON.stringify({ fields }) });
      if (res.ok) return parse(await res.json());
      if ([400,409,412].includes(res.status)) return null;
      throw Error('write');
    },
    async due(now) {
      const structuredQuery = { from: [{ collectionId: 'lt9Accounts' }], limit: 6,
        where: { fieldFilter: { field: { fieldPath: 'due' }, op: 'LESS_THAN_OR_EQUAL', value: { integerValue: String(now) } } } };
      const res = await fetch(root + ':runQuery', { headers, method: 'POST', body: JSON.stringify({ structuredQuery }) });
      if (!res.ok) throw Error('query');
      return (await res.json()).flatMap(row => row.document ? [parse(row.document)] : []);
    },
    async send(token, data) {
      const res = await fetch('https://fcm.googleapis.com/v1/projects/' + project + '/messages:send', {
        headers, method: 'POST', signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ message: { token, data, webpush: { headers: { TTL: '300' } } } })
      });
      if (res.ok) return 'sent';
      const details = (await res.json()).error?.details || [];
      return details.some(d => d.errorCode === 'UNREGISTERED') ? 'invalid' : 'retry';
    }
  };
}
