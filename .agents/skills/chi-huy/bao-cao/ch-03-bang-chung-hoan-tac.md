# CH-03 — Bằng chứng kiểm định & Hướng dẫn hoàn tác riêng (Không gian giảng dạy GV)

- **Ngày thực hiện:** 2026-12-29
- **Mốc kiểm tra (`kiem-tra.cjs`):** `TẤT CẢ OK | --pass=9145aaabbc5454b817b4f96c` (`CACHE_VERSION = thkc-quiz-v5.13.0`)
- **Phạm vi giữ nguyên:** Không sửa `js/quiz/*`, `data/*`, `firestore.rules`, `cloudflare-worker/*`, `.github/*`; không gọi Firebase/AI trả phí; không commit/push/deploy; không Kahoot/import PPT/AI.

## 1. Danh sách tệp tạo mới & chỉnh sửa

### Tệp tạo mới (9 tệp)
1. `js/teaching/teaching-model.js` — Chuẩn hóa slide từ câu hỏi 3 dạng (MCQ/Đúng-Sai/Trả lời ngắn), tách bước giải bảo toàn KaTeX, ghép nhiều đề chống trùng, tạo/sắp xếp/nhân bản trang lý thuyết (văn bản, công thức, ảnh, video, GeoGebra) có lọc URL chống XSS.
2. `js/teaching/teaching-store.js` — Lưu/mở/xóa bài giảng và tệp ảnh/video cục bộ theo `teacherUid` bằng IndexedDB (`thkc_teaching_db_v1`) kèm fallback `localStorage`, cô lập tuyệt đối giữa các giáo viên, 0 chi phí.
3. `js/teaching/teaching-sync.js` — Bộ lọc whitelist `buildStudentPayload()` + kiểm định `inspectStudentPayloadForLeaks()` + kênh đồng bộ cùng nguồn `BroadcastChannel` kèm fallback `localStorage` event. Tuyệt đối không truyền `teacherNote`, `explanation`, `teacherUid`, đáp án/gợi ý/bước giải chưa mở.
4. `js/teaching/teaching-board.js` — Bảng vẽ chú thích & bảng nháp dùng Pointer Events (Chuột / Cảm ứng / Bút), lưu tọa độ chuẩn hóa `[0..1, 0..1]` trên khung `1280×720` bất biến khi resize/zoom, hỗ trợ màu, cỡ, Highlight, Tẩy từng nét, Hình học (đoạn thẳng, mũi tên, chữ nhật, hình tròn, nét đứt, trục Oxy), Undo/Redo theo từng trang và chống tì tay (tự động + chế độ Chỉ nhận bút).
5. `js/teaching/teaching-stage.js` — Bộ dựng sân khấu `1280×720` dùng chung cho cả màn GV và cửa sổ Học sinh (KaTeX, ảnh, video, GeoGebra, mở dần gợi ý/bước/đáp án, nền bảng nháp, rèm che/mở, đồng hồ, thẻ gọi ngẫu nhiên).
6. `js/teaching/teaching-ui.js` — Giao diện Không gian giảng dạy, hộp thoại Ghép câu từ nhiều đề & ngân hàng, màn hình Trình chiếu toàn màn hình, chế độ 1 màn hình an toàn (mặc định BẬT), chế độ 2 màn hình (GV riêng + cửa sổ HS), thanh công cụ nổi thu gọn/kéo thả, Timer Web Audio và Gọi ngẫu nhiên không lộ email/PII.
7. `js/teaching/teach-screen-entry.js` — Logic cửa sổ Học sinh độc lập (không nạp Firebase, không đọc IndexedDB GV, chỉ nhận gói công khai đã lọc).
8. `teach-screen.html` — Trang cửa sổ Học sinh kèm CSP chặt chẽ và nút toàn màn hình.
9. `css/teaching.css` — Kiểu dáng tuân thủ Design System (`css/variables.css`), hỗ trợ Sáng/Tối và Responsive Desktop/Tablet/iPad/Smartboard.

### Tệp chỉnh sửa tối thiểu (6 tệp)
1. `index.html` — Bổ sung `media-src` và nguồn video an toàn vào CSP; thêm tab `Giảng dạy`, khung `#teacher-teaching-root` và nút `Giảng bài` tại Tạo đề Ma trận, Đưa đề riêng, Kho In A4.
2. `js/ui/teacher-lms-view.js` — Lazy-load `css/teaching.css` và `js/teaching/teaching-ui.js` chỉ khi GV mở tab `Giảng dạy` hoặc bấm `Giảng bài`; thêm nút `Giảng bài` trên từng thẻ Đề đã giao.
3. `js/ui/teacher-print-studio.js` — Nối nút `Giảng bài` từ Giỏ câu hỏi sang Không gian giảng dạy.
4. `service-worker.js` — Nâng `CACHE_VERSION` lên `thkc-quiz-v5.13.0`, thêm tài nguyên `teach-screen.html`, `css/teaching.css`, `js/teaching/*.js` vào `TEACHER_ASSETS` và thêm `/teach-screen.html` vào `isSubPage` để mở offline đúng trang.
5. `_headers` — Thêm `Cache-Control: no-cache` cho `/teach-screen.html`.
6. `MAP.md` — Cập nhật điểm vào `teach-screen.html` và nhóm module `js/teaching/`.

## 2. Bằng chứng kiểm thử đã thực chạy

### A. Kiểm tra tĩnh & PWA (`kiem-tra.cjs`)
- Lệnh: `node .agents/skills/chi-huy/scripts/kiem-tra.cjs --moc=...`
- Kết quả: **TẤT CẢ OK** (`--pass=9145aaabbc5454b817b4f96c`) — cú pháp toàn bộ JS hợp lệ, JSON hợp lệ, precache đủ tệp tồn tại, `CACHE_VERSION` nâng lên `thkc-quiz-v5.13.0`, 0 khóa bí mật lộ.

### B. Kiểm thử Logic, An ninh Chống lộ đáp án & Tọa độ chuẩn hóa (Node ESM, fixture giả)
- Script: `scratch/test-teaching-logic.mjs`
- Kết quả: **7/7 PASS**
  1. Chuyển đề 3 dạng câu hỏi (MCQ/Đúng-Sai/Ngắn) sang slide & tách bước giải bảo toàn KaTeX.
  2. Ghép câu từ nhiều đề & khử trùng theo `sourceQuestionKey`.
  3. Trang lý thuyết: kiểm tra URL YouTube nocookie / Vimeo / MP4 / blob / GeoGebra & chặn `javascript:`, `data:text/html`, `data:image/svg+xml`.
  4. Sắp xếp & nhân bản slide độc lập (clone sâu mảng nét vẽ).
  5. Chống lộ đáp án & ghi chú GV qua 4 mức mở dần (`0: ẩn hết`, `1: gợi ý`, `2: bước giải`, `3: đáp án`) — 0 vi phạm, `teacherNote`/`explanation`/`teacherUid` không xuất hiện trong gói gửi HS ở mọi mức.
  6. Cô lập lưu cục bộ theo `teacherUid`: GV B không liệt kê, không đọc, không xóa được bài giảng của GV A; tải lại giữ nguyên nét và ghi chú.
  7. Tọa độ nét vẽ chuẩn hóa bất biến `< 1e-6` qua 4 cỡ màn hình (`1440×900`, `1024×768`, `768×1024`, `1920×1080`) & hit-test tẩy đúng trên nét tự do, hình chữ nhật, hình tròn, trục Oxy.

### C. Kiểm thử Trình duyệt thật Chrome Headless qua CDP (2 cửa sổ thật + Desktop/Tablet + Touch/Pen)
- Script: `scratch/test-teaching-browser.mjs` (Chrome `1440×900` + `768×1024` + cửa sổ thứ 2 `teach-screen.html`, máy chủ tĩnh cục bộ + fixture giả)
- Kết quả: **7/7 PASS** (0 lỗi Console/JS ở cả 2 cửa sổ; đã tự phát hiện và sửa 1 lỗi độ trễ bất đồng bộ khi bật/tắt Bảng nháp bằng `applyScratchpadToggleNow()` trước khi chốt PASS cuối).
  - `E2E-1`: Boot `index.html`, đủ tab `Giảng dạy` và các nút `Giảng bài`.
  - `E2E-2`: Hồi quy luồng làm bài (`renderer.js` + `grader.js`) hoạt động nguyên vẹn.
  - `E2E-3`: Chuyển đề thành slide, thêm trang lý thuyết có KaTeX, nhân bản, ghép câu từ 2 đề fixture (`5 slide`, 0 tràn ngang).
  - `E2E-4`: `Page.reload()` thật — IndexedDB khôi phục đủ 5 slide, thứ tự và `teacherNote` cục bộ của GV.
  - `E2E-5`: Chế độ `1 màn hình an toàn` mặc định BẬT (ẩn sạch `#teach-presenter-console`, 0 chữ đáp án/ghi chú trên DOM); mô phỏng vẽ `mouse`, `touch`, `pen`, xác minh chế độ `Chỉ nhận bút` chặn tì tay `touch` nhưng vẫn nhận `pen`; Undo/Redo; thu gọn/mở thanh nổi; Bảng nháp; Zoom; Rèm che; Timer `01:00`; Gọi ngẫu nhiên (`HS02 - Trần Bình`).
  - `E2E-6`: Đổi kích thước thật `1440×900` ↔ iPad dọc `768×1024`: tọa độ nét vẽ giữ chính xác `< 1e-6`, khung sân khấu giữ tỷ lệ `16:9`, 0 tràn ngang.
  - `E2E-7`: Mở cửa sổ thật `teach-screen.html?channel=...`:
    - Màn GV thấy đáp án (`Đáp án đúng: B`) và ghi chú mật (`BI_MAT_GV_...`), trạng thái `Cửa sổ HS: Đã nối`.
    - Cửa sổ HS ở mức 0: có đề bài + 4 nét vẽ, `0` đáp án nổi bật, `0` gợi ý, `0` bước giải, `0` rò rỉ `teacherNote`/`explanation` trong cả DOM lẫn JSON đồng bộ.
    - Mở dần `Gợi ý` → `Bước 1` → `Đáp án`: đồng bộ tức thì sang cửa sổ HS theo đúng từng nấc, vẫn `0` lộ ghi chú GV.

## 3. Hạn chế & phần chưa kiểm trên thiết bị vật lý
- Kiểm thử trình duyệt chạy trên Chrome Headless mô phỏng thiết bị (Desktop `1440×900`, iPad `768×1024`, sự kiện `PointerEvent` cho `mouse`/`touch`/`pen`) với tài khoản/đề fixture cục bộ; chưa test tay trên iPad Safari vật lý, Apple Pencil thật, màn hình ghép 2 monitor vật lý hay tài khoản Firebase thật.
- Tệp video cục bộ (lưu dưới dạng `Blob` trong IndexedDB) hiển thị tốt khi trình chiếu cùng nguồn trên trình duyệt hiện đại; nếu mở lại bằng trình duyệt chặn chia sẻ `blob:` giữa hai cửa sổ hoặc file >40MB thì nên dùng link MP4/YouTube/Vimeo.
- Có 1 lần bị từ chối quyền lệnh ghép ban đầu (`Get-Location; git status --short --branch`), sau đó đã chạy riêng từng lệnh và hoàn tất toàn bộ kiểm tra.

## 4. Hướng dẫn hoàn tác riêng cho CH-03 (không ảnh hưởng thay đổi khác)

> Chạy các lệnh sau trong `C:\Users\54rrr\Documents\GitHub\ontap` nếu cần hoàn tác hoàn toàn CH-03:

1. **Khôi phục 6 tệp cũ về bản trước CH-03:**
   ```powershell
   git checkout -- index.html js/ui/teacher-lms-view.js js/ui/teacher-print-studio.js service-worker.js _headers MAP.md
   ```
2. **Xóa 9 tệp mới của CH-03 (chỉ thuộc CH-03):**
   ```powershell
   Remove-Item -Recurse -Force js/teaching
   Remove-Item -Force css/teaching.css, teach-screen.html
   ```
3. **(Tùy chọn) Xóa báo cáo này và dòng CH-03 cuối `nhat-ky.md`:**
   ```powershell
   Remove-Item -Force .agents/skills/chi-huy/bao-cao/ch-03-bang-chung-hoan-tac.md
   git checkout -- .agents/skills/chi-huy/nhat-ky.md
   ```
4. **Dọn dữ liệu bài giảng cục bộ trên trình duyệt (nếu muốn xóa sạch bản nháp thử nghiệm):**
   - Trong DevTools → Application → IndexedDB → xóa `thkc_teaching_db_v1`; xóa các khóa `localStorage` bắt đầu bằng `thkc_teaching_` và `thkc_teach_`.
