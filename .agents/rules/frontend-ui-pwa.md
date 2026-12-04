---
trigger: model_decision
description: Editing HTML/CSS/JS UI, quiz logic, teacher studio, GeoGebra, PWA or service worker in ontap.
---
# Frontend / PWA
- UI tokens/styles: follow `design-system/MASTER.md` and the matching `pages/*.md`; reuse `css/variables.css` vars, no hardcoded colors.
- Never read whole `index.html` / `teacher_studio.html` / `css/components.css` / `js/ui/ai-lms-heavy.js`; grep selector or function first.
- Logic lives in `js/` modules (core/quiz/services/ui); don't inline new logic into HTML.
- Changing cached assets or file list → bump cache version in `service-worker.js` (sensitive: plan + approval).
- Keep mobile-first/portrait layout and offline behavior intact.
