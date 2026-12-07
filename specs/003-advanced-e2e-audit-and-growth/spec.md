# Feature Specification: Advanced E2E Verification (Round 2) & Next-Gen System Growth

**Feature Branch**: `003-advanced-e2e-audit-and-growth`  
**Created**: 2026-12-07  
**Status**: Planned  
**Input**: Kế hoạch kiểm thử người dùng thật Vòng 2 chi tiết và sâu hơn Vòng 1 (xác minh 100% các bản vá `v5.8.0`, chấm điểm trực tiếp độ chính xác cụm AI Dual-Key mới sau khi nạp 2 API keys, thêm kịch bản bảo mật/offline/mobile/tải nặng), đồng thời định hình kế hoạch phát triển các tính năng giá trị cao tiếp theo cho hệ thống `ontap`.

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Live Regression Verification of All Round-1 Fixes (Priority: P1)

Xác minh trực tiếp trên môi trường thật `https://onluyendevbythkc.click` (sau khi push bản `v5.8.0` và nạp 2 Secrets lên Cloudflare Worker) rằng toàn bộ 13 lỗi/hạn chế ở Vòng 1 đã được triệt tiêu hoàn toàn:
- Đề riêng GV có `BẢNG ĐÁP ÁN` cùng dòng (`Phần I: 1A 2B`, `Phần II: 1: Đ-Đ-S-Đ`, `Phần III: 1: 1/2`) tách chuẩn 100% ngay lần đầu.
- Sửa tay câu thiếu đáp án trong `✏️ Sửa / Ảnh` xóa sạch `missingAnswer` và phát hành được ngay.
- Học sinh mở Đề riêng chọn mượt 100% phương án Phần I (`data-index="0..3"`), nộp bài xem điểm + lời giải đúng cấu hình.
- Danh sách đề Lớp học và Lịch sử gần đây hiển thị đúng số lượng, 0 thẻ lặp; đổi tài khoản reset sạch form & tab.
- Xóa đề thi dọn sạch cả sub-collection `assignments/{examId}/submissions/*`.

**Independent Test**: Chạy lại toàn bộ kịch bản 3 tài khoản ảo (`GV`, `HS1`, `HS2`) trên `v5.8.0` với `0` lỗi P0/P1 tái diễn và dọn sạch 100% dữ liệu ảo sau khi test.

---

### User Story 2 — Deep AI Accuracy & Dual-Key Resilience Benchmark (Priority: P1)

Thực hiện trọn vẹn bài sát hạch **AI Benchmark 10 câu đa môn** (mà Vòng 1 bị chặn bởi `HTTP 401`) qua cụm **2 API Key** trên `thkc-gemini-proxy`:
1. **Đo cân bằng tải & Cache 2 tầng**: Xác minh header `X-AI-Key-Slot` luân phiên giữa khe `1` và `2` ở các lượt `MISS`, và lượt gọi lại cùng câu/phương án sai đạt `X-AI-Cache: HIT-EDGE` / `HIT-KV` (< 100ms, 0 Gemini quota).
2. **Đo độ chính xác Bóc tách đề (`parse-exam`)**: Gửi đề hỗn hợp bị vỡ định dạng (dính dòng, thiếu chữ cái, có công thức LaTeX phức tạp) $\rightarrow$ chấm tỷ lệ tách đúng cấu trúc 3 phần, bảo toàn công thức và gán đúng `topicId`.
3. **Đo độ chính xác Phân loại mức độ & Bắt lỗi đáp án sai (`evaluate-rubric`)**: Gửi 8–10 câu trải đều Toán, Vật lý, Hóa học, Tin học, Tiếng Anh từ `NB` đến `VDC`, cố tình gài **2 câu sai đáp án gốc của giáo viên** $\rightarrow$ kiểm tra AI có tự giải đúng và bật cờ `key_mismatch` chuẩn xác không.
4. **Đo chất lượng Sư phạm Gia sư Socratic (`explain-question`) & Phân tích sâu (`analyze-progress`)**: Đánh giá lời giải thích 3 ý theo tiêu chí chuẩn chương trình GDPT 2018, không ảo giác công thức, và xác nhận `analyze-progress` không bị cache nhầm giữa các học sinh.

**Independent Test**: Toàn bộ 4 action (`parse-exam`, `evaluate-rubric`, `explain-question`, `analyze-progress`) trả HTTP `200`, độ chính xác giải đề $\ge 90\%$, bắt được 2/2 câu gài sai đáp án, và lần gọi cache thứ 2 đạt `HIT-EDGE`/`HIT-KV`.

---

### User Story 3 — Adversarial Security, Offline Resilience, Mobile 375px & Multi-Subject Deep Test (Priority: P2)

Mở rộng độ phủ kiểm thử vượt xa Vòng 1 để tìm các lỗi ẩn ở biên (edge cases):
- **Kiểm thử Bảo mật Chủ động (Red-Team)**:
  - Học sinh chưa nộp bài cố đọc trực tiếp `teacher_exam_keys/{examId}` $\rightarrow$ bắt buộc Firestore trả `PERMISSION_DENIED`.
  - Học sinh cố tự ghi `role: 'teacher'` lên `users/{uid}` $\rightarrow$ bắt buộc `PERMISSION_DENIED`.
  - Chèn payload XSS vào Tên lớp, Tên hiển thị, Ghi chú báo lỗi, và công thức CSV (`=cmd|'/c calc'!A0`) $\rightarrow$ xác nhận vô hiệu hóa 100%.
- **Kiểm thử Mất mạng / Chập chờn (Offline-First PWA)**:
  - Ngắt mạng giữa lúc học sinh đang làm bài $\rightarrow$ nộp bài $\rightarrow$ xác nhận lưu hàng đợi `offline.service.js` (`thkc_offline_queue`), mở lại mạng $\rightarrow$ tự động `flushQueue` đồng bộ lên Firestore không mất điểm.
  - F5 tải lại trang giữa lúc đang làm bài thi $\rightarrow$ xác nhận khôi phục bản nháp (`thkc_quiz_draft_v1_*`) giữ nguyên đáp án & đồng hồ.
- **Kiểm thử Đa thiết bị & Đa môn**:
  - Kiểm tra bố cục Mobile dọc **375×812px** (cả Dark & Light mode): 0 tràn ngang (`scrollWidth <= clientWidth`), công thức KaTeX dài cuộn gọn trong card, vùng chạm $\ge 44\text{px}$.
  - Kiểm tra thêm các môn ngoài Toán (Vật lý, Tin học, Tiếng Anh) + câu hỏi có hình ảnh & mô hình 3D GeoGebra thật.

---

### User Story 4 — Next-Gen Product Evolution Roadmap (Phát triển Hệ thống) (Priority: P2/P3)

Đề xuất và thiết kế sẵn 4 trụ cột phát triển tiếp theo dựa trên dữ liệu kiểm toán thực tế để nâng tầm sản phẩm từ mức "hoạt động tốt" lên "sẵn sàng vận hành quy mô toàn trường / thi KHKT":
1. **Bảng Điều Khiển Sức Khỏe AI & Quota (Admin AI Telemetry)**: Endpoint nhẹ trên Worker (`GET /health`) + thẻ trạng thái trong tab Admin hiển thị trạng thái 2 khe API Key, tỷ lệ Cache Hit (Edge/KV) và số lượt lỗi mà không lộ key.
2. **Nút Chấm Rubric AI & Kiểm tra Đáp án Lệch 1-Chạm (On-Demand Rubric Audit)**: Đưa tính năng `evaluate-rubric` từ chạy ngầm thành nút bấm chủ động ngay trên màn hình xem trước `Đưa đề riêng`, giúp giáo viên phát hiện ngay câu gõ nhầm đáp án (`⚠️ Nghi lệch đáp án gốc`) **trước khi** phát hành cho học sinh.
3. **Công cụ Quản trị Dọn rác & Vòng đời Dữ liệu cho Admin**: Cho phép Admin xem & xóa 1-chạm các bản ghi rác/test (`candidate_questions`, `question_reports` đã xử lý) ngay trong giao diện web thay vì phải mở Firebase Console thủ công.
4. **Giám sát Phòng thi Thời gian thực (Live Exam Pulse) & Chống gian lận nâng cao**: Hiển thị trực quan cảnh báo chuyển tab / mất tiêu điểm (`tabSwitches`, `focusLossCount`) kèm mốc thời gian bất thường ngay trên bảng điểm Azota của Giáo viên.
