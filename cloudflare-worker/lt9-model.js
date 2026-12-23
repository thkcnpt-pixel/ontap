import { streak, addDays } from '../js/roadmap/core.js';

const day = 86400000;
const clocks = new Map();
function clock(now, zone) {
  if (!clocks.has(zone)) {
    if (clocks.size >= 16) clocks.clear();
    clocks.set(zone, new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' }));
  }
  return clocks.get(zone).format(now);

}
export function utc(date, time, zone) {
  const wall = Date.parse(date + 'T' + time + ':00Z');
  let instant = wall;
  for (let i = 0; i < 2; i++) {
    instant += wall - Date.parse(clock(instant, zone).replace(' ', 'T') + ':00Z');
  }
  return instant;
}
function quiet(state, at) {
  const { quietStart: a = '22:00', quietEnd: b = '06:30' } = state;
  const t = clock(at, state.zone).slice(-5);
  return a > b ? t >= a || t < b : t >= a && t < b;
}
export function update(account, req, now) {
  if (req.unlink) {
    delete account.devices[req.deviceId];
    return 'ok';
  }
  if (req.state && req.op !== account.op) {
    if ((req.version ?? 0) !== account.version) return 'conflict';
    const next = req.state;
    const today = clock(now, next.zone).slice(0, 10);
    if (!Array.isArray(next.sessions) || !next.courses || next.sessions.some(s =>
      !s.id || !Number.isFinite(utc(s.date, s.time, next.zone)) ||
      (s.status === 'done' && (!s.result?.date || s.result.date > today)))) throw Error('invalid');
    const old = account.state;
    const archivedIds = new Set(old?.archive?.sessionIds || []);
    if (archivedIds.size) {
      next.sessions = next.sessions.filter(s => s.status === 'pending' || !archivedIds.has(s.id));
    }
    if (old?.archive) next.archive = old.archive;
    const positions = new Map(next.sessions.map((s, i) => [s.id, i]));
    if (positions.size !== next.sessions.length) throw Error('duplicate');
    for (const row of old?.sessions || []) {
      if (row.status !== 'done') continue;
      if (positions.has(row.id)) next.sessions[positions.get(row.id)] = row;
      else next.sessions.push(row);
    }
    // Preserve missed days even when their sessions move or disappear.
    const missed = new Set(account.missed || []);
    for (const s of old?.sessions || []) {
      if (old.courses[s.subject]?.status !== 'paused' && s.date < clock(now, old.zone).slice(0, 10) && ['pending','skipped'].includes(s.status)) missed.add(s.date);
    }
    account.missed = [...missed];
    next.missed = account.missed; account.state = next;
    account.op = req.op;
    account.version++;
  }
  if (req.token) {
    if (typeof req.token !== 'string' || req.token.length > 4096) throw Error('token');
    for (const [id, token] of Object.entries(account.devices)) {
      if (token === req.token) delete account.devices[id];
    }
    if (Object.keys(account.devices).length >= 5 && !account.devices[req.deviceId]) return 'limit';
    account.devices[req.deviceId] = req.token;
  }
  const state = account.state;
  if (!state) return req.restore ? 'expired' : 'ok';
  const today = clock(now, state.zone).slice(0, 10);
  const done = new Set([
    ...(state.archive?.doneDates || []),
    ...state.sessions.filter(s => s.status === 'done').map(s => s.result.date)
  ]);
  account.restores = account.restores.filter(r => !done.has(r.missed));
  state.restores = account.restores;
  if (req.restore && !account.restores.some(r => r.missed === req.restore)) {
    const broken = streak(state, today);
    if (broken.missed !== req.restore || !broken.previous || done.has(req.restore)) return 'expired';
    const at = utc(addDays(req.restore, 1), '00:00', state.zone);
    if (now < at || now >= at + 2 * day) return 'expired';
    if (account.restores.filter(r => now - r.at < 30 * day).length >= 2) return 'limit';
    account.restores.push({ missed: req.restore, date: today, at: now });
    account.version++;
  }
  return 'ok';
}

export function jobs(account, now) {
  const { state, version, devices, sent } = account;
  if (!state || !Object.keys(devices).length) return [];
  const result = [];
  const add = (at, key, sessionId, body) => {
    if (at < now - 600000 || quiet(state, at)) return;
    for (const device of Object.keys(devices)) {
      const id = key + ':' + device;
      if (!sent.includes(id)) result.push({ id, at, device, sessionId, body });
    }
  };
  const yesterday = addDays(clock(now, state.zone).slice(0, 10), -1);
  const nearest = new Map();
  for (const s of state.sessions) {
    const course = state.courses[s.subject];
    if (s.status !== 'pending' || course?.status !== 'active' || course.reminder == null) continue;
    if (s.date < yesterday || s.date > (nearest.get(s.subject) || '9999-12-31')) continue;
    const at = utc(s.date, s.time, state.zone) - course.reminder * 60000;
    const count = result.length;
    add(at, s.id + ':' + at, s.id, state.private ? 'Đến giờ ôn tập' : s.time + ' · ' + s.title);
    if (result.length > count) nearest.set(s.subject, s.date);
  }
  if (state.streakReminder) {
    const today = clock(now, state.zone).slice(0, 10);
    const broken = streak(state, today);
    const missed = broken.canRestore ? broken.missed : state.sessions.filter(s =>
      s.status === 'pending' && state.courses[s.subject]?.status === 'active' && s.date >= today).map(s => s.date).sort()[0];
    if (missed) add(utc(addDays(missed, 1), state.quietEnd || '06:30', state.zone),
      'restore:' + missed, '', 'Kiểm tra chuỗi lửa');
  }
  return result.sort((a, b) => a.at - b.at);
}
export const nextDue = (a, now) => jobs(a, now)[0]?.at ?? Number.MAX_SAFE_INTEGER;
export const silent = quiet;

