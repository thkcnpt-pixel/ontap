# Giải đề Sinh học

Tải giai-sinh.zip từ Drive, giải nén và giữ nguyên thư mục con. Chỉ gửi đề được phép chia sẻ cho AI. Không cần cấp tài khoản website cho AI.

- **Codex**. Sao chép giai-sinh vào .agents/skills/ của dự án. Mở lại dự án, gọi $giai-sinh kèm đề. Nếu chưa nhận diện, yêu cầu đọc SKILL.md trong thư mục vừa chép.
- **Antigravity**. Đặt giai-sinh trong .agents/skills/ của workspace. Chỉ định đọc .agents/skills/giai-sinh/SKILL.md cùng tệp tham chiếu. Nếu không có terminal, lưu JSON để kiểm trên máy.
- **Gemini Web**. Tạo Gem “Giải Sinh học”. Dán Gem.txt vào chỉ dẫn và thêm TaiLieuGem.txt làm kiến thức. Nếu chưa dùng Gem, gửi cả hai tệp văn bản kèm đề trong chat. Giữ bộ Python trên máy. Khi AI chỉ trả văn bản, sao chép từ dấu { đầu đến } cuối vào tệp UTF-8.

Thử yêu cầu “Dùng giai-sinh giải 3 câu đầu đề HK01, mode chuan, trả dot1.json với subject sinhhoc”. Có thể chọn nhanh, chuan, sau, sua như SKILL.md. Mỗi mã đề chỉ dùng chữ Latin không dấu, số, gạch dưới và gạch ngang. counts là ba số lượng câu ở phần trắc nghiệm, đúng/sai, trả lời ngắn. Phần không có dùng 0. number đánh lại từ 1 trong mỗi phần.

## Thử không cần mạng

Dùng Python 3.10 trở lên trong thư mục giai-sinh. Không cần cài thư viện.

```
python ontap.py check example.json
python ontap.py export example.json thu
```

So thu/questions.json với demo/questions.json ở ngoài thư mục kỹ năng.

## Ghép nhiều đợt

Giữ dot1.json, dot2.json và nháp cùng thư mục. Dùng mã đề riêng cho mỗi đề mới.

```
python ontap.py save nhap.json dot1.json
python ontap.py save nhap.json dot2.json
python ontap.py check nhap.json
python ontap.py export nhap.json ketqua
```

save kiểm môn, chuyên đề và số câu trước khi cập nhật nháp, báo vị trí còn thiếu. Khi sửa, tạo bản sao nháp rồi thay đúng câu. check và export kiểm dạng câu, trùng nội dung, đáp án và lời giải, chặn thiếu và dữ liệu vượt 980000 byte theo JSON mặc định Python mã hóa UTF-8. Thư mục xuất phải mới. Đây là kiểm cấu trúc. Giáo viên vẫn cần soát kiến thức, OCR, ý nghĩa đáp án và hình ảnh. Ảnh dùng đường dẫn có sẵn dạng assets/images/sinhhoc/hinh1.png, không được đóng gói tự động.

Giáo viên tự tải tệp kết quả, chọn môn Sinh học trên website rồi dùng ketqua/questions.json ở luồng nhận JSON ONTAP, đối chiếu bản xem trước trước khi phát đề. Nếu giao diện chỉ nhận Word, cần quản trị viên hỗ trợ nhập JSON. Bản xuất dành cho website, giữ nháp để tiếp tục sửa.
