import {axes,eligible} from '../services/learning-evidence.js';
import {lessons,matchesLesson} from './lessons.js';
export {lessons};
const zone = 'Asia/Ho_Chi_Minh';
export const initial = () => ({courses:{},sessions:[],restores:[],zone});
export function today(timeZone=zone) {
    return new Intl.DateTimeFormat('sv-SE',{timeZone}).format(new Date());
}
export const addDays = (date,n) => new Date(Date.parse(date)+86400000*n).toISOString().slice(0,10);
const weekday = date => new Date(date).getUTCDay();
const validDate = date => /^\d{4}-\d\d-\d\d$/.test(date) && isFinite(Date.parse(date)) && addDays(date,0)===date;
function check(condition,message) {
    if(!condition) throw new Error(message);
}
function validate(c) {
    check(['TOAN','VATLY','TINHOC'].includes(c.subject),'Môn chưa hỗ trợ.');
    check(validDate(c.start),'Kiểm tra ngày bắt đầu.');
    check(/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time),'Giờ học chưa hợp lệ.');
    check(c.days.length===2 && new Set(c.days).size===2 && [...c.days,...c.busy].every(d=>Number.isInteger(d)&&d>=0&&d<=6),'Chọn hai ngày khác nhau.');
    check(!c.days.some(d=>c.busy.includes(d)),'Ngày học trùng ngày bận.');
    check([null,0,5,10,15,30].includes(c.reminder),'Kiểm tra giờ nhắc.');
}
function occupied(state,except) {
    return new Set(state.sessions.filter(x=>x.id!==except && x.status!=='left' && x.status!=='skipped' &&
        !(x.status==='pending' && state.courses[x.subject]?.status==='paused')).map(x=>x.date));
}
function conflict(used,date,c) {
    const free=[];
    for(let i=1; free.length<3; i++){
        const d=addDays(date,i);
        if(!used.has(d)&&!c.busy.includes(weekday(d))) free.push(d);
    }
    throw new Error('Đã có buổi học hoặc ngày bận '+date+'. Có thể chọn '+free.join(', ')+' lúc '+c.time+'.');
}
function schedule(state,c,list,from) {
    validate(c);
    const rows=list.map(x=>({...x}));
    const replaced=new Set(rows.map(x=>x.id));
    const used=occupied({...state,sessions:state.sessions.filter(x=>!replaced.has(x.id))});
    let d=from;
    for(const row of rows){
        if(row.maintenance && d<addDays(c.start,84)) d=addDays(c.start,84);
        while(!c.days.includes(weekday(d))) d=addDays(d,1);
        if(used.has(d)) conflict(used,d,c);
        row.date=d;
        if(row.maintenance) row.week=weekSince(c.start,d);
        row.time=c.time;
        row.minutes=c.subject==='TOAN' && c.full && row.kind!=='practice' ? (row.kind==='exam'?90:30) : 60;
        d=addDays(d,1);
    }
    return rows;
}
export function enroll(state,subject,options) {
    check(!state.courses[subject]||state.courses[subject].status==='left','Bạn đã tham gia môn này.');
    const c={start:today(state.zone),days:[1,4],busy:[],time:'19:30',full:false,reminder:null,...options,subject,status:'active'};
    if(subject==='TINHOC') c.track='THUD';
    validate(c);
    if(state.archive?.subjects?.[subject]) state.archive.subjects[subject].courseMainStatuses=[];
    const total=(state.archive?.totalSessions||0)+state.sessions.length;
    const prefix=subject+'-'+c.start+'-'+total;
    const rows=lessons(subject).map(x=>({...x,id:prefix+'-'+x.index,status:'pending'}));
    state.sessions.push(...schedule(state,c,rows,c.start));
    state.courses[subject]=c;
}
function missed(x,date) {
    if(x.date<date) x.misses=[...new Set([...(x.misses||[]),x.date])];
}
export function manage(state,subject,action,options={},date=today(state.zone)) {
    const old=state.courses[subject];
    check(old && old.status!=='left','Chưa tham gia môn này.');
    const rows=state.sessions.filter(x=>x.subject===subject && x.status==='pending');
    if(action==='pause'||action==='leave'){
        if(old.status==='active') rows.forEach(x=>missed(x,date));
        old.status=action==='pause'?'paused':'left';
        if(action==='leave') rows.forEach(x=>x.status='left');
        else old.pausedAt=date;
        return;
    }
    check(action==='edit'||(action==='resume'&&old.status==='paused'),'Thao tác không hợp lệ.');
    const c={...old,...options,subject,status:action==='resume'?'active':old.status};
    validate(c);
    const future=rows.filter(x=>x.date>=(old.pausedAt||date));
    const from=[date,c.start].sort().at(-1);
    const reschedule=action==='resume'||c.start!==old.start||String(c.days)!==String(old.days);
    const changes=reschedule?schedule(state,c,future,from):future.map(x=>({...x,time:c.time,
        minutes:subject==='TOAN' && c.full && x.kind!=='practice' ? (x.kind==='exam'?90:30) : 60}));
    if(action==='resume') delete c.pausedAt;
    changes.forEach((x,i)=>Object.assign(future[i],x));
    state.courses[subject]=c;
}
function pending(state,id){
    const x=state.sessions.find(s=>s.id===id);
    check(x?.status==='pending' && state.courses[x.subject]?.status==='active','Buổi học không còn hiệu lực.');
    return x;
}
const weekSince=(start,date)=>1+Math.floor((Date.parse(date)-Date.parse(start))/604800000);
export function move(state,id,date,time,now=today(state.zone)){
    const x=pending(state,id);
    const c=state.courses[x.subject];
    validate({...c,time});
    check(validDate(date)&&date>=now&&date>=c.start,'Chọn ngày từ hôm nay và sau khi bắt đầu.');
    check(!x.maintenance||date>=addDays(c.start,84),'Buổi duy trì phải từ tuần 13.');
    const used=occupied(state,id);
    if(used.has(date)||c.busy.includes(weekday(date))) conflict(used,date,c);
    missed(x,now);
    x.moves=[...(x.moves||[]),{date:x.date,time:x.time}];
    Object.assign(x,{date,time});
    if(x.maintenance) x.week=weekSince(c.start,date);
}
export function skip(state,id){
    const x=pending(state,id);
    check(x.kind!=='exam','Hãy dời buổi kiểm tra để làm sau.');
    x.status='skipped';
}
export function complete(state,id,result){
    if(state.sessions.some(x=>x.result&&(x.id===id||x.result.attemptId===result.attemptId))) return false;
    const x=pending(state,id);
    check(result.attemptId&&validDate(result.date)&&result.answered>0&&result.total>=result.answered,'Cần trả lời trước khi nộp.');
    check(x.kind==='exam'||(result.answered===result.total&&result.reviewed),'Hoàn thành đủ câu và xem chữa bài.');
    x.status='done';
    x.result=result;
    return true;
}
export function streak(state,date=today(state.zone)){
    const dates=new Set([...(state.missed||[]),...(state.archive?.dates||[])]), done=new Set(state.archive?.doneDates||[]);
    for(const x of state.sessions){
        for(const d of x.misses||[]) dates.add(d);
        if(x.result) {
            done.add(x.result.date);
            dates.add(x.result.date);
        }
        if(x.status==='left'||(x.status==='pending' && state.courses[x.subject]?.status==='paused')) continue;
        if(!x.result||x.result.date>=x.date) dates.add(x.date);
    }
    let current=0,best=0,previous=0,missed=null;
    const repaired=new Set(state.restores.map(r=>r.missed));
    for(const d of [...dates].sort()){
        if(d>date) break;
        if(done.has(d)) best=Math.max(best,++current);
        else if(d<date&&!repaired.has(d)){
            if(current){previous=current;missed=d;}
            current=0;
        }
    }
    const cutoff=addDays(date,-30);
    const remaining=Math.max(0,2-state.restores.filter(r=>r.date>cutoff&&!done.has(r.missed)).length);
    const canRestore=!!(remaining&&missed&&date<=addDays(missed,2));
    return {current,best,previous,missed,remaining,canRestore};
}
export function restore(state,date=today(state.zone)){
    const s=streak(state,date);
    check(s.canRestore,'Đã hết thời gian hoặc lượt khôi phục.');
    state.restores.push({date,missed:s.missed});
}


const counts={TOAN:[12,4,6],VATLY:[18,4,6],TINHOC:[24,4,0]};
const targets={TOAN:[3,3.5,3],VATLY:[4.5,3.5,1.5],TINHOC:[6,3.5]};
const labels=['Trắc nghiệm','Đúng/Sai','Trả lời ngắn'];

// Only call with assessments verified independently by the issuing service.
// Public practice results never supply these records.
export function milestoneFor(subject,verified) {
    const used=new Set();
    let n=0;
    for(const r of verified){
        if(r.subject!==subject) continue;
        const eligible=r.examId&&!used.has(r.examId)&&r.approved&&r.unseen&&r.onTime&&
            r.firstAttempt&&r.noPreview&&r.minutes===(subject==='TOAN'?90:50)&&
            counts[subject].every((k,i)=>k===r.counts?.[i])&&
            (subject!=='TINHOC'||(r.common===2&&r.thud===2));
        used.add(r.examId);
        n=eligible&&r.score>=9&&r.score<=10?Math.min(3,n+1):0;
    }
    return n;
}

export function maintenance(state,subject,date,time){
    const c=state.courses[subject];
    check(c?.status==='active','Hãy tiếp tục lộ trình trước khi xếp buổi ôn.');
    validate({...c,time});
    check(validDate(date)&&date>=addDays(c.start,84)&&date>=today(state.zone),'Chọn ngày ôn từ tuần 13 và không trước hôm nay.');
    const used=occupied(state);
    if(used.has(date)||c.busy.includes(weekday(date))) conflict(used,date,c);
    const archivedMaint=state.archive?.subjects?.[subject]?.maintenanceCount||0;
    const index=24+archivedMaint+state.sessions.filter(x=>x.subject===subject&&x.maintenance).length;
    const x={...lessons(subject)[23],id:subject+'-review-'+date+'-'+index,maintenance:true,
        title:'Ôn duy trì · '+profile(state,subject).priority,index,date,time,minutes:60,
        status:'pending',week:weekSince(c.start,date)};
    state.sessions.push(x);
    return x;
}

// Evidence 2.0 stores exposure and aggregate axis scores, not per-question verdicts.
export function seedEvidence(state,subject,branch){
    const e=branch?.evidence;
    const key=subject.toLowerCase();
    if(e?.subject!==key||!Array.isArray(e.recent)||!state.courses[subject]) return;
    const recent=e.recent.filter(x=>typeof x?.id==='string'&&Number.isFinite(x.time)&&x.time<=Date.now()).slice(-400);
    const axis=axes[key].map(([name],i)=>{
        const op=e.operations?.[i];
        const samples=new Set(recent.filter(x=>Array.isArray(x.matched)&&x.matched.includes(i)).map(x=>x.id)).size;
        if(samples<3||!(op?.n>0)||!Number.isFinite(op.right)||op.right<0||op.right>op.n) return null;
        return {name,i,ratio:op.right/op.n};
    }).filter(Boolean).sort((a,b)=>a.ratio-b.ratio)[0];
    state.courses[subject].prior={ids:[...new Set(recent.map(x=>x.id))],axis:axis||null};
}

export function answerItem(q,d){
    const id=q.id||q.key;
    const topic=q.topicId||id.split('-')[1]||'Khác';
    const item={id,topic,part:q.part,skill:q.skill||topic,correct:!!d?.isCorrect,
        excluded:!eligible(q,{details:{[q.key||id]:d}})};
    if(q.type==='truefalse'&&!item.excluded){
        item.statements=q.statements.filter(s=>typeof d.userAnswer?.[s.id]==='boolean'&&typeof s.answer==='boolean')
            .map(s=>({id:s.id,correct:d.userAnswer[s.id]===s.answer,level:q.stmtLevels?.[s.id]||s.levelId||null}));
    }
    return item;
}

const isAnonItem=id=>/^[0-9a-f]{8}-[0-9a-f-]{27}-\d+$/i.test(String(id||''));

function summarize(history,group,seed=[],countedIds=[],raw=false){
    const globalSeen=new Set(countedIds);
    const records=new Map();
    for(const r of seed){
        const key=[r.part,group==='part'?'':r.topic,group==='skill'?r.skill:''].join('/');
        records.set(key,{part:r.part,...(group!=='part'&&{topic:r.topic}),...(group==='skill'&&{skill:r.skill}),
            seen:new Set(),samples:r.samples||0,errors:r.errors||0,due:r.due||null,rechecked:!!r.rechecked,
            statements:r.statements||0,rightStatements:r.rightStatements||0});
    }
    for(const x of history) for(const item of x.result.items||[]){
        if(item.excluded) continue;
        const topic=item.topic||item.id.split('-')[1]||item.skill;
        const key=[item.part,group==='part'?'':topic,group==='skill'?item.skill:''].join('/');
        const rec=records.get(key)||{part:item.part,...(group!=='part'&&{topic}),
            ...(group==='skill'&&{skill:item.skill}),seen:new Set(),samples:0,errors:0,due:null,rechecked:false,statements:0,rightStatements:0};
        if(!isAnonItem(item.id)){
            if(globalSeen.has(item.id)||rec.seen.has(item.id)) continue;
            rec.seen.add(item.id);
        }
        rec.samples++;
        for(const s of item.statements||[]){
            rec.statements++;
            if(s.correct) rec.rightStatements++;
        }
        if(!item.correct){
            rec.errors++;
            rec.rechecked=false;
            rec.due=addDays(x.result.date,2);
        } else if(rec.due&&rec.due<=x.result.date){
            rec.due=rec.rechecked?null:addDays(x.result.date,7);
            rec.rechecked=true;
        }
        records.set(key,rec);
    }
    if(raw) return [...records.values()].map(({seen,...s})=>s);
    return [...records.values()].map(({seen,rechecked,...s})=>({...s,...(rechecked&&{rechecked}),correct:s.samples-s.errors}));
}

export function compact(state,keep=8){
    if(!state?.sessions?.length) return [];
    const keepCount=Math.max(1,keep);
    const keepIds=new Set(state.sessions.filter(x=>x.status==='pending').map(x=>x.id));
    const subjects=new Set(state.sessions.map(x=>x.subject).filter(Boolean));
    for(const subject of subjects){
        const done=state.sessions.filter(x=>x.subject===subject&&x.result)
            .sort((a,b)=>a.result.date.localeCompare(b.result.date)||a.index-b.index);
        for(const x of done.slice(-keepCount)) keepIds.add(x.id);
        if(subject==='TOAN'){
            for(const x of done){
                if(x.kind==='exam'&&x.minutes===60){
                    const fid=x.id.replace(/-\d+$/,'-'+(x.index+1));
                    if(keepIds.has(fid)) keepIds.add(x.id);
                }
            }
        }
    }
    const evicted=state.sessions.filter(x=>!keepIds.has(x.id));
    if(!evicted.length) return [];
    const archive=state.archive||={pages:0,totalSessions:0,sessionIds:[],dates:[],doneDates:[],subjects:{}};
    archive.totalSessions+=evicted.length;
    archive.sessionIds=[...new Set([...(archive.sessionIds||[]),...evicted.map(x=>x.id)])].slice(-4000);
    const dates=new Set(archive.dates||[]), doneDates=new Set(archive.doneDates||[]);
    for(const x of evicted){
        for(const d of x.misses||[]) dates.add(d);
        if(x.result&&x.result.date){
            doneDates.add(x.result.date);
            dates.add(x.result.date);
        }
        if(x.status==='left') continue;
        if(x.date&&(!x.result||x.result.date>=x.date)) dates.add(x.date);
    }
    archive.dates=[...dates].sort();
    archive.doneDates=[...doneDates].sort();
    for(const subject of subjects){
        const subEvicted=evicted.filter(x=>x.subject===subject);
        if(!subEvicted.length) continue;
        const sa=archive.subjects[subject]||={completedCount:0,maintenanceCount:0,courseMainStatuses:[],
            countedIds:[],excludedIds:[],wrongIds:[],exams:[],stats:{part:[],topic:[],skill:[]}};
        sa.maintenanceCount+=subEvicted.filter(x=>x.maintenance).length;
        for(const x of subEvicted) if(!x.maintenance) sa.courseMainStatuses.push(x.status);
        sa.courseMainStatuses=sa.courseMainStatuses.slice(-24);
        const subResults=subEvicted.filter(x=>x.result)
            .sort((a,b)=>a.result.date.localeCompare(b.result.date)||a.index-b.index);
        sa.completedCount+=subResults.length;
        if(subResults.length){
            sa.stats.part=summarize(subResults,'part',sa.stats.part,sa.countedIds,true);
            sa.stats.topic=summarize(subResults,'topic',sa.stats.topic,sa.countedIds,true);
            sa.stats.skill=summarize(subResults,'skill',sa.stats.skill,sa.countedIds,true);
            const counted=new Set(sa.countedIds), excluded=new Set(sa.excludedIds), wrong=new Set(sa.wrongIds);
            for(const x of subResults){
                for(const item of x.result.items||[]){
                    if(isAnonItem(item.id)) continue;
                    if(item.excluded){
                        if(!counted.has(item.id)) excluded.add(item.id);
                    }else{
                        counted.add(item.id);
                        excluded.delete(item.id);
                        if(item.correct) wrong.delete(item.id);
                        else wrong.add(item.id);
                    }
                }
                if(subject==='TOAN'&&x.index%2===1){
                    const prevId=x.id.replace(/-\d+$/,'-'+(x.index-1));
                    const prevExam=sa.exams.find(e=>e.id===prevId&&e.minutes===60);
                    if(prevExam&&x.result.parts?.[2]!=null) prevExam.followPart3=x.result.parts[2];
                }
                if(x.kind==='exam'){
                    let followPart3=null;
                    if(subject==='TOAN'&&x.minutes===60){
                        const fid=x.id.replace(/-\d+$/,'-'+(x.index+1));
                        const follow=state.sessions.find(s=>s.id===fid);
                        followPart3=follow?.result?.parts?.[2]??null;
                    }
                    sa.exams.push({id:x.id,index:x.index,week:x.week,minutes:x.minutes,
                        date:x.result.date,score:x.result.score??null,parts:[...(x.result.parts||[])],
                        ...(followPart3!=null&&{followPart3})});
                }
            }
            sa.countedIds=[...counted];
            sa.excludedIds=[...excluded];
            sa.wrongIds=[...wrong];
            sa.exams=sa.exams.slice(-60);
        }
    }
    state.sessions=state.sessions.filter(x=>keepIds.has(x.id));
    return evicted;
}

export function profile(state,subject){
    const arch=state.archive?.subjects?.[subject];
    const history=state.sessions.filter(x=>x.subject===subject&&x.result)
        .sort((a,b)=>a.result.date.localeCompare(b.result.date)||a.index-b.index);
    const prior=state.courses[subject]?.prior;
    const priorAxis=prior?.axis?.name||'';
    const topics=summarize(history,'topic',arch?.stats?.topic,arch?.countedIds);
    const partsSummary=summarize(history,'part',arch?.stats?.part,arch?.countedIds).sort((a,b)=>a.part-b.part);
    const latest=history.filter(x=>x.kind==='exam').at(-1);
    const archLatest=arch?.exams?.at(-1);
    const parts=latest?[...(latest.result.parts||[])]:[...(archLatest?.parts||[])];
    if(subject==='TOAN'){
        if(latest?.minutes===60){
            const follow=history.find(x=>x.id===latest.id.replace(/-\d+$/,'-'+(latest.index+1)));
            parts[2]=follow?.result.parts?.[2]??null;
        }else if(!latest&&archLatest?.minutes===60){
            const follow=history.find(x=>x.id===archLatest.id.replace(/-\d+$/,'-'+(archLatest.index+1)));
            parts[2]=follow?(follow.result.parts?.[2]??null):(archLatest.followPart3??null);
        }
    }
    const gaps=targets[subject].map((target,i)=>parts[i]==null?0:Math.max(0,target-parts[i]));
    const ranking=summarize(history,'skill',arch?.stats?.skill,arch?.countedIds)
        .sort((a,b)=>gaps[b.part-1]-gaps[a.part-1]||b.errors-a.errors);
    const weak=ranking.find(s=>s.due);
    const part=weak?.part||(Math.max(...gaps)>0?gaps.indexOf(Math.max(...gaps))+1:null);
    const hasHistory=history.length>0||(arch?.completedCount||0)>0;
    const priority=part?'Ôn '+labels[part-1]+(weak?.skill?' · '+weak.skill:'')+(weak?.due?' từ '+weak.due:''):
        hasHistory?'Luyện câu mới theo lịch':priorAxis?'Ôn '+priorAxis+' theo hồ sơ 2.0':'Làm bài chẩn đoán';
    const verified=(state.verified||[]).filter(r=>r.subject===subject);
    const milestone=milestoneFor(subject,verified);
    const last=verified.at(-1);
    const reason=!last?'Đề luyện công khai chưa được duyệt để xác nhận mốc 9+.':
        milestone===3?'Đã đạt từ 9 điểm ở ba đề hợp lệ liên tiếp.':
        milestone?'Cần thêm '+(3-milestone)+' đề hợp lệ liên tiếp từ 9 điểm.':
        !last.approved?'Đề gần nhất chưa được duyệt.':
        !last.onTime?'Đề gần nhất chưa nộp đúng giờ.':
        last.score<9?'Điểm đề gần nhất dưới 9.':'Đề gần nhất chưa đủ điều kiện xác nhận.';
    return {version:3,parts,gaps,priority,weak,skills:ranking,topics,partsSummary,priorAxis,
        priorCount:prior?.ids.length||0,milestone,reason};
}

export function trackOf(q){
    if(q.part!==2) return '';
    if(/^Câu\s+\d+\s*\(Phần chung\)/iu.test(q.question)) return 'common';
    if(/^Câu\s+\d+\s*\(Định hướng Tin học ứng dụng\)/iu.test(q.question)) return 'THUD';
    return '';
}

// Topic order of 2026 forms 0102, 0214 and 0525 (only the applied track).
// These are preferences for public practice, never a certification of equivalence.
const reference2026 = {
    "TOAN": {
        "1": ["HHKG", "HSDH", "HHTD", "NHTP", "DSTC", "DSTC", "DSTC", "NHTP", "XSCD", "DSTC", "TK1012", "HSDH"],
        "2": ["NHTP", "HSDH", "XSDK", "HHTD"],
        "3": ["NHTP", "HHKG", "DEM", "UDTH", "DSTC", "XSCD"]
    },
    "VATLY": {
        "1": ["HATNHAN", "NHIET", "NHIET", "KHI", "TUTRUONG", "KHI", "TUTRUONG", "HATNHAN", "KHI", "TUTRUONG", "NHIET", "TUTRUONG", "NHIET", "NHIET", "HATNHAN", "TUTRUONG", "KHI", "NHIET"],
        "2": ["KHI", "NHIET", "HATNHAN", "TUTRUONG"],
        "3": ["HATNHAN", "HATNHAN", "KHI", "KHI", "TUTRUONG", "TUTRUONG"]
    },
    "TINHOC": {
        "1": ["WEB", "AI", "DONVI", "MANG", "WEB", "AI", "DAODUC", "LAPTRINH", "DAODUC", "CSDL", "WEB", "LAPTRINH", "AI", "WEB", "MANG", "LAPTRINH", "CSDL", "WEB", "DAODUC", "AI", "HUONGNGHIEP", "HUONGNGHIEP", "HUONGNGHIEP", "HUONGNGHIEP"],
        "2common": ["WEB", "MANG"],
        "2THUD": ["CSDL", "WEB"]
    }
};

export function pick(state,id,bank){
    const x=pending(state,id);
    const {subject}=x;
    const arch=state.archive?.subjects?.[subject];
    const history=state.sessions.filter(s=>s.subject===subject&&s.result)
        .sort((a,b)=>a.result.date.localeCompare(b.result.date)||a.index-b.index);
    const prior=state.courses[subject].prior;
    const items=history.flatMap(s=>s.result.items||[]);
    const seen=new Set([...(prior?.ids||[]),...(arch?.countedIds||[]),...(arch?.excludedIds||[]),...items.map(q=>q.id)]);
    const wrong=new Set(arch?.wrongIds||[]);
    for(const item of items) if(!item.excluded){
        if(item.correct) wrong.delete(item.id);
        else wrong.add(item.id);
    }
    const axis=axes[subject.toLowerCase()]?.[prior?.axis?.i]?.[1];
    const {weak,skills}=profile(state,subject);
    const due=new Set(skills.filter(s=>s.due&&s.due<=x.date).map(s=>s.skill));
    const exam=x.kind==='exam';
    const split=subject==='TOAN'&&x.minutes===60&&x.kind!=='practice';
    const quota=split?(exam?[12,4,0]:[0,0,6]):exam?counts[subject]:
        subject==='TINHOC'?[6,2,0]:x.minutes===30?[2,1,1]:[4,2,2];
    const candidates=[];
    for(const q of bank){
        if(!q.id||!q.question||q.allowSelectiveHarvest===false||q.evalSource==='unrated_private'||
            q.qualityFlag==='key_mismatch'||q.levelId==='CUSTOM'||q.reserved||
            (q.subjectId&&q.subjectId.toUpperCase()!==subject)) continue;
        const topic=q.topicId||q.id.split('-')[1];
        const skill=q.skill||topic;
        const track=subject==='TINHOC'?trackOf(q):'';
        if(subject==='TINHOC'&&q.part===2&&!track) continue;
        const targeted=!exam&&!split;
        if(targeted&&!matchesLesson(x,q,topic)) continue;
        if(subject==='TOAN'&&x.index===17&&q.part!==3) continue;
        const correction=targeted&&wrong.has(q.id)&&(x.kind==='review'||x.index>=23);
        const score=(correction?20:seen.has(q.id)?-100:0)+(targeted?
            (due.has(skill)?5:0)+(weak?.skill===skill?4:0)+(weak?.part===q.part?2:0)+
            (axis?.test(q.question+' '+topic)?2:0)+(q.id.includes('-LT9P')?1:0):0);
        candidates.push({q,score,topic,track,correction});
    }
    const questions=[],used=new Set(),warnings=[];
    let substitutions=0;
    function take(part,n,track=''){
        const pool=part?candidates.filter(t=>t.q.part===part&&t.track===track):candidates;
        const chosen=new Map();
        for(let i=0;i<n;i++){
            const target=(exam||split)?reference2026[subject][part+track]?.[i]:null;
            let best=null,value=-Infinity;
            for(const t of pool){
                if(used.has(t.q.id)||used.has(t.q.question)) continue;
                const v=t.score+(target===t.topic?30:0)-(chosen.get(t.topic)||0);
                if(v>value){best=t;value=v;}
            }
            if(!best){
                if(exam||split) warnings.push('Thiếu '+(n-i)+' câu '+labels[part-1]+(track==='THUD'?' THƯD':track?' chung':''));
                break;
            }
            if(target && best.topic!==target) substitutions++;
            questions.push(best.q);
            if(best.correction){
                for(const c of candidates) if(c.correction) c.score-=120;
            }
            chosen.set(best.topic,(chosen.get(best.topic)||0)+1);
            used.add(best.q.id);
            used.add(best.q.question);
        }
    }
    quota.forEach((n,i)=>{
        if(subject==='TINHOC'&&i===1){
            take(2,n/2,'common');
            take(2,n/2,'THUD');
        }else take(i+1,n);
    });
    if(!exam&&!split){
        const expected=quota.reduce((sum,n)=>sum+n,0);
        take(0,expected-questions.length);
        if(questions.length<expected) warnings.push('Có '+questions.length+' câu phù hợp kỹ năng trong buổi này.');
        if(questions.some(q=>wrong.has(q.id))) warnings.push('Làm lại câu từng sai trước khi xem giải.');
        questions.sort((a,b)=>a.part-b.part);
    }
    if(split) warnings.push(exam?'Luyện 60 phút phần I và II, phần III ở buổi sau.':'Luyện phần III trong 30 phút rồi chữa bài.');
    if(substitutions) warnings.push(substitutions+' câu thay chủ đề so với mã tham chiếu 2026 để dùng câu có sẵn hoặc chưa gặp.');
    if(exam) warnings.push('Đề luyện công khai chưa tính mốc 9+.');
    if(questions.some(q=>seen.has(q.id))) warnings.push('Có câu đã luyện.');

    return {questions,warning:warnings.join(' ')};
}


