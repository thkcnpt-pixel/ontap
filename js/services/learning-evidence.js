// Part counts follow app.js. Tin has zero short items in catalog.json.
// Each row is [number of items, maximum per item].
export const targets = {
  toan: [[12,.25],[4,1],[6,.5]],
  vatly: [[18,.25],[4,1],[6,.25]],
  tinhoc: [[24,.25],[4,1],[0,.25]],
};
export const axes = {
  toan: [
    ['Lập luận', /chứng minh|khẳng định|mệnh đề|suy ra|điều kiện/i],
    ['Mô hình hóa', /mô hình|thực tế|lãi suất|chi phí|doanh thu|UDTH|DSTC/i],
    ['Tính toán', /tính|đạo hàm|tích phân|giá trị|HSDH|NHTP/i],
    ['Không gian', /mặt phẳng|hình chóp|Oxyz|HHKG|HHTD|VECTO/i],
    ['Dữ liệu', /xác suất|thống kê|mẫu số liệu|XSDK|XSCD|TK1012/i],
    ['Giải quyết vấn đề', /tối ưu|nhỏ nhất|lớn nhất|tìm|VD[C]?$/i],
  ],
  vatly: [
    ['Bản chất', /hiện tượng|phát biểu|bản chất|đại lượng|định luật/i],
    ['Mô hình vật lí', /mô hình|lí tưởng|lý tưởng|bỏ qua|coi như/i],
    ['Công thức', /công thức|tính|biểu thức|bằng bao nhiêu|giá trị/i],
    ['Đồ thị', /đồ thị|biểu đồ|đường cong/i],
    ['Thực nghiệm', /thí nghiệm|sai số|dụng cụ|đo đạc|THINGHIEM/i],
    ['Thực tế', /thiết bị|đời sống|thực tế|động cơ|máy |ứng dụng/i],
  ],
  tinhoc: [
    ['Thuật toán', /thuật toán|sắp xếp|tìm kiếm|độ phức tạp|đệ quy/i],
    ['Lập trình', /chương trình|python|vòng lặp|hàm |LAPTRINH/i],
    ['Dữ liệu', /dữ liệu|SQL|CSDL/i],
    ['Mạng', /mạng|TCP|router|MANG/i],
    ['Ứng dụng số', /HTML|CSS|phần mềm|WEB|HUONGNGHIEP/i],
    ['AI và trách nhiệm số', /[Tt]rí tuệ|[Hh]ọc máy|[Đđ]ạo đức|[Bb]ản quyền|\b(?:AI|DAODUC)\b/],
  ],
};
const levels = ['NB','TH','VD','VDC'];
const day = 86400000;
export const retention = (days, halfLife) => 2 ** (-Math.max(0, days) / halfLife);
export const repeatWeight = days => days == null ? 1 : days >= 7 ? .65 : days >= 1 ? .35 : .1;

export function eligible(q, result) {
  if (!q || [result,q].some(x => x.allowSelectiveHarvest === false || x.evalSource === 'unrated_private'
    || x.levelId === 'CUSTOM' || x.qualityFlag === 'key_mismatch')) return false;
  const d = result.details?.[q.key] ?? result.details?.[q.id];
  return d?.answered === true && (q.type !== 'truefalse' || q.statements?.some(s =>
    typeof s.answer === 'boolean' && typeof d.userAnswer?.[s.id] === 'boolean'));
}

// Only enrich a local copy. Keep grades and raw quiz questions untouched.
export function prepareEvidence(result, subject, branch, now, inferLevel) {
  const state = branch.evidence ||= {subject, recent:[], sessions:[], operations:[]};
  const recent = new Map(state.recent.map(row => [row.id,row]));
  const details = {};
  const questions = result.questions.map((raw,index) => {
    const key = raw.key ?? raw.id;
    const d = result.details[key] ?? result.details[raw.id];
    const q = {...raw, key};
    const id = String(raw.originalKey || raw.id || key);
    const last = recent.get(id);
    q.weight = repeatWeight(last ? (now-last.time)/day : null);
    const tf = q.type === 'truefalse';
    q.statements = tf ? raw.statements.filter(s => typeof s.answer === 'boolean'
      && typeof d.userAnswer?.[s.id] === 'boolean').map(s => ({
        ...s, levelId: [s.levelId, s.level, q.stmtLevels?.[s.id], q.levelId].find(l => levels.includes(l)) || 'TH',
      })) : raw.statements;
    q.ratio = tf ? q.statements.filter(s => s.answer === d.userAnswer[s.id]).length / q.statements.length : Number(!!d.isCorrect);
    // Count only the share of statements actually answered on a four-part item.
    if (tf && raw.statements.length === 4) q.weight *= q.statements.length / 4;
    q.level = tf ? q.statements[0].levelId : inferLevel(q,index);
    const text = [q.question, q.topicId, ...((q.statements || []).map(s => s.text)), q.levelId].join(' ');
    const matched = axes[subject].flatMap(([,pattern],i) => pattern.test(text) ? [i] : []);
    for (const i of matched) {
      const op = state.operations[i] ||= {n:0,right:0};
      op.n += q.weight;
      op.right += q.weight*q.ratio;
    }
    recent.delete(id);
    recent.set(id,{id,time:now,topic:q.topicId || '',matched,levels:tf ? [...new Set(q.statements.map(s=>s.levelId))] : [q.level]});
    details[key] = {...d,isCorrect:q.ratio === 1};
    return q;
  });
  state.operations = Array.from({length:6},(_,i)=>state.operations[i] || {n:0,right:0});
  state.recent = [...recent.values()].slice(-400);
  const n = questions.reduce((a,q)=>a+q.weight,0);
  const right = questions.reduce((a,q)=>a+q.weight*q.ratio,0);
  const sessions = state.sessions;
  const previous = sessions.at(-1);
  if (previous && now-previous.time < 1800000) {
    previous.n += n;
    previous.right += right;
    previous.time = now;
  } else sessions.push({time:now,n,right});
  state.sessions = sessions.slice(-8);
  return {...result,questions,details,wrongIds:questions.filter(q=>q.ratio<1).map(q=>q.key),earnedPoints:right,maxPoints:n,score:10*right/n};
}

// Calibration is separate from the per-statement learning score.
export function recordReferenceExam(raw, prepared, state, packs) {
  const {questions} = prepared;
  if (!targets[state.subject] || raw.isSrsReview || raw.filteredOut || raw.isRetry || raw.isRemedial || raw.deferredGrading
    || raw.maxPoints !== 10 || !Number.isFinite(raw.earnedPoints)
    || raw.earnedPoints < 0 || raw.earnedPoints > 10) return;
  if (questions.some(q=>q.weight !== 1 || (q.type === 'truefalse' && q.statements.length !== 4))) return;
  const formats = ['mcq','truefalse','short'];
  const target = targets[state.subject];
  if (questions.length !== target.reduce((n,[count])=>n+count,0)
    || target.some(([count],i)=>questions.filter(q=>q.type===formats[i]).length !== count)) return;
  const topics = bankTopics(state.subject,packs);
  if (!topics.size || new Set(questions.map(q=>q.topicId).filter(t=>topics.has(t))).size < topics.size/2) return;
  state.exams = [...(state.exams || []),10*raw.earnedPoints/raw.maxPoints].slice(-5);
}

function bankTopics(subject,packs) {
  return new Set(Object.keys(packs || {}).filter(id=>id.startsWith(subject.toUpperCase()+'-')).map(id=>id.split('-')[1]));
}

export function confidence(state,nodes,packs) {
  const ss = state.sessions.filter(s=>s.n>=3);
  const rates = ss.map(s=>s.right/s.n);
  const stability = rates.length < 2 ? 0 : Math.min(1,(rates.length-1)/3)*(1-Math.max(...rates)+Math.min(...rates));
  const topics = bankTopics(state.subject,packs);
  const covered = new Set(Object.values(nodes).filter(n=>n.evidenceCount>=1 && topics.has(n.bankTopic)).map(n=>n.bankTopic));
  const depth = new Set(state.recent.flatMap(row=>row.levels)).size;
  return Math.round(100*(.35*Math.min(1,state.recent.length/60)+.30*covered.size/(topics.size||1)+.20*depth/4+.15*stability))/100;
}

// Shared context with probability rho, independent statements otherwise.
// The common uniform draw preserves every marginal probability.
export function tfExpected(ps,rho=.2) {
  const points = [0,.1,.25,.5,1];
  let dist = [1];
  for (const p of ps) dist = Array.from({length:dist.length+1},(_,i)=>(dist[i]||0)*(1-p)+(dist[i-1]||0)*p);
  const independent = dist.reduce((a,p,i)=>a+p*points[i],0);
  const shared = [...ps].sort((a,b)=>b-a).reduce((a,p,i)=>a+p*(points[i+1]-points[i]),0);
  return (1-rho)*independent+rho*shared;
}

// Equal topic weights, using available bank difficulty counts per format.
export function forecast(branch, kg, packs, now) {
  const {subject} = branch.evidence;
  if (!targets[subject]) return NaN;
  const nodes = Object.values(branch.longitudinal.knowledgeNodes);
  const params = kg.FIXED_IRT_3PL_PARAMS;
  const prior = targets[subject].reduce((total,[count,value],part)=>{
    if (!count) return total;
    const rows = new Map();
    for (const [id,pack] of Object.entries(packs || {})) {
      const [code,topic,level] = id.split('-');
      const n = pack.p?.[part];
      if (code !== subject.toUpperCase() || !n || !levels.includes(level)) continue;
      const row = rows.get(topic) || {sum:0,n:0};
      const group = nodes.filter(node=>node.bankTopic===topic);
      const theta = group.reduce((a,node)=>a+kg.applySafeTimeDecay(node.theta,node.lastPracticedAt,now,node.halfLife).decayedTheta,0)/(group.length||1);
      const param = [params.mcq[level],Object.values(params.truefalse_statement).find(row=>row.level===level),params.short[level]][part];
      const p = kg.computeIrt3plProbability(theta,param);
      row.sum += n*(part===1 ? tfExpected([p,p,p,p]) : p);
      row.n += n;
      rows.set(topic,row);
    }
    if (!rows.size) return NaN;
    return total+count*value*[...rows.values()].reduce((a,r)=>a+r.sum/r.n,0)/rows.size;
  },0);
  const exams = branch.evidence.exams || [];
  return exams.reduce((sum,value)=>sum+value,prior)/(1+exams.length);
}
