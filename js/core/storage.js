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
