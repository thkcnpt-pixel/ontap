/* ==========================================================================
   js/core/dom.js — Tiện ích DOM & Lazy KaTeX dùng chung toàn ứng dụng
   - `escapeHtml`: chống XSS thống nhất (không viết lặp ở từng file UI).
   - `renderMathNow`: gọi KaTeX `renderMathInElement` an toàn cho 1 phần tử.
   - `observeMathContainer`: dùng `IntersectionObserver` (`rootMargin: 400px`)
     chỉ render KaTeX cho các thẻ câu hỏi khi sắp vào màn hình — giúp mở đề
     40–50 câu mượt 60fps ngay cả trên điện thoại yếu.
   Dev by Thkc
   ========================================================================== */

const KATEX_DELIMITERS = [
  { left: '$$', right: '$$', display: true },
  { left: '$', right: '$', display: false },
  { left: '\\(', right: '\\)', display: false },
  { left: '\\[', right: '\\]', display: true },
];

/**
 * Escape ký tự HTML đặc biệt để chèn chuỗi an toàn vào template.
 * @param {any} str
 * @returns {string}
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Render công thức toán KaTeX ngay lập tức cho 1 phần tử DOM (idempotent).
 * @param {HTMLElement|null} el
 */
export function renderMathNow(el) {
  if (!el || el.dataset?.mathRendered === '1') return;
  if (typeof window.renderMathInElement !== 'function') {
    window.addEventListener('load', () => renderMathNow(el), { once: true });
    return;
  }
  try {
    window.renderMathInElement(el, {
      delimiters: KATEX_DELIMITERS,
      throwOnError: false,
      strict: 'ignore',
    });
    if (el.dataset) el.dataset.mathRendered = '1';
  } catch { /* ignore KaTeX parse errors */ }
}

/** Observer dùng chung để lazy-render KaTeX khi thẻ câu hỏi tiến gần viewport */
let sharedMathObserver = null;

function getMathObserver() {
  if (sharedMathObserver) return sharedMathObserver;
  if (typeof IntersectionObserver === 'undefined') return null;
  sharedMathObserver = new IntersectionObserver(
    (entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const target = /** @type {HTMLElement} */ (entry.target);
        observer.unobserve(target);
        renderMathNow(target);
      }
    },
    { rootMargin: '400px 0px' }
  );
  return sharedMathObserver;
}

/**
 * Đăng ký lazy-render KaTeX cho 1 thẻ câu hỏi:
 * - Nếu trình duyệt hỗ trợ `IntersectionObserver` và không yêu cầu immediate -> chỉ render khi gần viewport.
 * - Ngược lại (hoặc với các câu đầu tiên đang hiển thị) -> render ngay lập tức.
 * @param {HTMLElement|null} el
 * @param {{immediate?: boolean}} [opts]
 */
export function scheduleMathRender(el, { immediate = false } = {}) {
  if (!el) return;
  if (immediate || typeof IntersectionObserver === 'undefined') {
    renderMathNow(el);
    return;
  }
  const obs = getMathObserver();
  if (!obs) {
    renderMathNow(el);
    return;
  }
  obs.observe(el);
}

/** Ngắt và giải phóng IntersectionObserver dùng chung khi rời màn hình làm bài. */
export function resetMathObserver() {
  if (sharedMathObserver) {
    sharedMathObserver.disconnect();
    sharedMathObserver = null;
  }
}

/**
 * Kiểm tra URL tài nguyên an toàn (chặn javascript:, vbscript:, data:text/html, data:image/svg+xml).
 * @param {string} url
 * @param {{allowDataImage?: boolean}} [opts]
 * @returns {boolean}
 */
export function isSafeResourceUrl(url, { allowDataImage = true } = {}) {
  const clean = String(url || '').trim();
  if (!clean) return false;
  if (/^(javascript|vbscript|file):/i.test(clean)) return false;
  if (/^data:/i.test(clean)) {
    if (!allowDataImage) return false;
    return /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(clean);
  }
  if (/^https?:\/\//i.test(clean)) return true;
  if (/^(\.\/|\.\.\/|[a-zA-Z0-9_\-/])/.test(clean) && !clean.includes('..//')) return true;
  return false;
}
