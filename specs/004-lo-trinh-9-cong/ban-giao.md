# Bàn giao chat mới · Dự án ontap

Đọc [kế hoạch tìm và bổ sung đề 2026–2027](tim-va-bo-sung-de.md) trước khi tuyển đề. Ưu tiên ma trận từ đề thật 2026, cập nhật theo văn bản 2027 và giữ kín các đề đo tiến bộ. Chỉ gửi lô luyện thử khi bắt đầu đợt nạp đề.

Đọc [kế hoạch hiện hành](ke-hoach.md) trước khi làm. Bản này thay các phương án cũ về thời lượng và định hướng Tin.

## Quyết định của chủ dự án

- Tính năng riêng trong phần Học sinh. Có đúng ba lộ trình cấp tốc 12 tuần, mục tiêu 9+ từng môn Toán, Vật lí, Tin học.
- Tin chỉ theo Tin học ứng dụng. Ghi danh trực tiếp, giữ kiến thức chung, dùng phần riêng THƯD. Không mở lựa chọn Khoa học máy tính.
- Học sinh có thể tham gia nhiều môn cùng lúc. Chỉ bắt đầu ôn và lập lịch sau khi học sinh chọn tham gia. Hỗ trợ xếp lịch, hẹn nhắc, nhận thông báo kể cả khi đã đóng web và chuỗi lửa.
- Yêu cầu gần nhất là lập kế hoạch chi tiết và tóm tắt để chuyển chat. Chưa có lệnh triển khai lộ trình hoặc deploy. Giao tiếp tiếng Việt. Dùng skill dự án .agents/skills/chi-huy/SKILL.md khi điều phối. Nếu người dùng đã duyệt đủ phạm vi, dùng lại duyệt đó.

## Hiện trạng đã kiểm tra

- Repo C:/Users/54rrr/Documents/GitHub/ontap. Mốc bàn giao c66ff44, cache thkc-quiz-v5.10.10. Kiểm tra lại git status và phiên bản trước khi sửa. Bản v5.10.4 là mốc kiểm thử cũ.
- Đã có Hồ sơ năng lực 2.0 cho ba môn gồm bộ lọc câu, BKT/IRT từng ý, 6 trục mỗi môn, giảm trọng số lặp, bán rã, lịch ôn gợi ý và dự báo theo ma trận. Hệ thống theo dõi tối đa 400 câu gần nhất, dùng 3 câu khác nhau cho mỗi trục và 6 câu cho dự báo. Đã chạy lại node scripts/test-learning-evidence.mjs thành công ở mốc trên. Đây là mô phỏng. Một kịch bản tiến bộ khác từng tăng sai số Toán. Cần kiểm định thực tế trước khi tuyên bố tăng độ chính xác.
- Hồ sơ 3.0 theo từng phần thi và kỹ năng, lịch học, lộ trình, nhắc đẩy và chuỗi lửa đang ở bước thiết kế. Mã tham khảo và quy trình nghiệm thu có trong mục 8 của kế hoạch.
- Đã đếm kho tĩnh 3.637 câu. Toán 1.845, Lí 336, Tin 1.456. Rà nhãn chung và THƯD của 280 câu Đúng/Sai Tin trước khi tạo đề. index.html có preset gộp Lí/Tin 18–4–6 cần tách. Đề Tin học sinh làm 24 câu trắc nghiệm + 2 Đúng/Sai chung + 2 Đúng/Sai THƯD trong 50 phút.
- Có Firebase, service-worker.js và Cloudflare Worker xác thực Firebase phục vụ proxy Gemini. Web Push, cấu hình gửi nền và lập lịch máy chủ cần triển khai, kiểm thử trên thiết bị thật. Đã từng thử ngoại tuyến hồ sơ 2.0 bằng Firebase giả lập, không phải kiểm thử nhận push.

## Đề xuất cần phân biệt với yêu cầu đã chốt

Hai buổi/môn/tuần, 24 buổi/môn, 5 đề vào tuần 1, 6, 9, 10, 11. Mục tiêu luyện 9,5 để dự phòng, xác nhận 9+ bằng 3 đề mới liên tiếp cùng môn. Lịch chung, tiến độ từng môn, một chuỗi lửa theo ngày có lịch, ngày nghỉ giữ chuỗi. Nhắc trước 10 phút, FCM và Cloudflare Cron là phương án đề xuất. Mục tiêu kỳ thi 2027, lấy đề thật 2026 làm mốc và cập nhật theo văn bản mới. Tỉnh/thành còn mở. Chỉ gắn nhãn ma trận địa phương khi có nguồn.

## Khi được yêu cầu triển khai

Đọc kế hoạch, đối chiếu thay đổi mới trong repo, ưu tiên kiểm kê đề và thử nhắc nền trên môi trường thử nghiệm. Sau đó làm ghi danh và lịch, tích hợp bài học và hồ sơ, chuỗi lửa và thông báo, kiểm thử 84 ngày. Giữ dữ liệu cũ, chấm thi chính thức và các môn ngoài phạm vi. Xin duyệt riêng cho deploy theo Chỉ Huy.

Xem [đánh giá khả thi và điều kiện thử nghiệm](kha-thi.md). Ưu tiên kết quả kiểm kê này khi lập lịch và phân bổ đề.

## Điều chỉnh theo chủ dự án

- Tổng thời gian học khoảng 60 phút mỗi ngày cho tất cả các môn đã chọn. Xếp lệch ngày, ưu tiên một môn/ngày. Kiểm thử tối đa 45 người dùng đồng thời. Số tài khoản và lượt dùng cả ngày cần đo riêng.
- Chuỗi lửa theo tài khoản kéo dài qua các lộ trình và qua tuần 12. Có nút khôi phục sau khi đứt chuỗi. Mốc 48 giờ và 2 lần trong 30 ngày là đề xuất thử nghiệm.
- Bổ sung kho qua chuỗi AI có sẵn. Chuẩn bị tệp ôn tập và đưa vào Google Drive → đúng môn → Chưa giải khi thực hiện đợt bổ sung. Xem mục 9 trong kế hoạch. Lượt lập kế hoạch chỉ xác minh thư mục.
