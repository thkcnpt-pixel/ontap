# Báo cáo KHÁM Kiến trúc & Lộ trình Đưa Ôn Tập + LT9 lên Cloudflare Free (`CF-MIGRATE-01`)

- **Ngày khám**: `2026-12-23`
- **Chế độ**: `KHÁM` (100% chỉ đọc trên tài khoản Cloudflare thật và mã nguồn repo)
- **Mục tiêu**: Đưa Web tĩnh Ôn Tập và hệ thống Lộ trình 9+ (`ontap-lt9` + kho 18 đề kín) lên Cloudflare gói **Free** không cần gắn thẻ thanh toán, không gián đoạn học sinh đang dùng, tối ưu thao tác tự động hóa cho chủ dự án ("vibe coder": chỉ `git push` hoặc nhắn AI).

---

## 1. Hiện trạng thực tế (Số đo thật 100%)

### 1.1. Tài khoản Cloudflare thật (kiểm qua MCP `cloudflare_cloudflare` ở chế độ `GET`)
- **Tài khoản**: `Tthien2k9@gmail.com's Account` — Account ID: `3808ada868125bf835fcb5c96aa79b20` (`type: standard`, tạo `2026-11-30`).
- **Gói & Subdomain**: Gói **Workers Free** (`default_usage_model: "standard"`), subdomain `workers.dev` đã đăng ký sẵn là **`thkc-ontap`** (`*.thkc-ontap.workers.dev`).
- **Zone DNS `onluyendevbythkc.click`**: **Chưa có trên Cloudflare** (`GET /zones` trả `total_count: 0`). Tra cứu DNS thực tế cho thấy:
  - Nameserver (`NS`) đang đặt tại **iNET**: `ns1.inet.vn`, `ns2.inet.vn`, `ns3.inet.vn` (SOA `ns-master.inet.vn`).
  - `@` (`onluyendevbythkc.click`): 4 bản ghi `A` (TTL `300s`, không qua proxy Cloudflare) trỏ về GitHub Pages (`185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`), chưa có `AAAA`.
  - `www.onluyendevbythkc.click`: bản ghi `CNAME` (TTL `300s`) trỏ về `thkcnpt-pixel.github.io`.
- **Workers & Pages đang chạy**:
  - Chỉ có **1 Worker** đang chạy: `thkc-gemini-proxy` (`https://thkc-gemini-proxy.thkc-ontap.workers.dev`, `has_assets: false`, `compatibility_date: 2026-12-02`, `placement: gcp:us-west1`), gắn 1 KV (`AI_CACHE_KV`) và 2 secret (`GEMINI_API_KEY`, `GEMINI_API_KEY_2`).
  - Worker `ontap-lt9` **chưa triển khai**; Cloudflare Pages có **0 project**.
  - **Cron Triggers đang dùng**: **0 / 5** trên toàn tài khoản (`schedules: []`). Khi thêm `ontap-lt9` (`* * * * *`), tài khoản mới dùng **1 / 5** cron của gói Free.
- **Lưu trữ (KV / D1 / R2)**:
  - **Workers KV**: Đã bật sẵn, đang có **1 namespace** (`AI_CACHE_KV`, ID `e3a00a37b0c147d9942b779766b15184`). Trần Free: `100.000` đọc/ngày, `1.000` ghi/ngày, `1 GB` lưu trữ, `25 MiB`/value.
  - **Cloudflare D1**: Đã mở sẵn API trên gói Free (**không cần gắn thẻ**), hiện có **0 database** (trần Free: `10` DB, `5 GB` lưu trữ, `5.000.000` dòng đọc/ngày, `100.000` dòng ghi/ngày).
  - **Cloudflare R2**: **CHƯA BẬT** (`GET /r2/buckets` trả HTTP `403`, mã lỗi `10042`: *"Please enable R2 through the Cloudflare Dashboard"* — bật R2 bắt buộc gắn thẻ thanh toán trên Dashboard). **Kết luận**: Ưu tiên tuyệt đối dùng **KV + D1** thay cho R2 để chủ dự án không phải gắn thẻ!

### 1.2. Số đo mã nguồn, tập tệp tĩnh & kho đề kín
- **Kiểm tra nền (`do-he-thong.cjs` & `kiem-tra.cjs`)**: `TẤT CẢ OK` (`54` tệp JS hợp lệ, `110` tệp JSON hợp lệ, `64` đường dẫn precache đủ, `CACHE_VERSION = 'thkc-quiz-v5.10.17'`, `0` vòng lặp import, `0` lộ khóa). JS tải ngay `29/48` tệp (`524,0 KB` / `1.482,9 KB`), `106` điểm gọi Firestore ở client.
- **Tập tệp Web tĩnh đưa lên Cloudflare Workers Static Assets** (sau khi lọc `.assetsignore` loại bỏ `.git`, `.github`, `.agent`, `.agents`, `.specify`, `specs`, `scripts`, `cloudflare-worker`, `teacher-skill`, `*.md`, `*.docx`, `*.pptx`, `*.py`, `CNAME`, `.firebaserc`, `firebase.json`, `firestore.*`, `*.local.json`):
  - **Tổng số tệp**: **1.161 tệp** — chỉ dùng **5,8%** trần gói Free (`20.000` tệp/version).
  - **Tổng dung lượng**: **117.968.299 bytes (`112,50 MiB`)** — gồm `assets/` (`971` tệp, `104,54 MiB`), `data/` (`106` tệp, `4,77 MiB`), `js/` (`48` tệp, `1,45 MiB`), `tai-lieu-giam-khao/` (`3` tệp PDF, `1,26 MiB` — có thể loại thêm trong `.assetsignore` nếu không cần phát công khai), gốc (`5` tệp, `0,19 MiB`), `css/` (`9` tệp, `0,15 MiB`), `tools/` (`16` tệp, `0,13 MiB`), `icons/` (`3` tệp, `0,01 MiB`).
  - **Tệp lớn nhất**: `assets/images/vat-li/ngoai/de-so-7-to-4/cau_21.png` nặng **`1.042,05 KiB` (`1,02 MiB`)** — nhỏ hơn **24,5 lần** trần `25 MiB`/tệp.
  - **Chi phí quota**: Worker Static Assets thuần (không đặt `run_worker_first`) phục vụ tệp tĩnh trực tiếp tại Edge **miễn phí không giới hạn** (không trừ vào trần `100.000` Worker requests/ngày).
- **Kho 18 đề kín ngoài repo (`C:\Users\54rrr\Documents\LT9-2027\catalog.json`)**:
  - Kích thước byte thực tế: **`417.797 bytes` (`408,00 KiB` / `0,40 MiB`)** — nhỏ hơn **62,7 lần** trần `25 MiB`/key của KV và chỉ chiếm **0,04%** dung lượng `1 GB` KV Free.

---

## 2. Bảng xếp hạng hạng mục theo `(Lợi ích ÷ Rủi ro)`

| # | Vấn đề / Hạng mục | Bằng chứng (số liệu, `file:dòng`) | Lợi ích | Rủi ro | Công sức | Hướng xử lý (1 dòng) |
|---|---|---|---|---|---|---|
| **1** | **Đưa Web tĩnh Ôn Tập lên Workers Static Assets (`ontap-web`) + `.assetsignore` + `_headers` + GitHub Actions** | `1.161` tệp (`112,50 MiB`), max `1,02 MiB` << trần Free `20.000` tệp & `25 MiB`/tệp; `.github/workflows/ci.yml:55` đang ép `test -s CNAME`; `.github/workflows/deploy-worker.yml:13-42` chỉ mới deploy `cloudflare-worker/**`; `cloudflare-worker/gemini-proxy.js:44-47,223-233` khóa `ALLOWED_ORIGINS`. | **Rất cao** (CDN Edge VN siêu tốc, 0 tốn quota req/ngày, tự chạy CI khi `git push`, có URL preview `.workers.dev` chạy song song GitHub Pages) | **Rất thấp** (Không đụng tên miền đang chạy; giữ tệp `CNAME` trong repo nhưng loại bằng `.assetsignore` để `ci.yml:55` vẫn xanh) | **Nhỏ** (3–4 tệp cấu hình) | Tạo cấu hình Wrangler cho `ontap-web` (`assets.directory = "."`), `.assetsignore`, `_headers` (`no-cache` cho `service-worker.js`/`index.html`/`data/catalog.json`), mở origin preview và thêm workflow GitHub Actions tự deploy khi push `main`. |
| **2** | **Đưa kho 18 đề kín (`408 KiB`) lên Cloudflare KV (`LT9_BANK`) & kích hoạt Worker `ontap-lt9`** | R2 chưa bật (`HTTP 403 / code 10042`), trong khi `catalog.json` ngoài repo chỉ `417.797 bytes` (`0,40 MiB` << `25 MiB` KV); **BẪY MÃ NGUỒN**: `cloudflare-worker/lt9.js:61` gọi `(await env.LT9_BANK.get('catalog.json'))?.json()` là cú pháp R2 — nếu gắn KV sẽ lỗi `TypeError` → HTTP `503`; `js/app.js:97-98` đang để `LT9_API = ''`; `index.html:8` CSP đã mở sẵn `https://*.workers.dev`; `service-worker.js:234` tự bỏ qua `POST`. | **Rất cao** (Mở khóa đồng bộ LT9 & thi 18 đề kín chấm server-side ngay trên gói Free, **0 cần gắn thẻ ngân hàng**) | **Thấp** (Đề kín vẫn nằm ngoài Git 100%; cần sửa đúng dòng đọc `LT9_BANK` hỗ trợ KV + cache RAM isolate để tốn ~0 lượt đọc KV/ngày) | **Nhỏ** (1 phiếu code + 1 lệnh đẩy KV) | Tạo KV namespace `LT9_BANK`, sửa `lt9.js:60-63` đọc JSON tương thích cả KV lẫn R2 kèm cache RAM isolate, khai báo binding trong `lt9.jsonc`, gán `LT9_API` ở `js/app.js:97`, nối `deploy-worker.yml` tự deploy `ontap-lt9`. |
| **3** | **Chuyển lưu trữ `lt9-store.js` từ Firestore REST sang Cloudflare D1 (`LT9_DB`)** | `cloudflare-worker/lt9.jsonc:4` chạy Cron `* * * * *` gọi `cloudflare-worker/lt9-store.js:78-84` (`:runQuery` `due <= now`) tốn **1.440 lượt query Firestore/ngày** kể cả khi 0 học sinh đặt nhắc, cộng ký JWT OAuth Google (`lt9-store.js:25-43`) trên mọi lượt mở đề/đồng bộ; D1 Free sẵn sàng (`0/10` DB, `5M` rows read/ngày, `100k` rows write/ngày, `5 GB`, không cần thẻ). | **Cao** (Cắt 100% tải đọc/ghi LT9 và 43.200 query Cron/tháng khỏi Firestore; giảm hẳn độ trễ mở đề kín do bỏ bước OAuth Google khi không gửi FCM) | **Thấp–Vừa** (Làm ngay trước khi mở LT9 đại trà nên không cần di cư dữ liệu cũ; phải giữ nguyên CAS chống xung đột bằng `version` và tạo index cột `due`) | **Vừa** (1 phiếu sửa `lt9-store.js` + file SQL schema D1) | Tạo D1 `ontap-lt9-db` (2 bảng `lt9_accounts(uid PRIMARY KEY, version, due, payload, updated_at)` có `INDEX idx_lt9_due(due)` và `lt9_pages(uid, page_id, created_at, payload)`), thay phần đọc/ghi/due trong `lt9-store.js` sang `env.LT9_DB` và chỉ gọi `access(env)` khi `send()` FCM thật. |
| **4** | **Chuyển DNS `onluyendevbythkc.click` từ iNET sang Cloudflare & gắn Custom Domain cho `ontap-web`** | DNS hiện tại ở `ns1..ns3.inet.vn`, `@` trỏ 4 IP GitHub Pages (`185.199.108..111.153`), `www` CNAME `thkcnpt-pixel.github.io`; `js/core/firebase.js:50` dùng `thkc-project.firebaseapp.com`; `service-worker.js:12,244,368-399` kiểm `isSameOrigin` và lưu `lt9-owner` theo scope origin. | **Cao** (Giữ nguyên 100% origin `https://onluyendevbythkc.click` → **0 mất đăng nhập Firebase, 0 mất dữ liệu học localStorage/IndexedDB, 0 gãy PWA đã cài**; thêm HTTP/3, Brotli, DDoS Free) | **Vừa** (Cần chủ dự án đổi NS tại iNET 1 lần; phải sao lưu đủ bản ghi MX/TXT nếu có và redirect `www` → `@` để không tách đôi `localStorage`) | **Nhỏ** (Thao tác Dashboard 5 phút sau khi #1 xanh) | Thêm zone `onluyendevbythkc.click` lên Cloudflare Free, đổi NS tại iNET, gắn Custom Domain `onluyendevbythkc.click` + Redirect Rule `www` → `https://onluyendevbythkc.click` vào Worker `ontap-web`, giữ GitHub Pages sống trong suốt thời gian chờ NS cập nhật (Zero-Downtime). |
| **5** | **Giữ kiến trúc lai: Firebase (Auth + FCM + Classroom Firestore) + Cloudflare (Web tĩnh + Gemini Proxy + LT9 KV/D1)** | Client đang có `106` lời gọi Firestore (`classroom.service.js`: 55, `question-harvester`: 18, `profile`: 12, `exam-ingest`: 10...) bám chặt `firestore.rules` (Commit-then-Reveal `teacher_exam_keys`); `js/roadmap/sync.js:6-13` + `lt9-store.js:86-93` dùng FCM Web Push miễn phí không giới hạn; `gemini-proxy.js:28` xác thực sẵn JWT Firebase `thkc-project`. | **Cao** (Không đập vỡ hệ thống lớp học/chấm thi đang chạy ổn định; tận dụng đúng phần miễn phí tốt nhất của cả Google lẫn Cloudflare) | **Rất thấp** (Không đụng 106 điểm gọi Firestore hiện hữu; về sau nếu lớp đông chỉ cần nối thêm tầng cache KV cho đề công khai bất biến) | **0 ngay lúc này** (Định hướng giữ ổn định, tối ưu pha 2 khi cần) | Giữ nguyên Firebase Auth, FCM Web Push và Firestore Lớp học; chỉ tách trọn vẹn Web tĩnh + AI Cache + toàn bộ Lộ trình 9+ sang Cloudflare, và chỉ mở pha 2 (cache `teacher_exams`/`system_meta` qua Worker KV) khi quota đọc Firestore thực tế chạm ngưỡng 70% gói Spark. |

---

## 3. Quy trình "Vibe Coder" (Chủ dự án nhàn nhất, tự động hóa 99%)

### Việc AI & GitHub Actions tự làm 100% (Chủ dự án không phải gõ lệnh tay)
1. **Cập nhật Web tĩnh, Ngân hàng câu hỏi thường, Gemini Proxy, Code LT9 & Schema D1**:
   - Chủ dự án chỉ cần nhắn AI sửa bài/giao diện hoặc bấm **Commit & Push lên nhánh `main`** trong GitHub Desktop.
   - GitHub Actions tự chạy kiểm tra `ci.yml` → tự đẩy Web tĩnh lên Worker `ontap-web`, tự cập nhật `thkc-gemini-proxy`, tự apply migration D1 và deploy `ontap-lt9`.
2. **Cập nhật kho 18 đề kín ngoài repo (`C:\Users\54rrr\Documents\LT9-2027\catalog.json`)**:
   - Đề kín **tuyệt đối không đưa vào GitHub** để bảo mật đáp án.
   - Sẽ tạo sẵn 1 script nhỏ ngoài hoặc trong `scripts/` (chỉ đọc đường dẫn ngoài repo) để mỗi khi sửa đề kín, chủ dự án chỉ nhắn AI: *"Cập nhật kho đề kín LT9 lên Cloudflare"* → AI chạy 1 lệnh `npx wrangler kv key put` đẩy thẳng `408 KiB` lên `LT9_BANK` trong 3 giây.

### Đúng 2 thao tác duy nhất chủ dự án cần chạm tay (mỗi việc chỉ làm 1 lần duy nhất)
1. **Kiểm quyền `CLOUDFLARE_API_TOKEN` trong GitHub Secrets** (chỉ khi lệnh deploy D1/KV trên GitHub Actions báo thiếu quyền): đảm bảo API Token có quyền `Workers Scripts: Edit`, `Workers KV Storage: Edit`, `D1: Edit`. (Hiện tại GitHub Secrets đã có sẵn `CLOUDFLARE_API_TOKEN` và `CLOUDFLARE_ACCOUNT_ID` trong `.github/workflows/deploy-worker.yml:27-28`).
2. **Đổi Nameserver tên miền `onluyendevbythkc.click` tại iNET** (chỉ làm ở **Hạng mục #4** sau khi đã mở thử link `https://ontap-web.thkc-ontap.workers.dev` thấy ưng ý 100%):
   - Bấm *Add a domain* `onluyendevbythkc.click` (chọn gói **Free 0đ**) trên Cloudflare Dashboard → chép 2 dòng Nameserver Cloudflare cấp → dán thay `ns1/ns2/ns3.inet.vn` trong trang quản lý tên miền iNET. Trong lúc chờ DNS lan truyền, cả GitHub Pages cũ lẫn Cloudflare mới đều phục vụ cùng một bản web nên học sinh **không bị rớt mạng một giây nào**.

---

## 4. Thứ tự chia Phiếu đề xuất cho Thợ Code (khi chủ dự án duyệt sang chế độ LẬP PHIẾU)
1. **Phiếu 01 (`CF-WEB-01`)**: Dựng cấu hình Workers Static Assets cho `ontap-web` (`wrangler.jsonc` gốc hoặc cấu hình riêng, `.assetsignore`, `_headers`), mở `ALLOWED_ORIGINS` cho domain preview `.workers.dev`, và thêm workflow GitHub Actions tự deploy web tĩnh khi push `main`.
2. **Phiếu 02 (`CF-LT9-D1-KV-02`)**: Chuyển `cloudflare-worker/lt9-store.js` sang Cloudflare D1 (`LT9_DB` kèm migration SQL + index `due`, chỉ gọi OAuth Google khi gửi FCM), sửa `cloudflare-worker/lt9.js:61` đọc `LT9_BANK` từ Cloudflare KV kèm cache RAM isolate, cập nhật `cloudflare-worker/lt9.jsonc`, `js/app.js:97` và `.github/workflows/deploy-worker.yml`.
3. **Hướng dẫn ngắn 5 bước Hạng mục #4 (`CF-DNS-03`)**: Checklist cầm tay chỉ việc 5 phút để chủ dự án trỏ NS từ iNET sang Cloudflare và gắn Custom Domain `onluyendevbythkc.click` + bật Web Push FCM (`LT9_VAPID`, `LT9_SERVICE_ACCOUNT`, `LT9_SEND="true"`) khi sẵn sàng mở thông báo đẩy.
