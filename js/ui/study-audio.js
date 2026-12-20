// Music never leaves this browser. Metadata stays separate from audio blobs.
const key = 'ontap.audio.v1';
function library() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('ontap_music',1);
    req.onupgradeneeded=()=> {
      req.result.createObjectStore('meta',{keyPath:'id',autoIncrement:true});
      req.result.createObjectStore('tracks');
    };
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>resolve(req.result);
  });
}
async function access(action) {
  const db=await library();
  try {
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(['meta','tracks'],'readwrite');
      tx.onabort=()=>reject(tx.error);
      const req=action(tx.objectStore('meta'),tx.objectStore('tracks'));
      tx.oncomplete=()=>resolve(req?.result);
    });
  } finally {db.close();}
}

export function initStudyAudio(pane,dock,report) {
  let settings={};
  try {settings=JSON.parse(localStorage.getItem(key))||{};} catch {}
  if(typeof settings!=='object'||Array.isArray(settings)) settings={};
  function validateLevels(record) {
    for(const k of ['master','music','waves','rain','wind','white','pink','brown','piano','ambient']) {
      if(!Number.isFinite(record[k])) delete record[k];
      else record[k]=Math.max(0,Math.min(100,record[k]));
    }
  }
  validateLevels(settings);
  if(!Array.isArray(settings.lists)||!settings.lists.length||!settings.lists.every(n=>typeof n==='string'&&n.trim())) delete settings.lists;
  if(!Array.isArray(settings.presets)||!settings.presets.length||!settings.presets.every(p=>typeof p?.name==='string')) delete settings.presets;
  settings.presets?.forEach(validateLevels);
  if(!Number.isFinite(settings.position)||settings.position<0) delete settings.position;
  if(![0,1,2,3].includes(settings.order)) delete settings.order;
  settings.alerts=settings.alerts===true;
  const save=()=>{try {localStorage.setItem(key,JSON.stringify(settings));} catch {report('Không thể ghi nhớ âm lượng.');}};
  pane.innerHTML=`
    <small>Âm thanh và thư viện có hiệu lực ngay, kể cả khi bấm Hủy. Không tự phát khi mở web.</small>
    <div class="pref-row"><button type="button" id="sound-play">Phát</button>
      <button type="button" id="sound-next">Bài sau</button><button type="button" id="sound-stop">Dừng tất cả</button></div>
    <div id="sound-master"></div>
    <strong>Không gian tập trung</strong>
    <small>Âm tổng hợp trên máy. Kéo thanh để nghe và phối âm.</small>
    <div id="sound-mix"></div>
    <div class="pref-row"><select id="sound-presets" aria-label="Bản phối"></select>
      <button type="button" id="sound-save">Lưu bản phối</button>
      <button type="button" id="sound-load">Nghe</button></div>
    <strong>Nhạc trên thiết bị</strong>
    <small>Nhạc dùng chung cho mọi người dùng trình duyệt này. Xóa dữ liệu trang có thể làm mất nhạc.</small>
    <input type="file" multiple accept="audio/*" aria-label="Thêm nhạc">
    <small id="sound-size"></small>
    <div class="pref-row"><select aria-label="Danh sách phát" id="sound-list"></select>
      <button type="button" id="sound-add">Tạo danh sách</button>
      <button type="button" id="sound-clear">Xóa danh sách</button></div>
    <div class="pref-row"><select id="sound-tracks" aria-label="Chọn bài"></select>
      <button type="button" id="sound-delete">Xóa bài</button></div>
    <div class="pref-row"><button type="button" id="sound-prev">Bài trước</button>
      <select id="sound-order" aria-label="Thứ tự phát"><option>Liên tiếp</option><option>Ngẫu nhiên</option><option>Lặp bài</option><option>Lặp danh sách</option></select></div>
    <input type="range" aria-label="Tua nhạc" min="0" max="0" value="0">
    <div id="sound-volume"></div>
    <label>Hẹn dừng (phút, 0 để hủy) <input type="number" min="0" max="720" value="0"></label>
    <button type="button" id="sound-sleep">Hẹn giờ</button>
    <strong>Âm báo</strong>`;
  const $=s=>pane.querySelector(s);
  const seek=$('input[type=range]'), track=$('#sound-tracks'), list=$('#sound-list'), order=$('#sound-order');
  const player=new Audio();
  let ctx,master,mixOn=false,paused=false,fade=1,deadline=0,source='',generation=0,rows=[];
  const channels=new Map();
  const mini=document.createElement('div');
  mini.className='pref-row';
  mini.innerHTML='<button type="button" title="Thu gọn / mở rộng">♫</button><span></span><button type="button" title="Phát / tạm dừng">Ⅱ</button><button type="button" title="Bài sau">›</button><button type="button" title="Dừng">×</button>';
  dock.append(mini);
  const [fold,play,next,stop]=mini.querySelectorAll('button');
  const name=mini.querySelector('span');
  fold.onclick=()=>{for(const item of [name,next,stop]) item.hidden=!item.hidden;};
  function update() {
    const active=mixOn||!!source;
    mini.hidden=!active;
    dock.hidden=!active&&dock.firstChild.hidden;
    name.textContent=source?track.selectedOptions[0]?.textContent:'Tập trung';
    const playing=!player.paused||(mixOn&&!paused);
    play.textContent=playing?'Ⅱ':'▶'; $('#sound-play').textContent=playing?'Tạm dừng':'Phát';
    next.disabled=!track.value;
  }
  function volume() {
    const level=(settings.master??50)*fade/100;
    player.volume=Math.max(0,Math.min(1,level*(settings.music??80)/100));
    if(master) master.gain.setTargetAtTime(mixOn&&!paused?level:0,ctx.currentTime,.04);
  }
  function context() {
    if(!ctx) {ctx=new AudioContext(); master=ctx.createGain(); master.gain.value=0; master.connect(ctx.destination);}
    if(ctx.state!=='running') ctx.resume().catch(()=>report('Chạm để thử phát lại.'));
  }
  function noise(type) {
    // Loop independent noise through filters. A slow oscillator shapes the surf.
    const buffer=ctx.createBuffer(1,ctx.sampleRate*4,ctx.sampleRate);
    const samples=buffer.getChannelData(0);
    let brown=0, pink=0;
    for(let i=0;i<samples.length;i++){
      const n=Math.random()*2-1;
      brown=.98*brown+.09*n; pink=.85*pink+.24*n;
      samples[i]=type==='brown'?brown:type==='pink'?pink+.15*n:n;
    }
    const node=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain();
    node.buffer=buffer;node.loop=true;
    filter.type=type==='rain'?'highpass':'lowpass';
    filter.frequency.value=({rain:1300,waves:900,wind:410})[type]||18000;
    node.connect(filter).connect(gain);gain.gain.value=0;
    const swell=ctx.createGain();swell.gain.value=.55;
    gain.connect(swell).connect(master);
    let lfo;
    if(type==='waves'||type==='wind') {
      lfo=ctx.createOscillator();
      lfo.frequency.value=type==='waves'?.13:.06;
      const depth=ctx.createGain();depth.gain.value=.42;
      lfo.connect(depth).connect(swell.gain);lfo.start();
    }
    node.start();
    return {gain,stop(){node.stop();lfo?.stop();swell.disconnect();}};
  }
  function melody(style) {
    const gain=ctx.createGain();
    gain.gain.value=0;gain.connect(master);
    const soft=style==='ambient';
    const notes=soft?[48,55,64,59,45,52,60,55,41,48,57,52,43,50,59,57]:
      [60,67,72,76,74,67,64,67,57,64,69,72,76,72,69,64,53,60,67,69,72,69,67,60,55,62,67,71,74,71,67,62];
    let i=0,at=ctx.currentTime;
    function schedule(){
      if(paused)return;
      at=Math.max(at,ctx.currentTime);
      while(at<ctx.currentTime+.45) {
        const hz=440*2**((notes[i++%notes.length]-69)/12);
        const envelope=ctx.createGain();
        envelope.connect(gain);
        envelope.gain.setValueAtTime(.0001,at);
        envelope.gain.linearRampToValueAtTime(soft?.14:.27,at+(soft?.9:.012));
        envelope.gain.exponentialRampToValueAtTime(.0001,at+(soft?6:3));
        for(const partial of soft?[1]:[1,2,3]){
          const note=ctx.createOscillator(),weight=ctx.createGain();
          note.frequency.value=hz*partial;weight.gain.value=1/(partial*partial);
          note.connect(weight).connect(envelope);
          note.start(at);note.stop(at+(soft?6:3));
        }
        at+=soft?1.6:.59;
      }
    }
    schedule();
    const timer=setInterval(schedule,180);
    return {gain,stop(){clearInterval(timer);gain.disconnect();}};
  }
  const types={piano:'Phím đàn',ambient:'Ambient',rain:'Mưa',waves:'Sóng biển',wind:'Gió',white:'Nhiễu trắng',pink:'Nhiễu hồng',brown:'Nhiễu nâu'};
  function mix() {
    mixOn=Object.keys(types).some(k=>settings[k]>0);
    if(mixOn) context();
    for(const k in types) {
      if(settings[k]>0) {
        if(!channels.has(k)) channels.set(k,['piano','ambient'].includes(k)?melody(k):noise(k));
        channels.get(k).gain.gain.setTargetAtTime(settings[k]/250,ctx.currentTime,.04);
      } else {channels.get(k)?.stop();channels.delete(k);}
    }
    paused=false; volume();update();
  }
  const sliders={};
  function slider(parent,k,title,def) {
    const row=document.createElement('label');row.className='pref-row';
    row.innerHTML='<span></span><input type="range" min="0" max="100"><output></output>';
    row.firstChild.textContent=title;
    const input=row.querySelector('input');
    sliders[k]=()=>{input.value=settings[k]??def;row.lastChild.textContent=input.value+'%';};
    sliders[k](); input.oninput=()=>{settings[k]=+input.value;sliders[k](); save(); if(k in types) mix();else volume();};
    $(parent).append(row);
  }
  slider('#sound-master','master','Âm lượng tổng',50);
  slider('#sound-volume','music','Nhạc cá nhân',80);
  for(const [k,v] of Object.entries(types)) slider('#sound-mix',k,v,0);
  const presets=$('#sound-presets');
  settings.presets??=[{name:'Biển đêm',waves:65,wind:22},{name:'Mưa nhẹ',rain:30,brown:20}];
  function renderPresets(){presets.replaceChildren(...settings.presets.map((p,i)=>new Option(p.name,i)));}
  renderPresets();
  $('#sound-save').onclick=()=>{
    const n=prompt('Tên bản phối')?.trim();if(!n)return;
    const p={name:n};for(const k in types)p[k]=settings[k]||0;
    settings.presets.push(p);save();renderPresets();presets.selectedIndex=settings.presets.length-1;
  };
  $('#sound-load').onclick=()=>{
    for(const k in types){settings[k]=settings.presets[presets.value][k]||0;sliders[k]();}
    save();mix();
  };

  function release() {
    generation++; player.pause();player.removeAttribute('src');player.load();
    if(source) URL.revokeObjectURL(source);
    source='';seek.value=seek.max=0;update();
  }
  const dbError=()=>report('Không truy cập được kho nhạc. Kiểm tra quyền và dung lượng thiết bị.');
  function render() {
    const selection=track.value||settings.id;
    track.replaceChildren(...rows.filter(r=>r.list===list.value).map(r=>new Option(r.name,r.id)));
    if([...track.options].some(o=>o.value===selection)) track.value=selection;
    $('#sound-size').textContent=rows.length+' bài • '+(rows.reduce((n,r)=>n+r.size,0)/1048576).toFixed(1)+' MB';
    update();
  }
  settings.lists??=['Nhạc của tôi'];
  function populate(){
    list.replaceChildren(...settings.lists.map(n=>new Option(n,n)));
    if(settings.lists.includes(settings.list))list.value=settings.list;
    render();
  }
  list.onchange=()=>{release();settings.list=list.value;save();render();};
  populate();
  access(meta=>meta.getAll()).then(data=>{
    rows=data;
    for(const row of rows) if(!settings.lists.includes(row.list))settings.lists.push(row.list);
    populate();
  }).catch(dbError);
  $('#sound-add').onclick=()=>{
    const n=prompt('Tên danh sách phát')?.trim();
    if(!n||settings.lists.includes(n))return;
    settings.lists.push(n);settings.list=n;release();populate();save();
  };
  const upload=$('input[type=file]');
  upload.onchange=async()=>{
    const files=[...upload.files], target=list.value;
    upload.value='';
    for(const file of files) {
      if(!file.size||(!file.type.startsWith('audio/')&&!/\.(mp3|wav|ogg|m4a)$/i.test(file.name))) {report('Có tệp không phải âm thanh.'); continue;}
      const row={name:file.name,size:file.size,list:target};
      try {
        row.id=await access((meta,tracks)=>{
          const req=meta.add(row); req.onsuccess=()=>tracks.put(file,req.result);return req;
        });
        rows.push(row);render();
      } catch {dbError();break;}
    }
  };
  async function remove(all) {
    const n=list.value, ids=rows.filter(r=>all?r.list===n:r.id===+track.value).map(r=>r.id);
    if(!all&&!ids.length)return;
    if(!confirm(all?'Xóa danh sách và các bản nhạc trong danh sách trên trình duyệt?':'Xóa bản nhạc đã chọn khỏi trình duyệt?'))return;
    try {
      await access((meta,tracks)=>{for(const id of ids){meta.delete(id);tracks.delete(id);}});
      release();rows=rows.filter(r=>!ids.includes(r.id));
      if(all&&settings.lists.length>1) settings.lists=settings.lists.filter(x=>x!==n);
      populate();save();
    } catch {dbError();}
  }
  $('#sound-clear').onclick=()=>remove(true); $('#sound-delete').onclick=()=>remove(false);
  async function start() {
    if(!track.value)return;
    release();const token=generation,id=track.value;
    try {
      const file=await access((meta,tracks)=>tracks.get(+id));
      if(token!==generation)return;
      source=URL.createObjectURL(file);player.src=source;
      player.currentTime=settings.id===id?settings.position||0:0;
      settings.id=id;settings.position=player.currentTime;save();volume();
      await player.play();update();
    } catch {if(token===generation){release();report('Không phát được bài này. Kiểm tra định dạng hoặc chọn lại tệp.');}}
  }
  track.onchange=start;
  function move(step) {
    if(!track.length)return;
    track.selectedIndex=(track.selectedIndex+step+track.length)%track.length;
    settings.position=0;start();
  }
  next.onclick=$('#sound-next').onclick=()=>move(1);$('#sound-prev').onclick=()=>move(-1);
  order.selectedIndex=settings.order||0;
  order.onchange=()=>{settings.order=order.selectedIndex;save();};
  player.onended=()=>{
    settings.position=0;save();
    if(order.selectedIndex===0&&track.selectedIndex===track.length-1) release();
    else move(order.selectedIndex===2?0:order.selectedIndex===1?Math.floor(Math.random()*track.length):1);
  };
  player.ontimeupdate=()=>{
    if(!source||!Number.isFinite(player.duration))return;
    seek.max=player.duration;seek.value=player.currentTime;
    if(Math.abs(settings.position-player.currentTime)>3){settings.position=player.currentTime;save();}
  };
  seek.oninput=()=>{if(source)player.currentTime=+seek.value;};
  function toggle() {
    if(!player.paused||(mixOn&&!paused)){
      paused=true;player.pause();volume();update();return;
    }
    paused=false;
    if(!mixOn&&Object.keys(types).some(k=>settings[k]>0))mix();
    if(source)player.play().then(update).catch(()=>report('Không phát được nhạc.'));
    else if(track.value) start();
    else if(!mixOn){settings.rain=40;sliders.rain();mix();}
    volume();update();
  }
  play.onclick=$('#sound-play').onclick=toggle;
  let sleep;
  function halt(){
    clearInterval(sleep);fade=1;deadline=0;
    for(const c of channels.values())c.stop();
    channels.clear();mixOn=false;paused=false;release();
    $('#sound-sleep').textContent='Hẹn giờ';
  }
  stop.onclick=$('#sound-stop').onclick=halt;
  $('#sound-sleep').onclick=()=>{
    clearInterval(sleep);
    const minutes=Math.max(0,Math.min(720,+$('input[type=number]').value));
    fade=1;volume();deadline=Date.now()+minutes*60000;
    $('#sound-sleep').textContent=minutes?'Dừng lúc '+new Date(deadline).toLocaleTimeString():'Hẹn giờ';
    if(minutes)sleep=setInterval(()=>{
      fade=Math.max(0,Math.min(1,(deadline-Date.now())/10000));volume();
      if(!fade)halt();
    },500);
  };
  for(const [id,label] of Object.entries({alerts:'Chọn đáp án',feedback:'Chấm đúng / sai khi chấm ngay',finish:'Hoàn thành bài',warning:'Còn một phút',break:'Học và nghỉ'})){
    const row=document.createElement('label');
    const input=document.createElement('input');input.type='checkbox';
    input.checked=settings[id]===true;input.onchange=()=>{settings[id]=input.checked;save();};
    row.append(input,' '+label);pane.append(row);
  }
  const reset=document.createElement('button');
  reset.type='button';reset.textContent='Đặt lại âm thanh';
  reset.onclick=()=>{
    if(!confirm('Dừng phát ngay, đặt lại âm lượng, hẹn giờ, thứ tự phát và âm báo? Giữ nguyên nhạc, danh sách và các bản phối đã lưu.'))return;
    halt();
    for(const [k,render] of Object.entries(sliders)){ delete settings[k];render(); }
    for(const k of ['alerts','feedback','finish','warning','break']) delete settings[k];
    for(const checkbox of pane.querySelectorAll('input[type=checkbox]')) checkbox.checked=false;
    $('input[type=number]').value=0;
    settings.order=order.selectedIndex=0;save();volume();update();
  };
  pane.append(reset);
  document.addEventListener('study-tone',event=>{
    const action=typeof event.detail==='boolean'?'feedback':event.detail||'alerts';
    if(settings[action]!==true||settings.master===0)return;
    if(document.documentElement.hasAttribute('data-dnd')&&document.body.dataset.screen==='quiz'&&action!=='warning')return;
    context();
    const tone=ctx.createOscillator(),gain=ctx.createGain();
    tone.frequency.value=event.detail===true?740:event.detail===false?240:({finish:880,warning:600,break:360})[action]||480;
    gain.gain.value=.001+(settings.master??50)*.001;
    gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.18);
    tone.connect(gain).connect(ctx.destination);tone.start();tone.stop(ctx.currentTime+.2);
  });
  return {toggle,update};
}
