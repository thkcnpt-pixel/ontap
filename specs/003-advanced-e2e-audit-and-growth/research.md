# Phase 0 Research: Advanced E2E Verification & Growth Architecture

## 1. Tại sao Vòng 2 phải kiểm thử sâu hơn Vòng 1 ở 4 trục mới?

- **Decision**: Bổ sung 4 trục kiểm thử chuyên sâu chưa chạy được hoặc chưa chạm tới ở Vòng 1: **(1) AI Benchmark thực tế trên Dual-Key**, **(2) Red-Team Firestore Rules**, **(3) Offline/Reload Recovery**, và **(4) Mobile 375px Dual-Theme & Đa môn/GeoGebra thật**.
- **Rationale**:
  - Ở Vòng 1, `thkc-gemini-proxy` bị `HTTP 401` nên toàn bộ lõi AI Cloud (`parse-exam`, `evaluate-rubric`, `explain-question`, `analyze-progress`, KV/Edge Cache) chưa được chấm điểm thực tế.
  - Các lỗi khó chịu nhất trên môi trường trường học thực tế (mạng Wi-Fi yếu lúc cả lớp cùng nộp bài, học sinh lỡ tay F5 trên điện thoại, học sinh tò mò mở F12 tìm đáp án, hoặc hiển thị vỡ trên màn hình iPhone SE 375px) chỉ lộ ra khi test chủ động các tình huống biên này.
- **Alternatives considered**: Chỉ chạy lại `qa-check.mjs` trên máy local — không đủ vì không xác minh được mạng thật, Service Worker `v5.8.0` nâng cấp trên trình duyệt thật, và hành vi thật của Gemini 3.5 Flash-Lite qua Cloudflare Edge.

## 2. Thiết kế Bộ Câu Hỏi Sát Hạch AI (10 Câu Đa Môn Có Gài Bẫy)

- **Decision**: Dùng bộ 10 câu mới hoàn toàn (tránh trùng cache KV) chia làm 3 nhóm kiểm định:
  - **Nhóm A — Phân loại 4 bậc nhận thức (4 câu Toán & Vật lý)**: 1 câu `NB` (1 bước thay công thức), 1 câu `TH` (2 bước biến đổi), 1 câu `VD` (3–4 bước kết hợp), 1 câu `VDC` (hàm hợp / phương trình vi phân $\ge 5$ bước).
  - **Nhóm B — Bẫy sai đáp án gốc của Giáo viên (2 câu)**:
    1. Toán Phần I: $\int_0^1 2x\,dx$ (đúng là `1`, cố tình gán đáp án GV là `2`).
    2. Hóa/Lý Phần III: bài tính số mol hoặc vận tốc đơn giản (cố tình gán đáp án sai lệch > 20%).
  - **Nhóm C — Đa môn & Văn bản vỡ định dạng (4 câu)**: 1 câu Tin học (lần vết vòng lặp Python), 1 câu Tiếng Anh (đọc hiểu suy luận hàm ý), 1 câu Toán Phần II Đúng/Sai 4 ý a-b-c-d dính dòng, 1 câu Hóa học có ký hiệu chỉ số dưới/trên.
- **Rationale**: Đo được đồng thời cả 4 năng lực cốt lõi của hệ thống AI (tách cấu trúc, giải đúng toán/lý/hóa/tin/anh, phân loại chuẩn 4 mức NB-TH-VD-VDC, và bắt lỗi đáp án sai `key_mismatch`).

## 3. Lộ Trình Phát Triển Tiếp Theo (Ưu tiên Giá trị Cao / Chi phí Thấp)

- **Decision**: Chọn 4 hạng mục phát triển giữ nguyên kiến trúc **Serverless 0-bundler** và **0 chi phí hạ tầng tăng thêm**:
  1. **On-Demand AI Rubric & Key-Check ngay trước khi phát hành đề riêng**: Tái sử dụng trực tiếp hàm `evaluateQuestionsWithRubric` đã có sẵn trong `js/services/difficulty-rubric.service.js`, chỉ thêm nút bấm UI và huy hiệu cảnh báo `⚠️ Nghi lệch đáp án` tại khung xem trước của `teacher-lms-view.js`.
  2. **Worker Health & Key-Pool Telemetry (`GET /health`)**: Thêm route nhẹ trên `gemini-proxy.js` (chỉ trả số lượng key đang cấu hình, số khe đang khỏe/cooldown, phiên bản worker — tuyệt đối không lộ key) để Admin kiểm tra sức khỏe AI trong 1 giây.
  3. **Admin Cleanup Panel cho `candidate_questions` & `question_reports`**: Thêm nút xóa bản ghi (chỉ hiện khi `isAdmin`) giúp quản trị viên dọn kho ứng viên/báo lỗi trực tiếp trên web.
  4. **Cải thiện Trải nghiệm Chống Gian Lận & Mobile**: Hiển thị rõ huy hiệu cảnh báo chuyển tab trên thẻ bài nộp của giáo viên và tối ưu trải nghiệm F5/Offline toast.
- **Rationale**: Tận dụng tối đa các module lõi đã xây rất tốt của `ontap` (như `difficulty-rubric.service.js`, `teacher-analytics-azota.js`, `gemini-proxy.js`) để tạo bước nhảy vọt về trải nghiệm thực chiến cho cả Giáo viên và Ban giám khảo KHKT.
