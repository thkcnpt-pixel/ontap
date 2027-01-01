/* ==========================================================================
   js/core/storage.js — Tầng lưu trữ localStorage an toàn & tách theo UID
   - Tránh lặp lại try/catch JSON.parse ở 12 file service.
   - Hỗ trợ `scopedKey(prefix, uid)` và `clearSessionCachesOnLogout()` để
     tuyệt đối không rò rỉ dữ liệu lớp/điểm khi đổi tài khoản trên máy tính
     dùng chung ở phòng tin học trường học.
   Dev by Thkc
   ========================================================================== */

/**
 * Đọc và parse JSON an toàn từ localStorage.
 * @template T
 * @param {string} key
 * @param {T} fallback
 * @returns {T}
 */
export function readJson(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null || raw === '') return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Ghi JSON an toàn vào localStorage.
 * Khi gặp `QuotaExceededError`, tự dọn cache không thiết yếu rồi thử lại 1 lần.
 * @param {string} key
 * @param {any} value
 * @returns {boolean}
 */
export function writeJson(key, value) {
  const serialized = JSON.stringify(value);
  try {
    localStorage.setItem(key, serialized);
    return true;
  } catch (err) {
    if (err?.name === 'QuotaExceededError' || err?.code === 22 || err?.code === 1014) {
      try {
        const evictPrefixes = ['thkc_explain_cache_', 'thkc_lms_submissions_cache', 'thkc_lms_assignments_cache', 'thkc_lms_classes_cache'];
        const toDelete = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && k !== key && evictPrefixes.some((p) => k.startsWith(p))) {
            toDelete.push(k);
          }
        }
        toDelete.forEach((k) => localStorage.removeItem(k));
        localStorage.setItem(key, serialized);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

/**
 * Xóa 1 khóa khỏi localStorage.
 * @param {string} key
 */
export function removeKey(key) {
  try {
    localStorage.removeItem(key);
  } catch { /* ignore */ }
}

/**
 * Tạo khóa lưu trữ gắn theo UID người dùng (ngăn trộn dữ liệu giữa các tài khoản).
 * @param {string} prefix
 * @param {string|null|undefined} uid
 */
export function scopedKey(prefix, uid) {
  const safeUid = String(uid || 'anon').trim() || 'anon';
  return `${prefix}_${safeUid}`;
}

/**
 * Các tiền tố cache gắn với phiên đăng nhập của người dùng (cần xóa khi đăng xuất).
 * Giữ lại: theme (`thkc_theme`), proxy URL (`thkc_ai_proxy_url`), giải thích câu hỏi chung
 * (`thkc_explain_cache_*`) và manifest ngân hàng (`thkc_overlay_manifest_v1`).
 */
const SESSION_CACHE_PREFIXES = Object.freeze([
  'thkc_lms_classes_cache',
  'thkc_lms_assignments_cache',
  'thkc_lms_submissions_cache',
  'thkc_candidate_questions_v1',
  'thkc_teacher_custom_exams_v1',
  'thkc_question_reports_v1',
  'thkc_role_',
  'thkc_teacher_req_',
  'thkc_quiz_draft_v1_',
  'thkc_attempt_ai_report_',
  'thkc_ai_model_',
  'thkc_mlp_weights_',
  'thkc_gemini_api_key',
  'thkc_settings_',
  'thkc_progress_',
  'thkc_srs_notebook_v1_',
]);

/**
 * Dọn sạch toàn bộ cache chứa dữ liệu cá nhân/lớp học khi người dùng đăng xuất.
 * An toàn cho máy tính dùng chung ở trường học (không ảnh hưởng hàng đợi offline
 * `thkc_offline_queue_*` của các bài chưa kịp đồng bộ).
 */
export function clearSessionCachesOnLogout() {
  try {
    const keysToDelete = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (SESSION_CACHE_PREFIXES.some((prefix) => k === prefix || k.startsWith(prefix))) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

/* ==========================================================================
   TRẠNG THÁI GIAO DIỆN CỤC BỘ THEO MÀN & TÀI KHOẢN (CH-05)
   - Lưu tách biệt theo UID (`thkc_ui_state_v1_<uid>`), tuyệt đối không dùng
     chung giữa các tài khoản và không lưu/can thiệp màn Làm bài (`quiz`).
   ========================================================================== */

const VIEW_STATE_PREFIX = 'thkc_ui_state_v1';
const HOME_TABS = new Set(['classroom', 'practice', 'progress']);
const TEACHER_TABS = new Set([
  'classes',
  'blueprint',
  'ingest',
  'assignments',
  'analytics',
  'admin-teachers',
  'print-studio',
  'teaching',
]);

export const ALLOWED_PERSIST_SCREENS = Object.freeze(['home', 'ai', 'teacher']);

/** Tạo bản trạng thái giao diện mặc định sạch. */
export function createDefaultViewState() {
  return {
    v: 1,
    updatedAt: 0,
    lastScreen: null,
    scroll: {},
    home: {
      tab: 'classroom',
      wizardStep: 1,
      subjectId: null,
      topicId: null,
      topicName: null,
      levelId: null,
      levelName: null,
      parts: [1, 2, 3],
      step2BySubject: {},
    },
    ai: {
      radarSubject: null,
    },
    teacher: {
      tab: 'classes',
      assignedClassFilter: 'all',
      assignedSearch: '',
      analyticsViewMode: 'exam',
      analyticsExamId: null,
      analyticsClassFilter: 'all',
      analyticsScoreMode: 'latest',
      analyticsSearch: '',
      analyticsFilter: 'all',
      analyticsSort: 'score_desc',
      analyticsGradebookClassId: null,
      analyticsClassScoreMode: 'first',
    },
  };
}

function cleanStr(val, maxLen = 80) {
  if (typeof val !== 'string') return '';
  return val.slice(0, maxLen);
}

function cleanId(val, maxLen = 80) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed || null;
}

/** Chuẩn hóa & giới hạn kích thước dữ liệu view-state đọc từ localStorage. */
export function sanitizeViewState(raw) {
  const base = createDefaultViewState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

  if (ALLOWED_PERSIST_SCREENS.includes(raw.lastScreen)) {
    base.lastScreen = raw.lastScreen;
  }
  base.updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Math.max(0, Math.floor(Number(raw.updatedAt))) : 0;

  if (raw.scroll && typeof raw.scroll === 'object' && !Array.isArray(raw.scroll)) {
    let count = 0;
    for (const [k, v] of Object.entries(raw.scroll)) {
      if (count >= 40) break;
      if (typeof k !== 'string' || !k || k.length > 80) continue;
      if (k === 'quiz' || k.startsWith('quiz:')) continue;
      const y = Number(v);
      if (Number.isFinite(y) && y >= 0 && y <= 200000) {
        base.scroll[k] = Math.round(y);
        count += 1;
      }
    }
  }

  if (raw.home && typeof raw.home === 'object') {
    if (HOME_TABS.has(raw.home.tab)) base.home.tab = raw.home.tab;
    const step = Number(raw.home.wizardStep);
    base.home.wizardStep = step === 2 || step === 3 ? step : 1;
    base.home.subjectId = cleanId(raw.home.subjectId, 40);
    base.home.topicId = cleanId(raw.home.topicId, 80);
    base.home.topicName = cleanId(raw.home.topicName, 120);
    base.home.levelId = cleanId(raw.home.levelId, 24);
    base.home.levelName = cleanId(raw.home.levelName, 60);
    if (Array.isArray(raw.home.parts)) {
      const parts = [...new Set(raw.home.parts.map(Number).filter((p) => p === 1 || p === 2 || p === 3))].sort();
      if (parts.length > 0) base.home.parts = parts;
    }
    if (raw.home.step2BySubject && typeof raw.home.step2BySubject === 'object' && !Array.isArray(raw.home.step2BySubject)) {
      let subjCount = 0;
      for (const [subjId, entry] of Object.entries(raw.home.step2BySubject)) {
        if (subjCount >= 20) break;
        const cleanSubj = cleanId(subjId, 40);
        if (!cleanSubj || !entry || typeof entry !== 'object') continue;
        const nextEntry = {
          search: cleanStr(entry.search, 80),
        };
        if (Array.isArray(entry.openTopics)) {
          nextEntry.openTopics = [...new Set(
            entry.openTopics
              .map((t) => cleanId(t, 80))
              .filter(Boolean)
          )].slice(0, 60);
        }
        base.home.step2BySubject[cleanSubj] = nextEntry;
        subjCount += 1;
      }
    }
  }

  if (raw.ai && typeof raw.ai === 'object') {
    base.ai.radarSubject = cleanId(raw.ai.radarSubject, 40);
  }

  if (raw.teacher && typeof raw.teacher === 'object') {
    if (TEACHER_TABS.has(raw.teacher.tab)) base.teacher.tab = raw.teacher.tab;
    base.teacher.assignedClassFilter = cleanId(raw.teacher.assignedClassFilter, 80) || 'all';
    base.teacher.assignedSearch = cleanStr(raw.teacher.assignedSearch, 80);
    base.teacher.analyticsViewMode = raw.teacher.analyticsViewMode === 'class' ? 'class' : 'exam';
    base.teacher.analyticsExamId = cleanId(raw.teacher.analyticsExamId, 80);
    base.teacher.analyticsClassFilter = cleanId(raw.teacher.analyticsClassFilter, 80) || 'all';
    if (['latest', 'first', 'best'].includes(raw.teacher.analyticsScoreMode)) {
      base.teacher.analyticsScoreMode = raw.teacher.analyticsScoreMode;
    }
    base.teacher.analyticsSearch = cleanStr(raw.teacher.analyticsSearch, 80);
    base.teacher.analyticsFilter = cleanId(raw.teacher.analyticsFilter, 40) || 'all';
    base.teacher.analyticsSort = cleanId(raw.teacher.analyticsSort, 40) || 'score_desc';
    base.teacher.analyticsGradebookClassId = cleanId(raw.teacher.analyticsGradebookClassId, 80);
    if (['latest', 'first', 'best'].includes(raw.teacher.analyticsClassScoreMode)) {
      base.teacher.analyticsClassScoreMode = raw.teacher.analyticsClassScoreMode;
    }
  }

  return base;
}

function getViewStateKey(uid) {
  const safeUid = typeof uid === 'string' ? uid.trim() : '';
  if (!safeUid || safeUid === 'anon') return null;
  return scopedKey(VIEW_STATE_PREFIX, safeUid);
}

/** Đọc trạng thái giao diện của 1 tài khoản (trả về null nếu chưa có UID hợp lệ). */
export function readViewState(uid) {
  const k = getViewStateKey(uid);
  if (!k) return null;
  const raw = readJson(k, null);
  return raw ? sanitizeViewState(raw) : createDefaultViewState();
}

/** Ghi toàn bộ trạng thái giao diện đã chuẩn hóa của 1 tài khoản. */
export function writeViewState(uid, nextState) {
  const k = getViewStateKey(uid);
  if (!k) return false;
  const clean = sanitizeViewState(nextState);
  clean.updatedAt = Date.now();
  return writeJson(k, clean);
}

/** Cập nhật cục bộ trạng thái giao diện theo UID (trả về bản sau cập nhật hoặc null). */
export function patchViewState(uid, updater) {
  const k = getViewStateKey(uid);
  if (!k || typeof updater !== 'function') return null;
  const current = readViewState(uid) || createDefaultViewState();
  const draft = sanitizeViewState(current);
  const updated = updater(draft) || draft;
  const clean = sanitizeViewState(updated);
  clean.updatedAt = Date.now();
  writeJson(k, clean);
  return clean;
}

/** Lưu vị trí cuộn cho 1 khóa màn/tab (bỏ qua hoàn toàn nếu thuộc màn `quiz`). */
export function saveScreenScroll(uid, viewKey, scrollY) {
  if (!viewKey || typeof viewKey !== 'string') return false;
  if (viewKey === 'quiz' || viewKey.startsWith('quiz:')) return false;
  const y = Math.max(0, Math.round(Number(scrollY) || 0));
  return Boolean(patchViewState(uid, (vs) => {
    vs.scroll[viewKey] = y;
    return vs;
  }));
}

/** Đọc vị trí cuộn đã lưu của 1 khóa màn/tab (0 nếu chưa lưu hoặc là `quiz`). */
export function getScreenScroll(uid, viewKey) {
  if (!viewKey || typeof viewKey !== 'string') return 0;
  if (viewKey === 'quiz' || viewKey.startsWith('quiz:')) return 0;
  const vs = readViewState(uid);
  const y = Number(vs?.scroll?.[viewKey]);
  return Number.isFinite(y) && y > 0 ? y : 0;
}
