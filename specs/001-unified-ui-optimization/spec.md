# Feature Specification: Unified Full-Site UI/UX Optimization

**Feature Branch**: `001-unified-ui-optimization`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "Tôi muốn tối ưu giao diện cho toàn bộ web — đồng bộ một Design System chung trên toàn bộ 4 trang (index.html, teacher_studio.html, geogebra.html, system_handbook.html) theo quy trình Spec Kit + UI/UX Pro Max."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Unified Dual-Theme & Design Language Across All 4 Pages (Priority: P1)

Students and teachers move between the Main Study App, Teacher Studio, GeoGebra Interactive Viewer, and System Handbook. Currently, each page uses different color palettes and theme behavior (the Main App supports Dark/Light, Teacher Studio is locked to Light, while GeoGebra and System Handbook are locked to Dark). With a unified visual system, selecting Dark or Light mode on any page immediately applies a consistent, high-contrast visual identity across all 4 pages without flashing or eye strain.

**Why this priority**: Visual consistency and reliable Dark/Light contrast form the foundation of the entire user experience; fixing theme fragmentation first eliminates jarring brightness jumps when navigating between tools.

**Independent Test**: Switch between Dark and Light mode on the Main App, then open Teacher Studio, GeoGebra Viewer, and System Handbook in turn. Every page opens directly in the chosen theme with matching brand accents, clear borders, legible text, and its own working theme switch.

**Acceptance Scenarios**:

1. **Given** a user switches to Light mode in the Main App, **When** they open Teacher Studio, GeoGebra Viewer, or System Handbook, **Then** each page immediately renders in Light mode with no visible dark flash before load.
2. **Given** a user switches to Dark mode in Teacher Studio or System Handbook, **When** they return to the Main App, **Then** the Main App reflects Dark mode and remembers the preference across reloads.
3. **Given** any page is viewed in either Dark or Light mode, **When** inspecting body text, muted labels, form inputs, and card borders, **Then** all text meets WCAG AA readability contrast (>= 4.5:1) and card boundaries remain clearly distinguishable.

---

### User Story 2 - Main Study App Visual Polish & Vector Iconography (Priority: P2)

Students spend most of their time inside the 6 screens of the Main App (Login, 3-Step Practice Wizard, Active Quiz, Result & Review, AI Diagnostic Center, and Teacher LMS). Replacing inconsistent platform emojis in buttons, navigation bars, modals, and toolbars with uniform vector icons—paired with refined spacing, hover feedback, focus states, and touch ergonomics—makes the app feel cohesive, calm, and distraction-free during study sessions.

**Why this priority**: The Main App is the primary daily workspace for both students and teachers; polishing its visual hierarchy, iconography, and tactile interaction feedback delivers the highest everyday UX impact.

**Independent Test**: Walk through Login, 3-Step Subject/Topic/Level selection, Active Quiz (both single-question and list modes), Result screen, AI Center, and Teacher LMS on mobile (375px) and desktop (1440px). All controls display crisp vector icons, clear hover/focus states, zero horizontal scroll, and preserved functionality.

**Acceptance Scenarios**:

1. **Given** a student opens the Main App on a mobile phone (375px width), **When** navigating the topbar, 3-step wizard, active quiz header, and bottom navigation bar, **Then** every interactive control has comfortable tap spacing, crisp vector icons, and zero horizontal page overflow.
2. **Given** a student is answering a math question with long display formulas in either Dark or Light mode, **When** hovering or selecting answer options and opening modals, **Then** options provide smooth visual feedback without shifting layout, and formulas remain legible and scrollable inside the card.
3. **Given** a keyboard user tabs through login inputs, wizard controls, and quiz navigation, **When** moving focus across controls, **Then** every interactive element displays a clear, high-contrast focus indicator.

---

### User Story 3 - Teacher Studio Ergonomics, Dark Mode & Print Preservation (Priority: P3)

Teachers use Teacher Studio to filter questions, preview math formulas, manage selections, shuffle exams, and print official A4 exam sheets. Upgrading Teacher Studio to match the shared Design System adds comfortable Dark/Light mode support, clearer toolbar button hierarchy (distinguishing primary export actions from secondary utilities), and refined card/modal styling—while guaranteeing that printed A4 exams remain strictly black-on-white Times New Roman 12pt.

**Why this priority**: Teachers work for extended periods curating and printing exams; giving Teacher Studio full visual parity and Dark mode support removes friction without risking any regression to official exam printing.

**Independent Test**: Open Teacher Studio in both Light and Dark modes, filter and select questions, open the export/shuffle modal, and trigger Print Preview. Screen UI adapts cleanly to both themes, and Print Preview renders pure black text on white A4 pages.

**Acceptance Scenarios**:

1. **Given** a teacher uses Teacher Studio in Dark mode, **When** browsing filters, question cards, badges, and export modals, **Then** all text, inputs, and KaTeX formulas maintain clear contrast and consistent spacing.
2. **Given** a teacher triggers Print / Export PDF while Dark mode is active, **When** the browser print preview renders, **Then** the printed output uses a pure white page, black ink, and standard A4 exam typography with zero dark-mode artifacts.

---

### User Story 4 - GeoGebra Viewer & System Handbook Refinement (Priority: P4)

Students opening 2D/3D GeoGebra geometry models and engineers/teachers reading the System Handbook expect the same clean visual polish as the rest of the site. Aligning both pages with the shared tokens, theme switcher, vector icons, and responsive navigation completes full-site visual cohesion.

**Why this priority**: Completes 100% coverage across all 4 web entry points so no secondary tool feels disconnected or outdated.

**Independent Test**: Open GeoGebra Viewer (with and without a model parameter) and System Handbook on both mobile (375px) and desktop (1440px), toggling Dark and Light modes. Both pages display unified headers, vector icons, readable tables/code blocks, and clean mobile layouts.

**Acceptance Scenarios**:

1. **Given** a student opens a 3D model in GeoGebra Viewer on mobile or desktop, **When** toggling theme or using toolbar actions, **Then** the topbar stays compact without clipping the interactive canvas and adapts immediately to the active theme.
2. **Given** a reader opens System Handbook on desktop or mobile, **When** navigating sections and toggling Dark/Light mode, **Then** the sidebar, live bank statistics, tables, and code blocks remain crisp, readable, and free of horizontal page overflow.

---

### Edge Cases

- What happens when a user has never visited the site before (no saved theme preference)? Every page defaults cleanly to Dark mode (consistent with the Main App's default) with zero unstyled flash.
- What happens when a user has enabled "Reduce Motion" in their operating system settings? All non-essential transitions and entrance animations are disabled across all 4 pages.
- What happens when the user is offline (PWA mode) and external font files are unavailable? Every page falls back gracefully to clean system Vietnamese sans-serif typography with no layout breakage.
- What happens when a question contains very long mathematical formulas or wide tables on a 375px mobile screen? Formulas and tables scroll horizontally inside their own container without causing the whole page to scroll horizontally.
- What happens when an existing user with a cached older version visits after the UI update? The offline cache invalidates cleanly so updated styles and pages load without mismatched assets.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: All 4 web pages (Main App, Teacher Studio, GeoGebra Viewer, System Handbook) MUST share a single unified palette, typography scale, spacing rhythm, border radius, and elevation system.
- **FR-002**: All 4 web pages MUST support both Dark and Light themes, automatically restore the user's saved theme preference before first paint, and provide an accessible theme-toggle control that synchronizes the preference across pages.
- **FR-003**: All UI chrome icons (navigation, toolbars, theme toggles, modal close actions, status indicators, and primary/secondary action buttons) across all 4 pages MUST use consistent vector icons rather than raw platform emojis.
- **FR-004**: Every interactive element (buttons, cards, links, tabs, options) MUST display pointer feedback, smooth non-layout-shifting hover states, and clear keyboard focus indicators.
- **FR-005**: Every icon-only button MUST provide a descriptive accessible label so screen readers and hover tooltips clearly convey its purpose.
- **FR-006**: Text, labels, inputs, and borders across all 4 pages MUST meet at least 4.5:1 contrast ratio in both Dark and Light modes.
- **FR-007**: All 4 pages MUST render responsively without page-level horizontal overflow at 375px, 768px, 1024px, and 1440px viewport widths, maintaining comfortable touch targets (>= 44px) on mobile.
- **FR-008**: All UI transitions MUST respect user reduced-motion preferences and stay crisp (150–300ms) with no distracting continuous decorative animations.
- **FR-009**: Teacher Studio print output MUST remain strictly formatted as black-on-white A4 exam sheets regardless of the active screen theme.
- **FR-010**: All existing application workflows, question rendering safety, math formula rendering, attribution notices, and offline cache updates MUST be preserved with zero functional regression.

### Key Entities

- **Theme Preference**: Persistent user setting (`dark` or `light`) shared across all 4 web pages to guarantee visual continuity.
- **Design Token Set**: Shared collection of color, surface, border, typography, spacing, shadow, radius, and motion values consumed by every page.
- **Page Shell**: Structural layout for each of the 4 entry points (SPA screens in Main App, wide studio workspace in Teacher Studio, full-viewport canvas shell in GeoGebra Viewer, sidebar documentation shell in System Handbook).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of the 4 web entry points (4/4) support instant, flash-free Dark and Light mode switching synced to a single shared user preference.
- **SC-002**: 0 raw platform emojis remain as UI chrome/button icons across all 4 HTML shells (replaced by consistent vector icons).
- **SC-003**: 100% of interactive icon-only buttons across all 4 pages include accessible labels and visible keyboard focus states.
- **SC-004**: 0 horizontal page-overflow defects occur when viewing all 4 pages across 375px, 768px, 1024px, and 1440px viewports.
- **SC-005**: 100% of body, muted, and interactive text elements pass WCAG AA (>= 4.5:1) contrast verification in both Dark and Light modes.
- **SC-006**: 0 functional regressions occur across login, 3-step quiz start, quiz answering/grading, AI diagnostic view, Teacher LMS, Teacher Studio A4 print preview, GeoGebra 3D view, and System Handbook live stats.

## Assumptions

- Existing brand identity (`Dev by Thkc`), Vietnamese typography (`Be Vietnam Pro`), and dual-theme concept (Midnight Study Dark + Paper Study Light) are retained and elevated rather than replaced with a foreign aesthetic.
- Dynamic subject/topic icons stored in `data/taxonomy.json` remain intact in the data file so question bank schemas and external scripts are untouched.
- No new backend services, build tools, or third-party icon-font CDNs are introduced; vector icons are lightweight inline SVGs so offline PWA support remains 100% reliable.
