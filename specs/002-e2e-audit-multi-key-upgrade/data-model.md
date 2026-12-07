# Phase 1 Data Model: E2E Audit Remediation & Dual-Key AI Proxy

> [!NOTE]
> Bản nâng cấp này **bảo toàn 100% cấu trúc dữ liệu hiện hữu** trên Firestore (`firestore.rules` không cần sửa đổi), `data/taxonomy.json`, `data/catalog.json` và `data/bank/*`. Các thực thể dưới đây mô tả cấu trúc chuẩn hóa tại tầng Worker Runtime và tầng Client Normalization.

---

## 1. Worker Key Pool State (In-Memory Isolate Runtime — `cloudflare-worker/gemini-proxy.js`)

Quản lý danh sách khóa Gemini API từ biến môi trường Secret của Cloudflare Worker (tuyệt đối không lưu ra ngoài):

| Trường | Kiểu dữ liệu | Nguồn / Quy tắc hợp lệ | Mô tả |
| :--- | :--- | :--- | :--- |
| `keys` | `string[]` | Deduplicated từ `env.GEMINI_API_KEY`, `env.GEMINI_API_KEY_2`, và `env.GEMINI_API_KEYS` (split `,`) | Danh sách các khóa API hợp lệ khác rỗng (tối thiểu 1, khuyến nghị 2 khóa từ 2 project độc lập). |
| `rrCursor` | `number` | Số nguyên không âm (`0 .. keys.length - 1`) | Con trỏ xoay vòng Round-Robin phân đều các lượt `MISS` giữa 2 khóa. |
| `keyCooldownUntil` | `Map<number, number>` | `keyIndex -> epochMs` | Thời điểm khóa được phép dùng lại sau sự cố: `429`/`503` $\rightarrow$ `+15_000ms`; `401`/`403` $\rightarrow$ `+600_000ms` (10 phút). |

**State Transitions (Luồng chọn khóa cho mỗi lượt `MISS`):**
1. Bắt đầu từ `startIdx = (rrCursor++) % keys.length`.
2. Ưu tiên chọn các khóa có `cooldownUntil <= Date.now()`. Nếu cả 2 khóa đều đang trong cooldown, vẫn thử theo thứ tự khóa có `cooldownUntil` nhỏ nhất để không bỏ lỡ cơ hội phục hồi sớm.
3. Nếu khóa thứ nhất gặp `401 | 403 | 429 | 500 | 503`, ghi nhận `cooldownUntil` tương ứng và **chuyển ngay sang khóa thứ hai** trong cùng request.

---

## 2. Normalized MCQ Option (`js/services/exam-ingest.service.js`, `js/quiz/shuffle.js`, `js/quiz/renderer.js`)

Mọi phương án trắc nghiệm Phần I (dù đến từ ngân hàng tĩnh `data/bank/`, đề riêng `teacher_exams/{examId}`, hay hộp thoại `qeditor-dialog`) đều tuân theo bất biến sau trước khi render:

| Trường | Kiểu dữ liệu | Bất biến (Validation Rule) | Mô tả |
| :--- | :--- | :--- | :--- |
| `index` | `number` | Số nguyên `0 <= index < options.length` (**BẮT BUỘC**, không bao giờ `undefined`) | Chỉ số gốc dùng để đối chiếu với `question.answer` và gán vào `button.option[data-index]`. |
| `text` | `string` | Chuỗi đã qua `sanitizeQuestionText` (render bằng `textContent`) | Nội dung phương án (hỗ trợ công thức KaTeX `$...$`). |
| `shuffle` | `boolean` | Mặc định `true` (`false` cho các đáp án cố định cuối như "Cả A và B") | Cờ cho phép đảo vị trí phương án. |
| `image` | `string?` | Tùy chọn, kiểm tra qua `isSafeResourceUrl` | Đường dẫn hoặc Data URL ảnh minh họa phương án. |

---

## 3. Assignment & Sub-collection Deletion Order (`js/services/classroom.service.js`)

 Quan hệ phụ thuộc khi xóa đề thi `assignments/{examId}` (tuân thủ `firestore.rules` dòng 782–828):

```text
1. assignments/{examId}/submissions/{studentUid}   <-- XÓA TRƯỚC (khi assignments/{examId} còn tồn tại để pass rule get().data.teacherId)
2. exam_codes/{code}                               <-- XÓA SONG SONG
3. teacher_exams/{examId} & teacher_exam_keys/{examId} (nếu là đề riêng) <-- XÓA SONG SONG
4. classes/{classId}.assignmentIds (arrayRemove)   <-- CẬP NHẬT THAM CHIẾU
5. assignments/{examId}                            <-- XÓA SAU CÙNG
```
