import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {pilot} from '../js/roadmap/pilot.js';
import {matchesLesson} from '../js/roadmap/lessons.js';
import {seedEvidence,maintenance,answerItem,initial,addDays,lessons,streak,enroll,move,manage,skip,complete,restore,profile,pick,milestoneFor,trackOf,compact} from '../js/roadmap/core.js';

const start='2027-01-04';
const subjects=['TOAN','VATLY','TINHOC'];
const options=i=>({start,days:[1+i,4+i],full:true});
const bank={};
for(const subject of subjects){
    const folder=new URL('../data/bank/'+subject.toLowerCase()+'/',import.meta.url);
    const all=bank[subject]=readdirSync(folder).filter(x=>x.endsWith('.json')).flatMap(file=>{
        const raw=JSON.parse(readFileSync(new URL(file,folder)));
        return (raw.questions||raw).map(q=>({...q,topicId:file.split('-')[0],subjectId:subject.toLowerCase()}));
    });
    const curriculum=lessons(subject);
    assert.equal(curriculum.length,24);
    assert(curriculum.every(x=>x.example.length>30&&x.title));
    assert.deepEqual(curriculum.filter(x=>x.kind==='exam').map(x=>x.week),[1,6,9,10,11]);
    console.log(subject,[1,2,3].map(p=>all.filter(q=>q.part===p).length));
}
function create(){
    const state=initial();
    subjects.forEach((s,i)=>enroll(state,s,options(i)));
    assert.equal(state.sessions.length,72);
    assert.equal(new Set(state.sessions.map(x=>x.date)).size,72);
    assert.equal(state.sessions.reduce((n,x)=>n+x.minutes,0),4320);
    return state;
}
const state=create();
assert.throws(()=>enroll(state,'TINHOC',options(2)));
assert.throws(()=>move(state,state.sessions[0].id,addDays(start,1),'20:00',start));
assert.throws(()=>skip(state,state.sessions[0].id));
manage(state,'VATLY','pause',{},start);
manage(state,'VATLY','resume',{},addDays(start,7));
assert.equal(state.sessions[24].date,addDays(start,8));
manage(state,'VATLY','leave',{},start);
assert.equal(state.sessions[24].status,'left');
const single=initial();
enroll(single,'TOAN',{...options(0),full:false});
assert.deepEqual(single.sessions.slice(0,2).map(x=>pick(single,x.id,bank.TOAN).questions.length),[16,6]);
const r={subject:'TINHOC',counts:[24,4,0],common:2,thud:2,approved:true,unseen:true,onTime:true,firstAttempt:true,noPreview:true,minutes:50,score:9};
const exams=[1,2,3].map(examId=>({...r,examId}));
assert.equal(milestoneFor('TINHOC',exams),3);
for(const change of [{score:8.99},{examId:2},{thud:1},{approved:false},{unseen:false},{onTime:false},{noPreview:false}]){
    assert.equal(milestoneFor('TINHOC',[...exams.slice(0,2),{...exams[2],...change}]),0);
}
const tin=bank.TINHOC;
const missing=pick(create(),'TINHOC-'+start+'-48-0',tin.filter(q=>trackOf(q)!=='THUD'));
assert.match(missing.warning,/Thiếu 2.*THƯD/);
const makeResult=(x,items=[])=>({attemptId:x.id,parts:[3,2.5,1],answered:items.length||1,total:items.length||1,reviewed:true,date:x.date,items});
const model=create();
for(const x of model.sessions){
    const pool=x.kind==='exam'?bank[x.subject]:pilot[x.subject].concat(bank[x.subject]);
    const {questions}=pick(model,x.id,pool);
    assert(questions.length>0&&x.goal&&x.steps,x.subject+' '+x.title);
    if(x.kind!=='exam') assert(questions.every(q=>matchesLesson(x,q,q.topicId)));
    if(x.index===9&&x.subject==='TOAN') assert.equal(questions.length,8);
    if(x.index===13&&x.subject==='VATLY') assert.equal(questions.length,8);
    if(x.kind==='exam') assert.equal(questions.length,x.subject==='TOAN'?22:28);
    if(x.subject==='TINHOC'){
        const tf=questions.filter(q=>q.part===2);
        assert(tf.every(q=>trackOf(q)));
        if(x.kind==='exam') assert.equal(tf.filter(q=>trackOf(q)==='THUD').length,tf.length/2);
    }
    const items=questions.map((q,i)=>({id:q.id,skill:q.skill||q.topicId,part:q.part,correct:i>0}));
    complete(model,x.id,makeResult(x,items));
}
assert(profile(model,'VATLY').skills.length);
assert.equal(profile(model,'TOAN').milestone,0);
const t=performance.now();
const users=Array.from({length:45},create);
for(let i=0;i<84;i++){
    const date=addDays(start,i);
    await Promise.all(users.map(async user=>{
        const x=user.sessions.find(row=>row.date===date);
        if(x){
            const draft=JSON.parse(JSON.stringify(makeResult(x)));
            assert(complete(user,x.id,draft));
            assert.equal(complete(user,x.id,draft),false);
        }
        assert.equal(streak(user,date).current,i+1-Math.floor((i+1)/7));
    }));
}
for(const user of users){
    for(const i of [84,365,1000]) assert.equal(streak(user,addDays(start,i)).current,72);
    const x=user.sessions[24];
    delete x.result;
    x.status='pending';
    const date=addDays(start,3);
    move(user,x.id,addDays(start,6),x.time,date);
    assert.equal(streak(user,date).current,2);
    assert.equal(streak(user,addDays(start,4)).canRestore,false);
    restore(user,date);
    assert.equal(streak(user,date).current,3);
    assert.throws(()=>restore(user,date));
    assert.equal(streak(user,date).remaining,1);
}
console.log('PASS 45 local accounts × 84 days, duplicate submit + move + restore, ms',Math.round(performance.now()-t));

const course=create();
const e={subject:'vatly',recent:bank.VATLY.slice(0,4).map(q=>({id:q.id,matched:[3],time:1})),operations:[null,null,null,{n:4,right:1}]};
seedEvidence(course,'TOAN',{evidence:e});
assert.equal(profile(course,'TOAN').priorCount,0);
seedEvidence(course,'VATLY',{evidence:e});
assert.equal(profile(course,'VATLY').priorAxis,'Đồ thị');
assert.equal(profile(course,'VATLY').priorCount,4);
assert(!pick(course,course.sessions[24].id,bank.VATLY).questions.some(q=>e.recent.some(old=>old.id===q.id)));
const tf=bank.VATLY.find(q=>q.part===2);
const result={answered:true,isCorrect:false,userAnswer:{a:tf.statements[0].answer,b:!tf.statements[1].answer}};
const valid=answerItem(tf,result);
assert.equal(valid.statements.length,2);
const ignored=answerItem({...tf,id:'invalid',qualityFlag:'key_mismatch'},result);
assert(ignored.excluded);
const first=course.sessions[24];
complete(course,first.id,makeResult(first,[valid,ignored]));
const after=profile(course,'VATLY');
for(const rows of [after.partsSummary,after.skills,after.topics]){
    assert.equal(rows[0].samples,1);
    assert.equal(rows[0].statements,2);
    assert.equal(rows[0].rightStatements,1);
}
assert(pick(course,course.sessions[25].id,bank.VATLY).questions.some(q=>q.id===tf.id));
assert.throws(()=>maintenance(course,'VATLY',addDays(start,83),'19:00'));
const extra=maintenance(model,'VATLY',addDays(start,84),'19:00');
assert(extra.maintenance);
assert.throws(()=>move(model,extra.id,addDays(start,1),'19:00',start),/tuần 13/);
move(model,extra.id,addDays(start,91),'19:00',start);
assert.equal(extra.week,14);
move(model,extra.id,addDays(start,84),'19:00',start);
assert.equal(extra.week,13);
complete(model,extra.id,makeResult(extra));
assert.equal(streak(model,extra.date).current,73);
console.log('PASS 72 lessons, 57 pilot candidates, legacy evidence, TF by statement, maintenance day 85');

// Streak is independent of course length. Count a doubled day only once.
const long=initial();
for(let i=0;i<1000;i++){
    const date=addDays(start,i);
    const record={date,status:'done',result:{date}};
    long.sessions.push(record);
    if(i%7===0) long.sessions.push(structuredClone(record));
    if([85,365,1000].includes(i+1)) assert.equal(streak(long,date).current,i+1);
}
assert.equal(streak(long,addDays(start,1001)).best,1000);
console.log('PASS 1000 scheduled days with duplicate completions');

// Multi-page compaction across 1000 realistic sessions: bit-exact streak, profile & pick under 950KB.
const unpaged=create(), paged=structuredClone(unpaged);
let archivedCount=0, pageCount=0;
const stepSession=(st,s)=>{
    const pool=s.kind==='exam'?bank[s.subject]:pilot[s.subject].concat(bank[s.subject]);
    const {questions}=pick(st,s.id,pool);
    const items=questions.map((q,k)=>({
        id:q.id,topic:q.topicId,skill:q.skill||q.topicId,part:q.part,
        correct:(s.index+k)%4!==0,
        ...(q.part===2?{statements:q.statements.map((o,m)=>({id:o.id,correct:(k+m)%3!==0}))}:{})
    }));
    complete(st,s.id,{attemptId:s.id,parts:s.subject==='TINHOC'?[5.5,3]:[3,3,2.5],
        answered:items.length,total:items.length,reviewed:true,date:s.date,items});
};
const ordered=[...unpaged.sessions].sort((a,b)=>a.date.localeCompare(b.date));
for(const s of ordered){
    stepSession(unpaged,unpaged.sessions.find(x=>x.id===s.id));
    stepSession(paged,paged.sessions.find(x=>x.id===s.id));
}
for(let n=72;n<1000;n++){
    const subj=subjects[n%3];
    const date=addDays(start,84+(n-72));
    const su=maintenance(unpaged,subj,date,'19:30');
    const sp=maintenance(paged,subj,date,'19:30');
    assert.equal(sp.index,su.index);
    stepSession(unpaged,su);
    stepSession(paged,sp);
    if(n%60===0){
        const ev=compact(paged,6);
        if(ev.length){ archivedCount+=ev.length; pageCount++; }
    }
    if([120,365,700,999].includes(n)){
        assert.deepEqual(streak(paged,date),streak(unpaged,date));
        for(const s of subjects) assert.deepEqual(profile(paged,s),profile(unpaged,s));
    }
}
const tailEv=compact(paged,6);
if(tailEv.length){ archivedCount+=tailEv.length; pageCount++; }
const checkDate=addDays(start,84+930);
assert.deepEqual(streak(paged,checkDate),streak(unpaged,checkDate));
for(const s of subjects){
    assert.deepEqual(profile(paged,s),profile(unpaged,s));
    const mu=maintenance(unpaged,s,addDays(checkDate,subjects.indexOf(s)),'19:30');
    const mp=maintenance(paged,s,addDays(checkDate,subjects.indexOf(s)),'19:30');
    const pool=pilot[s].concat(bank[s]);
    assert.deepEqual(pick(paged,mp.id,pool).questions.map(q=>q.id),pick(unpaged,mu.id,pool).questions.map(q=>q.id));
}
const pagedBytes=Buffer.byteLength(JSON.stringify(paged));
const unpagedBytes=Buffer.byteLength(JSON.stringify(unpaged));
assert.ok(unpagedBytes>950000,`unpaged=${unpagedBytes}`);
assert.ok(pagedBytes<300000,`paged=${pagedBytes}`);
assert.ok(pageCount>=10 && archivedCount>900,`pages=${pageCount}, archived=${archivedCount}`);
console.log(`PASS 1000-session pagination (${pageCount} pages, ${unpagedBytes}B -> ${pagedBytes}B, bit-exact streak/profile/pick)`);
