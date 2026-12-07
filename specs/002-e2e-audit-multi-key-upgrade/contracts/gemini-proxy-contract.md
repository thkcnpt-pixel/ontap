# Contract: Cloudflare Worker Dual-Key Gemini Proxy (`thkc-gemini-proxy`)

## 1. Environment & Secrets Contract (`cloudflare-worker/wrangler.jsonc` + Worker Secrets)

- **KV Binding (giữ nguyên ID hiện hữu):**
  - `AI_CACHE_KV`: `e3a00a37b0c147d9942b779766b15184`
- **Worker Secrets (cấu hình qua `wrangler secret put`, KHÔNG ghi vào file code):**
  - `GEMINI_API_KEY`: Khóa Gemini API chính (Key #1).
  - `GEMINI_API_KEY_2`: Khóa Gemini API thứ hai (Key #2 — chạy song song cân bằng tải & dự phòng tự động).
  - *(Tùy chọn mở rộng)* `GEMINI_API_KEYS`: Chuỗi nhiều khóa ngăn cách bằng dấu phẩy `,` nếu sau này muốn nâng lên $\ge 3$ khóa mà không cần sửa code.

---

## 2. HTTP Endpoint Contract

### `POST /`
- **Headers yêu cầu:**
  - `Origin`: Thuộc `ALLOWED_ORIGINS` (`https://onluyendevbythkc.click`, `https://www.onluyendevbythkc.click`, hoặc `localhost` khi bật `ALLOW_LOCALHOST=true`).
  - `Authorization`: `Bearer <Firebase_ID_Token>` (RS256 thuộc project `thkc-project`).
  - `Content-Type`: `application/json` (tối đa `512 KB`, giới hạn riêng từng `action`).
- **Request Body:**
  ```json
  {
    "action": "explain-question | analyze-progress | parse-exam | evaluate-rubric | general",
    "cacheKey": "explain:TOAN-HSDH-NB-000001:opt_1",
    "model": "gemini-3.5-flash-lite",
    "payload": {
      "contents": [{ "parts": [{ "text": "..." }] }]
    }
  }
  ```
- **Response Headers chẩn đoán (không lộ bất kỳ ký tự nào của API Key):**
  - `X-AI-Cache`: `HIT-EDGE` | `HIT-KV` | `MISS` | `RATELIMIT`
  - `X-AI-Key-Slot`: Chỉ số khe khóa đã phục vụ thành công (ví dụ `"1"` hoặc `"2"` khi `MISS`) để dễ giám sát phân tải trên Network DevTools mà đảm bảo an toàn bảo mật tuyệt đối.
- **Failover Semantics:**
  - Khi lượt `MISS` gọi khóa đầu tiên gặp HTTP `401`, `403`, `429`, `500`, hoặc `503`: Worker tự động chuyển sang khóa tiếp theo trong Pool ngay trong cùng phiên gọi.
  - Nếu khóa gặp `404` (model bị ngừng hỗ trợ), tự động fallback theo chuỗi model `DEFAULT_MODEL` $\rightarrow$ `FALLBACK_MODEL` $\rightarrow$ `SECONDARY_FALLBACK_MODEL`.
  - Chỉ trả lỗi về Client khi **tất cả** các khóa trong Pool đều thất bại.
