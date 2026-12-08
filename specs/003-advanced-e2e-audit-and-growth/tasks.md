# Tasks: Advanced E2E Verification (Round 2) & Next-Gen System Growth

**Input**: Design documents from `/specs/003-advanced-e2e-audit-and-growth/`  
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/growth-contracts.md`, `HANDOFF.md`  
**Baseline Status**: Phần I (US1, US2, US3 — Cổng 0–4 Live E2E Vòng 2) đã **PASS 100%** trên production (`main@21e2e96`, SW `thkc-quiz-v5.8.1`, `qa-check.mjs` 12/12). Danh sách task bên dưới tập trung vào **hồi quy Vòng 2 + sửa lỗi P2 còn lại + triển khai 5 Giai đoạn Phần II (US4)**.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Có thể chạy song song (khác file, không phụ thuộc task chưa hoàn thành)
- **[Story]**: User Story tương ứng (`[US4]` cho các giai đoạn nâng cấp Phần II)
- Mọi task đều chỉ rõ đường dẫn file tác động

---

## Phase 1: Setup & Round-2 Regression Guardrails

**Purpose**: Chốt baseline `qa-check.mjs` và khóa chặt các bản vá Vòng 2 bằng automated regression test trước khi mở rộng tính năng.

- [x] T001 Verify baseline QA suite passes (`node scripts/qa-check.mjs`) and confirm spec docs alignment in `specs/003-advanced-e2e-audit-and-growth/plan.md`
- [x] T002 Add Round-2 regression checks (12-question remedial generation, `draft.questions` restore, Part III `missingAnswer` clear, Worker 400 payload/failover rules) in `scripts/qa-check.mjs`

---

## Phase 2: Foundational — P2 Audit Fixes (Cold-Load, GeoGebra Badge & KaTeX/Markdown)

**Purpose**: Xử lý dứt điểm 3 lỗi P2 còn lại từ báo cáo E2E Vòng 2 trước khi phát triển tính năng mới.

- [x] T003 [P] Convert eager `knowledge-graph.service.js` import to on-demand dynamic `import()` to reduce cold-load time in `js/services/ai-diagnostic.service.js`
- [x] T004 [P] Fix GeoGebra viewer badge text ("2D" → "3D" / dynamic mode) in `geogebra.html`
- [x] T005 [P] Fix raw inline `$...$` LaTeX and `**...**` markdown rendering in quiz review and AI Socratic tutor panels (preserving XSS-safe `textContent` + KaTeX rendering) in `js/core/dom.js`, `js/quiz/renderer.js`, `js/quiz/controller.js`, and `js/ui/accordion.js`

**Checkpoint**: `qa-check.mjs` PASS kèm regression Vòng 2; 3 lỗi P2 từ Vòng 2 đã xử lý sạch.

---

## Phase 3: User Story 4 / GĐ 1 — On-Demand AI Rubric & Key-Check Button (Priority: P1) 🎯 MVP

**Goal**: Giúp giáo viên bấm 1 nút `🔍 AI Kiểm tra Đáp án & Phân loại` ngay tại màn hình xem trước `Đưa đề riêng` để phát hiện câu sai đáp án gốc (`key_mismatch`) và chuẩn hóa mức độ `NB–VDC` trước khi phát hành đề.

**Independent Test**: Dán đề có 1 câu đúng + 1 câu cố tình sai đáp án ở tab `Đưa đề riêng` → bấm nút kiểm tra → câu đúng hiện huy hiệu xanh `verified`, câu sai hiện huy hiệu đỏ `key_mismatch` kèm `microTrace` & đáp án AI gợi ý, dropdown `levelId` cập nhật đúng nhưng giáo viên vẫn sửa tay được.

- [x] T006 [US4] Ensure `evaluateQuestionsWithRubric` returns normalized `OnDemandRubricAuditResult.rubricLevel`, `OnDemandRubricAuditResult.aiSuggestedAnswer`, `OnDemandRubricAuditResult.qualityFlag`, and `OnDemandRubricAuditResult.microTrace` per `data-model.md` §3.2 and `contracts/growth-contracts.md` §2 in `js/services/difficulty-rubric.service.js`
- [x] T007 [US4] Add `🔍 AI Kiểm tra Đáp án & Phân loại` action button next to the publish button in the custom exam preview toolbar in `js/ui/teacher-lms-view.js`
- [x] T008 [US4] Render per-question audit badges (`verified`, `key_mismatch` with `microTrace` and AI answer, `unverified`), sync `levelId` dropdowns with teacher override support, and enforce XSS-safe DOM rendering in `js/ui/teacher-lms-view.js`
- [x] T009 [P] [US4] Style rubric audit status badges and mismatch callouts for both Midnight Study Dark and Paper Study Light themes in `css/teacher.css`

**Checkpoint**: Giáo viên kiểm tra đáp án & phân loại 1-chạm hoạt động độc lập, không ảnh hưởng luồng lưu/phát hành đề hiện có.

---

## Phase 4: User Story 4 / GĐ 2 — Worker `GET /health` & Admin 2-Key Telemetry Card (Priority: P1)

**Goal**: Cung cấp endpoint `GET /health` (0 lộ bí mật, 0 tốn quota) trên Cloudflare Worker và thẻ giám sát sức khỏe cụm 2 API Key trong tab Quản trị.

**Independent Test**: Gọi `GET https://thkc-gemini-proxy.thkc-ontap.workers.dev/health` trả HTTP `200` khớp schema `WorkerHealthSnapshot` (không chứa API key/UID); mở tab Quản trị thấy thẻ trạng thái xanh/vàng/đỏ hiển thị đúng số khe key khỏe/cooldown và trạng thái KV.

- [x] T010 [US4] Implement read-only zero-secret `GET /health` endpoint returning `WorkerHealthSnapshot.ok`, `WorkerHealthSnapshot.version`, `WorkerHealthSnapshot.defaultModel`, `WorkerHealthSnapshot.keyPool.configuredSlots`, `WorkerHealthSnapshot.keyPool.healthySlots`, `WorkerHealthSnapshot.keyPool.coolingSlots`, `WorkerHealthSnapshot.kvBound`, and `WorkerHealthSnapshot.timestamp` (plus `fallbackModels`) per `data-model.md` §3.1 and `contracts/growth-contracts.md` §1 in `cloudflare-worker/gemini-proxy.js`
- [x] T011 [US4] Add `fetchWorkerHealth()` client helper with timeout and graceful error fallback in `js/core/ai-config.js`
- [x] T012 [US4] Render the 2-Key AI Cluster health monitoring card (green/yellow/red indicator, healthy/cooling slot counts, KV bound state, refresh action) in the Admin tab in `js/ui/teacher-lms-view.js`

**Checkpoint**: Endpoint `/health` và thẻ giám sát Admin hoạt động độc lập, tuyệt đối không lộ secret.

---

## Phase 5: User Story 4 / GĐ 5 — Token-Saving AI Deep Analysis Milestone Gate (Priority: P1)

**Goal**: Khóa nút **Chạy Phân Tích AI** (`#btn-run-deep-ai`) đến khi học sinh hoàn thành đủ **5 bài kiểm tra thực tế** lần đầu; sau mỗi lần phân tích AI thành công, yêu cầu làm thêm **+3 bài kiểm tra mới** mới mở khóa lại (tiết kiệm token Gemini; Radar/IRT/BKT cục bộ vẫn chạy 0 token).

**Independent Test**: Học sinh có 0–4 bài làm thấy nút `#btn-run-deep-ai` bị khóa kèm tiến độ (`Còn thiếu X/5 bài`), Radar/IRT cục bộ vẫn hiển thị bình thường; đạt đủ 5 bài thì mở khóa; sau khi chạy phân tích AI thành công, nút khóa lại yêu cầu `+3` bài mới (mốc 8, 11, 14...).

- [x] T013 [US4] Implement real-exam milestone gate calculation (`MIN_EXAMS_FIRST = 5`, `EXAMS_STEP_NEXT = 3`, persisting last analyzed exam count per user) in `js/ui/student-ai-view.js`
- [x] T014 [US4] Update `#btn-run-deep-ai` disabled state, progress hint label, and click guard while keeping local Radar/IRT/BKT analytics 0-token and always available in `js/ui/student-ai-view.js`

**Checkpoint**: Giảm lãng phí token khi học sinh chưa đủ dữ liệu bài làm; UX hiển thị rõ lộ trình mở khóa.

---

## Phase 6: User Story 4 / GĐ 3 — Admin 1-Click Cleanup (`candidate_questions` & `question_reports`) (Priority: P2)

**Goal**: Cho phép Admin (`isAdmin`) xóa 1-chạm các bản ghi rác/đã xử lý trong `candidate_questions` và `question_reports` trực tiếp trên giao diện web (kể cả dọn bản ghi QA2 còn lại).

**Independent Test**: Đăng nhập tài khoản Admin thấy nút xóa/dọn từng mục hoặc dọn nhanh trong danh sách `candidate_questions` & `question_reports`; tài khoản không phải Admin không thấy nút và bị Firestore Rules chặn `403`.

- [x] T015 [P] [US4] Add Admin delete and batch-cleanup helper methods for `candidate_questions` and `question_reports` in `js/services/question-harvester.service.js`
- [x] T016 [US4] Render `isAdmin`-gated 1-click delete/cleanup controls with confirmation prompts and XSS-safe list refresh in `js/ui/teacher-lms-view.js`

**Checkpoint**: Admin dọn sạch dữ liệu rác `candidate_questions` & `question_reports` ngay trên web mà không cần mở Firebase Console.

---

## Phase 7: User Story 4 / GĐ 4 — Azota Tab-Switch Anti-Cheat Highlight & Mobile 375px Polish (Priority: P2)

**Goal**: Làm nổi bật trực quan cảnh báo chuyển tab / mất tiêu điểm (`tabSwitches`, `focusLossCount`) trên bảng điểm Azota của Giáo viên và tinh chỉnh hoàn thiện giao diện Mobile 375px.

**Independent Test**: Mở bảng giám sát Azota của một đề có học sinh chuyển tab → thấy huy hiệu cảnh báo nổi bật theo mức độ kèm số lần chuyển tab/rời cửa sổ; kiểm tra Mobile 375×812px ở cả Dark & Light mode đạt `scrollWidth <= innerWidth` và touch target `>= 44px`.

- [x] T017 [P] [US4] Highlight `tabSwitches` and `focusLossCount` anomalies with color-coded warning badges and summary counters on the Azota monitor table in `js/ui/teacher-analytics-azota.js`
- [x] T018 [P] [US4] Refine Mobile 375px touch targets (`>= 44px`), KaTeX overflow wrapping, and Dual-Theme spacing in `css/components.css`

**Checkpoint**: Bảng giám sát gian lận trực quan hơn cho giáo viên và trải nghiệm Mobile 375px không tràn ngang.

---

## Phase 8: Polish, Regression Verification & PWA Cache Sync

**Purpose**: Bổ sung regression test cho toàn bộ Phần II, đồng bộ PWA Cache version và kiểm chứng toàn diện.

- [x] T019 Add Phần II regression assertions (Rubric UI hook, Worker `/health` zero-secret contract, `#btn-run-deep-ai` 5/+3 gate, Azota tab-switch highlight) in `scripts/qa-check.mjs`
- [x] T020 Increment `CACHE_VERSION` (`thkc-quiz-v5.8.1` → `thkc-quiz-v5.9.0`) in `service-worker.js` per Constitution Principle IV
- [x] T021 Run `node scripts/qa-check.mjs` and verify 100% PASS, 0 console errors, Dark/Light parity, and Mobile 375px zero horizontal overflow

---

## Dependencies & Execution Order

### Phase Dependencies
- **Phase 1 (Setup/Regression)**: Không phụ thuộc — nên chạy đầu tiên để bảo vệ thành quả Vòng 2.
- **Phase 2 (P2 Audit Fixes)**: Độc lập với Phần II, có thể làm cùng đợt với Phase 1.
- **Phase 3 (GĐ 1 — Rubric UI)**, **Phase 4 (GĐ 2 — Worker `/health`)**, **Phase 5 (GĐ 5 — Token Gate 5/+3)**, **Phase 6 (GĐ 3 — Admin Cleanup)**, **Phase 7 (GĐ 4 — Azota & Mobile)**: Độc lập nhau về nghiệp vụ; lưu ý `js/ui/teacher-lms-view.js` được dùng chung ở GĐ 1, GĐ 2, GĐ 3 nên cần sửa tuần tự các đoạn trong file này để tránh xung đột.
- **Phase 8 (Polish & Cache Bump)**: Chạy sau cùng trước khi commit/deploy (`service-worker.js` chỉ bump 1 lần cho mỗi đợt phát hành).

### Parallel Opportunities
- Trong **Phase 2**: `T003`, `T004`, `T005` khác file/vùng — làm song song được.
- Trong **Phase 3 (GĐ 1)**: `T009` (`css/teacher.css`) làm song song với `T006–T008`.
- **Phase 5 (GĐ 5 — `student-ai-view.js`)** và **Phase 7 (GĐ 4 — `teacher-analytics-azota.js`, `css/components.css`)** hoàn toàn khác file với GĐ 1–3 nên có thể gom đợt song song.

---

## Implementation Strategy (Đề xuất Thứ tự & Gom Đợt)

1. **Đợt A — An toàn & Tiết kiệm Token ngay (Khuyến nghị làm trước)**:
   - **Phase 1 + Phase 2** (Regression Vòng 2 + 3 lỗi P2 nhỏ) + **Phase 5 / GĐ 5** (Khóa `#btn-run-deep-ai` mốc 5/+3 bài — chỉ 1 file `js/ui/student-ai-view.js`, tiết kiệm token ngay lập tức).
2. **Đợt B — Nâng tầm AI Giáo viên & Giám sát Hạ tầng (Ưu tiên cao)**:
   - **Phase 3 / GĐ 1** (Nút `🔍 AI Kiểm tra Đáp án & Phân loại` 1-chạm) + **Phase 4 / GĐ 2** (`GET /health` trên Worker + Thẻ giám sát 2-Key trong tab Admin).
3. **Đợt C — Quản trị & Hoàn thiện Trải nghiệm**:
   - **Phase 6 / GĐ 3** (Admin dọn 1-chạm `candidate_questions` & `question_reports`) + **Phase 7 / GĐ 4** (Cảnh báo chuyển tab Azota + Mobile 375px) + **Phase 8** (Regression Phần II + bump `service-worker.js`).
