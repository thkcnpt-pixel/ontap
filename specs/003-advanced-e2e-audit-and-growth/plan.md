# Implementation Plan: Advanced E2E Verification (Round 2) & Next-Gen System Growth

**Branch**: `003-advanced-e2e-audit-and-growth` | **Date**: 2026-12-07 | **Spec**: [spec.md](file:///c:/Users/54rrr/Documents/GitHub/ontap/specs/003-advanced-e2e-audit-and-growth/spec.md)  
**Input**: Feature specification from `/specs/003-advanced-e2e-audit-and-growth/spec.md`

---

## Summary

Kế hoạch gồm **2 Phần liên kết chặt chẽ**:
- **Phần I — Chiến dịch Kiểm thử Người dùng thật Vòng 2 (Nâng cao & Chuyên sâu hơn Vòng 1):** Thực hiện trực tiếp trên `https://onluyendevbythkc.click` ngay sau khi bản vá `v5.8.0` và cụm 2 API Key được triển khai. Bao phủ 100% kịch bản hồi quy Vòng 1 + **Sát hạch AI 10 câu đa môn** (đo độ chính xác giải đề, phân loại `NB–VDC`, bắt lỗi đáp án sai `key_mismatch`, xoay vòng `X-AI-Key-Slot` & Cache `HIT-EDGE`/`HIT-KV`) + **Red-Team Bảo mật Firestore** + **Offline/Reload Recovery** + **Mobile 375px Dual-Theme & GeoGebra 3D thật**, kết thúc bằng **Zero-Trace Teardown** (xóa sạch 100% tài khoản & dữ liệu ảo).
- **Phần II — Kế hoạch Phát triển Thế hệ Tiếp theo (4 Tính năng Giá trị cao):** Nâng cấp sản phẩm từ kết quả kiểm toán thực tế gồm: (1) Nút **AI Kiểm tra Đáp án Lệch & Phân loại 1-chạm** ngay trước khi phát hành đề riêng, (2) Endpoint & Bảng **Giám sát Sức khỏe Cụm 2 API Key (`GET /health`)**, (3) **Công cụ Dọn dẹp Kho Ứng viên & Báo lỗi trực tiếp cho Admin**, và (4) **Nâng cấp Giám sát Gian lận Chuyển tab & Trải nghiệm Mobile**.

---

## Technical Context

- **Language/Version**: Vanilla ES2022+ (ES Modules, 0 bundler), HTML5, CSS3 Custom Properties, Cloudflare Workers Runtime, Node.js $\ge 22$.
- **Primary Dependencies**: Firebase Auth/Firestore v9.23.0, KaTeX 0.16.11, GeoGebra Viewer (`geogebra.html`), Cloudflare Workers KV (`AI_CACHE_KV`), Gemini 3.5 Flash-Lite / 3.5 Flash / 3.1 Flash-Lite.
- **Storage**: Cloud Firestore (`thkc-project`), Cloudflare KV (`AI_CACHE_KV`), Browser `localStorage` & `CacheStorage` (`thkc-quiz-v5.8.0`).
- **Testing**: `node scripts/qa-check.mjs` + Kiểm thử trình duyệt thật đa vai trò (Browser E2E) + Kiểm thử Firestore REST Red-Team + Kiểm thử Offline & Mobile 375px.
- **Target Platform**: Production Web PWA (`https://onluyendevbythkc.click`) & Cloudflare Workers Edge (`thkc-gemini-proxy`).
- **Project Type**: Serverless Offline-First LMS & AI Diagnostic Platform.
- **Performance Goals**: Cold-load $< 800\text{ms}$; AI Cache Hit $< 100\text{ms}$; Mobile 375px 0 tràn ngang; AI giải đề đúng $\ge 90\%$ & bắt $100\%$ lỗi đáp án gài sẵn.
- **Constraints**: Bảo toàn 100% `firestore.rules` và ngân hàng câu hỏi; tuyệt đối không lộ API key; bắt buộc xóa sạch tài khoản ảo sau Vòng 2; tuân thủ Hiến pháp dự án `constitution.md`.
- **Scale/Scope**: Toàn bộ 4 vai trò (Học sinh, Giáo viên, Admin, Giám sát hệ thống) trên 5 môn (Toán, Vật lý, Hóa học, Tin học, Tiếng Anh) và 2 kích thước màn hình (Desktop 1440px & Mobile 375px).

---

## Constitution Check

*GATE: Verified before Phase 0 and re-verified after Phase 1 design.*

| Principle / Gate | Status | Compliance Verification |
| :--- | :---: | :--- |
| **I. Brand Attribution & Zero-Regression** | ✅ PASS | Bảo toàn chữ ký `Dev by Thkc`, taxonomy 3-tuple, ID câu hỏi bất biến, DOM hooks và bản in A4. |
| **II. Unified Design System & Dual-Theme** | ✅ PASS | Kiểm thử bắt buộc cả 2 chế độ Dark & Light trên cả Desktop 1440px và Mobile 375px. |
| **III. Strict XSS Protection & KaTeX Safety** | ✅ PASS | Kiểm thử chủ động chèn XSS vào 4 điểm nhập liệu mới (Tên lớp, Tên hiển thị, Báo lỗi, CSV) & kiểm tra tràn công thức KaTeX. |
| **IV. Offline-First PWA & Cache Sync** | ✅ PASS | Kiểm thử thực tế ngắt mạng lúc nộp bài (`offline.service.js`), F5 giữa giờ thi (`draft`), và xác nhận SW `thkc-quiz-v5.8.0`. |
| **V. Accessibility, Responsive & Performance** | ✅ PASS | Kiểm thử trực tiếp Mobile 375px (0 horizontal overflow, touch target $\ge 44\text{px}$, focus visible). |

---

## Project Structure

### Documentation (this feature)

```text
specs/003-advanced-e2e-audit-and-growth/
├── spec.md                       # Đặc tả Kiểm thử Vòng 2 Nâng cao & 4 Trụ cột Phát triển
├── plan.md                       # Kế hoạch chi tiết này
├── research.md                   # Thiết kế Bộ đề Sát hạch AI 10 câu & Chiến lược mở rộng
├── data-model.md                 # Sổ theo dõi Teardown, Bảng chấm AI & Mô hình mở rộng
├── quickstart.md                 # Điều kiện kích hoạt & Trình tự chạy Vòng 2
└── contracts/
    └── growth-contracts.md       # Hợp đồng Worker GET /health & Nút AI Kiểm tra Đáp án 1-chạm
```

### Target Files (Cho Phần II — Giai đoạn Phát triển sau khi chốt Vòng 2)

```text
cloudflare-worker/
└── gemini-proxy.js               # Thêm route GET /health (báo sức khỏe 2 khe key & KV, 0 lộ bí mật)

js/ui/
├── teacher-lms-view.js           # Nút "🔍 AI Kiểm tra Đáp án & Phân loại" trước khi phát hành đề + nút Admin dọn candidate/report
└── teacher-analytics-azota.js    # Làm nổi bật cảnh báo chuyển tab / rời cửa sổ trên bảng giám sát

service-worker.js                 # Bump CACHE_VERSION khi triển khai Phần II
scripts/qa-check.mjs              # Thêm regression tests cho các tính năng Phần II
```

---

## PHẦN I — KẾ HOẠCH KIỂM THỬ NGƯỜI DÙNG THẬT VÒNG 2 (SÂU HƠN VÒNG 1)

```mermaid
flowchart TD
    G0["Cổng 0: Xác nhận Deploy v5.8.0 + 2 Secrets + QA Suite"] --> G1["Cổng 1: Regression 13 lỗi Vòng 1 (GV + HS1 + HS2)"]
    G1 --> G2["Cổng 2: Sát hạch AI 10 câu Đa môn + X-AI-Key-Slot + Cache HIT"]
    G2 --> G3["Cổng 3: Red-Team Bảo mật + Offline/F5 + Mobile 375px + Đa môn/GeoGebra"]
    G3 --> G4["Cổng 4: Zero-Trace Teardown 100% & Báo cáo So sánh V1 vs V2"]
    G4 --> P2["Chuyển sang Phần II: Triển khai 4 Tính năng Phát triển Nâng tầm"]
```

### Cổng 0 — Xác minh Hạ tầng Sau Deploy (`v5.8.0` & 2 API Keys)
1. Xác nhận `service-worker.js` trên `https://onluyendevbythkc.click` đã lên `thkc-quiz-v5.8.0`, 0 lỗi Console, cold-load $< 800\text{ms}$.
2. Xác nhận `scripts/qa-check.mjs` đạt **100% PASSED**.

### Cổng 1 — Kiểm thử Hồi quy 100% Các Bản Vá Vòng 1 (3 Acc ảo `[QA2]`)
1. **Đề riêng GV (`BẢNG ĐÁP ÁN` cùng dòng + Sửa tay):**
   - Dán đề chuẩn có `BẢNG ĐÁP ÁN` dạng `Phần I: 1A 2B` / `Phần II: 1: Đ-Đ-S-Đ` / `Phần III: 1: 1/2` $\rightarrow$ xác nhận `Bóc Tách Nhanh` nhận đủ 4/4 đáp án không báo thiếu.
   - Cố tình dán 1 đề thiếu đáp án $\rightarrow$ mở `✏️ Sửa / Ảnh` bổ sung đáp án $\rightarrow$ xác nhận lưu và phát hành thành công ngay lần bấm đầu.
2. **Học sinh làm Đề riêng Phần I (`data-index="0..3"`):**
   - `HS1_V2` mở Đề riêng vừa phát hành $\rightarrow$ kiểm tra DOM mọi nút `.option` đều có `data-index="0".."3"`, click chọn mượt mà, nộp bài được **10/10** và xem được ngay đáp án/lời giải chi tiết.
3. **Chống nhân đôi thẻ & Cách ly phiên:**
   - Kiểm tra tab `🏫 Lớp học` và tab `🧠 Tiến trình` (`Lịch sử gần đây`) của `HS1_V2` & `HS2_V2` $\rightarrow$ đúng 1 thẻ/mục, **0 thẻ trùng**.
   - Đăng xuất `HS1_V2` sang `HS2_V2` $\rightarrow$ ô Mã đề, Mã lớp, Họ tên và tab trang chủ reset sạch; ô Họ tên tự điền đúng `displayName` thật.
4. **Cascade Delete `submissions/*`:**
   - Khi `GV2_TEST` xóa đề thi đã có bài nộp $\rightarrow$ truy vấn kiểm chứng lại sub-collection `assignments/{examId}/submissions` trả về **0 document** (không còn dữ liệu mồ côi).

### Cổng 2 — Sát Hạch Chuyên Sâu Hệ Thống AI Dual-Key (10 Câu Đa Môn)
Chạy trực tiếp trên web thật qua `https://thkc-gemini-proxy.thkc-ontap.workers.dev/`:
1. **Kiểm tra Xoay vòng 2 API Key & Cache 2 tầng:**
   - Quan sát Network response headers: các lượt `MISS` liên tiếp phải xoay vòng `X-AI-Key-Slot: 1` và `X-AI-Key-Slot: 2`.
   - Gọi lại cùng câu hỏi + cùng đáp án sai ở `explain-question` $\rightarrow$ lần 2 đạt `X-AI-Cache: HIT-EDGE` (hoặc `HIT-KV`), độ trễ $< 150\text{ms}$.
2. **Thử thách `Bóc Tách Bằng AI` (`parse-exam`):**
   - Dán đề 4 câu vỡ định dạng (dính dòng, công thức phức tạp, đa môn) $\rightarrow$ chấm độ chính xác tách 3 phần, giữ LaTeX và gán `topicId`.
3. **Thử thách Chấm Mức Độ & Bắt Lỗi Đáp Án Sai (`evaluate-rubric`):**
   - Gửi bộ câu hỏi từ `NB` $\rightarrow$ `VDC` (Toán, Lý, Hóa, Tin, Anh) kèm **2 câu cố tình gài đáp án gốc SAI** $\rightarrow$ chấm tỷ lệ giải đúng, tỷ lệ khớp mức độ `NB–VDC`, và xác nhận hệ thống gắn cờ `key_mismatch` chuẩn xác cho 2/2 câu gài bẫy.
4. **Thử thách Gia sư Socratic (`explain-question`) & Phân tích tiến trình (`analyze-progress`):**
   - Kiểm tra lời giải thích 3 ý trên câu sai của `HS2_V2` (độ chính xác sư phạm, công thức KaTeX đẹp, không bịa đặt).
   - Chạy `Phân tích chuyên sâu AI` (`#btn-run-deep-ai`) và `Sinh Đề AI Lấp Lỗ Hổng` (xác nhận sinh đủ **12 câu** khớp nhãn nút).

### Cổng 3 — Kiểm Thử Biên Mở Rộng (Điểm Mới So Với Vòng 1)
1. **Red-Team Bảo mật (`firestore.rules` & XSS/CSV):**
   - Dùng token của `HS1_V2` (trước khi nộp bài) thử đọc trực tiếp `teacher_exam_keys/{examId}` qua REST API $\rightarrow$ bắt buộc HTTP `403 PERMISSION_DENIED`.
   - Dùng token của `HS1_V2` thử `PATCH users/{uid}` tự đổi `role: 'teacher'` $\rightarrow$ bắt buộc HTTP `403 PERMISSION_DENIED`.
   - Thử chèn `<img src=x onerror=alert(1)>` vào Tên lớp / Tên hiển thị / Báo lỗi câu hỏi và `=SUM(1+1)` vào tên học sinh khi xuất CSV $\rightarrow$ xác nhận vô hiệu hóa 100%.
2. **Offline-First & Khôi phục giữa giờ thi (F5 Reload):**
   - `HS2_V2` đang làm dở bài thi $\rightarrow$ tải lại trang (F5) $\rightarrow$ xác nhận khôi phục nguyên trạng đáp án đã chọn & thời gian còn lại.
   - Bật chế độ Offline trên trình duyệt lúc `HS1_V2` bấm Nộp bài $\rightarrow$ xác nhận ghi nhận hàng đợi đồng bộ offline (`pendingCount > 0`) $\rightarrow$ bật mạng lại $\rightarrow$ tự động đẩy bài lên Firestore thành công.
3. **Mobile 375×812px (Dark & Light) + Đa môn & GeoGebra 3D:**
   - Chuyển viewport trình duyệt sang `375x812` kiểm tra Trang chủ, Làm bài (câu có công thức KaTeX dài), Kết quả, Trung tâm AI ở cả 2 theme Dark & Light $\rightarrow$ đo `document.documentElement.scrollWidth <= window.innerWidth`.
   - Làm nhanh câu hỏi ở 3 môn khác (Vật lý, Tin học, Tiếng Anh) và mở 1 câu Toán Hình học không gian có file `.ggb` thật để xác nhận trình xem `geogebra.html` tải và tương tác 3D thành công.

### Cổng 4 — Dọn Sạch 100% Dữ Liệu Ảo & Báo Cáo So Sánh
- Tự động xóa sạch 3 tài khoản Auth, toàn bộ Lớp, Đề, `submissions`, `history`, `question_reports` (kèm danh sách ID nếu còn bản ghi cấp Admin).
- Xuất **Báo cáo So sánh Vòng 1 vs Vòng 2** (chấm điểm chi tiết từng tiêu chí AI, bảo mật, hiệu năng, UX).

---

## PHẦN II — LỘ TRÌNH PHÁT TRIỂN TIẾP THEO (SAU KHI CHỐT VÒNG 2)

Sau khi Vòng 2 xác nhận nền tảng `v5.8.0` vững chắc 100%, triển khai tiếp **4 tính năng nâng tầm** theo thứ tự ưu tiên:

| Giai đoạn | Tính năng phát triển | Giá trị mang lại cho Người dùng & Dự án | File tác động chính |
| :--- | :--- | :--- | :--- |
| **GĐ 1 (Ưu tiên cao)** | **Nút `🔍 AI Kiểm tra Đáp án & Phân loại` 1-chạm** ngay tại màn hình xem trước `Đưa đề riêng` | Giáo viên phát hiện ngay câu gõ nhầm đáp án (`⚠️ Nghi lệch đáp án`) và chuẩn hóa mức độ `NB–VDC` **trước khi** giao đề cho học sinh. | `js/ui/teacher-lms-view.js`, `js/services/difficulty-rubric.service.js` |
| **GĐ 2 (Ưu tiên cao)** | **Endpoint `GET /health` & Thẻ Giám sát Cụm AI 2-Key** trong tab Quản trị | Admin nhìn 1 giây biết ngay cả 2 API Key đang khỏe hay key nào đang chạm cooldown, trạng thái KV Cache (0 lộ bí mật). | `cloudflare-worker/gemini-proxy.js`, `js/ui/teacher-lms-view.js` |
| **GĐ 3 (Trung bình)** | **Công cụ Dọn dẹp 1-Chạm cho Admin** (`candidate_questions` & `question_reports`) | Admin xóa sạch câu ứng viên rác / báo lỗi đã xử lý ngay trên giao diện web mà không cần mở Firebase Console. | `js/ui/teacher-lms-view.js`, `js/services/question-harvester.service.js` |
| **GĐ 4 (Trung bình)** | **Nâng cấp Cảnh báo Gian lận Chuyển tab & Hoàn thiện Mobile** | Làm nổi bật trực quan số lần chuyển tab / rời màn hình trên bảng giám sát Azota của Giáo viên + tinh chỉnh mọi điểm chạm 375px phát hiện ở Vòng 2. | `js/ui/teacher-analytics-azota.js`, `css/components.css` |
| **GĐ 5 (Tiết kiệm Token)** | **Mở khóa Đánh giá Năng lực AI theo Mốc Bài làm (5 bài đầu, sau đó +3 bài/lần)** | Chặn gọi `analyze-progress` khi thiếu dữ liệu: học sinh cần làm đủ **5 bài kiểm tra thực tế** mới mở nút `Chạy Phân Tích AI` lần đầu, sau đó cần thêm **+3 bài mới** mới cho đánh giá lại (các chỉ số Radar/IRT/BKT cục bộ vẫn chạy 0 token). | `js/ui/student-ai-view.js` |

---

## Complexity Tracking

Không có vi phạm Hiến pháp (`constitution.md`). Toàn bộ kế hoạch kiểm thử Vòng 2 không sửa mã nguồn trong lúc chạy test, và Phần II mở rộng sạch sẽ trên các module sẵn có mà không thêm bất kỳ dependency ngoài nào.
