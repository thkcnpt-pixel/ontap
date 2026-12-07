# Phase 1 Data Model: Round-2 Verification Ledger & Growth Entities

## 1. Test Run Isolation Ledger (Dữ liệu Thử nghiệm Vòng 2 — Xóa sạch 100% cuối phiên)

Mọi tài khoản và bản ghi tạo trong Vòng 2 mang tiền tố `[QA2]` và hậu tố `.invalid` để cách ly tuyệt đối và truy vết 100% khi teardown:

| Thực thể | Định danh quy ước | Mục đích kiểm thử | Cơ chế dọn sạch (Zero-Trace) |
| :--- | :--- | :--- | :--- |
| `GV2_TEST` | `qa2.gv.<ts>@thkc-test.invalid` | Giáo viên tạo lớp, đề riêng, AI Parser, Rubric, xóa đề | Tự xóa lớp/đề/submissions + Auth `accounts:delete` + Admin xóa `users/{uid}`, `teacher_requests/{uid}` |
| `HS1_V2` | `qa2.hs1.<ts>@thkc-test.invalid` | Học sinh Giỏi + Red-Team Security + Offline Sync | Tự xóa `history`, `question_reports` + Auth `accounts:delete` + Admin xóa `users/{uid}` |
| `HS2_V2` | `qa2.hs2.<ts>@thkc-test.invalid` | Học sinh Gài rời tab + F5 reload giữa giờ + Gia sư AI | Tự xóa `history` + Auth `accounts:delete` + Admin xóa `users/{uid}` |

---

## 2. AI Benchmark Evaluation Scorecard (Dữ liệu chấm điểm chất lượng AI)

| Trường | Kiểu dữ liệu | Tiêu chí đạt chuẩn |
| :--- | :--- | :--- |
| `action` | `'parse-exam' \| 'evaluate-rubric' \| 'explain-question' \| 'analyze-progress'` | Phải trả về HTTP `200` trên tất cả action |
| `keySlot` | `'1' \| '2'` (từ header `X-AI-Key-Slot`) | Phải luân phiên dùng cả 2 khóa trên các lượt `MISS` |
| `cacheState` | `'MISS' \| 'HIT-EDGE' \| 'HIT-KV'` | Lần 2 gọi cùng câu/lỗi sai phải đạt `HIT-EDGE` hoặc `HIT-KV` |
| `latencyMs` | `number` | `HIT-EDGE` < 150ms; `MISS` < 12.000ms (parse-exam < 25.000ms) |
| `solveAccuracy` | `0..100%` | $\ge 90\%$ câu giải đúng đáp án chuẩn |
| `levelAgreement` | `0..100%` | $\ge 80\%$ câu gán mức độ NB/TH/VD/VDC khớp chuẩn GDPT 2018 |
| `keyMismatchRecall` | `0..100%` | $100\%$ (2/2) câu cố tình gài sai đáp án bị gắn cờ `key_mismatch` |

---

## 3. Growth Entities (Cho Giai đoạn Phát triển mở rộng)

### 3.1 Worker Health Snapshot (`GET /health` — Read-Only, Zero-Secret)
```json
{
  "ok": true,
  "version": "dual-key-v1",
  "defaultModel": "gemini-3.5-flash-lite",
  "keyPool": {
    "configuredSlots": 2,
    "healthySlots": 2,
    "coolingSlots": 0
  },
  "kvBound": true,
  "timestamp": 1796641311000
}
```

### 3.2 On-Demand Rubric Audit Result (Client UI State trên Đề riêng GV)
Gắn trực tiếp vào từng phần tử `customIngestQuestions[i]` trước khi bấm Lưu & Phát hành:
- `rubricLevel`: `'NB' | 'TH' | 'VD' | 'VDC'`
- `aiSuggestedAnswer`: đáp án AI tự giải (chỉ số MCQ / mảng boolean Phần II / chuỗi Phần III)
- `qualityFlag`: `'verified' | 'key_mismatch' | 'unverified'`
- `microTrace`: chuỗi giải nháp nén $\le 25$ từ giúp giáo viên kiểm tra nhanh trong 3 giây.
