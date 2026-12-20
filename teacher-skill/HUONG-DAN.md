# Ôn Tập · Tạo đề bằng AI cá nhân

## Chọn cách dùng

1. **AI hỗ trợ Skill và chạy Python**. Nhập ontap-tao-de.zip ở mục cài Skill của AI. Nếu dùng thư mục, giải nén và đặt nguyên thư mục ontap-tao-de vào nơi AI đọc Skill. Kiểm tra có SKILL.md, scripts và references. Trong môi trường chạy mã của AI cần Python 3.10+ và các thư viện trong requirements.txt. Có thể dùng lệnh `python -m pip install -r requirements.txt` từ thư mục Skill.
2. **AI có chỉ dẫn riêng**. Dán nội dung ontap-instructions.txt vào phần chỉ dẫn. Hướng dẫn này dành cho AI không cài được gói Skill. Khả năng tạo tệp tùy công cụ.
3. **Dùng một lần**. Dán ontap-prompt.txt và đính kèm đề cùng bảng đáp án. Bản văn bản không kèm trình kiểm tra Python.

Chỉ gửi tài liệu được phép xử lý trên AI đã chọn. Xóa thông tin cá nhân học sinh nếu có.

## Thử ngay

> Chuyển đề mã 101 sang Ôn Tập. Giữ nguyên đáp án, hỏi chung một lần nếu thiếu. Cho tôi cả Word và JSON để tự tải lên.

> Kiểm định đáp án đề này. Báo riêng các câu có khác biệt, chưa thay khóa gốc.

> Tự giải các câu còn thiếu đáp án. Xuất Word và liệt kê những câu AI đã giải.

## Nhập lên web

Trong khu vực tạo đề giáo viên, chọn môn và đặt tên đề. Bấm **Tải file Word (.docx)** hoặc **Tải tệp .json** rồi chọn một file. Chờ danh sách câu xuất hiện. Nếu AI chỉ trả văn bản, dán vào ô nhập và bấm **Bóc Tách Nhanh**.

Kiểm tra tổng số câu, khóa, ảnh và công thức ở bản xem trước trước khi lưu. Không gửi file có đáp án cho học sinh. Để sửa nội dung, yêu cầu AI tạo lại cả hai bản từ cùng nguồn. Nếu sửa riêng Word, JSON cũ sẽ không tự thay đổi.

## Tự kiểm tra bằng đề mẫu

Hai file trong examples cùng chứa 4 câu. Khóa lần lượt là B, A, Đ–S–Đ–S, 1,5. Hình tam giác ở câu 1, hình chữ nhật ở lựa chọn A câu 2. Word giữ công thức dạng mã LaTeX nên web có thể báo 0 công thức Word.

## Khi cần xử lý thêm

- Nếu ảnh mờ hoặc khóa bị thiếu, gửi lại trang rõ hơn hay cung cấp khóa cho đúng mã đề.
- Nếu web báo dung lượng quá lớn, yêu cầu AI giảm kích thước ảnh hoặc chia đề theo phần và giữ dữ kiện chung. Giới hạn lưu tính trên dữ liệu web sau nén.
- Bản này dành cho trắc nghiệm 4 lựa chọn, đúng sai 4 ý và trả lời ngắn. Công cụ Python nhận dữ liệu đã được AI đọc và chuẩn hóa. Khả năng đọc ảnh, PDF và Word đầu vào phụ thuộc AI. Chưa xác minh cài đặt trên từng dịch vụ AI.
