# Hồ sơ năng lực Toán – Vật lí – Tin học

## Sử dụng

Trong Tự luyện, học sinh có thể ghi độ tự tin khi làm câu và xác nhận nguyên nhân sau khi xem kết quả. Mở mục Hệ số câu hỏi trong phần chữa bài để xem nguồn ước lượng. Trong Tiến trình → Lịch sử gần đây → Xuất hồ sơ học tập cho AI, chọn môn và khoảng thời gian. JSON giữ chi tiết từng ý. Excel trình bày từng câu theo hàng. ZIP chứa JSON và hướng dẫn phân tích. Tệp Excel và ZIP dùng thư viện có sẵn của web, cần kết nối ở lần tải thư viện đầu.

## Quy tắc dữ liệu và cách nghiệm thu

| Phần | Cách hoạt động | Kiểm tra |
|---|---|---|
| Chấm bài | Dùng điểm từ grader, lưu riêng kết quả theo từng ý | Nạp ngân hàng bằng data.service, dùng khóa đáp án làm đầu vào cho gradeQuiz, tìm câu bị chấm sai |
| Thống kê lớp | Tỷ lệ điểm trung bình gồm điểm từng phần. Tương quan với các câu còn lại. Thiếu mẫu hoặc thiếu phương sai thì chờ duyệt | scripts/qa-check.mjs |
| IRT | a, b, c và thời gian khởi tạo theo mức và dạng câu. Khi có mẫu, b tạm thời dùng log((n(1-p)+0,5)/(np+0,5)) giới hạn ±2,5 và trộn với b ban đầu theo min(0,75, n/(n+40)). Mỗi ý có thể có mẫu riêng | scripts/test-learning-evidence.mjs |
| Ghi nhớ | Lịch sử phân biệt lần đầu ghi nhận, câu lặp, luyện lại và biến thể nghi ngờ bằng văn bản. Trùng mẫu số cần người kiểm tra | Xem exposure, daysSince, certainty, cause trong JSON |
| Lưu trữ | IndexedDB tách theo tài khoản. Bài lớp dùng bản lưu gần đây theo quyền hiển thị. Bản cũ thiếu chi tiết được đếm riêng. Dữ liệu lưu cục bộ phụ thuộc trình duyệt | Thử lưu 22 lượt, mở tài khoản khác, so sánh tổng và thử tải 3 định dạng |
| Lộ trình | Tin học ứng dụng có 24 buổi. Đề công khai dùng 24 câu chọn đáp án và 4 câu đúng/sai. Có thể lặp câu giữa các buổi | scripts/test-roadmap-core.mjs, scripts/test-roadmap-pilot.mjs, scripts/test-roadmap-push.mjs |
| Đề kín | Đóng băng dự báo lúc mở đề, so sánh với điểm máy chủ trả về theo mã lần thi. Xuất ngày, dự báo và điểm thực | Tính sai số tuyệt đối trung bình từ checks theo từng môn, chỉ dùng cặp có đủ hai điểm |

## Bằng chứng và điều kiện mở rộng

Kiểm thử Chrome cục bộ dùng tài khoản giả lập, độ rộng 360 và 1280 px. Kiểm tra vòng chấm bằng đáp án có sẵn đạt 1.845 câu Toán, 336 Vật lí và 1.456 Tin học. Muốn xác nhận nội dung phải giải độc lập và đối chiếu nguồn từng câu. Câu có cờ key_mismatch bị loại khỏi đánh giá.

Ngưỡng hiển thị dự báo ba môn là có bài tham chiếu hợp lệ hoặc có ít nhất 60 câu gần đây thuộc từ 3 chủ đề. Các ngưỡng và trọng số là giả định thử nghiệm. Cần tích lũy bộ đề kín độc lập từng môn, giữ riêng các câu cùng họ với đề luyện, so với dự báo trung bình các đề trước và theo dõi sai lệch theo thời gian. Mục tiêu sai số 0,5 điểm chưa được xác nhận. Ước lượng a, c thực nghiệm cần dữ liệu từ nhiều người làm độc lập. Cần kiểm tra lại cấu trúc khi có quy định chính thức cho kỳ thi 2027.

Bản làm việc cục bộ gồm thay đổi cho trang web và phần đối chiếu kết quả đề kín. Phát hành cần kiểm tra cấu hình Worker, quyền tài khoản và nguồn đề kín đã duyệt trên môi trường đích.
