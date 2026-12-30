# CH-03 (Phần 3) — Bằng chứng kiểm định & Hướng dẫn hoàn tác: Công cụ dựng hình GeoGebra 2D/3D nhúng & Bộ công cụ ngoại tuyến dùng chung

- **Ngày thực hiện:** 2026-12-29
- **Mốc kiểm tra (`kiem-tra.cjs`):** `TẤT CẢ OK | --pass=9a680f00e9812422dc719c86` (`CACHE_VERSION = thkc-quiz-v5.13.3`)
- **Phạm vi giữ nguyên:** Giữ nguyên toàn bộ thay đổi hiện có trong repo; không sửa `js/quiz/*`, `data/*`, `firestore.rules`, `cloudflare-worker/*`, `.github/*`; không phân phối lại mã nhị phân GeoGebra trong repo; không phí/deploy/commit/push/bí mật/dữ liệu thật; giữ Preview `127.0.0.1:8793` (`PID=19744`).

## 1. Xác minh tài liệu chính thức & Giấy phép GeoGebra
- **Tài liệu chính thức (`geogebra.org/license` & GeoGebra Apps Embedding):** GeoGebra miễn phí cho mục đích giáo dục phi thương mại (giáo viên, học sinh, nhà trường); việc phân phối lại / đóng gói bộ mã GeoGebra Math Apps Bundle có ràng buộc phạm vi phi thương mại/cấp phép thương mại.
- **Giải pháp tuân thủ đã chọn:** Không đóng gói hay phân phối lại mã GeoGebra trong repo `ontap`. Ứng dụng tải trực tiếp từ máy chủ chính thức `https://www.geogebra.org/apps/deployggb.js` khi người dùng bấm **Tải bộ GeoGebra (2D + 3D)** (hoặc **Tải bài ngoại tuyến**), lưu cục bộ trong Cache Storage của chính trình duyệt người dùng theo phiên bản (`thkc-ggb-runtime-v1` + metadata phiên bản `v5.4.936.0` & `hashId`).

## 2. Danh sách tệp chỉnh sửa (9 tệp, không tạo tệp mã thừa)
1. `geogebra.html` — Bổ sung chế độ `?mode=blank` (dựng mới rỗng 2D `classic` / 3D `3d` không cần `.ggb`), `?mode=base64` (mở lại hình dựng đã lưu qua cầu `postMessage` cùng nguồn), `?embed=1` (ẩn thanh tiêu đề trùng khi nhúng), giao thức `ggb-load-base64` / `ggb-get-base64` / `ggb-reset` cùng nguồn, làm nóng thực cho cả 2D và 3D khi `warmup=1`, thông báo rõ khi thiếu cache ngoại tuyến.
2. `js/teaching/teaching-model.js` — Mở rộng `parseSafeGeoGebraConfig()` nhận hình dựng nội tuyến (`kind: 'inline'`, `base64`, `app`, `title`, `updatedAt`) và thêm `buildGeoGebraEmbedUrl()`.
3. `js/teaching/teaching-sync.js` — Đưa hình dựng công khai (`slide.geogebra.base64` và `session.liveGeoGebra`) qua bộ lọc whitelist sang cửa sổ Học sinh; giữ nguyên khóa cấm `teacherNote`, `explanation`, đáp án ẩn.
4. `js/teaching/teaching-stage.js` — Thêm `attachGeoGebraBase64Bridge()`, tự động nhúng inline hình dựng đã lưu (`base64`) trên cả trang Lý thuyết lẫn Câu hỏi và truyền đối tượng `ggb` đầy đủ cho nút Mở lớn/Sửa.
5. `js/teaching/teach-screen-entry.js` — Hỗ trợ mở/cập nhật mượt hình dựng `base64` và lớp chiếu trực tiếp `liveGeoGebra` từ GV ngay trong cửa sổ Học sinh `#student-ggb-modal` (không mở tab ngoài, không reload thừa khi cùng chế độ).
6. `js/teaching/teaching-offline.js` — Thêm `inspectGeoGebraToolkitCache()` (kiểm tra thật Cache Storage + SW + phiên bản + lý do thiếu cụ thể) và `downloadSharedGeoGebraToolkit()` (tải một lần cả 2D `classic` và 3D `3d` + prefetch 24 deferredjs chunks + vỏ); mở rộng `analyzeDeckOfflineRequirements()` / `verifyDeckOfflineReadiness()` / `downloadDeckForOffline()` cho hình dựng `base64`.
7. `js/teaching/teaching-ui.js` — Tích hợp trình dựng hình GeoGebra nhúng (`#teach-ggb-studio-overlay`, không chuyển trang/không mở tab) vào **Soạn slide** (`+ Dựng mới 2D / Đồ thị`, `+ Dựng mới 3D`, `Sửa hình đang gắn`, `Gỡ hình`), **Thanh công cụ giảng bài nổi** (nút `GeoGebra` → Mở/Sửa hình trang này, Dựng mới 2D, Dựng mới 3D, Tắt hình HS, Chiếu sang HS) và nút **Tải bộ GeoGebra (2D + 3D)** kèm nhãn trạng thái phiên bản.
8. `css/teaching.css` — Kiểu dáng hộp GeoGebra trong trình soạn và lớp phủ dựng hình nhúng `.teach-ggb-studio` dùng token `css/variables.css`.
9. `service-worker.js` — Nâng `CACHE_VERSION` lên `thkc-quiz-v5.13.3` và mở rộng nhận diện các đường dẫn tĩnh `/apps/`, `/css/`, `/web3d/` trên `*.geogebra.org` vào cache bền `thkc-ggb-runtime-v1`.

## 3. Bằng chứng kiểm thử thực chạy
1. **`kiem-tra.cjs --moc=...`:** `TẤT CẢ OK | --pass=9a680f00e9812422dc719c86` (9 tệp, 0 lỗi cú pháp/precache/bí mật).
2. **Logic & chống lộ đáp án (`scratch/test-teaching-logic.mjs`):** **7/7 PASS**.
3. **E2E Chrome Headless profile riêng (`scratch/test-ch03-ggb-studio-e2e.mjs`, `task-381`, 28s, exit 0):** **7/7 PASS** (ngắt mạng thật CDP `offline:true` mọi cửa sổ + tắt cứng HTTP server cục bộ sau khi chuẩn bị online):
   - **PASS 1 (Thiếu cache báo đúng):** Profile sạch báo `GeoGebra chung: Chưa tải` kèm danh sách thiếu (`Thiếu deployggb.js`, `Thiếu gói lõi web3d (.cache.js)`, `Thiếu CSS giao diện GeoGebra`).
   - **PASS 2 (Tải bộ công cụ chung 1 lần khi online):** `ready=true`, `ready2d=true`, `ready3d=true`, phiên bản `v5.4.936.0`, `24` tệp runtime, `14` deferred chunks.
   - **PASS 3 (Dựng mới 2D offline 100% không cần `.ggb`):** Mở từ Soạn slide (`0` tab ngoài), dựng `a = Slider(-5,5,0.5)`, `f(x)=a*x^2+1`, `P=(a,f(a))`, đổi `a: 2→3` làm `P.y: 9→28`, lưu `base64` (`5996B`) vào trang.
   - **PASS 4 (Dựng mới 3D offline 100% ngay từ thanh giảng bài):** Mở từ nút `GeoGebra` trên thanh nổi, dựng `r=2`, `S=Sphere((0,0,0),r)`, đổi `r: 2→3`, lưu `base64` (`5912B`) vào trang.
   - **PASS 5 (Đổi slide đi/về khi offline 100%):** Giữ nguyên hình 2D (`a=3, P.y=28`) và 3D (`Sphere S, r=3`).
   - **PASS 6 (2 cửa sổ offline 100%):** Sửa `a=4` (`P.y=65`) và bấm `Chiếu sang HS` → cửa sổ `teach-screen.html` nhận trực tiếp `a=4, P.y=65`, `0` đáp án lộ, `0` lộ `teacherNote`.
   - **PASS 7 (Sau `Page.reload()` offline 100% + sửa tiếp + cô lập GV + hồi quy):** Khôi phục `a=4 (P.y=65)`, mở lại sửa thành `a=1 (P.y=2)` & lưu bền; GV khác (`gv_other_99`) thấy `0` bài; hồi quy Quiz `renderer/grader` đạt, `0` lỗi JS.
4. **Preview 8793 (`http://127.0.0.1:8793/ch03-preview.html`, `PID=19744`):** `verify-preview.mjs` PASS (`3` slide mẫu, `0` lỗi JS).

## 4. Giới hạn
- Lần đầu tiên trên mỗi thiết bị/trình duyệt bắt buộc có mạng để bấm **Tải bộ GeoGebra (2D + 3D)** từ máy chủ chính thức `geogebra.org` (hoặc khi GeoGebra nâng phiên bản mới làm đổi mã `hashId` cần bấm tải cập nhật lại).
- Kiểm thử chạy trên Chrome Headless desktop (chưa test tay trên iPad Safari vật lý / Apple Pencil / màn chiếu 2 monitor vật lý).
- Preview `8793` là bản dùng thử nhanh không đăng nhập (reload offline trên Preview sẽ rơi về vỏ App `index.html`; thử reload offline đầy đủ trên App PWA `index.html`).

## 5. Hướng dẫn hoàn tác riêng cho phần GeoGebra Studio 2D/3D
- Khôi phục các đoạn đã thêm cho GeoGebra Studio trong 9 tệp (`geogebra.html`, `js/teaching/teaching-model.js`, `js/teaching/teaching-sync.js`, `js/teaching/teaching-stage.js`, `js/teaching/teach-screen-entry.js`, `js/teaching/teaching-offline.js`, `js/teaching/teaching-ui.js`, `css/teaching.css`, `service-worker.js` hạ `v5.13.3` → `v5.13.2`), xóa báo cáo này và dòng `CH-03-GGB-STUDIO` cuối `.agents/skills/chi-huy/nhat-ky.md`.
- Dọn cache trình duyệt (nếu cần): xóa `thkc-ggb-runtime-v1` trong Cache Storage và khóa `thkc_ggb_toolkit_meta_v1` trong `localStorage`.
