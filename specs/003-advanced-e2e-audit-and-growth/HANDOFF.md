# HANDOFF — E2E Audit Vòng 2 & Vá lỗi (cập nhật 2026-12-07 21:50 +07)

Dán nội dung file này vào khung chat mới để tiếp tục. Báo cáo đầy đủ: `C:\Users\54rrr\.gemini\antigravity\brain\30a844d5-7b2e-499b-afd5-8870b2b88a31\e2e_v2_audit_report.md`

## 1. Tình trạng tổng quát
- Đã chạy xong Cổng 0–4 của `specs/003-advanced-e2e-audit-and-growth/plan.md` trên https://onluyendevbythkc.click (không sửa code khi test).
- 3 tài khoản `[QA2]` đã **xóa vĩnh viễn khỏi Firebase Auth**. Lớp `6LSEJX`, `LEV6C5`, đề `305915` (`texam_305915_mxdaiu3g`), submissions, history đã xóa sạch (xác nhận 404).
- **Còn lại thuộc quyền Admin `thkcnpt@gmail.com` xóa** (user thường nhận 403):
  - `users/kociwF4JX8O3aLG65BYchyiGrin1`, `users/O7QbcqK4TtgwYQvqRN0QjGmRiLg1`, `users/zLjDC2qWSgWSoUeiRmsKRf4RyLl1`, `users/ojPpnjW6r9WV2yPUqL7gSmYag1W2` (tài khoản Auth & history đã xóa sạch 200)
  - `teacher_requests/kociwF4JX8O3aLG65BYchyiGrin1`
  - `question_reports/*`: 1 bản ghi câu `TOAN-HSDH-NB-000030` (payload XSS test) gửi từ uid `zLjDC2qWSgWSoUeiRmsKRf4RyLl1`
  - `candidate_questions`: chưa kiểm tra, cần Admin rà soát.

## 2. Kết quả kiểm thử
PASS: qa-check 12/12; SW `thkc-quiz-v5.8.1`; 0 console error; GeoGebra 3D; BẢNG ĐÁP ÁN cùng dòng 4/4; sửa tay đáp án; data-index 0..3; chấm `0,5`=`1/2` (10/10); 0 lặp thẻ đề/lịch sử; reset phiên; Hủy yêu cầu GV; cascade delete submissions; Red-Team 403 (teacher_exam_keys, PATCH role); XSS tên lớp & báo lỗi 0 alert; F5 draft Đề riêng & Tự luyện (đã xác nhận khôi phục 2 câu + toast); Sinh Đề AI đúng 12 câu (0.54s); Mobile 375 Dark/Light; Lý/Tin/Anh.
**Cổng 2 AI Dual-Key (sau `6f7b059` & `21e2e96` cố định `placement.region: gcp:us-west1`):**
- 100% HTTP 200 (0 lỗi `LOCATION_UNSUPPORTED` / `HKG`); Rotation `X-AI-Key-Slot` 1↔2 hoạt động.
- `explain-question`: `MISS` (1.44s) → `HIT-EDGE` (284ms); hiển thị KaTeX đẹp trên web thật (3.46s).
- `parse-exam`: tách chuẩn 4/4 câu vỡ định dạng (`part1:1, part2:1, part3:2`).
- `evaluate-rubric`: 10 câu đa môn, bắt bẫy `key_mismatch` **2/2 (100%)**, phân mức NB–VDC 9/10.
- `analyze-progress`: HTTP 200 (2.35s), lộ trình 3 bước cá nhân hóa.

Còn lại / Chưa test được:
- **P2**: `knowledge-graph.service.js` tải ngay khi cold-load; badge geogebra "2D"; một số `$...$` hoặc markdown `**...**` thô ở màn xem lại/Gia sư AI.
- Giới hạn sandbox: Offline submit (`setOffline` không hỗ trợ), đọc file CSV tải về (logic CSV escape PASS trong qa-check).

## 3. Code đã deploy (`main`: `d1c4fe3` → `6f7b059` → `21e2e96`)
- `cloudflare-worker/gemini-proxy.js`: bỏ `thinkingBudget: 0` (fix `400 INVALID_ARGUMENT`), lọc `temperature`/`topP`/`topK` cho Gemini 3.5+/3.6, `FALLBACK_MODEL = 'gemini-3.6-flash'`, failover 400 key/precondition, trả `upstreamReason` + `upstreamMessage` (ẩn key) + `X-AI-Colo`.
- `cloudflare-worker/wrangler.jsonc` & `.github/workflows/deploy-worker.yml`: cố định `placement.region: "gcp:us-west1"` và nâng `wrangler@4` (fix dứt điểm `400 LOCATION_UNSUPPORTED` từ `HKG`).
- `js/services/ai-diagnostic.service.js`, `js/quiz/controller.js`, `js/ui/ai-lms-dashboard.js`, `js/services/exam-ingest.service.js`, `service-worker.js` (`thkc-quiz-v5.8.1`).

## 4. Việc cần làm tiếp
1. Thêm regression vào `scripts/qa-check.mjs` cho các bản vá Vòng 2 (12 câu remedial, draft questions, missingAnswer Part III, worker payload/failover).
2. Nhờ Admin `thkcnpt@gmail.com` dọn các bản ghi ở mục 1; xử lý các P2 còn lại.
3. Triển khai Phần II theo `plan.md` gồm **5 hạng mục**:
   - GĐ 1: Nút `🔍 AI Kiểm tra Đáp án & Phân loại` 1-chạm.
   - GĐ 2: `GET /health` & Thẻ giám sát 2 API Key.
   - GĐ 3: Công cụ dọn `candidate_questions` & `question_reports` cho Admin.
   - GĐ 4: Nâng cấp cảnh báo chuyển tab & tinh chỉnh Mobile.
   - **GĐ 5 (Mới)**: Khóa nút **Chạy Phân Tích AI** (`#btn-run-deep-ai`) đến khi học sinh hoàn thành **5 bài kiểm tra thực tế** lần đầu; sau mỗi lần phân tích AI, cần làm thêm **+3 bài mới** mới mở khóa lại (tiết kiệm token, Radar/IRT cục bộ vẫn chạy 0 token).

## 5. Ràng buộc quan trọng
- Reply tiếng Việt; sửa nhỏ gọn; plan + chờ duyệt khi đụng ≥3 file, `service-worker.js`, `cloudflare-worker/`, `firestore.rules`; không in/ghi secret; không read-all file lớn (`index.html`, `teacher-lms-view.js`, `firestore.rules`...); `firestore.rules` phải qua subagent `firestore-rules-author`.
- Duyệt GV cần Admin `thkcnpt@gmail.com` bấm tay (lần trước phải sửa role trong Firebase Console).
- Mật khẩu tài khoản QA cũ `Qa2Test#2026!` (đã vô hiệu). Browser subagent cũ: `e68a7947-9d73-4eb2-801e-8a5600ac7b94` (không còn cần).
