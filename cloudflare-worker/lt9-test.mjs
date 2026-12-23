import assert from 'node:assert/strict';
import { utc, jobs, update } from './lt9-model.js';
import { paginate, storage } from './lt9-store.js';
import { deliver, loadCatalog } from './lt9.js';
import { initial, enroll } from '../js/roadmap/core.js';

const a = { uid:'a', version:0, restores:[], devices:{phone:'token'}, sent:[] };
const state = initial();
enroll(state,'TOAN',{ start:'2027-01-04', reminder:10 });
const now = Date.parse('2027-01-04T12:20:00Z');
assert.equal(utc('2027-01-04','19:20',state.zone),now);
assert.equal(update(a,{ state, op:'one' }, now),'ok');
assert.equal(update(a,{ state, op:'other' }, now),'conflict');
assert.equal(jobs(a,now)[0].at,now);
let sent = 0;
let stored = {...a,stamp:1};
const db = {
  async write(row) {
    if (row.stamp !== stored.stamp) return null;
    stored = structuredClone({...row,stamp:row.stamp+1});
    return structuredClone(stored);
  },
  async read(){ return structuredClone(stored); },
  async send(){ sent++; return 'sent'; }
};
await Promise.all([deliver(db,stored,now),deliver(db,stored,now)]);
assert.equal(sent,1);
assert.ok(jobs(stored,now)[0].at>now);
state.sessions[0].status='done';
state.sessions[0].result={date:'2027-01-04'};
const restore = {restore:'2027-01-07'};
const deadline = utc('2027-01-10','00:00',state.zone);
assert.equal(update(a,restore,deadline),'expired');
assert.equal(update(a,restore,deadline-1),'ok');
assert.equal(update(a,restore,deadline-1),'ok');
assert.equal(a.restores.length,1);
state.sessions[1].status='done';
state.sessions[1].result={date:'2027-01-07'};
update(a,{},deadline);
assert.equal(a.restores.length,0);
console.log('PASS LT9');

// 45 accounts, 3 devices each. Model the scheduled query, leases and commits.
const people = new Map();
const notifications = new Set();
let calls = 0;
for(let i=0;i<45;i++){
  const uid = 'u'+i;
  const state = initial();
  enroll(state,'TOAN',{start:'2027-01-04',reminder:10});
  people.set(uid,{uid,state,version:1,stamp:1,due:now,sent:[],devices:{a:uid+'a',b:uid+'b',c:uid+'c'}});
}
const mock = {
  async write(row,due){
    calls++;
    if (people.get(row.uid).stamp!==row.stamp) return null;
    const copy=structuredClone({...row,stamp:row.stamp+1,due});
    people.set(row.uid,copy);
    return structuredClone(copy);
  },
  async read(uid){ calls++; return structuredClone(people.get(uid)); },
  async send(token,data){
    calls++;
    if(!token.startsWith(data.uid)||notifications.has(token)) throw Error('duplicate');
    notifications.add(token);
    return 'sent';
  }
};
for (let i=0;i<8;i++){
  calls=2;
  const at=now+i*60000;
  const rows=[...people.values()].filter(r=>r.due<=at).slice(0,6);
  await Promise.all(rows.map(row=>deliver(mock,structuredClone(row),at)));
  assert.ok(calls<=50);
}
assert.equal(notifications.size,135);
assert.ok([...people.values()].every(row=>row.sent.length===3));
console.log('PASS 135/135 in 8 ticks');

import { readFileSync } from 'node:fs';
const src=readFileSync(new URL('../js/roadmap/sync.js',import.meta.url),'utf8').replace(/^import .*;/,'const app = {};');
const {syncLT9}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
function memory(){
  const map=new Map();
  return {getItem:key=>map.get(key),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
}
globalThis.localStorage=memory();
globalThis.sessionStorage=memory();
const user={uid:'test',getIdToken:async()=>''};
const base=(await syncLT9(user,{sessions:[]})).state;
const left=structuredClone(base),right=structuredClone(base);
left.sessions.push({id:'left',status:'done',result:{date:'2027-01-01'}});
right.sessions.push({id:'right',status:'done',result:{date:'2027-01-02'}});
await syncLT9(user,left);
globalThis.sessionStorage=memory();
assert.equal((await syncLT9(user,right)).status,'conflict');
assert.equal((await syncLT9(user,null,{resolve:'local'})).state.sessions.length,2);
console.log('PASS offline stale tabs');
globalThis.LT9_API='https://test.invalid';
let version=0;
let cloud={sessions:[]};
globalThis.fetch=async (_,opts)=>{
  const req=JSON.parse(opts.body);
  if(req.state){
    if((req.version??0)!==version) return Response.json({status:'conflict',version,state:cloud});
    cloud=req.state;
    version++;
  }
  return Response.json({status:'ok',version,state:cloud});
};
const firstTab=(await syncLT9(user,null)).state;
const secondTab=structuredClone(firstTab);
firstTab.schedule='one';
secondTab.schedule='two';
await syncLT9(user,firstTab);
assert.equal((await syncLT9(user,secondTab)).status,'conflict');
assert.equal(cloud.schedule,'one');
assert.equal((await syncLT9(user,null,{resolve:'remote'})).state.schedule,'one');
console.log('PASS online stale tabs');

// Quiet-hours sent cap <= 500 & server-side overflow pagination.
const quietState = initial();
enroll(quietState,'TOAN',{ start:'2027-01-04', time:'19:30', reminder:0 });
const quietNow = utc('2027-01-04','23:00',quietState.zone);
const quietAcc = {
  uid:'quiet', state:quietState, version:1, stamp:1, restores:[],
  devices:{d1:'t1',d2:'t2',d3:'t3'},
  sent:Array.from({length:499},(_,i)=>'old-'+i)
};
quietState.sessions[0].time='19:30';
// Schedule reminder at 19:30 (not quiet), deliver during quiet hours (23:00, within 10 min if session at 22:55 & quietStart 23:00)
quietState.quietStart='22:58';
quietState.sessions[0].time='22:55';
let quietSaved;
await deliver({ async write(row){ quietSaved=row; return row; }, async read(){ return quietSaved; }, async send(){ return 'sent'; } },
  quietAcc, utc('2027-01-04','23:00',quietState.zone));
assert.equal(quietSaved.sent.length, 500);

const bigState = initial();
enroll(bigState,'VATLY',{ start:'2027-01-04' });
for (let i = 0; i < 20; i++) {
  bigState.sessions[i].status = 'done';
  bigState.sessions[i].result = {
    attemptId:'att-'+i, date:bigState.sessions[i].date, parts:[3,2,1], answered:8, total:8, reviewed:true,
    items:Array.from({length:8},(_,k)=>({id:'VATLY-KHI-Q'+k, topic:'KHI', skill:'Đẳng nhiệt', part:1, correct:true}))
  };
}
const bigNow = utc('2027-04-01','12:00',bigState.zone);
const bigAcc = { uid:'big', state:structuredClone(bigState), version:1, devices:{}, restores:[], sent:[] };
const pageDoc = paginate(bigAcc, 4000, bigNow);
assert.ok(pageDoc && pageDoc.page === 1 && pageDoc.sessions.length >= 12);
assert.equal(bigAcc.state.archive.pages, 1);
// Client sending stale pre-compaction state must not resurrect archived sessions.
const staleClient = structuredClone(bigState);
assert.equal(update(bigAcc, { state: staleClient, version: 1, op: 'after-page' }, bigNow), 'ok');
assert.ok(bigAcc.state.sessions.length < bigState.sessions.length);
assert.equal(bigAcc.state.archive.pages, 1);
console.log('PASS quiet sent cap & server pagination');

// Cloudflare KV + R2 dual-compatible loadCatalog & WeakMap TTL cache.
{
  let kvReads = 0;
  let kvValue = null;
  const kvMock = { async get(key) { assert.equal(key, 'catalog.json'); kvReads++; return kvValue; } };
  // Missing key returns [] and is NOT cached, so uploading immediately takes effect.
  assert.deepEqual(await loadCatalog(kvMock, 1000), []);
  assert.equal(kvReads, 1);
  kvValue = JSON.stringify([{ id: 'mock-1', subject: 'TOAN' }]);
  const first = await loadCatalog(kvMock, 1001);
  assert.equal(first.length, 1);
  assert.equal(kvReads, 2);
  // Within 5-minute TTL -> 0 additional KV reads.
  const cachedHit = await loadCatalog(kvMock, 1001 + 299999);
  assert.equal(cachedHit, first);
  assert.equal(kvReads, 2);
  // After TTL expires -> re-fetches from KV.
  await loadCatalog(kvMock, 1001 + 300001);
  assert.equal(kvReads, 3);
  // R2ObjectBody (.json() method) compatibility + invalid non-array guard.
  const r2Mock = { async get() { return { async json() { return [{ id: 'r2-1' }]; } }; } };
  assert.equal((await loadCatalog(r2Mock, 2000))[0].id, 'r2-1');
  const badMock = { async get() { return '{"not":"array"}'; } };
  assert.equal(await loadCatalog(badMock, 2000), null);
}

// Cloudflare D1 storage engine (real SQLite via node:sqlite + lt9-schema.sql): CAS, overflow pages & zero-OAuth due().
{
  const { DatabaseSync } = await import('node:sqlite');
  const rawDb = new DatabaseSync(':memory:');
  rawDb.exec(readFileSync(new URL('./lt9-schema.sql', import.meta.url), 'utf8'));
  const d1Mock = {
    prepare(sql) {
      const bind = (...args) => ({
        _runSync() {
          const info = rawDb.prepare(sql).run(...args);
          return { success: true, results: [], meta: { changes: Number(info.changes) } };
        },
        async run() { return this._runSync(); },
        async first() {
          const row = rawDb.prepare(sql).get(...args);
          return row ? { ...row } : null;
        },
        async all() {
          const rows = rawDb.prepare(sql).all(...args).map(r => ({ ...r }));
          return { success: true, results: rows, meta: { changes: 0 } };
        }
      });
      return { bind, ...bind() };
    },
    async batch(stmts) {
      rawDb.exec('BEGIN IMMEDIATE');
      try {
        const out = stmts.map(s => s._runSync());
        rawDb.exec('COMMIT');
        return out;
      } catch (e) {
        rawDb.exec('ROLLBACK');
        throw e;
      }
    }
  };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('D1 read/write/due must NEVER call OAuth/Firestore fetch'); };
  try {
    const store = await storage({ LT9_DB: d1Mock, LT9_PAGE_BYTES: '4000', FIREBASE_PROJECT_ID: 'thkc-project' });
    const fresh = await store.read('hs-1');
    assert.equal(fresh.version, 0);
    assert.equal(fresh.stamp, undefined);

    // Concurrent initial creation: exactly 1 winner, 1 CAS loser (null).
    const [c1, c2] = await Promise.all([
      store.write({ ...fresh, version: 1, state: { sessions: [{ id: 's1' }] } }, 5000),
      store.write({ ...fresh, version: 1, state: { sessions: [{ id: 's2' }] } }, 5000)
    ]);
    assert.equal(Boolean(c1) !== Boolean(c2), true);
    const winner = c1 || c2;

    // Concurrent update with overflow page: loser must NOT overwrite lt9_pages of winner!
    const overflowWinner = { ...winner, state: structuredClone(bigState), version: 2 };
    const overflowLoser = { ...winner, state: structuredClone(bigState), version: 99 };
    overflowLoser.state.zone = 'Pacific/Auckland';
    const [u1, u2] = await Promise.all([
      store.write(overflowWinner, 1000),
      store.write(overflowLoser, 2000)
    ]);
    assert.equal(Boolean(u1) !== Boolean(u2), true);
    const saved = await store.read('hs-1');
    assert.equal(saved.version, u1 ? 2 : 99);
    const pageRow = await d1Mock.prepare('SELECT payload FROM lt9_pages WHERE uid = ? AND page_id = ?').bind('hs-1', '000001').first();
    assert.ok(pageRow && JSON.parse(pageRow.payload).sessions.length >= 12);

    // due(now) returns up to 6 due accounts ordered by due ASC with 0 OAuth calls.
    for (let i = 0; i < 7; i++) {
      const initRow = await store.read('due-' + i);
      await store.write({ ...initRow, version: 1 }, 100 + i);
    }
    const dueRows = await store.due(1000);
    assert.equal(dueRows.length, 6);
    assert.equal(dueRows[0].uid, 'due-0');
  } finally {
    globalThis.fetch = prevFetch;
  }
  console.log('PASS KV WeakMap cache & D1 SQLite CAS/pagination');
}
