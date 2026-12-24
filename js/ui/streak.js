/* ==========================================================================
   js/ui/streak.js — Chuỗi lửa học tập hằng ngày kiểu Duolingo
   - Tính chung mọi bài làm hợp lệ trên web (answeredCount > 0) và Lộ trình 9+.
   - Hàm thuần computeStreakStats / applyStudyAttemptToStore chạy độc lập được trên Node ESM.
   - Đồng bộ đa thiết bị qua users/{uid}.progressSummary._streak (0 read mới).
   Dev by Thkc
   ========================================================================== */

const STREAK_STORAGE_PREFIX = 'thkc_streak_v1_';
const MAX_LOCAL_DAYS = 120;
const MAX_CLOUD_DAYS = 90;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEKDAY_LABELS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

/** @type {string|null} */
let activeUid = null;
/** @type {boolean} */
let uiBound = false;
/** @type {(() => void)|null} */
let onPracticeCallback = null;
/** @type {(() => void)|null} */
let onOpenLT9Callback = null;
/** @type {((msg: string, type?: string) => void)|null} */
let toastCallback = null;
/** @type {Set<string>} */
const cloudSyncInFlight = new Set();

/* --------------------------------------------------------------------------
   Hàm thuần xử lý ngày dương lịch địa phương & tính toán chuỗi lửa
   -------------------------------------------------------------------------- */

/**
 * Kiểm tra chuỗi ngày hợp lệ định dạng YYYY-MM-DD.
 * @param {unknown} str
 * @returns {str is string}
 */
export function isValidDayStr(str) {
  if (typeof str !== 'string') return false;
  const m = DAY_RE.exec(str);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/**
 * Chuyển Date / timestamp (ms) sang ngày dương lịch địa phương YYYY-MM-DD.
 * @param {Date|number|string} [input]
 * @returns {string}
 */
export function formatLocalDay(input = new Date()) {
  if (typeof input === 'string' && isValidDayStr(input)) return input;
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Cộng/trừ số ngày trên chuỗi YYYY-MM-DD (không lệch DST).
 * @param {string} dayStr
 * @param {number} delta
 * @returns {string}
 */
export function addDaysStr(dayStr, delta) {
  const m = DAY_RE.exec(dayStr);
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(delta || 0)));
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

/**
 * Nhãn thứ tiếng Việt rút gọn (T2..T7, CN).
 * @param {string} dayStr
 * @returns {string}
 */
export function weekdayShortLabel(dayStr) {
  const m = DAY_RE.exec(dayStr);
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return WEEKDAY_LABELS[dt.getUTCDay()] || '';
}

/**
 * Lọc ngày hợp lệ (<= maxDayStr nếu có), khử trùng, sắp xếp tăng dần và giữ tối đa maxDays ngày gần nhất.
 * @param {unknown} days
 * @param {number} [maxDays=MAX_LOCAL_DAYS]
 * @param {string} [maxDayStr='']
 * @returns {string[]}
 */
export function normalizeDaysList(days, maxDays = MAX_LOCAL_DAYS, maxDayStr = '') {
  if (!Array.isArray(days)) return [];
  const cap = isValidDayStr(maxDayStr) ? maxDayStr : '';
  const unique = new Set();
  for (const item of days) {
    if (!isValidDayStr(item)) continue;
    if (cap && item > cap) continue;
    unique.add(item);
  }
  const sorted = [...unique].sort((a, b) => a.localeCompare(b));
  return maxDays > 0 && sorted.length > maxDays ? sorted.slice(-maxDays) : sorted;
}

function hasAnyFutureDay(days, today) {
  if (!Array.isArray(days) || !isValidDayStr(today)) return false;
  return days.some((d) => isValidDayStr(d) && d > today);
}

/**
 * Kiểm tra bài nộp có thực sự làm ít nhất 1 câu (chặn nộp trắng 0 câu).
 * @param {{answeredCount?: number, total?: number, unanswered?: number}|null|undefined} attempt
 * @returns {boolean}
 */
export function isValidStudyAttempt(attempt) {
  if (!attempt || typeof attempt !== 'object') return false;
  if (attempt.answeredCount !== undefined && attempt.answeredCount !== null) {
    const ans = Number(attempt.answeredCount);
    if (!(ans > 0)) return false;
    if (attempt.total !== undefined && attempt.total !== null && !(Number(attempt.total) > 0)) {
      return false;
    }
    return true;
  }
  const total = Number(attempt.total) || 0;
  const unanswered = Number(attempt.unanswered ?? 0);
  return total > 0 && unanswered < total;
}

/**
 * Tính toàn bộ chỉ số chuỗi lửa từ danh sách ngày học.
 * @param {string[]} days
 * @param {number} [bestStored=0]
 * @param {string} [todayStr]
 */
export function computeStreakStats(days, bestStored = 0, todayStr = formatLocalDay()) {
  const today = isValidDayStr(todayStr) ? todayStr : formatLocalDay();
  const taintedByFuture = hasAnyFutureDay(days, today);
  const cleanDays = normalizeDaysList(days, MAX_LOCAL_DAYS, today);
  const daySet = new Set(cleanDays);

  let longestRun = 0;
  let run = 0;
  for (let i = 0; i < cleanDays.length; i += 1) {
    if (i > 0 && addDaysStr(cleanDays[i - 1], 1) === cleanDays[i]) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestRun) longestRun = run;
  }

  const yesterday = addDaysStr(today, -1);
  const studiedToday = daySet.has(today);
  const studiedYesterday = daySet.has(yesterday);

  let current = 0;
  /** @type {'lit'|'at-risk'|'zero'} */
  let state = 'zero';

  if (studiedToday) {
    state = 'lit';
    let cursor = today;
    while (daySet.has(cursor)) {
      current += 1;
      cursor = addDaysStr(cursor, -1);
    }
  } else if (studiedYesterday) {
    state = 'at-risk';
    let cursor = yesterday;
    while (daySet.has(cursor)) {
      current += 1;
      cursor = addDaysStr(cursor, -1);
    }
  }

  const safeStoredBest = taintedByFuture ? 0 : Math.max(0, Math.floor(Number(bestStored) || 0));
  const best = Math.max(0, safeStoredBest, longestRun, current);

  const week = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const d = addDaysStr(today, offset);
    week.push({
      date: d,
      label: weekdayShortLabel(d),
      done: daySet.has(d),
      isToday: d === today,
    });
  }

  let statusText = 'Làm 1 bài bất kỳ để thắp ngọn lửa đầu tiên!';
  if (state === 'lit') {
    statusText = 'Tuyệt vời! Bạn đã giữ lửa hôm nay.';
  } else if (state === 'at-risk') {
    statusText = `Hôm nay chưa làm bài — làm 1 bài để nâng chuỗi lên ${current + 1} ngày!`;
  }

  return {
    state,
    current,
    best,
    totalDays: cleanDays.length,
    studiedToday,
    studiedYesterday,
    today,
    days: cleanDays,
    week,
    statusText,
  };
}

/**
 * Hàm thuần áp dụng 1 bài nộp vào store chuỗi lửa (chặn bài nộp trắng & chống cộng trùng trong ngày).
 * @param {{days?: string[], best?: number, syncedDay?: string}|null|undefined} store
 * @param {{answeredCount?: number, total?: number, unanswered?: number, date?: string, timestamp?: number}} attempt
 * @param {string} [todayStr]
 */
export function applyStudyAttemptToStore(store, attempt, todayStr = formatLocalDay()) {
  const today = isValidDayStr(todayStr) ? todayStr : formatLocalDay();
  const storeHadFuture = hasAnyFutureDay(store?.days, today);
  const baseDays = normalizeDaysList(store?.days || [], MAX_LOCAL_DAYS, today);
  const baseBest = storeHadFuture ? 0 : Math.max(0, Math.floor(Number(store?.best) || 0));
  const rawSynced = typeof store?.syncedDay === 'string' && isValidDayStr(store.syncedDay) ? store.syncedDay : '';
  const syncedDay = rawSynced && (!today || rawSynced <= today) ? rawSynced : '';

  if (!isValidStudyAttempt(attempt)) {
    const stats = computeStreakStats(baseDays, baseBest, today);
    return {
      changed: storeHadFuture,
      justLitToday: false,
      store: { days: stats.days, best: stats.best, syncedDay },
      stats,
    };
  }

  let studyDay = '';
  if (attempt.date && isValidDayStr(attempt.date)) {
    studyDay = attempt.date;
  } else if (Number(attempt.timestamp) > 0) {
    studyDay = formatLocalDay(Number(attempt.timestamp));
  } else {
    studyDay = today;
  }

  if (!isValidDayStr(studyDay) || (today && studyDay > today)) {
    const stats = computeStreakStats(baseDays, baseBest, today);
    return {
      changed: storeHadFuture,
      justLitToday: false,
      store: { days: stats.days, best: stats.best, syncedDay },
      stats,
    };
  }

  const hadDayBefore = baseDays.includes(studyDay);
  const hadTodayBefore = baseDays.includes(today);
  const mergedDays = hadDayBefore ? baseDays : normalizeDaysList([...baseDays, studyDay], MAX_LOCAL_DAYS, today);
  const stats = computeStreakStats(mergedDays, baseBest, today);
  const nextStore = {
    days: stats.days,
    best: stats.best,
    syncedDay,
  };

  return {
    changed: storeHadFuture || !hadDayBefore || stats.best > baseBest,
    justLitToday: !hadTodayBefore && studyDay === today && stats.studiedToday,
    store: nextStore,
    stats,
  };
}

/**
 * Trích xuất các ngày đã hoàn thành từ state Lộ trình 9+ (sessions + archive.doneDates).
 * @param {any} lt9State
 * @returns {string[]}
 */
export function extractDaysFromLT9State(lt9State, todayStr = formatLocalDay()) {
  if (!lt9State || typeof lt9State !== 'object') return [];
  const today = isValidDayStr(todayStr) ? todayStr : formatLocalDay();
  const collected = [];
  if (Array.isArray(lt9State.archive?.doneDates)) {
    for (const d of lt9State.archive.doneDates) {
      if (isValidDayStr(d)) collected.push(d);
    }
  }
  if (Array.isArray(lt9State.sessions)) {
    for (const s of lt9State.sessions) {
      const res = s?.result;
      if (!res || !isValidDayStr(res.date)) continue;
      if (res.answered !== undefined && !(Number(res.answered) > 0)) continue;
      collected.push(res.date);
    }
  }
  return normalizeDaysList(collected, MAX_LOCAL_DAYS, today);
}

/* --------------------------------------------------------------------------
   Lưu trữ localStorage & Payload đồng bộ Firestore
   -------------------------------------------------------------------------- */

function hasLocalStorage() {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
}

/**
 * Đọc dữ liệu chuỗi lửa local của user.
 * @param {string} uid
 * @returns {{days: string[], best: number, syncedDay: string}}
 */
export function loadStreakStore(uid) {
  if (!uid || !hasLocalStorage()) {
    return { days: [], best: 0, syncedDay: '' };
  }
  try {
    const raw = localStorage.getItem(`${STREAK_STORAGE_PREFIX}${uid}`);
    if (!raw) return { days: [], best: 0, syncedDay: '' };
    const parsed = JSON.parse(raw);
    const today = formatLocalDay();
    const hadFuture = hasAnyFutureDay(parsed?.days, today);
    const days = normalizeDaysList(parsed?.days, MAX_LOCAL_DAYS, today);
    const rawBest = hadFuture ? 0 : Math.max(0, Math.floor(Number(parsed?.best) || 0));
    const stats = computeStreakStats(days, rawBest, today);
    const syncedDay = isValidDayStr(parsed?.syncedDay) && (!today || parsed.syncedDay <= today)
      ? parsed.syncedDay
      : '';
    return { days: stats.days, best: stats.best, syncedDay };
  } catch {
    return { days: [], best: 0, syncedDay: '' };
  }
}

function saveStreakStore(uid, store) {
  if (!uid || !hasLocalStorage()) return;
  try {
    const today = formatLocalDay();
    const hadFuture = hasAnyFutureDay(store?.days, today);
    const safeBest = hadFuture ? 0 : (store?.best || 0);
    const stats = computeStreakStats(store?.days || [], safeBest, today);
    const syncedDay = isValidDayStr(store?.syncedDay) && (!today || store.syncedDay <= today)
      ? store.syncedDay
      : '';
    const payload = {
      days: stats.days,
      best: stats.best,
      syncedDay,
    };
    localStorage.setItem(`${STREAK_STORAGE_PREFIX}${uid}`, JSON.stringify(payload));
  } catch { /* ignore storage quota */ }
}

/**
 * Trả về payload gọn cho `users/{uid}.progressSummary._streak` (không chứa trường `score`, không chứa ngày > hôm nay).
 * @param {string} uid
 * @returns {{days: string[], best: number}|null}
 */
export function getStreakCloudPayload(uid) {
  if (!uid) return null;
  const today = formatLocalDay();
  const store = loadStreakStore(uid);
  const stats = computeStreakStats(store.days, store.best, today);
  if (!stats.days.length && !(stats.best > 0)) return null;
  return {
    days: stats.days.slice(-MAX_CLOUD_DAYS),
    best: stats.best,
  };
}

/**
 * Đánh dấu đã đẩy `_streak` lên Firestore trong ngày hôm nay (chỉ khi payload/store thực sự chứa ngày hôm nay).
 * @param {string} uid
 * @param {string|string[]} [daysOrDayStr]
 */
export function markStreakCloudSynced(uid, daysOrDayStr = formatLocalDay()) {
  if (!uid) return;
  const today = formatLocalDay();
  if (!isValidDayStr(today)) return;
  if (Array.isArray(daysOrDayStr)) {
    if (!daysOrDayStr.includes(today)) return;
  } else if (daysOrDayStr !== today) {
    return;
  }
  const store = loadStreakStore(uid);
  if (!store.days.includes(today) || store.syncedDay === today) return;
  store.syncedDay = today;
  saveStreakStore(uid, store);
}

/**
 * Gộp thêm danh sách ngày học & kỷ lục từ các nguồn lịch sử / đồng bộ.
 * @param {string} uid
 * @param {string[]} [days]
 * @param {number} [bestHint=0]
 * @param {{syncedDayHint?: string}} [opts]
 */
export function ingestStreakDays(uid, days = [], bestHint = 0, opts = {}) {
  if (!uid) return null;
  const today = formatLocalDay();
  const prev = loadStreakStore(uid);
  const incomingHasFuture = hasAnyFutureDay(days, today);
  const safeBestHint = incomingHasFuture ? 0 : Math.max(0, Math.floor(Number(bestHint) || 0));
  const mergedDays = normalizeDaysList([...prev.days, ...(Array.isArray(days) ? days : [])], MAX_LOCAL_DAYS, today);
  const stats = computeStreakStats(mergedDays, Math.max(prev.best, safeBestHint), today);
  const hintSynced = isValidDayStr(opts.syncedDayHint) && opts.syncedDayHint === today && stats.days.includes(today)
    ? today
    : prev.syncedDay;
  saveStreakStore(uid, { days: stats.days, best: stats.best, syncedDay: hintSynced });
  if (uid === activeUid) renderStreakUI(stats);
  return stats;
}

/**
 * Gộp dữ liệu từ `users/{uid}.progressSummary` (cả `_streak` và các mục điểm chuyên đề).
 * @param {string} uid
 * @param {Record<string, any>|null|undefined} summaryObj
 */
export function ingestProgressSummaryForStreak(uid, summaryObj) {
  if (!uid || !summaryObj || typeof summaryObj !== 'object') return null;
  const days = [];
  let bestHint = 0;
  let syncedDayHint = '';
  const today = formatLocalDay();

  const remoteStreak = summaryObj._streak;
  if (remoteStreak && typeof remoteStreak === 'object') {
    const remoteHasFuture = hasAnyFutureDay(remoteStreak.days, today);
    if (Array.isArray(remoteStreak.days)) {
      for (const d of remoteStreak.days) {
        if (isValidDayStr(d) && (!today || d <= today)) days.push(d);
      }
      if (remoteStreak.days.includes(today)) syncedDayHint = today;
    }
    if (!remoteHasFuture && Number(remoteStreak.best) > 0) {
      bestHint = Math.max(bestHint, Math.floor(Number(remoteStreak.best)));
    }
  }

  for (const [k, v] of Object.entries(summaryObj)) {
    if (k === '_streak' || !v || typeof v !== 'object') continue;
    if (typeof v.score === 'number' && Number(v.total) > 0 && Number(v.createdAt) > 0) {
      if (v.answered !== undefined && !(Number(v.answered) > 0)) continue;
      if (v.unanswered !== undefined && Number(v.unanswered) >= Number(v.total)) continue;
      const d = formatLocalDay(Number(v.createdAt));
      if (d && (!today || d <= today)) days.push(d);
    }
  }

  return ingestStreakDays(uid, days, bestHint, { syncedDayHint });
}

/**
 * Đồng bộ ngày hoàn thành từ Lộ trình 9+ sang chuỗi lửa chung.
 * @param {string} uid
 * @param {any} lt9State
 */
export function syncStreakFromLT9(uid, lt9State) {
  if (!uid) return null;
  const lt9Days = extractDaysFromLT9State(lt9State);
  if (!lt9Days.length) return null;
  return ingestStreakDays(uid, lt9Days, 0);
}

function collectLocalSnapshotDays(uid) {
  if (!uid || !hasLocalStorage()) return [];
  const today = formatLocalDay();
  const days = [];
  const keys = [`thkc_attempt_snapshots_v1_${uid}`, `thkc_attempt_snapshots_${uid}`];
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') continue;
      for (const snap of Object.values(obj)) {
        if (!snap || typeof snap !== 'object') continue;
        const total = Number(snap.total) || 0;
        const unanswered = Number(snap.unanswered ?? 0);
        const createdAt = Number(snap.createdAt) || 0;
        if (total > 0 && unanswered < total && createdAt > 0) {
          const d = formatLocalDay(createdAt);
          if (d && (!today || d <= today)) days.push(d);
        }
      }
    } catch { /* ignore */ }
  }
  return days;
}

function collectLocalLT9Days(uid) {
  if (!uid || !hasLocalStorage()) return [];
  try {
    const raw = localStorage.getItem(`lt9:sync:${uid}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const today = formatLocalDay();
    return normalizeDaysList([
      ...extractDaysFromLT9State(parsed?.state, today),
      ...extractDaysFromLT9State(parsed?.cached, today),
    ], MAX_LOCAL_DAYS, today);
  } catch {
    return [];
  }
}

/**
 * Khởi tạo & hợp nhất dữ liệu chuỗi lửa cho tài khoản vừa đăng nhập.
 * @param {string} uid
 * @param {{progressSummary?: Record<string, any>|null}} [opts]
 */
export function hydrateStreak(uid, { progressSummary = null } = {}) {
  if (!uid) {
    resetStreakUI();
    return null;
  }
  activeUid = uid;
  const snapshotDays = collectLocalSnapshotDays(uid);
  const lt9Days = collectLocalLT9Days(uid);
  if (snapshotDays.length || lt9Days.length) {
    ingestStreakDays(uid, [...snapshotDays, ...lt9Days], 0);
  }
  if (progressSummary && typeof progressSummary === 'object') {
    ingestProgressSummaryForStreak(uid, progressSummary);
  }
  const store = loadStreakStore(uid);
  const stats = computeStreakStats(store.days, store.best);
  saveStreakStore(uid, { ...store, days: stats.days, best: stats.best });
  renderStreakUI(stats);
  return stats;
}

/**
 * Đồng bộ nhẹ `_streak` lên `users/{uid}` tối đa 1 lượt/ngày cho luồng không gọi `saveResult`
 * (đề GV ẩn điểm `deferredGrading` hoặc hoàn thành buổi Lộ trình 9+).
 * @param {string} uid
 * @param {string} today
 */
async function syncStreakCloudLight(uid, today) {
  if (!uid || !isValidDayStr(today)) return;
  const store = loadStreakStore(uid);
  if (store.syncedDay === today) return;
  const payload = getStreakCloudPayload(uid);
  if (!payload) return;

  const lockKey = `${uid}:${today}`;
  if (cloudSyncInFlight.has(lockKey)) return;
  cloudSyncInFlight.add(lockKey);

  try {
    const offlineMod = await import('../services/offline.service.js');
    if (!offlineMod.isOnline()) return;
    const fbMod = await import('../core/firebase.js');
    await offlineMod.withTimeout(
      fbMod.setDoc(
        fbMod.doc(fbMod.db, fbMod.COLLECTIONS.USERS, uid),
        {
          progressSummary: { _streak: payload },
          progressUpdatedAt: fbMod.serverTimestamp(),
        },
        { merge: true }
      ),
      6000,
      'Đồng bộ chuỗi lửa'
    );
    markStreakCloudSynced(uid, today);
  } catch {
    /* an toàn bỏ qua khi rớt mạng — dữ liệu đã an toàn ở localStorage */
  } finally {
    cloudSyncInFlight.delete(lockKey);
  }
}

/**
 * Ghi nhận 1 hoạt động làm bài hợp lệ vào chuỗi lửa.
 * @param {string} uid
 * @param {{answeredCount?: number, total?: number, unanswered?: number, date?: string, timestamp?: number, syncCloud?: boolean, toast?: boolean}} [opts]
 */
export function recordStudyActivity(uid, opts = {}) {
  const today = formatLocalDay();
  if (!uid) {
    return {
      changed: false,
      justLitToday: false,
      stats: computeStreakStats([], 0, today),
    };
  }

  const prev = loadStreakStore(uid);
  const outcome = applyStudyAttemptToStore(prev, opts, today);
  if (!outcome.changed && !outcome.justLitToday) {
    if (opts.syncCloud && isValidStudyAttempt(opts) && outcome.stats.studiedToday && prev.syncedDay !== today) {
      syncStreakCloudLight(uid, today);
    }
    return {
      changed: false,
      justLitToday: false,
      stats: outcome.stats,
    };
  }

  saveStreakStore(uid, outcome.store);
  if (!activeUid) activeUid = uid;
  if (uid === activeUid) {
    renderStreakUI(outcome.stats, { pulse: outcome.justLitToday });
    if (outcome.justLitToday && opts.toast && typeof toastCallback === 'function') {
      toastCallback(`🔥 Chuỗi lửa ${outcome.stats.current} ngày! Bạn đã giữ lửa hôm nay.`, 'success');
    }
  }

  if (opts.syncCloud && outcome.store.syncedDay !== today) {
    syncStreakCloudLight(uid, today);
  }

  return {
    changed: outcome.changed,
    justLitToday: outcome.justLitToday,
    stats: outcome.stats,
  };
}

/* --------------------------------------------------------------------------
   Giao diện Huy hiệu Topbar (#streak-btn) & Hộp thoại Duolingo (#streak-dialog)
   -------------------------------------------------------------------------- */

function escHtml(val) {
  return String(val ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function flameSvgMarkup(cls = 'streak-flame-svg', size = 18) {
  return `<svg class="${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">
    <path class="streak-flame-svg__outer" d="M12.4 2.1c.4 3.2-1.1 5.4-3.1 7.1-1.9 1.6-3.3 3.4-3.3 6.2 0 3.7 2.8 6.6 6.5 6.6 3.9 0 6.5-2.9 6.5-6.8 0-3.3-1.8-5.9-3.9-7.9-.3 1.5-1.1 2.5-2.2 3 .8-2.4.9-5.3-.5-8.2Z"/>
    <path class="streak-flame-svg__inner" d="M12.3 11.6c.2 1.6-.6 2.7-1.6 3.6-.9.8-1.5 1.7-1.5 3 0 1.8 1.3 3.1 3.1 3.1 1.9 0 3.1-1.4 3.1-3.2 0-1.9-1.1-3.4-3.1-6.5Z"/>
  </svg>`;
}

function renderStreakUI(stats, { pulse = false } = {}) {
  if (typeof document === 'undefined') return;
  const btn = document.getElementById('streak-btn');
  const countEl = document.getElementById('streak-count');
  if (btn) {
    btn.dataset.streak = stats.state;
    const dot = btn.querySelector('.streak-pill__dot');
    if (dot) dot.hidden = stats.state !== 'at-risk';
    const aria = stats.state === 'lit'
      ? `Chuỗi lửa ${stats.current} ngày · Đã học hôm nay`
      : stats.state === 'at-risk'
        ? `Chuỗi lửa ${stats.current} ngày · Chưa học hôm nay`
        : 'Chuỗi lửa 0 ngày';
    btn.setAttribute('aria-label', aria);
    btn.title = aria;
    if (pulse) {
      btn.classList.remove('is-just-lit');
      void btn.offsetWidth;
      btn.classList.add('is-just-lit');
    }
  }
  if (countEl) {
    countEl.textContent = String(stats.current);
  }

  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('streak-dialog'));
  if (dialog?.open) {
    renderStreakDialogBody(dialog, stats);
  }
}

function renderStreakDialogBody(dialog, stats) {
  const lt9Btn = document.getElementById('lt9-open');
  const showLT9Action = Boolean(lt9Btn && !lt9Btn.hidden);

  const weekHtml = stats.week.map((item) => {
    const cls = [
      'streak-day',
      item.done ? 'is-done' : '',
      item.isToday ? 'is-today' : '',
    ].filter(Boolean).join(' ');
    const mark = item.done
      ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>'
      : '<span class="streak-day__empty-dot" aria-hidden="true"></span>';
    return `<div class="${cls}" title="${escHtml(item.date)}">
      <span class="streak-day__label">${escHtml(item.label)}</span>
      <span class="streak-day__circle">${mark}</span>
    </div>`;
  }).join('');

  dialog.dataset.streak = stats.state;
  dialog.innerHTML = `<div class="streak-dialog__sheet">
    <div class="streak-dialog__head">
      <h2 class="streak-dialog__title">Chuỗi lửa học tập</h2>
      <button type="button" class="icon-btn icon-btn--sm streak-dialog__close" data-streak-action="close" aria-label="Đóng hộp thoại chuỗi lửa">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
    <div class="streak-dialog__hero" data-streak="${escHtml(stats.state)}">
      <div class="streak-dialog__flame-wrap">${flameSvgMarkup('streak-flame-svg streak-flame-svg--hero', 60)}</div>
      <div class="streak-dialog__hero-copy">
        <div class="streak-dialog__big-count"><span>${stats.current}</span> <small>ngày chuỗi lửa</small></div>
        <p class="streak-dialog__status">${escHtml(stats.statusText)}</p>
      </div>
    </div>
    <div class="streak-dialog__stats">
      <div class="streak-stat-card">
        <span class="streak-stat-card__label">Kỷ lục cao nhất</span>
        <strong class="streak-stat-card__value">${stats.best} ngày</strong>
      </div>
      <div class="streak-stat-card">
        <span class="streak-stat-card__label">Tổng ngày học gần đây</span>
        <strong class="streak-stat-card__value">${stats.totalDays} ngày</strong>
      </div>
    </div>
    <div class="streak-dialog__week-block">
      <div class="streak-dialog__week-head">
        <span>7 ngày gần nhất</span>
        <small>${stats.studiedToday ? 'Hôm nay đã giữ lửa' : 'Hoàn thành 1 bài để thắp lửa'}</small>
      </div>
      <div class="streak-week" role="list" aria-label="7 ngày học gần nhất">${weekHtml}</div>
    </div>
    <div class="streak-dialog__actions">
      <button type="button" class="btn btn--primary streak-dialog__cta" data-streak-action="practice">Tự luyện ngay</button>
      ${showLT9Action ? '<button type="button" class="btn btn--ghost streak-dialog__lt9" data-streak-action="lt9">Mở Lộ trình 9+</button>' : ''}
    </div>
  </div>`;
}

/** Mở hộp thoại chi tiết Chuỗi lửa Duolingo. */
export function openStreakDialog() {
  if (typeof document === 'undefined') return;
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('streak-dialog'));
  if (!dialog) return;
  const store = activeUid ? loadStreakStore(activeUid) : { days: [], best: 0 };
  const stats = computeStreakStats(store.days, store.best);
  renderStreakUI(stats);
  renderStreakDialogBody(dialog, stats);
  if (!dialog.open) {
    dialog.showModal();
  }
}

/** Đóng hộp thoại Chuỗi lửa nếu đang mở. */
export function closeStreakDialog() {
  if (typeof document === 'undefined') return;
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('streak-dialog'));
  if (dialog?.open) dialog.close();
}

/** Đưa giao diện chuỗi lửa về 0 và đóng dialog khi đăng xuất / đổi phiên. */
export function resetStreakUI() {
  activeUid = null;
  closeStreakDialog();
  if (typeof document === 'undefined') return;
  const btn = document.getElementById('streak-btn');
  if (btn) btn.classList.remove('is-just-lit');
  renderStreakUI(computeStreakStats([], 0));
}

/**
 * Khởi tạo sự kiện click cho `#streak-btn` và `<dialog id="streak-dialog">`.
 * @param {{onPractice?: () => void, onOpenLT9?: () => void, showToast?: (msg: string, type?: string) => void}} [opts]
 */
export function initStreakUI(opts = {}) {
  if (opts.onPractice) onPracticeCallback = opts.onPractice;
  if (opts.onOpenLT9) onOpenLT9Callback = opts.onOpenLT9;
  if (opts.showToast) toastCallback = opts.showToast;
  if (uiBound || typeof document === 'undefined') return;
  uiBound = true;

  const btn = document.getElementById('streak-btn');
  btn?.addEventListener('click', () => {
    openStreakDialog();
  });

  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('streak-dialog'));
  if (!dialog) return;

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      dialog.close();
      return;
    }
    const actionBtn = /** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-streak-action]');
    if (!actionBtn) return;
    const action = actionBtn.dataset.streakAction;
    if (action === 'close') {
      dialog.close();
    } else if (action === 'practice') {
      dialog.close();
      onPracticeCallback?.();
    } else if (action === 'lt9') {
      dialog.close();
      if (onOpenLT9Callback) {
        onOpenLT9Callback();
      } else {
        const lt9Btn = document.getElementById('lt9-open');
        if (lt9Btn && !lt9Btn.hidden) lt9Btn.click();
      }
    }
  });
}
