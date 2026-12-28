import { gradeQuiz } from '../quiz/grader.js';
import { itemParameters } from './knowledge-graph.service.js';

export const subjects = {toan:'Toán', vatly:'Vật lí', tinhoc:'Tin học'};

function permitted(result) {
  if (!result || !Object.hasOwn(subjects,result.subjectId) || result.deferredGrading || result.hidden === true ||
      result.allowSelectiveHarvest === false || result.evalSource === 'unrated_private' ||
      result.scoreVisibility === 'hidden' || result.answerVisibility === 'hidden') return false;
  if (!result.assignmentId) return true;
  return (result.scoreVisibility === 'immediate' || result.resultsReleased === true) &&
    (['immediate','instant'].includes(result.answerVisibility) ||
      (result.answerVisibility === 'after_release' && result.resultsReleased === true));
}

function transaction(uid, mode, run) {
  return new Promise((resolve,reject)=>{
    const open = indexedDB.open('ontap-a00-v1',1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore('attempts',{keyPath:['uid','id']});
      store.createIndex('owner','uid');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('attempts',mode);
      const request = run(tx.objectStore('attempts'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}

function item(q,result) {
  const key = q.key || q.id;
  const detail = result.details?.[key] || {};
  const choices = Array.isArray(q.options) ? q.options.map((o,i)=>({index:o?.index ?? i,text:o?.text ?? o})) : undefined;
  const statements = Array.isArray(q.statements) ? q.statements.filter(Boolean).map(s=>({
    id:s.id, text:s.text, answer:s.answer, irt:itemParameters(q,s),
    chosen:detail.userAnswer?.[s.id] ?? null
  })) : undefined;
  return {
    key, originalKey:q.originalKey || q.id || key, topic:q.topicId, skill:q.skill,
    level:q.levelId, type:q.type, part:q.part, question:q.question, choices, statements,
    needsImage:Boolean(q.image || (Array.isArray(q.options) && q.options.some(o=>o?.image)) || (Array.isArray(q.statements) && q.statements.some(s=>s?.image))),
    answer:q.answer, explanation:q.explanation, chosen:detail.userAnswer ?? null,
    answered:Boolean(detail.answered), correct:Boolean(detail.isCorrect), points:detail.points ?? 0, maxPoints:detail.maxPoints ?? 0,
    quality:q.qualityFlag || 'unverified', irt:statements ? undefined : itemParameters(q),
    seconds:result.timePerQuestion?.[key] ?? null, flagged:result.flagged?.[key] ?? false,
    certainty:result.certainty?.[key] || null, changes:q.type==='mcq' && result.changes ? result.changes[key] || 0 : null,
    cause:result.causes?.[key] || null
  };
}

export function capture(id,result,legacy=false) {
  if (!id || !permitted(result) || !Array.isArray(result.questions) || !result.questions.length ||
      result.questions.some(q=>!q || !result.details?.[q.key || q.id] || q.allowSelectiveHarvest === false || q.evalSource === 'unrated_private')) return null;
  return {id,subject:result.subjectId, date:Number.isFinite(result.createdAt) ? result.createdAt : 0, duration:result.durationSec,
    score:result.score, earned:result.earnedPoints, maximum:result.maxPoints,
    legacy, retry:legacy ? null : Boolean(result.isRetry || result.isRemedial || result.isSrsReview),
    mode:result.roadmapId ? 'roadmap' : result.assignmentId ? 'class' : result.cbtMode ? 'cbt' : 'practice',
    items:result.questions.map(q=>item(q,result))};
}

export async function saveAttempt(uid,result) {
  // Class access can be revoked. Only consult the current visibility snapshot for these.
  if (!uid || !result.archiveId || result.assignmentId) return;
  const row = capture(result.archiveId,result);
  if (row) await transaction(uid,'readwrite',store=>store.put({uid,...row}));
}

export async function readArchive(uid) {
  if (!uid) return {missing:0, attempts:[]};
  const attempts = new Map();
  let missing = 0;
  const rows = await transaction(uid,'readonly',store=>store.index('owner').getAll(uid));
  for (const row of rows || []) {
    if (!row?.id || row.mode === 'class' || !Object.hasOwn(subjects,row.subject) || !Array.isArray(row.items) || row.items.some(q=>!q)) continue;
    const {uid:owner,...clean} = row;
    attempts.set(clean.id,clean);
  }
  let snapshots = {};
  try {
    const parsed = JSON.parse(localStorage.getItem('thkc_attempt_snapshots_v1_'+uid) || '{}');
    snapshots = parsed && typeof parsed === 'object' ? parsed : {};
  } catch { missing++; }
  for (const saved of Object.values(snapshots)) {
    if (!saved || !permitted(saved)) continue;
    const id = saved.archiveId || saved.id;
    if (!id) { missing++; continue; }
    if (attempts.has(id)) continue;
    const questions = saved.questionsSnapshot;
    if (!Array.isArray(questions) || !questions.length) { missing++; continue; }
    try {
      const graded = gradeQuiz(questions,saved.answers,{subjectId:saved.subjectId});
      const row = capture(id,{...saved,questions,details:graded.details},true);
      if (row) {
        row.regradedScore = graded.score;
        row.scoreMismatch = graded.score !== saved.score;
        attempts.set(row.id,row);
      }
    } catch { missing++; }
  }
  return {missing, attempts:[...attempts.values()].sort((a,b)=>(a.date||0)-(b.date||0))};
}

// Retain the first encounter even when the exported date range starts later.
export function analyze(attempts) {
  const seen = new Map();
  const stems = new Set();
  for (const attempt of attempts || []) {
    if (!Array.isArray(attempt?.items)) continue;
    for (const q of attempt.items) {
      if (!q) continue;
      const prefix = attempt.subject+'|'+q.topic+'|';
      const id = prefix+q.originalKey;
      const stem = q.needsImage ? id : prefix+JSON.stringify([q.question,q.choices?.map(o=>o?.text ?? o).sort(),
        q.statements?.map(s=>s?.text)]).toLowerCase().replace(/\s+/g,' ').trim();
      const template = stem.replace(/\d+(?:[.,]\d+)?/g,'#');
      const previous = seen.get(id) ?? seen.get(stem);
      q.exposure = previous != null ? 'repeat' : attempt.retry ? 'review' : stems.has(template) ? 'possible_variant' :
        attempt.legacy ? 'unknown' : 'first_recorded';
      q.daysSince = previous != null ? (attempt.date-previous)/86400000 : null;
      seen.set(id,attempt.date);
      seen.set(stem,attempt.date);
      stems.add(template);
    }
  }
  return attempts;
}

export function examCheck(uid, subject, result) {
  const key = 'a00:check:'+uid+':'+subject;
  let series = [];
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(saved)) {
      const seenIds = new Set();
      series = saved.filter(row=>{
        if (!Number.isFinite(row?.score) || !Number.isFinite(row.date) || seenIds.has(row.id)) return false;
        if (row.id != null) seenIds.add(row.id);
        return true;
      });
    }
  } catch { /* Keep the study archive available when a comparison is corrupted. */ }
  if (result && result.id != null && Number.isFinite(result.score) && Number.isFinite(result.date) &&
      !series.some(row=>row.id===result.id)) {
    series.push({id:result.id,date:result.date,estimate:Number.isFinite(result.estimate) ? result.estimate : null,score:result.score});
    localStorage.setItem(key,JSON.stringify(series));
  }
  return series;
}
