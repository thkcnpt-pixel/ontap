# Design System Master: Ôn Tập Trắc Nghiệm THPT (`ontap`)

> **Brand & Author:** Dev by Thkc  
> **Source of Truth:** Global UI/UX rules for all 4 web entry points (`index.html`, `teacher_studio.html`, `geogebra.html`, `system_handbook.html`)  
> **Generated with:** UI/UX Pro Max + `ontap` Architecture Audit  
> **Last Updated:** 2026-12-01

---

## 1. Design Philosophy & Visual Direction

- **Identity:** Academic Modern Study Platform — focused, calm, legible for long high-school exam prep sessions (Toán, Vật lý, Tin học, Tiếng Anh) and crisp enough for dense Teacher Studio workflows.
- **Dual-Theme First-Class Support:**
  - **Midnight Study Dark** (`data-theme="dark"`, default): Deep slate-navy surfaces (`#111622` → `#192030` → `#222b40`) to prevent eye strain during evening study without harsh pure-black OLED smearing.
  - **Paper Study Light** (`data-theme="light"`): Soft cool-paper canvas (`#f4f6fb`) with pure-white elevated cards (`#ffffff`), high-contrast slate ink (`#0f172a`), and visible crisp borders (`rgba(15, 23, 42, 0.12)`).
  - **Cross-Page Theme Persistence:** Every page MUST read `localStorage.getItem('thkc_theme')` in an inline `<head>` bootstrap script before first paint (zero FOUC) and expose a consistent theme toggle synced to `thkc_theme`.

---

## 2. Color Tokens (`css/variables.css`)

All 4 pages MUST consume tokens from `css/variables.css` rather than duplicating `:root` color palettes.

### Dark Theme (`:root`, `:root[data-theme="dark"]`)
| Role | Token | Value | Contrast / Usage |
|------|-------|-------|------------------|
| Canvas BG | `--c-bg` | `#111622` | App background |
| Elevated Card | `--c-bg-elevated` | `#192030` | Panels, question cards, modals |
| Interactive Surface | `--c-surface` | `#222b40` | Inputs, option tiles, secondary buttons |
| Surface Hover | `--c-surface-hover` | `#2b3650` | Hover state (no layout shift) |
| Border Subtle | `--c-border` | `rgba(148, 163, 184, 0.18)` | Card/input outlines |
| Border Strong | `--c-border-strong` | `rgba(148, 163, 184, 0.34)` | Focus/active outlines |
| Primary Text | `--c-text` | `#f1f5f9` | > 13:1 on `--c-bg` |
| Muted Text | `--c-text-muted` | `#a3b1c6` | >= 7:1 on `--c-bg-elevated` |
| Faint Text | `--c-text-faint` | `#7d8ca6` | >= 4.5:1 on `--c-bg` (captions/meta) |
| Primary Accent | `--c-primary` | `#6ea0ff` | Primary CTA, active indicators |
| Secondary Accent | `--c-accent` | `#a78bfa` | AI Center, badges, secondary highlights |
| Success | `--c-success` | `#4ade80` | Correct answers, completed status |
| Danger | `--c-danger` | `#fb7185` | Wrong answers, destructive actions |
| Warning | `--c-warning` | `#fbbf24` | Offline bar, low-time warning |
| Info | `--c-info` | `#38bdf8` | Hints, GeoGebra 3D indicator |

### Light Theme (`:root[data-theme="light"]`)
| Role | Token | Value | Contrast / Usage |
|------|-------|-------|------------------|
| Canvas BG | `--c-bg` | `#f4f6fb` | Soft eye-friendly paper canvas |
| Elevated Card | `--c-bg-elevated` | `#ffffff` | High-clarity elevated panels |
| Interactive Surface | `--c-surface` | `#eef2f9` | Inputs, secondary buttons |
| Surface Hover | `--c-surface-hover` | `#e2e8f5` | Hover feedback |
| Border Subtle | `--c-border` | `rgba(15, 23, 42, 0.12)` | Always visible on white cards |
| Border Strong | `--c-border-strong` | `rgba(15, 23, 42, 0.24)` | Active/selected borders |
| Primary Text | `--c-text` | `#0f172a` | > 15:1 on white (WCAG AAA) |
| Muted Text | `--c-text-muted` | `#475569` | >= 7:1 on white (WCAG AAA) |
| Faint Text | `--c-text-faint` | `#64748b` | >= 4.6:1 on white (WCAG AA) |
| Primary Accent | `--c-primary` | `#4361ee` | >= 5.1:1 with white text |
| Secondary Accent | `--c-accent` | `#7c3aed` | AI highlights, badges |
| Success | `--c-success` | `#15803d` | >= 5.0:1 on light surfaces |
| Danger | `--c-danger` | `#be123c` | >= 5.5:1 on light surfaces |
| Warning | `--c-warning` | `#b45309` | >= 5.0:1 on light surfaces |
| Info | `--c-info` | `#0369a1` | >= 5.5:1 on light surfaces |

---

## 3. Typography & Math Rendering

- **Primary Font:** `"Be Vietnam Pro", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` (optimal Vietnamese diacritics, tabular numerals for timers/scores).
- **Monospace Font:** `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` (question IDs, codes, handbook snippets).
- **Scale:**
  - `--fs-xs`: `0.75rem` (12px) — metadata, badges
  - `--fs-sm`: `0.875rem` (14px) — labels, secondary actions
  - `--fs-base`: `1rem` (16px) — body, form inputs (prevents iOS auto-zoom)
  - `--fs-md`: `1.0625rem` mobile / `1.125rem` desktop — question stems & reading comfort
  - `--fs-lg`: `1.25rem` — section headings
  - `--fs-xl`: `1.5rem` — page titles
  - `--fs-2xl`: `2rem` — score display / hero stats
- **Numeric Alignment:** Use `font-variant-numeric: tabular-nums` on timers, progress counters, scores, and bank counts.
- **KaTeX Safety:** Never alter KaTeX delimiters (`$ ... $` / `$$ ... $$`); ensure `.katex-display` scrolls horizontally inside cards on 375px viewports without causing page-level horizontal overflow.

---

## 4. Iconography System (SVG-First, Zero UI Emojis)

- **Rule:** Replace decorative/UI emojis in buttons, navigation tabs, theme toggles, modal close buttons, status badges, and toolbars with crisp inline **Lucide-style stroke SVGs** (`viewBox="0 0 24 24"`, `width="18"` or `"20"`, `fill="none"`, `stroke="currentColor"`, `stroke-width="2"`, `stroke-linecap="round"`, `stroke-linejoin="round"`, `aria-hidden="true"`).
- **Exception:** Subject/topic data icons loaded dynamically from `data/taxonomy.json` may remain backward-compatible or map cleanly to SVG icons in the UI renderer without mutating `data/taxonomy.json` schema.
- **Icon-Only Buttons:** Every icon-only `<button>` MUST have a descriptive `aria-label` and `title`, minimum `40px–44px` hit target on mobile (`--tap-min: 44px`).

---

## 5. Layout, Elevation & Micro-Interactions

- **Spacing Scale:** Strict 4px rhythm (`--sp-1` through `--sp-12`).
- **Elevation Hierarchy:**
  1. Canvas (`--c-bg`) + subtle ambient gradient
  2. Elevated Card (`--c-bg-elevated`, 1px `--c-border`, `--shadow-sm`)
  3. Interactive Tile / Option (`--c-surface`, hover -> `--c-surface-hover` + border tint, NO layout-shifting `scale()` transforms)
  4. Sticky Glass Header / Bottom Nav (`--glass-bg` + `backdrop-filter: blur(14px)`, z-index tokens)
  5. Modal / Dialog (`--c-bg-elevated`, `--shadow-lg`, backdrop `--c-overlay`)
- **Transitions:** `150ms–240ms` with `cubic-bezier(0.22, 1, 0.36, 1)`. Zero infinite decorative animations (spinners only for active loading).
- **Reduced Motion:** Full compliance with `@media (prefers-reduced-motion: reduce)`.
- **Responsive Breakpoints:** Verify zero horizontal overflow and clean ergonomics at `375px`, `768px`, `1024px`, and `1440px`.

---

## 6. Accessibility & Pre-Delivery Checklist

- [ ] No raw emojis used as UI chrome/button icons (SVG icons with `aria-hidden="true"`).
- [ ] `cursor: pointer` on all interactive buttons, cards, options, and links.
- [ ] Visible `:focus-visible` ring (`2px solid var(--c-primary)`, `2px` offset) on every focusable control.
- [ ] WCAG AA (>= 4.5:1) text contrast in both Dark and Light modes across all 4 pages.
- [ ] `thkc_theme` synced across `index.html`, `teacher_studio.html`, `geogebra.html`, and `system_handbook.html`.
- [ ] `Dev by Thkc` preserved in all modified files; `CACHE_VERSION` bumped in `service-worker.js`.
- [ ] Print styles (`@media print` A4 Times New Roman 12pt) in `teacher_studio.html` completely unaffected.
