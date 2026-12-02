<!--
Sync Impact Report (temporary scratch — remove before committing)
- Version change: template -> 1.0.0 (initial project constitution ratification)
- Principles defined:
  I. Brand Attribution & Zero-Regression Compatibility
  II. Unified Multi-Page Design System & Dual-Theme Parity
  III. Strict XSS Protection & KaTeX Math Safety
  IV. Offline-First PWA & Cache Synchronization
  V. Accessibility, Responsive Ergonomics & Performance
- Added sections: Technical & Domain Constraints, UI/UX & Delivery Quality Gates
- Deferred TODOs: None
-->

# Ôn Tập Trắc Nghiệm THPT (ontap) Constitution

## Core Principles

### I. Brand Attribution & Zero-Regression Compatibility (NON-NEGOTIABLE)
Every `.html`, `.css`, `.js`, `service-worker.js`, and `firestore.rules` file MUST preserve the `Dev by Thkc` attribution signature. All UI and feature changes MUST preserve the canonical 3-tuple taxonomy model (`subjectId`, `topicId`, `levelId`), immutable Question IDs (`{MÃ_MÔN}-{MÃ_CHUYÊN_ĐỀ}-{MỨC_ĐỘ}-{6_CHỮ_SỐ}`), existing DOM hooks/IDs required by `js/` modules, and A4 official print output (`@media print` Times New Roman 12pt) in `teacher_studio.html`.

### II. Unified Multi-Page Design System & Dual-Theme Parity
All 4 web entry points (`index.html`, `teacher_studio.html`, `geogebra.html`, `system_handbook.html`) MUST share a single source of design tokens (`css/variables.css`) documented in `design-system/MASTER.md`. Every page MUST support both Midnight Study Dark and Paper Study Light themes synchronized via `localStorage['thkc_theme']` with pre-paint initialization (zero flash of unstyled theme). UI chrome icons MUST use consistent inline SVG strokes rather than raw platform emojis.

### III. Strict XSS Protection & KaTeX Math Safety (NON-NEGOTIABLE)
Question stems, options, statements, explanations, and user-supplied text MUST be rendered safely via `textContent` (never unsafe `innerHTML` injection) and KaTeX auto-render (`$ ... $` inline and `$$ ... $$` block delimiters). Styling updates MUST never break `.katex` / `.katex-display` readability or cause page-level horizontal overflow on mobile screens.

### IV. Offline-First PWA & Cache Synchronization (NON-NEGOTIABLE)
The application operates as a serverless static PWA with zero build-step lock-in. Any modification to `.html`, `.css`, `.js`, or `data/` files MUST increment `CACHE_VERSION` in `service-worker.js` so returning users receive updated assets cleanly without stale CSS/JS mismatches. External fonts (`Be Vietnam Pro`) and CDN assets MUST gracefully fall back when offline.

### V. Accessibility, Responsive Ergonomics & Performance
All interactive elements MUST provide `cursor: pointer`, visible `:focus-visible` indicators, descriptive `aria-label` on icon-only controls, and minimum 44px touch targets on mobile. Text contrast MUST meet WCAG AA (>= 4.5:1) in both Dark and Light modes. UI transitions MUST stay within 150–300ms, avoid layout-shifting hover transforms, and honor `@media (prefers-reduced-motion: reduce)`. Every page MUST render without horizontal overflow across 375px, 768px, 1024px, and 1440px viewports.

## Technical & Domain Constraints

- **Architecture:** Vanilla HTML5, CSS3 Custom Properties (`css/variables.css`, `base.css`, `layout.css`, `components.css`), ES Modules (`js/`), Tailwind CDN (Teacher Studio), KaTeX 0.16.11, Firebase Auth/Firestore v9.23.0, Cloudflare Worker Gemini Proxy.
- **Data Integrity:** `data/taxonomy.json`, `data/catalog.json`, and `data/bank/` schemas are immutable during UI optimization tasks unless explicitly scoped.
- **No Regression Policy:** Existing JS event listeners, `data-action`, `data-screen`, and element IDs in `index.html`, `teacher_studio.html`, `geogebra.html`, and `system_handbook.html` MUST remain intact.

## UI/UX & Delivery Quality Gates

1. **Design System Compliance:** Every page change is checked against `design-system/MASTER.md` and its page override in `design-system/pages/`.
2. **Dual-Theme Verification:** Every modified page is verified in both `data-theme="dark"` and `data-theme="light"`.
3. **Responsive & Print Verification:** Mobile (375px), Tablet (768px), Desktop (1440px), plus A4 Print Preview for `teacher_studio.html`.
4. **PWA Cache Gate:** `CACHE_VERSION` in `service-worker.js` is incremented before final delivery.

## Governance

This Constitution supersedes ad-hoc styling or code conventions across the `ontap` repository. Amendments require documenting the version bump (Semantic Versioning: MAJOR for breaking governance changes, MINOR for new principles/sections, PATCH for clarifications) and updating `Last Amended`. All feature specs (`specs/*/spec.md`), plans (`specs/*/plan.md`), and implementations MUST pass the Constitution Check before execution.

**Version**: 1.0.0 | **Ratified**: 2026-12-01 | **Last Amended**: 2026-12-01
