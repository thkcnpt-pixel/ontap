# Giải Toán ONTAP

Dùng Python 3.10+ trong thư mục có ontap.py. Không cần cài thư viện. Phần kiểm và xuất chạy ngoại tuyến. Chỉ đưa tài liệu được phép chia sẻ lên AI.

## Thử trong một phút

```
python ontap.py check example.json
python ontap.py export example.json demo
```

Mở demo/assets/geogebra/toan/TOAN-demo-3-1.ggb bằng GeoGebra Classic. Kéo b về 1 và 2, tích phân lần lượt là 1 và 6. Mẫu gốc lấy từ assets/geogebra/toan/ngoai/chuong-2/bai_10/cau_04.ggb của ONTAP. Chương trình dùng mẫu để dựng hình mới. Kiểm cả nhãn, tỉ lệ trục và vùng tô trước khi dùng, nhất là trên điện thoại. Khung nhìn ước lượng bằng 201 điểm và hai trục có thể khác tỉ lệ.

## Cài và chia sẻ

Chạy `python pack.py` tại thư mục làm việc chưa có giai-toan.zip. Chỉ các tệp công cụ được đóng gói. Đưa ZIP lên Drive, chia sẻ quyền xem cho giáo viên, tải về và giải nén. Giữ cả thư mục giai-toan.

- Codex và Antigravity dùng chung bản trong thư mục dự án `.agents/skills/giai-toan/`. Mở lại dự án, yêu cầu “Dùng giai-toan giải đề đính kèm, chế độ chuan”. Nếu ứng dụng không tự nhận, chỉ định đọc SKILL.md cùng tệp tham chiếu.
- Gemini Web tạo Gem Giải Toán, dán Gem.txt vào chỉ dẫn, thêm TaiLieuGem.txt làm kiến thức, lưu. Giữ bộ Python trên máy để tạo hình và kiểm dữ liệu. Nếu chỉ dùng chat, gửi hai tệp văn bản kèm đề.
- Chọn nhanh, chuan, sau hoặc sua theo SKILL.md. Ví dụ “Giải phần 1 câu 1–3 đề HK01, counts [12,4,6], mode sau, xuất dot1.json”.

## Tiếp tục đề

Đặt các đợt JSON cạnh nhau theo example.json. Thay HK01 bằng mã mới cho mỗi đề. Trong thư mục chứa công cụ, chạy

```
python ontap.py save nhap.json dot1.json
python ontap.py save nhap.json dot2.json dot3.json
python ontap.py check nhap.json
python ontap.py export nhap.json ketqua
```

save chỉ kiểm vị trí và lưu nháp kể cả thiếu hình, báo các vị trí chưa có. Để sửa, sao chép nháp rồi sửa đúng câu trong bản sao. check và export kiểm lại toàn bộ, cần thư mục đích mới. Ngưỡng 980000 byte tính trên dữ liệu JSON tuần tự hóa mặc định Python, nên chia đề lớn. Các phép kiểm cấu trúc không xác minh lời giải, độ chính xác OCR, hình khớp đề hay tệp an toàn. Chỉ mở GGB đáng tin cậy. Không tự đóng gói ảnh thường, cần kiểm riêng URL ảnh.

Với đa thức dùng integral theo example.json. Dạng khác mở GeoGebra Classic, nhập hàm, tạo thanh trượt b và nhập Integral(f,0,b) nếu cận dưới là 0. Với nguyên hàm thử F(x)=Integral(f)+c và thanh trượt c. Điều chỉnh theo đề, lưu tệp cạnh nháp theo cây assets/geogebra/hinh1.ggb, thay integral bằng `"geogebra":{"file":"assets/geogebra/hinh1.ggb","app":"classic","title":"Khảo sát cận trên"}`. Dùng app 3d cho hình không gian. Chỉ dùng chữ Latin không dấu, số, gạch ngang và dưới cho tên.

Giáo viên tải về cả ketqua. Nhờ người quản trị đặt cây assets lên đúng đường dẫn cùng website trước khi phát mã. Kiểm đường dẫn và xem thử hình. Giáo viên tự nhập nội dung questions.json vào luồng nhận JSON ONTAP có hỗ trợ, kiểm lại geogebra.file sau khi nhập. Nếu giao diện chỉ nhận Word, cần người quản trị hỗ trợ nhập JSON. Công cụ không đăng đề hay đẩy tài nguyên lên mạng.

Với diện tích, tìm giao điểm và tô từng khoảng bằng IntegralBetween với hàm trên đứng trước. Với khối xoay quanh Ox, mở 3D và dựng Surface(u,f(u)*cos(v),f(u)*sin(v),u,a,b,v,0,2π), thêm mặt trong nếu rỗng. Với tham số, tạo thanh trượt đúng miền rồi thử giá trị biên và điểm đổi số nghiệm. Lưu và mở lại từng hình.

Kiểm thử bằng `python -B -m unittest test_math`.
