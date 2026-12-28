import * as engine from './core.js';
import { renderMathNow } from '../core/dom.js';
import { getState } from '../core/state.js';
import { getSubjectAiProfile } from '../services/ai-diagnostic.service.js';
import { pilot } from './pilot.js';
import { syncLT9 } from './sync.js';
import { recordStudyActivity, syncStreakFromLT9 } from '../ui/streak.js';

const names = { TOAN: 'Toán', VATLY: 'Vật lí', TINHOC: 'Tin học ứng dụng' };
const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const btn = (label, action, id = '', strong = false) =>
  `<button type="button" class="btn btn--${strong ? 'primary' : 'secondary'}" data-task="${action}" data-id="${esc(id)}">${esc(label)}</button>`;
const dateLabel = date => date.split('-').reverse().join('/');
const list = (items, render) => items.map(render).join('');
const input = (label, name, type, value) => `<label>${label}<input required name="${name}" type="${type}" value="${esc(value)}"></label>`;
const check = (label,name,value,on) => `<label><input type="checkbox" name="${name}" value="${value}" ${on?'checked':''}>${label}</label>`;
const sorted = state => state.sessions.filter(s => s.status === 'pending' && state.courses[s.subject]?.status === 'active')
  .sort((a,b) => (a.date+a.time).localeCompare(b.date+b.time));

export function mount(user, loadQuestions, startQuiz) {
  const dialog = document.getElementById('lt9');
  const entry = document.getElementById('lt9-open');
  const result = document.getElementById('lt9-result');
  const controller = new AbortController();
  const { signal } = controller;
  let state = engine.initial(), status = '', proposed, active, locked = false;
  const now = () => engine.today(state.zone);
  const draft = s => localStorage.getItem('thkc_quiz_draft_v1_'+user.uid+'_lt9_'+s.id);
  const find = id => state.sessions.find(s => s.id === id);
  const show = (title, html, back = true) => {
    if (signal.aborted) return;
    dialog.innerHTML = `<header>${back ? btn('Quay lại','home') : '<h2>Lộ trình 9+</h2>'}${btn('Đóng','close')}</header>
      <main><h2 tabindex="-1">${esc(title)}</h2><p role="alert"></p>${html}</main>`;
    renderMathNow(dialog.querySelector('main'));
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    dialog.querySelector('main h2').focus({preventScroll:true});
  };
  const fail = err => {
    if (signal.aborted) return;
    if (!dialog.open) home();
    dialog.querySelector('[role=alert]').textContent = err.message || 'Chưa lưu được. Hãy thử lại.';
    dialog.scrollTop = 0;
  };
  async function sync(next = null, options = {}) {
    if (next && !globalThis.LT9_API && JSON.stringify(next).length > 700000) {
      const evicted = engine.compact(next, 8);
      if (evicted.length) {
        const page = (next.archive.pages = (next.archive.pages || 0) + 1);
        try { localStorage.setItem(`lt9:page:${user.uid}:${String(page).padStart(6,'0')}`, JSON.stringify(evicted)); } catch {}
      }
    }
    const response = await syncLT9(user,next,options);
    if (signal.aborted) return;
    if (response.state) state = response.state;
    status = response.status;
    syncStreakFromLT9(user.uid, state);
    return response;
  }
  function session(s) {
    return `<article><b>${dateLabel(s.date)} · ${esc(s.time)} · ${s.minutes} phút</b>
      <h3>${names[s.subject]} · Tuần ${s.week}</h3><p>${esc(s.title)}</p>
      <div class="lt-row">${btn(draft(s)?'Tiếp tục':s.date<now()?'Học bù':'Học ngay','lesson',s.id,true)}
      ${btn('Dời buổi','move',s.id)}${s.kind==='exam'?'':btn('Bỏ qua','skip',s.id)}</div></article>`;
  }
  function week(data,start) {
    const slots = sorted(data).filter(s=>s.date>=start && s.date<engine.addDays(start,7));
    return `<h3>7 ngày từ ${dateLabel(start)} · ${slots.reduce((n,s)=>n+s.minutes,0)} phút</h3>
      ${list(slots,s=>`<p>${dateLabel(s.date)} · ${esc(s.time)} · ${names[s.subject]} · ${s.minutes} phút</p>`)}`;
  }
  function profile(id) {
    const p = engine.profile(state,id);
    const parts = ['Trắc nghiệm','Đúng/Sai','Trả lời ngắn'];
    const section = (title,values,key)=>`<details ${key?'':'open'}><summary>${title} · ${values.length}</summary>
      ${list(values,v=>`<article><b>${esc(key?v[key]:parts[v.part-1])}</b>
        <p>${key?parts[v.part-1]+' · ':''}${v.correct}/${v.samples} câu đúng · ${v.errors} cần ôn</p>
        ${v.statements?`<p>${v.rightStatements}/${v.statements} ý đúng</p>`:''}
        ${v.due?`<p>Ôn lại từ ${dateLabel(v.due)}</p>`:''}</article>`)}</details>`;
    const arch = state.archive?.subjects?.[id];
    const history = state.sessions.filter(s=>s.subject===id && s.result)
      .sort((a,b)=>b.result.date.localeCompare(a.result.date)||b.index-a.index);
    const archivedExams = (arch?.exams || []).map(e=>({
      subject:id, week:e.week, minutes:e.minutes, index:e.index,
      result:{date:e.date, score:e.score, parts:e.parts || []}
    }));
    const attempts = [...history.filter(x=>x.kind==='exam'), ...archivedExams]
      .sort((a,b)=>b.result.date.localeCompare(a.result.date)||b.index-a.index);
    const totalDone = (arch?.completedCount || 0) + history.length;
    const score = x=>x.result.parts.reduce((a,b)=>a+b,0);
    const progression = list(attempts, x=>{
      const split = x.subject==='TOAN' && x.minutes===60;
      const mark = Math.round(100*score(x))/100;
      return `<p>Tuần ${x.week} · ${dateLabel(x.result.date)} · ${x.result.score!=null?'Đề đánh giá':'Luyện tập'}</p>
        <b>${mark.toLocaleString('vi-VN')} / ${split?7:10}${split?' · phần I và II':''}</b>
        <progress aria-label="Điểm tuần ${x.week}" max="${split?7:10}" value="${mark}"></progress>`;
    });
    show('Hồ sơ 3.0 · '+names[id],`
      <article><b>${esc(p.priority)}</b>
      <p>${p.priorCount ? 'Tham khảo '+p.priorCount+' câu trong hồ sơ 2.0 · '+esc(p.priorAxis) : 'Chưa có dữ liệu từ hồ sơ 2.0.'}</p>
      <p>Mốc 9+ · ${p.milestone}/3 · ${esc(p.reason)}</p></article>
      ${progression?`<details open><summary>Tiến bộ qua các đề</summary>${progression}</details>`:''}
      ${section('Từng phần',p.partsSummary)}${section('Kỹ năng',p.skills,'skill')}${section('Chủ đề',p.topics,'topic')}
      <details><summary>Lịch sử lộ trình · ${totalDone} buổi</summary>
        ${arch?.completedCount?`<p><small>Đã lưu gọn ${arch.completedCount} buổi trước vào trang lịch sử.</small></p>`:''}
        ${list(history,x=>`<article><b>${dateLabel(x.result.date)} · ${esc(x.title)}</b>
          <p>Điểm từng phần · ${esc(x.result.parts?.join(' / '))}</p>
          ${x.result.selfNote?`<p>Tự ghi nhận · ${esc(x.result.selfNote)}</p>`:''}</article>`)}
      </details>`);
  }
  function course(id) {
    const c = state.courses[id], live = c && c.status !== 'left';
    const history = state.sessions.filter(s=>s.subject===id);
    const archivedStatuses = (state.archive?.subjects?.[id]?.courseMainStatuses || []).map(status=>({status}));
    const done = [...archivedStatuses, ...history.filter(s=>!s.maintenance)].slice(-24).filter(s=>s.status==='done');
    const p = engine.profile(state,id);
    const paused = c?.status==='paused';
    const format = id==='TOAN'?'12 câu trắc nghiệm, 4 câu đúng/sai và 6 câu trả lời ngắn.':
      id==='VATLY'?'18 câu trắc nghiệm, 4 câu đúng/sai và 6 câu trả lời ngắn.':
      '24 câu trắc nghiệm và 4 câu đúng/sai, gồm 2 câu chung và 2 câu Tin học ứng dụng.';
    const plan = engine.lessons(id);
    return `<article class="lt-course"><div class="lt-heading"><h3>${names[id]}</h3><small>Đề ${id==='TOAN'?90:50} phút</small></div>
      ${live || done.length ? `<p>${paused?'Đang tạm dừng · ':''}${done.length}/24 buổi · Mốc 9+ ${p.milestone}/3</p>
      <progress aria-label="Tiến độ ${names[id]}" max="24" value="${done.length}"></progress>
      <p>${esc(p.priority)}</p>${btn('Hồ sơ năng lực','profile',id)}`:''}
      <div class="lt-course-actions">
        <details><summary>Xem 12 tuần</summary>
          <p>${format}</p>
          ${list(plan.filter(l=>l.index%2===0),l=>`<p><b>Tuần ${l.week}</b> · ${esc(l.title)} → ${esc(plan[l.index+1].title)}</p>`)}
          ${btn('Xem bài mẫu','example',id)}
        </details>
        ${live ? btn(paused?'Tiếp tục học':'Đổi lịch',paused?'resume':'edit',id) : btn('Xếp lịch','join',id,true)}
      </div>
      ${live?`<details><summary>Quản lý môn</summary><div class="lt-row">
        ${paused?'':btn('Tạm dừng','pause',id)+btn('Ôn sau tuần 12','maintenance',id)}${btn('Rời môn','leave',id)}</div></details>`:''}</article>`;
  }
  function home() {
    const fire = engine.streak(state, now());
    const pending = sorted(state);
    const current = new Intl.DateTimeFormat('en-GB',{timeZone:state.zone,hour:'2-digit',minute:'2-digit'}).format(new Date());
    const minutes = t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
    const distance = s=>Math.abs(minutes(s.time)-minutes(current));
    const today = pending.filter(s=>s.date===now()).sort((a,b)=>Number(!!draft(b))-Number(!!draft(a)) || distance(a)-distance(b));
    const overdue = pending.filter(s=>s.date<now());
    const upcoming = pending.filter(s=>s.date>now());
    const currentSlots = today.length ? today : [pending.find(draft) || overdue[0] || upcoming[0]].filter(Boolean);
    const first = currentSlots[0];
    show('Hôm nay · '+dateLabel(now()), `
      ${status==='conflict'?`<article>Hai thiết bị có lịch khác nhau. Chọn bản muốn giữ.
        ${btn('Giữ bản máy này','local')}${btn('Dùng bản máy chủ','remote')}</article>`:''}
      <div class="lt-row lt-fire"><svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.8" aria-hidden="true"><path d="M12 22a8 8 0 0 0 8-8c0-5-3-8-8-12 0 5-2 7-4 8 0-1-.5-3-1-4-2 3-3 5-3 8a8 8 0 0 0 8 8Z"/><path d="M12 22a3 3 0 0 0 3-3c0-2-1-3-3-5-1 2-3 3-3 5a3 3 0 0 0 3 3Z"/></svg>
      <strong>Chuỗi đúng lịch ${fire.current} buổi</strong><small>Kỷ lục ${fire.best} buổi</small>
      ${fire.canRestore?btn('Khôi phục '+fire.previous+' ngày · còn '+fire.remaining+' lượt · đến hết '+dateLabel(engine.addDays(fire.missed,2)),'restore',fire.missed):''}</div>
      ${first ? `${first.date>now()?'<p>Buổi tiếp theo</p>':''}<div class="lt-today">${list(currentSlots,session)}</div>
        ${overdue.length?`<details><summary>Học bù · ${overdue.length} buổi</summary>${list(overdue,session)}</details>`:''}
        ${today.length && upcoming.length?`<p>Tiếp theo · ${names[upcoming[0].subject]} · ${dateLabel(upcoming[0].date)} lúc ${esc(upcoming[0].time)}</p>`:''}
        <details><summary>Lịch chung · ${pending.length} buổi còn lại</summary>${week(state,now())}
        ${list(pending,session)}</details>`:''}
      ${first?'':'<p>Chọn 1–3 môn · 2 buổi mỗi môn mỗi tuần<br>Khoảng 60 phút học mỗi ngày.</p>'}
      <div class="lt-grid">${list(Object.keys(names),course)}</div>
      <small>${!globalThis.LT9_API?'Chỉ lưu trên thiết bị này · Chưa kết nối máy chủ.':status==='pending'?'Chờ đồng bộ · Máy chủ có thể vẫn nhắc theo lịch cũ.':''}</small>
      <div class="lt-row">${btn('Nhắc học','settings')}${btn('Đồng bộ','reload')}</div>`,false);
  }
  function schedule(id,edit) {
    const count = Object.keys(state.courses).length;
    const taken = Object.values(state.courses).filter(c=>c.status!=='left').flatMap(c=>c.days);
    const daysFree = [1,4,2,5,3,6,0].filter(d=>!taken.includes(d));
    const c = edit ? state.courses[id] : {start:now(),time:'19:30',days:daysFree.slice(0,2),busy:[]};
    const days = key => list([1,2,3,4,5,6,0],d=>check(d?'T'+(d+1):'CN',key,d,c[key]?.includes(d)));
    show(names[id]+' · '+(edit?'Đổi lịch tương lai':'Xếp lịch'),`<form><article>
      ${edit?'':input('Bắt đầu','start','date',c.start)}
      <h3>Chọn hai ngày học</h3><div class="lt-row">${days('days')}</div>
      <details><summary>Ngày bận</summary><div class="lt-row">${days('busy')}</div></details>
      ${input('Giờ học','time','time',c.time)}
      ${count ? esc(state.zone):input('Múi giờ IANA','zone','text',state.zone)}
      ${id==='TOAN'?check('Thi đủ 90 phút và chữa 30 phút. Bỏ chọn để luyện hai phiên 60 + 30 phút.','full',1,c.full):''}
      <label>Nhắc trước<select name="reminder">${list(['',0,5,10,15,30],m=>`<option value="${m}" ${(c.reminder??'')===m?'selected':''}>${m===''?'Tắt':m===0?'Đúng giờ':m+' phút'}</option>`)}</select></label>
      ${btn('Xem trước 7 ngày',edit?'previewEdit':'preview',id,true)}</article></form>`);
  }
  function preview(action,id,data) {
    const edit = action === 'previewEdit';
    const next = structuredClone(state);
    if (data.get('zone')) {
      next.zone = data.get('zone').trim();
      new Intl.DateTimeFormat('vi',{timeZone:next.zone});
    }
    const options = {start:data.get('start')||state.courses[id]?.start, time:data.get('time'),
      full:data.has('full'), reminder:data.get('reminder')===''?null:Number(data.get('reminder')),
      days:data.getAll('days').map(Number),busy:data.getAll('busy').map(Number)};
    if (edit) engine.manage(next,id,'edit',options);
    else {
      engine.enroll(next,id,options);
      engine.seedEvidence(next,id,getSubjectAiProfile(structuredClone(getState('aiModel')),id.toLowerCase()));
    }
    proposed = next;
    const slots = sorted(next).filter(s=>s.subject===id);
    const [h,m] = options.time.split(':').map(Number);
    const minute = (h*60+m-options.reminder+1440)%1440;
    const t = String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
    const a = state.quietStart||'22:00', b = state.quietEnd||'06:30';
    const quiet = a>b ? t>=a||t<b : t>=a&&t<b;
    show('Xác nhận · '+names[id],`<article>${week(next,edit?now():options.start)}
      <p>Kết thúc dự kiến · ${slots.length?dateLabel(slots.at(-1).date):'Đã hoàn thành'}</p>
      ${options.reminder!==null?`<p>Nhắc lúc ${t} · ${quiet?'Trong giờ yên lặng':'Bật thông báo trên thiết bị để nhận khi đóng web.'}</p>`:''}
      ${btn(edit?'Xác nhận đổi lịch':'Xác nhận tham gia','save',id,true)}${btn('Chọn lại',edit?'edit':'join',id)}</article>`);
  }
  function settings(note='') {
    show('Nhắc học',`<form><article>
      <h3>Lịch trên điện thoại hoặc máy tính</h3>
      <p>Tải các buổi sắp tới, mở tệp bằng ứng dụng Lịch và chọn nhập vào lịch riêng. Kiểm tra giờ nhắc sau khi nhập vì mỗi ứng dụng có thể xử lý báo thức khác nhau.</p>
      <p>Lịch đã nhập không tự cập nhật. Khi đổi lịch, hãy thay bản cũ trước khi nhập lại để tránh nhắc trùng.</p>
      ${btn('Tải lịch (.ics)','calendar','',true)}
      </article><article><p>${esc(note)}</p>
      <p>${!globalThis.LT9_API?'Chỉ nhắc khi đang xem web. Để nhận nhắc khi đóng trang, hãy nhập lịch vào thiết bị.':globalThis.Notification?.permission==='denied'?'Mở lại quyền thông báo trong cài đặt trang.':'Chọn giờ nhắc trong lịch từng môn.'}
      Trên iPhone hoặc iPad, thêm web vào Màn hình chính rồi mở từ biểu tượng để bật nhắc.</p>
      <div class="lt-row">${btn('Bật thông báo','enable','',true)}${btn('Gửi thử','test')}${btn('Tắt trên máy này','unlink')}</div>
      ${input('Yên lặng từ','quietStart','time',state.quietStart||'22:00')}
      ${input('Đến','quietEnd','time',state.quietEnd||'06:30')}
      ${check('Ẩn tên môn','private',1,state.private)}${check('Nhắc khôi phục chuỗi','streakReminder',1,state.streakReminder)}
      ${btn('Lưu tùy chọn','prefs')}</article></form>`);
  }
  async function run(task,id) {
    if(dialog.querySelector('form') && !dialog.querySelector('form').reportValidity() && !['home','close'].includes(task)) return;
    const data = dialog.querySelector('form') ? new FormData(dialog.querySelector('form')) : null;
    const s = find(id);
    let next = structuredClone(state);
    switch(task) {
      case 'snooze': setTimeout(()=>{ if(!signal.aborted) notice(id); },600000); return dialog.close();
      case 'close': return dialog.close();
      case 'home': return home();
      case 'reload': await sync(); return home();
      case 'profile': return profile(id);
      case 'maintenance': {
        const c = state.courses[id];
        const first = engine.addDays(c.start,84);
        return show('Duy trì chuỗi · '+names[id],`<form><article><p>Thêm một buổi ôn sau tuần 12.</p>
          ${input('Ngày','date','date',now()>first?now():first)}
          ${input('Giờ học','time','time',c.time)}${btn('Xác nhận thêm buổi','extend',id,true)}</article></form>`);
      }
      case 'extend': engine.maintenance(next,id,data.get('date'),data.get('time')); break;
      case 'join': case 'edit': return schedule(id,task==='edit');
      case 'preview': case 'previewEdit': return preview(task,id,data);
      case 'save': next = proposed; break;
      case 'settings': return settings();
      case 'calendar': {
        const {downloadCalendar} = await import('./calendar.js');
        if (signal.aborted || !dialog.open) return;
        downloadCalendar({...state, private:data.has('private'),
          quietStart:data.get('quietStart'), quietEnd:data.get('quietEnd')});
        return;
      }
      case 'enable': case 'test': case 'unlink': {
        const r = await sync(null,{[task]:true});
        return settings(r?.status==='ok'?({enable:'Đã đăng ký thiết bị',test:'Đã yêu cầu gửi thử',unlink:'Đã tắt nhắc'})[task]:'Chưa thực hiện được. Kiểm tra quyền và kết nối máy chủ.');
      }
      case 'prefs':
        for(const key of ['private','streakReminder']) next[key] = data.has(key);
        for(const key of ['quietStart','quietEnd']) next[key] = data.get(key);
        break;
      case 'local': case 'remote': await sync(null,{resolve:task}); return home();
      case 'restore':
        if(!confirm('Nối lại chuỗi trước ngày '+dateLabel(id)+'? Ngày bỏ lỡ không cộng lửa.')) return;
        await sync(null,{restore:id});
        home();
        if(status!=='ok') fail(new Error(!globalThis.LT9_API?'Chỉ lưu trên thiết bị này · Chưa kết nối máy chủ.':status==='pending'?'Chờ máy chủ xác nhận.':'Đã hết hạn hoặc hết lượt khôi phục.'));
        return;
      case 'move': return show('Dời một buổi',`<form><article>${input('Ngày mới','date','date',s.date)}
        ${input('Giờ mới','time','time',s.time)}${btn('Xác nhận dời','moved',id,true)}</article></form>`);
      case 'moved': engine.move(next,id,data.get('date'),data.get('time')); break;
      case 'skip':
        if(!confirm('Bỏ buổi này? Buổi bỏ qua không tính tiến độ.')) return;
        engine.skip(next,id); break;
      case 'pause': case 'resume': case 'leave':
        if(!confirm(names[id]+' · '+({pause:'Ngừng lịch và nhắc học',resume:'Xếp lại các buổi còn lại',leave:'Ngừng toàn bộ lịch môn này, giữ lịch sử'})[task]+'?')) return;
        engine.manage(next,id,task); break;
      case 'example': {
        const examples = (await loadQuestions(id.toLowerCase())).filter(q=>q.part===1 && q.explanation && !q.reserved && q.qualityFlag!=='key_mismatch');
        if (!dialog.open || signal.aborted) return;
        const q = examples.at(-1);
        return show('Bài mẫu · '+names[id],q?`<article><p>${esc(q.question)}</p>
          ${list(q.options || [], (option,i)=>`<p>${'ABCD'[i]}. ${esc(option.text??option)}</p>`)}
          <details><summary>Xem hướng dẫn</summary><p>${esc(q.explanation)}</p></details></article>`:'Chưa có bài mẫu.');
      }
      case 'lesson':
        if (globalThis.LT9_API && s.kind==='exam' && (s.subject!=='TOAN' || s.minutes===90) && !draft(s)) {
          return show(names[s.subject]+' · Tuần '+s.week,`<article><h3>${esc(s.title)}</h3>
            <p>Thi đủ giờ · ${s.subject==='TOAN'?90:50} phút. Đồng hồ bắt đầu khi máy chủ mở đề, kể cả khi đóng trang. Tự nộp trước hạn 5 giây. Giữ trang mở và có mạng.</p>
            ${btn('Mở hoặc tiếp tục đề kiểm tra','private',id,true)}
            <p>Nếu chưa có đề kiểm tra, bạn có thể luyện tập. Nộp bài luyện sẽ hoàn tất buổi nhưng không tính mốc 9+.</p>
            ${btn('Luyện bằng đề công khai','public',id)}</article>`);
        }
        return run('public',id);
      case 'private': {
        const {sitExam} = await import('./exam-ui.js');
        if(signal.aborted || !dialog.open) return;
        return sitExam({user,session:s,dialog,signal,show,esc,complete:async (result,display=true)=>{
          const finished = structuredClone(state);
          engine.complete(finished,id,result);
          try {
            const key = 'lt9:exam:'+user.uid+':'+result.attemptId+':forecast';
            const prior = JSON.parse(localStorage.getItem(key)||'null');
            if (prior && Number.isFinite(result.score)) {
              const {examCheck} = await import('../services/a00-archive.js');
              examCheck(user.uid,s.subject.toLowerCase(),{...prior,id:result.attemptId,score:result.score});
              localStorage.removeItem(key);
            }
          } catch { /* Lỗi lưu đối chiếu cục bộ không được chặn nộp đề kín. */ }
          if (Number(result?.answered) > 0) {
            recordStudyActivity(user.uid,{answeredCount:result.answered,total:result.total,date:result.date,syncCloud:true,toast:true});
          }
          await sync(finished);
          if(signal.aborted || !display || !dialog.open) return;
          if(status==='conflict') return home();
          show('Đã nộp · '+names[s.subject],`<article><h3>${esc(result.score)}/10</h3>
            <p>Điểm từng phần · ${esc(result.parts.join(' / '))}</p>
            <p>${status==='pending'?'Đang chờ đồng bộ lịch học.':esc(engine.profile(state,s.subject).priority)}</p>
            ${btn('Xem hồ sơ','profile',s.subject,true)}</article>`);
        }});
      }
      case 'public': {
        const pool = await loadQuestions(s.subject.toLowerCase());
        if(signal.aborted || !dialog.open) return;
        const selection = engine.pick(state,id,s.kind==='exam'?pool:[...(pilot[s.subject]||[]),...pool]);
        active = {id, questions:selection.questions};
        return show(names[s.subject]+' · '+s.title,`<article><b>Tuần ${s.week} · ${s.minutes} phút</b>
          <h3>${esc(s.goal)}</h3><p>${esc(s.steps)}</p><p>${esc(s.example)}</p><p>${esc(selection.warning)}</p>
          ${active.questions.length?btn('Bắt đầu · '+active.questions.length+' câu','quiz',id,true):'Chưa có câu phù hợp.'}</article>`);
      }
      case 'quiz':
        if(active?.id!==id || document.body.dataset.screen==='quiz') return;
        dialog.close();
        return startQuiz({roadmapId:id,roadmapPractice:s.kind!=='exam',subjectId:s.subject.toLowerCase(),subjectName:names[s.subject]+' · '+s.title,
          customDurationMin:s.kind==='exam'?Math.min(s.minutes,s.subject==='TOAN'?90:50):s.subject==='TOAN' && s.kind==='review' && s.minutes===60 ? 30 : Math.min(25,s.minutes),questions:active.questions});
      default: return;
    }
    await sync(next);
    home();
  }
  function submitted({detail:{quiz,graded}}) {
    if (!quiz.roadmapId || !quiz.draftKey.startsWith('thkc_quiz_draft_v1_'+user.uid+'_lt9_')) return;
    const s = find(quiz.roadmapId);
    if(!s || s.status!=='pending') return;
    const parts = s.subject==='TINHOC'?[0,0]:[0,0,0];
    const items = quiz.questions.map(q=>{
      const d = graded.details[q.key];
      const part = q.type==='truefalse'?2:q.type==='short'?3:1;
      parts[part-1] += d.points;
      return engine.answerItem(q,d);
    });
    parts.forEach((n,i)=>{parts[i]=Math.round(n*100)/100;});
    const submission = {attemptId:s.id+'_'+quiz.startedAt,parts,items,
      total:graded.total,answered:s.kind==='exam'?graded.total-graded.unanswered:Object.values(graded.details).filter(d=>d.isFullyAnswered).length,date:now()};
    const exam = s.kind==='exam';
    result.hidden = false;
    result.textContent = exam?'Lộ trình 9+':'Chữa để hoàn tất';
    async function finish(reviewed) {
      const next = structuredClone(state);
      engine.complete(next,s.id,{...submission,reviewed});
      if ((exam && submission.answered > 0) || (reviewed && submission.answered === submission.total)) {
        recordStudyActivity(user.uid,{answeredCount:submission.answered,total:submission.total,date:submission.date,syncCloud:true,toast:true});
      }
      await sync(next);
      result.onclick = home;
      result.textContent = 'Lộ trình 9+';
      if(reviewed && status==='conflict') home();
      else if(reviewed) {
        const upcoming = sorted(state).find(x=>x.subject===s.subject);
        const p = engine.profile(state,s.subject);
        show('Đã hoàn thành · '+names[s.subject],`<article>
          <b>Chuỗi đúng lịch ${engine.streak(state,now()).current} buổi</b>
          <p>${esc(p.priority)}</p>
          ${upcoming?`<p>Buổi tiếp theo · ${dateLabel(upcoming.date)} lúc ${esc(upcoming.time)}</p>${btn('Chọn giờ ôn lại','move',upcoming.id)}`:''}
          ${btn('Xem tiến độ','home','',true)}</article>`);
      }
    }
    if (exam && submission.answered) {
      const saved = finish(false);
      result.onclick = ()=>saved.then(home).catch(fail);
      saved.catch(err=>{ result.onclick=()=>fail(err); });
      return;
    }
    result.onclick = ()=>{
      if(!submission.answered || (!exam && submission.answered<submission.total)) {
        show('Chưa hoàn thành','Cần trả lời '+(exam?'ít nhất một câu':'đủ bài luyện')+' trước khi nộp.');
        return;
      }

      const index = items.findIndex(i=>!i.correct);
      const question = quiz.questions[index];
      show('Chữa lỗi · '+names[s.subject],`<article>Điểm từng phần · ${parts.join(' / ')}
        ${index<0?'Đã hoàn thành đúng tất cả các câu.':`<p>Câu ${index+1} · ${esc(items[index].skill)}</p>
        <p>${esc(question.question)}</p><h3>Hướng dẫn</h3>
        <p>${esc(question.explanation || 'Xem hướng dẫn chi tiết ở trang kết quả.')}</p>`}
        ${index<0?'':'<label>Em tự nhận thấy nguyên nhân nào? (không bắt buộc)<input name="selfNote" maxlength="140" placeholder="Ví dụ, em quên đổi đơn vị"></label>'}
        ${btn(index<0?'Tổng kết':'Đã xem chữa lỗi','reviewed',s.id,true)}</article>`);
      dialog.querySelector('[data-task=reviewed]').onclick = e=>{
        e.currentTarget.disabled = true;
        submission.selfNote = dialog.querySelector('[name=selfNote]')?.value.trim().slice(0,140) || '';
        finish(true).catch(fail);
      };
    };
  }
  async function guarded(fn) {
    if(locked || signal.aborted) return;
    locked = true;
    try { await fn(); } catch(err) { fail(err); } finally { locked=false; }
  }
  dialog.addEventListener('close',()=>dialog.replaceChildren(),{signal});
  dialog.addEventListener('click',event=>{
    const control = event.target.closest('[data-task]');
    if(control) guarded(()=>run(control.dataset.task,control.dataset.id));
  },{signal});
  window.addEventListener('lt9-submit',submitted,{signal});
  window.addEventListener('online',()=>guarded(async()=>{await sync(); if(dialog.open && !dialog.querySelector('form')) home();}),{signal});
  function setEntryReminder(active) {
    if (!entry) return;
    const on = Boolean(active);
    const dot = entry.querySelector('.lt9-tab-btn__dot');
    if (dot) dot.hidden = !on;
    entry.classList.toggle('has-reminder', on);
    const label = on ? 'Lộ trình 9+ · Có nhắc học' : 'Lộ trình 9+ · 12 tuần';
    entry.title = label;
    entry.setAttribute('aria-label', label);
  }
  setEntryReminder(false);
  entry.hidden = false;
  entry.onclick = ()=>guarded(async()=>{ setEntryReminder(false); await sync(); home(); });
  // A fragment stays on the device and never reaches the hosting server.
  // Fall back to an in-page reminder without polling Firestore or waking hidden tabs.
  // With Web Push registered the service worker already routes to one visible tab.
  function checkLocalReminder() {
    if (signal.aborted || document.hidden || !document.hasFocus() || locked) return;
    const snapshot = JSON.parse(localStorage.getItem('lt9:sync:'+user.uid) || '{}');
    if (snapshot.push && globalThis.LT9_API && globalThis.Notification?.permission==='granted' && navigator.onLine) return;
    const local = snapshot.state || snapshot.cached;
    if (!local?.sessions?.length) return;
    const clock = new Intl.DateTimeFormat('sv-SE',{timeZone:local.zone,dateStyle:'short',timeStyle:'short'});
    const nowMs = Date.now();
    const t = clock.format(nowMs).slice(-5);
    const a=local.quietStart||'22:00', b=local.quietEnd||'06:30';
    if (a>b ? t>=a || t<b : t>=a && t<b) return;
    const slots = new Map();
    for (const row of local.sessions) {
      const course = local.courses[row.subject];
      if (course?.status!=='active' || course.reminder==null || row.status!=='pending') continue;
      if (!slots.has(course.reminder)) slots.set(course.reminder,clock.format(nowMs+course.reminder*60000));
      if (slots.get(course.reminder)!==row.date+' '+row.time || draft(row)) continue;
      const key = 'lt9:lastNotice:'+user.uid;
      const stamp = [row.id,row.date,row.time].join('/');
      if (localStorage.getItem(key)===stamp) return;
      localStorage.setItem(key,stamp);
      if (dialog.open) {
        setEntryReminder(true);
        return;
      }
      notice(row.id);
      return;
    }
  }
  const reminderTimer=setInterval(checkLocalReminder,30000);
  signal.addEventListener('abort',()=>clearInterval(reminderTimer),{once:true});
  window.addEventListener('focus',checkLocalReminder,{signal});
  const route = new URLSearchParams(location.hash.slice(1));
  function notice(id) {
    if(document.body.dataset.screen==='quiz' || dialog.querySelector('.lt-exam')) {
      setEntryReminder(true);
      return;
    }
    guarded(async()=>{
      await sync();
      const s = find(id);
      if(s?.status!=='pending'||state.courses[s.subject]?.status!=='active') return home();
      show('Đến giờ học',session(s)+btn('Nhắc sau 10 phút','snooze',id));
    });
  }
  if(route.has('lt9') && route.has('uid')) {
    history.replaceState(history.state,'',location.pathname+location.search);
    if(route.get('uid')===user.uid) notice(route.get('lt9'));
  }
  navigator.serviceWorker?.addEventListener('message',({data})=>{
    if(data?.type==='lt9'&&data.uid===user.uid) notice(data.sessionId);
  },{signal});
  return {
    unlink:()=>syncLT9(user,null,{unlink:true}),
    dispose(){
      controller.abort();
      dialog.close();
      dialog.replaceChildren();
      setEntryReminder(false);
      entry.hidden = result.hidden = true;
      entry.onclick = result.onclick = null;
    }
  };
}
