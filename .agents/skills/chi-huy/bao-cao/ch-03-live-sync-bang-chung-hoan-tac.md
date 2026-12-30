# CH-03 · Báo cáo Bằng chứng & Hướng dẫn Hoàn tác: Sửa lớp GeoGebra, Đổi nhãn Màn hình trình chiếu & Tự đồng bộ 2 cửa sổ thời gian thực

- **Thời điểm:** 2026-12-29 (SW `thkc-quiz-v5.13.4`)
- **Phạm vi sửa đổi:**
  - `css/components.css`: nâng `.ggb-modal` lên `z-index: calc(var(--z-modal) + 60)` (`1060` > `.teach-presenter` `1000`) và `.ggb-modal[hidden] { display: none !important; }`.
  - `css/teaching.css`: chuẩn hóa kích thước `100vw × 100dvh`, `z-index: calc(var(--z-modal) + 50)` (`1050`) cho `.teach-ggb-studio` & `.teach-ggb-overlay` (kèm `[hidden] { display: none !important; }`), tối ưu thanh tiêu đề khi thu hẹp viewport (`<= 768px`).
  - `geogebra.html`: hỗ trợ cờ `sync=1` (lắng nghe `registerUpdateListener` / `Add` / `Remove` / `Rename` / `Clear`, gộp batch ~20ms gửi `ggb-live-delta` cho `setValue`/`setCoords`/`setCoords3d` và debounce `getXML` ~65ms khi vẽ/xóa/đặt lại) và `readonly=1` (ẩn toàn bộ thanh công cụ/nhập đại số/stylebar/reset của GV trên màn chiếu), thêm `ResizeObserver` theo khung stage.
  - `js/ui/geogebra-modal.js`: phát sự kiện `thkc:ggb-modal-closed` khi đóng modal link ngoài để đồng bộ tắt lớp chiếu.
  - `js/teaching/teaching-model.js`: mở rộng `buildGeoGebraEmbedUrl` với cờ `sync` và `readonly` (khi `readonly=true` luôn tắt `studio` và `sync`).
  - `js/teaching/teaching-sync.js`: giữ trường `file` nội bộ hợp lệ (`assets/geogebra/*.ggb`), không gửi `scratchpadStrokes` khi bảng nháp đang tắt, mở rộng `FORBIDDEN_STUDENT_KEYS` (`privateDraft`, `teacherDraft`, `draft`, `nextSlide`, `teacherConsole`, `hiddenSteps`, `unrevealedHint`), bổ sung kênh streaming nhẹ `sendLiveStroke` và `sendLiveGeoGebraDelta` qua `BroadcastChannel` (không chặn `localStorage` khi đang kéo) kèm debounce lưu snapshot.
  - `js/teaching/teaching-board.js`: giảm chu kỳ phát `emitLive` xuống `16ms` (~60fps) khi đang kéo bút/highlight/hình; xóa sạch `activeStroke` và phát `emitLive(null, true)` khi `undo`/`redo`/`clear`.
  - `js/teaching/teaching-stage.js`: hỗ trợ `syncGeoGebra` (trình chiếu GV) và `studentReadOnly` (ẩn nút mở/sửa GV & bật `readonly=1` trên màn chiếu).
  - `js/teaching/teaching-ui.js`: đổi nhãn `"Mở cửa sổ HS"` → `"Mở màn hình trình chiếu"`, sửa `openSlideGeoGebraFromTarget` giữ `file` từ `slide.geogebra`, sửa `btn-pres-fullscreen` dùng `document.documentElement.requestFullscreen()` tránh lớp trình chiếu che modal/studio ở chế độ toàn màn hình, tự đồng bộ GeoGebra 2 cửa sổ khi mở/kéo điểm/slider/vẽ/đóng/đổi slide (không cần bấm gửi từng lần, không phát khi đang soạn trong Editor), phát `liveStroke` qua kênh nhẹ.
  - `js/teaching/teach-screen-entry.js` & `teach-screen.html`: cập nhật tiêu đề `"Màn hình trình chiếu"`, nhận `LIVE_STROKE` (vẽ lại trực tiếp canvas không dựng lại DOM) và `LIVE_GGB_DELTA` (hàng đợi nếu iframe đang khởi tạo, áp dụng trực tiếp `setValue`/`setCoords`/`setXML` không tải lại iframe), tự đóng/mở lại theo trạng thái GV.
  - `service-worker.js`: tăng `CACHE_VERSION` lên `thkc-quiz-v5.13.4`.

## Nguyên nhân lỗi cũ trên Preview 8794
1. `buildStudentPayload()` bỏ sót trường `file` của `slide.geogebra` nội bộ, khiến nút `Mở lớn GeoGebra` trong Trình chiếu rơi vào `openGeoGebraModal()` (`#geogebra-modal` có `z-index: 950`), bị `.teach-presenter` (`z-index: 1000`) che kín dù iframe đã tải xong.
2. Nút Toàn màn hình trước đó gọi `overlay.requestFullscreen()` khiến `#teach-presenter-overlay` chiếm Top Layer và che các lớp anh em.
3. Khi đang trình chiếu 2 cửa sổ, thao tác trên GeoGebra chưa tự đồng bộ (`open`/`drag`/`draw`/`close`/`slide switch`), đòi bấm nút gửi thủ công.

## Bằng chứng kiểm định thực chạy (exit code = 0)
1. **Kiểm tra tĩnh dự án (`node .agents/skills/chi-huy/scripts/kiem-tra.cjs` — exit 0):**
   - OK cú pháp JS (`68` file), JSON hợp lệ (`110` file), precache đủ (`82` đường dẫn), `CACHE_VERSION thkc-quiz-v5.13.4`, 0 bí mật bị lộ.
2. **Unit test logic & chống lộ riêng tư (`scratch/test-ch03-sync-unit.mjs` — exit 0, `UNIT_PASS 4/4`):**
   - `buildGeoGebraEmbedUrl` ép tắt `studio`/`sync` khi `readonly=1`.
   - `buildStudentPayload` + `inspectStudentPayloadForLeaks` chặn sạch `teacherNote`, `teacherUid`, đáp án/gợi ý/bước chưa mở, `scratchpadStrokes` khi tắt bảng nháp, và loại bỏ đường dẫn không an toàn (`javascript:...`).
3. **Test trình duyệt Chrome thật 2 cửa sổ (`scratch/test-ch03-live-sync.mjs` trên `http://127.0.0.1:8794/ch03-preview.html` + `teach-screen.html` — exit 0, `PASS: true`, `teacherErrors: []`, `studentErrors: []`):**
   - **T1 (Nhãn & 1 màn hình an toàn):** Nút hiển thị chính xác `"Mở màn hình trình chiếu"`, `#teach-presenter-console` ẩn và rỗng (`0` byte), không lộ `teacherNote` hay đáp án.
   - **T2 (Lớp trên cùng, thu hẹp viewport, đóng/mở lại):**
     - Desktop `1280×820`: `#teach-ggb-studio-overlay` (`z-index: 1050`) > `.teach-presenter` (`1000`), `elementFromPoint` trúng `teach-ggb-studio-iframe` (`1280×767`), `isCoveredByPresenter: false`, `cau_01.ggb` nạp đủ `5` đối tượng.
     - Thu hẹp viewport `420×600`: vẫn nằm lớp trên cùng, `overflowX: false`, nút `Đóng` hiện đủ trong khung (`iframe 420×484`).
     - Đóng & mở lại: mở lại đạt `5` đối tượng; modal link ngoài `#geogebra-modal` (`z-index: 1060`) cũng nằm trên `.teach-presenter`.
   - **T3 (2 cửa sổ tự đồng bộ GeoGebra & kiểm riêng tư):**
     - `inspectStudentPayloadForLeaks` `ok: true` (`0` vi phạm); gõ ghi chú bí mật `BI_MAT_NHAP_RIENG_GV_998877` ở Màn GV riêng → không xuất hiện trong DOM/payload Màn hình trình chiếu; không có console/thanh công cụ GV; iframe màn chiếu bật `readonly=1` (`toolbarVisible: false`, `noStudioParam: true`).
     - Bấm `Mở lớn GeoGebra` ở GV → màn chiếu tự mở (`z-index: 1050`, không bấm gửi).
     - Vẽ mới `s_live` (slider), `P_live` (điểm), `C_live` (đường tròn) → tự xuất hiện trên màn chiếu.
     - Kéo liên tục 3 bước `(s=2, P=(1.5,2.5)) → (s=3.1, P=(2.8,1)) → (s=4.5, P=(4,-1.5))`: giá trị trên màn chiếu khớp chính xác; độ trễ kênh delta `1–16 ms`, độ trễ áp dụng `1 ms`, end-to-end poll `30–93 ms`.
     - Đóng trên GV → màn chiếu tự đóng; mở mới 2D vẽ `f_new(x)=2*x+1` → màn chiếu tự hiện; chuyển sang Slide 2 → màn chiếu đóng GeoGebra và chuyển Slide 2.
   - **T4 (Nét bút khi đang kéo, highlight, tẩy, undo):**
     - Giữa lúc đang kéo bút (trước `pointerup`), màn chiếu đã nhận `liveStroke` (`3` điểm, `143` mẫu pixel đã vẽ lên `#student-ink-canvas`, độ trễ `0–1 ms`, tối đa `5 ms`).
     - Thả bút (`strokes=1`) → vẽ Highlight (`strokes=2`) → Tẩy nét bút (`strokes=1`, còn Highlight) → Undo lần 1 (`strokes=2`) → Undo lần 2 (`strokes=1`, còn Pen): đồng bộ chuẩn từng bước.
   - **T5 (Ngoại tuyến thật 2 cửa sổ):** Tải gói ngoại tuyến (`dlStatus: ready`), bật `Network.emulateNetworkConditions(offline: true)` ở cả 2 cửa sổ, mở `cau_01.ggb` (`5` đối tượng cả 2 bên), kéo `k_off = 7.5` → màn chiếu đồng bộ chính xác `7.5` hoàn toàn ngoại tuyến.
   - **T6 (Hồi quy `index.html`):** `#geogebra-modal` giữ nguyên hoạt động (`z-index: 1060`), không lỗi JS.

## Giới hạn đã biết
- Đồng bộ 2 cửa sổ dựa trên `BroadcastChannel` cùng nguồn (same-origin) + fallback `localStorage`, áp dụng cho 2 cửa sổ trên cùng một máy/trình duyệt (không truyền qua máy chủ Internet nên chi phí = `0`).
- Với liên kết GeoGebra trực tuyến ngoài nguồn (`geogebra.org/m/...`), do khác nguồn (cross-origin iframe) trình duyệt không cho đọc sự kiện kéo bên trong iframe nên chỉ tự đồng bộ mở/đóng/đổi slide; cần đồng bộ kéo điểm/slider đầy đủ thì dùng tệp `.ggb` nội bộ hoặc công cụ dựng hình GeoGebra nhúng.
- Một số tệp `.ggb` có lưu sẵn khung Đại số (Algebra View) trong XML gốc vẫn hiển thị danh sách đối tượng ở chế độ chỉ đọc (không có thanh công cụ, không có ô nhập lệnh, không chuột phải chỉnh sửa).

## Hướng dẫn Hoàn tác Riêng (Chỉ phần sửa đợt này)
Nếu muốn hoàn tác riêng các tệp đã chỉnh trong đợt cập nhật này mà giữ nguyên các phần khác trong repo:
```powershell
git checkout -- css/components.css css/teaching.css geogebra.html js/ui/geogebra-modal.js js/teaching/teaching-model.js js/teaching/teaching-sync.js js/teaching/teaching-board.js js/teaching/teaching-stage.js js/teaching/teaching-ui.js js/teaching/teach-screen-entry.js teach-screen.html service-worker.js
```
(Và xóa tệp báo cáo `.agents/skills/chi-huy/bao-cao/ch-03-live-sync-bang-chung-hoan-tac.md` cùng dòng nhật ký `CH-03-LIVE-SYNC` cuối `.agents/skills/chi-huy/nhat-ky.md` nếu muốn hoàn tác cả sổ ghi.)
