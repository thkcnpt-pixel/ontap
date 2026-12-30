# OT-QA — Hướng dẫn CLI kiểm định ngân hàng Toán · Vật lí · Tin học

Công cụ Node.js độc lập (Node >= 22, không phụ thuộc npm ngoài) đọc trực tiếp kho ngân hàng thật `data/bank/{toan,vatly,tinhoc}` và đối chiếu tệp JSONL phiếu kiểm chéo Gemini.

## Nguyên tắc an toàn
- Chỉ đọc dữ liệu nguồn (`data/`, `assets/`, tệp JSONL đầu vào); không tự sửa câu hỏi, không tự hiệu chỉnh hệ số IRT/độ khó.
- Chặn đọc các tệp nhạy cảm (`.env*`, `*service-account*.json`, `*.pem`, `*.key`, `*secret*.json`) và chặn ghi báo cáo `--out` vào thư mục nguồn (`data/`, `assets/`, `js/`, `css/`, `cloudflare-worker/`).
- Chỉ gán trạng thái **`đã xác minh` (`verified`)** khi không có lỗi/cảnh báo tĩnh **và** có bằng chứng kiểm chéo đầy đủ từ JSONL Gemini (`confidence >= 0.78`, khớp khóa, có dấu vết/giải trình).

## Các lệnh thường dùng

```bash
# 1. Chạy self-test nhanh tích hợp (fixture giả trong thư mục tạm)
node scripts/audit-bank-a00.mjs --self-test

# 2. Chạy bộ kiểm thử đầy đủ với fixture giả
node scripts/audit-bank-a00.self-test.mjs

# 3. Kiểm định tĩnh ngân hàng thật Toán, Vật lí, Tin học (không có JSONL -> không cấp "đã xác minh")
node scripts/audit-bank-a00.mjs --only-issues

# 4. Kiểm định ngân hàng thật kèm 1 hoặc nhiều tệp JSONL phiếu Gemini và xuất JSON ra ngoài thư mục nguồn
node scripts/audit-bank-a00.mjs \
  --subjects toan,vatly,tinhoc \
  --gemini-jsonl path/to/gemini-results.jsonl \
  --format json \
  --out tmp-otqa-report.json

# 5. Xuất báo cáo Markdown các mục có vấn đề và trả mã thoát 1 nếu còn mục cần sửa / tạm loại đánh giá
node scripts/audit-bank-a00.mjs \
  --gemini-jsonl path/to/gemini-results.jsonl \
  --format markdown \
  --only-issues \
  --strict \
  --out tmp-otqa-report.md
```

## Định dạng JSONL phiếu Gemini được hỗ trợ
Mỗi dòng JSON hợp lệ có thể thuộc một trong các dạng:
1. **Phiếu phẳng theo câu hoặc theo ý (`#a`..`#d`)**:
   ```json
   {"id":"TOAN-HSDH-VD-000004","aiAnswer":"103","confidence":0.95,"microTrace":"L(x)=-0.04x^2+8.25x-250 => x=103"}
   {"id":"VATLY-NHIET-VDC-000075#c","aiAnswer":true,"confidence":0.94,"evidence":"t'=250/13=19.23°C"}
   ```
2. **Gemini Batch API Output** (`key` + `response.candidates[0].content.parts[0].text` chứa JSON đơn hoặc mảng `items`).
3. **Gemini Batch API Request / Error** (`request` không có `response`, hoặc có `error`) → tự động ghi nhận `CROSS_CHECK_NOT_RUN` (không cấp `đã xác minh`).

## 6 nhóm phát hiện & 4 trạng thái
- **6 nhóm lỗi báo theo ID/ý**: `KEY_OUT_OF_RANGE` (khóa ngoài phạm vi / lệch khóa cấp câu với cấp ý), `KEY_SOLUTION_CONTRADICTION` / `GEMINI_KEY_MISMATCH` / `KEY_SOLUTION_ERRATA_NOTE` / `AMBIGUOUS_MULTI_KEY` (khóa mâu thuẫn lời giải rõ ràng), `MISSING_IMAGE` (thiếu tệp ảnh/GeoGebra hoặc đề nhắc hình nhưng thiếu trường hình), `DUPLICATE_ID` / `DUPLICATE_CONTENT` / `DUPLICATE_CONFLICTING_KEY` (trùng nội dung), `REPEATED_ANOMALOUS_COEFFICIENTS` / `ANOMALOUS_COEFFICIENT` / `LOW_DISCRIMINATION_RPB` (hệ số lặp bất thường / ngoài biên), `CROSS_CHECK_NOT_RUN` / `CROSS_CHECK_LOW_CONFIDENCE` (kiểm chéo chưa chạy hoặc thiếu bằng chứng).
- **4 trạng thái**:
  - `đã xác minh` (`verified`): sạch lỗi tĩnh + có phiếu Gemini khớp khóa, `cf >= 0.78`, có giải trình.
  - `tạm loại đánh giá` (`exclude_from_eval`): khóa ngoài phạm vi, mâu thuẫn lời giải/Gemini rõ ràng, thiếu hình, trùng nội dung khác khóa, hoặc `rPb < 0.15`.
  - `cần sửa` (`needs_fix`): sai lệch ghi chú đề gốc, đa đáp án lệch lớn, trùng tuyệt đối cùng khóa, trùng phương án/ý, lỗi schema hoặc hệ số ngoài phạm vi.
  - `chờ duyệt` (`pending_review`): chưa chạy kiểm chéo, độ tin cậy thấp/thiếu bằng chứng, gần trùng nội dung, hoặc cụm hệ số lặp bất thường.
