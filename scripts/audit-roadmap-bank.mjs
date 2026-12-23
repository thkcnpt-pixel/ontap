/** Run locally against a directory outside the web root. No IDs or answers in output. */
import { readFileSync,readdirSync,realpathSync } from 'node:fs';
import { join,relative,isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gradeQuestion } from '../js/quiz/grader.js';
import { pilot } from '../js/roadmap/pilot.js';

const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const dir=realpathSync(process.argv[2]);
const rel=relative(root,dir);
if(!rel.startsWith('..') && !isAbsolute(rel)) throw Error('Không đặt bộ đo trong thư mục web.');
const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const weeks=[1,6,9,10,11];
const counts={VATLY:[18,4,6],TOAN:[12,4,6],TINHOC:[24,4,0]};
const clean=t=>String(t||'').normalize('NFC').toLowerCase().replace(/^câu\s*\d+\s*(?:\([^)]*\))?[.:]?/,'')
    .replace(/\s+/g,'').replace(/\d+(?:[.,]\d+)?/g,'#');
const family=q=>[clean(q.question),...(q.statements||[]).map(s=>clean(s.text)).sort(),q.image||''].join('|');
const publicIds=new Set(), publicContent=new Set(), seen=new Set(), groups=new Set();
for(const subject of Object.keys(counts)){
    const folder=join(root,'data/bank',subject.toLowerCase());
    const rows=readdirSync(folder).filter(f=>f.endsWith('.json')).flatMap(f=>read(join(folder,f)).questions);
    for(const q of rows.concat(pilot[subject])){
        publicIds.add(q.id);
        publicContent.add(family(q));
    }
}
const catalog=readdirSync(dir).filter(n=>n.endsWith('.json')).flatMap(n=>read(join(dir,n)));
let errors=0;
for(const subject of Object.keys(counts)){
    const exams=catalog.filter(e=>e.subject===subject);
    const stats={papers:exams.length,questions:0,public:0,repeat:0,review:0,invalid:0,fullScore:0,ready:0};
    if(exams.length!==6||exams.filter(e=>e.reserve===true&&e.week===null).length!==1||!weeks.every(w=>exams.some(e=>e.week===w))) errors++;
    for(const e of exams){
        const qs=e.items.map(t=>t.question);
        const bad=stats.public+stats.repeat+stats.invalid+stats.review;
        if(counts[subject].some((n,k)=>qs.filter(q=>q.part===k+1).length!==n)) stats.invalid++;
        if(subject==='TINHOC'&&['THUD','Chung'].some(track=>qs.filter(q=>q.part===2&&q.track===track).length!==2)) stats.invalid++;
        let points=0;
        for(const {question:q,family:tag} of e.items){
            stats.questions++;
            const fingerprint=family(q);
            if(publicIds.has(q.id)||publicContent.has(fingerprint)) stats.public++;
            if(seen.has(q.id)||groups.has(fingerprint)||(tag&&groups.has(tag))) stats.repeat++;
            seen.add(q.id);
            groups.add(fingerprint);
            if(tag) groups.add(tag);
            const fields=[q.question,q.explanation,...(q.options||q.statements||[]).map(o=>o.text)];
            if(!tag||!q.explanation||fields.some(f=>!f||(f.match(/\$/g)||[]).length%2)||
              (!q.image&&/hình (bên|sau|vẽ|dưới)|bảng sau đây/i.test(q.question))) stats.review++;
            if(q.part===1&&new Set(q.options.map(o=>o.text.trim())).size!==4) stats.invalid++;
            if(q.part===2&&(q.statements.length!==4||q.statements.some(o=>typeof o.answer!=='boolean'))) stats.invalid++;
            const input=q.part===1?q.answer:q.part===2?Object.fromEntries(q.statements.map(o=>[o.id,o.answer])):[q.answer].flat()[0];
            const detail=gradeQuestion({...q,options:q.options?.map((o,index)=>({...o,index}))},input,{subjectId:subject});
            if(!detail.isCorrect) stats.invalid++;
            points+=detail.points;
        }
        if(points===10) stats.fullScore++;
        else stats.invalid++;
        if(e.private===true&&e.leaked===false&&e.approved===true&&e.id&&e.revision&&Number.isSafeInteger(e.releaseAt)&&
          (e.reserve===true?e.week===null:weeks.includes(e.week))&&bad===stats.public+stats.repeat+stats.invalid+stats.review) stats.ready++;
    }
    if(stats.ready!==6) errors++;
    console.log(subject,JSON.stringify(stats));
}
if(errors||catalog.length!==18||new Set(catalog.map(e=>e.id)).size!==18){
    console.error('BLOCKED • Không phát hành bộ đề này.');
    process.exitCode=1;
}
