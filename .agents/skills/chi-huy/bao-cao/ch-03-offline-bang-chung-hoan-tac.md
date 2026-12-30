# CH-03 (Phần 2) — Bằng chứng kiểm định & Hướng dẫn hoàn tác: Dạy học ngoại tuyến

- **Ngày thực hiện:** 2026-12-29
- **Mốc kiểm tra (`kiem-tra.cjs`):** `TẤT CẢ OK | --pass=dd6e6934a983b089a487b779` (`CACHE_VERSION = thkc-quiz-v5.13.2`)
- **Phạm vi giữ nguyên:** Giữ nguyên toàn bộ thay đổi có sẵn khác trong repo (`a00-*`, `audit-bank-a00.*`, `css/quiz.css`, `js/app.js`, `js/services/*`); không sửa `js/quiz/*`, `data/*`, `firestore.rules`, `cloudflare-worker/*`, `.github/*`; không production/deploy/commit/push/phí/PII; giữ nguyên preview `127.0.0.1:8793` (`PID=20228`).

## 1. Tệp tạo mới & chỉnh sửa

### Tệp mới (1 tệp)
- `js/teaching/teaching-offline.js` — Kiểm kê tài nguyên bài giảng (`analyzeDeckOfflineRequirements`), đọc hạn mức bộ nhớ (`readStorageQuota` + `navigator.storage.persist()`), tải trọn gói ngoại tuyến (`downloadDeckForOffline`: lưu IndexedDB theo GV, lưu khung trình chiếu & KaTeX & ảnh/video cùng nguồn & `.ggb` vào `thkc-teach-offline-v1`, làm nóng & bổ sung lõi + 16 chunk `deferredjs` runtime GeoGebra tương tác vào `thkc-ggb-runtime-v1`), kiểm định ngược trực tiếp từ Cache Storage/IndexedDB (`verifyDeckOfflineReadiness`) và xóa gói (`clearDeckOfflinePackage`). Chỉ báo `ready` khi đủ 100% tài nguyên và không có liên kết ngoài không hỗ trợ.

### Tệp chỉnh sửa (7 tệp)
1. `service-worker.js` — Nâng `CACHE_VERSION` lên `thkc-quiz-v5.13.2`; thêm 2 cache bền `thkc-teach-offline-v1` và `thkc-ggb-runtime-v1` (giữ lại qua các lần cập nhật SW trong `activate`); định tuyến `www.geogebra.org` / `cdn.geogebra.org` qua `geoGebraCacheFirst`; lưu `.ggb` vào `thkc-teach-offline-v1`; củng cố `handleNavigationRequest` cho `geogebra.html` và `teach-screen.html`; thêm `./js/teaching/teaching-offline.js` vào `TEACHER_ASSETS`.
2. `geogebra.html` — Gắn `window.__thkcGgbApi = api`, hỗ trợ `?warmup=1` báo tín hiệu `ggb-warmup-ready` / `ggb-warmup-error` qua `postMessage` cùng nguồn, bổ sung fallback đọc `.ggb` từ `caches.match()` khi `fetch` lỗi mạng.
3. `js/teaching/teaching-store.js` — Nâng `DB_VERSION` từ `1` lên `2` (không phá dữ liệu cũ), bổ sung store `offline_meta` kèm fallback `localStorage` để lưu trạng thái ngoại tuyến cô lập theo `teacherUid::deckId`.
4. `js/teaching/teaching-ui.js` — Thêm nút **Tải bài ngoại tuyến**, thanh tiến độ, hiển thị hạn mức bộ nhớ (quota), nhãn trạng thái (`Chưa tải` / `Sẵn sàng ngoại tuyến` / `Sẵn sàng cục bộ · Có link ngoài` / `Thiếu tài nguyên`), danh sách cảnh báo tài nguyên thiếu & link ngoài không hỗ trợ, nút kiểm tra/xóa gói và nhãn trạng thái trên thanh Trình chiếu.
5. `css/teaching.css` — Kiểu dáng khung ngoại tuyến, thanh tiến độ và hộp cảnh báo tuân thủ `css/variables.css`.
6. `index.html` — Bổ sung `https://www.geogebra.org https://cdn.geogebra.org` vào `connect-src` của CSP để tải bổ sung `deferredjs` chunks khi bấm **Tải bài ngoại tuyến**.
7. `MAP.md` — Cập nhật mô tả module `teaching-offline` trong `js/teaching/`.

## 2. Bằng chứng kiểm thử thực chạy (Chrome profile riêng + ngắt mạng thật)

1. **`kiem-tra.cjs --moc=...`:** `TẤT CẢ OK | --pass=dd6e6934a983b089a487b779` (8 tệp phạm vi, 0 lỗi cú pháp, 0 tệp precache thiếu, 0 khóa bí mật).
2. **Unit regression (`scratch/test-teaching-logic.mjs`):** **7/7 PASS** (chuyển 3 dạng câu, ghép đề, XSS URL, nhân bản/sắp xếp, chống lộ đáp án 4 nấc, cô lập GV, tọa độ nét vẽ chuẩn hóa).
3. **E2E Chrome Headless profile riêng (`scratch/test-ch03-offline-e2e.mjs`, `task-305`, 25s, exit 0):** **7/7 PASS** với tệp `.ggb` thật `assets/geogebra/toan/ngoai/chuong-2/bai_10/cau_01.ggb` (có thanh trượt `b`, diện tích `S`, điểm `A`):
   - **Bước 1–2 (PWA + hồi quy bài thường):** SW `thkc-quiz-v5.13.2` kích hoạt & kiểm soát trang; `renderer.js` + `grader.js` + link `.geogebra-link` đạt.
   - **Bước 3 (Tải bài ngoại tuyến khi online):** `status = ready`, `missingCount = 0`, `runtime = 24 tệp` (`deployggb.js`, core `<HASH>.cache.js`, CSS, `14 deferredjs chunks`), `quotaSupported = true`.
   - **Bước 4 (Lỗi thiếu tài nguyên & link ngoài):** Bài có `assets/geogebra/khong_ton_tai_404.ggb` + YouTube + `geogebra.org/m/...` báo `incomplete` (nêu đích danh tệp 404 và 2 loại link ngoài); bài đủ `.ggb` thật + YouTube báo `partial` (không báo `ready` tuyệt đối).
   - **Bước 5 (Ngắt mạng 100% — `Network.emulateNetworkConditions({ offline: true })` + tắt cứng HTTP server cục bộ):** Mở modal GeoGebra → tương tác thật đổi slider `b: 3 → 2.0` (`S: 5.00 → 1.50`, `A.x: 3 → 2.0`) → đóng hình → đổi sang Slide 1 (Lý thuyết nhúng inline GeoGebra) đổi `b: 3 → 1.5` → quay lại Slide 0 → mở lại modal đổi `b: 3 → 2.25` (`S: 5.00 → 2.21`) — **tất cả hoạt động tương tác thật 100% offline, không thay hình tĩnh**.
   - **Bước 6 (2 cửa sổ offline 100%):** Mở cửa sổ Học sinh `teach-screen.html` với CDP `offline: true` trên cả 2 cửa sổ; nạp từ cache, `0` lộ đáp án, `0` lộ ghi chú mật GV, tương tác thật GeoGebra ngay trên cửa sổ HS (`b: 3 → 2.5`, `S: 5.00 → 3.04`).
   - **Bước 7 (Sau `Page.reload()` hoàn toàn offline):** Vỏ PWA + bài giảng IndexedDB + trạng thái `ready` khôi phục đủ; mở lại GeoGebra tương tác thật `b: 3 → 1.75`, `S: 5.00 → 0.90`, `A.x = 1.75`, **0 lỗi JS**.
4. **Preview 8793 (`http://127.0.0.1:8793/ch03-preview.html`, `PID=20228`):** `verify-preview.mjs` xác nhận khởi động sạch 3 slide mẫu, 0 lỗi JS; đã thêm nút thử cảnh báo link ngoài và ghi chú phân biệt rõ Preview 8793 vs App PWA (`index.html`).

## 3. Giới hạn & phân biệt môi trường
- **Liên kết ngoài không hỗ trợ ngoại tuyến:** Video YouTube/Vimeo, video từ máy chủ ngoài không CORS và link GeoGebra web (`geogebra.org/m/...` iframe cross-origin) được cảnh báo cụ thể theo từng trang và không bao giờ báo `ready` tuyệt đối.
- **Preview 8793 vs App PWA:** Preview `http://127.0.0.1:8793/ch03-preview.html` là trang thử nhanh không cần đăng nhập (không nằm trong precache của `service-worker.js`); bấm **Tải bài ngoại tuyến** trên Preview vẫn tải được `.ggb` và runtime GeoGebra, nhưng nếu **F5 tải lại trang Preview lúc offline** sẽ rơi về vỏ App chính `index.html`. Để thử toàn bộ quy trình **reload offline**, dùng App PWA (`index.html`).
- **Chế độ 3D / thiết bị vật lý:** Kiểm thử tự động chạy chế độ `classic` trên Chrome Headless desktop với tệp `.ggb` thật; chưa kiểm tay trên iPad Safari vật lý hoặc file `.ggb` 3D nặng trên máy RAM thấp.

## 4. Hướng dẫn hoàn tác riêng cho phần Dạy học ngoại tuyến (giữ phần CH-03 trước đó hoặc hoàn tác toàn bộ)

### A. Chỉ hoàn tác phần Dạy học ngoại tuyến (trở về mốc `BK0phE` trước lượt này)
```powershell
Remove-Item -Force js/teaching/teaching-offline.js, .agents/skills/chi-huy/bao-cao/ch-03-offline-bang-chung-hoan-tac.md
```
Sau đó khôi phục các đoạn đã thêm cho phần ngoại tuyến trong: `service-worker.js` (hạ `v5.13.2` về `v5.13.1`, gỡ `TEACH_OFFLINE_CACHE`/`GGB_RUNTIME_CACHE`/`geoGebraCacheFirst`), `geogebra.html` (gỡ `warmup` + `caches.match` fallback), `js/teaching/teaching-store.js` (gỡ `offline_meta`), `js/teaching/teaching-ui.js` (gỡ nút/panel ngoại tuyến), `css/teaching.css` (gỡ `.teach-offline-*`), `index.html` (gỡ `www.geogebra.org cdn.geogebra.org` khỏi `connect-src`), `MAP.md` và dòng cuối `.agents/skills/chi-huy/nhat-ky.md`.

### B. Dọn bộ đệm ngoại tuyến trên trình duyệt (nếu cần)
- DevTools → Application → Cache Storage: xóa `thkc-teach-offline-v1` và `thkc-ggb-runtime-v1`; IndexedDB → `thkc_teaching_db_v1` → xóa `offline_meta`.
