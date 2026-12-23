const subjects = new Map([['TOAN','Toán'],['VATLY','Vật lí'],['TINHOC','Tin học ứng dụng']]);
const stamp = ms => new Date(ms).toISOString().slice(0,19).replace(/[-:]/g,'')+'Z';

export function studyCalendar(state, now = Date.now()) {
  const clock = new Intl.DateTimeFormat('sv-SE',{
    timeZone:state.zone, dateStyle:'short', timeStyle:'short', hourCycle:'h23'
  });
  const wall = ms => Date.parse(clock.format(ms).replace(' ','T')+':00Z');
  function startTime(s) {
    const local = Date.parse(s.date+'T'+s.time+':00Z');
    // Try the offsets on both sides of a daylight-saving transition.
    // For a repeated wall-clock time use its first occurrence.
    const candidates = [-1,1].map(day=>{
      const probe = local + day*86400000;
      return local + probe - wall(probe);
    }).filter(ms=>wall(ms)===local);
    if (!candidates.length) throw new Error('Giờ học ngày '+s.date+' không tồn tại trong múi giờ đã chọn. Hãy dời buổi trước khi tải lịch.');
    return Math.min(...candidates);
  }
  function quiet(ms) {
    const t = clock.format(ms).slice(-5);
    const a = state.quietStart || '22:00', b = state.quietEnd || '06:30';
    return a>b ? t>=a || t<b : t>=a && t<b;
  }
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//OnTap//Study Calendar//VI','CALSCALE:GREGORIAN'];
  let count = 0;
  for (const s of state.sessions) {
    const course = state.courses[s.subject];
    if (s.status!=='pending' || course?.status!=='active' || !subjects.has(s.subject)) continue;
    if (s.date<clock.format(now).slice(0,10)) continue;
    const start = startTime(s);
    if (start<=now) continue;
    const summary = state.private ? 'Giờ học' : 'Ôn tập · '+subjects.get(s.subject);
    lines.push('BEGIN:VEVENT','UID:'+crypto.randomUUID()+'@ontap.local','DTSTAMP:'+stamp(now),
      'DTSTART:'+stamp(start),'DTEND:'+stamp(start+s.minutes*60000),'CLASS:PRIVATE','SUMMARY:'+summary);
    const minutes = course.reminder;
    const alarm = start-minutes*60000;
    if ([0,5,10,15,30].includes(minutes) && alarm>now && !quiet(alarm)) {
      lines.push('BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:'+summary,
        minutes ? 'TRIGGER:-PT'+minutes+'M' : 'TRIGGER:PT0M','END:VALARM');
    }
    lines.push('END:VEVENT');
    count++;
  }
  if (!count) throw new Error('Chưa có buổi học sắp tới để tải.');
  lines.push('END:VCALENDAR','');
  return lines.join('\r\n');
}

export function downloadCalendar(state) {
  const file = new Blob([studyCalendar(state)],{type:'text/calendar;charset=utf-8'});
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = 'lich-on-tap.ics';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}
