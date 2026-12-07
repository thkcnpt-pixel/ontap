# Contract: Worker Telemetry (`GET /health`) & On-Demand Rubric Audit

## 1. Worker Health Endpoint (`GET /health` trên `thkc-gemini-proxy`)

- **Method & Path**: `GET /health`
- **Auth**: Công khai nhẹ hoặc kèm `Origin` hợp lệ (không trả bất kỳ thông tin nhạy cảm, không lộ API key, không lộ UID, không tốn Gemini quota hay KV read).
- **Response (`200 OK`, `application/json`)**:
  ```json
  {
    "ok": true,
    "defaultModel": "gemini-3.5-flash-lite",
    "fallbackModels": ["gemini-3.5-flash", "gemini-3.1-flash-lite"],
    "keyPool": {
      "configuredSlots": 2,
      "healthySlots": 2,
      "coolingSlots": 0
    },
    "kvBound": true
  }
  ```
- **Use case**: Hiển thị đèn tín hiệu xanh/vàng/đỏ trong tab Quản trị của `ontap` và dùng cho giám sát tự động sau mỗi lần deploy Worker.

---

## 2. On-Demand Rubric & Key-Check UI Contract (`js/ui/teacher-lms-view.js`)

- **Trigger**: Nút bấm `🔍 AI Kiểm tra Đáp án & Phân loại Mức độ` nằm ngay cạnh nút `Lưu Đề & Phát Hành Mã Đề 6 Số` trong tab `Đưa đề riêng`.
- **Input**: Mảng `customIngestQuestions` hiện tại + `subjectId`.
- **Execution**: Gọi trực tiếp `evaluateQuestionsWithRubric(customIngestQuestions, subjectId)` trong `js/services/difficulty-rubric.service.js`.
- **UI Output trên từng thẻ câu hỏi xem trước**:
  - `verified`: Huy hiệu xanh `✓ AI xác nhận khớp đáp án` + cập nhật dropdown `levelId` theo kết quả Rubric (giáo viên vẫn có thể sửa lại).
  - `key_mismatch`: Huy hiệu đỏ nổi bật `⚠️ AI nghi lệch đáp án (AI giải: ...)` + hiển thị `microTrace` giúp giáo viên bấm `✏️ Sửa / Ảnh` kiểm tra lại ngay trước khi phát hành cho học sinh.
  - `unverified`: Huy hiệu xám `ℹ️ Chưa đủ độ tin cậy để khẳng định`.
