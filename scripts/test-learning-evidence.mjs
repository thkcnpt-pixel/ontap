// Offline integration test. Run with Node >=22.15.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { repeatWeight, retention, tfExpected, targets, prepareEvidence, eligible } from '../js/services/learning-evidence.js';

globalThis.packs = JSON.parse(readFileSync(new URL('../data/catalog.json',import.meta.url))).packs;
globalThis.localStorage = new class extends Map {
  getItem(k){ return this.get(k); }
  setItem(k,v){ this.set(k,v); }
};
const stubs = {
  'firebase.js':'export const auth={currentUser:{uid:"fixture"}},db={},COLLECTIONS={},writeBatch=0,doc=()=>{},getDoc=()=>({exists:()=>false}),setDoc=0,getDocs=0,collection=0,query=0,limit=0,serverTimestamp=0,increment=0;',
  'state.js':'export const getState=()=>null,setState=()=>{};',
  'ai-config.js':'export const getSavedGeminiKey=0,saveGeminiKey=0,getSavedAiProxyUrl=0,saveAiProxyUrl=0,invokeGeminiSingleKeyWithRetry=0;',
  'offline.service.js':'export const isOnline=()=>false,withTimeout=0,enqueue=()=>{},registerFlusher=()=>{};',
};
registerHooks({load(url,ctx,next){
  // Select the preserved legacy path for the same subjects and inputs.
  if (url.endsWith('/learning-evidence.js?legacy')) return {
    format:'module',shortCircuit:true,source:'export * from "./learning-evidence.js"; export const targets={};'
  };
  if (url.endsWith('.service.js?legacy')) {
    const old = readFileSync(new URL(url),'utf8')
      .replaceAll('./learning-evidence.js','./learning-evidence.js?legacy')
      .replaceAll('./knowledge-graph.service.js','./knowledge-graph.service.js?legacy');
    return {source:old,format:'module',shortCircuit:true};
  }
  const source = stubs[url.split('/').pop()];
  return source ? {source,format:'module',shortCircuit:true} : next(url,ctx);
}});
const archive = await import('../js/services/a00-archive.js');
const result = {subjectId:'tinhoc',createdAt:1000,score:10,
  questions:[{key:'id',question:'Test',type:'mcq',answer:0,levelId:'NB',
    options:[{index:1,text:'B'},{index:0,text:'A'}],empiricalIrt:{p:0,sampleSize:40}}],
  details:{id:{points:.25,maxPoints:.25,answered:true,isCorrect:true,userAnswer:0}}};
assert.equal(archive.capture('x',{...result,assignmentId:'locked',answerVisibility:'never'}),null);
assert.equal(archive.capture('x',{...result,deferredGrading:true}),null);
assert.equal(archive.capture('x',{...result,hidden:true}),null);
assert.equal(archive.capture('x',{...result,details:{}}),null);
assert.ok(archive.capture('x',{...result,assignmentId:'released',answerVisibility:'after_release',resultsReleased:true}));
localStorage.setItem('a00:check:fixture:tinhoc',JSON.stringify([
  {id:'same',date:1,score:8},{id:'same',date:1,score:8},{date:2,score:null},null
]));
assert.equal(archive.examCheck('fixture','tinhoc').length,1);
const saved = archive.capture('x',result);
assert.equal(saved.items[0].chosen,0);
assert.ok(saved.items[0].irt.b > -1.2);
assert.equal(archive.analyze([saved,structuredClone(saved)])[1].items[0].exposure,'repeat');
{
  const ownerUid = 'uid_owner_777';
  const ownerEmail = 'hocsinh.chu@example.edu.vn';
  const otherUid = 'uid_other_999';
  const otherEmail = 'nguoi.khac@example.edu.vn';
  const localNoon = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
  const dEarly = localNoon(2026, 3, 1);
  const dIn1 = localNoon(2026, 3, 10);
  const dIn2 = localNoon(2026, 3, 11);

  const mkAttempt = ({ id, uid, email, displayName, subject, date, key, qualityFlag }) => {
    const captured = archive.capture(id, {
      subjectId: subject,
      createdAt: date,
      score: 10,
      questions: [{
        key,
        question: `Cau hoi ${key}`,
        type: 'mcq',
        answer: 0,
        levelId: 'NB',
        options: [{ index: 0, text: 'A' }, { index: 1, text: 'B' }],
        ...(qualityFlag ? { qualityFlag } : {}),
      }],
      details: { [key]: { points: 0.25, maxPoints: 0.25, answered: true, isCorrect: true, userAnswer: 0 } },
    });
    return { ...captured, id, uid, email, displayName };
  };

  const fixtures = [
    mkAttempt({ id: `att_${ownerUid}_early`, uid: ownerUid, email: ownerEmail, displayName: 'Nguyen Chu', subject: 'toan', date: dEarly, key: 'TOAN-HAMSO-NB-1' }),
    mkAttempt({ id: `att_${ownerEmail}_in`, uid: ownerUid, email: ownerEmail, displayName: 'Nguyen Chu', subject: 'toan', date: dIn1, key: 'TOAN-HAMSO-NB-1', qualityFlag: 'key_mismatch' }),
    mkAttempt({ id: 'att_owner_vatly', uid: ownerUid, email: ownerEmail, displayName: 'Nguyen Chu', subject: 'vatly', date: dIn2, key: 'VATLY-NHIET-NB-1' }),
    mkAttempt({ id: `att_${otherUid}_leak`, uid: otherUid, email: otherEmail, displayName: 'Tran Khac', subject: 'toan', date: dIn1, key: 'TOAN-HAMSO-NB-1' }),
    { ...mkAttempt({ id: 'att_other_userid', uid: ownerUid, email: otherEmail, displayName: 'Tran Khac', subject: 'toan', date: dIn1, key: 'TOAN-HAMSO-NB-2' }), userId: otherUid },
  ];
  const checks = {
    toan: [
      { id: 'c1', uid: ownerUid, email: ownerEmail, date: dEarly, score: 7.5, estimate: 7.2 },
      { id: 'c2', uid: ownerUid, email: ownerEmail, date: dIn1, score: 8.5, estimate: 8.1 },
      { id: 'c3', uid: otherUid, email: otherEmail, date: dIn1, score: 9.5, estimate: 9.0 },
    ],
    vatly: [
      { id: 'c4', uid: ownerUid, email: ownerEmail, date: dIn2, score: 8.0, estimate: 7.8 },
    ],
  };
  const roadmap = [
    { uid: ownerUid, email: ownerEmail, subject: 'toan', week: 1, date: '2026-03-01', kind: 'practice', minutes: 45 },
    { uid: ownerUid, email: ownerEmail, subject: 'toan', week: 2, date: '2026-03-10', kind: 'review', minutes: 60 },
    { uid: ownerUid, email: ownerEmail, subject: 'vatly', week: 2, date: '2026-03-11', kind: 'practice', minutes: 30 },
    { uid: otherUid, email: otherEmail, subject: 'toan', week: 2, date: '2026-03-10', kind: 'practice', minutes: 50 },
  ];

  const fullExport = archive.buildLearningExport({
    uid: ownerUid,
    attempts: fixtures,
    checks,
    roadmap,
    now: dIn2,
  });
  assert.equal(fullExport.attempts.length, 3);
  assert.equal(fullExport.checks.toan.length, 2);
  assert.equal(fullExport.checks.vatly.length, 1);
  assert.equal(fullExport.roadmap.length, 3);
  assert.match(fullExport.dictionary.quality, /key_mismatch/);
  assert.match(fullExport.dictionary.quality, /bỏ qua/i);
  assert.match(fullExport.dictionary.quality, /không dùng.*ước lượng năng lực/i);

  const fullJson = JSON.stringify(fullExport);
  for (const secret of [ownerUid, ownerEmail, otherUid, otherEmail, 'Nguyen Chu', 'Tran Khac']) {
    assert.equal(fullJson.includes(secret), false, `Export leaked ${secret}`);
  }
  for (const a of fullExport.attempts) {
    assert.equal('uid' in a, false);
    assert.equal('email' in a, false);
    assert.equal(a.id.includes('@'), false);
    assert.equal(a.id.includes(ownerUid), false);
  }

  const filtered = archive.buildLearningExport({
    uid: ownerUid,
    attempts: fixtures,
    checks,
    roadmap,
    filters: { subject: 'toan', dateFrom: '2026-03-08', dateTo: '2026-03-12' },
    now: dIn2,
  });
  assert.equal(filtered.filters.subject, 'toan');
  assert.equal(filtered.filters.mode, 'custom');
  assert.equal(filtered.attempts.length, 1);
  assert.equal(filtered.attempts[0].subject, 'toan');
  assert.equal(filtered.attempts[0].date, dIn1);
  assert.equal(filtered.attempts[0].attemptNumber, 2);
  assert.equal(filtered.attempts[0].items[0].exposure, 'repeat');
  assert.equal(filtered.attempts[0].items[0].quality, 'key_mismatch');
  assert.deepEqual(Object.keys(filtered.checks), ['toan']);
  assert.equal(filtered.checks.toan.length, 1);
  assert.equal(filtered.checks.toan[0].score, 8.5);
  assert.equal(filtered.roadmap.length, 1);
  assert.equal(filtered.roadmap[0].subject, 'toan');
  assert.equal(filtered.roadmap[0].date, '2026-03-10');
  const filteredJson = JSON.stringify(filtered);
  for (const secret of [ownerUid, ownerEmail, otherUid, otherEmail]) {
    assert.equal(filteredJson.includes(secret), false, `Filtered export leaked ${secret}`);
  }

  const presetExport = archive.buildLearningExport({
    uid: ownerUid,
    attempts: fixtures,
    checks,
    roadmap,
    filters: { days: 7 },
    now: dIn2,
  });
  assert.equal(presetExport.filters.mode, 'preset');
  assert.equal(presetExport.attempts.length, 2);
  assert.deepEqual(presetExport.attempts.map((a) => a.subject).sort(), ['toan', 'vatly']);
}
const legacy = await import('../js/services/ai-diagnostic.service.js?legacy');
const data = await import('../js/services/data.service.js');
const ai = await import('../js/services/ai-diagnostic.service.js');
const kg = await import('../js/services/knowledge-graph.service.js');
assert.deepEqual([null,0,1,7].map(repeatWeight),[1,.1,.35,.65]);
assert.equal(retention(7,7),.5);
for (let i=0;i<=4;i++) assert.ok(Math.abs(tfExpected([0,1,2,3].map(x=>Number(x<i)))-[0,.1,.25,.5,1][i])<1e-9);
assert.ok(tfExpected(Array(4).fill(.5))>tfExpected(Array(4).fill(.5),0));
const tf = {key:'one',type:'truefalse',topicId:'NHIET',levelId:'VD',statements:[{id:'a',answer:true,levelId:'TH'},{id:'b',answer:true},{id:'c',answer:true}]};
globalThis.fetch = async path=>({
  ok:true,json:async()=>path.startsWith('data/bank/') ? {questions:[
    {...tf,id:'one',question:'Test',qualityFlag:'key_mismatch',evalSource:'unrated_private',allowSelectiveHarvest:false,
      stmtLevels:{b:'NB'},statements:tf.statements.map(s=>({...s,level:'VDC'}))}
  ]} : JSON.parse(readFileSync(new URL('../'+path,import.meta.url))),
});
const [normalized] = await data.loadQuestions('vatly',{topicId:'NHIET',levelId:'VD'});
assert.equal(normalized.qualityFlag,'key_mismatch');
assert.equal(normalized.evalSource,'unrated_private');
assert.equal(normalized.allowSelectiveHarvest,false);
assert.equal(normalized.stmtLevels.b,'NB');
assert.equal(normalized.statements[0].levelId,'TH');
assert.equal(normalized.statements[0].level,'VDC');
const quiz = {subjectId:'vatly',questions:[tf],durationSec:90,details:{one:{answered:true,userAnswer:{a:true,b:false},points:.1,maxPoints:1}}};
assert.equal(eligible(tf,quiz),true);
assert.equal(eligible({...tf,qualityFlag:'key_mismatch'},quiz),false);
assert.equal(eligible(tf,{...quiz,qualityFlag:'key_mismatch'}),false);
const mcqValid = {key:'m1',type:'mcq',levelId:'NB',answer:0};
const mcqRes = {details:{m1:{answered:true,isCorrect:true,userAnswer:0}}};
assert.equal(eligible(mcqValid,mcqRes),true);
assert.equal(eligible({...mcqValid,qualityFlag:'key_mismatch'},mcqRes),false);
assert.equal(eligible(mcqValid,{...mcqRes,qualityFlag:'key_mismatch'}),false);
for (const bad of [{evalSource:'unrated_private'},{levelId:'CUSTOM'},{qualityFlag:'key_mismatch'},{allowSelectiveHarvest:false}]) {
  const {model} = await ai.updateAiModelAfterQuiz({...quiz,questions:[{...tf,...bad}]});
  assert.equal(model.totalQuestionsAnswered,0);
}
const graded = await ai.updateAiModelAfterQuiz(quiz);
const b = graded.model.subjects.vatly;
assert.equal(b.totalCorrect,.5);
assert.equal(b.cognitiveLevels.TH.correct,1);
assert.equal(b.cognitiveLevels.VD.attempts,1);
assert.equal(b.longitudinal.knowledgeNodes.vatly_NHIET.attempts,1);
assert.equal(quiz.questions[0].statements.length,3);
assert.equal(b.scoreHistory[0].predicted,null);
assert.equal((await ai.updateAiModelAfterQuiz(quiz)).model.subjects.vatly.evidence.recent.length,1);
const many = Array.from({length:410},(_,i)=>({...tf,key:String(i)}));
const branch = {};
prepareEvidence({...quiz,questions:many,details:Object.fromEntries(many.map(q=>[q.key,quiz.details.one]))},'vatly',branch,Date.now());
assert.equal(branch.evidence.recent.length,400);

let now = Date.now();
Date.now = ()=>now;
for (const [subjectId,parts] of Object.entries(targets)) {
  localStorage.clear();
  let previous,previousLegacy;
  const legacyStorage = new localStorage.constructor();
  const metrics = {mae:0,brier:0,baselineMae:0,baselineBrier:0};
  const topics = [...new Set(Object.keys(packs).filter(k=>k.startsWith(subjectId.toUpperCase()+'-')).map(k=>k.split('-')[1]))];
  for (let t=0;t<6;t++) {
    now+=86400000;
    const questions = [],details = {};
    let actual = 0;
    for (const [part,[count,points]] of parts.entries()) {
      for(let i=0;i<count;i++){
        const key = [t,part,i].join('-');
        const q = {key,topicId:topics[i%topics.length],type:['mcq','truefalse','short'][part],levelId:'TH'};
        const hit = (t+i)%4 !== 0;
        const d = {answered:true,isCorrect:hit,points:hit?points:0,maxPoints:points};
        if (part===1) {
          q.statements = 'abcd'.split('').map(id=>({id,answer:true}));
          d.userAnswer = Object.fromEntries(q.statements.map(s=>[s.id,hit]));
        }
        actual += d.points;
        questions.push(q);
        details[key]=d;
        if(previous && part===0){
          const node = previous.longitudinal.knowledgeNodes[subjectId+'_'+q.topicId];
          const prob = kg.computeIrt3plProbability(kg.applySafeTimeDecay(node.theta,node.lastPracticedAt,now,node.halfLife).decayedTheta,kg.FIXED_IRT_3PL_PARAMS.mcq.TH);
          metrics.brier += (prob-Number(hit))**2/count/5;
          const oldNode = previousLegacy.longitudinal.knowledgeNodes[subjectId+'_'+q.topicId];
          const oldP = kg.computeIrt3plProbability(kg.applySafeTimeDecay(oldNode.theta,oldNode.lastPracticedAt,now).decayedTheta,kg.FIXED_IRT_3PL_PARAMS.mcq.TH);
          metrics.baselineBrier += (oldP-Number(hit))**2/count/5;
        }
      }
    }
    if(previous){
      metrics.mae += Math.abs(previous.predictedScore10-actual)/5;
      metrics.baselineMae += Math.abs(previousLegacy.predictedScore10-actual)/5;
    }
    const input = {subjectId,questions,details,durationSec:1500,score:actual,earnedPoints:actual,maxPoints:10};
    const currentStorage = globalThis.localStorage;
    globalThis.localStorage = legacyStorage;
    previousLegacy = (await legacy.updateAiModelAfterQuiz(input)).model.subjects[subjectId];
    assert.equal(previousLegacy.evidence,undefined);
    globalThis.localStorage = currentStorage;
    const result = await ai.updateAiModelAfterQuiz(input);
    const current = result.model.subjects[subjectId];
    assert.equal(current.scoreHistory.at(-1).predicted,previous?.predictedScore10??null);
    assert.ok(Number.isFinite(current.predictedScore10) && current.predictedScore10<=10);
    assert.equal(ai.getSubjectPredictionDetail(current).margin,null);
    assert.equal(current.evidence.exams.length,Math.min(5,t+1));
    assert.equal(current.evidence.exams.at(-1),actual);
    if (t===0) {
      const saved = new Map(localStorage);
      const extra = {...questions[0],key:'bad',qualityFlag:'key_mismatch'};
      for (const variant of [
        {...input,questions:[...questions,extra],details:{...details,bad:details[questions[0].key]}},
        {...input,questions:questions.slice(0,1)},
        {...input,questions:questions.map(q=>({...q,topicId:topics[0]}))},
        input,
      ]) {
        if (variant!==input) localStorage.clear();
        const check = (await ai.updateAiModelAfterQuiz(variant)).model.subjects[subjectId];
        assert.equal(check.evidence.exams?.length || 0,variant===input ? 1 : 0);
        localStorage.clear();
        saved.forEach((v,k)=>localStorage.set(k,v));
      }
    }
    previous = current;
  }
  console.log(subjectId,'synthetic, baseline legacy algorithm',metrics);
}
