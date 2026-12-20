import { applyTheme, getCurrentTheme } from './theme.js';
import { initStudyAudio } from './study-audio.js';

const key = 'ontap.device.v1';
const root = document.documentElement;
const system = matchMedia('(prefers-color-scheme: light)');
const palettes = {
  OLED: ['#000000','#0c0c0c','#191919'],
  'Giấy vàng': ['#f5ead1','#fff8e6','#f4e6c9'],
  'Rừng': ['#071b17','#102d25','#183f33'],
  'Biển': ['#06152a','#102848','#163963'],
  'Tím': ['#efeafa','#faf7ff','#e7def7']
};
const quickSets = [
  ['Tiêu chuẩn','Theo giao diện mặc định','#10b981',{}],
  ['Học ban đêm','Nền đen · giảm chuyển động','#818cf8',{line:1.75,explanation:17,font:'system-ui',palette:'OLED',question:19,answer:18,still:true}],
  ['Dễ đọc','Giấy vàng · chữ lớn · giãn dòng','#eab348',{palette:'Giấy vàng',question:23,answer:21,explanation:20,line:1.9,spacing:.4,contrast:true}],
  ['Siêu tập trung','Ẩn gợi ý · giảm thông báo','#22c1b0',{question:20,answer:18,explanation:17,line:1.6,font:'Arial',palette:'Rừng',quiet:true,dnd:true,still:true,dim:true,columns:'Một cột'}],
  ['Học thư giãn','Tông tím · khoảng cách thoáng','#bd8fee',{question:20,answer:18,explanation:18,font:'Georgia',palette:'Tím',radius:20,gap:24,options:16,line:1.8}],
  ['Điện thoại','Một cột · danh sách gọn','#38bdf8',{line:1.5,explanation:16,font:'system-ui',subjectList:true,columns:'Một cột',density:'Thu gọn',question:17,answer:16,gap:12}],
  ['Màn hình lớn','Khung rộng · đáp án hai cột','#f58a69',{line:1.7,font:'Arial',width:1420,columns:'Hai cột',question:22,answer:20,explanation:19,gap:24}]
];
const sections = {
  'Cài đặt nhanh': {},
  'Giao diện': {
    mode:['Chế độ',['Theo nút sáng/tối','Hệ thống','Sáng','Tối']],
    palette:['Chủ đề',['Mặc định', ...Object.keys(palettes)]],
    accent:['Màu nhấn','color'], contrast:['Tương phản cao'],
    radius:['Bo góc',0,24,12], still:['Giảm chuyển động'],
    opacity:['Độ rõ ảnh nền (%)',0,100,35], blur:['Làm mờ (px)',0,30,0]
  },
  'Văn bản': {
    base:['Toàn trang (px)',12,28,16], question:['Câu hỏi (px)',14,36,17],
    answer:['Đáp án (px)',14,32,16], linked:['Dùng cỡ chữ câu hỏi cho đáp án'],
    explanation:['Lời giải (px)',12,32,16], line:['Giãn dòng',1,2.5,1.65,.05],
    spacing:['Giãn chữ (px)',0,3,0,.1], weight:['Độ đậm',300,800,400,100],
    font:['Phông chữ',['Mặc định','system-ui','Arial','Georgia','Roboto','Inter','Nunito']],
    align:['Căn chữ',['Mặc định','Trái','Giữa','Đều hai bên']]
  },
  'Bố cục': {
    width:['Chiều rộng (px)',600,1600,780,10],
    density:['Mật độ',['Tiêu chuẩn','Thu gọn','Rộng rãi']],
    gap:['Giữa các câu (px)',8,48,16], options:['Giữa đáp án (px)',4,24,12],
    columns:['Đáp án',['Tự động','Một cột','Hai cột']],
    subjectList:['Hiện môn học dạng danh sách'], leftPanel:['Bảng câu hỏi bên trái trên máy tính'],
    staticBar:['Cuộn thanh đầu trang cùng nội dung'],
    noClock:['Ẩn đồng hồ làm bài'], noProgress:['Ẩn thanh tiến trình'], percent:['Hiện tiến độ theo phần trăm']
  },
  'Âm thanh': {},
  'Tập trung': {
    quiet:['Ẩn gợi ý phím khi làm bài'], dim:['Làm mờ câu khác khi chọn câu'],
    work:['Thời gian học (phút)',1,120,25], rest:['Nghỉ (phút)',1,30,5],
    eye:['Nhắc nghỉ mắt (phút, 0 để tắt)',0,60,0],
    goal:['Mục tiêu số câu mỗi bài (0 để tắt)',0,200,0],
    dnd:['Không làm phiền khi làm bài (giữ cảnh báo thi và lỗi)']
  },
  'Làm bài': {
    group:['Số câu cùng hiện ở chế độ Từng câu',1,10,1],
    advance:['Tự chuyển câu đơn (giây, 0 để tắt)',0,5,0,.5],
    quickSubmit:['Bỏ xác nhận khi tự luyện và đã trả lời đủ']
  },
  'Phím tắt': {
    disabled:['Tắt phím tắt học tập'],
    music:['Phát / dừng nhạc',['P','M','K','U']],
    focus:['Bật / tắt tối giản',['Q','T','J','H']],
    previous:['Câu trước',['A','Z','B']], next:['Câu sau',['D','X','N']],
    flag:['Đánh dấu',['F','V','G']], digits:['Chọn đáp án',['1234','5678']]
  },
  'Hồ sơ': {}
};
const schema = Object.assign({}, ...Object.values(sections));
function clean(data) {
  const output = {};
  for (const [k,[,type,max,,step=1]] of Object.entries(schema)) {
    const v = data?.[k];
    if (Array.isArray(type) ? type.includes(v) :
        type === 'color' ? typeof v === 'string' && /^#[a-f0-9]{6}$/i.test(v) :
        type === undefined ? typeof v === 'boolean' :
        Number.isFinite(v) && v >= type && v <= max &&
        Math.abs((v-type)/step-Math.round((v-type)/step))<1e-7) output[k] = v;
  }
  return output;
}
function read(name) {
  try { return JSON.parse(localStorage.getItem(name)); } catch { return null; }
}
const savedTheme = () => {
  try { return localStorage.getItem('thkc_theme') || getCurrentTheme(); }
  catch { return getCurrentTheme(); }
};

export function initPreferences(dialog, form, toast) {
  const css = document.createElement('style');
  document.head.append(css);
  let saved = clean(read(key)), draft = {...saved}, theme = savedTheme(), initial;
  let image = read(key+'.image'), picture = image;
  if (typeof image !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(image)) picture = image = '';
  const message = document.createElement('small');
  message.setAttribute('role','status');
  form.querySelector('footer').before(message);
  function report(text) { message.textContent = text; }
  function write(name,value) {
    try { localStorage.setItem(name,JSON.stringify(value)); return true; }
    catch { report('Không đủ bộ nhớ hoặc trình duyệt đang chặn lưu trữ.'); return false; }
  }
  function paint() {
    const d = draft, colors = palettes[d.palette];
    const light = colors ? ['Giấy vàng','Tím'].includes(d.palette)
      : d.mode==='Hệ thống' ? system.matches : d.mode==='Sáng' || (d.mode!=='Tối' && theme==='light');
    root.dataset.theme = light?'light':'dark';
    for (const [name,value] of Object.entries({quiet:d.quiet,dim:d.dim,still:d.still,'no-clock':d.noClock}))
      root.toggleAttribute('data-'+name,!!value);
    root.dataset.columns = String(schema.columns[1].indexOf(d.columns));
    root.toggleAttribute('data-subject-list',!!d.subjectList);
    root.toggleAttribute('data-left-panel',!!d.leftPanel);
    root.toggleAttribute('data-static-bar',!!d.staticBar);
    const rules = [];
    const set = (selector,prop,value) => {
      if (value!=null) rules.push(selector+'{'+prop+':'+value+'!important}');
    };
    const token = (name,value) => set(':root','--'+name,value);
    const px = n => n==null ? null : n+'px';
    colors?.forEach((v,i)=>token(['c-bg','c-bg-elevated','c-surface'][i],v));
    if(d.accent) {
      const mix = 'color-mix(in srgb,'+d.accent+' 55%,'+(light?'black':'white')+')';
      for(const name of ['primary','primary-hover','primary-text','accent']) token('c-'+name,mix);
      token('c-primary-soft','color-mix(in srgb,'+d.accent+' 15%,transparent)');
      token('c-text-invert',light?'white':'black');
    }
    if(d.contrast) for(const n of ['text','text-muted','text-faint','border-strong']) token('c-'+n,light?'black':'white');
    for(const n of ['sm','md','lg','xl']) token('radius-'+n,px(d.radius));
    if(picture) {
      set('body::before','content','""');
      rules.push('body::before{position:fixed;inset:0;pointer-events:none;z-index:-1;background:center/cover url("'+picture+'");opacity:'+((d.opacity??35)/100)+';filter:blur('+(d.blur??0)+'px)}');
    }
    set(':root','font-size',px(d.base));
    if(d.font && d.font!=='Mặc định') token('font-sans',d.font+',system-ui,sans-serif');
    const q='.question-card__body', a='.option__text,.tf-row__text', e='.accordion__text';
    set(q,'font-size',px(d.question)); set(a,'font-size',d.linked&&!d.question?'var(--fs-md)':px(d.linked?d.question:d.answer));
    set(e,'font-size',px(d.explanation));
    for (const [prop,v] of Object.entries({'line-height':d.line,'font-weight':d.weight,'letter-spacing':px(d.spacing),
      'text-align':[null,'left','center','justify'][schema.align[1].indexOf(d.align)]})) set([q,a,e].join(','),prop,v);
    token('container-max',px(d.width)); token('option-gap',px(d.options));
    set('#quiz-container','gap',px(d.gap)); set('.question-card__options','gap',px(d.options));
    if (d.density==='Thu gọn'||d.density==='Rộng rãi') set('.question-card,.panel', 'padding', d.density==='Thu gọn'?'12px':'24px');
    if(d.noProgress) set('#screen-quiz .progress','display','none');
    css.textContent = rules.join('\n');
  }
  system.addEventListener('change',paint);
  document.addEventListener('click',event=>{
    if (!event.target.closest?.('[data-action="toggle-theme"]')) return;
    theme=getCurrentTheme();
    delete saved.mode; delete saved.palette;
    draft={...saved}; write(key,saved); paint();
  });
  const quiz = form.querySelector('.modal__body');
  const main = document.createElement('div');
  main.className='pref-main';
  quiz.before(main);
  const nav = document.createElement('nav');
  nav.setAttribute('aria-label','Nhóm cài đặt');
  main.append(nav);
  const pages={}, controls={};
  function button(parent,title,handler) {
    const b=document.createElement('button');
    b.type='button'; b.textContent=title; b.onclick=handler; parent.append(b);
    return b;
  }
  function show(name) {
    Object.entries(pages).forEach(([n,{pane,tab}])=>{
      pane.hidden=n!==name; tab.setAttribute('aria-current',String(n===name));
    });
    // Both views use the same controls and draft.
    if(name==='Cài đặt nhanh') quickEditor.append(typography);
    if(name==='Giao diện') design.append(typography);
    pages[name].pane.scrollTop=0;
    if(dialog.open) pages[name].tab.scrollIntoView({block:'nearest',inline:'nearest'});
    report('');
  }
  const sync = () => {
    for(const fn of Object.values(controls)) fn();
    paint();
  };
  const typography=document.createElement('section');
  typography.className='pref-typography';
  for(const [name,fields] of Object.entries(sections)) {
    const pane = name==='Văn bản'?typography:name==='Làm bài'?quiz:document.createElement('section');
    if(pane!==typography) {
      if(pane!==quiz) pane.className='pref-pane';
      const tab=button(nav,name==='Giao diện'?'Giao diện & chữ':name,()=>show(name));
      pages[name]={pane,tab}; main.append(pane);
    }
    if(name==='Văn bản') pane.innerHTML='<div class="pref-preview"><small>XEM TRƯỚC</small><strong class="question-card__body">Thủ đô của Việt Nam là gì?</strong><span class="option__text">A. Hà Nội</span><span class="accordion__text">Hà Nội là thủ đô của Việt Nam.</span></div><small>Cỡ riêng trên thiết bị ưu tiên hơn cỡ chữ đồng bộ. Phông chữ cần có sẵn trên máy.</small>';
    if(name==='Giao diện') pane.innerHTML='<small>Lưu riêng trên trình duyệt này. Chủ đề màu có chế độ sáng hoặc tối riêng.</small>';
    if(name==='Phím tắt') pane.innerHTML='<small>← và → chuyển câu. Esc đóng cài đặt. Mỗi thao tác có bộ phím riêng để tránh trùng.</small>';
    for(const [k,[label,type,max,def,step=1]] of Object.entries(fields)) {
      const row=document.createElement('div');
      row.className='pref-row'; pane.append(row);
      const title=document.createElement('span'); title.textContent=label; row.append(title);
      const select=Array.isArray(type);
      const input=document.createElement(select?'select':'input');
      input.setAttribute('aria-label',label);
      if(select) for(const opt of type) input.add(new Option(opt,opt));
      else input.type=type===undefined?'checkbox':type==='color'?'color':'range';
      let num;
      if(input.type==='range') {
        title.style.width='100%';
        Object.assign(input,{min:type,max,step});
        num=input.cloneNode(); num.type='number'; num.setAttribute('aria-label',label+' • nhập số');
        num.onchange=()=>{ input.value=num.value||String(def); input.oninput(); };
        button(row,'−',()=>{ input.stepDown(); input.oninput(); }).setAttribute('aria-label','Giảm '+label);
        row.append(input);
        button(row,'+',()=>{ input.stepUp(); input.oninput(); }).setAttribute('aria-label','Tăng '+label);
        row.append(num);
        button(row,'↺',()=>{delete draft[k];sync();}).setAttribute('aria-label','Đặt lại '+label);
      } else row.append(input);
      controls[k]=()=>{
        if(input.type==='checkbox') input.checked=!!draft[k];
        else {
          const desktop=matchMedia('(min-width:768px)').matches;
          const fallback=k==='question'&&desktop?18:k==='width'&&desktop?(innerWidth>=1024?1120:920):def;
          input.value=draft[k]??(select?type[0]:fallback??'#10b981');
        }
        if(num) num.value=input.value;
      };
      input.oninput=()=>{
        draft[k]=input.type==='checkbox'?input.checked:num?Number(input.value):input.value;
        if(k==='mode') { delete draft.palette; controls.palette(); }
        if(num) num.value=input.value;
        paint();
      };
    }
    if(Object.keys(fields).length) button(pane,'Đặt lại '+name.toLowerCase()+' trên máy',()=>{
      for(const k in fields) delete draft[k];
      sync();
    });
  }

  const quick = pages['Cài đặt nhanh'].pane;
  quick.innerHTML=`
    <small>Chọn mẫu có sẵn màu sắc, bố cục và kiểu chữ. Bạn có thể chỉnh chữ ngay bên dưới trước khi lưu.</small>
    <div class="quick-grid"></div>
    <small aria-live="polite">Xem trước</small>
    <div class="pref-row"></div>
    <div class="quick-editor"></div>`;
  const grid=quick.querySelector('.quick-grid'), actions=quick.querySelector('.pref-row');
  const quickEditor=quick.querySelector('.quick-editor');
  const preview=quick.querySelector('[aria-live]');
  const undoStack=[];
  main.addEventListener('input',event=>{
    if(!event.target.closest('.pref-pane') || pages['Âm thanh'].pane.contains(event.target) ||
       pages['Hồ sơ'].pane.contains(event.target))return;
    if(typography.contains(event.target) && selected) {
      preview.textContent=selected+' · Đã chỉnh chữ';
      return;
    }
    mark('');
  });
  let selected='';
  function mark(name) {
    selected=name;
    preview.textContent=name?'Xem trước · '+name:'Xem trước';
    for(const card of grid.children) card.setAttribute('aria-pressed',String(card.firstChild.textContent===name));
    undo.disabled=!undoStack.length;
  }
  function previewSet(name,values,reset=false) {
    undoStack.push({draft:{...draft},picture,selected});
    // Keep quiz rules and account settings outside every preset.
    const groups=reset?['Giao diện','Văn bản','Bố cục','Tập trung','Phím tắt']:['Giao diện','Văn bản','Bố cục'];
    for(const group of groups) for(const k in sections[group]) delete draft[k];
    for(const k of ['quiet','dim','dnd']) delete draft[k];
    Object.assign(draft,values);
    if(reset) picture=image;
    sync();mark(name);
  }
  for(const [name,details,color,values] of quickSets) {
    const card=button(grid,'',()=>{
      previewSet(name,values);
      preview.scrollIntoView({block:'start'});
    });
    const title=document.createElement('strong'), detail=document.createElement('small');
    title.textContent=name;detail.textContent=details;
    card.style.setProperty('--swatch',color);
    const sample=document.createElement('small');
    const size=values.question??(matchMedia('(min-width:768px)').matches?18:17);
    sample.textContent=(values.font||'Mặc định')+' · '+size+' px · dòng '+(values.line??1.65);
    sample.style.fontFamily=values.font||'inherit';
    card.append(title,detail,sample);
  }
  const undo=button(actions,'Hoàn tác',()=>{
    const prior=undoStack.pop();
    if(!prior)return;
    draft=prior.draft;picture=prior.picture;sync();mark(prior.selected);
  });
  button(actions,'Lưu thành hồ sơ',()=>{
    show('Hồ sơ');title.value=selected?selected+' của tôi':'';title.focus();title.select();
  });
  button(quick,'Khôi phục mặc định',()=>{
    if(!confirm('Đặt lại giao diện, văn bản, bố cục, tập trung và phím tắt trên thiết bị này? Giữ ảnh nền đã lưu, nhạc, âm thanh, hồ sơ, tài khoản, cài đặt làm bài và tiến độ. Chỉ áp dụng khi bấm Lưu cài đặt.'))return;
    previewSet('Mặc định',{},true);
  });
  const upload = document.createElement('input');
  upload.type='file'; upload.accept='image/png,image/jpeg,image/webp';
  upload.setAttribute('aria-label','Ảnh nền');
  const design=pages['Giao diện'].pane;
  const heading=document.createElement('h3');
  heading.textContent='Chữ và cách đọc';
  heading.tabIndex=-1;
  typography.prepend(heading);
  const jump=button(design,'Đến phần chỉnh chữ ↓',()=>{
    heading.focus({preventScroll:true});
    heading.scrollIntoView({block:'start'});
  });
  design.prepend(jump);
  design.append('Ảnh nền • PNG, JPEG, WebP tối đa 1 MB',upload);
  upload.onchange=()=>{
    const file=upload.files[0];
    upload.value='';
    if(!file) return;
    if(file.size>1048576||!/^image\/(png|jpeg|webp)$/.test(file.type)) return report('Ảnh không hợp lệ hoặc quá lớn.');
    const reader=new FileReader();
    reader.onload=()=>{ if(dialog.open) {picture=reader.result; paint();} };
    reader.readAsDataURL(file);
  };
  button(design,'Bỏ ảnh nền',()=>{picture=''; paint();});
  design.append(typography);
  const profiles=pages['Hồ sơ'].pane;
  profiles.innerHTML='<small>Hồ sơ gồm giao diện, văn bản, bố cục, tập trung và phím tắt. Không chứa nhạc, ảnh hay dữ liệu tài khoản. Quản lý hồ sơ có hiệu lực ngay.</small><input maxlength="50" placeholder="Tên hồ sơ" aria-label="Tên hồ sơ"><select aria-label="Hồ sơ"></select>';
  const title=profiles.querySelector('input'), list=profiles.querySelector('select');
  const bank = new Map(Object.entries(read(key+'.profiles')||{}));
  const refresh=()=>list.replaceChildren(...Array.from(bank.keys(),name=>new Option(name,name)));
  refresh();
  button(profiles,'Lưu thành hồ sơ',()=>{
    const n=title.value.trim();
    if(!n) return report('Nhập tên hồ sơ.');
    if(bank.has(n)&&!confirm('Thay thế hồ sơ này?')) return;
    bank.set(n,{...draft});
    if(write(key+'.profiles',Object.fromEntries(bank))) { refresh(); list.value=n; report('Đã lưu hồ sơ.'); }
  });
  button(profiles,'Xem thử hồ sơ',()=>{if(list.value){draft=clean(bank.get(list.value));sync();report('Chọn Lưu cài đặt để áp dụng.');}});
  button(profiles,'Xóa hồ sơ',()=>{
    if(list.value&&confirm('Xóa hồ sơ đã chọn?')) {bank.delete(list.value);write(key+'.profiles',Object.fromEntries(bank));refresh();}
  });
  button(profiles,'Xuất tùy chỉnh JSON',()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(draft)],{type:'application/json'}));
    a.download='ontap.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  });
  const file=document.createElement('input');
  file.type='file';file.accept='.json';profiles.append('Nhập tùy chỉnh JSON',file);
  file.onchange=async()=>{
    try {
      const f=file.files[0]; file.value='';
      if(!f||f.size>32000) throw Error();
      const data=JSON.parse(await f.text());
      if(!data||Array.isArray(data)||typeof data!=='object'||Object.keys(data).length!==Object.keys(clean(data)).length) throw Error();
      if(dialog.open){draft=clean(data);sync();report('Chọn Lưu cài đặt để áp dụng.');}
    } catch {report('Tệp cấu hình không hợp lệ.');}
  };
  const dock=document.createElement('aside');
  dock.className='study-dock pref-row';dock.hidden=true;document.body.append(dock);
  const clock=document.createElement('button'); clock.type='button'; clock.hidden=true; dock.append(clock);
  const audio=initStudyAudio(pages['Âm thanh'].pane,dock,report);
  const focus=pages['Tập trung'].pane;
  let timer;
  const info=document.createElement('small'); focus.append(info);
  function stop() {
    clearInterval(timer); clock.hidden=true; audio.update(); info.textContent='Đồng hồ học độc lập với giờ thi. Hẹn giờ có hiệu lực ngay.';
  }
  stop();
  function start(countUp) {
    stop();
    let from=Date.now(), resting=false, eye=0;
    const work=draft.work||25, rest=draft.rest||5, remind=draft.eye;
    function tick() {
      let seconds=Math.floor((Date.now()-from)/1000);
      if(!countUp && seconds>=(resting?rest:work)*60) {
        resting=!resting; from=Date.now();seconds=eye=0;
        document.dispatchEvent(new CustomEvent('study-tone',{detail:'break'}));
        toast?.(resting?'Đến giờ nghỉ. Đồng hồ thi vẫn chạy.':'Tiếp tục học.','info');
      }
      if(!resting&&remind&&seconds-eye>=remind*60) {eye=seconds; toast?.('Hãy nhìn ra xa để mắt nghỉ ngơi.','info');}
      const t=countUp?seconds:(resting?rest:work)*60-seconds;
      clock.textContent=info.textContent=(resting?'Nghỉ ':'Học ')+Math.floor(t/60)+':'+String(t%60).padStart(2,'0');
    }
    clock.hidden=false;dock.hidden=false;tick();timer=setInterval(tick,1000);
  }
  button(focus,'Bắt đầu Pomodoro',()=>start(false));
  button(focus,'Bắt đầu đếm xuôi',()=>start(true));
  button(focus,'Dừng đồng hồ học',stop);
  button(focus,'Bật / tắt toàn màn hình',async()=>{
    try { if(document.fullscreenElement) await document.exitFullscreen(); else await root.requestFullscreen(); }
    catch {report('Trình duyệt chưa hỗ trợ toàn màn hình.');}
  });
  clock.onclick=()=>{document.querySelector('[data-action="open-settings"]')?.click();show('Tập trung');};
  window.addEventListener('keydown',e=>{
    if(saved.disabled||e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||document.querySelector('dialog[open],.modal:not(dialog):not([hidden])')||e.target.closest?.('input,textarea,select,[contenteditable]')) return;
    if(e.key.toUpperCase()===(saved.music||'P')) audio.toggle();
    if(e.key.toUpperCase()===(saved.focus||'Q')) root.toggleAttribute('data-quiet');
  });
  const snapshot=()=>JSON.stringify([...new FormData(form)]);
  form.addEventListener('preferences-open',()=>{
    undoStack.length=0;mark('');
    initial=snapshot();draft={...saved};picture=image;sync();show('Cài đặt nhanh');
    nav.scrollTop=nav.scrollLeft=0;
  });
  dialog.addEventListener('close',()=>{ draft={...saved}; picture=image; paint(); });
  function apply() {
    root.toggleAttribute('data-disable-keys',!!saved.disabled);
    root.dataset.advance=saved.advance||0;
    root.dataset.group=saved.group||1;
    root.dataset.goal=saved.goal||0;
    root.toggleAttribute('data-percent',!!saved.percent);
    root.toggleAttribute('data-dnd',!!saved.dnd);
    root.toggleAttribute('data-quick-submit',!!saved.quickSubmit);
    for (const k of ['previous','next','flag','digits']) root.dataset[k]=saved[k]||schema[k][1][0];
    const {previous,next,flag,digits}=root.dataset;
    const hints=document.querySelectorAll('#quiz-hotkey-bar kbd');
    [digits[0],digits[3],previous,'←',next,'→',flag].forEach((v,i)=>{if(hints[i]) hints[i].textContent=v;});
    const back=document.querySelector('#btn-prev kbd'), forward=document.querySelector('#btn-next kbd');
    if(back) back.textContent=previous+' / ←';
    if(forward) forward.textContent=next+' / →';
    document.querySelectorAll('#quiz-container .question-card__options').forEach(row=>{
      row.querySelectorAll('.option__kbd').forEach((hint,i)=>{if(i<4)hint.textContent=digits[i];});
    });
    paint();
  }
  apply();
  return {
    needsRefresh:()=>['group','advance','goal','percent'].some(k=>draft[k]!==saved[k]),
    quizChanged:()=>snapshot()!==initial,
    commit() {
      if(picture!==image&&!write(key+'.image',picture)) return false;
      if(!write(key,draft)) return false;
      image=picture; saved={...draft}; apply();
      applyTheme(getCurrentTheme());
      return true;
    }
  };
}
