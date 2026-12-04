/* ==========================================================================
   js/ui/theme.js — Chuyển đổi giao diện Sáng (Paper Study) / Tối (Midnight Study)
   Lưu lựa chọn vào localStorage và đồng bộ <meta name="theme-color">.
   Dev by Thkc
   ========================================================================== */

const THEME_STORAGE_KEY = 'thkc_theme';
const THEME_COLORS = {
  dark: '#09090b',
  light: '#f8fafc',
};

const SUN_ICON_SVG =
  '<svg class="ui-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<circle cx="12" cy="12" r="4"/>' +
  '<path d="M12 2v2"/><path d="M12 20v2"/>' +
  '<path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/>' +
  '<path d="M2 12h2"/><path d="M20 12h2"/>' +
  '<path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>' +
  '</svg>';

const MOON_ICON_SVG =
  '<svg class="ui-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>' +
  '</svg>';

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
    btn.innerHTML = isLight ? MOON_ICON_SVG : SUN_ICON_SVG;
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
