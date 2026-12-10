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
- Test web mặc định chạy bản local; test web thật chỉ sau khi đã deploy.

## Bẫy mới (thợ đọc trước khi code; chi-huy nối thêm 1 dòng/lỗi mới)
- Hàm trả object bọc (`buildExamDraftFromBlueprint` → `{items:[{question,...}]}`) phải mở đúng lớp, nếu không in ra `[object Object]`.
- Khóa chiều cao cố định + `overflow:hidden` làm mất mốc đen ở góc phiếu in; dùng chiều cao tự nhiên.

## Việc đề xuất tiếp (chưa làm)
- Rà soát toàn bộ + đẩy bản mới lên web và Cloudflare.
- Bổ sung câu hỏi cho Hóa (9 câu), Sinh (7), Anh (47); Toán thiếu câu Phần I/II ở một số chuyên đề (Tổ hợp, Xác suất).

## Nhật ký (nối thêm ở cuối)
2026-12-08 22:10 | XUAT-DE-OMR | XONG | Bốc đề theo cấu trúc chương/loại câu/độ khó + 3 chế độ trả lời + phiếu tô OMR rời 1 mặt A4 | teacher-print-studio.js, exam-print.service.js, index.html, service-worker.js (CACHE v5.9.1) | CHƯA TEST TAY: in thử PDF/Word thật, kiểm tra phiếu vừa 1 mặt A4
2026-12-08 22:18 | CACHE-BUMP | CẦN-LÀM | kiem-tra.cjs báo: exam-print.service.js và teacher-print-studio.js được vá SAU lần tăng v5.9.1 → cần tăng CACHE_VERSION lên v5.9.2 trước khi deploy | service-worker.js (chỉ đổi số phiên bản) | thợ tự làm ở việc kế tiếp
2026-12-08 22:55 | DOI-HINH | XONG | Thêm Cô Lao Công, Kỹ Sư Coder, Kỹ Sư Designer + 3 script (thung-rac, do-he-thong, soi-ui). Đã thử vòng dọn/hoàn tác/đổ thùng rác bằng file giả: chạy đúng | .agents/skills/* | CHƯA CHẠY vai nào trên việc thật
2026-12-08 22:56 | QUET-LAN-1 | THONG-TIN | Lao Công: 0 file rác, 0 ảnh/ggb/js/css mồ côi; 27 nhóm ảnh trùng nội dung (~5.65MB, đều đang dùng nên là việc của Kỹ Sư Coder). Coder: JS tải ngay khi mở app 424KB/1126KB, precache CORE 760KB, hàm dài nhất initHeavyLmsOnce 470 dòng, classroom.service.js 48 lời gọi Firestore. Designer: 4 biến CSS chưa khai báo (--c-surface-2, --c-ok, --c-bad, --c-surface-alt ở teacher.css), ~20 ô nhập nghi thiếu nhãn, 95 style nội tuyến ở index.html, 681 ảnh PNG 104MB (90 ảnh >250KB) | bao-cao/ung-vien.json | chưa xử lý
