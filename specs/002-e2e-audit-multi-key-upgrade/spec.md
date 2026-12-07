# Feature Specification: E2E Audit Remediation & Dual-Key AI Proxy Upgrade

**Feature Branch**: `002-e2e-audit-multi-key-upgrade`  
**Created**: 2026-12-07  
**Status**: Planned  
**Input**: Khắc phục triệt để toàn bộ lỗi P0–P2 phát hiện từ chiến dịch Kiểm toán Người dùng thật (E2E Audit trên `onluyendevbythkc.click`), đồng thời nâng cấp Cloudflare Worker Gemini Proxy hỗ trợ cụm 2 API Key (xoay vòng cân bằng tải & tự động dự phòng khi chạm quota/lỗi key).

---

## User Scenarios & Testing *(mandatory)*

### User Story 1 — Dual-Key Resilient Gemini AI Proxy (Priority: P1 / P0)

Giáo viên và học sinh sử dụng các tính năng AI trực tuyến (`Bóc Tách Bằng AI`, chấm mức độ Rubric & phát hiện sai đáp án gốc `key_mismatch`, Gia sư Socratic giải thích câu sai, phân tích tiến trình sâu). Hệ thống Cloudflare Worker sử dụng **2 Gemini API Key** chạy song song (xoay vòng cân bằng tải + tự động chuyển đổi dự phòng tức thì nếu 1 key gặp `401/403/429/503`) để nâng gấp đôi hạn mức RPM/RPD và loại bỏ hoàn toàn tình trạng sập toàn bộ AI (`HTTP 401`) khi 1 key gặp sự cố.

**Independent Test**: Gửi các yêu cầu `parse-exam`, `evaluate-rubric`, `explain-question` qua Worker khi: (a) cả 2 key đều sống (phân tải đều, cache KV/Edge hoạt động); (b) 1 key bị sai/chạm `429` (Worker tự failover sang key thứ 2 trong cùng 1 request, người dùng vẫn nhận HTTP `200`).

---

### User Story 2 — Seamless Custom Teacher Exam Authoring, Parsing & Student Taking (Priority: P1 / P0)

Giáo viên đưa đề riêng lên hệ thống (dán văn bản Word có `BẢNG ĐÁP ÁN` cuối đề hoặc sửa tay trong hộp thoại `✏️ Sửa / Ảnh`), phát hành Mã Đề 6 số và giao cho lớp. Học sinh mở đề làm mượt mà cả 3 phần (Phần I Trắc nghiệm 4 lựa chọn, Phần II Đúng/Sai, Phần III Trả lời ngắn) và xem điểm/lời giải đúng theo cấu hình của giáo viên.

**Independent Test**:
1. Dán đề có khối `BẢNG ĐÁP ÁN` dạng `Phần I: 1A 2B` / `Phần II: 1: Đ-Đ-S-Đ` / `Phần III: 1: 1/2` $\rightarrow$ `Bóc Tách Nhanh` ghép đúng 100% đáp án không báo thiếu.
2. Nếu đề gốc thiếu đáp án, giáo viên mở `✏️ Sửa / Ảnh` bổ sung đáp án và lưu $\rightarrow$ cờ `missingAnswer` được xóa sạch, phát hành đề thành công ngay lần bấm đầu tiên.
3. Học sinh vào làm Đề riêng vừa phát hành $\rightarrow$ các phương án A/B/C/D ở Phần I có `data-index="0..3"` chuẩn, click chọn mượt mà và chấm điểm chính xác.
4. Khi giáo viên chọn chế độ công bố điểm & đáp án phù hợp, giao diện hiển thị rõ ràng, nhất quán giữa cấu hình Điểm và cấu hình Đáp án/Lời giải.

---

### User Story 3 — Race-Condition-Free UI, Clean Session Isolation & Complete Firestore Cleanup (Priority: P2)

Học sinh và giáo viên chuyển đổi tab, làm mới trang hoặc đăng xuất/đổi tài khoản trên cùng một trình duyệt mà không bao giờ gặp hiện tượng nhân đôi thẻ đề thi, nhân đôi lịch sử làm bài, dính dữ liệu form của tài khoản trước, hay để lại bản ghi `submissions` mồ côi khi xóa đề.

**Independent Test**:
1. Đăng nhập Học sinh có lớp đã duyệt $\rightarrow$ danh sách đề của lớp và danh sách `Lịch sử gần đây` chỉ hiển thị đúng 1 bản duy nhất cho mỗi mục (0 thẻ trùng).
2. Đăng xuất Học sinh A và đăng nhập Học sinh B trên cùng tab $\rightarrow$ tab trang chủ về mặc định, ô nhập Mã Đề / Mã Lớp / Họ tên được reset sạch và tự điền đúng `displayName` của Học sinh B.
3. Giáo viên xóa một đề thi đã có bài nộp $\rightarrow$ hệ thống dọn sạch cả sub-collection `assignments/{examId}/submissions/*` cùng `exam_codes`, `teacher_exams`, `teacher_exam_keys`.

---

## Functional Requirements

- **FR-001 (Dual-Key Worker Pool)**: `cloudflare-worker/gemini-proxy.js` PHẢI đọc danh sách khóa từ các Worker Secrets (`GEMINI_API_KEY`, `GEMINI_API_KEY_2`, và hỗ trợ mở rộng mảng phân tách dấu phẩy `GEMINI_API_KEYS` nếu có — không bao giờ lưu khóa trong mã nguồn). Worker phân phối tải xoay vòng (Round-Robin / Hash) và tự động failover sang khóa còn lại ngay trong cùng request khi gặp HTTP `401`, `403`, `429`, `500`, `503`, kèm mạch ngắt tạm thời (cooldown memory) cho khóa lỗi.
- **FR-002 (MCQ `option.index` Hardening)**: Cả 3 lớp `exam-ingest.service.js`, `shuffle.js`, và `renderer.js` PHẢI bảo đảm mọi phương án MCQ luôn có số nguyên `index` hợp lệ (`0..N-1`), tuyệt đối không thể sinh ra `data-index="undefined"` trên DOM.
- **FR-003 (Clear `missingAnswer` on Manual Edit)**: Khi giáo viên lưu câu hỏi trong `openQuestionEditor` (`js/ui/teacher-lms-view.js`), hệ thống PHẢI xóa cờ `missingAnswer` và `answerWarning` khi câu hỏi đã có đáp án hợp lệ.
- **FR-004 (Inline Part Header in `BẢNG ĐÁP ÁN`)**: `parseAnswerTableSection` trong `js/services/exam-ingest.service.js` PHẢI tách được tiêu đề phần và nội dung đáp án nằm trên **cùng một dòng** (ví dụ: `Phần I: 1A 2B`, `Phần II. 1: Đ-Đ-S-Đ`, `Phần III - Câu 1: 1/2`).
- **FR-005 (Score vs Answer Visibility UX Sync)**: Tại form phát hành Đề Ma trận & Đề riêng, đồng bộ rõ ràng tùy chọn hiển thị Điểm và hiển thị Đáp án/Lời giải (khi GV chọn "Hiện điểm ngay" mà chưa khóa riêng đáp án, hoặc hiển thị rõ bộ chọn `answerVisibility` ngay cạnh `scoreVisibility` để tránh hiểu nhầm bị khóa ngầm).
- **FR-006 (Async Render Epoch / Deduplication)**: `refreshStudentClassroomWidget()` (`js/ui/ai-lms-dashboard.js`) và `refreshHomeHistory()` (`js/app.js`) PHẢI gắn bộ đếm phiên render (`renderSeq`) để hủy kết quả của các lời gọi `async` cũ bị chồng lấn, chấm dứt hoàn toàn lỗi nhân đôi thẻ đề & thẻ lịch sử.
- **FR-007 (Sub-collection `submissions` Cascade Delete)**: `deleteAssignment()` (`js/services/classroom.service.js`) PHẢI truy vấn và xóa theo lô (`writeBatch`) các bài nộp trong `assignments/{examId}/submissions` trước/cùng lúc xóa đề.
- **FR-008 (UX & Polish Fixes)**:
  - Reset sạch các ô input (`#input-exam-code`, `#input-class-code`, `#input-student-fullname`) và tab Trang chủ về mặc định khi đăng xuất / đổi tài khoản; ưu tiên `user.displayName` cho ô Họ tên vào lớp.
  - Sửa thứ tự trong nút `.btn-view-analytics` (`activateTeacherTab('analytics')` gọi đồng bộ và cuộn tới khung thống kê).
  - Cập nhật tức thì nhãn nút `#btn-request-teacher-label` về `Xin quyền GV` sau khi hủy đơn, và phản hồi toast rõ ràng khi bấm `Công bố kết quả`.
  - Đồng bộ nhãn số lượng câu của nút `Sinh Đề AI Lấp Lỗ Hổng` khớp đúng số câu thực tế rút trích, và bỏ dấu chấm thừa `..` ở câu chẩn đoán AI cục bộ.
  - Tăng `CACHE_VERSION` trong `service-worker.js` để toàn bộ trình duyệt nhận bản vá mới ngay lập tức.
