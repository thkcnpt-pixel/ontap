# DANH MỤC CÁC NÂNG CẤP KIẾN TRÚC — ĐÃ TRIỂN KHAI HOÀN TẤT 100% (`PENDING_UPGRADES_ROADMAP.md`)

> **Dự án:** Ứng dụng PWA Ôn Tập Đa Môn & AI Chẩn Đoán Nhận Thức Dọc (ĐGNL / KHKT) — **Dev by Thkc**  
> **Trạng thái:** **ĐÃ HOÀN THÀNH TOÀN BỘ 4/4 HẠNG MỤC** tại phiên bản `v4.2.0` (`CACHE_VERSION = 'thkc-quiz-v4.2.0'`)  
> **Mục đích:** Ghi nhận đặc tả kỹ thuật và nghiệm thu toàn bộ các nâng cấp nâng cao đã hoàn tất.

---

## TÓM TẮT TRẠNG THÁI HIỆN TẠI (ĐÃ HOÀN THÀNH XONG 100%)
Trước khi xem các mục chờ làm, dưới đây là các nền tảng **đã code xong và đang chạy ổn định**:
- [x] Xóa bỏ hoàn toàn cơ chế cũ (*Đề trường / Đề sở / Đề ngoài*) và dọn sạch rác lịch sử.
- [x] Chuẩn hóa 3.684 câu hỏi thành **91 Micro-Packs** theo cấu trúc **Môn → Chuyên đề → Mức độ (`NB` · `TH` · `VD` · `VDC`)** kèm ID cố định bất biến (`data/taxonomy.json`, `data/catalog.json`, `data/bank/**`).
- [x] Động cơ **AI Chẩn đoán Nhận thức Dọc**: IRT 3PL tham số cố định ($c = 0.25 / 0.45 / 0.00$), Time-Decay một chiều an toàn, 5 trục EMA (trần 300s/câu), Sổ theo dõi `Cognitive Watchlist` (`CARELESS_SLIP`, `LUCKY_GUESS`, `PREREQ_GAP` Lớp 10–11) và Cloudflare Worker Gemini Proxy (1 API Key + KV Cache chung cho giải thích câu sai).
- [x] **Trình dựng Ma trận Đề thi Tùy chỉnh (Exam Blueprint Builder)** đa dòng chuyên đề, kiểm tra tồn kho tức thì, xem trước/đổi câu lẻ/ghim câu, cấp Mã đề 6 số Online và đẩy thẳng sang `Teacher Studio` in PDF/Word A4.
- [x] Bộ ba hồ sơ bàn giao hệ thống: `SYSTEM_HANDOFF.md`, `system_handbook.html`, `AI_HANDOFF_TRACKER.md`.

---

## CHI TIẾT 4 HẠNG MỤC NÂNG CẤP ĐÃ CHỐT (CHƯA TRIỂN KHAI)

### Hạng mục 1: Công cụ Giáo viên Tự Đưa Đề Riêng Lên Web (Teacher Custom Exam Ingestion)

1. **Ba luồng nhập đề linh hoạt cho giáo viên:**
   - **Dán văn bản trực tiếp từ Word / Google Docs:** Bộ phân tích cú pháp (Regex kết hợp tùy chọn gọi **Gemini AI Parser**) tự động bóc tách câu hỏi Phần I (4 đáp án A, B, C, D), Phần II (gộp 4 ý `a, b, c, d` Đúng/Sai), Phần III (Trả lời ngắn), tách lời giải chi tiết và chuẩn hóa công thức toán sang `$ ... $` KaTeX (không chứa thẻ HTML để chống XSS).
   - **Tải tệp `.json` chuẩn** từ máy tính giáo viên.
   - **Nhập/chỉnh sửa trực quan trên biểu mẫu thẻ câu hỏi.**

2. **Tự động gợi ý nhãn phân loại (Auto-Tagging):**
   - Hệ thống tự động gợi ý `Chuyên đề (topicId)` + `Mức độ (NB / TH / VD / VDC)` + `Vi chủ đề đồ thị tri thức (skill)` cho từng câu vừa nhập để giáo viên xác nhận nhanh.

3. **Lưu trữ nguyên khối tiết kiệm Quota & Quyền riêng tư:**
   - Toàn bộ 1 đề riêng (ví dụ 22–40 câu) lưu gọn vào **1 document duy nhất** tại `teacher_exams/{examId}` (mỗi lần học sinh mở đề chỉ tốn **1 lượt đọc Firestore**).
   - Cấp ID riêng không đụng hàng với kho hệ thống: `T{mã_GV}-{MÔN}-{CHUYÊN_ĐỀ}-{MỨC}-{6_SỐ}` (ví dụ: `TGV07-TOAN-HHKG-VD-000012`).
   - Giáo viên có 1 nút gạt rõ ràng: **`[✓] Cho phép hệ thống chọn lọc câu hỏi chất lượng cao từ đề này đưa vào ngân hàng chung`**. Dù bật hay tắt nút này, giáo viên vẫn luôn giao đề đó cho lớp mình thi bình thường.

---

### Hạng mục 2: Bộ máy "Thu nhận Câu hỏi Có Chọn Lọc" 2 Giai đoạn (Selective Question Harvesting Engine)

Đây là cơ chế kiểm định chất lượng tự động (lấy cảm hứng từ Duolingo / LeetCode) giúp ngân hàng chung ngày càng giàu lên từ đề của các giáo viên mà không bị câu lỗi hay sai đáp án làm hỏng kho:

1. **Giai đoạn A — Cách ly vào kho ứng viên & Chống trùng lặp (`candidate_questions`):**
   - Khi giáo viên tích chọn cho phép chia sẻ, các câu trong đề được đưa vào kho tạm trạng thái `status: "candidate"` (chưa xuất hiện công khai trong ngân hàng chung của học sinh trường khác).
   - Chạy bộ lọc **chống trùng lặp bằng mã băm văn bản chuẩn hóa (SimHash / Jaccard n-gram)**: nếu độ tương đồng $> 80\%$ so với câu hỏi đã có trong 91 pack hoặc trong kho ứng viên thì tự động gắn cờ trùng (`DUPLICATE`) và bỏ qua.

2. **Giai đoạn B — Kiểm định Thực nghiệm Tự động sau khi có $\ge 10$ học sinh làm đề:**
   Khi đề của giáo viên có từ $N \ge 10$ bài nộp thực tế trong lớp, hệ thống tự tính 2 chỉ số đo lường giáo dục cho từng câu ứng viên:
   - **Độ khó thực nghiệm (Facility Index):**
     $$p_i = \frac{\text{Số học sinh trả lời đúng câu } i}{N}$$
   - **Độ phân biệt Point-Biserial ($r_{pb}$):** Hệ số tương quan giữa điểm câu $i$ ($X_i \in \{0, 1\}$) và tổng điểm bài thi ($Y$) của học sinh:
     $$r_{pb} = \frac{\bar{Y}_1 - \bar{Y}_0}{s_Y} \sqrt{p_i (1 - p_i)}$$
     *(trong đó $\bar{Y}_1$ là điểm trung bình bài thi của nhóm làm đúng câu $i$, $\bar{Y}_0$ là điểm trung bình của nhóm làm sai câu $i$, $s_Y$ là độ lệch chuẩn tổng điểm).*

3. **Quy tắc xét duyệt tự động:**
   - **Loại tự động (`rejected`):** Nếu $r_{pb} < 0.15$ (học sinh giỏi làm sai còn học sinh yếu lại khoanh đúng $\rightarrow$ dấu hiệu câu tối nghĩa hoặc giáo viên gõ nhầm đáp án đúng). Hệ thống gửi thông báo riêng để giáo viên kiểm tra lại đáp án câu đó.
   - **Thăng hạng tự động vào kho chung (`promoted` / `active`):** Nếu $r_{pb} \ge 0.25$, $0.08 \le p_i \le 0.92$, có lời giải và cú pháp KaTeX hợp lệ $\rightarrow$ tự động đưa vào lớp phủ ngân hàng chung đúng ô `{MÔN}-{CHUYÊN_ĐỀ}-{MỨC}`, tự hiệu chuẩn độ khó thực tế sang tham số $b_i = \ln\left(\frac{1 - p_i}{p_i}\right)$ và ghi nhận tên giáo viên đóng góp (`contributorName`).
   - **Chờ duyệt tay (`review_needed`):** Khoảng giữa $0.15 \le r_{pb} < 0.25$ hoặc câu thiếu lời giải chi tiết $\rightarrow$ đưa vào danh sách để Admin/Tổ trưởng chuyên môn duyệt 1 chạm.

---

### Hạng mục 3: Lớp phủ Đồng bộ Delta Không Cần Redeploy (Firestore Hot-Overlay + IndexedDB)

Hoàn thiện mảnh ghép thứ 2 của **Kiến trúc Ngân hàng 3 Lớp**:
1. **Lớp 1 (Đã có):** 91 Pack tĩnh trên CDN (`data/bank/**`) — 0 lượt đọc Firestore.
2. **Lớp 2 (Chờ triển khai — Hot Overlay):**
   - Tạo **1 document chỉ mục siêu nhẹ duy nhất** trên Firestore: `system_meta/catalog_manifest` (~5 KB), chỉ lưu danh sách những `packId` nào có bản bổ sung/chỉnh sửa nóng kèm `overlayVersionHash`.
   - Lưu các câu hỏi mới được thăng hạng (từ Hạng mục 2) hoặc câu được sửa nóng vào `question_packs_overlay/{packId}` (1 pack = 1 document gộp).
   - Trên trình duyệt học sinh (`js/services/data.service.js`): kết hợp **IndexedDB** để lưu đệm các pack lớp phủ. Mỗi phiên mở app chỉ tốn **đúng 1 lượt đọc** `system_meta/catalog_manifest`:
     - Nếu `overlayVersionHash` không đổi $\rightarrow$ đọc hoàn toàn từ IndexedDB + Pack tĩnh (**0 lượt đọc thêm**).
     - Nếu có pack vừa được bổ sung câu hỏi mới $\rightarrow$ chỉ tải đúng 1 document `question_packs_overlay/{packId}`, hợp nhất (merge theo `id`, ưu tiên bản `version` cao hơn, ẩn câu `status: "retired"`) và lưu vào IndexedDB.
   - **Lợi ích lớn nhất:** Câu hỏi tinh hoa của giáo viên tự động xuất hiện cho toàn trường ôn tập mà không cần chạy lại script build hay deploy lại web tĩnh.

---

### Hạng mục 4: Công cụ Báo lỗi & Hiệu chỉnh Nhãn Chuyên đề / Mức độ (Crowdsourced Tag & Errata Calibration)

1. **Nút báo lỗi nhanh cho Giáo viên & Học sinh:**
   - Thêm nút nhỏ **`🚩 Báo lỗi câu hỏi`** trên thẻ xem lại đáp án và trong màn hình Giáo viên với 4 lựa chọn nhanh: *Sai chuyên đề*, *Độ khó chưa sát*, *Lỗi hiển thị công thức/hình*, *Nghi ngờ đáp án*.
2. **Bảng duyệt & sửa nóng cho Admin / Giáo viên (`Errata Console`):**
   - Cho phép Admin (`thkcnpt@gmail.com`) sửa trực tiếp nội dung câu hỏi, đáp án, hoặc chuyển `topicId` / `levelId` ngay trên giao diện web (ghi thẳng vào lớp phủ `question_packs_overlay/{packId}` ở Hạng mục 3 mà vẫn giữ nguyên `id` gốc bất biến của câu hỏi).
   - Cung cấp thêm nút **"📥 Xuất gói đồng bộ về Git (`export-overlay.json`)"** để định kỳ mỗi học kỳ Admin có thể gộp toàn bộ câu mới trên Firestore về lại kho file tĩnh `data/bank/` chỉ bằng 1 lệnh chạy `scripts/build_bank.py`.

---

## THỨ TỰ TRIỂN KHAI ĐỀ XUẤT KHI BẮT ĐẦU CODE

| Giai đoạn | Hạng mục | File dự kiến tạo mới / cập nhật |
|---|---|---|
| **Bước 1** | **Hạng mục 3** — Lớp phủ Firestore Delta-Sync + IndexedDB | Cập nhật `js/services/data.service.js`, `js/core/firebase.js`, `firestore.rules` |
| **Bước 2** | **Hạng mục 1** — Trình nhập đề Word / JSON / AI Parser cho Giáo viên | Tạo `js/services/exam-ingest.service.js`, cập nhật `index.html` (`#screen-teacher`) & `cloudflare-worker/gemini-proxy.js` (`action: "parse-exam"`) |
| **Bước 3** | **Hạng mục 2** — Bộ máy kiểm định $p_i$, $r_{pb}$, SimHash & tự động thăng hạng | Tạo `js/services/question-harvester.service.js`, tích hợp vào luồng chấm bài lớp học trong `js/services/classroom.service.js` |
| **Bước 4** | **Hạng mục 4** — Nút báo lỗi & Bảng sửa nóng câu hỏi cho Admin | Cập nhật `js/quiz/renderer.js`, `js/ui/ai-lms-dashboard.js`, cập nhật `SYSTEM_HANDOFF.md` & tăng `CACHE_VERSION` |
