# Quickstart & Validation Guide: E2E Audit Remediation & Dual-Key AI Proxy

## 1. Điều kiện tiên quyết (Prerequisites)

- Node.js $\ge 22$ (để chạy bộ kiểm thử hồi quy không phụ thuộc ngoài `scripts/qa-check.mjs`).
- Quyền triển khai Cloudflare Worker (`npx wrangler` hoặc GitHub Actions `.github/workflows/deploy-worker.yml`) cùng **2 Gemini API Keys** còn hiệu lực từ Google AI Studio.

---

## 2. Cấu hình 2 API Key lên Cloudflare Worker (Sau khi chốt kế hoạch)

Tuyệt đối không dán key vào file mã nguồn. Chạy lệnh nạp Secret trực tiếp vào Worker `thkc-gemini-proxy` (hoặc tôi sẽ nạp giúp qua CLI khi bạn gửi):

```powershell
cd cloudflare-worker
npx -y wrangler@4.14.0 secret put GEMINI_API_KEY
npx -y wrangler@4.14.0 secret put GEMINI_API_KEY_2
npx -y wrangler@4.14.0 deploy
```

---

## 3. Chạy Bộ Kiểm Thử Tự Động & Hồi Quy (Automated Regression Suite)

Từ thư mục gốc dự án, chạy:

```powershell
node scripts/qa-check.mjs
```

**Kỳ vọng kết quả (100% PASSED):**
1. Toàn bộ cú pháp JS (`js/`, `service-worker.js`, `cloudflare-worker/gemini-proxy.js`) và precache khớp phiên bản `CACHE_VERSION` mới.
2. Bài test hồi quy mới cho `parseAnswerTableSection`: đọc chính xác `Phần I: 1A 2B`, `Phần II: 1: Đ-Đ-S-Đ`, `Phần III: 1: 1/2` trên cùng một dòng.
3. Bài test hồi quy mới cho `renderer.js` / `exam-ingest.service.js`: câu hỏi MCQ thiếu `opt.index` vẫn render `data-index="0".."3"` chuẩn, không bao giờ ra `"undefined"`.
4. Bài test hồi quy mới cho Dual-Key Pool của `gemini-proxy.js`: giả lập Key 1 trả `401` hoặc `429` $\rightarrow$ tự động failover sang Key 2 và trả về `200 OK` kèm header `X-AI-Key-Slot: 2`.

---

## 4. Kịch bản Kiểm chứng Nhanh E2E sau Triển khai

1. **Kiểm chứng AI Dual-Key (`parse-exam` & `explain-question`):**
   - Vào vai Giáo viên $\rightarrow$ tab `Đưa đề riêng` $\rightarrow$ bấm `Bóc Tách Bằng AI` trên đề thử thách 4 câu $\rightarrow$ nhận HTTP `200`, kiểm tra Network header `X-AI-Key-Slot` luân phiên `1` và `2`.
   - Bấm `Phân tích nguyên nhân sai bằng AI` ở bài làm Học sinh $\rightarrow$ lần 1 `X-AI-Cache: MISS` (HTTP `200`), lần 2 `X-AI-Cache: HIT-EDGE` (< 100ms).
2. **Kiểm chứng Đề riêng Giáo viên & Sửa tay:**
   - Dán đề có `BẢNG ĐÁP ÁN` cuối trang $\rightarrow$ `Bóc Tách Nhanh` nhận đủ đáp án; thử mở `✏️ Sửa / Ảnh` lưu lại và phát hành đề thành công.
   - Học sinh mở Đề riêng vừa phát hành $\rightarrow$ click chọn mượt các đáp án A/B/C/D Phần I, nộp bài và xem điểm/đáp án đúng cấu hình.
3. **Kiểm chứng Không trùng thẻ & Cách ly phiên đăng nhập:**
   - Mở trang chủ Học sinh $\rightarrow$ thẻ đề trong Lớp học và thẻ trong `Lịch sử gần đây` không bị lặp đôi.
   - Đăng xuất và đổi tài khoản $\rightarrow$ các ô input mã đề/lớp được xóa sạch.
