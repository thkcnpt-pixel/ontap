# SỔ TAY KIẾN TRÚC & BÀN GIAO HỆ THỐNG TOÀN DIỆN (`AI_HANDOFF_TRACKER.md`)

> **Ứng dụng PWA Ôn Tập Đa Môn & AI Chẩn Đoán Nhận Thức Dọc (ĐGNL / KHKT) — Dev by Thkc**  
> **Phiên bản kiến trúc hiện tại:** `v4.7.0` (`CACHE_VERSION = 'thkc-quiz-v4.7.0'`)  
> **Trang Web Sổ tay trực quan đi kèm:** Mở `system_handbook.html` trên trình duyệt để xem sơ đồ trực quan và bảng thống kê đọc trực tiếp từ ngân hàng câu hỏi.

---

## 1. NĂM QUY TẮC BẤT BIẾN (MỌI AI AGENT & KỸ SƯ PHẢI TUÂN THỦ NGAY KHI TIẾP NHẬN)

1. **Bản quyền & Chữ ký dự án**:
   - Mọi file mã nguồn (`.js`, `.css`, `.html`, `service-worker.js`) và tài liệu cấu hình đều thuộc dự án **Ứng dụng PWA Ôn Tập Đa Môn — Dev by Thkc**. Luôn giữ nguyên header comment và dòng chữ `Dev by Thkc`.

2. **Cấu trúc phân loại duy nhất: Môn → Chuyên đề → Mức độ (Đã loại bỏ Đề trường / Đề sở / Đề ngoài)**:
   - Hệ thống **đã xóa triệt để** khái niệm `truong` / `ngoai` / đề sở cũ.
   - Toàn bộ luồng chọn bài, thống kê tiến độ, AI chẩn đoán và giao đề giáo viên đều vận hành thống nhất trên 3 khóa:
     - `subjectId`: `'toan'` | `'vatly'` | `'tinhoc'` | `'tienganh'`
     - `topicId`: Mã chuyên đề viết hoa trong `data/taxonomy.json` (VD: `'HHKG'`, `'HHTD'`, `'NHTP'`, `'XSCD'`, `'XSDK'`...)
     - `levelId`: `'NB'` (Nhận biết) | `'TH'` (Thông hiểu) | `'VD'` (Vận dụng) | `'VDC'` (Vận dụng cao)
   - Mỗi câu hỏi có **ID riêng bất biến** suốt vòng đời dự án: `{MÔN}-{CHUYÊN_ĐỀ}-{MỨC}-{6_CHỮ_SỐ}` (ví dụ: `TOAN-HHKG-VD-001650`). Không bao giờ đổi hoặc tái sử dụng ID cũ.

3. **Quy tắc Schema JSON câu hỏi chuẩn Bộ GD&ĐT (`part` 1, 2, 3)**:
   - **Phần 1 — Trắc nghiệm 4 lựa chọn (`part: 1`, `type: "mcq"`)**:
     - `options`: Mảng 2–4 phần tử `{ "text": "...", "shuffle": true }`. Nếu phương án có dạng *"Cả A và B đều đúng"*, *"Tất cả đều sai"* thì đặt `"shuffle": false`.
     - `answer`: Số nguyên chỉ vị trí đáp án đúng tính từ `0` (`0` = A, `1` = B, `2` = C, `3` = D).
   - **Phần 2 — Trắc nghiệm Đúng / Sai 4 mệnh đề (`part: 2`, `type: "truefalse"`)**:
     - Gom cả 4 mệnh đề `a)`, `b)`, `c)`, `d)` vào **1 câu hỏi duy nhất**, phần `question` chứa dẫn nhập chung, kèm mảng `statements` gồm 4 phần tử:
       `statements: [{ "id": "a", "text": "...", "answer": true/false }, { "id": "b", ... }, { "id": "c", ... }, { "id": "d", ... }]`.
     - **Thang điểm lũy tiến chuẩn Bộ GD&ĐT**: Đúng 1 ý = `0.1đ`, Đúng 2 ý = `0.25đ`, Đúng 3 ý = `0.5đ`, Đúng cả 4 ý = `1.0đ`.
   - **Phần 3 — Trắc nghiệm Trả lời ngắn (`part: 3`, `type: "short"`)**:
     - `answer`: Mảng chuỗi đáp án hợp lệ (chấp nhận cả dấu phẩy và dấu chấm thập phân, ví dụ `["1,5", "1.5"]`). Không để mảng rỗng.

4. **Quy tắc Công thức KaTeX, Xuống dòng & Chống XSS**:
   - Chỉ dùng `$ ... $` (inline math) và `$$ ... $$` (block math). Tuyệt đối không dùng `\(...\)` hay `\[...\]`.
   - Trong file JSON, mọi dấu `\` của LaTeX **bắt buộc nhân đôi thành `\\`** (ví dụ: `"$\\frac{x+1}{x-1}$"`).
   - Ứng dụng render văn bản bằng `textContent` kết hợp KaTeX nên **tuyệt đối không nhúng thẻ HTML** (`<br>`, `<b>`, `<sub>`, `<sup>`) vào `question`, `options[].text`, `statements[].text`, `explanation`. Mọi đoạn xuống dòng hoặc khối code dùng `\n`.

5. **Quy tắc Tài nguyên Minh họa & Bộ nhớ đệm PWA**:
   - Hình minh họa `.png` đặt tại `assets/images/...` (681 ảnh), mô hình 3D GeoGebra `.ggb` đặt tại `assets/geogebra/...` (290 file).
   - Mỗi lần cập nhật JS/CSS/HTML hoặc dữ liệu JSON, **bắt buộc tăng `CACHE_VERSION`** trong `service-worker.js` (và cập nhật mã băm `v` trong `data/catalog.json` nếu sửa pack câu hỏi).

---

## 2. KIẾN TRÚC TỔNG THỂ & BẢN ĐỒ MÃ NGUỒN

```text
/home/antigravity/thkcnpt-pixel/ontap
├── index.html                        # SPA chính (Học sinh + Quản lý lớp LMS của Giáo viên)
├── teacher_studio.html               # Công cụ trộn mã đề & xuất đề in ấn A4 (PDF / Word .doc)
├── geogebra.html                     # Trình xem mô hình tương tác GeoGebra 2D/3D
├── system_handbook.html              # Trang Web Sổ tay Kiến trúc & Thống kê Ngân hàng Live
├── AI_HANDOFF_TRACKER.md             # Tài liệu bàn giao chi tiết bằng Markdown cho AI & Dev
├── service-worker.js                 # PWA Offline-first (Cache-First cho bank packs theo ?v=hash)
├── manifest.json                     # Cấu hình cài đặt PWA trên điện thoại / máy tính
├── firestore.rules                   # Quy tắc bảo mật Firebase Firestore (RBAC + Owner check)
├── CNAME                             # Tên miền tùy chỉnh GitHub Pages
├── cloudflare-worker/
│   └── gemini-proxy.js               # Worker giữ 1 Gemini API Key + Retry 429 + Cloudflare KV Cache
├── css/
│   ├── variables.css                 # Design tokens (màu sắc, khoảng cách, cỡ chữ, bo góc)
│   ├── base.css                      # Reset CSS & kiểu chữ nền tảng
│   ├── layout.css                    # Bố cục khung màn hình, header, container, lưới đáp ứng
│   └── components.css                # Toàn bộ thành phần UI (Wizard, thẻ câu hỏi, AI Radar, LMS)
├── data/
│   ├── taxonomy.json                 # Cây danh mục chuẩn: 4 Môn -> 23 Chuyên đề -> 4 Mức độ (~4.8 KB)
│   ├── catalog.json                  # Chỉ mục 91 pack: số câu (n), phân bố Phần 1/2/3 (p), hash (v) (~5.0 KB)
│   ├── ai-neural-weights.json        # Trọng số mạng MLP 2 tầng (12 -> 16 -> 6, 310 tham số)
│   ├── legacy-key-map.json           # Ánh xạ khóa cũ sang ID mới (chỉ nạp lười khi gặp bản ghi cũ)
│   └── bank/                         # 91 Micro-Packs (3.684 câu hỏi có ID cố định)
│       ├── toan/                     # 35 pack — 1.845 câu (9 chuyên đề)
│       ├── tinhoc/                   # 28 pack — 1.456 câu (7 chuyên đề)
│       ├── vatly/                    # 16 pack — 336 câu (4 chuyên đề)
│       └── tienganh/                 # 12 pack — 47 câu (3 chuyên đề)
├── assets/
│   ├── images/                       # 681 ảnh minh họa (.png) khớp 100% với trường "image"
│   └── geogebra/                     # 290 mô hình không gian 3D (.ggb) khớp 100% với trường "geogebra"
├── js/
│   ├── app.js                        # Điểm khởi chạy, điều phối đăng nhập & luồng Wizard 3 bước
│   ├── core/
│   │   ├── firebase.js               # Cấu hình Firebase project `thkc-project` & tên các Collection
│   │   ├── router.js                 # Điều hướng SPA giữa login / home / quiz / result / ai / lms
│   │   └── state.js                  # Kho trạng thái reactive (user, settings, selection, quiz, aiModel)
│   ├── quiz/
│   │   ├── controller.js             # Điều khiển làm bài, đồng hồ, theo dõi thời gian/câu & nộp bài
│   │   ├── grader.js                 # Chấm điểm Phần 1, Phần 2 (0.1/0.25/0.5/1.0), Phần 3
│   │   ├── renderer.js               # Dựng thẻ câu hỏi bằng DOM an toàn + KaTeX + nút mở 3D GeoGebra
│   │   └── shuffle.js                # Xáo trộn Fisher–Yates tôn trọng cờ `shuffle: false`
│   ├── services/
│   │   ├── data.service.js           # Nạp taxonomy/catalog tức thì + lazy-load từng pack câu hỏi
│   │   ├── knowledge-graph.service.js# Đồ thị tri thức 5 miền, IRT 3PL cố định, Time-Decay & Watchlist
│   │   ├── ai-diagnostic.service.js  # BKT + IRT, biểu đồ Radar, sinh đề AI lấp lỗ hổng & Gia sư AI
│   │   ├── classroom.service.js      # Tạo lớp (mã 6 ký tự), duyệt HS, giao đề mã 6 số & thống kê lớp
│   │   ├── exam-ingest.service.js    # Nhập đề riêng GV từ Word/JSON/Gemini AI Parser (1 doc/đề)
│   │   ├── question-harvester.service.js # Thu nhận câu hỏi chọn lọc (SimHash, p_i, r_pb) & Errata Console
│   │   ├── auth.service.js           # Đăng nhập / đăng xuất / theo dõi phiên Firebase Auth
│   │   ├── profile.service.js        # Đọc/ghi gộp `users/{uid}` (1 lượt đọc khi khởi động)
│   │   ├── history.service.js        # Lưu lịch sử bài thi & nhãn tiến độ `{subject}:{topic}:{level}`
│   │   ├── offline.service.js        # Hàng đợi localStorage tự đồng bộ khi có mạng trở lại
│   │   └── audit.service.js          # Ghi nhật ký đăng nhập kèm IP vào `login_logs`
│   └── ui/
│       ├── ai-lms-dashboard.js       # Giao diện Trung tâm AI của Học sinh & Bảng điều khiển Giáo viên
│       ├── settings-modal.js         # Hộp thoại cài đặt & khung tùy chỉnh nhanh ở Bước 3
│       ├── geogebra-modal.js         # Hộp thoại phóng to mô hình 3D ngay trong lúc xem lời giải
│       ├── smart-header.js           # Thanh tiêu đề tự ẩn/hiện thông minh khi cuộn làm bài
│       ├── accordion.js              # Đóng/mở mượt mà các khối nội dung
│       └── swipe.js                  # Cử chỉ vuốt trái/phải chuyển câu trên màn hình cảm ứng
└── scripts/
    ├── build_bank.py                 # Công cụ chuẩn hóa câu hỏi, cấp ID & xuất taxonomy/catalog/packs
    └── train_cognitive_ai.py         # Công cụ huấn luyện trọng số mạng nơ-ron chẩn đoán hành vi
```

---

## 3. CHI TIẾT DANH MỤC CHUYÊN ĐỀ (`data/taxonomy.json`)

| Môn học (`id` / `code`) | Mã chuyên đề (`topicId`) | Tên chuyên đề | Tổng câu |
|---|---|---|---:|
| **Toán học** (`toan` / `TOAN`) | `HSDH` | Hàm số & ứng dụng đạo hàm | 283 |
| | `NHTP` | Nguyên hàm – Tích phân | 290 |
| | `DEM` | Tổ hợp – Quy tắc đếm | 310 |
| | `XSCD` | Xác suất cổ điển | 146 |
| | `XSDK` | Xác suất có điều kiện & Bayes | 106 |
| | `UDTH` | Toán ứng dụng: QHTT, hệ BPT & đồ thị | 88 |
| | `DSTC` | Dãy số – Cấp số – Tài chính | 88 |
| | `HHTD` | Hình học tọa độ (Oxy, Oxyz) | 293 |
| | `HHKG` | Hình học không gian | 241 |
| **Vật lý** (`vatly` / `VATLY`) | `NHIET` | Vật lí nhiệt | 100 |
| | `KHI` | Khí lí tưởng | 72 |
| | `TUTRUONG` | Từ trường & cảm ứng điện từ | 88 |
| | `HATNHAN` | Vật lí hạt nhân | 76 |
| **Tin học** (`tinhoc` / `TINHOC`) | `AI` | Trí tuệ nhân tạo & Máy tính | 198 |
| | `MANG` | Mạng máy tính & Internet | 314 |
| | `DAODUC` | Đạo đức, pháp luật & văn hóa số | 91 |
| | `WEB` | Thiết kế web: HTML & CSS | 513 |
| | `CSDL` | Cơ sở dữ liệu & SQL | 102 |
| | `LAPTRINH` | Lập trình & Thuật toán | 137 |
| | `HUONGNGHIEP` | Hướng nghiệp & Ngành CNTT | 101 |
| **Tiếng Anh** (`tienganh` / `TIENGANH`) | `NGUPHAP` | Ngữ pháp | 23 |
| | `TUVUNG` | Từ vựng | 18 |
| | `DOCDIEN` | Đọc điền từ | 6 |

---

## 4. CƠ CHẾ CHẨN ĐOÁN NHẬN THỨC AI & HẠ TẦNG TỐI GIẢN

1. **Hồ sơ dọc `StudentProfile` (`aiModel.longitudinal` trong `users/{uid}`)**:
   - Lưu điểm năng lực tích lũy `theta` trong đoạn `[-3.0, +3.0]` cho từng vi chủ đề (`skill`) thuộc Đồ thị tri thức 5 miền (Đại số, Giải tích, Hình học, Thống kê – Xác suất, Tư duy Logic).
   - **IRT 3PL tham số chuẩn cố định**:
     - Phần I (MCQ): `c = 0.25`
     - Từng mệnh đề `a, b, c, d` của Phần II (Đúng/Sai): `c = 0.45`
     - Phần III (Trả lời ngắn): `c = 0.00` (luôn kẹp `P_i` trong `[1e-6, 1 - 1e-6]` để tránh lỗi chia 0).
   - **Time-Decay một chiều an toàn (`applySafeTimeDecay`)**: Chỉ nhân hệ số suy giảm khi `theta > 0`; nếu `theta <= 0` thì giữ nguyên `theta`, chỉ giảm `retentionFactor`.
   - **Trần thời gian câu hỏi**: Mọi câu hỏi đều bị kẹp tối đa `MAX_QUESTION_TIME_SEC = 300` giây khi tính chỉ số tốc độ (`pacing`) để chống sai lệch khi học sinh treo tab.

2. **Sổ theo dõi nhận thức (`Cognitive Watchlist`)**:
   - Đối chiếu liên tiếp qua nhiều đề thi để quản lý vòng đời trạng thái (`ACTIVE` → `ESCALATED` / `RESOLVED`, `VERIFY_NEEDED` → `VERIFIED` / `EXPOSED_GAP`) của 3 nhóm: lỗi ẩu (`slips`), đoán mò ăn may (`luckyGuesses`), và hổng kiến thức nền Lớp 10–11 (`prerequisites`).

3. **Proxy AI & Phân tách phạm vi Cache (`cloudflare-worker/gemini-proxy.js`)**:
   - Dùng **1 Google Gemini API Key duy nhất** trên Cloudflare Worker kèm cơ chế đợi ngắn và thử lại khi chạm ngưỡng giới hạn tốc độ (HTTP 429/503).
   - `env.AI_CACHE_KV` **chỉ** dùng để lưu chung lời giải thích câu sai (`explain:{qKey}:{wrongOption}`) cho toàn bộ học sinh.
   - Kết quả phân tích tiến trình cá nhân (`analyze-progress`) **không** lưu vào KV chung mà lưu theo `attemptId` trong bộ nhớ hồ sơ riêng của từng học sinh (kèm cờ `isFirstTest: true` cho bài làm đầu tiên).

---

## 5. QUY TRÌNH KIỂM THỬ & TRIỂN KHAI DÀNH CHO NGƯỜI TIẾP NHẬN

1. **Chạy thử cục bộ**:
   ```bash
   python3 -m http.server 8080
   ```
   Truy cập `http://localhost:8080/index.html`, `http://localhost:8080/teacher_studio.html` và `http://localhost:8080/system_handbook.html`.

2. **Kiểm tra cú pháp bắt buộc trước khi commit**:
   ```bash
   for f in js/*.js js/*/*.js service-worker.js cloudflare-worker/gemini-proxy.js; do
     node --check "$f" || exit 1
   done
   ```

3. **Liên kết trang Sổ tay**:
   - Màn hình Giáo viên trên `index.html` có nút mở trực tiếp `system_handbook.html` để giáo viên hướng dẫn, hội đồng chấm KHKT hoặc lập trình viên kế nhiệm tra cứu toàn bộ hệ thống bất cứ lúc nào.
