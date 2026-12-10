# Form mẫu chi tiết cho từng thợ

Quy tắc chung nằm trong file giao thức của thợ, KHÔNG lặp lại trong Form. Form chỉ chứa nội dung riêng của việc đó, nhưng phải **cụ thể và kiểm chứng được**: mỗi yêu cầu là 1 hành vi nhìn thấy/đo được, mỗi tiêu chí hoàn thành tick được.

## 1. THỢ CODE — việc mới / nâng cấp
```text
[THỢ CODE — GIAO VIỆC CHI TIẾT]
Đọc và làm đúng: .agents/skills/chi-huy/worker-protocol.md (chủ dự án đã duyệt, làm trọn vòng, không chờ duyệt).
MÃ VIỆC: <VIET-HOA-NGAN, vd XUAT-DE-OMR>
1. MỤC TIÊU & BỐI CẢNH: <ai dùng (học sinh/giáo viên/admin), muốn đạt gì, vì sao — theo lời chủ dự án>
2. YÊU CẦU CHI TIẾT (đánh số, mỗi dòng 1 hành vi kiểm chứng được):
   1) <khi người dùng làm X thì thấy Y>
   2) ...
3. GIỮ NGUYÊN / CẤM ĐỘNG: <phần phải y nguyên, vùng không được đụng>
4. VÍ DỤ/SỐ LIỆU MẪU: <đầu vào → kết quả mong muốn, trường hợp biên>
5. TỌA ĐỘ GỢI Ý (chỉ khi đã biết): <file:dòng — vai trò>
6. TIÊU CHÍ HOÀN THÀNH (thợ tự kiểm từng ô trước khi báo):
   [ ] <tiêu chí 1>
   [ ] <tiêu chí 2>
   [ ] kiem-tra.cjs không FAIL
7. CẦN THỢ TEST WEB SOI SAU: <luồng/màn hình/in ấn cần mở web thật xem>
```

## 2. THỢ TEST CODE — soi ruột code, logic, bảo mật & quota (`/tho-test-code`)
```text
[THỢ TEST CODE — KIỂM ĐỊNH CHI TIẾT]
Đọc và làm đúng: .agents/skills/chi-huy/worker-test-code.md. KHÔNG sửa code.
MÃ VIỆC: <cùng mã với việc của Thợ Code>
PHẠM VI CẦN SOI: <danh sách file & hàm Thợ Code vừa sửa>
MỤC TIÊU VIỆC VỪA LÀM: <tóm tắt 1-2 câu>
TIÊU CHÍ CẦN ĐỐI CHIẾU:
   [ ] <tiêu chí 1>
   [ ] <tiêu chí 2>
CHÚ Ý ĐẶC BIỆT: <vd: kiểm tra unwrap object, không lộ đáp án F12, không gọi Firestore trong vòng lặp, đã tăng CACHE_VERSION>
```

## 3. THỢ TEST WEB — kiểm web thật bằng trình duyệt (`/tho-test-web`, tự chứa luật)
```text
[THỢ TEST WEB THỰC TẾ — GIAO VIỆC CHI TIẾT]
Vai trò: Thợ Test. Nếu đọc được file thì đọc .agents/skills/chi-huy/worker-tester.md. KHÔNG sửa code.
LUẬT: (1) Chỉ báo điều thực sự thấy, không đoán. (2) Dùng cửa sổ ẩn danh hoặc xóa Service Worker/cache rồi tải lại; ghi phiên bản đang chạy (caches.keys()). (3) Gặp CAPTCHA/xác minh người máy thì dừng, báo BLOCKED, không vượt. (4) Chỉ tạo dữ liệu theo kịch bản, tên tiền tố TEST-, liệt kê lại. (5) Chụp ảnh mỗi lỗi. (6) Kiểm thêm lỗi đỏ Console và lỗi/gọi lặp ở Network.
MÃ VIỆC: <cùng mã với việc của Thợ Code>
MÔI TRƯỜNG: <http://localhost:PORT (mặc định, tự dựng server tĩnh nếu chưa có) | https://onluyendevbythkc.click (chỉ khi đã deploy bản mới)>
TÀI KHOẢN TEST: <vai trò cần: học sinh/giáo viên/admin; chủ dự án cung cấp cách đăng nhập. Không ghi mật khẩu vào file> | không cần đăng nhập
THIẾT BỊ: <desktop 1440x900 | điện thoại 390x844 | cả hai>
KỊCH BẢN (mỗi bước: làm gì → kết quả mong đợi):
   T1) <vào màn hình nào, bấm gì → thấy gì>
   T2) ...
CẦN XEM BẰNG MẮT: <bố cục, cắt chữ, màu, in ấn: số trang, tràn trang, phiếu vừa 1 mặt, ô đen đủ đen...>
BÁO CÁO THEO MẪU: TRẠNG THÁI PASS/FAIL/BLOCKED, BẢN ĐANG CHẠY, từng kịch bản, LỖI (đời thường + mức CHẶN/NẶNG/NHẸ + bước tái hiện + ảnh), CONSOLE/NETWORK, DỮ LIỆU TEST ĐÃ TẠO, CHƯA KIỂM ĐƯỢC.
```

## 4. THỢ CODE — sửa lỗi (dán kết quả của Thợ Test Code / Thợ Test Web vào)
```text
[THỢ CODE — SỬA LỖI CHI TIẾT]
Đọc và làm đúng: .agents/skills/chi-huy/worker-protocol.md (chủ dự án đã duyệt, làm trọn vòng).
MÃ VIỆC: <mã>-FIX<n>
LỖI (lời chủ dự án hoặc báo cáo Thợ Test, giữ nguyên): <mô tả, mức độ>
BƯỚC TÁI HIỆN: <1) ... 2) ... → thấy gì, đáng lẽ phải thấy gì>
BẰNG CHỨNG: <ảnh/lỗi Console/Network từ Thợ Test>
YÊU CẦU: tìm NGUYÊN NHÂN GỐC (không vá triệu chứng) → sửa → tự kiểm tra. Không tái hiện được bằng đọc code thì ghi giả thuyết, đừng đoán bừa.
GIỮ NGUYÊN / CẤM ĐỘNG: <...>
TIÊU CHÍ HOÀN THÀNH: [ ] lỗi trên không còn theo đúng bước tái hiện  [ ] không làm hỏng luồng lân cận: <liệt kê>  [ ] kiem-tra.cjs không FAIL
CẦN THỢ TEST WEB SOI SAU: chạy lại đúng bước tái hiện + luồng lân cận.
```

## 5. THỢ CODE — đẩy bản lên web (deploy)
```text
[THỢ CODE — ĐẨY BẢN LÊN WEB]
Đọc và làm đúng: .agents/skills/chi-huy/worker-protocol.md (chủ dự án ĐÃ CHO PHÉP DEPLOY).
MÃ VIỆC: DEPLOY-<ngày>
ĐÍCH: <web tĩnh (GitHub Pages) | Cloudflare Worker | Firestore rules | tất cả>
TRÌNH TỰ: 1) kiem-tra.cjs pass, tăng CACHE_VERSION nếu cần  2) xác định cách đẩy theo .github/workflows và cấu hình có sẵn  3) đẩy  4) xác nhận phiên bản đang chạy thật (đọc CACHE_VERSION / gọi /health của Worker)  5) ghi cách hoàn tác.
CẤM: in/ghi token hoặc khóa; xóa dữ liệu thật.
TIÊU CHÍ HOÀN THÀNH: [ ] bản live đúng phiên bản mới  [ ] có lệnh hoàn tác ghi sẵn trong báo cáo
CẦN THỢ TEST WEB SOI SAU: mở web thật, chạy luồng chính.
```

## 6. THỢ CODE — dọn dẹp / tối ưu
```text
[THỢ CODE — DỌN DẸP TỐI ƯU]
Đọc và làm đúng: .agents/skills/chi-huy/worker-protocol.md (chủ dự án đã duyệt).
MÃ VIỆC: <mã>
MỤC TIÊU ĐO ĐƯỢC: <vd giảm số lượt đọc Firestore ở màn X từ N xuống M; bỏ code chết ở khu Y>
RÀNG BUỘC: không đổi hành vi nhìn thấy được. Mỗi thay đổi nêu lợi ích đo được hoặc lý do rõ ràng.
TIÊU CHÍ HOÀN THÀNH: [ ] số liệu trước/sau ghi trong báo cáo  [ ] kiem-tra.cjs không FAIL
CẦN THỢ TEST WEB SOI SAU: <luồng bị ảnh hưởng, kiểm hành vi không đổi>
```

## 7. LAO CÔNG — dọn rác (`/lao-cong`)
```text
[LAO CÔNG — DỌN DẸP CHI TIẾT]
Đọc và làm đúng: .agents/skills/chi-huy/worker-lao-cong.md (chủ dự án đã duyệt).
MÃ VIỆC: LAO-CONG-<ngày>
CHẾ ĐỘ: QUÉT (chỉ báo cáo) | DỌN (kiểm chứng rồi chuyển vào thùng rác, hoàn tác được)
PHẠM VI: <toàn dự án | thư mục cụ thể>
NHÓM ĐƯỢC DỌN (chỉ khi DỌN): <rac, anh-mo-coi, ggb-mo-coi, asset-khac-mo-coi, js-mo-coi, css-mo-coi | tat-ca>
KHÔNG ĐỤNG: <đường dẫn/loại file chủ dự án muốn giữ>
ĐỔ THÙNG RÁC (xóa hẳn lô cũ): <không (mặc định) | có, lô: ...>
TIÊU CHÍ HOÀN THÀNH: [ ] mỗi nhóm đã kiểm chứng (mẫu grep) trước khi dọn  [ ] chạy --dry trước  [ ] kiem-tra.cjs không FAIL  [ ] có lệnh hoàn tác trong báo cáo
CẦN THỢ TEST WEB SOI SAU: <mở app, làm 1 bài có hình, xem hình 3D, màn giáo viên>
```

## 8. KỸ SƯ CODER — khám hệ thống / lập phiếu cho Thợ Code (`/ky-su-coder`, model mạnh)
```text
[KỸ SƯ CODER — GIAO VIỆC]
Đọc và làm đúng: .agents/skills/chi-huy/worker-ky-su-coder.md (chủ dự án đã duyệt). KHÔNG sửa file dự án; chỉ ghi vào bao-cao/ và nhat-ky.md.
MÃ VIỆC: CODER-<ngày>
CHẾ ĐỘ: KHÁM (đo + báo cáo xếp hạng) | LẬP PHIẾU (viết phiếu chi tiết cho Thợ Code, chỉ cho các mục #: <số trong báo cáo KHÁM>)
PHẠM VI: <toàn hệ thống | module/thư mục>
ƯU TIÊN / RÀNG BUỘC: <vd: ưu tiên giảm quota Firestore; giữ nguyên luồng làm bài; không đụng firestore.rules>
TIÊU CHÍ HOÀN THÀNH: [ ] KHÁM: bảng xếp hạng có số liệu, bằng chứng file:dòng đã đọc thật  [ ] LẬP PHIẾU: mỗi phiếu ≤5 file, neo đã grep thấy, có số đo trước/sau, có hoàn tác
```

## 9. KỸ SƯ DESIGNER — soi giao diện / lập phiếu cho Thợ Code (`/ky-su-designer`, model mạnh)
```text
[KỸ SƯ DESIGNER — GIAO VIỆC]
Đọc và làm đúng: .agents/skills/chi-huy/worker-ky-su-designer.md (chủ dự án đã duyệt). KHÔNG sửa file dự án; chỉ ghi vào bao-cao/ và nhat-ky.md.
MÃ VIỆC: DESIGNER-<ngày>
CHẾ ĐỘ: KHÁM (soi + báo cáo xếp hạng) | LẬP PHIẾU (viết phiếu chi tiết cho Thợ Code, chỉ cho các mục #: <số trong báo cáo KHÁM>)
PHẠM VI: <màn hình/khu vực | toàn bộ giao diện>
ƯU TIÊN / RÀNG BUỘC: <vd: ưu tiên màn giáo viên; giữ bố cục/thương hiệu; không đổi ID mà JS đang dùng>
TIÊU CHÍ HOÀN THÀNH: [ ] KHÁM: bảng xếp hạng có số liệu, đã xác minh nghi vấn bằng đọc code  [ ] LẬP PHIẾU: đã grep js/ + index.html trước khi bảo thợ đổi/xóa class/ID, ghi kết quả vào phiếu; có CẦN THỢ TEST WEB SOI
```

## 10. THỢ CODE — làm theo phiếu của Kỹ sư (model rẻ)
Chi-huy giao đúng 1 dòng, không viết lại phiếu:
```text
/tho-code làm đúng phiếu: .agents/skills/chi-huy/bao-cao/phieu-<CODER|DESIGNER>-<ngày>-<nn>.md
```
