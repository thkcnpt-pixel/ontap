import assert from 'node:assert/strict';
import { exam, verified, compactAttempts } from './lt9-exam.js';
import { initial, enroll, milestoneFor } from '../js/roadmap/core.js';
import { utc } from './lt9-model.js';
for(const subject of ['TOAN','VATLY','TINHOC']){
  const state=initial();
  const account={state};
  enroll(state,subject,{start:'2027-01-04',full:true});
  const slots=state.sessions.filter(s=>s.kind==='exam');
  const counts={TOAN:[12,4,6],VATLY:[18,4,6],TINHOC:[24,4,0]}[subject];
  const bank=slots.map((s,i)=>({
    id:'demo'+i,subject,week:s.week,releaseAt:utc(s.date,s.time,state.zone),
    approved:true,private:true,leaked:false,revision:1,
    items:counts.flatMap((n,k)=>Array.from({length:n},(_,j)=>({question:{
      id:[i,k,j].join('-'),question:'Test',type:['mcq','truefalse','short'][k],
      options:Array.from({length:4},()=>({text:'option',hidden:true})),
      statements:Array.from({length:4},()=>({text:'statement',answer:true})),
      track:j<2?'Chung':'THUD', answer:k===0?2:['1.5'], explanation:'secret'
    }})))
  }));
  state.courses[subject].prior={ids:[bank[0].items[0].question.id]};
  assert.equal(exam(account,{sessionId:slots[0].id},bank,bank[0].releaseAt).status,'unavailable');
  delete state.courses[subject].prior;
  for(let i=0;i<3;i++){
    const req={sessionId:slots[i].id};
    const now=bank[i].releaseAt;
    assert.equal(exam(account,req,[],now).status,'unavailable');
    assert.equal(exam(account,req,bank,now-1).status,'early');
    const start=exam(account,req,bank,now);
    assert.ok(!/answer|hidden|secret/i.test(JSON.stringify(start.questions)));
    assert.equal(exam(account,req,bank,now+1).deadline,start.deadline);
    req.attemptId=start.attemptId;
    req.answers=Object.fromEntries(start.questions.map(q=>[q.key,q.type==='mcq'?2:q.type==='short'?'1,5':[true,true,true,true]]));
    assert.equal(exam(account,req,structuredClone(bank),now+100).result.score,10);
    assert.equal(exam(account,{...req,answers:{}},bank,now+200).result.score,10);
    assert.equal(milestoneFor(subject,verified(account,bank,now+200)),i+1);
  }
  // Archive older attempts: milestone 3/3 must stay intact, and late leak must still revoke!
  const evictedAttempts=compactAttempts(account,bank[2].releaseAt+300,1);
  assert.equal(evictedAttempts.length,2);
  assert.equal(milestoneFor(subject,verified(account,bank,bank[2].releaseAt+300)),3);
  bank[0].leaked=true;
  assert.equal(milestoneFor(subject,verified(account,bank,bank[2].releaseAt+300)),2);
  bank[0].leaked=false;
  assert.equal(milestoneFor(subject,verified(account,bank,bank[2].releaseAt+300)),3);
  const req={sessionId:slots[3].id};
  const now=bank[3].releaseAt;
  const first=exam(account,req,bank,now);
  bank[3].leaked=true;
  assert.equal(exam(account,req,bank,now).status,'leaked');
  bank[4].week=null;
  bank[4].reserve=true;
  bank[4].releaseAt=now;
  const second=exam(account,req,bank,now);
  assert.equal(second.status,'ok');
  assert.notEqual(first.attemptId,second.attemptId);
  assert.equal(exam(account,req,bank,second.deadline+1).status,'expired');
  assert.equal(milestoneFor(subject,verified(account,bank,second.deadline+1)),0);
}
console.log('PASS private exams');
