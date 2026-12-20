# OT-SK02 · Nghiệm thu cục bộ

Mốc web af4eeb4 kèm các thay đổi có sẵn trong workspace. Chỉ bổ sung teacher-skill. Không ghi Firebase.

- tho-code · PASS sau khi sửa xuất UTF-8 trên Windows và hỗ trợ lời giải trống.
- tho-test-code · PASS trên mẫu 4 câu, 2 ảnh, kiểm tra từ chối ghi đè và 9 ca đầu vào lỗi.
- tho-test-web · PASS nhập 2 file qua Chrome. Phát hiện khác biệt cờ đảo lựa chọn, đã đồng bộ theo bộ đọc Word.
- Kiểm tra lại bản cuối · PASS 4 câu × 2 định dạng × 2 tình huống chấm. Đúng nội dung, thứ tự, chỉ số và cờ đảo phương án, đáp án, lời giải và vị trí ảnh. Kiểm bố cục hai trang bằng Aspose.Words. Không kiểm giao diện đầy đủ hay lưu và xuất bản.

Từ gốc repo, dùng Python có playwright, Chrome và bản JSZip 3.10.1 lưu cục bộ. Chạy `python teacher-skill/tests/test_import.py duong-dan/jszip.min.js`. Test nạp HTML gốc bỏ CSS và mã khởi động, khởi tạo riêng module giáo viên, thay Firebase bằng mô phỏng trong bộ nhớ và đọc bản nháp để so với sample.json. Không kiểm OCR hay khả năng cài của nhà cung cấp AI.
