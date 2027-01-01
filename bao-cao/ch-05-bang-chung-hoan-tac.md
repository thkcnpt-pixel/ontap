# Báo Cáo Bằng Chứng & Hoàn Tác — CH-05

- **Mã phiếu:** CH-05
- **Thời điểm:** 2027-01-01 (local, chưa commit/push/deploy)
- **Thư mục làm việc:** `C:\Users\54rrr\Documents\GitHub\ontap`
- **Trạng thái:** ĐẠT trọn bộ CH-05 (phần 1–3: 7/7 unit + 4/4 Chrome E2E PASS; phần 4 Giao diện 2 tầng: 2/2 unit + 3/3 Chrome E2E desktop/mobile PASS, 0 lỗi Console/PageError).

## 1. Tóm tắt hạng mục đã thực hiện
1. **Nút Nộp bài trên điện thoại (<768px):**
   - Thêm `#btn-submit-mobile` gọn (`min-height: 44px`, `75×44px`) đặt trong `#quiz-header .smart-header__row` bên phải đồng hồ `#quiz-timer`; ẩn hoàn toàn nút `#btn-submit` cũ ở cuối cột trên mobile (`max-width: 767px`), giữ nguyên trên desktop (`>=768px`).
   - Rút gọn `#quiz-subject` và `#quiz-progress-text` bằng `ellipsis` trong `.smart-header__title` (`flex: 1 1 0; min-width: 0`) và giữ `#quiz-timer` (`flex-shrink: 0`) không bị che/ép kể cả khi tên bài rất dài hoặc bật chế độ CBT.
   - Giữ nguyên toàn bộ luồng xác nhận nộp bài (`requestSubmitQuiz`, hộp thoại `#confirm-dialog`, kiểm tra CBT, luyện 9+, `quickSubmit`).
2. **Nhớ trạng thái giao diện theo màn & tài khoản cục bộ:**
   - Bổ sung bộ lưu trữ cục bộ tách theo UID `thkc_ui_state_v1_<uid>` trong `js/core/storage.js` (`createDefaultViewState`, `sanitizeViewState`, `readViewState`, `writeViewState`, `patchViewState`, `saveScreenScroll`, `getScreenScroll`).
   - Lưu và khôi phục vị trí cuộn, chuyên đề mở (`category-item.is-open` theo môn), bộ lọc tìm kiếm (`#step2-topic-search`, lọc đề đã giao & thống kê GV), tab hoạt động (tab Trang chủ, bước Wizard 1–3 + phần ôn, môn Radar AI, tab Không gian Giáo viên) khi quay lại và khi tải lại trang (F5).
   - Bảo vệ phiên thi: loại trừ tuyệt đối màn `quiz` khỏi `lastScreen` và lưu/khôi phục cuộn; hủy tác vụ khôi phục cuộn ngay khi vào bài thi hoặc khi người dùng tự cuộn; ưu tiên deep link `?exam=`/`?join=` và `#teacher`.
   - Tách tài khoản nghiêm ngặt: bỏ qua `null`/`anon`, dọn trạng thái DOM & biến bộ nhớ qua sự kiện `thkc:account-changed` khi đăng xuất hoặc đổi tài khoản trực tiếp.
3. **Cài đặt phím tắt tùy ý & tổ hợp:**
   - Nâng cấp mục **Phím tắt** trong `js/ui/preferences.js` và trình nghe phím trong `js/quiz/controller.js` hỗ trợ ghi phím tùy ý và tổ hợp (`Ctrl`/`Alt`/`Shift`/`Meta` + phím) cho từng đáp án `A–D` (`ans1..ans4`) cùng toàn bộ phím tắt học hiện có (`previous`, `next`, `flag`, `music`, `focus`).
   - Hỗ trợ báo trùng rõ hành động xung đột & khóa lưu khi trùng, nút **Gỡ** từng phím (`Chưa gán`), nút **↺** đặt lại từng phím (có kiểm trùng) và đặt lại toàn bộ phím tắt, phím `Esc` chỉ hủy ghi mà không đóng hộp thoại Cài đặt.
   - Tương thích ngược cấu hình cũ (`digits: '1234' | '5678'`, phím đơn cũ trong `localStorage` và nhập JSON hồ sơ).
   - Bảo vệ nhập liệu & hộp thoại (`isEditableTarget`, `shouldIgnoreHotkeyEvent`): chặn phím tắt khi gõ ở `input` chữ/số/tìm kiếm, `textarea`, `select`, `contenteditable`, IME composing, hoặc khi modal đang mở; vẫn cho phép phím tắt hoạt động khi focus nằm trên checkbox/switch (`#toggle-view-mode`).
   - **Loại trừ đúng phạm vi:** không bổ sung logic sửa Num Lock/Numpad; giữ nguyên chấm điểm (`grader.js`), dữ liệu (`data/`, `assets/`), backend (`cloudflare-worker/`, `firestore.rules`) và Service Worker (`service-worker.js`).
4. **Giao diện 2 tầng trong Cài đặt (`js/ui/preferences.js`, `css/preferences.css`):**
   - **Tầng 1 (hiện ngay, 1 chạm tự lưu):** 6 mẫu xem trước trực quan (`Ôn Tập Sáng`, `Ôn Tập Tối`, `Giấy ấm`, `Dịu mắt`, `Tập trung`, `Theo máy`), cỡ chữ 4 mức thống nhất (`Nhỏ 15px`, `Vừa 17px`, `Lớn 20px`, `Rất lớn 23px`), nút **Mặc định** và thanh **Hoàn tác 5 giây** đếm ngược tự ẩn, tự lưu ngay vào `ontap.device.v1` + đồng bộ `thkc_theme` (không ghi đè cấu hình cũ khi chưa chạm, không làm mất ảnh nền/âm thanh/phím tắt/hồ sơ/cài đặt làm bài).
   - **Tầng 2 (thu gọn mặc định `<details class="pref-advanced">`):** Giữ nguyên toàn bộ thiết lập nâng cao cũ (chế độ, 5 bảng màu cũ OLED/Giấy vàng/Rừng/Biển/Tím, màu nhấn, tương phản cao, bo góc, giảm chuyển động, ảnh nền, độ rõ/làm mờ, văn bản chi tiết).
   - **Mobile & phạm vi:** Lưới 2 cột + thanh tab `flex-wrap: wrap` + `overflow-x: hidden` chống cuộn ngang mobile (`<=680px`); giữ nguyên hoàn toàn màn hình làm bài `#screen-quiz`, tuyệt đối không thêm bảng chỉnh nhanh trên màn thi.

## 2. Danh sách tệp đã thay đổi
- `index.html` — Thêm nút `#btn-submit-mobile` trong `#quiz-header .smart-header__row`.
- `css/layout.css` — Kiểu nút nộp mobile `<768px`, ẩn nút `#btn-submit` cũ trên mobile, chống tràn/che đồng hồ và tên bài dài.
- `css/preferences.css` — Kiểu danh sách phím tắt tùy chỉnh, trạng thái ghi phím và cảnh báo trùng.
- `js/core/storage.js` — Tầng lưu/đọc/chuẩn hóa trạng thái giao diện cục bộ theo UID, chặn lưu màn `quiz`.
- `js/core/router.js` — Bổ sung `setBeforeLeaveScreenHandler` để ghi nhận vị trí cuộn trước khi chuyển màn.
- `js/app.js` — Nối lưu/khôi phục tab, bước Wizard, chuyên đề mở, lọc Bước 2, vị trí cuộn, dọn trạng thái khi đổi tài khoản.
- `js/ui/student-ai-view.js` — Lưu/khôi phục môn Radar AI và dọn trạng thái khi đổi tài khoản.
- `js/ui/teacher-lms-view.js` — Lưu/khôi phục tab GV, bộ lọc Đề đã giao & Thống kê, dọn trạng thái khi đổi tài khoản.
- `js/ui/preferences.js` — Bộ ghi/chuẩn hóa/khớp phím tắt tùy ý & tổ hợp, tương thích cấu hình cũ, kiểm trùng, gỡ/đặt lại, bảo vệ nhập liệu; Giao diện 2 tầng (6 mẫu xem trước 1 chạm tự lưu, cỡ chữ 4 mức thống nhất, Mặc định + Hoàn tác 5s, Nâng cao thu gọn).
- `js/ui/settings-modal.js` — Bảo vệ `data-quiz-font` (`data-device-text-scale`) để `settings.fontSize` mặc định không ghi đè cỡ chữ 4 mức thiết bị khi F5 (vẫn giữ tương thích khi chưa chọn mức thiết bị).
- `js/quiz/controller.js` — Gắn `#btn-submit-mobile` vào `requestSubmitQuiz()` và nối phím tắt làm bài vào bộ khớp mới.
- `.agents/skills/chi-huy/nhat-ky.md` & `.agents/skills/chi-huy/quyet-dinh.md` — Ghi nhật ký CH-05 và bẫy mới.

## 3. Bằng chứng kiểm thử
- **Cú pháp JS (`node --check`):** PASS 7/7 tệp JS đã sửa.
- **Kiểm thử logic hồi quy (`test-ch05-unit.mjs`, chạy Node ESM trên module thật):** PASS 7/7 ca:
  1. Không có logic Num Lock/Numpad trong `controller.js` và `preferences.js`.
  2. `eventToHotkey` phân tích phím đơn, tổ hợp (`Shift+1`, `Ctrl+Alt+K`, `Alt+ArrowLeft`), `Space`, `F2`, `/`, bỏ qua phím bổ trợ đơn lẻ và IME composing.
  3. `normalizeHotkey` & `isDisallowedHotkey` chuẩn hóa thứ tự bổ trợ, hỗ trợ phím `+`/`Ctrl++`, chặn `Escape`/`Tab`/`Shift+Tab`.
  4. Tương thích cấu hình cũ `digits: '5678'` trong `cleanPreferences`, `resolveHotkeys` và kiểm tra nhập JSON hồ sơ.
  5. Phát hiện trùng phím tắt trên 9 hành động, bỏ qua hành động đã gỡ (`''`).
  6. Bảo vệ nhập liệu (`input[type=text/search/number]`, `textarea`, `select`, `contenteditable`, modal mở) và không chặn nhầm `checkbox`/`range`/`button`.
  7. Cô lập tài khoản `uid_A`/`uid_B`, bỏ qua `null`/`anon`, chặn lưu `quiz` ở `lastScreen` và `scroll`, bảo toàn `openTopics: []`.
- **Kiểm thử trình duyệt Chrome thật (CDP headless, fixture Firebase giả cục bộ không dùng dữ liệu/bí mật thật):** PASS 4/4 kịch bản (0 lỗi Console/PageError):
  - **T1 Mobile 390×844 (Tối) & 360×800 (Sáng):** `#btn-submit-mobile` nằm trong `#quiz-header .smart-header__row` (`75×44px`), `#quiz-timer` (`58px`) không bị che, tên bài dài còn `175px` (390px) / `145px` (360px) cắt `ellipsis` sạch, `scrollWidth <= innerWidth`, nút `#btn-submit` cũ đã ẩn, cuộn xuống bấm `#btn-submit-mobile` mở đúng `#confirm-dialog`.
  - **T2 Desktop 1440×900:** Giữ `#btn-submit` desktop và ẩn `#btn-submit-mobile`; cấu hình cũ `digits: '5678'`, `previous: 'Z'` tự chuyển sang `ans1..ans4 = 5..8`; `Esc` hủy ghi mà không đóng Cài đặt; gán phím đơn `K` (`ans1`) và tổ hợp `Alt+2` (`ans2`) hoạt động ngay cả khi focus ở `#toggle-view-mode`; báo trùng khi gán `K` cho `ans3`; gỡ `flag` -> `Chưa gán` và phím `F` ngừng kích hoạt; nhập `z`/`k`/`Alt+2` trong ô Phần III `.short-input` được bảo vệ hoàn toàn; đặt lại toàn bộ phím tắt khôi phục mặc định `1..4, A, D, F, P, Q`.
  - **T3 ViewState Học sinh (1280×720):** Đóng/mở chuyên đề Bước 2 (`[NHTP]`), nhập lọc `"Nguyên hàm"`, sang Bước 3 rồi quay lại và F5 đều khôi phục đủ chuyên đề mở + lọc + tab `practice`; chuyển sang màn AI chọn `Vật lí`, cuộn `320px`, F5 khôi phục đúng `vatly` & `scrollY=320`; vào phiên thi `quiz` cuộn về `0`, không ghi `lastScreen='quiz'` hay `scroll.quiz`; đổi sang tài khoản `acct_B` về sạch mặc định `home/classroom`, không lẫn dữ liệu `acct_A`.
  - **T4 ViewState Giáo viên (1280×800):** Phát hiện và đã vá lỗi `createDefaultViewState().lastScreen='home'` đè `viewRole='teacher'` ở lần đầu đăng nhập (đổi thành `null`); sau khi vá, F5 khôi phục đúng tab `assignments` và ô tìm kiếm `"KT45P"`, đổi trực tiếp sang `gv_B` đặt lại sạch về tab `classes` và ô tìm rỗng.
- **Kiểm thử Giao diện 2 tầng (`test-ch05-ui2t.mjs`, Node ESM + Chrome CDP headless, 0 lỗi Console/PageError):** PASS 2/2 unit + 3/3 web:
  - **Lỗi phát hiện & đã sửa trong lúc test:** Khi F5 với `textScale='xl'`, `applyFontSizeSetting()` ở `js/ui/settings-modal.js` ghi đè `data-quiz-font` về `'md'`; đã vá bằng cờ `data-device-text-scale` (nhường quyền cho cỡ chữ 4 mức khi người dùng đã chọn, vẫn giữ nguyên `settings.fontSize` cũ nếu chưa chọn).
  - **W1 Desktop 1440×900:** Đủ 6 mẫu xem trước (`Ôn Tập Sáng`, `Ôn Tập Tối`, `Giấy ấm`, `Dịu mắt`, `Tập trung`, `Theo máy`), 4 mức chữ (`Nhỏ`, `Vừa`, `Lớn`, `Rất lớn`), 1 chạm tự lưu không cần bấm Lưu & giữ nguyên qua F5, nút Mặc định + Hoàn tác 5s khôi phục đúng trạng thái trước và tự ẩn sau 5s, màn thi `#screen-quiz` tuyệt đối không thêm chỉnh nhanh.
  - **W2 Tương thích cấu hình cũ (1280×800):** Cấu hình cũ `{ palette: 'Biển', font: 'Georgia', question: 22, digits: '5678' }` giữ nguyên `#06152a`, phông `Georgia`, cỡ `22px`, phím `ans1='5'` trong Nâng cao thu gọn.
  - **W3 Mobile 390×844 & 360×800:** 0 tràn ngang (`scrollWidth <= clientWidth`) trên `documentElement`, `#settings-dialog`, `#settings-form`, `.pref-main`, `nav`, `.pref-pane`, `.preset-grid`, `.text-scale-grid` ở cả Tầng 1 và khi mở Nâng cao; `Dịu mắt` + `Lớn` tự lưu giữ nguyên qua F5.

## 4. Hạn chế & lỗi quyền
- `git status --short --branch` xác nhận đúng nhánh `main...origin/main`, 11 tệp mã nguồn CH-05 + 2 tệp sổ `chi-huy` + `bao-cao/`, không chạm chấm điểm (`grader.js`), dữ liệu (`data/`, `assets/`), backend (`cloudflare-worker/`, `firestore.rules`) hay `service-worker.js`.
- Kiểm thử trình duyệt chạy với Firebase Auth/Firestore giả cục bộ (không dùng tài khoản/bí mật thật, không commit/push/deploy).
- `service-worker.js` giữ nguyên theo yêu cầu nên khi triển khai thực tế sau này cần tăng `CACHE_VERSION` ở bước phát hành riêng.

## 5. Cách hoàn tác
Vì chưa commit/push/deploy, hoàn tác sạch toàn bộ CH-05 bằng một lệnh Git tại thư mục repo:
```powershell
git checkout -- index.html css/layout.css css/preferences.css js/core/storage.js js/core/router.js js/app.js js/quiz/controller.js js/ui/preferences.js js/ui/settings-modal.js js/ui/student-ai-view.js js/ui/teacher-lms-view.js .agents/skills/chi-huy/nhat-ky.md .agents/skills/chi-huy/quyet-dinh.md
Remove-Item -Force bao-cao/ch-05-bang-chung-hoan-tac.md
```
