import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { initial, enroll, manage } from '../js/roadmap/core.js';
import { studyCalendar } from '../js/roadmap/calendar.js';

// Simulate only the browser interfaces used by push, click and account changes.
const scope='https://school.example/ontap/';
const handlers={};
let owner='student-a', tabs=[], displayed=[], opened=[], delivered=[];
const cache={
  match:async url=>url.href===scope+'lt9-owner'&&owner?new Response(owner):null,
  delete:async()=>{owner=null;}
};
const self={
  addEventListener(name,handler){handlers[name]=handler;},
  registration:{
    scope, getNotifications:async()=>displayed,
    showNotification:async(title,opts)=>displayed.push({title,...opts,close(){this.closed=true;}})
  },
  clients:{matchAll:async()=>tabs,openWindow:async url=>opened.push(url)}
};
vm.runInNewContext(readFileSync(new URL('../service-worker.js',import.meta.url),'utf8'),
  {self, URL, URLSearchParams,caches:{has:async()=>true,open:async()=>cache}});
async function emit(kind,values){
  const work=[];
  handlers[kind]({...values,waitUntil:p=>work.push(p)});
  await Promise.all(work);
}
const data={type:'lt9',uid:owner,sessionId:'TOAN-1',title:'Ôn tập',body:'Đến giờ',tag:'study'};
const push=()=>emit('push',{data:{json:()=>({data})}});
await push();
assert.equal(displayed.length,1);
const notification=displayed[0];
await emit('notificationclick',{notification});
const url=new URL(opened[0]);
assert.equal(url.search,'');
assert.equal(new URLSearchParams(url.hash.slice(1)).get('lt9'),data.sessionId);
tabs=[{url:scope,visibilityState:'visible',focus:async()=>{},postMessage:d=>delivered.push(d)}];
await push();
assert.equal(displayed.length,1);
assert.equal(delivered.length,1);
await emit('notificationclick',{notification});
assert.equal(delivered.length,2);
tabs=[];
await push();
await emit('message',{data:{type:'LT9_ACCOUNT',uid:'student-b'}});
assert.equal(owner,null);
assert(displayed.every(n=>n.closed));
await push();
await emit('notificationclick',{notification});
assert.equal(displayed.length,2);
assert.equal(opened.length,1);
console.log('PASS simulated foreground, closed, notification click, switched user');

const state=initial();
const now=Date.UTC(2027,0,1);
enroll(state,'TINHOC',{start:'2027-01-04',reminder:10});
const raw=studyCalendar(state,now);
assert.equal(raw.match(/BEGIN:VEVENT/g).length,24);
assert.equal(raw.match(/TRIGGER:-PT10M/g).length,24);
assert(raw.includes('DTSTART:20270104T123000Z\r\n'));
state.private=true;
state.quietStart='19:00';
const silent=studyCalendar(state,now);
assert(!silent.includes('Tin học')&&!silent.includes('VALARM'));
manage(state,'TINHOC','pause',{},'2027-01-03');
assert.throws(()=>studyCalendar(state,now));
console.log('PASS timezone, muted, hidden subject and paused calendar');
