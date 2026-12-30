# MAP.md — ontap (Ôn Tập Trắc Nghiệm Đa Môn, Dev by Thkc)

## Stack
- Vanilla HTML/CSS/JS (ES modules, no bundler/package.json), PWA (manifest.json + service-worker.js)
- Firebase Firestore (project `thkc-project`, rules: firestore.rules), Cloudflare Worker (Gemini proxy + KV cache)
- Hosting: static (Cloudflare Workers Static Assets `ontap-web` via `wrangler.jsonc`/`.assetsignore`/`_headers`/`_redirects` + GitHub Pages `CNAME` → onluyendevbythkc.click); CI/CD: `.github/workflows/` (ci, deploy-worker, deploy-firestore)
- Python helpers: scripts/build_bank.py (build question bank), scripts/train_cognitive_ai.py

## Entry points
- index.html (student + teacher LMS app) → js/app.js | teacher_studio.html (redirect → index.html#teacher) | geogebra.html | teach-screen.html (màn hình trình chiếu công khai GV) | teach-remote.html (tay cầm điều khiển từ điện thoại chéo thiết bị)
- service-worker.js (cache/offline; bump cache version when assets change)

## Modules
- `js/teaching/` (`teaching-model`, `teaching-store`, `teaching-sync`, `teaching-board`, `teaching-stage`, `teaching-offline`, `teaching-ggb-library`, `teaching-pdf`, `teaching-remote`, `teaching-ui`, `teach-screen-entry`, `teach-remote-entry`), `css/teaching.css`, `teach-screen.html`, `teach-remote.html`, `cloudflare-worker/teach-remote-relay.js` — Không gian giảng dạy PRO cục bộ & ngoại tuyến cho GV (CH-03 PRO): bảng viết vô hạn theo câu, chia đôi đề/bảng kéo chỉnh, thanh thông minh tự ẩn, laser/thước/compa/đo góc/4 nền, GeoGebra tương tác cạnh đề phóng/thu không mất hình kèm lớp chú thích, nhiều hình/câu lưu trạng thái theo bước, kho mô hình thật, tự khôi phục phiên, lịch sử theo lớp, xuất PDF thực, điều khiển điện thoại chéo thiết bị có thu hồi.
- `js/ui/preferences.js`, `css/preferences.css` — cài đặt thiết bị, hồ sơ, giao diện, bộ đếm học. `js/ui/study-audio.js` — Web Audio và thư viện IndexedDB riêng. Cả hai khởi tạo từ `js/ui/settings-modal.js`.
- `js/services/a00-archive.js`, `js/ui/a00-panel.js` — Xuất dữ liệu học tập cục bộ JSON/Excel/ZIP cho học sinh (Toán, Vật lí, Tin học; lọc môn & khoảng ngày, tương thích lịch sử cũ, tách dữ liệu thiếu/sai, danh sách trường cho phép loại thông tin định danh).
- `js/roadmap/` (`core`, `lessons`, `pilot`, `ui`, `exam-ui`, `calendar`, `sync`), `css/lt9.css` — Lộ trình 9+ THPT 2027 (lịch 12 tuần, Hồ sơ 3.0, chuỗi lửa, phân trang lưu dài hạn, thi đề kín).
- js/core/: ai-config, dom, firebase, router, state, storage
- js/quiz/: stimulus-group, controller, grader, renderer, shuffle, cbt-exam-mode, repair-room
- js/services/: auth, classroom, data, history, profile, offline, audit, ai-diagnostic,
  difficulty-rubric, exam-ingest, exam-print, knowledge-graph, question-harvester, spaced-review (all >25KB except auth/audit/offline/difficulty-rubric/spaced-review)
- js/ui/: accordion, swipe, theme, smart-header, modals (settings/guide/geogebra), streak (chuỗi lửa học tập), ai-lms-dashboard,
  student-ai-view, teacher-analytics-azota, teacher-gradebook, teacher-lms-view, teacher-print-studio
- css/: variables, base, layout, components (84KB), teacher
- design-system/MASTER.md + pages/*.md (UI rules, small)
- cloudflare-worker/: gemini-proxy.js, wrangler.jsonc (KV AI_CACHE_KV; secret GEMINI_API_KEY on Worker); `lt9.js`, `lt9-model.js`, `lt9-store.js`, `lt9-exam.js`, `lt9-schema.sql`, `lt9.jsonc` (Worker riêng Lộ trình 9+ hỗ trợ KV `LT9_BANK` + D1 `LT9_DB`)

## Configs
- firebase.json, .firebaserc, manifest.json, wrangler.jsonc, .specify/ + .agents/skills (speckit)

## DO NOT READ (default; only targeted grep / ≤80-line slices when task requires)
- assets/ (107MB: bank, geogebra, images), icons/, data/ (5MB: bank/, catalog/taxonomy/legacy-key-map/ai-neural-weights .json)
- .git/, .agent/, .agents/, .specify/, specs/
- Root handoff/plan docs: SYSTEM_HANDOFF.md, UI_UPGRADE_PLAN.md, AI_HANDOFF_TRACKER.md, PENDING_UPGRADES_ROADMAP.md
- Types: *.png *.jpg *.webp *.svg *.mp4 *.mp3 *.pdf *.ggb *.zip, large *.json, lockfiles, logs, node_modules, dist/build
- Large source: don't read whole index.html, firestore.rules, js/ui/teacher-lms-view.js,
  js/services/knowledge-graph.service.js — grep then read the relevant range
