# HỒ SƠ KIẾN TRÚC & BÀN GIAO TOÀN DIỆN HỆ THỐNG (`SYSTEM_HANDOFF.md`)

> **Tên dự án:** Ứng dụng PWA Ôn Tập Đa Môn & AI Chẩn Đoán Nhận Thức Dọc (ĐGNL / KHKT)  
> **Bản quyền & Tác giả:** **Dev by Thkc** *(Bắt buộc giữ nguyên chữ ký này trong mọi file)*  
> **Phiên bản kiến trúc:** `v4.7.0` (`CACHE_VERSION = 'thkc-quiz-v4.7.0'`)  
> **Mục đích của tài liệu này:** Đây là tài liệu gốc (Master Handoff Specification) mô tả chi tiết **100% mã nguồn, cấu trúc dữ liệu, công thức toán học AI, luồng trạng thái, quy tắc cơ sở dữ liệu Firestore, cơ chế bộ nhớ đệm PWA và quy trình mở rộng**. Bất kỳ AI Agent (Claude, Gemini, GPT, Cursor...) hay lập trình viên nào đọc xong file này đều có thể bắt tay vào sửa lỗi, thêm tính năng hoặc nạp thêm đề ngay lập tức mà không cần hỏi lại ngữ cảnh.  
> **Giao diện Web đi kèm:** Mở [`system_handbook.html`](./system_handbook.html) trên trình duyệt để xem bản trực quan có bảng thống kê ngân hàng câu hỏi đọc trực tiếp theo thời gian thực.

---

## MỤC LỤC NHANH
1. [5 Quy tắc Bất biến (Cấm vi phạm)](#1-5-quy-tắc-bất-biến-cấm-vi-phạm)
2. [Sơ đồ Kiến trúc Tổng thể & Cây Thư mục](#2-sơ-đồ-kiến-trúc-tổng-thể--cây-thư-mục)
3. [Kiến trúc Ngân hàng Câu hỏi Phân mảnh (Micro-Packs) & Schema JSON](#3-kiến-trúc-ngân-hàng-câu-hỏi-phân-mảnh-micro-packs--schema-json)
4. [Bản đồ Chi tiết Từng File JavaScript & Hàm Xuất khẩu (API Reference)](#4-bản-đồ-chi-tiết-từng-file-javascript--hàm-xuất-khẩu-api-reference)
5. [Đặc tả Toán học Động cơ AI Chẩn đoán Nhận thức Dọc (IRT 3PL + BKT + KG)](#5-đặc-tả-toán-học-động-cơ-ai-chẩn-đoán-nhận-thức-dọc-irt-3pl--bkt--kg)
6. [Trình dựng Ma trận Đề thi Tùy chỉnh (Exam Blueprint Builder) & LMS](#6-trình-dựng-ma-trận-đề-thi-tùy-chỉnh-exam-blueprint-builder--lms)
7. [Cấu trúc Cơ sở dữ liệu Firebase Firestore & Bảo mật (`firestore.rules`)](#7-cấu-trúc-cơ-sở-dữ-liệu-firebase-firestore--bảo-mật-firestorerules)
8. [Cloudflare Worker Gemini Proxy & Phân tách Bộ nhớ đệm KV](#8-cloudflare-worker-gemini-proxy--phân-tách-bộ-nhớ-đệm-kv)
9. [Cơ chế PWA Offline-First & Chiến lược Cache (`service-worker.js`)](#9-cơ-chế-pwa-offline-first--chiến-lược-cache-service-workerjs)
10. [Cẩm nang Thao tác Chuẩn (Playbooks) cho AI & Kỹ sư Tiếp nhận](#10-cẩm-nang-thao-tác-chuẩn-playbooks-cho-ai--kỹ-sư-tiếp-nhận)

---

## 1. 5 QUY TẮC BẤT BIẾN (CẤM VI PHẠM)

1. **Giữ nguyên chữ ký `Dev by Thkc`**:
   - Tất cả các file `.js`, `.css`, `.html`, `service-worker.js`, `firestore.rules` phải giữ comment đầu trang và chân trang `Dev by Thkc`.
2. **Tuyệt đối KHÔNG dùng lại mô hình cũ (*Đề trường / Đề sở / Đề ngoài*)**:
   - Toàn bộ hệ thống đã loại bỏ hoàn toàn trường `source` (`truong`/`ngoai`).
   - Mọi truy vấn câu hỏi, tiến độ học sinh và ma trận đề giáo viên đều định danh bằng bộ 3 chuẩn:
     - `subjectId`: `'toan'` | `'vatly'` | `'tinhoc'` | `'tienganh'`
     - `topicId`: Mã chuyên đề viết hoa trong `data/taxonomy.json` (VD: `'HHKG'`, `'NHTP'`, `'WEB'`, `'HATNHAN'`)
     - `levelId`: `'NB'` | `'TH'` | `'VD'` | `'VDC'`
3. **ID Câu hỏi là Bất biến (Immutable Question ID)**:
   - Định dạng chuẩn: `{MÃ_MÔN}-{MÃ_CHUYÊN_ĐỀ}-{MỨC_ĐỘ}-{6_CHỮ_SỐ}` (ví dụ: `TOAN-HHKG-VD-001650`).
   - Khi sửa nội dung hoặc chuyển chuyên đề của một câu hỏi, **không bao giờ đổi `id` của câu đó** và không bao giờ cấp lại ID đã xóa cho câu mới (nhằm bảo toàn lịch sử `wrongIds`, `wrongQuestionBank` và `questionKeys` trong các đề đã giao).
4. **Chống XSS tuyệt đối & Chuẩn KaTeX**:
   - Nội dung câu hỏi được dựng bằng `textContent` kết hợp `renderMathInElement` của KaTeX.
   - **Cấm nhúng thẻ HTML** (`<br>`, `<b>`, `<i>`, `<sub>`, `<sup>`, `<div>`) vào `question`, `options[].text`, `statements[].text`, `explanation`. Xuống dòng bắt buộc dùng ký tự `\n`.
   - Công thức toán chỉ dùng `$ ... $` (inline) và `$$ ... $$` (block). Cấm dùng `\(...\)` hoặc `\[...\]`. Trong chuỗi JSON, mọi dấu gạch chéo ngược phải nhân đôi thành `\\` (ví dụ: `"$\\frac{a}{b}$"`).
5. **Đồng bộ Bộ nhớ đệm PWA sau mọi thay đổi**:
   - Bất kỳ lúc nào sửa đổi file `.html`, `.css`, `.js` hoặc dữ liệu trong `data/`, **bắt buộc tăng `CACHE_VERSION`** trong `service-worker.js` (ví dụ `thkc-quiz-v4.1.0` → `thkc-quiz-v4.1.1`). Nếu sửa file pack trong `data/bank/`, phải cập nhật lại trường `n`, `p` và mã băm `v` tương ứng trong `data/catalog.json`.

---

## 2. SƠ ĐỒ KIẾN TRÚC TỔNG THỂ & CÂY THƯ MỤC

Ứng dụng chạy hoàn toàn không máy chủ (Serverless Static PWA) trên GitHub Pages / Cloudflare Pages, kết nối trực tiếp tới **Firebase Auth + Firestore** (lưu hồ sơ & lớp học) và **Cloudflare Worker** (cầu nối bảo mật tới Google Gemini API).

```text
/home/antigravity/thkcnpt-pixel/ontap
├── index.html                        # Ứng dụng SPA chính (6 màn hình: Login, Home Wizard, Quiz, Result, AI Center, Teacher LMS)
├── teacher_studio.html               # Công cụ độc lập cho Giáo viên: chọn câu từ Ngân hàng / nhận đề từ Ma trận -> Trộn & In PDF / Word A4
├── geogebra.html                     # Trình nhúng tương tác mô hình Toán 2D/3D GeoGebra (?file=...&app=3d)
├── system_handbook.html              # Cổng thông tin Kiến trúc trực quan trên Web (đọc số liệu động từ catalog.json)
├── SYSTEM_HANDOFF.md                 # Hồ sơ kỹ thuật chi tiết toàn diện này (dành cho AI Agent & Kỹ sư)
├── AI_HANDOFF_TRACKER.md             # Bản tóm tắt nhanh các quy tắc cốt lõi cho AI
├── service-worker.js                 # Quản lý bộ nhớ đệm PWA Offline-first (v4.1.0)
├── manifest.json                     # Khai báo cài đặt ứng dụng PWA
├── firestore.rules                   # Quy tắc phân quyền bảo mật cơ sở dữ liệu Firestore
├── CNAME                             # Tên miền định danh khi triển khai GitHub Pages
├── cloudflare-worker/
│   └── gemini-proxy.js               # Proxy giữ 1 Gemini API Key + Retry 429/503 + Cloudflare KV Cache lời giải
├── css/
│   ├── variables.css                 # Biến thiết kế (màu sắc chủ đề tối, chữ, khoảng cách, độ bo góc)
│   ├── base.css                      # Reset mặc định & kiểu phần tử cơ bản
│   ├── layout.css                    # Khung trang, thanh topbar, lưới đáp ứng mobile/desktop
│   └── components.css                # Thành phần giao diện: Wizard, thẻ câu hỏi, Radar SVG, LMS, Ma trận đề
├── icons/
│   ├── icon-192.png                  # Biểu tượng PWA 192x192
│   ├── icon-512.png                  # Biểu tượng PWA 512x512
│   └── icon-maskable-512.png         # Biểu tượng thích ứng Android
├── data/
│   ├── taxonomy.json                 # Cây phân loại chuẩn: 4 Môn -> 23 Chuyên đề -> 4 Mức độ (~4.8 KB)
│   ├── catalog.json                  # Chỉ mục 91 pack: tổng câu (n), mảng phần [P1,P2,P3] (p), mã băm SHA-1 (v) (~5.0 KB)
│   ├── ai-neural-weights.json        # Trọng số mạng nơ-ron MLP 2 tầng (12 -> 16 -> 6, 310 tham số)
│   ├── legacy-key-map.json           # Bản đồ ánh xạ khóa cũ sang ID mới (chỉ tải lười khi gặp dữ liệu lịch sử cũ)
│   └── bank/                         # 91 Micro-Packs (tổng cộng 3.684 câu hỏi có ID cố định)
│       ├── toan/                     # 35 pack — 1.845 câu (9 chuyên đề)
│       ├── tinhoc/                   # 28 pack — 1.456 câu (7 chuyên đề)
│       ├── vatly/                    # 16 pack — 336 câu (4 chuyên đề)
│       └── tienganh/                 # 12 pack — 47 câu (3 chuyên đề)
├── assets/
│   ├── images/                       # 681 tệp ảnh minh họa (.png) — 0 tệp thừa
│   └── geogebra/                     # 290 tệp mô hình không gian 3D (.ggb) — 0 tệp thừa
├── js/
│   ├── app.js                        # Khởi động hệ thống, điều phối đăng nhập & Wizard chọn bài 3 bước
│   ├── core/
│   │   ├── firebase.js               # Khởi tạo Firebase SDK v9.23.0 (project: thkc-project)
│   │   ├── router.js                 # Điều hướng các <section data-screen="..."> không tải lại trang
│   │   └── state.js                  # Kho lưu trữ trạng thái tập trung + cơ chế đăng ký lắng nghe (pub/sub)
│   ├── quiz/
│   │   ├── controller.js             # Vòng đời làm bài, đồng hồ đếm ngược, đo thời gian từng câu & chấm nộp bài
│   │   ├── grader.js                 # Thuật toán chấm điểm chuẩn Bộ GD&ĐT cho cả 3 phần (MCQ, Đúng/Sai, Ngắn)
│   │   ├── renderer.js               # Sinh DOM câu hỏi chống XSS + render KaTeX + nút xem hình 3D GeoGebra
│   │   └── shuffle.js                # Xáo trộn câu hỏi & phương án (tôn trọng cờ khóa vị trí `shuffle: false`)
│   ├── services/
│   │   ├── data.service.js           # Đọc taxonomy/catalog tức thì + tải lười từng pack câu hỏi kèm ?v=hash
│   │   ├── knowledge-graph.service.js# Đồ thị tri thức 5 miền, IRT 3PL cố định, Time-Decay & Sổ theo dõi Watchlist
│   │   ├── ai-diagnostic.service.js  # BKT + IRT, biểu đồ Radar, sinh đề AI lấp lỗ hổng & Gia sư giải thích lỗi sai
│   │   ├── classroom.service.js      # Quản lý lớp học, duyệt học sinh, Trình rút trích Ma trận đề & thống kê lớp
│   │   ├── auth.service.js           # Đăng nhập / Đăng xuất / Theo dõi trạng thái Firebase Auth
│   │   ├── profile.service.js        # Gộp đọc/ghi `users/{uid}` trong đúng 1 lượt đọc Firestore khi mở app
│   │   ├── history.service.js        # Lưu lịch sử làm bài, tự dọn bản ghi >365 ngày & tính huy hiệu Đã làm/Điểm
│   │   ├── offline.service.js        # Hàng đợi localStorage khi mất mạng, tự đẩy lên Firestore khi có mạng
│   │   └── audit.service.js          # Ghi nhận thời gian, trình duyệt và địa chỉ IP vào `login_logs`
│   └── ui/
│       ├── ai-lms-dashboard.js       # Giao diện Trung tâm AI Học sinh + Quản lý Lớp & Trình dựng Ma trận của Giáo viên
│       ├── settings-modal.js         # Hộp thoại Cài đặt làm bài & khung tùy chỉnh nhanh ở Bước 3
│       ├── geogebra-modal.js         # Hộp thoại bật mô hình 3D GeoGebra trực tiếp trong màn làm bài/kết quả
│       ├── smart-header.js           # Thanh tiêu đề tự thu gọn khi cuộn xuống và hiện lại khi cuộn lên
│       ├── accordion.js              # Hiệu ứng đóng/mở khối nội dung
│       └── swipe.js                  # Cử chỉ vuốt ngang chuyển câu hỏi ở chế độ xem từng câu trên điện thoại
└── scripts/
    ├── build_bank.py                 # Script Python chuẩn hóa ngân hàng câu hỏi sang cấu trúc pack + catalog
    └── train_cognitive_ai.py         # Script Python thuần (stdlib) huấn luyện trọng số mạng nơ-ron chẩn đoán
```

---

## 3. KIẾN TRÚC NGÂN HÀNG CÂU HỎI PHÂN MẢNH (MICRO-PACKS) & SCHEMA JSON

### 3.1. Nguyên lý vận hành 0 độ trễ
- Thay vì bắt trình duyệt tải các file JSON nặng nhiều MB khi khởi động, toàn bộ 3.684 câu hỏi được chia thành **91 tệp pack nhỏ** (`data/bank/{subject}/{TOPIC}-{LEVEL}.json`, trung bình 15–85 KB/pack).
- Khi mở ứng dụng, trình duyệt chỉ tải `data/taxonomy.json` (4.8 KB) và `data/catalog.json` (5.0 KB). Nhờ `catalog.json` chứa sẵn tổng câu `n` và mảng phân bố 3 phần `p: [p1, p2, p3]` của từng pack, mọi con số thống kê trên màn hình Học sinh lẫn bảng kiểm tra tồn kho Ma trận của Giáo viên đều tính toán trong **< 1 ms mà không cần tải bất kỳ câu hỏi nào**.

### 3.2. Cấu trúc `data/taxonomy.json`
```json
{
  "version": 1,
  "levels": [
    { "id": "NB", "name": "Nhận biết" },
    { "id": "TH", "name": "Thông hiểu" },
    { "id": "VD", "name": "Vận dụng" },
    { "id": "VDC", "name": "Vận dụng cao" }
  ],
  "subjects": [
    {
      "id": "toan",
      "name": "Toán học",
      "icon": "📐",
      "code": "TOAN",
      "topics": [
        { "id": "HHKG", "name": "Hình học không gian", "icon": "🧊", "desc": "Góc, khoảng cách, thể tích..." }
      ]
    }
  ]
}
```

### 3.3. Cấu trúc `data/catalog.json`
```json
{
  "version": 1,
  "levelSource": "heuristic-v1",
  "total": 3684,
  "packs": {
    "TOAN-HHKG-VD": { "n": 74, "p": [51, 12, 11], "v": "9c3f1a2b" }
  }
}
```
- `n`: Tổng số câu trong pack.
- `p`: `[số_câu_Phần_1, số_câu_Phần_2, số_câu_Phần_3]`.
- `v`: 8 ký tự đầu của mã băm SHA-1 nội dung file pack (dùng làm query string `?v=9c3f1a2b` để định danh cache bất biến).

### 3.4. Schema chuẩn của 3 dạng câu hỏi trong `data/bank/{môn}/{TOPIC}-{LEVEL}.json`
```json
{
  "packId": "TOAN-HHKG-VD",
  "subject": "toan",
  "topic": "HHKG",
  "level": "VD",
  "questions": [
    {
      "id": "TOAN-HHKG-VD-001650",
      "part": 1,
      "type": "mcq",
      "question": "Nội dung câu hỏi Phần I, công thức $x^2 + 1$...",
      "image": "assets/images/toan/ngoai/tong-hop/chuong-6/bai_01/cau_01.png",
      "geogebra": { "file": "assets/geogebra/toan/ngoai/chuong-2/bai_01/cau_01.ggb", "app": "3d", "title": "Mô hình 3D" },
      "options": [
        { "text": "$A$", "shuffle": true },
        { "text": "$B$", "shuffle": true },
        { "text": "$C$", "shuffle": true },
        { "text": "Cả A và B đều đúng", "shuffle": false }
      ],
      "answer": 0,
      "explanation": "Lời giải chi tiết...",
      "skill": "hkg_goc_kc"
    },
    {
      "id": "TOAN-HHKG-VD-001651",
      "part": 2,
      "type": "truefalse",
      "question": "Dẫn nhập chung cho câu Đúng/Sai...",
      "statements": [
        { "id": "a", "text": "Mệnh đề a", "answer": true },
        { "id": "b", "text": "Mệnh đề b", "answer": false },
        { "id": "c", "text": "Mệnh đề c", "answer": true },
        { "id": "d", "text": "Mệnh đề d", "answer": false }
      ],
      "explanation": "Giải thích chung cả 4 ý a, b, c, d...",
      "skill": "hkg_goc_kc"
    },
    {
      "id": "TOAN-HHKG-VD-001652",
      "part": 3,
      "type": "short",
      "question": "Câu hỏi trả lời ngắn (điền số)...",
      "answer": ["1,5", "1.5"],
      "explanation": "Lời giải...",
      "skill": "hkg_thetich"
    }
  ]
}
```

---

## 4. BẢN ĐỒ CHI TIẾT TỪNG FILE JAVASCRIPT & HÀM XUẤT KHẨU (API REFERENCE)

| Module | Các hàm / hằng xuất khẩu chính | Chức năng & Lưu ý kỹ thuật |
|---|---|---|
| `js/core/state.js` | `QUIZ_PARTS`, `DEFAULT_SETTINGS`, `createEmptyQuiz()`, `getState(k)`, `setState(k,v)`, `patchState(k,p)`, `subscribe(k,fn)`, `resetSession()` | Quản lý toàn bộ trạng thái phiên làm việc. `selection` giữ `{ wizardStep, subjectId, topicId, topicName, levelId, levelName, parts }`. |
| `js/core/router.js` | `initRouter()`, `onScreen(name, hooks)`, `navigate(name, opts)`, `setAccessControl(fn)`, `currentScreen()` | Chuyển đổi hiển thị giữa 6 màn hình (`login`, `home`, `quiz`, `result`, `ai-dashboard`, `teacher`) kết hợp History API. |
| `js/core/firebase.js` | `app`, `auth`, `db`, `authReady`, `ADMIN_EMAIL`, `COLLECTIONS` | Cấu hình Firebase. **Chú ý:** Cố ý không bật `enableIndexedDbPersistence` của Firestore để lệnh ghi khi mất mạng báo lỗi ngay và chuyển sang `offline.service.js`. |
| `js/services/data.service.js` | `loadSubjects()`, `getSubjectById(id)`, `getLevels()`, `getLevelName(id)`, `loadTopics(subjectId)`, `loadQuestions(subjectId, opts)`, `loadQuestionsByKeys(keys)`, `getQuestionBreakdown(subjectId, scope)`, `countQuestions(subjectId, scope)`, `getBlueprintInventory(subjectId, cell)`, `filterQuestionsByParts(qs, parts)` | Cổng dữ liệu duy nhất. Tự động chuẩn hóa mọi câu hỏi qua `normalizeQuestion` (gán `q.key = q.id`, `q.topicId`, `q.levelId`, `q.skill`). Nếu `loadQuestionsByKeys` gặp khóa kiểu cũ có dấu `:`, tự động nạp `legacy-key-map.json` để dịch sang ID mới. |
| `js/services/knowledge-graph.service.js` | `KNOWLEDGE_GRAPH`, `FIXED_IRT_3PL_PARAMS`, `clampTheta()`, `applySafeTimeDecay()`, `computeIrt3plProbability()`, `updateThetaIrt3pl()`, `mapQuestionToGraphTopic(q)`, `updateKnowledgeGraphFromQuiz()`, `runDeepCognitiveEvaluation()` | Trái tim AI ĐGNL: Đồ thị 5 miền Toán THPT (kèm `prereqName` Lớp 10–11), cập nhật `theta` theo IRT 3PL, quản lý Sổ theo dõi nhận thức (`Watchlist`) và gọi Gemini phân tích sự tiến bộ dọc theo thời gian. |
| `js/services/ai-diagnostic.service.js` | `SUBJECT_SKILL_AXES`, `hydrateAiModel()`, `inferCognitiveLevel(q)`, `inferSkillAxisId(q)`, `updateAiModelAfterQuiz()`, `generateAdaptiveRemedialQuiz()`, `explainMistakeWithAi()` | Kết hợp BKT + IRT 3PL sau mỗi lần nộp bài, rút trích đề khắc phục cá nhân hóa (50% câu từng sai + 50% câu thuộc vùng phát triển gần ZPD ở chuyên đề yếu nhất) và giải thích câu sai. |
| `js/services/classroom.service.js` | `createClassroom()`, `fetchTeacherClasses()`, `requestJoinClassByCode()`, `reviewClassMember()`, `buildExamDraftFromBlueprint()`, `swapDraftQuestion()`, `createOnlineAssignment()`, `findAssignmentByCode()`, `loadQuestionsForAssignment()`, `submitAssignmentResult()`, `fetchSubmissionsAndAnalyzeClass()` | Toàn bộ nghiệp vụ LMS: tạo lớp mã 6 ký tự, duyệt học sinh, rút trích bản nháp từ Ma trận đa dòng, đổi từng câu lẻ, cấp Mã đề 6 số và phân nhóm học sinh cả lớp sau thi. |
| `js/services/exam-ingest.service.js` | `sanitizeQuestionText()`, `suggestQuestionTags()`, `parseWordTextToQuestions()`, `parseExamTextWithGemini()`, `saveTeacherCustomExam()`, `loadCustomTeacherExamQuestions()`, `fetchMyCustomTeacherExams()` | Trình nhập đề riêng cho Giáo viên từ Word/Google Docs (Offline Regex hoặc Gemini AI Parser), tự động gán nhãn chuyên đề/mức độ và lưu trọn đề vào 1 document `teacher_exams/{examId}` (1 lượt đọc). |
| `js/services/question-harvester.service.js` | `computeTextSimilarity()`, `computeSimHashHex()`, `computeItemPsychometrics()`, `stageCandidateQuestionsFromTeacherExam()`, `evaluateAndHarvestExamCandidates()`, `manuallyPromoteOrRejectCandidate()`, `submitQuestionErrataReport()`, `applyHotfixFromErrataReport()` | Bộ máy thu nhận câu hỏi có chọn lọc 2 giai đoạn (SimHash/Jaccard chống trùng >80% + kiểm định $p_i$, $r_{pb} \ge 0.25$ sau $\ge 10$ bài nộp để thăng hạng lên Lớp phủ `question_packs_overlay`) & hệ thống báo lỗi/sửa nóng câu hỏi. |
| `js/services/profile.service.js` | `loadUserProfile()`, `saveSettings()`, `switchUserRoleMode()`, `touchLastLogin()` | Đọc trọn gói `users/{uid}` (gồm `settings`, `role`, `progressSummary`, `aiModel`) chỉ bằng **1 lượt đọc Firestore** khi đăng nhập. |
| `js/services/history.service.js` | `saveQuizResult()`, `fetchRecentHistory()`, `buildProgressKey()`, `getAttemptStatus()`, `syncUserProgress()`, `scheduleAutoClean()` | Lưu lịch sử làm bài vào `users/{uid}/history/{id}` và cập nhật bản tóm tắt điểm mới nhất `progressSummary` theo khóa `{subjectId}:{topicId|*}:{levelId|*}`. |
| `js/quiz/grader.js` | `gradeQuestion(q, userAns)`, `gradeQuiz(questions, answers)` | Chấm điểm chính xác từng dạng: Phần I (`1.0đ`/câu đúng), Phần II (đúng 1/2/3/4 ý được `0.1 / 0.25 / 0.5 / 1.0đ`), Phần III (so khớp chuỗi số chuẩn hóa dấu `,` và `.`). Quy đổi tổng điểm về thang 10. |
| `js/quiz/controller.js` | `initQuizController()`, `startQuiz(params)`, `requestSubmitQuiz()`, `retryWrongQuestions()`, `retryAllQuestions()` | Điều khiển phiên thi, đếm số lần rời tab (`visibilitychange`), đo thời gian dừng lại ở từng câu hỏi (`timePerQuestion`) và tự động kích hoạt huấn luyện AI + nộp bài LMS khi kết thúc. |
| `js/ui/ai-lms-dashboard.js` | `initAiLmsDashboard()`, `syncRoleModeUI()`, `renderStudentAiDashboard()`, `renderTeacherLmsScreen()` | Điều khiển toàn bộ giao diện AI của Học sinh (Radar SVG 6 trục, Đồ thị tri thức, Watchlist, Gia sư Gemini) và Trung tâm Giáo viên (Duyệt lớp, Trình dựng Ma trận đề thi đa dòng, Xuất CSV KHKT). |

---

## 5. ĐẶC TẢ TOÁN HỌC ĐỘNG CƠ AI CHẨN ĐOÁN NHẬN THỨC DỌC (IRT 3PL + BKT + KG)

1. **Công thức xác suất trả lời đúng IRT 3PL cố định (`computeIrt3plProbability`)**:
   $$P_i(\theta) = c_i + \frac{1 - c_i}{1 + e^{-a_i(\theta - b_i)}}$$
   - Tham số $(a_i, b_i, c_i)$ được gán cố định theo định dạng câu hỏi và mức độ (`NB`, `TH`, `VD`, `VDC`) trong `FIXED_IRT_3PL_PARAMS` (không tự ước lượng từ đám đông quy mô nhỏ để tránh nhiễu):
     - **Phần I (MCQ 4 lựa chọn):** $c_i = 0.25$
     - **Từng mệnh đề `a, b, c, d` của Phần II (Đúng/Sai):** $c_i = 0.45$ (chống cộng điểm ảo khi học sinh đoán bừa Đúng/Sai 50-50)
     - **Phần III (Trả lời ngắn):** $c_i = 0.00$ (trong mã nguồn luôn kẹp $P_i \in [10^{-6}, 1 - 10^{-6}]$ để không bao giờ chia cho 0).
   - Cập nhật cộng dồn $\theta \in [-3.0, +3.0]$ theo đạo hàm hợp lý (`updateThetaIrt3pl`) với tốc độ học giảm dần nhẹ khi số câu tích lũy tăng, đảm bảo hội tụ mượt qua nhiều đề.

2. **Công thức Suy giảm Trí nhớ Một chiều An toàn (`applySafeTimeDecay`)**:
   - Gọi $\Delta t$ là số ngày kể từ lần ôn gần nhất, hệ số lưu giữ $R = e^{-\lambda \Delta t}$ ($\lambda = 0.018$/ngày).
   - **Nếu $\theta > 0$:** $\theta_{\text{mới}} = \theta \cdot R$ (lâu không ôn thì độ thành thạo cao giảm dần về mức trung bình 0).
   - **Nếu $\theta \le 0$:** **Giữ nguyên $\theta_{\text{mới}} = \theta$**, chỉ giảm `retentionFactor = R` (tuyệt đối không nhân $R$ vào số âm để tránh nghịch lý học sinh đang mất gốc bỏ học lâu ngày lại được kéo điểm tăng lên 0).

3. **5 Trục Phẩm chất Làm bài ĐGNL & Trần thời gian**:
   - Lưu trung bình trượt hàm mũ (EMA) của 5 chỉ số: `accuracy` (Độ chính xác), `carefulness` (Độ cẩn thận — không sai câu dễ ở vùng đã vững), `consistency` (Độ ổn định phong độ), `pacing` (Quản trị tốc độ — mỗi câu bị chặn trần `MAX_QUESTION_TIME_SEC = 300` giây để tránh treo máy làm hỏng thống kê), và `resilience` (Bản lĩnh giải quyết câu VD/VDC).

4. **Sổ theo dõi nhận thức xuyên suốt các bài (`Cognitive Watchlist`)**:
   - `slips` (`CARELESS_SLIP`): Sai câu NB/TH rất nhanh ở chuyên đề có $\theta$ cao. Nếu bài sau làm sạch lỗi → chuyển sang `RESOLVED`; nếu tái phạm → nâng cảnh báo lên `ESCALATED`.
   - `luckyGuesses` (`LUCKY_GUESS`): Khoanh đúng câu VD/VDC trong vài giây khi $\theta$ thấp → gắn nhãn `VERIFY_NEEDED` để bài sau kiểm chứng lại (`VERIFIED` hoặc `EXPOSED_GAP`).
   - `prerequisites` (`PREREQ_GAP`): Khi $\theta < -0.45$, tự động tra ngược `prereqName` (kiến thức gốc Lớp 10–11 trong `KNOWLEDGE_GRAPH`) để chỉ rõ cần ôn lại bài nền nào.

---

## 6. TRÌNH DỰNG MA TRẬN ĐỀ THI TÙY CHỈNH (EXAM BLUEPRINT BUILDER) & LMS

Nằm tại màn hình Giáo viên (`#screen-teacher` trong `index.html`, điều khiển bởi `js/ui/ai-lms-dashboard.js` và `js/services/classroom.service.js`):

1. **4 Mẫu cấu trúc 1 chạm (`data-blueprint-preset`)**:
   - `thpt_toan`: Chuẩn THPT 2025 môn Toán — 12 câu Phần I, 4 câu Phần II, 6 câu Phần III (22 câu · 90 phút · thang 10đ).
   - `thpt_khtn`: Chuẩn THPT 2025 Lý / Tin — 18 câu Phần I, 4 câu Phần II, 6 câu Phần III (28 câu · 50 phút).
   - `kt_45p`: Kiểm tra 45 phút (12 - 2 - 4).
   - `kt_15p`: Kiểm tra 15 phút chuyên đề (8 - 1 - 1).
2. **Bảng Ma trận Đa dòng**:
   - Giáo viên thêm/xóa không giới hạn dòng; mỗi dòng chọn **Chuyên đề** (hoặc *Tất cả chuyên đề*) + **Dạng phần (Phần I / II / III)** + số lượng câu ở **4 mức `NB`, `TH`, `VD`, `VDC`**.
   - Hàm `getBlueprintInventory()` kiểm tra tồn kho tức thì từ `catalog.json` và tô cảnh báo đỏ ngay trên ô nhập nếu vượt quá số câu hiện có trong ngân hàng, kèm tùy chọn *"Tự bù từ mức độ liền kề nếu thiếu"*.
3. **Xem trước, Đổi câu lẻ, Ghim câu & Liên thông `Teacher Studio`**:
   - Nút **`🎲 Sinh & Xem Trước Bộ Câu Hỏi`** gọi `buildExamDraftFromBlueprint()` rút trích danh sách câu hỏi thực tế. Giáo viên có thể bấm **`📍 Ghim`** để giữ cố định câu tâm đắc hoặc **`🔄 Đổi câu`** (`swapDraftQuestion()`) để thay đúng 1 câu khác cùng ô ma trận mà không ảnh hưởng các câu còn lại.
   - Nút **`🚀 Phát Hành Đề Online`**: Lưu mảng `questionKeys` và `blueprintRows` lên `assignments/{examId}`, cấp **Mã đề 6 chữ số** cho học sinh nhập làm bài trực tuyến.
   - Nút **`🖨️ Đẩy Đề Sang Teacher Studio`**: Đóng gói bộ câu hỏi sang `localStorage['thkc_studio_blueprint_handoff']` và mở `teacher_studio.html?from=blueprint`, tự động đưa toàn bộ câu hỏi vào Giỏ đề để trộn mã đề và xuất tệp **PDF / Word (`.doc`) chuẩn khổ A4**.

---

## 7. CẤU TRÚC CƠ SỞ DỮ LIỆU FIREBASE FIRESTORE & BẢO MẬT (`firestore.rules`)

Dự án tối ưu triệt để cho gói miễn phí Firebase Spark (giới hạn 50.000 lượt đọc/ngày):
- **`users/{uid}`**: Lưu gộp `{ email, displayName, role, settings, progressSummary, aiModel, lastLoginAt }`. Chỉ chủ tài khoản (`request.auth.uid == uid`) được đọc/ghi.
  - **`users/{uid}/history/{historyId}`**: Lưu từng lần nộp bài `{ subjectId, subjectName, topicId, levelId, assignmentId, score, correct, wrong, unanswered, total, durationSec, wrongIds, createdAt }`.
- **`classes/{classId}`**: Lưu `{ id, code, name, subjectId, teacherId, teacherName, requireApproval, membersMap }`. Trong đó `membersMap[studentUid]` mang trạng thái `'pending'` → giáo viên duyệt thành `'approved'` hoặc `'rejected'`.
- **`assignments/{examId}`**: Lưu `{ id, code, title, subjectId, blueprintRows, classId, teacherId, durationMin, questionKeys, questionCount, requireApproval, status }`. Chỉ lưu danh sách mã định danh `questionKeys` (vài trăm byte), không lưu lặp lại văn bản câu hỏi.
  - **`assignments/{examId}/submissions/{studentUid}`**: Bài nộp của học sinh cho đề thi đó; chỉ học sinh nộp bài, giáo viên ra đề và Admin mới có quyền đọc.
- **`login_logs/{logId}`**: Nhật ký kiểm toán chỉ cho phép tạo mới (`create`) bởi người vừa đăng nhập và chỉ Admin (`thkcnpt@gmail.com`) được đọc; cấm tuyệt đối `update` và `delete`.

---

## 8. CLOUDFLARE WORKER GEMINI PROXY & PHÂN TÁCH BỘ NHỚ ĐỆM KV

File `cloudflare-worker/gemini-proxy.js` sử dụng mô hình `gemini-2.5-flash` với biến môi trường `env.GEMINI_API_KEY` duy nhất:
- **Cơ chế chống nghẽn đơn giản:** Nếu chạm giới hạn 15 RPM của gói miễn phí (HTTP 429 hoặc 503), Worker tự đợi `3.2s` rồi `6.0s` để thử lại trước khi trả kết quả.
- **Tách bạch nghiêm ngặt 2 luồng dữ liệu AI:**
  1. `action === "explain-question"`: Dùng Cloudflare KV (`env.AI_CACHE_KV`) với khóa `explain:{qKey}:{wrongOption}` (TTL 90 ngày) để nếu 1 học sinh hỏi lời giải câu sai thì cả lớp/trường xem lại tức thì mà không tốn lượt gọi API thứ hai.
  2. `action === "analyze-progress"`: Đánh giá tiến trình cá nhân hóa (`previous_summary` + `current_test_diff`, có cờ `isFirstTest: true` cho bài đầu tiên) **tuyệt đối không lưu vào KV chung**, mà lưu riêng theo `attemptId` trong hồ sơ cục bộ của chính học sinh đó.

---

## 9. CƠ CHẾ PWA OFFLINE-FIRST & CHIẾN LƯỢC CACHE (`service-worker.js`)

1. **Khi cài đặt (`install`):** Chỉ tải trước (precache) khung giao diện tĩnh (`index.html`, `teacher_studio.html`, `geogebra.html`, `system_handbook.html`, CSS, JS, icons) cùng 3 file dữ liệu siêu nhẹ (`taxonomy.json`, `catalog.json`, `ai-neural-weights.json`).
2. **Khi truy xuất Pack ngân hàng (`data/bank/*.json?v=hash`):** Áp dụng chiến lược **`bankPackCacheFirst`** — hễ khớp URL kèm mã băm `?v=...` là trả về tức thì từ `STATIC_CACHE` (< 5 ms, chạy hoàn toàn offline). Khi pack được cập nhật câu hỏi mới, mã băm `v` trong `catalog.json` thay đổi nên trình duyệt tự tải bản mới.
3. **Khi truy xuất Danh mục (`taxonomy.json`, `catalog.json`):** Áp dụng **`networkFirstData`** — ưu tiên lấy danh mục mới nhất khi có mạng, tự động rơi về bản lưu trong cache khi mất mạng.

---

## 10. CẨM NANG THAO TÁC CHUẨN (PLAYBOOKS) CHO AI & KỸ SƯ TIẾP NHẬN

### 10.1. Chạy máy chủ phát triển & Kiểm tra toàn vẹn
```bash
# Chạy máy chủ HTTP tại thư mục gốc dự án:
python3 -m http.server 8080

# Kiểm tra cú pháp toàn bộ các tệp JavaScript & Service Worker (bắt buộc PASS 100%):
for f in js/*.js js/*/*.js service-worker.js cloudflare-worker/gemini-proxy.js; do
  node --check "$f" || exit 1
done
```

### 10.2. Quy trình thêm câu hỏi mới hoặc chuyên đề mới vào Ngân hàng
1. **Nếu thêm chuyên đề mới:** Khai báo thêm `{ "id": "MA_MOI", "name": "Tên chuyên đề", "icon": "📘", "desc": "..." }` vào môn tương ứng trong `data/taxonomy.json`, đồng thời bổ sung ánh xạ trục kỹ năng trong `TOPIC_TO_AXIS` (`js/services/ai-diagnostic.service.js`).
2. **Thêm câu hỏi vào Pack:** Mở (hoặc tạo mới) file `data/bank/{môn}/{TOPIC}-{LEVEL}.json`, thêm câu hỏi tuân thủ đúng Schema ở Mục 3.4 với `id` tăng dần không trùng lặp.
3. **Cập nhật chỉ mục `data/catalog.json`:** Cập nhật tổng câu `n`, phân bố `[p1, p2, p3]` và tính lại 8 ký tự đầu mã băm SHA-1 của file pack gán vào trường `v`, đồng thời cộng lại `total`.
4. **Tăng phiên bản PWA:** Đổi `CACHE_VERSION` trong `service-worker.js` sang số mới để mọi thiết bị học sinh nhận bản cập nhật ngay lập tức.
