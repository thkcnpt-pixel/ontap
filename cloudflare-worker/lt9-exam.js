import { gradeQuestion } from '../js/quiz/grader.js';
import { utc } from './lt9-model.js';

const sizes = { TOAN:[12,4,6], VATLY:[18,4,6], TINHOC:[24,4,0] };
const types = ['mcq','truefalse','short'];
function eligible(e, subject) {
  if (e.subject !== subject || !e.id || !e.revision || e.approved !== true ||
      e.private !== true || e.leaked !== false || !Number.isSafeInteger(e.releaseAt) ||
      !Array.isArray(e.items) || (e.reserve===true ? e.week!==null : ![1,6,9,10,11].includes(e.week))) return false;
  const rows = e.items.map(i => i.question);
  if (!rows.every(q => {
    if (!q?.id || typeof q.question !== 'string' || !q.question || q.image && typeof q.image !== 'string') return false;
    const valid = list => list?.length === 4 && list.every(o => typeof o?.text === 'string');
    if (q.type === 'mcq') return valid(q.options) && [0,1,2,3].includes(q.answer);
    if (q.type === 'truefalse') return valid(q.statements) && q.statements.every(o => typeof o.answer === 'boolean');
    return q.type === 'short' && [q.answer].flat().length && [q.answer].flat().every(x =>
      ['number','string'].includes(typeof x) && String(x).trim());
  })) return false;
  if (new Set(rows.map(q => q.id)).size !== rows.length) return false;
  if (subject === 'TINHOC' && !['Chung','THUD'].every(t =>
    rows.filter(q => q.type === 'truefalse' && q.track === t).length === 2)) return false;
  return sizes[subject].every((n,i) => rows.filter(q => q.type === types[i]).length === n);
}

// Build a strict projection. Never pass through source IDs, statement answers or solutions.
function publicQuestion({question:q}, i) {
  const row = { key:'q'+i, type:q.type, question:q.question };
  if (q.image) row.image=q.image;
  if (q.type === 'mcq') row.options=q.options.map(o=>({text:o.text}));
  if (q.type === 'truefalse') row.statements=q.statements.map(o=>({text:o.text}));
  return row;
}

function grade(e, attempt, answers, now) {
  const parts = e.subject === 'TINHOC' ? [0,0] : [0,0,0];
  let answered=0;
  const items=e.items.map(({question:q},i)=>{
    const value=answers['q'+i];
    const part=types.indexOf(q.type)+1;
    const question={type:q.type,answer:q.answer};
    let answer;
    if (part===1) {
      question.options=q.options.map((o,index)=>({index,text:o.text}));
      if ([0,1,2,3].includes(value)) answer=value;
    } else if (part===2) {
      question.statements=q.statements.map((o,id)=>({id,answer:o.answer}));
      if(Array.isArray(value)) answer=value;
    } else if (typeof value==='string' && value.length<=100) answer=value;
    const detail=gradeQuestion(question,answer,{subjectId:e.subject});
    if(detail.answered) answered++;
    parts[part-1]+=Math.round(100*detail.points);
    return { id:attempt.attemptId+'-'+i, topic:q.topicId||q.topic||q.type,
      skill:q.skill||q.topicId||q.topic||q.type, part, correct:detail.isCorrect,
      ...(part===2 ? { statements:question.statements.filter(o=>typeof answer?.[o.id]==='boolean')
        .map(o=>({id:o.id,correct:answer[o.id]===o.answer})) } : {}) };
  });
  return {attemptId:attempt.attemptId,score:parts.reduce((a,b)=>a+b,0)/100,
    parts:parts.map(n=>n/100),answered,total:items.length,items,
    date:new Intl.DateTimeFormat('sv-SE',{timeZone:attempt.zone}).format(now)};
}

export function compactAttempts(account, now = Date.now(), keepPerSubject = 2) {
  const list = account.attempts;
  if (!list?.length) return [];
  const keepIdx = new Set();
  const bySubject = new Map();
  list.forEach((a, i) => {
    if (!a.revoked && !a.result && now <= a.deadline) keepIdx.add(i);
    else {
      if (!bySubject.has(a.subject)) bySubject.set(a.subject, []);
      bySubject.get(a.subject).push(i);
    }
  });
  for (const indices of bySubject.values()) {
    for (const i of indices.slice(-Math.max(1, keepPerSubject))) keepIdx.add(i);
  }
  const evicted = list.filter((_, i) => !keepIdx.has(i));
  if (!evicted.length) return [];
  const arch = account.attemptArchive ||= { records: [], questionIds: [], families: [] };
  const qIds = new Set(arch.questionIds);
  const fams = new Set(arch.families);
  for (const a of evicted) {
    for (const id of a.questionIds || []) qIds.add(id);
    for (const f of a.families || []) fams.add(f);
    arch.records.push({
      subject: a.subject, week: a.week, sessionId: a.sessionId,
      examId: a.examId, revision: a.revision, minutes: a.minutes,
      deadline: a.deadline, revoked: !!a.revoked,
      ...(a.result && { result: { score: a.result.score, parts: a.result.parts, date: a.result.date } })
    });
  }
  arch.questionIds = [...qIds];
  arch.families = [...fams];
  account.attempts = list.filter((_, i) => keepIdx.has(i));
  return evicted;
}

export function verified(account, bank, now) {
  const all = [...(account.attemptArchive?.records || []), ...(account.attempts || [])];
  return all.flatMap(a=>{
    const e=bank.find(e=>e.id===a.examId && e.revision===a.revision);
    if(a.revoked || (!a.result && now<=a.deadline)) return [];
    return [{subject:a.subject, examId:a.examId, approved:!!e && eligible(e,a.subject),
      unseen:true, firstAttempt:true,noPreview:true,onTime:!!a.result,
      minutes:a.minutes,counts:sizes[a.subject],common:2,thud:2,
      score:a.result?.score??0, parts:a.result?.parts, date:a.result?.date}];
  });
}

export function exam(account, req, bank, now) {
  const attempts=account.attempts ||= [];
  const archRecords=account.attemptArchive?.records || [];
  const s=account.state?.sessions.find(row=>row.id===req.sessionId);
  if(!s || s.kind!=='exam' || !Object.hasOwn(sizes,s.subject)) return {status:'unavailable'};
  const pool=bank.filter(e=>eligible(e,s.subject) && (e.week===s.week || e.reserve===true));
  let a=attempts.find(t=>t.sessionId===s.id && !t.revoked) || archRecords.find(t=>t.sessionId===s.id && !t.revoked);
  if(a && (a.week!==s.week || a.subject!==s.subject)) return {status:'unavailable'};
  let e=pool.find(t=>t.id===a?.examId && t.revision===a?.revision);
  if(a && !e){
    a.revoked=true;
    return {status:'leaked',changed:true};
  }
  if(req.answers!=null && (!a || !a.attemptId || a.attemptId!==req.attemptId)) return {status:'leaked'};
  if(a?.result) return {status:'ok',result:a.result};
  if(s.status!=='pending'||account.state.courses[s.subject]?.status!=='active') return {status:'unavailable'};
  if(a && now>a.deadline) return {status:'expired'};
  let changed=false;
  if(!a){
    const allAttempts=[...archRecords,...attempts];
    if(s.subject==='TOAN' && !account.state.courses[s.subject].full) return {status:'unavailable'};
    if(allAttempts.some(t=>!t.revoked && t.subject===s.subject && t.week===s.week)) return {status:'unavailable'};
    const seen=new Set([
      ...(account.attemptArchive?.questionIds || []),
      ...attempts.flatMap(t=>t.questionIds),
      ...(account.state.courses[s.subject].prior?.ids || []),
      ...(account.state.archive?.subjects?.[s.subject]?.countedIds || []),
      ...(account.state.archive?.subjects?.[s.subject]?.excludedIds || []),
      ...account.state.sessions.flatMap(row=>(row.result?.items || []).map(item=>item.id))
    ]);
    const families=new Set([
      ...(account.attemptArchive?.families || []),
      ...attempts.flatMap(t=>t.families || [])
    ]);
    const fresh=pool.filter(row=>!allAttempts.some(t=>t.examId===row.id) &&
      !row.items.some(i=>seen.has(i.question.id) || (i.family && families.has(i.family))));
    if(!fresh.length) return {status:'unavailable'};
    e=fresh.find(row=>!row.reserve) || fresh.find(row=>row.reserve);
    if(e && e.releaseAt>now) return {status:'early'};
    if(!e || now<utc(s.date,s.time,account.state.zone)) return {status:'early'};
    if(attempts.some(t=>!t.revoked && !t.result && t.deadline>=now)) return {status:'pending'};
    const minutes=s.subject==='TOAN'?90:50;
    a={subject:s.subject,week:s.week,sessionId:s.id,examId:e.id,revision:e.revision,
      questionIds:e.items.map(i=>i.question.id),families:e.items.map(i=>i.family).filter(Boolean),zone:account.state.zone,
      attemptId:crypto.randomUUID(),minutes,startedAt:now,deadline:now+minutes*60000};
    attempts.push(a);
    changed=true;
  }
  if(req.answers!=null){
    const result=grade(e,a,req.answers,now);
    if(!result.answered) return {status:'empty'};
    a.result=result;
    return {status:'ok',result,changed:true};
  }
  return {status:'ok',attemptId:a.attemptId,startedAt:a.startedAt,deadline:a.deadline,
    questions:e.items.map(publicQuestion),changed};
}
