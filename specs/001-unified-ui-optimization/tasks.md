---
description: "Actionable, dependency-ordered task list for Unified Full-Site UI/UX Optimization"
---

# Tasks: Unified Full-Site UI/UX Optimization

**Input**: Design documents from `/specs/001-unified-ui-optimization/` and `/design-system/MASTER.md`  
**Prerequisites**: `plan.md` (done), `spec.md` (done), `design-system/MASTER.md` (done)

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies)
- **[Story]**: Maps to User Story (`US1`, `US2`, `US3`, `US4`)

---

## Phase 1: Foundational Design Tokens & Shared Base (Blocking Prerequisites)

**Purpose**: Establish upgraded WCAG AA/AAA color tokens, consistent SVG icon utilities, and responsive/accessibility primitives in shared CSS before updating individual pages.

- [x] T001 Refine Dark & Light contrast tokens, borders, shadows, and motion timings in `css/variables.css` per `design-system/MASTER.md`
- [x] T002 Add reusable `.ui-icon` SVG utility classes, consistent `:focus-visible` rings, `cursor: pointer`, and mobile overflow/reduced-motion guards in `css/base.css`
- [x] T003 Refine sticky glass topbar, smart-header spacing, container rhythm, and mobile tap ergonomics in `css/layout.css`

**Checkpoint**: Shared token and layout foundation ready for all 4 pages.

---

## Phase 2: User Story 1 — Unified Dual-Theme Parity Across All 4 Pages (Priority: P1) 🎯 MVP

**Goal**: Every page loads `css/variables.css`, initializes `data-theme` from `localStorage['thkc_theme']` pre-paint (zero FOUC), and provides a synced Dark/Light toggle.

**Independent Test**: Toggle Dark/Light in `index.html`, then navigate to `teacher_studio.html`, `geogebra.html`, and `system_handbook.html` — all 4 match immediately and sync changes back.

- [x] T004 [P] [US1] Add `css/variables.css`, pre-paint `thkc_theme` script, Dark/Light CSS layer, and synced theme toggle button in `teacher_studio.html`
- [x] T005 [P] [US1] Add pre-paint `thkc_theme` script and synced theme toggle button in `geogebra.html`
- [x] T006 [P] [US1] Replace duplicated inline `:root` colors with `css/variables.css`, add pre-paint `thkc_theme` script, Light-mode rules, and theme toggle button in `system_handbook.html`

**Checkpoint**: Full 4-page Dual-Theme parity works seamlessly with zero FOUC.

---

## Phase 3: User Story 2 — Main Study App Visual Polish & Vector Iconography (Priority: P2)

**Goal**: Elevate all 6 screens of `index.html` (`login`, `home`, `quiz`, `result`, `ai`, `teacher`) with crisp Lucide-style inline SVGs, refined cards/options/modals, and non-layout-shifting micro-interactions.

**Independent Test**: Navigate all 6 screens of `index.html` in Dark and Light modes at 375px and 1440px — zero raw UI chrome emojis, clear contrast, smooth hover/focus states, zero regressions.

- [x] T007 [US2] Replace UI chrome emojis in buttons, topbars, tabs, modals, and toolbars with crisp inline SVGs (`aria-hidden="true"`) and ensure every icon-only button has `aria-label` in `index.html`
- [x] T008 [US2] Update theme-toggle button icon update logic in `js/app.js` to render Sun/Moon SVG instead of raw emoji while preserving `data-action="toggle-theme"` behavior
- [x] T009 [US2] Polish card elevation, answer option hover/selected states (no layout-shifting scale), badge contrast, modal framing, and mobile responsiveness in `css/components.css`

**Checkpoint**: Main App (`index.html`) passes all UI/UX Pro Max checklist items.

---

## Phase 4: User Story 3 — Teacher Studio Ergonomics & Print Integrity (Priority: P3)

**Goal**: Upgrade `teacher_studio.html` toolbar hierarchy, SVG icons, filter/question cards, and export modals in both Light & Dark themes while preserving exact A4 `@media print` output.

**Independent Test**: Use filters, selection controls, export modal, and Print Preview in `teacher_studio.html` in both Dark and Light modes.

- [x] T010 [US3] Replace UI chrome emojis in `teacher_studio.html` headers, buttons, and modals with consistent inline SVGs and refine primary vs. secondary button hierarchy
- [x] T011 [US3] Polish dark/light contrast for filter controls, question preview cards, KaTeX blocks, badges, and modals in `teacher_studio.html` while keeping `@media print` A4 styles strictly black-on-white

**Checkpoint**: Teacher Studio matches Master Design System in both themes with 100% intact A4 print layout.

---

## Phase 5: User Story 4 — GeoGebra Viewer & System Handbook Refinement (Priority: P4)

**Goal**: Complete full-site cohesion by polishing `geogebra.html` and `system_handbook.html` with vector icons, clean responsive layouts, and readable tables/code blocks.

**Independent Test**: Open `geogebra.html` and `system_handbook.html` at 375px and 1440px in both Dark and Light modes.

- [x] T012 [P] [US4] Replace UI emojis with inline SVGs and polish compact glass topbar & empty/loading states in `geogebra.html`
- [x] T013 [P] [US4] Replace UI emojis with inline SVGs, refine sticky sidebar navigation, live stats cards, tables, and code blocks for both Dark & Light modes in `system_handbook.html`

**Checkpoint**: All 4 web pages share a cohesive, modern Design System.

---

## Phase 6: Polish, Cache Sync & Cross-Page Verification

**Purpose**: Final constitution compliance, PWA cache invalidation, and visual/automated verification.

- [x] T014 Increment `CACHE_VERSION` in `service-worker.js` and verify `Dev by Thkc` attribution across all modified files
- [x] T015 Run automated audit script across all 4 HTML pages (verify 0 UI chrome emojis, `thkc_theme` present in 4/4, `variables.css` linked in 4/4, `aria-label` on icon buttons) and verify visual rendering in Dark/Light modes & responsive viewports
