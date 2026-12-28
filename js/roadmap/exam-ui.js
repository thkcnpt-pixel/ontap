import { privateExam } from './sync.js';

const reasons = {
  empty:'Chưa có câu trả lời. Hãy tiếp tục làm bài.',
  expired:'Đã hết thời gian thi. Bạn có thể luyện lại bằng đề công khai.',
  leaked:'Đề không còn hợp lệ. Chọn thi lại để tìm đề dự phòng.',
  early:'Chưa đến giờ mở đề. Hãy kiểm tra lịch.',
  pending:'Chưa nhận được phản hồi. Kiểm tra mạng rồi thử lại.',
  unavailable:'Chưa có đề được duyệt. Hãy chọn bài luyện công khai.'
};

// Only answers and the attempt identifier are persisted. The server owns the
// deadline and returns a score only after it has accepted the submission.
export async function sitExam({user,session,dialog,signal,show,esc,complete}) {
  const id = session.id;
  const requestedAt=performance.now();
  const opened = await privateExam(user,id);
  if (signal.aborted || !dialog.open) return;
  if (opened.result) return complete(opened.result);
  if (opened.status !== 'ok') throw new Error(reasons[opened.status] || reasons.pending);
  const receivedAt=performance.now();
  const {attemptId,questions,deadline,serverNow} = opened;
  if (!Number.isFinite(serverNow)) throw new Error('Chưa xác nhận được giờ máy chủ. Vui lòng mở lại đề.');
  const oneWay=(receivedAt-requestedAt)/2;
  const remainingMs=()=>deadline-serverNow-oneWay-(performance.now()-receivedAt);
  if (!attemptId || !questions?.length || !Number.isFinite(deadline)) throw new Error(reasons.unavailable);
  const key = 'lt9:exam:'+user.uid+':'+attemptId;
  const answers = JSON.parse(localStorage.getItem(key)||'{}');
  const subject = session.subject.toLowerCase();
  const predictionKey = key+':forecast';
  try {
    if (['toan','vatly','tinhoc'].includes(subject) && !localStorage.getItem(predictionKey)) {
      const {getState} = await import('../core/state.js');
      const branch = getState('aiModel')?.subjects?.[subject];
      const estimate = branch?.evidence ? branch.predictedScore10 : null;
      localStorage.setItem(predictionKey,JSON.stringify({estimate:Number.isFinite(estimate)?estimate:null, date:Date.now()}));
    }
  } catch { /* The exam must remain available if local storage is full. */ }
  let sending = false, closed = false;
  const choice = (q,num,index,option,label) => {
    const checked = index===null ? answers[q.key]===option : answers[q.key]?.[index]===option;
    return `<label><input type="radio" data-num="${num}" data-index="${index??''}" name="a${num}_${index??''}" value="${option}" ${checked?'checked':''}>${esc(label)}</label>`;
  };
  const render = (q,num)=>{
    let fields;
    if (q.type==='mcq') fields=q.options.map((o,i)=>choice(q,num,null,i,o.text??o)).join('');
    else if(q.type==='truefalse') fields=q.statements.map((s,i)=>
      `<fieldset><legend>${esc(s.text)}</legend><div class="lt-row">${choice(q,num,i,true,'Đúng')}${choice(q,num,i,false,'Sai')}</div></fieldset>`).join('');
    else fields=`<label>Trả lời ngắn<input type="text" autocomplete="off" maxlength="100" data-num="${num}" value="${esc(answers[q.key])}"></label>`;
    const image = /^(?:data:image\/(?:png|jpeg|webp);base64,|(?:\.\/)?(?:data|images|assets)\/)/.test(q.image||'')
      ? `<img loading="lazy" src="${esc(q.image)}" alt="Hình câu ${num+1}">` : '';
    return `<article><b>Câu ${num+1}</b><p>${esc(q.question)}</p>${image}${fields}</article>`;
  };
  show('Đề kiểm tra · '+session.title,`<form class="lt-exam">${questions.map(render).join('')}</form>`,false);
  const header=dialog.querySelector('header');
  header.querySelector('h2').outerHTML='<span role="timer"></span><button type="button" class="btn btn--primary">Nộp bài</button>';
  const clock=header.querySelector('[role=timer]');
  const submit=header.querySelector('button');
  const form=dialog.querySelector('form');
  const warning=document.createElement('small');
  warning.setAttribute('role','status');
  header.append(warning);
  let autoSent=false, confirmed=false;
  const alert=dialog.querySelector('[role=alert]');
  dialog.addEventListener('close',()=>{ closed=true; clearInterval(timer); },{once:true});
  form.onsubmit=e=>e.preventDefault();
  form.oninput=({target:t})=>{
    if (remainingMs()<=0 || sending) return;
    if (confirmed) {
      confirmed=false;
      submit.textContent='Nộp bài';
      alert.textContent='';
    }
    const q=questions[t.dataset.num];
    if (q.type==='truefalse') {
      answers[q.key] ??= Array(q.statements.length).fill(null);
      answers[q.key][Number(t.dataset.index)]=t.value==='true';
    } else answers[q.key]=q.type==='mcq'?Number(t.value):t.value.trim();
    try { localStorage.setItem(key,JSON.stringify(answers)); }
    catch { dialog.querySelector('[role=alert]').textContent='Không lưu được nháp. Giữ cửa sổ này đến khi nộp.'; }
  };
  async function send(auto) {
    if (sending || closed || signal.aborted) return;
    const remaining=questions.filter(q=>q.type==='truefalse'?
      q.statements.some((_,i)=>typeof answers[q.key]?.[i]!=='boolean'):
      answers[q.key]==null || answers[q.key]==='').length;
    if (!auto && !confirmed && remainingMs()>5000) {
      confirmed=true;
      submit.textContent='Xác nhận nộp';
      alert.textContent=(remaining?'Còn '+remaining+' câu chưa đủ đáp án. ':'')+'Bấm xác nhận để nộp hoặc tiếp tục làm bài.';
      dialog.scrollTop=0;
      return;
    }
    if (!navigator.onLine) {
      alert.textContent='Mất mạng. Chưa nộp được bài. Kết nối lại trước hạn để nộp.';
      dialog.scrollTop=0;
      return;
    }
    sending=submit.disabled=true;
    form.inert=true;
    try {
      const response=await privateExam(user,id,answers,attemptId);
      if (signal.aborted) return;
      if (!response.result) throw new Error(reasons[response.status]||reasons.pending);
      clearInterval(timer);
      await complete(response.result,!closed);
      localStorage.removeItem(key);
    } catch(error) {
      if(closed || signal.aborted) return;
      alert.textContent=navigator.onLine?error.message:'Mất mạng. Chưa nhận được xác nhận nộp bài từ máy chủ.';
      dialog.scrollTop=0;
      sending=submit.disabled=false;
      form.inert=remainingMs()<=0;
    }
  }
  submit.onclick=()=>send(false);
  let offline=!navigator.onLine;
  function tick() {
    if (signal.aborted || closed) return clearInterval(timer);
    const ms=remainingMs();
    const left=Math.max(0,Math.ceil(ms/1000));
    clock.textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
    if (!left) {
      form.inert=true;
      warning.textContent=sending?'Đang chờ máy chủ xác nhận.':'Đã hết giờ. Chỉ bài máy chủ nhận trước hạn mới được tính.';
      clearInterval(timer);
      return;
    }
    const reconnected=offline && navigator.onLine;
    offline=!navigator.onLine;
    const note=offline?'Mất mạng · Cần kết nối lại trước khi hết giờ.':
      sending?'Đang nộp bài…':ms<=5000?'Sắp hết giờ · Kiểm tra xác nhận nộp bài.':
      'Tự nộp trước hạn 5 giây. Giữ trang mở và có mạng.';
    if (warning.textContent!==note) warning.textContent=note;
    if (ms<=5000 && !sending && (!autoSent || reconnected)) {
      autoSent=true;
      send(true);
    }
  }
  const timer=setInterval(tick,200);
  tick();
}
