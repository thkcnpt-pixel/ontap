# Implementation Plan: Unified Full-Site UI/UX Optimization

**Branch**: `001-unified-ui-optimization` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-unified-ui-optimization/spec.md` and Design System from `/design-system/MASTER.md`

## Summary

Unify the visual language, color tokens, Dual-Theme parity (Midnight Study Dark + Paper Study Light via `thkc_theme`), Lucide-style inline SVG iconography, accessibility/focus ergonomics, and responsive polish across all 4 web entry points (`index.html`, `teacher_studio.html`, `geogebra.html`, `system_handbook.html`) and shared stylesheets (`css/variables.css`, `css/base.css`, `css/layout.css`, `css/components.css`), while strictly preserving all JS hooks, KaTeX rendering, A4 print layout in `teacher_studio.html`, `Dev by Thkc` signatures, and offline PWA cache invalidation.

## Technical Context

**Language/Version**: HTML5, CSS3 Custom Properties, Vanilla ES Modules (ES2022+)  
**Primary Dependencies**: Be Vietnam Pro (Google Fonts with system-ui fallback), KaTeX 0.16.11, Tailwind CSS CDN (Teacher Studio only), Firebase v9.23.0 (unchanged)  
**Storage**: `localStorage['thkc_theme']` for cross-page theme persistence; existing Firebase/IndexedDB/CacheStorage untouched  
**Testing**: Manual + automated DOM/CSS audit (zero raw UI emojis, WCAG AA contrast check, `thkc_theme` sync, responsive 375/768/1024/1440px, Teacher Studio `@media print` preview)  
**Target Platform**: Static PWA (GitHub Pages / Cloudflare Pages) — Mobile iOS/Android Safari/Chrome & Desktop Chromium/Firefox  
**Project Type**: Serverless Static Multi-Page + SPA Web Application  
**Performance Goals**: Zero FOUC on theme load, 0 extra external icon/font network requests (inline SVGs), smooth 150–240ms transitions  
**Constraints**: Zero build step; preserve all existing DOM IDs/`data-action`/`data-screen` hooks; preserve `Dev by Thkc`; preserve `@media print` A4 in `teacher_studio.html`; bump `CACHE_VERSION` in `service-worker.js`  
**Scale/Scope**: 4 HTML pages + 4 shared CSS files + minor theme-icon JS update + `service-worker.js` cache bump

## Constitution Check

*GATE: Passed prior to implementation.*

| Principle | Gate Verification | Status |
|-----------|-------------------|--------|
| I. Brand Attribution & Zero-Regression | Keep `Dev by Thkc` in all modified files; keep all DOM IDs, `data-action`, `data-screen`, taxonomy 3-tuple, and A4 `@media print`. | PASS |
| II. Unified Design System & Dual-Theme | All 4 pages load `css/variables.css`, run pre-paint `thkc_theme` bootstrap, expose theme toggle, and use inline SVG icons. | PASS |
| III. Strict XSS & KaTeX Safety | No unsafe `innerHTML` for question data; KaTeX formulas keep horizontal scroll inside cards. | PASS |
| IV. Offline-First PWA & Cache Sync | No new CDN dependencies; increment `CACHE_VERSION` in `service-worker.js` at final step. | PASS |
| V. Accessibility & Responsive Ergonomics | `cursor: pointer`, `:focus-visible`, `aria-label`, >= 44px mobile tap targets, WCAG AA contrast, `prefers-reduced-motion`, zero horizontal overflow. | PASS |

## Project Structure

### Documentation (this feature)

```text
design-system/
├── MASTER.md                           # Global Design System Source of Truth
└── pages/
    ├── teacher-studio.md               # Teacher Studio layout & print overrides
    ├── geogebra.md                     # GeoGebra 100dvh canvas overrides
    └── system-handbook.md              # System Handbook sidebar & docs overrides

specs/001-unified-ui-optimization/
├── spec.md                             # Feature specification
├── plan.md                             # This implementation plan
├── tasks.md                            # Dependency-ordered task list
└── checklists/
    └── requirements.md                 # Spec quality checklist
```

### Source Code (repository root)

```text
c:/Users/54rrr/Documents/GitHub/ontap/
├── css/
│   ├── variables.css                   # Refined Midnight Dark + Paper Light tokens (WCAG AA/AAA)
│   ├── base.css                        # Icon SVG utility (.ui-icon), focus-visible, contrast & overflow guards
│   ├── layout.css                      # Refined sticky glass headers, spacing & responsive breakpoints
│   └── components.css                  # Polished cards, buttons, options, tabs, modals, micro-interactions
├── index.html                          # 6-screen SPA: inline SVG chrome icons + refined visual hierarchy
├── teacher_studio.html                 # Shared variables.css + Dark/Light toggle + SVG icons + print preserved
├── geogebra.html                       # thkc_theme sync + theme toggle + SVG icons + compact topbar polish
├── system_handbook.html                # Shared variables.css + thkc_theme sync + theme toggle + SVG icons
├── js/
│   └── app.js                          # Update theme-toggle icon rendering from emoji to inline SVG
└── service-worker.js                   # Bump CACHE_VERSION after all UI updates
```

**Structure Decision**: Retain the repository's zero-build vanilla HTML/CSS/JS architecture. Centralize shared design tokens in `css/variables.css` and shared `.ui-icon` SVG rules in `css/base.css` so every page benefits from one source of truth without introducing bundlers or external icon CDNs.

## Complexity Tracking

No constitution violations. All changes stay strictly within existing file architecture and zero-build constraints.
