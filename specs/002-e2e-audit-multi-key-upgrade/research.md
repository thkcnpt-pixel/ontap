# Phase 0 Research: E2E Audit Remediation & Dual-Key AI Proxy

## 1. Chiến lược Cụm 2 API Key trên Cloudflare Worker (`gemini-proxy.js`)

- **Decision**: Sử dụng cơ chế **Dual-Key Pool với Round-Robin + Cooldown Failover trong bộ nhớ Isolate** thông qua 2 Worker Secrets độc lập: `GEMINI_API_KEY` (Key 1) và `GEMINI_API_KEY_2` (Key 2) (đồng thời hỗ trợ đọc thêm `GEMINI_API_KEYS` dạng chuỗi phân tách phẩy nếu sau này mở rộng lên 3–5 keys).
- **Rationale**:
  - Gemini Free Tier giới hạn RPM/RPD theo từng Project/API Key. Khi chạy 2 key thuộc 2 Google Cloud Project độc lập, công suất thực tế tăng gấp đôi (~30 RPM cho các lượt `MISS` chưa có trong Edge/KV Cache).
  - Trong kiểm thử E2E vừa qua, key đơn lẻ trả về `HTTP 401` khiến toàn bộ tính năng AI trực tuyến tê liệt. Với cơ chế Failover + Cooldown:
    - Nếu Key A trả về `401` hoặc `403` (key hỏng/bị thu hồi): đánh dấu cooldown `10 phút` trong RAM của Worker Isolate và **thử ngay Key B trong cùng request đó** (độ trễ cộng thêm ~150ms, người dùng vẫn nhận `200 OK`).
    - Nếu Key A trả về `429` hoặc `503` (chạm giới hạn RPM tức thời): đánh dấu cooldown ngắn `15 giây` cho Key A và chuyển ngay sang Key B thay vì bắt học sinh phải `sleep(2500ms)` chờ trên cùng 1 key đang nghẽn.
  - Giữ nguyên 100% cơ chế xác thực Firebase ID Token (`RS256`), kiểm tra `ALLOWED_ORIGINS`, và Cache 2 tầng (`Edge Cache` 24h + `AI_CACHE_KV` 30 ngày).
- **Alternatives considered**:
  - *Đặt key dự phòng ở phía Client (`js/core/ai-config.js`)*: Bị loại bỏ hoàn toàn vì vi phạm quy tắc bảo mật tối thượng (lộ API key trong mã nguồn tĩnh).
  - *Lưu trạng thái sức khỏe key vào Cloudflare KV*: Không cần thiết vì tốn quota KV write ở mỗi lần chạm rate-limit; bộ nhớ toàn cục của V8 Isolate trên Cloudflare Edge đã đủ giữ trạng thái cooldown giữa hàng trăm request liên tiếp tại cùng PoP.

## 2. Khắc phục Triệt để Lỗi `data-index="undefined"` ở Phần I Đề riêng GV

- **Decision**: Phòng thủ đa tầng (Defense-in-Depth) tại cả 3 điểm chạm dữ liệu MCQ:
  1. Lúc tách/lưu đề riêng (`exam-ingest.service.js` & `openQuestionEditor` trong `teacher-lms-view.js`): Chuẩn hóa mọi phần tử `options[i]` có sẵn `index: i`.
  2. Lúc chuẩn bị đề thi (`prepareQuizQuestions` trong `js/quiz/shuffle.js`): Giữ chuẩn hóa `index: Number.isInteger(opt?.index) ? opt.index : idx`.
  3. Lúc dựng DOM (`renderQuestionCard` trong `js/quiz/renderer.js`): Dùng `const optIndex = Number.isInteger(opt?.index) ? opt.index : pos;` trước khi gán `btn.dataset.index` và `onAnswer`.
- **Rationale**: Kể cả khi dữ liệu cũ trên Firestore (`teacher_exams/{examId}`) hoặc trong `localStorage` được lưu trước bản cập nhật và không có trường `opt.index`, tầng `renderer.js` vẫn bảo đảm `data-index` luôn là `"0".."3"`, không bao giờ tái diễn lỗi học sinh không bấm chọn được đáp án.
- **Alternatives considered**: Chỉ sửa ở `exam-ingest.service.js` — không đủ vì các đề riêng đã lưu sẵn trên Firestore từ trước vẫn sẽ bị lỗi nếu `renderer.js` không tự bù chỉ số.

## 3. Khắc phục Lỗi Bóc tách `BẢNG ĐÁP ÁN` cùng dòng & Cờ `missingAnswer`

- **Decision**:
  - Trong `parseAnswerTableSection` (`js/services/exam-ingest.service.js`): Thay lệnh `if (/^phần\s*(?:i|1)\b/i.test(line)) { partCtx = 1; continue; }` bằng cơ chế **cắt tiền tố tiêu đề phần** (`Phần I:`, `PHẦN II.`, `Phần 3 -`) để cập nhật `partCtx`, và nếu phần đuôi còn lại của dòng đó khác rỗng (ví dụ `1A 2B` hoặc `1: Đ-Đ-S-Đ`) thì **tiếp tục phân tích ngay phần đuôi đó** thay vì `continue` bỏ qua cả dòng!
  - Trong `initQuestionEditorEvents` (`js/ui/teacher-lms-view.js`): Khi giáo viên bấm Lưu câu hỏi trong modal `qeditor-dialog`, xóa ngay `delete nextQ.missingAnswer; delete nextQ.answerWarning;`.
- **Rationale**: Giải quyết chính xác 100% nguyên nhân gốc rễ khiến đề mẫu chuẩn trong Pha 3 bị báo thiếu đáp án và không cho lưu sau khi sửa tay.

## 4. Chống Race Condition Nhân đôi Thẻ Đề & Lịch sử (Async Render Guard)

- **Decision**: Áp dụng mẫu **Monotonic Render Sequence Token (`const seq = ++widgetRenderSeq`)** cho `refreshStudentClassroomWidget()` và `refreshHomeHistory()`. Kiểm tra `if (seq !== widgetRenderSeq) return;` ngay sau mọi lệnh `await` và chỉ xóa `container.innerHTML = ''` ngay sát thời điểm gắn `DocumentFragment` đồng bộ vào DOM.
- **Rationale**: Trong `js/app.js` và `js/ui/ai-lms-dashboard.js`, các hàm làm mới giao diện được kích hoạt đồng thời từ `handleAuthStateChange`, `syncRoleModeUI`, và `flushQueue`. Khi xóa `innerHTML = ''` ở đầu hàm trước `await`, cả 2 luồng bất đồng bộ cùng vượt qua bước xóa rồi lần lượt nối kết quả vào DOM gây lặp đôi thẻ. Gắn `seq` + xóa DOM đồng bộ ngay trước `appendChild` triệt tiêu 100% hiện tượng nhân đôi mà không tốn thêm bất kỳ thư viện nào.

## 5. Dọn sạch Sub-collection `submissions` khi Giáo viên Xóa Đề

- **Decision**: Trong `deleteAssignment(assignmentId)` (`js/services/classroom.service.js`), truy vấn `getDocs(collection(db, COLLECTIONS.ASSIGNMENTS, cleanId, COLLECTIONS.SUBMISSIONS))` và xóa theo lô (`writeBatch`, tối đa 400 docs/batch) **trước khi** xóa document cha `assignments/{cleanId}`!
- **Rationale**: Đối chiếu `firestore.rules` dòng 823–826: quyền `allow delete` trên `assignments/{examId}/submissions/{studentUid}` kiểm tra `exists(.../assignments/$(examId)) && get(.../assignments/$(examId)).data.teacherId == request.auth.uid`. Nếu xóa document cha `assignments/{examId}` trước, biểu thức `exists(assignments/{examId})` sẽ thành `false` và Firestore Rules sẽ chặn giáo viên xóa các `submissions` con! Do đó **bắt buộc xóa sub-collection `submissions` trước, xóa `assignments/{examId}` sau**.
