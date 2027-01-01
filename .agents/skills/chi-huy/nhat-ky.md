# Nhật ký (chỉ NỐI THÊM ở cuối, mỗi dòng ≤200 ký tự; KHÔNG đọc cả file, tra bằng Select-String). Quyết định/bẫy ở quyet-dinh.md.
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
2026-12-19 12:15 | THEM-MON-LICHSU | XONG | Dựng khung môn Lịch sử (lichsu, 0 câu) cho HS/GV/AI, tăng CACHE_VERSION v5.9.15 | taxonomy.json, data.service.js, teacher-lms-view.js | Test Web soi 0 câu

2026-12-19 | THEM-MON-LICHSU | TEST-CODE | PASS | 7 môn/6 chuyên đề lichsu khớp, 0 lỗi chặn/nặng, 3 góp ý nhẹ (regex DOINGOAI, toast 0 câu, guide-modal cũ)

2026-12-19 | THEM-MON-LICHSU | TEST-WEB | PASS | Đủ 7 thẻ môn desktop/mobile, Lịch sử 0 câu & Teacher Studio OK, 0 lỗi Console/Network, 1 lỗi nhẹ cắt nhãn trục Radar Lịch sử
2026-12-19 12:40 | THEM-MON-LICHSU-FIX1 | XONG | Rút gọn nhãn Radar lịch sử & sửa regex KCCM, tăng CACHE_VERSION v5.9.16 | ai-diagnostic.service.js, exam-ingest.service.js | Test Web soi Radar
2026-12-19 13:28 | QUAN-LY-DE-LINH-HOAT | XONG | KHÁM + lập 4 phiếu sửa đề đã đăng, giao lớp/thu hồi/tự do & rút câu ngẫu nhiên theo phần | bao-cao/coder-20261219.md, phieu-CODER-20261219-01..04.md | Giao /tho-code chạy tuần tự phiếu 01→04
2026-12-19 20:40 | CODER-20261219-01 | XONG | Rules đề tự do/thu hồi + khóa drawnQuestionKeys & 4 hàm rút câu shuffle.js | firestore.rules, js/quiz/shuffle.js | Test Web: không
2026-12-19 20:41 | QUAN-LY-DE-LINH-HOAT | TẠM DỪNG | Đã xong KHÁM + Phiếu 01/04 (kiem-tra OK, v5.9.17); dừng sạch trước Phiếu 02 | Làm tiếp: phieu-CODER-20261219-02→03→04 → Test Code → Test Web
2026-12-19 13:50 | CODER-20261219-02 | XONG | Thêm updatePublishedTeacherExam, updateAssignmentDistribution, đề tự do & drawnQuestionKeys | exam-ingest, classroom, SW v5.9.18 | Test Code

2026-12-19 13:55 | CODER-20261219-03 | XONG | Rút câu ngẫu nhiên+giữ F5, questionsSnapshot, kiểm quyền live & đề tự do (v5.9.19) | controller,history,app,ai-lms,sw | Test Code+Web sau P04

2026-12-19 20:55 | CODER-20261219-04 | XONG | UI sửa đề đã đăng, Giao lớp/Tự do, rút ngẫu nhiên & thống kê/CSV (v5.9.20) | index.html, teacher-lms-view.js, sw | Test Code & Web
2026-12-19 20:59 | QUAN-LY-DE-LINH-HOAT | TEST-CODE | FAIL | 3 lỗi NẶNG (CSV %, approvalStatus đề lớp+tự do, sửa đề private tự bật tự do) + 1 NHẸ (batch.update lớp đã xóa)

2026-12-19 21:10 | QUAN-LY-DE-LINH-HOAT-FIX1 | XONG | Sửa 4 lỗi CSV rút câu, duyệt HS ngoài lớp, giữ private sửa đề, lọc lớp xóa trước arrayRemove (v5.9.21) | 5 file | Test Code v2 + Test Web
2026-12-19 21:05 | QUAN-LY-DE-LINH-HOAT | TEST-CODE | PASS | Đã xác minh sửa sạch 4/4 lỗi (CSV %, approvalStatus, sửa đề private, lớp đã xóa); kiem-tra OK v5.9.21
2026-12-19 21:11 | QUAN-LY-DE-LINH-HOAT | TEST-WEB | PASS | UI local 127.0.0.1:8765 đạt (0 lỗi Console/404, rút câu/kẹp biên/sửa câu mượt); chưa test ghi Firestore thật do rules chưa deploy; 1 lỗi nhẹ tràn ngang mobile ở danh sách câu Studio
2026-12-19 14:26 | DEPLOY-2026-12-19 | KẸT | Máy thiếu git/gh CLI và CACHE_VERSION đã là v5.10.0 (live v5.9.12) nên không commit/push được | service-worker.js | Chủ dự án cài git hoặc push thủ công
2026-12-19 21:26 | CH-01 | THỢ CODE PASS 57d1c71b5aa54fd1b44dd4ec | Cài đặt chung, nhạc cục bộ | preferences.js | CẦN THỢ TEST WEB SOI dialog và player
2026-12-19 21:29 | CH-01 | THỢ CODE PASS 9b25da1c0a163d95f4669b85 | Bổ sung nhóm câu, phím tắt và âm nhạc | preferences.js | CẦN THỢ TEST WEB SOI

2026-12-19 21:30 | DEPLOY-20261219 | KẸT | Deploy firestore.rules OK, merge main 8876a25 (v5.10.0), kẹt git push cần auth GitHub | firestore.rules, service-worker.js | Push rồi Test Web2026-12-19 21:30 | CH-01 | THỢ CODE PASS d37235f20b3cc47b3e7875f1 | SW v5.10.1 và báo phút cuối một lần | controller.js | CẦN THỢ TEST WEB SOI
2026-12-19 21:30 | CH-01 | TEST CODE PASS d37235f20b3cc47b3e7875f1 | cache 5.10.1, cảnh báo 60s, lọc JSON
2026-12-19 21:30 | CH-01 | TEST WEB PASS | Chrome fixture 390/1440, WAV IndexedDB, nhóm 2-2-1, phím, mục tiêu, chưa thử Firebase
2026-12-19 21:34 | LOAD-01 | KHÁM ky-su-coder + ky-su-designer, QUÉT lao-cong HOÀN TẤT | af4eeb4 app.js:487-524 chờ môn, CSS 132351 B, HTML công khai 4 lượt 172–825 ms | Chờ chọn, chưa test trình duyệt
2026-12-19 21:48 | LOAD-01 | THỢ CODE + TEST CODE PASS 71198525fc6aa6da3636c606 | 5.10.2 cache runtime và controllerchange, 2 vòng sửa
2026-12-19 21:48 | LOAD-01 | TEST WEB PASS Chrome fixture 2,5s | home 2927→402 ms, FCP 148→204 ms, thẻ 3733 ms, offline 305/460 ms, thống kê OK, không reload 11s. Chưa thử Firebase thật.
2026-12-20 08:28 | MATH01 | TEST CODE PASS 7/7, sửa trùng ý khác mức, kiểm 4 mode thiếu GGB. Gói cuối 9e752fcf359762f52d8581ff
2026-12-20 08:28 | MATH01 | TEST WEB PASS vòng 2 Chrome 390x844 và 1440x900, kéo b=0.5, nhãn S có thể bị che. Chưa thử Gemini/Antigravity trực tiếp.
2026-12-20 08:36 | SIX01 | THỢ CODE PASS b0df9c5ada77b7a9b6c05dc1, 6 ZIP và 6 skill cài mới, 18 tệp Drive khớp SHA256
2026-12-20 08:36 | SIX01 | TEST CODE PASS 3/3, 6 gói ghép và xuất 3 dạng, chặn sai môn giữ nháp. Chưa chạy trực tiếp trên ba AI. Không sửa web.
2026-12-20 09:16 | NL3 | XONG | Hồ sơ 3 môn, lịch ôn và dự báo theo đề, test mô phỏng đạt | learning-evidence.js | CẦN THỢ TEST WEB SOI radar và lịch ôn
2026-12-20 09:17 | NL3 | TEST CODE PASS 7def0b4a8b6c4656139425a4 sau sửa normalizeQuestion và hiệu chỉnh đề đủ ma trận. Mô phỏng tiến bộ seed 343 MAE cũ→mới Toán 0,82→0,94 Lí 1,17→1,09 Tin 1,10→1,02. Chưa kiểm dữ liệu thực.
2026-12-20 09:17 | NL3 | TEST WEB PASS Chrome 1440 và 390, đổi môn, radar cũ, lịch, tải lại offline cache v5.10.4 với Firebase/CDN giả. Khối ai-hero-stats cũ tràn nội bộ 36px ở 390.
2026-12-20 12:43 | AUTH-LOGOUT-01 | XONG | Dọn sạch & chặn autofill Email/Mật khẩu khi đăng xuất, SW v5.10.5 | index.html,js/app.js,auth.service.js | CẦN THỢ TEST WEB SOI: đăng xuất/nhập lại

2026-12-20 12:46 | QUIZ-PALETTE-MODE | XONG | Thêm chế độ Bảng câu hỏi Dưới/Phải (localStorage) + đệm đáy, v5.10.6 | index.html, layout/components.css, controller.js, sw.js | CẦN TEST WEB: desktop/mobile
2026-12-20 12:51 | QUIZ-PALETTE-MODE | TEST WEB PASS | 127.0.0.1:8788 v5.10.6: T1–T5 đạt (1440px bottom 1112px / side cột phải 260px nhớ reload, phím tắt OK sau click, ý d cách nav 56px, 390px ẩn nút & không tràn, 0 lỗi Console/HTTP).
2026-12-20 12:51 | AUTH-LOGOUT-01 | TEST CODE PASS | kiem-tra.cjs OK (v5.10.6), node -e giả lập 5 ca biên (thứ tự boot, readOnly 100ms, quét autofill 1s, mở khóa chạm tức thì, preventSilentAccess).
2026-12-20 12:51 | AUTH-LOGOUT-01 | TEST WEB PARTIAL/BLOCKED | 127.0.0.1:8765 UI sạch, autocomplete=off, gõ/ẩn-hiện MK/đổi Đăng ký OK, Console/HTTP 200 sạch; BLOCKED chạy JS console & đăng xuất phiên thật do sandbox cấm evaluate.
2026-12-20 13:00 | G1 | TEST WEB PASS chạy tay Gemini Nhiệm vụ tạo và tự lưu GGB + JSON trên Drive. ONTAP mở GGB, b=2 cho 6, b=1 cho 1. Có cấu hình lịch, chưa chạy theo lịch. JSON mẫu cần theo schema ONTAP.

2026-12-20 16:36 | REMOVE-OPT-KBD-BADGE | XONG | Gỡ ô số 1-4 trên phương án MCQ khi render, giữ phím tắt 1-4, nâng SW v5.10.7 | js/quiz/renderer.js, service-worker.js | Không2026-12-20 | CH-03 | Ý TƯỞNG | CH-03 – Phòng giảng dạy (để bàn sau, chưa duyệt triển khai). Giáo viên chọn đề có sẵn, đề riêng, đề đã giao hoặc ghép câu để trình chiếu trên lớp hay chia sẻ cửa sổ khi dạy online. Tách màn hình học sinh khỏi đáp án, ghi chú và điều khiển riêng của giáo viên. Cân nhắc hiện lời giải theo bước, viết và lưu nét theo câu, bảng trắng, GeoGebra, hẹn giờ, gọi ngẫu nhiên. Giai đoạn sau xem xét phòng QR, phản hồi trực tiếp, thống kê và điều khiển từ điện thoại. Đánh giá quyền riêng tư và chi phí Firebase trước khi làm. Tách khỏi CH-02.
2026-12-20 20:48 | CH-02 | THỢ CODE PASS 54e629958d92b6197ea532c4 | 7 thẻ cài đặt nhanh, hoàn tác và khôi phục | preferences.js | CẦN THỢ TEST WEB SOI GV/HS
2026-12-20 20:49 | CH-02 | TEST CODE PASS 54e629958d92b6197ea532c4 | 7 mẫu, giữ thiết lập làm bài, âm thanh riêng
2026-12-20 20:49 | CH-02 | TEST WEB PASS | Chrome fixture GV/HS 390/1440, hoàn tác, lưu, tải lại giữ ảnh và hồ sơ
2026-12-20 20:54 | CH-02 | TEST WEB PASS 65f50fd948d463fae3a9170c | Giao diện và chữ, Chrome 390/1200, kéo 25px, reset 17/18px
2026-12-20 20:58 | CH-02 | TEST WEB | fe67e09a57d3e8b2f44ce94a | Chrome 390/1200, mẫu chung giữ 25px khi chuyển mục
2026-12-21 22:09 | LT9 | TẠM DỪNG | Code 45×84 + Worker PASS local, Test Code còn lỗi, Web ngắt theo chủ | specs/004-lo-trinh-9-cong/tiep-tuc.md
2026-12-22 14:08 | LT9 | TIẾP TỤC | v5.10.15 web 390/1440 giả lập, lịch ICS, 57 câu luyện, Drive Đang giải. Đề kín đang biên soạn | specs/004-lo-trinh-9-cong/tiep-tuc.md
2026-12-22 14:20 | LT9 | Test Code PASS 7daa16dc2a98930ed96d6e6b, 135/135 mô phỏng, 30 lượt r4. Test Web PASS Chrome 390/1440 offline ICS tự nộp. Chặn phát hành 18 đề chờ thẩm định. Chưa deploy. Thời gian tổng, lượt giao/sửa và token N/A do gián đoạn. Xem tiep-tuc.md.
2026-12-22 15:32 | LT9-P2 | PASS dd8f18a15f65a91b6a6a83d3 | SW v5.10.17, tách trang <950KB (1000 buổi->204KB bit-exact), thẩm định 3 ma trận 2026, +38 câu LT9P02 (95 pilot), rà 18 đề kín r5 BLOCKED
2026-12-22 16:49 | LT9-R5-APPROVE | XONG | Duyệt 18/18 đề kín r5 theo ủy quyền chủ dự án, đóng gói catalog.json ngoài repo (417KB), audit PASS 18/18 ready, sim PASS 30 lượt, đối chiếu LT9P01 Drive khớp 46/46
2026-12-23 19:32 | CF-MIGRATE-01 | KHÁM XONG | CF Free (1 Worker, 1 KV, 0 D1, R2 tắt 10042, DNS ở iNET); tĩnh 1161 file/112.5MiB, đề kín 408KiB; xuất bao-cao/coder-20261223-cloudflare.md
2026-12-23 19:42 | CF-MIGRATE-01 | LẬP PHIẾU XONG | Xuất 3 phiếu (01 Web tĩnh+CI, 02 LT9 KV+D1+test SQLite, 03 Nối LT9_API+SW v5.10.18) tại bao-cao/phieu-CODER-20261223-01..03.md
2026-12-23 19:52 | CF-WEB-CI-01..03 | XONG | Dựng CF Static Assets, KV+D1 CAS LT9, nối LT9_API | wrangler.jsonc,lt9-store.js,js/app.js | SOI: LT9 local & fallback đề công khai
2026-12-23 20:02 | CF-MIGRATE-01 | TEST-CODE | PASS efcbaef7925738f912e8e014 | 1145 tệp tĩnh 111MB sạch .assetsignore, parser JSONC CI, CAS D1+pages+KV WeakMap+20 ca regex LT9_API đều đạt
2026-12-23 20:05 | CF-MIGRATE-01 | TEST-WEB | PASS | Chrome 390/1440 cache v5.10.18: T1-T4 đạt (offline 1/24, fallback đề công khai êm, E2E thi kín D1+KV đạt 10/10 lên Mốc 1/3, 0 lộ khóa)
2026-12-23 20:54 | CF-DEPLOY-01 | XONG | Tạo KV LT9_BANK + D1 ontap-lt9-db (SIN APAC), nạp 18 đề kín r5, deploy ontap-web (1142 tệp) + ontap-lt9 + thkc-gemini-proxy lên *.thkc-ontap.workers.dev PASS
2026-12-23 21:20 | CF-DNS-LIVE | PASS | Đổi NS iNET->Cloudflare & gắn Custom Domain onluyendevbythkc.click + www vào ontap-web thành công (0 downtime, 0đ Free)
2026-12-24 20:45 | STREAK-DUO-LT9BAR | XONG | Đưa LT9 ngang 3 tab HS, thêm chuỗi lửa Duolingo đồng bộ _streak | js/ui/streak.js | CẦN THỢ TEST WEB SOI: thanh 4 nút, dialog lửa
2026-12-24 21:10 | STREAK-DUO-LT9BAR-FIX1 | XONG | Vá 3 ca biên lọc ngày tương lai, khóa syncedDay và answered=0 | js/ui/streak.js, history.service.js | Giữ nguyên HTML/CSS

2026-12-24 21:05 | STREAK-DUO-LT9BAR | TEST-WEB | PASS | 127.0.0.1:8765 v5.10.19: T1-T5 đạt ở 1440x900 & 390x844 (Sáng/Tối), 4 nút ngang hàng, thắp lửa 0->1, dialog 7 ngày, Console sạch
2026-12-24 21:09 | STREAK-DUO-LT9BAR | TẠM DỪNG | Đã xong Code+Test Web PASS+vá FIX1 3 ca biên (v5.10.20, pass ad85edc7cdf54ef211d4b5e5); tạm dừng giữ hạn mức | Tiếp: Test Code v2 / deploy
2026-12-24 21:23 | STREAK-DUO-LT9BAR-FIX1 | TEST-CODE | PASS e495c4f097a8ba0ee395bbd0 | SW v5.10.20, lọc ngày >today & khử phình best, khóa syncedDay chuẩn, chặn bài trắng answered=0, khớp rules
2026-12-24 22:18 | CF-CI-FIX-01 | XONG | Lọc diff chỉ deploy Worker/D1 khi cloudflare-worker/ hoặc lt9-schema.sql đổi + thêm --yes cho d1 execute | .github/workflows/deploy-worker.yml | Push main sẽ xanh

2026-12-28 19:20 | OT-CHUA | XONG | Thêm Phòng chữa bài thông minh (phân nhóm không đếm trùng, ưu tiên tự tin sai theo dữ liệu thực, khóa quyền/chưa công bố, SW v5.12.2) + test | repair-room.js,controller.js,quiz.css,index.html,sw | Chờ chạy test CLI/web
2026-12-28 19:25 | OT-CHUA | TEST-CODE+WEB | PASS | test-repair-room 8/8, kiem-tra OK (v5.12.2, 60 JS/70 precache), test-repair-web Chrome 5/5 (1440/390 Sáng/Tối, 0 tràn, 0 lỗi Console, fixture giả)

2026-12-29 04:40 | CH-03 | XONG | Không gian giảng dạy GV cục bộ, ghép nhiều đề, trang lý thuyết, 1 màn hình an toàn & 2 cửa sổ chống lộ đáp án, bảng vẽ chuẩn hóa, SW v5.13.0 | js/teaching/*,teach-screen.html,teaching.css,index.html,teacher-lms-view.js,sw | PASS kiem-tra 9145aaabbc5454b817b4f96c, logic 7/7, Chrome 2 cửa sổ 7/7; xem bao-cao/ch-03-bang-chung-hoan-tac.md

2026-12-29 22:05 | CH-03-OFFLINE | XONG | Dạy học ngoại tuyến: nút tải bài, quota, kiểm định thật, cảnh báo link ngoài, .ggb + runtime GeoGebra tương tác offline (SW v5.13.2) | teaching-offline.js,service-worker.js,geogebra.html,teaching-ui.js,teaching-store.js | PASS kiem-tra dd6e6934a983b089a487b779, logic 7/7, Chrome offline 100% 7/7 (slider b->S thật trước/sau reload & 2 cửa sổ)

2026-12-29 22:28 | CH-03-GGB-STUDIO | XONG | Nhúng công cụ dựng hình GeoGebra 2D/3D không cần .ggb ngay thanh giảng bài & soạn slide, lưu theo trang/GV, tải bộ công cụ chung offline (SW v5.13.3) | geogebra.html,teaching-ui/offline/stage/sync/model,sw | PASS kiem-tra 9a680f00e9812422dc719c86, logic 7/7, Chrome offline 100% 7/7 (dựng mới 2D+3D, 2 cửa sổ, reload sửa)

2026-12-29 22:55 | CH-03-LIVE-SYNC | XONG | Sửa lớp GeoGebra (z-index/fullscreen/viewport), đổi nhãn Mở màn hình trình chiếu, tự đồng bộ 2 cửa sổ GeoGebra & nét bút live/highlight/tẩy/undo (SW v5.13.4) | css/teaching+components,geogebra.html,js/teaching/*,teach-screen.html,sw | PASS kiem-tra, unit 4/4, Chrome 2 cửa sổ+offline 6/6 (0 lỗi, trễ 0-16ms); xem bao-cao/ch-03-live-sync-bang-chung-hoan-tac.md

2026-12-30 13:44 | CH-03-PRO | XONG | Hoàn thành cả 4 GĐ CH-03 PRO: bảng vô hạn+chia đôi+thanh tự ẩn+laser/thước/compa/đo góc/4 nền; GeoGebra cạnh đề phóng/thu 0 reload+chú thích+nhiều hình/bước+6 mô hình thật; khôi phục phiên+lịch sử lớp+PDF thực; điều khiển điện thoại 2 profile có thu hồi (SW v5.14.0) | js/teaching/*,css/teaching.css,geogebra.html,teach-screen.html,teach-remote.html,cloudflare-worker/teach-remote-relay.js,sw,MAP.md | PASS kiem-tra (73 JS/88 precache), unit 4/4+4/4, Chrome 2 cửa sổ+2 profile+offline+PDF 5/5 (0 lỗi); xem bao-cao/ch-03-pro-bang-chung-hoan-tac.md

2026-12-30 14:35 | CH-04 | XONG | Nhóm dữ kiện chung mọi môn Word/JSON (nhận diện Anh/Việt+mơ hồ, GV gộp/tách/sửa/xác nhận, xuất/nhập JSON bảo toàn, đảo nguyên nhóm+rút câu+in ấn, 2 cột desktop/thu gọn mobile, câu lẻ/chữa bài/trình chiếu, SW v5.15.0) | stimulus-group.js,exam-ingest,shuffle,renderer,controller,teacher-lms/assignments,data,history,spaced-review,exam-print,teaching-*,css,index,sw,MAP | PASS kiem-tra (74 JS/89 precache), unit+100x shuffle 6/6, Chrome 3 cỡ+DOCX thật+GV+trình chiếu 0 lỗi; xem bao-cao/ch-04-bang-chung-hoan-tac.md
2026-12-30 15:32 | CH-04-FIX1 | XONG | Tự gom nhóm đề cũ, gộp gạch chân/tách câu dính, thêm nút Tự gom & gỡ kẹt SW #teacher | stimulus-group.js, exam-ingest.service.js | SOI: mở av 4 & Tự gom
2026-12-30 15:56 | CH-04-FIX2 | XONG | Gạch chân chữ thuần sang .text-underline tự xuống dòng & giữ câu đơn đề v2 khi sửa | dom.js, base.css, teacher-lms-view.js | SOI: gạch chân dài av 4

2026-12-30 15:57 | CH-04-FIX | TEST-CODE | PASS 437a6b46bb8e89c2ad297329 | 7 tệp (gồm firestore.rules + dom.js + sw v5.15.2), 9 ca biên gom nhóm/đảo đề/XSS/rules đạt
2026-12-30 15:57 | CH-04-FIX | TEST-WEB | PASS | 127.0.0.1:8765 v5.15.2 đề av 4 (341467): T1 1440px 5 nhóm 2 cột + .text-underline xuống dòng 0 tràn, T2 390px thu gọn OK, T4 0 lỗi; T3 GV chưa mở do phiên HS
2027-01-01 20:54 | CH-05 | XONG | Mobile nút Nộp trên header; nhớ cuộn/chuyên đề/lọc/tab theo UID không chạm quiz; phím tắt tùy ý+tổ hợp+báo trùng+gỡ+reset; giữ SW | 10 tệp UI/JS | PASS unit 7/7 + Chrome 4/4; xem bao-cao/ch-05-bang-chung-hoan-tac.md
2027-01-01 22:18 | CH-05-UI2T | BLOCKED-TEST | Giao diện 2 tầng: 6 mẫu xem trước 1 chạm tự lưu, cỡ chữ 4 mức, mặc định+hoàn tác 5s, nâng cao thu gọn, 0 cuộn ngang mobile, giữ nguyên màn thi | preferences.js,preferences.css | Đã soát tĩnh; chưa chạy lại test do headless chặn shell
2027-01-01 22:22 | CH-05-UI2T | PASS | Vá đồng bộ data-quiz-font qua F5 (data-device-text-scale); PASS unit 7/7+2/2 & Chrome 3/3 (1440/390/360: 6 mẫu, 4 chữ, tự lưu F5, hoàn tác 5s, cấu hình cũ, 0 tràn, #screen-quiz sạch) | preferences.js,settings-modal.js | xem bao-cao/ch-05-bang-chung-hoan-tac.md
