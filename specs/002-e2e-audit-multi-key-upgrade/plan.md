# Implementation Plan: E2E Audit Remediation & Dual-Key AI Proxy Upgrade

**Branch**: `002-e2e-audit-multi-key-upgrade` | **Date**: 2026-12-07 | **Spec**: [spec.md](file:///c:/Users/54rrr/Documents/GitHub/ontap/specs/002-e2e-audit-multi-key-upgrade/spec.md)  
**Input**: Feature specification from `/specs/002-e2e-audit-multi-key-upgrade/spec.md` & E2E Audit Report (`walkthrough.md`).

---

## Summary

Bản nâng cấp giải quyết triệt để **toàn bộ 13 lỗi & điểm nghẽn (2 lỗi P0, 4 lỗi P1, 7 lỗi P2)** phát hiện trong đợt Kiểm toán E2E trên `https://onluyendevbythkc.click`, đồng thời nâng cấp `cloudflare-worker/gemini-proxy.js` lên kiến trúc **Dual-Key Pool (`GEMINI_API_KEY` + `GEMINI_API_KEY_2`)** có cân bằng tải xoay vòng (Round-Robin) và tự động chuyển đổi dự phòng (Zero-Downtime Failover) khi một khóa gặp lỗi `401/403/429/503`.

---

## Technical Context

- **Language/Version**: Vanilla JavaScript (ES2022+ ES Modules, 0 bundler), HTML5, CSS3 Custom Properties, Cloudflare Workers Runtime (`compatibility_date: 2026-12-02`), Node.js $\ge 22$ (QA test runner).
- **Primary Dependencies**: Firebase Modular SDK v9.23.0 (CDN), KaTeX 0.16.11 (CDN), Cloudflare Workers KV (`AI_CACHE_KV`) & Edge Cache (`caches.default`), Google Gemini REST API (`v1beta`).
- **Storage**: Cloud Firestore (`thkc-project`), Cloudflare KV (`AI_CACHE_KV`), Browser `localStorage` / `CacheStorage` (Offline-first PWA).
- **Testing**: `node scripts/qa-check.mjs` (Static + Schema + Functional Regression Suite, mở rộng thêm các test case chống hồi quy cho toàn bộ lỗi vừa bắt được).
- **Target Platform**: Static Web PWA (`https://onluyendevbythkc.click` trên GitHub Pages) + Cloudflare Workers Edge (`thkc-gemini-proxy`).
- **Project Type**: Serverless Offline-First Educational Web Application + Edge AI Proxy.
- **Performance Goals**: Cold load $< 800\text{ms}$; AI Cache Hit $< 60\text{ms}$ (`HIT-EDGE`); AI Failover sang Key #2 ngay trong cùng 1 request ($< 200\text{ms}$ overhead khi Key #1 lỗi); $2\times$ hạn mức RPM Gemini Free Tier.
- **Constraints**: Tuyệt đối không hardcode/lộ API keys trong mã nguồn hoặc log; giữ nguyênKV binding ID `e3a00a37b0c147d9942b779766b15184`; không làm gãy cấu trúc `firestore.rules` hay ngân hàng câu hỏi `data/bank/*`; bắt buộc bump `CACHE_VERSION` trong `service-worker.js`.
- **Scale/Scope**: Chịu tải quy mô trường học ($30\text{–}90$ HS cùng phòng Wi-Fi / $10.000$ người dùng); phạm vi sửa đổi phẫu thuật (surgical edits) trên **9 file** hiện hữu.

---

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-verified after Phase 1 design.*

| Principle / Gate | Status | Compliance Verification |
| :--- | :---: | :--- |
| **I. Brand Attribution & Zero-Regression Compatibility** | ✅ PASS | Giữ nguyên chữ ký `Dev by Thkc`, mô hình 3-tuple (`subjectId`, `topicId`, `levelId`), định dạng ID câu hỏi, mọi DOM IDs/hooks và bản in A4. |
| **II. Unified Multi-Page Design System & Dual-Theme Parity** | ✅ PASS | Không thêm màu hardcode; tái sử dụng hoàn toàn biến CSS trong `css/variables.css` và cấu trúc UI hiện có cho cả Dark/Light mode. |
| **III. Strict XSS Protection & KaTeX Math Safety** | ✅ PASS | Toàn bộ nội dung câu hỏi/phương án tiếp tục render qua `textContent` + `sanitizeQuestionText` + KaTeX `$...$`. |
| **IV. Offline-First PWA & Cache Synchronization** | ✅ PASS | Nâng `CACHE_VERSION` trong `service-worker.js` từ `thkc-quiz-v5.7.0` lên `thkc-quiz-v5.8.0` để ép cập nhật đồng bộ toàn bộ client. |
| **V. Accessibility, Responsive Ergonomics & Performance** | ✅ PASS | Khôi phục `data-index="0..3"` và `aria-checked` chuẩn cho radio options Phần I ở đề riêng; không phát sinh tràn ngang trên mobile 375px. |

---

## Project Structure

### Documentation (this feature)

```text
specs/002-e2e-audit-multi-key-upgrade/
├── spec.md                              # Đặc tả yêu cầu nâng cấp & tiêu chí nghiệm thu
├── plan.md                              # Bản kế hoạch kỹ thuật chi tiết này
├── research.md                          # Quyết định kiến trúc Phase 0
├── data-model.md                        # Chuẩn hóa dữ liệu & thứ tự xóa Firestore Phase 1
├── quickstart.md                        # Hướng dẫn nạp 2 API keys & chạy kiểm chứng
└── contracts/
    └── gemini-proxy-contract.md         # Hợp đồng giao tiếp Worker Dual-Key Pool
```

### Source Code (9 files phẫu thuật, không tạo file thừa)

```text
cloudflare-worker/
└── gemini-proxy.js                      # [P0] Nâng cấp Dual-Key Pool (Round-Robin + Cooldown Failover 2 keys)

js/
├── app.js                               # [P1/P2] Render guard cho Lịch sử gần đây + reset sạch input/tab khi đăng xuất
├── quiz/
│   └── renderer.js                      # [P0] Phòng thủ `optIndex = Number.isInteger(opt?.index) ? opt.index : pos`
├── services/
│   ├── exam-ingest.service.js           # [P0/P1] Gắn `index` chuẩn cho options đề riêng + sửa `parseAnswerTableSection` đọc cùng dòng `Phần I: 1A 2B`
│   ├── classroom.service.js             # [P2] Cascade xóa sub-collection `submissions/*` trước khi xóa `assignments/{id}`
│   └── ai-diagnostic.service.js         # [P2] Sửa lỗi thừa dấu chấm `..` ở chẩn đoán cục bộ
└── ui/
    ├── teacher-lms-view.js              # [P1/P2] Xóa `missingAnswer` khi sửa tay câu hỏi; đồng bộ rõ `answerVisibility`; sửa nút `Xem thống kê AI` & toast công bố điểm
    ├── ai-lms-dashboard.js              # [P1/P2] Render guard chống lặp thẻ đề Lớp học; cập nhật ngay nút Hủy quyền GV; điền `displayName` chuẩn
    └── student-ai-view.js               # [P2] Đồng bộ số câu `Sinh Đề AI Lấp Lỗ Hổng` khớp nhãn UI (12 câu hoặc nhãn động)

service-worker.js                        # [PWA Gate] Bump CACHE_VERSION -> 'thkc-quiz-v5.8.0'
scripts/
└── qa-check.mjs                         # [QA] Bổ sung regression tests cho Dual-Key Failover, BẢNG ĐÁP ÁN cùng dòng, MCQ index & missingAnswer
```

---

## Chi Tiết Các Hạng Mục Triển Khai (Surgical Changes)

### Gói 1 (P0): Cụm 2 API Key Cân Bằng Tải & Tự Động Dự Phòng (`cloudflare-worker/gemini-proxy.js`)
1. **Thu thập Key Pool an toàn từ `env`**:
   - Hàm `resolveApiKeyPool(env)` gom và lọc trùng các khóa khác rỗng từ `env.GEMINI_API_KEY`, `env.GEMINI_API_KEY_2`, và `env.GEMINI_API_KEYS` (nếu có). Tuyệt đối không in hay trả nội dung khóa ra ngoài.
2. **Cân bằng tải Round-Robin + Cooldown theo trạng thái lỗi**:
   - Biến cấp Isolate `rrCursor` và `keyCooldownMap` (`Map<number, number>`).
   - Mỗi lượt `MISS` xoay con trỏ `rrCursor` để chia đều tải 50/50 giữa Key #1 và Key #2 ($\rightarrow$ nâng gấp đôi RPM thực tế cho cả trường).
   - Nếu khóa đang thử trả về:
     - `401` hoặc `403` (khóa sai/hết hạn/bị thu hồi): gắn cooldown `10 phút` cho khe khóa đó và **lập tức gọi sang khóa còn lại ngay trong cùng request**.
     - `429` hoặc `503` (chạm giới hạn 15 RPM hoặc nghẽn tạm): gắn cooldown `15 giây` cho khe khóa đó và **chuyển ngay sang khóa còn lại** (chỉ chờ `sleep` retry nếu cả 2 khóa đều đang `429`).
     - `404` (model không tồn tại): giữ nguyên chuỗi fallback model (`gemini-3.5-flash-lite` $\rightarrow$ `gemini-3.1-flash-lite` $\rightarrow$ `gemini-2.5-flash-lite`).
3. **Header giám sát an toàn**: Gắn `X-AI-Key-Slot: "1" | "2"` trên response `MISS` để kiểm chứng trực tiếp bằng DevTools mà không lộ thông tin nhạy cảm.

---

### Gói 2 (P0 + P1): Sửa Triệt Để Luồng Đưa Đề Riêng & Làm Bài Thi Của Học Sinh
1. **Chấm dứt lỗi `data-index="undefined"` trên Phần I (`renderer.js`, `exam-ingest.service.js`, `teacher-lms-view.js`)**:
   - Trong `js/quiz/renderer.js` (dòng 128–150): chuẩn hóa `const optIndex = Number.isInteger(opt?.index) ? opt.index : pos;`, dùng `optIndex` cho cả `btn.dataset.index = String(optIndex)` và `onAnswer?.(question.key, optIndex, card)`. (Cứu được cả các đề cũ đã lưu trên Firestore!).
   - Trong `js/services/exam-ingest.service.js` và `openQuestionEditor` (`js/ui/teacher-lms-view.js` dòng 3517): gán tường minh `index: idx` cho từng phần tử `options`.
2. **Xóa cờ `missingAnswer` khi Giáo viên sửa tay trong Modal (`js/ui/teacher-lms-view.js` dòng 3539)**:
   - Ngay sau khi cập nhật `nextQ.answer` cho Phần 1, 2, hoặc 3 trong sự kiện `submit` của `qeditor-form`, thêm `delete nextQ.missingAnswer; delete nextQ.answerWarning;` (và chỉ giữ cảnh báo nếu Phần 3 thực sự để rỗng thay vì gán ngầm `['0']`).
3. **Đọc `BẢNG ĐÁP ÁN` khi tên Phần nằm cùng dòng với đáp án (`js/services/exam-ingest.service.js` dòng 261–264)**:
   - Tách tiền tố `^(?:phần|part)\s*(iii|ii|i|3|2|1)\b\s*[:.\-–)]*\s*(.*)$` ở đầu vòng lặp dòng: cập nhật `partCtx = 3 | 2 | 1`, sau đó nếu nhóm `(.*)` còn nội dung (ví dụ `1A 2B` hoặc `1: Đ-Đ-S-Đ` hoặc `1: 1/2`) thì gán `workLine = remainder` và **cho chạy tiếp xuống các bộ khớp MCQ / Đúng-Sai / Trả lời ngắn** thay vì `continue` bỏ qua dòng.
4. **Đồng bộ hiển thị Điểm & Đáp án (`js/ui/teacher-lms-view.js` & `index.html` nếu cần)**:
   - Khi giáo viên chọn `Hiện điểm ngay sau khi nộp` ở Đề riêng mà không khóa riêng đáp án (hoặc liên kết mặc định `answerVisibility` theo `scoreVisibility` khi không có dropdown tách rời trên UI), đảm bảo học sinh nộp xong xem được lời giải đúng như kỳ vọng của giáo viên.

---

### Gói 3 (P1 + P2): Chống Lặp Thẻ UI, Cách Ly Phiên Đăng Nhập, Dọn Sạch `submissions` & Tinh Chỉnh UX
1. **Chống nhân đôi thẻ đề Lớp học & thẻ Lịch sử (`js/ui/ai-lms-dashboard.js` & `js/app.js`)**:
   - Bổ sung bộ đếm `let classroomWidgetSeq = 0;` trong `refreshStudentClassroomWidget()` và `let historyRenderSeq = 0;` trong `refreshHomeHistory()`. Sau mỗi bước `await`, nếu `mySeq !== currentSeq` thì thoát ngay; đồng thời khử trùng mảng theo `id` trước khi render.
2. **Cascade xóa `submissions` khi xóa đề (`js/services/classroom.service.js` dòng 1205–1225)**:
   - Trước khi gọi `deleteDoc(doc(db, COLLECTIONS.ASSIGNMENTS, cleanId))`, tải danh sách `submissions` của đề đó và xóa sạch bằng `writeBatch` (đảm bảo thỏa mãn `firestore.rules` kiểm tra `exists(assignments/{examId})`).
3. **Cách ly sạch dữ liệu UI khi đăng xuất / đổi tài khoản (`js/app.js` & `js/ui/ai-lms-dashboard.js`)**:
   - Khi logout / đổi user: xóa sạch `#input-exam-code`, `#input-class-code`, `#input-student-fullname`, đưa tab Trang chủ Học sinh về `classroom`.
   - Khi điền gợi ý `#input-student-fullname`, chỉ dùng `user.displayName` thật (không tự lấy phần tiền tố email kiểu `qa.hs1.20261207`), và cập nhật lại khi đổi tài khoản.
4. **Các tinh chỉnh UX nhỏ từ Báo cáo Kiểm toán**:
   - `js/ui/teacher-lms-view.js`: Trong `.btn-view-analytics`, gọi `activateTeacherTab('analytics')` ngay lập tức và cuộn mượt lên đầu khung thống kê; bổ sung toast rõ ràng khi bấm `Công bố kết quả` / `Khóa lại kết quả`.
   - `js/ui/ai-lms-dashboard.js`: Khi học sinh hủy đơn xin quyền GV thành công, xóa cache `teacher_requests` cục bộ và ép cập nhật ngay `#btn-request-teacher-label` về `'Xin quyền GV'`.
   - `js/ui/student-ai-view.js` & `js/services/ai-diagnostic.service.js`: Đồng bộ số câu đề ôn bù AI (nâng lên `12` câu khớp với nhãn nút `12 câu`, hoặc cập nhật nhãn khớp chính xác) và bỏ dấu chấm thừa `..` ở dòng `Đáp án đúng là: ${correctDisplay}` khi `correctDisplay` đã có dấu chấm.
5. **PWA Cache Bump & Regression Tests**:
   - Cập nhật `CACHE_VERSION = 'thkc-quiz-v5.8.0'` trong `service-worker.js`.
   - Bổ sung các bài kiểm thử hồi quy mới vào `scripts/qa-check.mjs`.

---

## Complexity Tracking

Không có bất kỳ vi phạm nào đối với Hiến pháp dự án (`constitution.md`). Toàn bộ giải pháp tuân thủ kiến trúc Vanilla ES Modules không bundler và chỉnh sửa phẫu thuật tối thiểu.
