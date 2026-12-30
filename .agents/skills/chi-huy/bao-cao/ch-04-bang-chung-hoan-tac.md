# CH-04 · Báo cáo Bằng chứng & Hướng dẫn Hoàn tác (Nhóm Dữ Kiện Chung Toàn Web)

- **Thời điểm:** 2026-12-30 · **Service Worker:** `thkc-quiz-v5.15.0`
- **Bảo toàn phạm vi:** Giữ nguyên toàn bộ thay đổi sẵn có trong workspace `ontap` (kể cả CH-03 PRO), không sửa file gốc `C:\Users\54rrr\Downloads\de_thi_chuan_de_1.docx`, không commit/push/deploy/xóa dữ liệu, không gửi bí mật hay thông tin cá nhân, không bật dịch vụ tính phí.

## Đối chiếu nhóm thật từ `de_thi_chuan_de_1.docx` (40 câu)
- **5 nhóm dữ kiện chung thật (35 câu, `groupNeedsConfirm = false`):**
  1. `grp_1` · Câu 1–6 (6 câu, tham chiếu 1–6) — Quảng cáo `LIVES THAT INSPIRE US`
  2. `grp_2` · Câu 7–12 (6 câu, tham chiếu 7–12) — Tờ rơi `GO GREEN, GO PLASTIC-FREE!`
  3. `grp_3` · Câu 18–22 (5 câu, tham chiếu 18–22) — Bài đọc điền từ về Hội An
  4. `grp_4` · Câu 23–30 (8 câu, tham chiếu 23–30) — Bài đọc hiểu về không gian xanh đô thị (có KaTeX `$\underline{\text{...}}$`)
  5. `grp_5` · Câu 31–40 (10 câu, tham chiếu 31–40) — Bài đọc hiểu về tài xế giao hàng (`[I]–[IV]`)
- **5 câu đơn giữ nguyên độc lập:** Câu 13, 14, 15, 16, 17 (dạng sắp xếp hội thoại/thư/đoạn văn có chung câu dẫn lệnh nhưng không có ngữ liệu chung — không bị gom nhầm).
- **Toàn vẹn:** Giữ đủ 40/40 đáp án, 40/40 lời giải chi tiết, tách gọn phần câu hỏi riêng khỏi đoạn ngữ liệu chung.

## Tệp thêm mới & sửa đổi trong CH-04
- **Tệp mới:**
  - `js/quiz/stimulus-group.js`: Mô hình nhóm dữ kiện chung (`groupId`, `groupOrder`, `groupSize`, `groupRefNum/Start/End`, `groupNeedsConfirm`, `stimulus`), bộ nhận diện tự động Anh/Việt cho cả 2 định dạng (ngữ liệu đứng trước cụm câu & ngữ liệu lặp đầu mỗi câu), bộ thao tác GV (gộp/tách nhóm/tách câu/sửa/xác nhận), xuất/nhập JSON bảo toàn (`ontap-exam-v2`), hydrate/dehydrate ảnh cho Firestore và đóng gói đơn vị nguyên tử cho đảo đề.
- **Nhập đề, lưu trữ & công cụ GV:**
  - `js/services/exam-ingest.service.js`: Giữ khối dữ kiện trước cụm câu trong `parseWordTextToQuestions`, chạy `detectAndGroupSharedStimuli`, gắn `[IMG_k]` vào `stimulus.image`, nén & tách trùng ảnh `data:image/` qua `stimuli` khi lưu `teacher_exams` và tự `hydrateQuestionStimuli` khi tải lại.
  - `js/ui/teacher-lms-view.js`, `index.html`, `css/teacher.css`: Thanh tóm tắt nhóm, đánh dấu vàng nhóm mơ hồ kèm nút `✓ Xác nhận nhóm`, nút `✏️ Sửa dữ kiện chung` (popup `#stimulus-editor-dialog`), `✂️ Tách cả nhóm`, `↗ Tách câu`, `⬆ Gộp nhóm trên`, chọn ≥2 câu `🔗 Gộp nhóm`, nút `Xuất tệp .json` & nạp `.json` bảo toàn.
  - `js/ui/teacher-assignments.js`: Popup xem đề đã giao hiển thị khối dữ kiện chung 1 lần cho mỗi nhóm kèm nhãn tham chiếu.
- **Đảo đề, làm bài, chữa bài, câu lẻ & in ấn:**
  - `js/quiz/shuffle.js`: Đảo nguyên khối từng nhóm (giữ đúng thứ tự nội bộ, tham chiếu, đáp án và điểm), rút câu ngẫu nhiên (`sampleQuestionsByPartConfig`) không xé lẻ nhóm.
  - `js/quiz/renderer.js`, `js/quiz/controller.js`, `css/quiz.css`: Hiển thị 2 cột song song trên Desktop (`≥1024px`, cột dữ kiện ghim sticky cuộn độc lập, tương thích cả 2 chế độ Bảng câu hỏi Dưới/Phải và Cuộn/Từng câu), thu gọn/mở rộng trên Mobile/Tablet (`<1024px`), hiển thị nhãn `Tham chiếu #N` khi đảo đổi số câu, lọc xem lại & Phòng chữa bài tự ẩn nhóm trống và luôn giữ ngữ liệu khi làm lại câu lẻ.
  - `js/services/data.service.js`, `js/services/history.service.js`, `js/services/spaced-review.service.js`: Bảo toàn `groupId`/`stimulus` trong bank pack, snapshot lịch sử và Sổ lỗi SRS (ôn tập câu lẻ).
  - `js/services/exam-print.service.js`: Trộn mã đề giữ nguyên nhóm và in khung dữ kiện chung 1 lần cho mỗi nhóm.
- **Trình chiếu (Teaching Mode) & PWA:**
  - `js/teaching/teaching-model.js`, `js/teaching/teaching-sync.js`, `js/teaching/teaching-stage.js`, `js/teaching/teaching-pdf.js`, `css/teaching.css`: Bảo toàn dữ kiện chung trên slide, lọc whitelist an toàn không lộ đáp án/ghi chú GV, chia 2 cột trên sân khấu trình chiếu và chèn khung dữ kiện chung khi xuất PDF.
  - `service-worker.js`, `MAP.md`: Thêm `./js/quiz/stimulus-group.js` vào `CORE_SHELL_ASSETS`, nâng `CACHE_VERSION` lên `thkc-quiz-v5.15.0` và cập nhật `MAP.md`.

## Bằng chứng Kiểm thử Thực chạy (Exit Code = 0)
1. **Kiểm tra tĩnh dự án (`node .agents/skills/chi-huy/scripts/kiem-tra.cjs` — exit `0`):**
   - `OK` cú pháp JS (`74` file), JSON hợp lệ (`110` file), precache đủ (`89` đường dẫn), `CACHE_VERSION thkc-quiz-v5.15.0`, `0` khóa bí mật lộ.
2. **Unit & Integration Test + Đảo 100 lần (`scratch/test-ch04-unit.mjs` — exit `0`, `6/6 PASS`):**
   - Đọc mẫu thật `de_thi_chuan_de_1.docx`: `40` câu, `5` nhóm (`1-6`, `7-12`, `18-22`, `23-30`, `31-40`), `5` câu đơn (`13-17`), `0` thiếu đáp án/lời giải, `0` mơ hồ.
   - Đề tiếng Việt đa môn (Lịch sử + Vật lí + Toán): tách đúng nhóm có khoảng câu (đã xác nhận), đánh dấu mơ hồ nhóm thiếu khoảng câu (`needsConfirm=1`), không nuốt ngữ liệu vào lời giải câu trước, không gom câu đơn Phần II.
   - Đủ 5 thao tác GV (`confirm`, `updateGroupStimulus`, `detachQuestionFromGroup`, `splitGroupToStandalone`, `mergeQuestionsIntoGroup`).
   - Đảo **100/100 lần** `prepareQuizQuestions`: 0 lần tách nhóm, 100% giữ đúng thứ tự nội bộ và `groupRefNum`, chấm đúng tuyệt đối `40/40` (`10đ`), kiểm thử 20 lần `sampleQuestionsByPartConfig` và 4 mã đề `buildExamVariants` không xé lẻ nhóm.
   - Roundtrip JSON (`buildExamJsonExportPayload` ↔ `importExamJsonPayload`) + Storage tách trùng ảnh `data:image/` (`6 -> 1 -> 6`) + hồi quy đề Toán câu đơn cũ (`0` nhóm, chấm `10đ`).
   - Phòng chữa bài câu lẻ (`ENG-D1-25`) giữ nguyên ngữ liệu & tham chiếu `#25`; Trình chiếu `inspectStudentPayloadForLeaks` đạt `ok: true` (`0` rò rỉ).
3. **Kiểm thử Chrome thật trên loopback `127.0.0.1:8796` (`scratch/test-ch04-browser.mjs` — exit `0`, `0` lỗi Console/Page):**
   - Nạp file nhị phân thật `de_thi_chuan_de_1.docx` qua `extractStructuredDocxFile` + `parseWordTextToQuestions`: `{ total: 40, groups: 5, grouped: 35, standalone: 5, needsConfirm: 0 }`, KaTeX render `.katex` thành công.
   - **Desktop `1440×900`:** 2 cột song song (`pane 561px` cạnh `questions 535px`, `position: sticky`, `overflow = 0`), chế độ Bảng câu Phải (`521px / 521px`, `overflow = 0`), chế độ Từng câu (`1` nhóm + `1` câu active song song).
   - **Tablet `768×1024`:** 1 cột xếp dọc sạch (`710px`, `overflow = 0`).
   - **Mobile `390×844`:** 1 cột (`366px`, `overflow = 0`), nút `Thu gọn / Mở dữ kiện` hoạt động thực (`486px -> 90px -> 486px`, `aria-expanded` đổi chuẩn).
   - **Chữa bài & Câu lẻ:** Lọc "Chỉ xem câu sai" ẩn đúng 4 nhóm không sai, giữ đúng 1 nhóm có câu sai (`grp_4`); bấm "Chỉ làm lại câu sai" mở 2 câu, câu lẻ từ `grp_4` vẫn hiện đúng đoạn văn Green Spaces.
   - **Teacher Studio DOM & Trình chiếu:** Xác nhận nhóm mơ hồ (`1 -> 0`), Sửa tiêu đề ngữ liệu, Tách cả nhóm (`1 -> 0`), Gộp 2 câu (`0 -> 1`), Xem đề hiện đúng `5` hộp ngữ liệu; `teach-screen.html` chia 2 cột song song, `0` rò rỉ ghi chú/lời giải GV; đề Toán câu đơn cũ hồi quy `0` `.stimulus-group`, `overflow = 0`.

## Giới hạn đã biết
- Đề Word có cấu trúc đặc biệt (không có câu dẫn chuẩn và không lặp đoạn văn, hoặc ảnh rời nằm tách biệt ngoài đoạn văn) có thể được đánh dấu mơ hồ hoặc thành câu đơn — giáo viên dùng nút `✓ Xác nhận nhóm`, `🔗 Gộp nhóm` hoặc `✂️ Tách` ngay trên bảng xem trước trước khi phát hành.
- Các đề đã phát hành cũ trên Firestore trước CH-04 không tự biến đổi dữ liệu sẵn có: để kích hoạt hiển thị nhóm 2 cột cho đề cũ, giáo viên mở **Chỉnh sửa đề** (hoặc nhập lại file Word/JSON) rồi bấm **Cập nhật đề**.
- Chưa thực hiện ghi trực tiếp lên Firestore thật/deploy trong phiên này theo yêu cầu bảo toàn dữ liệu và không deploy.

## Hướng dẫn Hoàn tác CH-04 (giữ nguyên các thay đổi khác trước đó)
- Gỡ tệp mới: `Remove-Item -Force js/quiz/stimulus-group.js` và `.agents/skills/chi-huy/bao-cao/ch-04-bang-chung-hoan-tac.md`.
- Hoàn tác các đoạn sửa CH-04 trong: `js/services/exam-ingest.service.js`, `js/quiz/shuffle.js`, `js/quiz/renderer.js`, `js/quiz/controller.js`, `js/services/data.service.js`, `js/services/history.service.js`, `js/services/spaced-review.service.js`, `js/services/exam-print.service.js`, `js/ui/teacher-lms-view.js`, `js/ui/teacher-assignments.js`, `js/teaching/teaching-model.js`, `js/teaching/teaching-sync.js`, `js/teaching/teaching-stage.js`, `js/teaching/teaching-pdf.js`, `css/quiz.css`, `css/teacher.css`, `css/teaching.css`, `index.html`, `service-worker.js` (trả về `v5.14.0`), `MAP.md`, `.agents/skills/chi-huy/nhat-ky.md`.
- Lưu ý: Không chạy `git checkout --` trên các tệp đang có sẵn thay đổi từ CH-03 PRO (`index.html`, `css/quiz.css`, `css/teaching.css`, `js/services/data.service.js`, `js/services/history.service.js`, `js/ui/teacher-lms-view.js`, `js/teaching/*`, `service-worker.js`, `MAP.md`, `nhat-ky.md`); chỉ hoàn tác đúng hunk CH-04 nếu cần giữ CH-03 PRO.
