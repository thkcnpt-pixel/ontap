import {pilot} from '../js/roadmap/pilot.js';
import {gradeQuestion} from '../js/quiz/grader.js';
import assert from 'node:assert/strict';

const keys = {
  VATLY: 'BBBABBABCDDC DSDS SSDD DDSD DDSS 216 25 80 19.2 78 36 40 51 2 1 42 15.5 7.44 A B C C B C DDSS DSDD DDSD DSDD 6 240',
  TOAN: 'CBCDCDCA DDDS DSSD DSSD SDDS 24.2 5 65 12 A B C A B B B A DDSD DSDD DSDD DSDD 64.3 6',
  TINHOC: 'CBADAAAA SDDS DSSD DSSD DSDS C A B A C B A A DSDD DSDD DDSD DDSS'
};
const ids = new Set();
for (const [subject, questions] of Object.entries(pilot)) {
  const [letters, ...rest] = keys[subject].split(' ');
  const answers = [...letters,...rest];
  assert.equal(answers.length,questions.length);
  for(const [i,q] of questions.entries()){
    assert.ok(!ids.has(q.id) && q.skill && q.explanation && q.question);
    ids.add(q.id);
    const grade = response => gradeQuestion(q,response,{subjectId:q.subjectId});
    const value=answers[i];
    if(q.part===2){
      for(let k=0;k<=4;k++){
        const attempt=Object.fromEntries([...value].map((v,j)=>['abcd'[j],(v==='D')===(j<k)]));
        assert.equal(grade(attempt).points,[0,.1,.25,.5,1][k]);
      }
    }else{
      const correct=q.part===1?'ABCD'.indexOf(value):value;
      assert.ok(grade(correct).isCorrect,q.id);
      assert.ok(!grade(q.part===1?(correct+1)%4:'999').isCorrect);
    }
  }
}
assert.equal(ids.size,95);
console.log('PASS LT9P01 + LT9B01 + LT9P02 · 95 câu / 24 câu Đúng Sai đủ 5 mức');
