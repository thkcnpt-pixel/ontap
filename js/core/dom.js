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
 * Render công thức toán KaTeX ngay lập tức cho 1 phần tử DOM (idempotent trừ khi `force: true`).
 * @param {HTMLElement|null} el
 * @param {{force?: boolean, _retry?: number}} [opts]
 */
export function renderMathNow(el, { force = false, _retry = 0 } = {}) {
  if (!el) return;
  if (force && el.dataset) delete el.dataset.mathRendered;
  if (el.dataset?.mathRendered === '1') return;
  if (typeof window.renderMathInElement !== 'function') {
    if (typeof document !== 'undefined' && document.readyState === 'complete') {
      if (_retry < 8) {
        setTimeout(() => renderMathNow(el, { force, _retry: _retry + 1 }), 250);
      }
    } else {
      window.addEventListener('load', () => renderMathNow(el, { force }), { once: true });
    }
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

/**
 * Render văn bản chứa markdown `**in đậm**` kèm công thức KaTeX an toàn XSS 100% (0 dùng innerHTML).
 * Tự bảo vệ các khối `$$...$$`, `$...$`, `\[...\]`, `\(...\)` khỏi bị cắt bởi parser markdown.
 * @param {HTMLElement|null} el
 * @param {string} rawText
 */
export function renderSafeRichText(el, rawText) {
  if (!el) return;
  const text = String(rawText ?? '');
  if (el.dataset) delete el.dataset.mathRendered;
  if (!text.includes('**')) {
    el.textContent = text;
    return;
  }

  const frag = document.createDocumentFragment();
  const mathTokenRe = /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?:\\.|[^$\n\\])+?\$)/g;
  const boldRe = /\*\*([^*\n][^*\n]*?)\*\*/g;

  const appendPlainWithBold = (segment) => {
    let last = 0;
    let m;
    boldRe.lastIndex = 0;
    while ((m = boldRe.exec(segment)) !== null) {
      if (m.index > last) {
        frag.appendChild(document.createTextNode(segment.slice(last, m.index)));
      }
      const strong = document.createElement('strong');
      strong.textContent = m[1];
      frag.appendChild(strong);
      last = m.index + m[0].length;
    }
    if (last < segment.length) {
      frag.appendChild(document.createTextNode(segment.slice(last)));
    }
  };

  let cursor = 0;
  let mm;
  while ((mm = mathTokenRe.exec(text)) !== null) {
    if (mm.index > cursor) {
      appendPlainWithBold(text.slice(cursor, mm.index));
    }
    frag.appendChild(document.createTextNode(mm[0]));
    cursor = mm.index + mm[0].length;
  }
  if (cursor < text.length) {
    appendPlainWithBold(text.slice(cursor));
  }

  el.replaceChildren(frag);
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
