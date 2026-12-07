# HANDOFF — E2E Audit Vòng 2 & Vá lỗi (cập nhật 2026-12-07 21:07 +07)

Dán nội dung file này vào khung chat mới để tiếp tục. Báo cáo đầy đủ: `C:\Users\54rrr\.gemini\antigravity\brain\30a844d5-7b2e-499b-afd5-8870b2b88a31\e2e_v2_audit_report.md`

## 1. Tình trạng tổng quát
- Đã chạy xong Cổng 0–4 của `specs/003-advanced-e2e-audit-and-growth/plan.md` trên https://onluyendevbythkc.click (không sửa code khi test).
- 3 tài khoản `[QA2]` đã **xóa vĩnh viễn khỏi Firebase Auth**. Lớp `6LSEJX`, `LEV6C5`, đề `305915` (`texam_305915_mxdaiu3g`), submissions, history đã xóa sạch (xác nhận 404).
- **Còn lại thuộc quyền Admin `thkcnpt@gmail.com` xóa** (user thường nhận 403):
  - `users/kociwF4JX8O3aLG65BYchyiGrin1`, `users/O7QbcqK4TtgwYQvqRN0QjGmRiLg1`, `users/zLjDC2qWSgWSoUeiRmsKRf4RyLl1`
  - `teacher_requests/kociwF4JX8O3aLG65BYchyiGrin1`
  - `question_reports/*`: 1 bản ghi câu `TOAN-HSDH-NB-000030` (payload XSS test) gửi từ uid `zLjDC2qWSgWSoUeiRmsKRf4RyLl1`
  - `candidate_questions`: chưa kiểm tra, cần Admin rà soát.

## 2. Kết quả kiểm thử
PASS: qa-check 12/12; SW `thkc-quiz-v5.8.0`; 0 console error; GeoGebra 3D; BẢNG ĐÁP ÁN cùng dòng 4/4; sửa tay đáp án; data-index 0..3; chấm `0,5`=`1/2` (10/10); 0 lặp thẻ đề/lịch sử; reset phiên; Hủy yêu cầu GV; cascade delete submissions; Red-Team 403 (teacher_exam_keys, PATCH role); XSS tên lớp & báo lỗi 0 alert; F5 draft Đề riêng; Mobile 375 Dark/Light; Lý/Tin/Anh.
Rotation `X-AI-Key-Slot` 1↔2 hoạt động.

FAIL/Chưa xác nhận:
- **P0** Proxy `thkc-gemini-proxy`: cả 2 key trả HTTP 400 từ Google (mọi model, kể cả probe lúc 21:07 sau khi user thêm 2 key). Chưa đo được HIT-EDGE/HIT-KV, parse-exam, evaluate-rubric (key_mismatch), explain-question, analyze-progress.
- **P1** `Sinh Đề AI Lấp Lỗ Hổng` báo 12 câu nhưng sinh 7.
- **P1** F5 giữa bài Tự luyện không khôi phục nháp.
- **P2** Part III thiếu đáp án bị gán "0" thay vì missingAnswer; nhãn `⏳ Chờ duyệt GV` sai sau đăng nhập lại; `knowledge-graph.service.js` tải ngay khi cold-load; badge geogebra "2D"; một số `$...$` thô ở màn xem lại.
- Chưa test được (giới hạn sandbox): Offline submit (`setOffline` không hỗ trợ), đọc file CSV tải về (blob bị ngắt) — logic CSV escape PASS trong qa-check.

## 3. Code đã vá (CHƯA commit/push/deploy)
- `cloudflare-worker/gemini-proxy.js`: failover khe key khi 400 `API_KEY_INVALID`/`HTTP_REFERRER`; trả `upstreamReason` + header `X-AI-Upstream-Reason` (không lộ key).
- `js/services/ai-diagnostic.service.js`: `generateAdaptiveRemedialQuiz` mặc định 12 câu, trần 6..20; focusSummary động.
- `js/quiz/controller.js`: lưu `questions` (≤60, không áp dụng assignment) vào draft; khôi phục bộ câu khi F5 (`let prepared`).
- `js/ui/ai-lms-dashboard.js`: đồng bộ `fetchMyTeacherRequest` cập nhật nhãn nút GV (`teacherReqSyncUid`).
- `js/services/exam-ingest.service.js`: `lookupTableAnswer` không fallback `byNum` khi bảng đáp án có phân phần; Part III chỉ nhận string.
- `service-worker.js`: `CACHE_VERSION = 'thkc-quiz-v5.8.1'`.
- `node scripts/qa-check.mjs` sau vá: 12 PASSED, 0 FAILED. Chưa viết test hồi quy riêng cho các vá; probe parse thử bằng node thất bại do import https (cần mock).

## 4. Việc cần làm tiếp
1. Review `git diff`, commit & push `main` (CI/CD deploy Worker + Pages). Không deploy khi chưa được user yêu cầu rõ.
2. Sau deploy: tạo 1 user tạm qua Identity Toolkit (API key public trong `js/core/firebase.js`), gọi proxy với header `Origin: https://onluyendevbythkc.click`, đọc `X-AI-Upstream-Reason` để chốt nguyên nhân 400 (nghi: Origin/PoP geolocation `FAILED_PRECONDITION`, key sai/hạn chế Referrer, hoặc payload `thinkingConfig`). Xóa user tạm ngay (accounts:delete). Cân nhắc xem Cloudflare real-time logs.
3. Khi proxy OK: chạy lại Cổng 2 bằng script `C:\Users\54rrr\.gemini\antigravity\brain\30a844d5-7b2e-499b-afd5-8870b2b88a31\scratch\e2e_gate2_gate3.mjs` (cần tài khoản ảo mới, vì 3 tài khoản cũ đã xóa) → chấm 10 câu, key_mismatch 2/2, slot 1/2, HIT <150ms; dọn tài khoản sau test.
4. Thêm regression vào `scripts/qa-check.mjs` cho 5 bản vá (12 câu remedial, draft questions, missingAnswer Part III, worker 400 failover).
5. Nhờ Admin dọn các bản ghi ở mục 1; xử lý các P2 còn lại; sau đó triển khai Phần II (4 tính năng: AI Kiểm tra đáp án, `GET /health`, dọn candidate/report cho Admin, cảnh báo chuyển tab/mobile) theo plan.md.

## 5. Ràng buộc quan trọng
- Reply tiếng Việt; sửa nhỏ gọn; plan + chờ duyệt khi đụng ≥3 file, `service-worker.js`, `cloudflare-worker/`, `firestore.rules`; không in/ghi secret; không read-all file lớn (`index.html`, `teacher-lms-view.js`, `firestore.rules`...); `firestore.rules` phải qua subagent `firestore-rules-author`.
- Duyệt GV cần Admin `thkcnpt@gmail.com` bấm tay (lần trước phải sửa role trong Firebase Console).
- Mật khẩu tài khoản QA cũ `Qa2Test#2026!` (đã vô hiệu). Browser subagent cũ: `e68a7947-9d73-4eb2-801e-8a5600ac7b94` (không còn cần).
