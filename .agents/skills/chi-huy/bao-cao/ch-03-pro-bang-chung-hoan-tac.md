# CH-03 PRO · Báo cáo Bằng chứng & Hướng dẫn Hoàn tác Từng Phần (4 Giai đoạn)

- **Thời điểm:** 2026-12-30 · **Service Worker:** `thkc-quiz-v5.14.0`
- **Bảo toàn phạm vi:** Giữ nguyên toàn bộ thay đổi sẵn trong `ontap`, không deploy/commit/push, không đụng production/dữ liệu thật, không dịch vụ phí, không mở cổng LAN (preview chỉ bind `127.0.0.1:8794`).

## Tổng hợp 4 Giai đoạn đã triển khai

### Giai đoạn 1 — Bảng viết vô hạn, Chia đôi Đề/Bảng, Thanh thông minh & Dụng cụ
- `js/teaching/teaching-board.js`, `js/teaching/teaching-ui.js`, `js/teaching/teaching-sync.js`, `js/teaching/teach-screen-entry.js`, `teach-screen.html`, `css/teaching.css`:
  - **Bảng viết vô hạn theo câu (`infinite: true`):** lưu riêng `boardStrokes`, `boardCamera { x, y, zoom }` và `boardBg` trên từng slide; kéo bảng (`pan`) & zoom vô hạn mọi hướng (cả tọa độ âm/dương).
  - **Chia đôi Đề / Bảng kéo chỉnh:** 3 chế độ `Slide` / `Chia đôi` / `Bảng vô hạn` kèm thanh kéo `#pres-split-divider` (`0.25–0.75`), đồng bộ tức thì sang Màn hình trình chiếu.
  - **Thanh công cụ thông minh:** kéo di chuyển, thu gọn và nút **Tự ẩn** (tự ẩn khi đang viết hoặc nghỉ 2.6s, chạm/di chuột hiện lại ngay).
  - **Chống tì tay nâng cao:** từ chối chạm lòng bàn tay (`width/height > 28px`), khóa touch `900ms` sau nét bút (`pen`) và công tắc Chỉ nhận bút.
  - **Laser, Rèm che, Dụng cụ hình học & 4 nền bảng:** tia laser vệt mờ tự tắt (không lưu vào nét, stream `LIVE_LASER` sang màn chiếu), Thước kẻ bắt thẳng nét, Compa vẽ cung/đường tròn, Thước đo góc đo & vẽ góc, 4 nền bảng (`Đen`, `Xanh`, `Trắng`, `Ô ly`) đồng bộ 2 cửa sổ.

### Giai đoạn 2 — GeoGebra Tương tác Cạnh Đề, Nhiều Hình/Câu, Trạng thái Bước & Kho Mô hình Thật
- `js/teaching/teaching-ggb-library.js`, `js/teaching/teaching-model.js`, `js/teaching/teaching-ui.js`, `js/teaching/teach-screen-entry.js`, `geogebra.html`, `js/teaching/teaching-offline.js`:
  - **GeoGebra tương tác ngay cạnh đề (`#pres-ggb-dock`):** mở trực tiếp ở nửa phải cạnh đề (không che đề mặc định); nút **Phóng to / Thu về cạnh đề** đổi lớp CSS `.is-maximized` (`z-index: 1050`) trên **cùng 1 iframe** → **0 lần tải lại, không mất hình đã dựng** ở cả màn GV lẫn Màn hình trình chiếu.
  - **Lớp viết chú thích trên GeoGebra (`#pres-ggb-annot-canvas`):** bật/tắt `Viết chú thích` trực tiếp lên hình, lưu theo từng hình và đồng bộ sang `#student-ggb-annot-canvas`.
  - **Nhiều hình mỗi câu & lưu trạng thái theo bước:** mảng `slide.ggbFigures[]` (chuyển tab `Hình 1`, `Hình 2`, `+ 2D`, `+ 3D`, `Xóa hình`) và `stepStates[stepIdx]` (lưu/nạp XML hoặc lệnh theo từng bước giải, tự áp dụng khi bấm `Bước (+1)`).
  - **Kho mô hình thật (`GGB_REAL_LIBRARY`, 6 mô hình 2D/3D chạy lệnh `evalCommand` thật, dùng cả offline):** Hàm số bậc 3 · Tiếp tuyến & Cực trị; Tích phân & Diện tích hình phẳng; Thể tích khối tròn xoay 3D quanh Ox; Oxyz · Mặt cầu & Mặt phẳng & Thiết diện; Hình chóp S.ABCD & Thiết diện 3D; Đường tròn lượng giác & Đồ thị `sin(x)`.

### Giai đoạn 3 — Tự lưu Khôi phục Phiên, Lịch sử Theo Lớp & Xuất PDF Thực
- `js/teaching/teaching-store.js` (`DB_VERSION = 3`), `js/teaching/teaching-pdf.js`, `js/teaching/teaching-ui.js`:
  - **Tự lưu & khôi phục sau reload:** lưu `recovery_state` (IndexedDB + localStorage) theo `teacherUid`; sau F5 hiện biểu ngữ **Khôi phục phiên giảng** đúng bài, đúng câu, đúng chế độ chia đôi/nền bảng.
  - **Lịch sử giảng dạy theo lớp GV (`teaching_sessions`):** chọn lớp trước khi chiếu, ghi nhận ngày giờ/trang dừng/số nét viết, lọc theo lớp và bấm **Mở lại câu X**.
  - **Xuất PDF thực (`exportDeckToPdf`):** dựng trực tiếp từng trang A4 (đề bài + đáp án/các bước giải + nét viết slide & bảng vô hạn) thành tệp nhị phân `%PDF-1.4` hợp lệ (JPEG XObject + bảng `xref` + `%%EOF`), 100% offline, 0 thư viện ngoài/trả phí.

### Giai đoạn 4 — Điều khiển từ Điện thoại Chéo Thiết bị An toàn Có Thu hồi
- `cloudflare-worker/teach-remote-relay.js`, `js/teaching/teaching-remote.js`, `teach-remote.html`, `js/teaching/teach-remote-entry.js`, `service-worker.js`, `MAP.md`:
  - **Kiến trúc 0 phí chéo thiết bị:** Relay HTTP chuẩn Web API chạy trên Cloudflare Workers gói Free (KV hoặc bộ nhớ Worker) và mount trực tiếp tại `/api/teach-remote/*` trên preview loopback `127.0.0.1:8794`.
  - **Bảo mật & Thu hồi:** token 192-bit (`crypto.getRandomValues`), so sánh constant-time, mã ghép 6 ký tự dùng 1 lần (`single-use`), khóa sau 5 lần nhập sai, whitelist lệnh nghiêm ngặt (chỉ trạng thái công khai, cấm ghi chú/đáp án ẩn/PII), vẽ QR SVG cục bộ 100% offline, hỗ trợ **Thu hồi từng thiết bị** hoặc **Thu hồi toàn bộ** lập tức (`HTTP 403`).

## Bằng chứng Kiểm thử Thực chạy (Exit Code = 0)
1. **Kiểm tra tĩnh dự án (`node .agents/skills/chi-huy/scripts/kiem-tra.cjs` — exit `0`):**
   - `OK` cú pháp JS (`73` file), JSON hợp lệ (`110` file), precache đủ (`88` đường dẫn), `CACHE_VERSION thkc-quiz-v5.14.0`, `0` khóa bí mật lộ.
2. **Unit test 4 giai đoạn + bảo mật relay (`scratch/test-ch03-pro-unit.mjs` — exit `0`, `CH03_PRO_UNIT_PASS 4/4`) & hồi quy sync (`scratch/test-ch03-sync-unit.mjs` — exit `0`, `UNIT_PASS 4/4`):**
   - Đủ 6 mô hình thật, 4 nền bảng, tọa độ bảng vô hạn âm/dương, chống rò rỉ `teacherNote`/`teacherUid`, PDF nhị phân `%PDF-1.4` + `xref` + `%%EOF`, relay từ chối sai mã (`403`), từ chối dùng lại mã 1 lần (`403`), từ chối thiếu/giả token (`401`/`403`), từ chối lệnh ngoài whitelist (`400`), thu hồi khóa ngay (`403`).
3. **Test trình duyệt Chrome thật 2 cửa sổ + 2 profile độc lập (`scratch/test-ch03-pro-browser.mjs` — exit `0`, `PASS: true`, `hostErrors: []`, `studentErrors: []`, `remoteErrors: []`):**
   - **GĐ1 (Desktop 1280×820 + Tablet 1024×768 + Touch/Pen):** kéo thanh chia đôi (`splitRatio=0.38` đồng bộ), 4 nền (`dark`/`green`/`white`/`grid`), bảng vô hạn kéo `cam=(-360,-180)` + vẽ bút `pen` thành công trong khi từ chối 2 lần tì tay (`palmRejects=2`), tia laser (`laserEvents=1`, `0` nét lưu), Thước/Compa/Đo góc (`boardStrokes=4`, đồng bộ), thanh tự ẩn khi viết (`autoHideOnWrite=true`), tablet `0` tràn ngang.
   - **GĐ2 (GeoGebra cạnh đề):** mở cạnh đề (`leftW=372px`, `ggbW=608px`), tạo điểm `KeepMe` rồi Phóng to (`z=1050`) → Thu về cạnh đề: `loadsBeforeMax=1 → loadsAfterRestore=1`, `studLoadsBeforeMax=1 → studLoadsAfterRestore=1`, `keepMeStillExists=true`; viết chú thích trên GeoGebra đồng bộ sang màn chiếu (`ggbAnnotationSynced=true`); chèn thêm 2 mô hình thật (`lib2dObjs=9`, `lib3d={R:3, objs:8}`, `figCount=3`), lưu Bước 0 (`x0=0.8`) & Bước 1 (`x0=2.1`) → phục hồi Bước 0 khớp `0.8`.
   - **GĐ3 (PDF thực + Khôi phục + Lịch sử):** xuất PDF thực `De-mau-Giai-tich-12-Cuc-tri-Tich-phan-*.pdf` (`%PDF-1.4` → `%%EOF`, `3` trang, `446,262` byte); F5 tải lại hiện banner `Trang 2/3` và bấm khôi phục mở đúng `slideIndex=1`; lịch sử lớp `12A1` ghi đủ (`historyCount12A1=2`).
   - **GĐ4 (2 Chrome profile độc lập `--user-data-dir` A & B):** Profile B nhập sai mã → bị chặn (`Sai mã ghép nối.`), gửi token giả → `403`, ghép đúng mã → điều khiển chuyển sang Slide 2 + Mở đáp án đồng bộ sang cả Host & Màn chiếu; thử dùng lại mã 1 lần → `403`; Host bấm thu hồi → Profile B bị khóa ngay (`Đã bị thu hồi`, `slideStillAt1=true`).
   - **Offline 2 cửa sổ & Hồi quy:** `downloadActiveDeckOffline()` đạt `status="ready"` (kể cả bài có 3 hình 2D+3D), bật `offline=true` ở cả 2 cửa sổ mở GeoGebra kéo `m_off=6.5` đồng bộ khớp `6.5`; `index.html` hồi quy `OK`.

## Giới hạn đã biết
- **Relay điện thoại chéo thiết bị trên web thật:** mã nguồn Cloudflare Worker miễn phí `cloudflare-worker/teach-remote-relay.js` đã hoàn thiện và đã kiểm thử thật trên preview loopback `127.0.0.1:8794/api/teach-remote/*`; khi dùng giữa máy tính và điện thoại thật ngoài Internet, cần chủ dự án duyệt và deploy Worker miễn phí đó lên Cloudflare Workers (đợt này tuyệt đối không deploy production).
- **PDF ngoại tuyến:** vẽ văn bản & công thức bằng bộ làm đẹp Unicode toán học thuần JS trên Canvas để đảm bảo 100% offline không phụ thuộc thư viện/CDN ngoài; các biểu thức LaTeX phức tạp nhiều tầng (như ma trận lớn) hiển thị ở dạng văn bản chuẩn hóa gọn.
- **QR SVG cục bộ:** mã hình QR SVG vẽ cục bộ 100% offline không gửi URL ra dịch vụ ngoài; để mở nhanh trên điện thoại khuyến nghị sao chép/gửi link hoặc nhập trực tiếp Mã phiên + Mã ghép 6 ký tự.

## Hướng dẫn Hoàn tác Từng Phần
1. **Hoàn tác riêng Giai đoạn 4 (Điều khiển từ điện thoại):**
   - Xóa `cloudflare-worker/teach-remote-relay.js`, `js/teaching/teaching-remote.js`, `teach-remote.html`, `js/teaching/teach-remote-entry.js`; bỏ nút `#btn-pres-remote` & popover `remote` trong `js/teaching/teaching-ui.js`; bỏ `teach-remote.html`/`teaching-remote*.js` khỏi `service-worker.js` và `js/teaching/teaching-offline.js`.
2. **Hoàn tác riêng Giai đoạn 3 (PDF, Lịch sử lớp, Khôi phục phiên):**
   - Xóa `js/teaching/teaching-pdf.js`; bỏ các hàm `Recovery`/`ClassSession` ở cuối `js/teaching/teaching-store.js` và phần banner/lịch sử/nút PDF trong `js/teaching/teaching-ui.js`.
3. **Hoàn tác riêng Giai đoạn 2 (Kho mô hình & GeoGebra cạnh đề nhiều hình/bước):**
   - Xóa `js/teaching/teaching-ggb-library.js`; khôi phục `geogebra.html`, `js/teaching/teaching-model.js`, `js/teaching/teaching-offline.js` về bản `CH-03-LIVE-SYNC`.
4. **Hoàn tác toàn bộ CH-03 PRO về mốc trước đợt này:**
```powershell
Remove-Item -Force cloudflare-worker/teach-remote-relay.js, teach-remote.html, js/teaching/teach-remote-entry.js, js/teaching/teaching-remote.js, js/teaching/teaching-pdf.js, js/teaching/teaching-ggb-library.js
git checkout -- css/teaching.css geogebra.html teach-screen.html service-worker.js MAP.md js/teaching/teaching-model.js js/teaching/teaching-store.js js/teaching/teaching-sync.js js/teaching/teaching-board.js js/teaching/teaching-offline.js js/teaching/teaching-ui.js js/teaching/teach-screen-entry.js
```
