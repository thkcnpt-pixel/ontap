# Quyết định đã chốt + Bẫy (chi-huy và thợ ĐỌC FILE NÀY, ngắn). Nhật ký dài ở nhat-ky.md (chỉ nối thêm, không đọc trừ khi tra cứu).

## Quyết định đã chốt (chỉ chi-huy sửa khi chủ dự án chốt quy ước mới)
- Xuất đề in: giữ nguyên các ô tự do (Sở, Trường, Kỳ thi, Thời gian, Mã đề, mẫu tiêu đề). Chỉ thêm 3 cách học sinh trả lời: khoanh trên đề / điền ô đầu đề / tô Phiếu Trả Lời trắc nghiệm rời (phiếu nằm riêng 1 mặt A4).
- Phiếu tô: Số báo danh 6 cột, Mã đề 4 cột (hỗ trợ cả mã 3 số và 4 số).
- Chi-huy chỉ ra lệnh và ghi nhận; thợ tự code, tự kiểm tra (kiem-tra.cjs), tự sửa, tự báo cáo.
- Việc nhạy cảm (firestore.rules, cloudflare-worker, cấu trúc dữ liệu, deploy) thợ được tự làm, chủ dự án đã cho phép (2026-12-08). Chỉ cấm: xóa hàng loạt dữ liệu thật, đổi ID câu hỏi, lộ khóa bí mật, trừ khi Form ghi đích danh.
- Quy trình: Thợ Code → Thợ Test Code (soi ruột) → Thợ Test Web (mở web thật); bỏ bước không cần (sửa chữ/màu bỏ Test Code; sửa script/Worker bỏ Test Web). Lặp lại tối đa 2 vòng (đổi 2026-12-19).
- Đội hình: Chi-huy (ra lệnh) + Thợ Code + Thợ Test Code + Thợ Test Web + Cô Lao Công + Kỹ Sư Coder + Kỹ Sư Designer. Cô Lao Công có chế độ QUÉT (báo cáo) và DỌN; lần đầu luôn QUÉT trước. Kỹ Sư Coder/Designer KHÔNG tự sửa: chỉ KHÁM rồi LẬP PHIẾU chi tiết cho Thợ Code (model rẻ) làm.
- Lao Công không xóa hẳn: chuyển vào thùng rác ngoài repo `..\_ontap-thung-rac\<lô>\`, hoàn tác bằng `thung-rac.cjs hoan-tac`. Xóa hẳn chỉ khi Form ghi `ĐỔ THÙNG RÁC: có`.
- Phiếu cho Thợ Code do Kỹ Sư lập: mỗi phiếu nhỏ (≤5 file), đã grep kiểm neo, có số đo trước/sau; chi-huy giao nguyên file phiếu, không viết lại. Đổi ảnh sang WebP chỉ do Coder lập phiếu (đụng dữ liệu), Designer chỉ đề xuất.
- Phân model (gợi ý tiết kiệm): mạnh cho Chi-huy, Kỹ Sư Coder, Kỹ Sư Designer, Thợ Test Code; rẻ cho Thợ Code, Lao Công; vừa cho Thợ Test Web (cần nhìn ảnh).
- CỔNG XÁC NHẬN (chủ dự án chốt 2026-12-12): chi-huy phải báo cáo trước khi làm và chỉ giao việc sau khi chủ dự án nói rõ "xác nhận"; áp dụng cho mọi vai, mỗi bước một lần xác nhận (trừ khi chủ dự án nói "xác nhận cả chuỗi"). Deploy/dọn dữ liệu luôn xác nhận riêng. ĐÃ ĐỔI 2026-12-19: mặc định xác nhận 1 lần cho cả chuỗi đường đi đã báo; deploy/dọn dữ liệu vẫn xác nhận riêng.
- Test web mặc định chạy bản local; test web thật chỉ sau khi đã deploy.
- Tài khoản test học sinh chuyên dụng (giữ lại dùng lâu dài, không xóa; không ghi mật khẩu vào repo): `test.hs.ontap@onluyendevbythkc.click`.

## Bẫy mới (thợ đọc trước khi code; chi-huy nối thêm 1 dòng/lỗi mới)
- Hàm trả object bọc (`buildExamDraftFromBlueprint` → `{items:[{question,...}]}`) phải mở đúng lớp, nếu không in ra `[object Object]`.
- Khóa chiều cao cố định + `overflow:hidden` làm mất mốc đen ở góc phiếu in; dùng chiều cao tự nhiên.
- Các thẻ `<dialog class="modal">` trong `index.html` đóng/mở bằng thuộc tính `open`, không dùng `[hidden]`; kiểm tra modal đang mở phải dùng `dialog[open], .modal:not(dialog):not([hidden])`.

- LOAD-01 kiểm cả cache runtime cùng phiên bản trước khi tải nền. Lần SW nhận quyền đầu tiên cũng phát controllerchange, tải lại lúc này làm gián đoạn trang vừa mở.

## Việc đề xuất tiếp (chưa làm)
- Đẩy bản mới (`QUAN-LY-DE-LINH-HOAT`, `v5.9.21`) gồm web tĩnh + `firestore.rules` lên mạng (để mở khóa phát hành/sửa đề và test web hoàn chỉnh với Firestore thật).
- Rà soát toàn bộ + đẩy bản mới lên web và Cloudflare.
- Bổ sung câu hỏi cho Hóa (9 câu), Sinh (7), Anh (47); Toán thiếu câu Phần I/II ở một số chuyên đề (Tổ hợp, Xác suất).


- Phân luồng (2026-12-19): việc NHỎ chỉ Thợ Code + kiem-tra.cjs; VỪA 1 lượt test; LỚN đủ chuỗi. kiem-tra.cjs in CỜ RỦI RO + CỠ GỢI Ý. Thợ Code ghi báo cáo ≤200 ký tự/dòng nhật ký.


## Bẫy dự án (tự soi trước khi báo xong)
- Sửa `index.html`/`css`/`js`/`data` → tăng `CACHE_VERSION` ở `service-worker.js` (khoảng dòng 13). Sửa pack câu hỏi → cập nhật hash `v` trong `data/catalog.json` (chạy `scripts/build_bank.py`).
- Hàm trả về object bọc (vd `buildExamDraftFromBlueprint` → `{items:[{question,slot,...}]}`) → mở đúng lớp trước khi dùng, tránh `[object Object]`.
- Nội dung câu hỏi: không HTML; LaTeX chỉ `$...$`/`$$...$$`; JSON nhân đôi `\\`.
- Đáp án không được lộ ra client trước khi nộp (Commit-then-Reveal, `teacher_exam_keys`).
- Firestore: không đọc/ghi trong vòng lặp; gộp batch, tận dụng cache/localStorage. Ghi dữ liệu phải qua `offline.service` (`withTimeout`/`enqueue`).
- Gemini chỉ gọi khi người dùng bấm (lazy), có cache; khóa bí mật chỉ ở Worker secret (Firebase apiKey trong `firebase.js` là công khai, được phép).
- In A4/Word (`exam-print.service.js`): bố cục bằng `<table>`; ngắt trang chỉ ở chỗ chuyển khối (tránh trang trắng thừa); phần đen cần `print-color-adjust: exact`; làm cả PDF và Word.
- Thêm/xóa/đổi tên module → cập nhật `MAP.md`; file mới cần offline → thêm vào precache.
- Giữ header `Dev by Thkc`.


- Test web (2026-12-19): giữ đăng nhập = không ẩn danh/không xóa storage/không đổi cổng (127.0.0.1:8765); chỉ hủy SW + xóa Cache Storage. Tài khoản test ở test-accounts.local.json (gitignore).

- Test Web (2026-12-19): tối đa 5 kịch bản, ít chụp ảnh; việc dựng khung/không giao diện thì bỏ Test Web.

2026-12-20 08:28 | Bẫy mới MATH01 | GGB Classic trên mobile có thể bị bảng đại số che. Kiểm chính tệp xuất ở 390px, kéo cận và xem nhãn S.
2026-12-20 09:17 | Bẫy mới NL3 | Test qua loadQuestions thật để phát hiện mất cờ nghi vấn và mức từng ý trong normalizeQuestion. Đo dự báo trước khi nạp bài và tách đề bị lọc khỏi hiệu chỉnh.
2026-12-20 12:51 | Bẫy mới AUTH-LOGOUT-01 | Form login SPA luôn nằm trong DOM nên Chromium tự bơm autofill khi bỏ hidden; phải tắt autocomplete, reset defaultValue/value + khóa readOnly ngắn hạn mở ngay khi chạm/focus, và subagent browser không hỗ trợ evaluate() chạy JS console.
2026-12-22 | Bẫy mới LT9 | Kiểm đường dẫn kho chữ thường. Chấm Đ/S theo bốn ý, kiểm khóa sau đảo lựa chọn. Dùng giờ máy chủ cho hạn thi và giữ xuống dòng mã nguồn.
2026-12-22 | Bẫy mới LT9-P2 | Phân trang compact() chỉ tách tiền tố cũ hơn các buổi giữ lại và giữ attemptArchive để thu hồi mốc đề lộ; nhánh giờ yên lặng deliver() cũng phải kẹp sent.slice(-500).
2026-12-23 | Bẫy mới CF-MIGRATE | Workers Static Assets phải tắt html_handling:"none" kèm _redirects "/ /index.html 200" để tránh redirect 307 phá precache SW; KV get() trả chuỗi khác R2 .json(); CAS D1 tách trang phải ràng WHERE EXISTS với nextStamp.

2026-12-24 | Bẫy mới STREAK-DUO-LT9BAR | Chuỗi ngày học phải lọc ngày tương lai (>today) do lệch đồng hồ; chỉ đánh dấu syncedDay=today khi payload thực sự chứa hôm nay (tránh khóa sớm khi flush bài offline hôm qua).
2026-12-24 | Bẫy mới CF-CI-FIX | Mẫu token Cloudflare "Edit Cloudflare Workers" không có sẵn quyền D1: Edit và wrangler d1 execute cần --yes; chỉ chạy d1 execute khi lt9-schema.sql đổi.

2026-12-30 | Bẫy mới CH-04-FIX | teacher_exams bị khóa hasOnlyAllowedFields ở firestore.rules (thêm trường mới phải cập nhật rules); KaTeX \underline{\text{...}} không tự xuống dòng cho câu tiếng Anh dài nên đổi sang .text-underline trước khi render KaTeX.
2027-01-01 | Bẫy mới CH-05 | Mặc định `lastScreen` của trạng thái giao diện phải là `null` (không đặt `'home'`) để không ghi đè `viewRole='teacher'` ở lần đăng nhập đầu tiên của Giáo viên.
2027-01-01 | Bẫy mới CH-05-UI2T | `applyFontSizeSetting()` trong `settings-modal.js` chạy sau `initPreferences()` và khi nạp hồ sơ Firestore; phải nhường quyền khi có `data-device-text-scale` để không đè `data-quiz-font` của cỡ chữ 4 mức lúc F5.
