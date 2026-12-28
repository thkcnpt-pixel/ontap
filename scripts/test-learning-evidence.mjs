// Offline integration test. Run with Node >=22.15.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { repeatWeight, retention, tfExpected, targets, prepareEvidence } from '../js/services/learning-evidence.js';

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
