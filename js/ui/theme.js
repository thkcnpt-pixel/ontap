/* ==========================================================================
   js/ui/theme.js — Chuyển đổi giao diện Sáng (Paper Study) / Tối (Midnight Study)
   Lưu lựa chọn vào localStorage và đồng bộ <meta name="theme-color">.
   Dev by Thkc
   ========================================================================== */

const THEME_STORAGE_KEY = 'thkc_theme';
const THEME_COLORS = {
  dark: '#131722',
  light: '#f4f6fb',
};

export function getCurrentTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'light' ? 'light' : 'dark';
}

export function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', THEME_COLORS[next]);

  const metaScheme = document.querySelector('meta[name="color-scheme"]');
  if (metaScheme) metaScheme.setAttribute('content', next);

  document.querySelectorAll('[data-action="toggle-theme"]').forEach((btn) => {
    const isLight = next === 'light';
    btn.textContent = isLight ? '🌙' : '☀️';
    btn.setAttribute('aria-label', isLight ? 'Chuyển sang giao diện Tối' : 'Chuyển sang giao diện Sáng');
    btn.setAttribute('title', isLight ? 'Chuyển sang giao diện Tối (Midnight Study)' : 'Chuyển sang giao diện Sáng (Paper Study)');
  });

  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Bỏ qua nếu trình duyệt chặn storage
  }
}

export function initThemeToggle() {
  let saved = 'dark';
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') {
      saved = stored;
    }
  } catch {
    // ignore
  }

  applyTheme(saved);

  document.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('[data-action="toggle-theme"]');
    if (!btn) return;
    const next = getCurrentTheme() === 'light' ? 'dark' : 'light';
    applyTheme(next);
  });
}
