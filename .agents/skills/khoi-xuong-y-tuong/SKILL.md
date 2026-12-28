---
name: khoi-xuong-y-tuong
description: Dùng khi người dùng gọi /khoi-xuong-y-tuong hoặc muốn brainstorm, nghĩ ý tưởng, đề xuất hướng phát triển, tính năng mới, cải tiến cho web ontap có sẵn, hoặc hỏi "nên làm gì tiếp". Khảo sát code, tra cứu web, chấm điểm ICE và xếp ưu tiên. Chỉ đề xuất, không sửa mã.
---

# Khởi Xướng Ý Tưởng
Chỉ nghiên cứu và đề xuất. KHÔNG sửa mã, không deploy. Trả lời tiếng Việt, ngắn gọn, không lan man.

## Đầu vào
Tùy chọn: chủ đề/nhóm (vd: "cho học sinh", "AI", "giao diện"). Không có thì quét toàn web. Hỏi lại tối đa 1 câu, chỉ khi mục tiêu quá mơ hồ.

## Quy trình
1. **Khảo sát (≤10 lệnh)**: đọc `MAP.md`, `design-system/MASTER.md`; grep cờ tính năng, `TODO|FIXME`, module trong `js/`. Tôn trọng `DO NOT READ`; tệp lớn chỉ grep + đọc đoạn. Liệt kê 5–8 tính năng đang có để tránh đề xuất trùng.
2. **Tra cứu web**: 3–5 truy vấn `search_web` (đối thủ ôn thi/LMS Việt Nam, xu hướng học thích ứng, gamification, AI gia sư, PWA offline). Chỉ lấy điều có nguồn; ghi nguồn khi dùng. Tra theo năm hiện tại.
3. **Phát ý tưởng**: dùng kỹ thuật trong `references/ky-thuat.md` (JTBD, SCAMPER, khoảng trống đối thủ, ma sát người dùng). Ra 10–15 ý, gom theo nhóm: Học sinh · Giáo viên · AI · UX/Giao diện · Hiệu năng/PWA · Dữ liệu/Phân tích · Tăng trưởng.
4. **Lọc**: bỏ ý trùng tính năng có sẵn, vượt hạ tầng (Firebase Spark, Worker, tĩnh) hoặc không kiểm chứng được. Đánh dấu ý đụng vùng cần duyệt (`firestore.rules`, `service-worker.js`, `cloudflare-worker/`, deploy).
5. **Chấm điểm**: ICE theo `references/cham-diem.md`, điểm = Tác động × Tự tin × Dễ làm. Xếp giảm dần.
6. **Báo cáo** theo mẫu dưới, rồi dừng chờ chọn.

## Mẫu đầu ra
- **Hiện trạng**: 1–3 dòng, điểm mạnh/khoảng trống.
- **Top 5 nên làm trước** (bảng): # | Ý tưởng | Nhóm | Tác động | Tự tin | Dễ làm | Điểm | Cỡ (S/M/L) | Chạm vùng cần duyệt?
- Mỗi ý top 5: vấn đề giải quyết · cách làm 2–3 dòng · module/tệp liên quan · rủi ro · cách đo thành công.
- **Ý dự phòng**: danh sách 1 dòng cho phần còn lại.
- **Nguồn web**: liên kết đã dùng.
- **Bước tiếp**: hỏi chọn ý nào → `speckit-specify` (đặc tả) hoặc `/chi-huy` (giao thợ). Không tự bắt tay làm.

## Quy tắc
- Mỗi ý phải gắn với một vấn đề thật của người dùng (học sinh/giáo viên), không đề xuất "cho vui".
- Không bịa số liệu, tính năng đối thủ hay đường dẫn tệp; chưa kiểm chứng thì ghi "chưa xác minh".
- Ưu tiên ý nhỏ, giá trị cao, tận dụng code sẵn có trước ý lớn.
- Không lộ khóa/bí mật. Không đọc `assets/`, `data/` ngoài mức cần grep.
