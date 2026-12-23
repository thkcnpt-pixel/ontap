# Đánh giá khả thi tại c66ff44

Đọc [kế hoạch tìm và bổ sung đề 2026–2027](tim-va-bo-sung-de.md) trước khi tuyển đề. Ưu tiên ma trận từ đề thật 2026, cập nhật theo văn bản 2027 và giữ kín các đề đo tiến bộ. Chỉ gửi lô luyện thử khi bắt đầu đợt nạp đề.

**Đủ điều kiện làm bản thử nghiệm có kiểm soát.** Ba điều kiện để mở rộng là đủ đề đã duyệt, nhận được thông báo nền trên thiết bị thật và kiểm chứng lịch học với học sinh. Mục tiêu 9+ là đích luyện tập cá nhân. Chưa có số liệu kết quả thi thật để ước lượng xác suất đạt 9 sau 12 tuần.

## Khả năng đáp ứng của kho tĩnh

Đếm theo data/bank và loại trùng sơ bộ bằng nội dung sau khi bỏ số thứ tự, chuẩn hóa khoảng trắng, giữ thứ tự phương án, ý và đường dẫn ảnh. Các biến thể thay số, đảo phương án và câu tương tự vẫn cần kiểm tra riêng.

| Môn | Câu khác nhau sơ bộ theo I / II / III | Giữ cho 5 đề | Còn lại theo dạng |
|---|---|---|---|
| Toán | 287 / 133 / 1.421 | 60 / 20 / 30 | 227 / 113 / 1.391 |
| Lí | 216 / 48 / 72 | 90 / 20 / 30 | 126 / 28 / 42 |
| Tin | 1.158 / (101 chung + 89 THƯD) / 0 | 120 / (10 + 10) / 0 | 1.038 / (91 + 79) / 0 |

- 280 câu II Tin có nhãn trong đầu câu. Trước khi loại trùng có 102 chung, 90 THƯD (48 CSDL, 42 WEB), 84 Khoa học máy tính, 4 nhãn kết hợp. Chuyển nhãn thành trường dữ liệu khi nhập kho. Duyệt thủ công 4 câu kết hợp. Kiểm tra cả số thứ tự và chỉ dẫn cũ khi trộn đề. Giữ câu lập trình thuộc phần chung.
- Tuần 7 Tin nên dùng tình huống ứng dụng CSDL và thiết kế web làm nội dung có thể giao ngay. Chỉ mở mô-đun bảng tính khi đã đối chiếu yêu cầu môn và có bài được duyệt. Không suy diễn tần suất thi từ số lượng câu trong kho.
- Lí còn 196 câu sau khi dành 5 đề, bình quân 10,3 câu cho mỗi buổi còn lại nếu chia đều 19 buổi. Có 5 buổi chữa đề nên ưu tiên dùng lại câu sai để chữa, dành câu mới cho kiểm tra. Nếu đặt cứng 12 câu mới cho cả 19 buổi sẽ thiếu ít nhất 32 câu. Nên lập bảng phân bổ theo tuần, dạng, chuyên đề và mức trước khi hứa số câu.
- Kho hiện có trường giải thích cho cả 3.637 câu. Chất lượng giải thích cần thẩm định. Cả 336 câu Lí và 1.456 câu Tin thiếu trường skill trực tiếp. Đặt nhãn kỹ năng có kiểm duyệt cho câu dùng để xác nhận thành thạo. Tạm dùng chủ đề và kết quả từng phần khi thiếu nhãn.
- 5 đề/môn có thể dùng chung cho nhiều học sinh. Theo dõi câu từng học sinh đã gặp ở cả phần luyện tự do. Nếu dùng hết câu mới, hiển thị đúng trạng thái đề luyện lại. Ba đề liên tiếp đạt 9 cần đủ điều kiện độc lập, có dữ liệu trước khi xem lời giải.

## Lịch học và chuỗi

24 buổi/môn, 5 buổi thi, 5 buổi chữa và 14 buổi khác. Ba môn học 6 ngày/tuần, khoảng 60 phút/ngày, 72 giờ trong 12 tuần. Tuần thi cân đối Toán 90 + 30 phút nếu học sinh chọn thi đủ giờ.

Chuỗi lửa kéo dài qua nhiều khóa, ngày nghỉ giữ chuỗi. Sau khi đứt có khôi phục theo quy tắc mục 5 của kế hoạch.

## Hạ tầng và ngân sách

Web có service worker v5.10.10 và Worker proxy Gemini. Cần triển khai tác vụ gửi nền, quản lý đăng ký thiết bị và quyền dữ liệu lịch. Firestore đang giới hạn trường hồ sơ. Ưu tiên dữ liệu lịch theo tài khoản với quy tắc riêng. Dùng đúng một service worker cho phạm vi ứng dụng. Yêu cầu quyền từ thao tác của người dùng. iPhone/iPad cần cài web app lên màn hình chính trên phiên bản hỗ trợ. Chuẩn bị lịch trong web và tùy chọn xuất lịch cho người từ chối quyền.

Mốc thiết kế 45 người học cùng lúc. Nếu một ngày có 45 lượt nhắc, giả định thêm 3 đọc và 2 ghi mỗi lượt cùng 1 truy vấn mỗi phút, dự toán 1.575 đọc và 90 ghi/ngày cho phần nhắc. Đây là kịch bản minh họa. Cần đo số đăng ký cả ngày, thiết bị, lượt thử lại và phí chỉ mục. Cân nhắc chỉ chạy trong giờ có lịch hoặc gom theo phút đến hạn để giảm chi phí truy vấn rỗng. Kiểm thử tải đồng thời theo mục 10.

## Thứ tự thử nghiệm

1. Biên soạn một đề và một buổi chữa mỗi môn, xác nhận có thể phân bổ đủ 5 đề/môn. Thử gửi nền ngay trên Chrome máy tính, Android và iPhone đã cài web app.
2. Chạy luồng đầu cuối hai tuần với nhóm tự nguyện 10–20 học sinh có cả người học một và nhiều môn. Kiểm tra xem trước, ghi danh, dời lịch, nộp, chữa, lửa, đổi tài khoản và mất mạng. Giả lập thêm 84 ngày.
3. Điều kiện đề xuất trước khi mở rộng gồm 15 đề đạt ma trận, đủ học liệu theo lịch, không có lỗi gửi nhầm tài khoản hay cộng trùng, nhắc đến đúng buổi trên các thiết bị công bố hỗ trợ. Xem tỷ lệ duy trì qua hai tuần và điều chỉnh. Hai tuần đủ kiểm tra trải nghiệm, hiệu quả điểm số cần theo dõi dài hơn bằng đề mới tương đương.

## Tài liệu kỹ thuật

- [Firebase, hạn mức Firestore](https://firebase.google.com/docs/firestore/quotas)
- [Firestore, cách tính lượt đọc](https://firebase.google.com/docs/firestore/pricing)
- [Cloudflare Workers, giới hạn theo gói](https://developers.cloudflare.com/workers/platform/limits/)
- [Nhận FCM trong service worker](https://firebase.google.com/docs/cloud-messaging/js/receive)
- [WebKit, Web Push trên iOS và iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)
