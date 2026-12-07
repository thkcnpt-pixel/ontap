# Tasks: E2E Audit Remediation & Dual-Key AI Proxy Upgrade

**Input**: Design documents from `/specs/002-e2e-audit-multi-key-upgrade/`  
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/gemini-proxy-contract.md`  
**Tests**: Included as regression checks in `scripts/qa-check.mjs` per `plan.md`.

---

## Phase 1: Setup & Tracking

- [x] T001 Verify feature design artifacts (`spec.md`, `plan.md`, `research.md`, `data-model.md`, `contracts/gemini-proxy-contract.md`, `quickstart.md`) in `specs/002-e2e-audit-multi-key-upgrade/`

---

## Phase 2: User Story 1 — Dual-Key Resilient Gemini AI Proxy (Priority: P1 / P0) 🎯 MVP

**Goal**: Nâng cấp Cloudflare Worker Proxy hỗ trợ cụm 2 API Key (`GEMINI_API_KEY`, `GEMINI_API_KEY_2`) với xoay vòng cân bằng tải Round-Robin và tự động dự phòng tức thì khi 1 key gặp `401/403/429/500/503`.

**Independent Test**: Giả lập Key #1 lỗi `401` hoặc `429` $\rightarrow$ Worker tự động chuyển sang Key #2 trong cùng 1 request và trả HTTP `200` kèm `X-AI-Key-Slot: 2`; khi cả 2 key khỏe thì chia tải luân phiên `1` / `2`.

- [x] T002 [US1] Implement `resolveApiKeyPool`, `pickOrderedKeySlots` (citing `data-model.md` `WorkerKeyPoolState.keys`, `WorkerKeyPoolState.rrCursor`, `WorkerKeyPoolState.keyCooldownUntil`), and multi-key failover + model fallback loop with `X-AI-Key-Slot` header in `cloudflare-worker/gemini-proxy.js`
- [ ] T003 [US1] Configure `GEMINI_API_KEY` and `GEMINI_API_KEY_2` Worker Secrets and deploy `thkc-gemini-proxy` via `wrangler` (never hardcode keys in source) — *Chờ user đăng nhập Cloudflare (`wrangler login` hoặc Cloudflare Dashboard) để nạp 2 secrets*

---

## Phase 3: User Story 2 — Seamless Custom Teacher Exam Authoring, Parsing & Student Taking (Priority: P1 / P0)

**Goal**: Xóa sổ hoàn toàn lỗi `data-index="undefined"` trên Phần I Đề riêng GV, xóa cờ `missingAnswer` khi giáo viên sửa tay trong modal, đọc chuẩn `BẢNG ĐÁP ÁN` cùng dòng, và đồng bộ rõ chế độ hiển thị Điểm & Đáp án.

**Independent Test**: Dán đề có `BẢNG ĐÁP ÁN` dạng `Phần I: 1A 2B` $\rightarrow$ ghép đủ đáp án; sửa tay câu thiếu đáp án trong modal $\rightarrow$ lưu & phát hành được ngay; học sinh mở Đề riêng chọn được A/B/C/D (`data-index="0..3"`).

- [x] T004 [P] [US2] Harden MCQ option index fallback (`Number.isInteger(opt?.index) ? opt.index : pos`) citing `data-model.md` `NormalizedMcqOption.index` in `js/quiz/renderer.js`
- [x] T005 [P] [US2] Ensure explicit `index: idx` on parsed MCQ options (citing `data-model.md` `NormalizedMcqOption.index`) and fix inline part-header parsing (`Phần I: 1A 2B`, `Phần II: 1: Đ-Đ-S-Đ`, `Phần III: 1: 1/2`) in `parseAnswerTableSection` in `js/services/exam-ingest.service.js`
- [x] T006 [US2] Clear `missingAnswer`/`answerWarning` and attach `index` on MCQ options when saving in `openQuestionEditor`, plus sync default `answerVisibility` with `scoreVisibility` in `js/ui/teacher-lms-view.js`

---

## Phase 4: User Story 3 — Race-Condition-Free UI, Clean Session Isolation & Complete Firestore Cleanup (Priority: P2)

**Goal**: Triệt tiêu hoàn toàn hiện tượng nhân đôi thẻ đề & thẻ lịch sử, dọn sạch sub-collection `submissions/*` khi xóa đề, cách ly sạch trạng thái input/tab khi đổi tài khoản, và xử lý các lỗi UX nhỏ.

**Independent Test**: Mở trang chủ Học sinh không lặp thẻ đề/lịch sử; đăng xuất đổi tài khoản reset sạch input & tab; xóa đề thi dọn sạch sub-collection `submissions/*` trước khi xóa doc cha.

- [x] T007 [P] [US3] Add monotonic `classroomWidgetSeq` render guard + deduplication in `refreshStudentClassroomWidget`, immediate `#btn-request-teacher-label` reset after cancel, and clean `displayName` prefill in `js/ui/ai-lms-dashboard.js`
- [x] T008 [P] [US3] Add monotonic `historyRenderSeq` render guard in `refreshHomeHistory` and reset `#input-exam-code`, `#input-class-code`, `#input-student-fullname`, and student home tab on logout in `js/app.js`
- [x] T009 [P] [US3] Cascade-delete `assignments/{examId}/submissions/*` in batches before deleting parent `assignments/{examId}` (citing `data-model.md` Deletion Order) in `js/services/classroom.service.js`
- [x] T010 [P] [US3] Fix `.btn-view-analytics` immediate tab switch & scroll and add explicit toast feedback on `Công bố kết quả` in `js/ui/teacher-lms-view.js`
- [x] T011 [P] [US3] Align AI remedial quiz question count (12 questions matching button label) in `js/ui/student-ai-view.js` and fix trailing double-period `..` in local diagnostic fallback in `js/services/ai-diagnostic.service.js`

---

## Phase 5: Polish, PWA Cache Gate & Regression Verification

- [x] T012 Bump `CACHE_VERSION` to `'thkc-quiz-v5.8.0'` in `service-worker.js`
- [x] T013 Add automated regression tests for Dual-Key Failover, inline-header `BẢNG ĐÁP ÁN`, MCQ `index` normalization, and `missingAnswer` cleanup in `scripts/qa-check.mjs` and run `node scripts/qa-check.mjs`
- [ ] T014 Run live smoke verification against `https://thkc-gemini-proxy.thkc-ontap.workers.dev` and confirm zero secret leakage in repository

---

## Dependencies & Execution Order

- **US1 (T002–T003)**: Độc lập hoàn toàn với Frontend; triển khai đầu tiên để phục hồi AI Cloud ngay.
- **US2 (T004–T006)** & **US3 (T007–T011)**: Có thể chỉnh sửa song song các file độc lập (`renderer.js`, `exam-ingest.service.js`, `ai-lms-dashboard.js`, `app.js`, `classroom.service.js`, `student-ai-view.js`, `ai-diagnostic.service.js`), sau đó gộp sửa `teacher-lms-view.js` (T006 + T010).
- **Phase 5 (T012–T014)**: Chạy sau khi toàn bộ code edits hoàn tất.
