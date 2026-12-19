# Nhật ký Tổng Chỉ Huy (trạng thái dự án cho skill chi-huy)
Chi-huy đọc phần "Quyết định đã chốt" + ~15 dòng cuối. Thợ chỉ NỐI THÊM dòng mới ở cuối, không viết lại file.

## Quyết định đã chốt (chỉ chi-huy sửa khi chủ dự án chốt quy ước mới)
- Xuất đề in: giữ nguyên các ô tự do (Sở, Trường, Kỳ thi, Thời gian, Mã đề, mẫu tiêu đề). Chỉ thêm 3 cách học sinh trả lời: khoanh trên đề / điền ô đầu đề / tô Phiếu Trả Lời trắc nghiệm rời (phiếu nằm riêng 1 mặt A4).
- Phiếu tô: Số báo danh 6 cột, Mã đề 4 cột (hỗ trợ cả mã 3 số và 4 số).
- Chi-huy chỉ ra lệnh và ghi nhận; thợ tự code, tự kiểm tra (kiem-tra.cjs), tự sửa, tự báo cáo.
- Việc nhạy cảm (firestore.rules, cloudflare-worker, cấu trúc dữ liệu, deploy) thợ được tự làm, chủ dự án đã cho phép (2026-12-08). Chỉ cấm: xóa hàng loạt dữ liệu thật, đổi ID câu hỏi, lộ khóa bí mật, trừ khi Form ghi đích danh.
- Quy trình: Thợ Code → Thợ Test Code (soi ruột) → Thợ Test Web (mở web thật); bỏ bước không cần (sửa chữ/màu bỏ Test Code; sửa script/Worker bỏ Test Web). Lặp lại tối đa 3 vòng.
- Đội hình: Chi-huy (ra lệnh) + Thợ Code + Thợ Test Code + Thợ Test Web + Cô Lao Công + Kỹ Sư Coder + Kỹ Sư Designer. Cô Lao Công có chế độ QUÉT (báo cáo) và DỌN; lần đầu luôn QUÉT trước. Kỹ Sư Coder/Designer KHÔNG tự sửa: chỉ KHÁM rồi LẬP PHIẾU chi tiết cho Thợ Code (model rẻ) làm.
- Lao Công không xóa hẳn: chuyển vào thùng rác ngoài repo `..\_ontap-thung-rac\<lô>\`, hoàn tác bằng `thung-rac.cjs hoan-tac`. Xóa hẳn chỉ khi Form ghi `ĐỔ THÙNG RÁC: có`.
- Phiếu cho Thợ Code do Kỹ Sư lập: mỗi phiếu nhỏ (≤5 file), đã grep kiểm neo, có số đo trước/sau; chi-huy giao nguyên file phiếu, không viết lại. Đổi ảnh sang WebP chỉ do Coder lập phiếu (đụng dữ liệu), Designer chỉ đề xuất.
- Phân model (gợi ý tiết kiệm): mạnh cho Chi-huy, Kỹ Sư Coder, Kỹ Sư Designer, Thợ Test Code; rẻ cho Thợ Code, Lao Công; vừa cho Thợ Test Web (cần nhìn ảnh).
- CỔNG XÁC NHẬN (chủ dự án chốt 2026-12-12): chi-huy phải báo cáo trước khi làm và chỉ giao việc sau khi chủ dự án nói rõ "xác nhận"; áp dụng cho mọi vai, mỗi bước một lần xác nhận (trừ khi chủ dự án nói "xác nhận cả chuỗi"). Deploy/dọn dữ liệu luôn xác nhận riêng.
- Test web mặc định chạy bản local; test web thật chỉ sau khi đã deploy.
- Tài khoản test học sinh chuyên dụng (giữ lại dùng lâu dài, không xóa; không ghi mật khẩu vào repo): `test.hs.ontap@onluyendevbythkc.click`.

## Bẫy mới (thợ đọc trước khi code; chi-huy nối thêm 1 dòng/lỗi mới)
- Hàm trả object bọc (`buildExamDraftFromBlueprint` → `{items:[{question,...}]}`) phải mở đúng lớp, nếu không in ra `[object Object]`.
- Khóa chiều cao cố định + `overflow:hidden` làm mất mốc đen ở góc phiếu in; dùng chiều cao tự nhiên.
- Các thẻ `<dialog class="modal">` trong `index.html` đóng/mở bằng thuộc tính `open`, không dùng `[hidden]`; kiểm tra modal đang mở phải dùng `dialog[open], .modal:not(dialog):not([hidden])`.

## Việc đề xuất tiếp (chưa làm)
- Rà soát toàn bộ + đẩy bản mới lên web và Cloudflare.
- Bổ sung câu hỏi cho Hóa (9 câu), Sinh (7), Anh (47); Toán thiếu câu Phần I/II ở một số chuyên đề (Tổ hợp, Xác suất).

## Nhật ký (nối thêm ở cuối)
2026-12-08 22:10 | XUAT-DE-OMR | XONG | Bốc đề theo cấu trúc chương/loại câu/độ khó + 3 chế độ trả lời + phiếu tô OMR rời 1 mặt A4 | teacher-print-studio.js, exam-print.service.js, index.html, service-worker.js (CACHE v5.9.1) | CHƯA TEST TAY: in thử PDF/Word thật, kiểm tra phiếu vừa 1 mặt A4
2026-12-08 22:18 | CACHE-BUMP | CẦN-LÀM | kiem-tra.cjs báo: exam-print.service.js và teacher-print-studio.js được vá SAU lần tăng v5.9.1 → cần tăng CACHE_VERSION lên v5.9.2 trước khi deploy | service-worker.js (chỉ đổi số phiên bản) | thợ tự làm ở việc kế tiếp
2026-12-08 22:55 | DOI-HINH | XONG | Thêm Cô Lao Công, Kỹ Sư Coder, Kỹ Sư Designer + 3 script (thung-rac, do-he-thong, soi-ui). Đã thử vòng dọn/hoàn tác/đổ thùng rác bằng file giả: chạy đúng | .agents/skills/* | CHƯA CHẠY vai nào trên việc thật
2026-12-08 22:56 | QUET-LAN-1 | THONG-TIN | Lao Công: 0 file rác, 0 ảnh/ggb/js/css mồ côi; 27 nhóm ảnh trùng nội dung (~5.65MB, đều đang dùng nên là việc của Kỹ Sư Coder). Coder: JS tải ngay khi mở app 424KB/1126KB, precache CORE 760KB, hàm dài nhất initHeavyLmsOnce 470 dòng, classroom.service.js 48 lời gọi Firestore. Designer: 4 biến CSS chưa khai báo (--c-surface-2, --c-ok, --c-bad, --c-surface-alt ở teacher.css), ~20 ô nhập nghi thiếu nhãn, 95 style nội tuyến ở index.html, 681 ảnh PNG 104MB (90 ảnh >250KB) | bao-cao/ung-vien.json | chưa xử lý
2026-12-10 19:56 | CACHE-BUMP | XONG | Tăng CACHE_VERSION từ thkc-quiz-v5.9.1 lên thkc-quiz-v5.9.2 để trình duyệt tự cập nhật bản mới của exam-print.service.js và teacher-print-studio.js | service-worker.js | Xác nhận caches.keys() trên trình duyệt mang bản v5.9.2 khi test Xuất đề & Phiếu OMR

2026-12-10 19:59 | XUAT-DE-OMR | TEST-CODE | PASS | kiem-tra.cjs OK (v5.9.2); test Node ESM exam-print.service.js (0 câu, thiếu P2/P3, >15 câu, 3 chế độ PDF & Word, mã đề 3/4 số, XSS, 6 cột SBD + 4 cột Mã đề + 4 mốc góc không overflow:hidden); unwrap buildExamDraftFromBlueprint đúng, 0 Firestore trong vòng lặp.

2026-12-10 21:45 | XUAT-DE-OMR-FIX1 | XONG | Sửa xuất Word (đo & khống chế width/height ảnh vừa A4, ô tô OMR bằng ảnh PNG tròn 48x48px + fallback VML oval, mốc đen PNG, tinh gọn cellpadding/lề 1.1cm để phiếu OMR vừa 1 mặt A4) + sửa bố cục bảng Bốc đề/Tên đề/Mẫu tiêu đề Xưởng in đề + tăng CACHE v5.9.3 | js/services/exam-print.service.js, js/ui/teacher-print-studio.js, index.html, css/teacher.css, service-worker.js | Mở Xưởng in đề (1440px + mobile) kiểm tra không chồng chữ, xuất Word (.doc) mở trên WPS/Word kiểm tra ảnh vừa lề A4, ô tô OMR tròn và phiếu OMR gọn 1 mặt A4
2026-12-10 21:48 | XUAT-DE-OMR-FIX1 | TEST-CODE | FAIL | kiem-tra.cjs FAIL (teacher-lms-view.js & index.html mới hơn service-worker.js); nút xuất Word chưa khóa khi đang await; omr_only vẫn đo ảnh câu hỏi.

2026-12-10 21:49 | XUAT-DE-OMR-FIX2 | XONG | Thêm guard disable nút xuất Word chống bấm đúp, bỏ qua đo ảnh khi exportScope=omr_only, tăng CACHE_VERSION lên thkc-quiz-v5.9.4 | js/ui/teacher-print-studio.js, js/services/exam-print.service.js, service-worker.js | Kiểm tra bấm nút Xuất Word (trạng thái đang xuất + không tải trùng) và xuất Phiếu OMR rời trên trình duyệt thật
2026-12-10 21:51 | XUAT-DE-OMR-FIX2 | TEST-CODE | PASS | kiem-tra.cjs OK (v5.9.4 mới hơn mọi file); đã khóa #btn-studio-export-word chống bấm đúp + finally; omr_only bỏ qua measureWordImages.

2026-12-11 21:11 | GV-QUAN-LY-DE | XONG | Bổ sung tab Đề đã giao tập trung (lọc lớp, tìm tên/mã), popup Xem đề an toàn XSS/KaTeX và nút Xóa đề có xác nhận + khóa chống bấm đúp + kiểm tra quyền | index.html, js/ui/teacher-lms-view.js, js/ui/teacher-analytics-azota.js, js/services/classroom.service.js, css/teacher.css, service-worker.js | Mở khu vực Giáo viên trên 1440px & 390px kiểm tra tab Đề đã giao, lọc lớp/tìm kiếm, Xem đề, Xóa đề (Hủy và Xác nhận), Console/Network

2026-12-11 21:15 | GV-QUAN-LY-DE | TEST-CODE | FAIL | deleteAssignment khi offline bỏ qua Firestore nhưng vẫn báo xóa thành công (NẶNG); formatAssignmentScopeInfo lặp chữ "Lớp Lớp (...)" (NHẸ).

2026-12-11 21:16 | GV-QUAN-LY-DE-FIX1 | XONG | Vá deleteAssignment chặn xóa local khi mất mạng (ném lỗi tiếng Việt giữ nguyên cache), sửa lặp chữ Lớp Lớp trong formatAssignmentScopeInfo và tăng CACHE v5.9.6 | js/services/classroom.service.js, js/ui/teacher-analytics-azota.js, service-worker.js | Kiểm tra lại xóa đề khi offline (báo lỗi & giữ đề), hiển thị phạm vi đề có lớp đã xóa và test trình duyệt 1440px/390px

2026-12-11 21:18 | GV-QUAN-LY-DE-FIX1 | TEST-CODE | PASS | kiem-tra.cjs OK (v5.9.6); deleteAssignment chặn xóa khi offline/không có db và giữ nguyên cache; formatAssignmentScopeInfo hết lặp chữ Lớp.

2026-12-11 21:19 | GV-QUAN-LY-DE-FIX1 | TEST-WEB | FAIL | Ứng dụng treo ở "Đang khởi động..." do Uncaught ReferenceError: Cannot access 'studentPrintBound' before initialization tại js/app.js:1068 (chặn toàn bộ T1-T7).

2026-12-11 21:21 | GV-QUAN-LY-DE-FIX2 | XONG | Đưa bootstrap() xuống cuối js/app.js sau initStudentPrintFlow(), cho phép cập nhật SW khi #app-loader chưa tắt và tăng CACHE v5.9.7 (xác nhận không có biến studentPrintBound trong repo) | js/app.js, service-worker.js | Kiểm tra mở localhost:8765/#teacher (xóa cache SW cũ hoặc reload cứng nếu trình duyệt đang giữ bản SW cũ) trên 1440px và 390px, test tab Đề đã giao/Xem đề/Xóa đề

2026-12-11 21:39 | GV-QUAN-LY-DE-FIX2 | TEST-WEB | PASS | Đã kiểm tra thực tế trên http://localhost:8777/#teacher (1440x900 & 390x844): tab Đề đã giao (7 đề), lọc theo lớp/tìm kiếm/trạng thái trống, modal Xem đề (146 câu & 26 câu có KaTeX sắc nét, không vỡ khung), hộp thoại Xác nhận xóa đề (Hủy giữ nguyên 7 đề), 0 lỗi Console/HTTP.


2026-12-13 22:33 | AI-DU-DOAN-DIEM | XONG | Cân trần điểm lịch sử theo độ khó đề (diff), hiển thị điểm ± biên độ đồng bộ 1 nguồn tính trên Trang chủ/Hồ sơ AI/Màn kết quả/lưu bài nộp, chặn bài nộp trắng 0 câu và xóa sạch mặc định 5.5đ/25% + tăng CACHE v5.9.8 | js/services/ai-diagnostic.service.js, js/ui/ai-lms-dashboard.js, js/ui/student-ai-view.js, js/quiz/controller.js, js/services/classroom.service.js, index.html, service-worker.js | Mở Trang chủ tài khoản mới kiểm tra hiện "Chưa có dữ liệu" (không nháy 5.5 đ); làm 1 bài nộp kiểm tra chuỗi điểm ± sai số khớp trên Màn kết quả, Trang chủ, Hồ sơ AI và môn chưa làm hiện "Chưa có dữ liệu"

2026-12-16 11:55 | DESKTOP-FULL-HOTKEY | XONG | Tối ưu bố cục 2 cột rộng/toàn màn hình trên desktop (>=1024px, giữ nguyên mobile), thêm nút bật/tắt Fullscreen đồng bộ Esc, phím tắt 1-4 (hàng trên + Numpad) chọn A-D Phần I và A/D/←/→ chuyển câu kèm guard an toàn + gợi ý phím tắt desktop + tăng CACHE v5.9.12 | index.html, css/variables.css, css/layout.css, css/components.css, js/quiz/renderer.js, js/quiz/controller.js, js/app.js, service-worker.js | Mở bản local trên 1440x900 & 390x844: kiểm tra bố cục 2 cột desktop, nút Toàn màn hình & Esc, làm đề đủ Phần I/II/III test phím 1-4/A/D/←/→ và gõ số ô Phần III không nhảy câu, kiểm tra mobile không vỡ và 0 lỗi Console

2026-12-16 18:58 | DESKTOP-FULL-HOTKEY | TEST-CODE | FAIL | Guard modal dùng `.modal:not([hidden])` luôn khớp 11 `<dialog class="modal">` chưa mở khiến 100% phím tắt bị chặn (CHẶN); `isEditable` chặn cả checkbox `#toggle-view-mode` làm phím tắt ngưng sau khi đổi chế độ Cuộn/Từng câu (NẶNG).

2026-12-16 12:26 | DESKTOP-FULL-HOTKEY-FIX1 | XONG | Sửa guard modal thành dialog[open], .modal:not(dialog):not([hidden]), .ggb-modal:not([hidden]) và loại trừ input checkbox/radio/button/submit/reset/range khỏi isEditable trong js/quiz/controller.js + tăng CACHE v5.9.13 | js/quiz/controller.js, service-worker.js | Chạy lại đầy đủ phím 1–4, A/D, ←/→ ngay khi vào bài và ngay sau khi bấm công tắc Cuộn/Từng câu, kiểm tra khóa phím khi đang gõ ô Phần III hoặc mở modal

2026-12-16 19:26 | DESKTOP-FULL-HOTKEY-FIX1 | TEST-CODE | PASS | kiem-tra.cjs OK (v5.9.13); 18 ca biên isEditable và 12/12 modal trong index.html đều đúng chuẩn, không còn lỗi chặn phím tắt.

2026-12-18 15:20 | DESKTOP-FULL-HOTKEY-FIX1 | TEST-WEB | FAIL | Đã tạo tài khoản test học sinh và test trên http://127.0.0.1:8788: T1–T5 desktop 1440x900 PASS hoàn toàn (bố cục 2 cột rộng đẹp, phím 1–4/Numpad/A/D/←/→, công tắc Cuộn-Từng câu, guard Phần III & modal, 0 lỗi Console); T6 mobile 390x844 FAIL mức NHẸ do nút Toàn màn hình chưa ẩn trên <768px làm hàng công cụ chật và chữ xuống 2 dòng.

2026-12-18 08:33 | DESKTOP-FULL-HOTKEY-FIX2 | XONG | Nâng độ ưu tiên selector `.btn.btn-fullscreen` kèm `@media (max-width: 767px) { display: none !important }` trong css/layout.css để thắng `.btn` ở components.css, ẩn hẳn nút Toàn màn hình trên mobile <768px và giữ nguyên desktop >=768px + tăng CACHE v5.9.14 | css/layout.css, service-worker.js | Mở lại màn hình làm bài ở 390x844 kiểm tra nút Toàn màn hình đã ẩn và hàng công cụ gọn 1 dòng; xác nhận trên 1440x900 nút Toàn màn hình vẫn hiện

2026-12-18 15:37 | DESKTOP-FULL-HOTKEY-FIX2 | TEST-WEB | PASS | Đã kiểm lại trên http://127.0.0.1:8788 (v5.9.14): trên mobile 390x844 nút Toàn màn hình đã ẩn hoàn toàn, hàng công cụ gọn 1 dòng, không tràn ngang; trên desktop 1440x900 nút Toàn màn hình & bố cục 2 cột + phím tắt giữ nguyên, 0 lỗi Console.
