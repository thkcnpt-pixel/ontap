# Quickstart: Điều Kiện Kích Hoạt Kiểm Thử Vòng 2 & Quy Trình Chạy

## 1. Điều kiện tiên quyết trước khi chạy Kiểm thử Vòng 2 (Live Production)

1. **Cloudflare Worker Secrets**: Đã lưu xong `GEMINI_API_KEY` (Key #1) và `GEMINI_API_KEY_2` (Key #2) tại [Settings → Variables and Secrets](https://dash.cloudflare.com/3808ada868125bf835fcb5c96aa79b20/workers/services/view/thkc-gemini-proxy/production/settings).
2. **GitHub Push & Auto-Deploy**: Đã `git commit` và `git push origin main` các bản vá `v5.8.0` từ gói `002-e2e-audit-multi-key-upgrade`:
   - Kiểm tra tab **Actions** trên GitHub: cả 2 workflow `CI — Syntax & JSON Check` và `CD — Deploy Cloudflare Worker` đều xanh (`✓`).
   - Mở `https://onluyendevbythkc.click/` và xác nhận Service Worker mới `thkc-quiz-v5.8.0` đã kích hoạt.

---

## 2. Trình tự Chạy Kiểm Thử Vòng 2 (60 phút toàn diện)

1. **Cổng 0 (Automated Pre-Flight)**: Chạy `node scripts/qa-check.mjs` xác nhận 100% PASSED.
2. **Cổng 1 (Regression Vòng 1)**: Chạy lại trọn vẹn luồng Đề riêng (`BẢNG ĐÁP ÁN` cùng dòng, sửa tay `missingAnswer`, HS làm Phần I `data-index="0..3"`, không trùng thẻ, xóa đề dọn sạch `submissions/*`).
3. **Cổng 2 (AI Dual-Key Benchmark 10 câu)**: Chạy `parse-exam`, `evaluate-rubric` (kèm 2 câu gài sai đáp án), `explain-question` (đo `MISS` vs `HIT-EDGE`), `analyze-progress` và kiểm tra `X-AI-Key-Slot` luân phiên `1` / `2`.
4. **Cổng 3 (Red-Team Security + Offline + Reload + Mobile 375px + Đa môn/GeoGebra)**: Thử vượt quyền Firestore Rules, ngắt mạng lúc nộp bài, F5 giữa giờ thi, kiểm tra tràn ngang 375px Dark/Light, và test Lý/Tin/Anh + GeoGebra 3D.
5. **Cổng 4 (Zero-Trace Teardown)**: Xóa sạch 100% tài khoản Auth ảo, Lớp, Đề, `submissions`, `history`, `question_reports` và xuất Báo cáo So sánh Vòng 1 vs Vòng 2.
