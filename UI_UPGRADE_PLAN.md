# KẾ HOẠCH NÂNG CẤP GIAO DIỆN UI/UX — `UI_UPGRADE_PLAN.md`

> **Vai trò:** Senior UI/UX Architect  
> **Dự án:** Ứng dụng Web Ôn Tập Trắc Nghiệm Đa Môn PWA (`index.html`, `css/*`)  
> **Định hướng:** Obsidian Emerald Dark Mode (`#09090b` / `#111827` + `#10b981` / `#34d399`), Mobile-First (`360px–430px`), tương phản cao WCAG AA/AAA, thuần CSS hiện đại (`:root`, Flexbox, CSS Grid), bảo toàn 100% DOM & logic JavaScript/PWA.

---

## 1. Audit hiện trạng (Mobile `390x844` & Desktop `1440x900`)

Kết quả kiểm tra trực tiếp trên trình duyệt ở hai khung nhìn **Mobile (`390x844`)** + **Desktop (`1440x900`)** kết hợp rà soát toàn bộ hệ thống HTML/CSS hiện tại (`index.html`, `css/variables.css`, `css/base.css`, `css/layout.css`, `css/components.css`, `css/teacher.css`):

### 1.1. Bảng màu & Độ tương phản (Theme & Contrast)
- **Lệch tông màu mục tiêu:** Giao diện Dark Mode hiện tại (`css/variables.css`) đang dùng nền xanh xám Midnight Slate (`--c-bg: #111622`, `--c-bg-elevated: #192030`, `--c-surface: #222b40`) đi kèm màu nhấn xanh dương – tím (`--c-primary: #6ea0ff`, `--c-accent: #a78bfa`), chưa đồng bộ với nhận diện dấu tích xanh lá trên logo `icons/icon-192.png` và tiêu chuẩn **Dark Mode nền đen sâu (`#09090b` / `#111827`) + Emerald (`#10b981` / `#34d399`)**.
- **Tương phản chữ phụ thấp:** Chữ gợi ý `.form__hint`, `.auth-divider` và các nhãn dùng `--c-text-faint: #7d8ca6` trên nền `#192030` chỉ đạt độ tương phản `~3.8:1` (dưới ngưỡng WCAG AA `4.5:1`), gây mỏi mắt khi đọc lâu ban đêm.
- **Độ mờ trạng thái quá nhạt:** Các biến `--c-primary-soft`, `--c-success-soft`, `--c-danger-soft` chỉ đặt `alpha = 0.08`, khiến trạng thái **Đang chọn / Đúng / Sai** của đáp án thiếu độ tách biệt rõ ràng trên màn hình điện thoại giảm độ sáng.
- **Lỗi cắt góc viền thẻ đăng nhập:** Thanh trang trí `.auth-card::before` (`height: 3px`) bị cắt lẹm mất độ mượt ở hai góc bo lớn `22px` (`--radius-xl`) trên cả `390x844` và `1440x900`.
- **Thẻ `<meta name="theme-color">`:** Đang đặt cứng `#131722` (`index.html`) và `#111622` (`geogebra.html`, `teacher_studio.html`), lệch với màu thanh trạng thái PWA nền đen sâu `#09090b`.

### 1.2. Kích thước vùng chạm (Tap Targets) & Khoảng cách nút trên Mobile (`360px–430px`)
- **Biến chạm gốc chưa đạt 48px:** `--tap-min` đang đặt `44px` (`css/variables.css:58`). Đo thực tế trên `390x844`: `#login-email`, `#login-password`, `#btn-login` cao `44px`; nút hiện mật khẩu `#btn-toggle-password` chỉ đạt `44x40px` (thấp hơn chuẩn chạm ngón cái).
- **Phần I (Trắc nghiệm 4 lựa chọn — `.option`):** Đã đạt `min-height: 52px`, nhưng khoảng cách dọc trong `.question-card__options` (`css/components.css:714`) chỉ là `gap: var(--sp-2)` = **`8px`** (chưa đạt chuẩn `>= 10px`, dễ chạm nhầm khi vuốt/chọn bằng 1 tay).
- **Phần II (Đúng/Sai 4 mệnh đề — `.tf-row`, `.tf-btn`):**
  - Khoảng cách giữa các dòng mệnh đề `.tf-row` chỉ `8px` (`< 10px`).
  - Nút chọn Đúng/Sai `.tf-btn` (`css/components.css:811-829`) chỉ cao `34px` trên Desktop và `44px` trên Mobile (`< 48px`), khoảng cách giữa 2 nút Đúng – Sai trong `.tf-row__actions` chỉ `4px` (`var(--sp-1)`), rất dễ bấm nhầm. Trên màn `< 520px`, 2 nút co cụm ở góc phải (`min-width: 64px`) thay vì dàn đều 2 cột thuận ngón cái.
- **Phần III (Trả lời ngắn — `.question-card__short`):** Ô nhập `.short-input` cao `44px`, trong khi nút `"Xác nhận"` dùng `.btn--sm` (`index.html:1294`) chỉ cao **`34px`**, vừa lệch chiều cao vừa quá nhỏ để bấm trên di động.
- **Bảng câu hỏi (`.palette__item`) & Topbar Mobile:** Ô nhảy câu `.palette__item` cao `40px`; trên `< 767px`, `.topbar` chia 2 hàng với các nút `.btn--sm` và `.icon-btn` bị ép xuống `36x36px` khá chật trên màn `360px–390px`.

### 1.3. Bố cục màn hình làm bài (`#screen-quiz`) & Hình ảnh đề bài
- **Đồng hồ biến mất khi cuộn xuống:** `#quiz-header.smart-header` chiếm tới `114px` chiều cao và khi người dùng cuộn xuống đọc câu hỏi dài, class `.is-hidden` đẩy toàn bộ header lên `translateY(-100%)` (`css/layout.css:355`), làm **mất dấu đồng hồ `#quiz-timer` và thanh tiến trình `#quiz-progress-bar`**.
- **Nút Nộp bài (`#btn-submit`) không sticky:** `#btn-submit` nằm tĩnh ở cuối `<main>` (`index.html:544`). Khi làm đề dài 22–40 câu ở chế độ cuộn (`data-mode="scroll"`), người học phải cuộn hết danh sách mới thấy nút nộp bài.
- **Ảnh đề bài trên nền tối:** `.question-card__image` đã có `max-width: 100%; height: auto;`, nhưng khung `.question-card__figure` trên Dark Mode đang dùng nền tối `--c-surface` (`css/components.css:642`) — nếu gặp ảnh đề Toán/Lý/Hóa dạng PNG tách nền trong suốt chữ đen sẽ bị chìm nét vẽ hoàn toàn.
- **Phân tách 3 dạng câu hỏi:** Thẻ `.question-card` giữa `data-type="mcq"`, `data-type="truefalse"` và `data-type="short"` chưa có điểm nhấn thị giác riêng ở nhãn `.question-card__type` để học sinh nhận diện tức thì khi lướt nhanh.

---

## 2. Design System (`:root`) — Chuẩn Obsidian Emerald Dark Mode

Toàn bộ hệ thống biến CSS chuẩn cho file `css/variables.css` (bảo toàn đầy đủ tên biến hiện có để không gãy bất kỳ rule nào trong `base.css`, `layout.css`, `components.css`, `teacher.css`, `geogebra.html`, `teacher_studio.html`, đồng thời giữ chế độ Light Mode hài hòa khi người dùng bấm nút đổi giao diện):

```css
/* ==========================================================================
   variables.css — Design System: Obsidian Emerald (Dark-First, High Contrast)
   Mobile-First PWA · Đọc lâu không mỏi mắt · Tương phản chuẩn WCAG AA/AAA
   ========================================================================== */

:root {
  /* ---------- Typography (Be Vietnam Pro + System Fallback khi Offline) ---------- */
  --font-sans: "Be Vietnam Pro", system-ui, -apple-system, "Segoe UI", Roboto,
               "Helvetica Neue", "Noto Sans", Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;

  --fs-xs:   0.75rem;     /* 12px */
  --fs-sm:   0.875rem;    /* 14px */
  --fs-base: 1rem;        /* 16px — chống iOS Safari tự zoom khi focus input */
  --fs-md:   1.0625rem;   /* 17px — cỡ chữ đề bài tối ưu đọc trên mobile */
  --fs-lg:   1.25rem;     /* 20px */
  --fs-xl:   1.5rem;      /* 24px */
  --fs-2xl:  2rem;        /* 32px */
  --fs-3xl:  2.5rem;      /* 40px */

  --fw-regular:  400;
  --fw-medium:   500;
  --fw-semi:     600;
  --fw-semibold: 600;     /* alias tương thích ngược cho .btn--google */
  --fw-bold:     700;

  --lh-tight: 1.3;
  --lh-base:  1.65;
  --lh-loose: 1.8;

  /* ---------- Spacing Scale (4px base + khoảng cách đáp án >= 10px) ---------- */
  --sp-1:   0.25rem;      /* 4px */
  --sp-2:   0.5rem;       /* 8px */
  --sp-2-5: 0.6875rem;    /* 11px — khoảng cách tối thiểu giữa các nút đáp án (>= 10px) */
  --sp-3:   0.75rem;      /* 12px */
  --sp-4:   1rem;         /* 16px */
  --sp-5:   1.25rem;      /* 20px */
  --sp-6:   1.5rem;       /* 24px */
  --sp-8:   2rem;         /* 32px */
  --sp-10:  2.5rem;       /* 40px */
  --sp-12:  3rem;         /* 48px */

  /* ---------- Border Radius ---------- */
  --radius-sm:   8px;
  --radius-md:   12px;
  --radius-lg:   16px;
  --radius-xl:   20px;
  --radius-full: 999px;

  /* ---------- Motion & Timing (60fps GPU-friendly) ---------- */
  --ease-out:    cubic-bezier(0.22, 1, 0.36, 1);
  --ease-spring: cubic-bezier(0.34, 1.35, 0.64, 1);
  --ease-in-out: cubic-bezier(0.65, 0, 0.35, 1);
  --dur-fast:    140ms;
  --dur-base:    220ms;
  --dur-slow:    280ms;

  /* ---------- Layout & Mobile-First Ergonomics ---------- */
  --container-max:         780px;
  --tap-min:               48px;  /* Chuẩn Mobile-First >= 48px cho thao tác 1 tay */
  --option-gap:            12px;  /* Khoảng cách đáp án >= 10px */
  --topbar-h:              58px;
  --smart-header-h:        96px;  /* Chiều cao header làm bài khi mở đủ 2 dòng */
  --smart-header-compact:  56px;  /* Chiều cao sticky gọn nhẹ khi đang cuộn làm bài */
  --quiz-nav-h:            68px;

  /* Safe-area cho thiết bị tai thỏ / Dynamic Island / Home Indicator */
  --safe-top:    env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  --safe-left:   env(safe-area-inset-left, 0px);
  --safe-right:  env(safe-area-inset-right, 0px);

  /* ---------- Z-Index Scale ---------- */
  --z-base:   1;
  --z-sticky: 100;
  --z-header: 200;
  --z-netbar: 300;
  --z-modal:  1000;
  --z-toast:  1100;
  --z-loader: 1200;
}

/* ==========================================================================
   OBSIDIAN EMERALD DARK MODE (Mặc định)
   - Nền chính: #09090b | Card/Panel: #111827 | Surface tương tác: #182234 / #1f2937
   - Nhấn chính: #10b981 / #34d399 | Chữ chính: #f3f4f6 | Chữ phụ: #9ca3af
   ========================================================================== */
:root,
:root[data-theme="dark"] {
  color-scheme: dark;

  /* ---------- Bề mặt nền (Deep Obsidian -> Slate Gray 900) ---------- */
  --c-bg:             #09090b;
  --c-bg-elevated:    #111827;
  --c-surface:        #1a2333;
  --c-surface-hover:  #233047;
  --c-surface-active: #2c3c59;
  --c-figure-bg:      #f3f4f6;  /* Nền sáng dịu bảo vệ nét đen cho ảnh đề PNG trong suốt */

  --c-border:         rgba(156, 163, 175, 0.18);
  --c-border-strong:  rgba(156, 163, 175, 0.34);
  --c-overlay:        rgba(4, 6, 12, 0.78);

  /* ---------- Ánh sáng nền nhẹ dịu mắt, không gây lóa ---------- */
  --bg-ambient: radial-gradient(860px 460px at 15% -8%, rgba(16, 185, 129, 0.10), transparent 62%),
                radial-gradient(720px 420px at 88% 6%, rgba(52, 211, 153, 0.06), transparent 58%);
  --glass-bg:   rgba(9, 9, 11, 0.86);
  --card-sheen: linear-gradient(180deg, rgba(255, 255, 255, 0.03) 0%, rgba(255, 255, 255, 0) 40%);

  /* ---------- Màu chữ (Tương phản cao WCAG AAA/AA) ---------- */
  --c-text:        #f3f4f6;  /* Contrast ~18.1:1 trên #09090b, ~15.4:1 trên #111827 */
  --c-text-muted:  #9ca3af;  /* Contrast ~7.8:1 trên #09090b, ~6.6:1 trên #111827 */
  --c-text-faint:  #94a3b8;  /* Đảm bảo >= 5.5:1 cho hint/placeholder quan trọng */
  --c-text-invert: #052e16;  /* Chữ xanh đen cực nét trên nền nút #10b981 / #34d399 */

  /* ---------- Màu nhấn Emerald ---------- */
  --c-primary:        #10b981;
  --c-primary-hover:  #34d399;
  --c-primary-active: #059669;
  --c-primary-text:   #34d399;  /* Dùng riêng cho chữ/nhãn màu nhấn trên nền tối */
  --c-primary-soft:   rgba(16, 185, 129, 0.15);
  --c-primary-ring:   rgba(52, 211, 153, 0.48);

  --c-accent:         #34d399;
  --c-accent-soft:    rgba(52, 211, 153, 0.12);
  --grad-primary:     linear-gradient(135deg, #10b981 0%, #34d399 100%);
  --grad-primary-hov: linear-gradient(135deg, #34d399 0%, #6ee7b7 100%);

  /* ---------- Trạng thái Đúng / Sai / Cảnh báo / Thông tin ---------- */
  --c-success:        #34d399;
  --c-success-solid:  #10b981;
  --c-success-soft:   rgba(16, 185, 129, 0.18);
  --c-success-border: rgba(52, 211, 153, 0.62);

  --c-danger:         #f87171;
  --c-danger-solid:   #ef4444;
  --c-danger-soft:    rgba(239, 68, 68, 0.18);
  --c-danger-border:  rgba(248, 113, 113, 0.62);

  --c-warning:        #fbbf24;
  --c-warning-soft:   rgba(245, 158, 11, 0.16);
  --c-info:           #38bdf8;
  --c-info-soft:      rgba(56, 189, 248, 0.14);

  /* ---------- Đổ bóng chiều sâu ---------- */
  --shadow-sm:   0 2px 6px rgba(0, 0, 0, 0.42);
  --shadow-md:   0 10px 26px rgba(0, 0, 0, 0.52);
  --shadow-lg:   0 20px 48px rgba(0, 0, 0, 0.68);
  --shadow-glow: 0 8px 24px rgba(16, 185, 129, 0.28);
}

/* ==========================================================================
   PAPER EMERALD LIGHT MODE (Đồng bộ khi người dùng chuyển chế độ Sáng)
   ========================================================================== */
:root[data-theme="light"] {
  color-scheme: light;

  --c-bg:             #f8fafc;
  --c-bg-elevated:    #ffffff;
  --c-surface:        #f1f5f9;
  --c-surface-hover:  #e2e8f0;
  --c-surface-active: #cbd5e1;
  --c-figure-bg:      #ffffff;

  --c-border:         rgba(15, 23, 42, 0.12);
  --c-border-strong:  rgba(15, 23, 42, 0.24);
  --c-overlay:        rgba(15, 23, 42, 0.48);

  --bg-ambient: radial-gradient(860px 460px at 12% -6%, rgba(16, 185, 129, 0.08), transparent 62%),
                radial-gradient(700px 400px at 90% 6%, rgba(5, 150, 105, 0.06), transparent 58%);
  --glass-bg:   rgba(248, 250, 252, 0.88);
  --card-sheen: linear-gradient(180deg, rgba(255, 255, 255, 0.8) 0%, rgba(255, 255, 255, 0) 45%);

  --c-text:        #0f172a;
  --c-text-muted:  #475569;
  --c-text-faint:  #64748b;
  --c-text-invert: #ffffff;

  --c-primary:        #059669;
  --c-primary-hover:  #047857;
  --c-primary-active: #065f46;
  --c-primary-text:   #059669;
  --c-primary-soft:   rgba(5, 150, 105, 0.10);
  --c-primary-ring:   rgba(5, 150, 105, 0.36);

  --c-accent:         #0d9488;
  --c-accent-soft:    rgba(13, 148, 136, 0.10);
  --grad-primary:     linear-gradient(135deg, #059669 0%, #10b981 100%);
  --grad-primary-hov: linear-gradient(135deg, #047857 0%, #059669 100%);

  --c-success:        #15803d;
  --c-success-solid:  #16a34a;
  --c-success-soft:   rgba(22, 163, 74, 0.11);
  --c-success-border: rgba(21, 128, 61, 0.48);

  --c-danger:         #dc2626;
  --c-danger-solid:   #dc2626;
  --c-danger-soft:    rgba(220, 38, 38, 0.10);
  --c-danger-border:  rgba(220, 38, 38, 0.48);

  --c-warning:        #b45309;
  --c-warning-soft:   rgba(180, 83, 9, 0.12);
  --c-info:           #0284c7;
  --c-info-soft:      rgba(2, 132, 199, 0.10);

  --shadow-sm:   0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);
  --shadow-md:   0 8px 22px rgba(15, 23, 42, 0.08);
  --shadow-lg:   0 18px 40px rgba(15, 23, 42, 0.14);
  --shadow-glow: 0 8px 22px rgba(5, 150, 105, 0.22);
}

@media (min-width: 768px) {
  :root {
    --fs-md: 1.125rem;
    --container-max: 840px;
  }
}

@media (prefers-reduced-motion: reduce) {
  :root {
    --dur-fast: 0ms;
    --dur-base: 0ms;
    --dur-slow: 0ms;
  }
}
```

---

## 3. Danh sách Subtask cho Orchestrator

> **Nguyên tắc bất khả xâm phạm cho mọi Subtask:**
> - **CẤM** xóa, đổi tên hoặc dịch chuyển cấu trúc cha-con của bất kỳ `id`, `name`, `onclick`, `onchange`, `onsubmit`, `data-*`, `role`, `aria-*`, `<template id="tpl-*">` nào trong DOM.
> - **CẤM** chạm vào `sw.js`, `manifest.json`, thư mục `js/*`, `data/*`, cấu hình Firebase và thư mục đề thi/ảnh câu hỏi.
> - Thực thi tuần tự từ **Subtask 1 → Subtask 5** để tránh xung đột file CSS dùng chung.

---

### Subtask 1: Core CSS, Design Tokens & Khung Bố Cục Chung (Core CSS & Layout)

- **Files cần sửa:**
  - `css/variables.css`
  - `css/base.css`
  - `css/layout.css` (phần khung `.app`, `.screen`, `.container`, `.topbar`, `.panel`, `.app-loader`, `.net-status`)
  - `index.html`, `geogebra.html`, `teacher_studio.html` *(chỉ cập nhật giá trị màu `<meta name="theme-color" content="#09090b">` và thay màu badge cứng `rgba(110, 160, 255, ...)` ở `teacher_studio.html` sang biến `--c-primary-soft` / `--c-primary-ring` — tuyệt đối không đổi DOM hay script)*

- **ID/Class CẤM ĐỤNG:**
  - Thuộc tính gốc & trạng thái toàn cục: `html[data-theme]`, `body.is-locked`, `body.has-quiz-nav`, `body.has-ggb-modal`, `[hidden]`.
  - Hệ thống khung & màn hình: `#ui-icon-sprite`, `#ic-1`..`#ic-27`, `#net-status`, `#net-status-text`, `.net-status.is-online`, `#app-loader`, `.app-loader.is-done`, `#app`, `.screen[data-screen]`.
  - Topbar dùng chung: `#user-display-name`, `[data-action="edit-display-name"]`, `#user-role-badge`, `#user-email`, `#pending-badge`, `#btn-switch-role`, `#btn-request-teacher`, `#btn-request-teacher-label`, `[data-action="open-guide"]`, `[data-guide-mode]`, `[data-action="toggle-theme"]`, `[data-action="open-settings"]`, `#btn-logout`, `#teacher-display-name`, `#teacher-user-email`, `#btn-teacher-switch-student`, `#btn-teacher-logout`, `#btn-ai-back-home`, `#btn-start-ai-remedial`.

- **Yêu cầu thay đổi chi tiết:**
  1. Thay thế toàn bộ `css/variables.css` bằng bộ biến **Design System (`:root`)** ở Mục 2 (`--c-bg: #09090b`, `--c-bg-elevated: #111827`, `--c-primary: #10b981`, `--c-primary-hover: #34d399`, `--c-text: #f3f4f6`, `--c-text-muted: #9ca3af`, `--tap-min: 48px`, `--option-gap: 12px`).
  2. Trong `css/base.css`:
     - Đổi màu liên kết `a` sang `var(--c-primary-text)` để chữ link màu `#34d399` nổi rõ trên nền đen `#09090b` / `#111827`.
     - Đảm bảo `:focus-visible` dùng `outline: 2px solid var(--c-primary-hover); outline-offset: 2px;`.
     - Giữ nguyên `font-size: max(16px, 1rem)` trên `input, textarea, select` để ngăn iOS tự phóng to khung nhìn.
  3. Trong `css/layout.css`:
     - Tinh chỉnh `.topbar` trên Mobile (`<= 767px`): sắp xếp gọn gàng, khoảng cách thoáng, các nút `.icon-btn`, `.theme-toggle-btn` và `.topbar .btn--sm` đạt kích thước chạm tối thiểu `40px–44px` trên thanh header hẹp nhưng không gây tràn ngang trên màn `360px–390px`.
     - Nâng độ tương phản viền `.panel` trên nền `#09090b` (`background-color: var(--c-bg-elevated)` `#111827`, `border: 1px solid var(--c-border)`), khoảng đệm mobile `14px–16px` thoáng mắt.
  4. Cập nhật `<meta name="theme-color" content="#09090b" />` trong `index.html`, `geogebra.html`, `teacher_studio.html` (và chuỗi fallback `'#09090b'` trong inline script đổi theme của `teacher_studio.html`).

- **Tiêu chí nghiệm thu (Definition of Done):**
  - Nền toàn trang hiển thị đúng `#09090b`, card/panel nổi rõ ở `#111827`, chữ chính `#f3f4f6`, chữ phụ `#9ca3af` sắc nét.
  - Chuyển đổi qua lại Sáng / Tối bằng `[data-action="toggle-theme"]` mượt mà, không vỡ màu ở cả `index.html`, `geogebra.html` và `teacher_studio.html`.
  - Không phát sinh lỗi Console hay vi phạm CSP; `document.documentElement.scrollWidth <= window.innerWidth` ở cả `390x844` và `1440x900`.

---

### Subtask 2: Màn hình Đăng nhập, Trang chủ / Chọn môn & Không gian Học sinh – Giáo viên

- **Files cần sửa:**
  - `css/components.css` (các khối: Button, Form, Auth Card, Badge/Chip, Subject Card, Wizard 3 bước, Part Card, Category/Lesson Accordion, AI Hero Banner, LMS Cards, Teacher Tabs)
  - `css/layout.css` (phần `.subject-grid`, `.screen--center`)

- **ID/Class CẤM ĐỤNG:**
  - Màn Đăng nhập: `#screen-login`, `#btn-login-google`, `#login-form`, `#login-email`, `#login-password`, `#btn-toggle-password`, `#login-error`, `#btn-login`, `.is-loading`.
  - Màn Trang chủ & Wizard 3 bước: `#screen-home`, `.wizard-steps`, `.wizard-step[data-step-indicator]`, `.is-active`, `.is-done`, `#wizard-step-1`, `#wizard-step-2`, `#wizard-step-3`, `[data-wizard-step]`, `#subject-list`, `#tpl-subject`, `.subject-card[data-subject-id]`, `.is-selected`, `#btn-back-step-2`, `#step2-subject-badge`, `#category-accordion-list`, `.category-item`, `.is-open`, `.lesson-btn`, `.status-badge`, `.status-badge--none|--low|--mid|--good`, `#btn-back-step-3`, `#step3-subject-badge`, `#step3-scope-badge`, `#step3-status-badge`, `#btn-select-all-parts`, `#part-filter-list`, `input[name="quizPart"]`, `#part-count-1`, `#part-count-2`, `#part-count-3`, `#question-count-info`, `#step3-settings-panel`, `#btn-toggle-step3-settings`, `#step3-settings-body`, `#step3-time`, `#step3-time-output`, `input[name="step3ViewMode"]`, `input[name="step3ExplainMode"]`, `#step3-shuffle-q`, `#step3-shuffle-o`, `#settings-summary`, `#btn-start`.
  - Khu vực AI, LMS & Lịch sử: `#home-ai-primary-gap`, `#home-ai-predicted-score`, `#home-ai-confidence`, `#home-ai-total-q`, `#btn-open-ai-screen`, `#btn-home-quick-remedial`, `#form-enter-exam-code`, `#input-exam-code`, `#btn-submit-exam-code`, `#form-join-class`, `#input-student-fullname`, `#input-class-code`, `#btn-submit-join-class`, `#student-my-classes-list`, `#student-assigned-exams-list`, `#history-list`, `#tpl-history-item`, `#screen-ai`, `#screen-teacher`, `.teacher-tab[data-teacher-tab]`, `.teacher-tab-pane[data-teacher-pane]`.

- **Yêu cầu thay đổi chi tiết:**
  1. **Màn hình Đăng nhập (`#screen-login`):**
     - Xử lý triệt để lỗi cắt góc `.auth-card::before` (dùng `inset: 0 0 auto 0; height: 3px;` kết hợp `overflow: hidden` chuẩn hoặc `background-clip` mượt theo `--radius-xl`).
     - Đảm bảo `#btn-login-google`, `#btn-login`, `#login-email`, `#login-password` cao tối thiểu `48px`; nâng `#btn-toggle-password` lên đúng `48x48px` (`inset-block: 0; right: 0; height: 100%; width: 48px;`).
     - Tăng độ rõ của `.form__hint` và `.auth-divider` bằng `--c-text-muted` (`#9ca3af`).
  2. **Lưới Chọn môn (`#subject-list`) & Chuyên đề (`#category-accordion-list`):**
     - Trên Mobile (`360px–430px`), `.subject-grid` hiển thị 2 cột cân đối (`grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px;`), từ `640px+` tự mở rộng `repeat(auto-fill, minmax(160px, 1fr))`.
     - Loại bỏ các màu hover cầu vồng lạc tông ở `.subject-grid > .subject-card:nth-child(...)` (`components.css:2779-2782`), thay bằng viền & ánh sáng nhấn Emerald đồng nhất (`border-color: var(--c-primary-ring)`).
     - Nâng `.lesson-btn` (`min-height: 52px`) và khoảng cách `.category-item__lessons` lên `gap: 10px` để bấm chọn mức độ dễ dàng bằng 1 tay.
  3. **Bước 3 Cấu hình & Nút Bắt đầu (`#wizard-step-3`):**
     - Thẻ chọn phần thi `.part-card` đạt `min-height: 56px`, khoảng cách `.part-list` nâng từ `8px` lên `gap: 10px–12px`; khi `checked` nổi rõ viền `#10b981` và nền `var(--c-primary-soft)`.
     - Nút CTA `#btn-start` (`min-height: 56px`) dùng `--grad-primary` Emerald với chữ `--c-text-invert` tương phản cao, đổ bóng `--shadow-glow` nổi bật.
  4. **Banner AI, Form Lớp học & Chữ nhấn trên nền tối:**
     - Những nơi dùng màu nhấn cho chữ trên nền tối (như `.step`, `.wizard-step.is-active`, `.badge--info`, `.history-item__score`, `.ai-mini-stat strong`, `.ai-metric-card__val`) chuyển sang `var(--c-primary-text)` (`#34d399` ở Dark Mode) để đảm bảo độ tương phản > `8:1` trên `#111827`.
     - Các nút submit trong `#form-enter-exam-code` và `#form-join-class` trên mobile nâng lên `min-height: 48px` khớp chiều cao với `.input`.

- **Tiêu chí nghiệm thu (Definition of Done):**
  - Toàn bộ nút/input chính ở `#screen-login` và `#screen-home` (Bước 1, 2, 3) đạt chiều cao `>= 48px`, khoảng cách giữa các thẻ chọn `>= 10px`.
  - Viền trên `.auth-card` bo mượt không bị cắt góc; không còn mảng màu xanh dương/tím cũ lệch tông Emerald.
  - Không tràn khung ngang trên màn hình `360px`, `390px` và `1440px`.

---

### Subtask 3: Màn hình Làm bài (`#screen-quiz`) — Sticky Header/Submit & 3 Dạng Câu Hỏi

- **Files cần sửa:**
  - `css/layout.css` (phần `.screen--quiz`, `.smart-header`, `.container--quiz`, `.quiz-nav`)
  - `css/components.css` (phần `.progress`, `.timer`, `.question-card`, `.option`, `.tf-row`, `.tf-btn`, `.question-card__short`, `.question-card__feedback`, `.palette`)
  - `css/teacher.css` (phần `.option__image`)

- **ID/Class CẤM ĐỤNG:**
  - Header & Điều hướng: `#screen-quiz`, `#quiz-header`, `.smart-header`, `.is-hidden`, `.is-scrolled`, `#btn-quiz-exit`, `#quiz-subject`, `#quiz-progress-text`, `#quiz-timer`, `.is-warning`, `.is-danger`, `.is-unlimited`, `#toggle-view-mode`, `#quiz-progress-bar`, `#quiz-container`, `[data-mode="scroll"]`, `[data-mode="single"]`, `#quiz-nav`, `#btn-prev`, `#quiz-position`, `#btn-next`, `details.palette`, `summary.palette__summary`, `#quiz-palette`, `.palette__item`, `.is-answered`, `.is-correct`, `.is-wrong`, `.is-current`, `#btn-submit`.
  - Templates & Thẻ câu hỏi: `#tpl-question`, `.question-card`, `[data-qid]`, `[data-type]`, `[data-state]`, `.is-active`, `.is-flash`, `.slide-from-right`, `.slide-from-left`, `.question-card__head`, `.question-card__index`, `.question-card__type`, `.question-card__body`, `.question-card__figure`, `.question-card__image`, `.question-card__options`, `#tpl-option`, `button.option`, `[role="radio"]`, `[aria-checked]`, `[data-index]`, `.option__label`, `.option__text`, `.option__image`, `.tf-row`, `.tf-row__content`, `.tf-row__label`, `.tf-row__text`, `.tf-row__actions`, `.tf-btn`, `form.question-card__short`, `.short-input`, `.question-card__feedback`.

- **Yêu cầu thay đổi chi tiết:**
  1. **Thanh Header & Đồng hồ Sticky gọn nhẹ (Không mất đồng hồ khi cuộn):**
     - Tối ưu `.smart-header` gọn gàng (`--smart-header-h: 92px` khi ở đỉnh trang: dòng 1 cao `48px` chứa `#btn-quiz-exit`, `#quiz-subject`, `#quiz-progress-text`, `#quiz-timer`; dòng 2 cao `38px` chứa `#toggle-view-mode` và cài đặt; dưới cùng là `.progress` cao `4px`).
     - **Sửa hành vi `.smart-header.is-hidden` bằng thuần CSS:** Thay vì `transform: translateY(-100%)` làm mất đồng hồ, khi `.smart-header.is-hidden` được JS gắn vào lúc cuộn xuống, giữ nguyên dòng 1 (`#quiz-timer`) + thanh `.progress` ghim cố định trên đỉnh màn hình, chỉ thu gọn `.smart-header__row--tools` (`max-height: 0; opacity: 0; padding: 0; overflow: hidden; pointer-events: none;`). Nhờ đó thanh đồng hồ luôn sticky gọn nhẹ (`~52px`) suốt quá trình làm bài mà không cần sửa 1 dòng JS nào.
     - Cập nhật `scroll-margin-top: calc(var(--smart-header-h) + var(--sp-3) + var(--safe-top))` cho `.question-card` để khi nhảy từ `#quiz-palette` không bị header che khuất tiêu đề câu.
  2. **Nút Nộp bài (`#btn-submit`) & Thanh điều hướng (`#quiz-nav`) Sticky thuận 1 tay:**
     - Ở chế độ cuộn toàn bộ (`body:not(.has-quiz-nav) #screen-quiz #btn-submit`): áp dụng `position: sticky; bottom: calc(10px + var(--safe-bottom)); z-index: var(--z-sticky); min-height: 50px; box-shadow: var(--shadow-lg), var(--shadow-glow);` để nút Nộp bài luôn nổi gọn ở cạnh dưới màn hình, bấm 1 tay dễ dàng bất kỳ lúc nào.
     - Ở chế độ Từng câu (`body.has-quiz-nav`): giữ `#quiz-nav` dính đáy (`position: sticky; bottom: 0;`) với `#btn-prev` và `#btn-next` cao `min-height: 48px`, đồng thời giữ `#btn-submit` ở luồng tĩnh ngay dưới `.palette` để không xảy ra hiện tượng 2 thanh sticky chồng lên nhau.
  3. **Chuẩn hóa 3 dạng câu hỏi (Mobile-First `360px–430px`):**
     - **Nhận diện 3 dạng câu hỏi:** Tạo dấu hiệu màu sắc rõ ràng trên `.question-card__type.badge` theo `article.question-card[data-type]`:
       - `[data-type="mcq"] .question-card__type`: tông Emerald (`var(--c-primary-soft)` / `var(--c-primary-text)`).
       - `[data-type="truefalse"] .question-card__type`: tông Sky/Info (`var(--c-info-soft)` / `var(--c-info)`).
       - `[data-type="short"] .question-card__type`: tông Amber/Warning dịu (`var(--c-warning-soft)` / `var(--c-warning)`).
     - **Dạng 1 — Trắc nghiệm 4 lựa chọn (`.option`):**
       - `.question-card__options` đặt `gap: var(--option-gap)` = **`12px`** (`>= 10px`).
       - Mỗi nút `.option` có `min-height: 52px` (`>= 48px`), `padding: 12px 14px`, chữ `16px` (`--fs-base`), nhãn tròn `.option__label` (`30x30px`) sắc nét.
     - **Dạng 2 — Trắc nghiệm Đúng/Sai (`.tf-row`, `.tf-btn`):**
       - `.question-card[data-type="truefalse"] .question-card__options` đặt `gap: 12px` (`>= 10px`).
       - Nâng `.tf-btn` lên `min-height: 48px`, `min-width: 78px`, `font-size: var(--fs-sm)`; khoảng cách giữa 2 nút Đúng – Sai `.tf-row__actions` đạt `gap: 10px` (`>= 10px`).
       - Trên Mobile (`<= 560px`), `.tf-row` xếp dọc thoáng đãng và `.tf-row__actions` chuyển sang `display: grid; grid-template-columns: 1fr 1fr; gap: 10px; width: 100%;` để 2 nút **Đúng** / **Sai** rộng đều nhau, cao `48px`, cực dễ bấm bằng 1 ngón cái.
     - **Dạng 3 — Trả lời ngắn (`.question-card__short`):**
       - Đặt `gap: 10px`; nâng cả ô `.short-input` lẫn nút `.question-card__short .btn` lên `min-height: 48px` (ghi đè `.btn--sm` bên trong `.question-card__short`), cỡ chữ `16px`. Trên màn cực hẹp (`<= 380px`), cho phép nút xuống dòng full-width nếu cần để ô nhập luôn rộng thoáng.
  4. **Trạng thái Đang chọn / Đúng / Sai rõ ràng, tương phản cao:**
     - **Đang chọn** (`.option[aria-checked="true"]`, `.option.is-selected`, `.tf-btn.is-selected`, `.question-card[data-state="answered"]`): nền `var(--c-primary-soft)`, viền `1.5px solid var(--c-primary-hover)`, nhãn `.option__label` / `.tf-btn.is-selected` nền `#10b981` chữ `#052e16` đậm rõ.
     - **Đúng** (`.option.is-correct`, `.tf-row.is-correct`, `.tf-btn.is-correct`, `.question-card[data-state="correct"]`): nền `var(--c-success-soft)`, viền `1.5px solid var(--c-success-border)`, nhãn/nút nền `var(--c-success-solid)` chữ trắng/đen tương phản cao.
     - **Sai** (`.option.is-wrong`, `.tf-row.is-wrong`, `.tf-btn.is-wrong`, `.question-card[data-state="wrong"]`): nền `var(--c-danger-soft)`, viền `1.5px solid var(--c-danger-border)`, nhãn/nút nền `var(--c-danger-solid)` chữ `#ffffff` rõ nét.
  5. **Ảnh đề bài & Ảnh đáp án tự co giãn, chống chìm nét trên nền tối:**
     - Đảm bảo `.question-card__image` và `.option__image` tuân thủ `max-width: 100%; height: auto; object-fit: contain;`.
     - Đặt nền `.question-card__figure` và `.option__image` bằng `var(--c-figure-bg)` (`#f3f4f6` dịu mắt, không trắng chói `#ffffff`), `padding: 8px`, `border-radius: var(--radius-md)` để mọi ảnh đồ thị/hình học PNG nền trong suốt đều hiển thị nét đen rõ 100%.
  6. **Bảng câu hỏi (`#quiz-palette`):** Nâng `.palette__item` lên `min-height: 44px` (`grid-template-columns: repeat(auto-fill, minmax(44px, 1fr)); gap: 8px;`) và làm rõ viền câu hiện tại `.is-current`.

- **Tiêu chí nghiệm thu (Definition of Done):**
  - Đo DOM thực tế trên `390x844`: mọi nút `.option`, `.tf-btn`, `.short-input`, nút xác nhận trả lời ngắn, `#btn-prev`, `#btn-next`, `#btn-submit` đều có `offsetHeight >= 48px`; khoảng cách giữa các nút đáp án `>= 10px`.
  - Khi cuộn danh sách câu hỏi xuống sâu, đồng hồ `#quiz-timer` + thanh tiến trình vẫn ghim gọn ở đỉnh trang và nút `#btn-submit` ghim gọn ở đáy trang (chế độ cuộn), không che khuất nội dung câu cuối.
  - Cả 3 dạng câu hỏi và 3 trạng thái Đang chọn / Đúng / Sai phân biệt tức thì bằng cả màu nền, độ dày viền và nhãn; ảnh câu hỏi co giãn chuẩn xác, không tràn khung ngang.

---

### Subtask 4: Màn hình Kết quả & Giải thích chi tiết (`#screen-result`)

- **Files cần sửa:**
  - `css/layout.css` (phần `.result-hero`, `.action-grid`, `.review-list`)
  - `css/components.css` (phần `.score-ring`, `.stat-list`, `.stat`, `.sync-status`, `.accordion`, `.ai-result-card`, `.ai-tutor-box`, `.ai-tutor-output`, `.question-card__geogebra`, `.errata-inline-box`)

- **ID/Class CẤM ĐỤNG:**
  - Màn kết quả: `#screen-result`, `.score-ring` *(giữ nguyên cơ chế inline CSS variable `--percent`)*, `.is-good`, `.is-mid`, `.is-low`, `#result-score`, `#result-total`, `#result-percent`, `#result-subject`, `.stat-list`, `#result-correct`, `#result-wrong`, `#result-unanswered`, `#result-time`, `#result-sync-status`, `.is-ok`, `.is-pending`, `.is-error`, `#result-ai-diagnosis`, `#btn-retry-wrong`, `#btn-result-remedial-ai`, `#btn-retry-all`, `#btn-result-home`, `#review-only-wrong`, `#result-review`.
  - Lời giải, Gia sư AI & GeoGebra: `.accordion`, `.accordion__trigger` (`[aria-expanded]`), `.accordion__title`, `.accordion__chevron`, `.accordion__panel`, `.accordion__inner`, `.accordion__text`, `.question-card__geogebra`, `.geogebra-link`, `.geogebra-download`, `.ai-tutor-box`, `.ai-tutor-output`, `.errata-inline-box`, `.errata-flag-btn`, `.errata-inline-form`.

- **Yêu cầu thay đổi chi tiết:**
  1. **Khung Tổng kết Điểm (`.result-hero` & `.score-ring`):**
     - Nâng độ sắc nét vòng điểm `.score-ring` (`160x160px`), nền rãnh chưa đạt dùng `var(--c-surface)`, màu mặc định & `.is-good` rực sáng tông Emerald (`#10b981` / `#34d399`) kèm hào quang nhẹ.
     - Lưới thống kê `.stat-list` trên Mobile `360px–430px` hiển thị lưới `2x2` thoáng (`gap: 10px`), từ `480px+` hiển thị `4` cột đều nhau; nền `.stat` dùng `var(--c-surface)` tách lớp rõ khỏi nền `.panel` (`#111827`).
  2. **Nhóm nút hành động sau thi (`.action-grid`):**
     - Đặt `gap: 10px` (`>= 10px`); đảm bảo cả 4 nút (`#btn-retry-wrong`, `#btn-result-remedial-ai`, `#btn-retry-all`, `#btn-result-home`) có `min-height: 48px`, chữ không bị cắt dòng xấu trên `390px`.
  3. **Khung Xem lại bài làm (`#result-review`) & Lời giải (`.accordion`):**
     - Nâng khoảng cách giữa các thẻ câu hỏi trong `.review-list` lên `gap: 16px`.
     - Nút mở lời giải `.accordion__trigger` đạt `min-height: 48px`, `padding: 12px 16px`; chuyển màu chữ từ vàng chói sang tông Emerald sáng `var(--c-primary-text)` (`#34d399`) đồng bộ thiết kế, có hiệu ứng xoay chevron mượt.
     - Vùng nội dung lời giải `.accordion__inner` khi mở (`aria-expanded="true"`) có `padding: 14px 16px`, `line-height: 1.8`, màu chữ `#f3f4f6` dịu mắt, các khối công thức `.katex-display` cuộn ngang độc lập không đẩy vỡ thẻ.
     - Bộ lọc `#review-only-wrong` (`.checkbox`) tăng vùng chạm `min-height: 44px` dễ tích chọn trên điện thoại.
  4. **Hộp Chẩn đoán AI (`#result-ai-diagnosis`) & Gia sư AI (`.ai-tutor-output`):**
     - Đồng bộ gradient viền Emerald nhẹ cho `.ai-result-card` và thanh nhấn trái `3px solid var(--c-primary)` cho `.ai-tutor-output`; các nút GeoGebra (`.geogebra-link`, `.geogebra-download`) đạt chiều cao chạm chuẩn.

- **Tiêu chí nghiệm thu (Definition of Done):**
  - Vòng điểm `.score-ring` render chính xác theo biến `--percent`, 4 ô thống kê Đúng / Sai / Bỏ trống / Thời gian rõ ràng không lệch hàng trên `390x844`.
  - Mở/đóng `.accordion` lời giải mượt mà, chữ lời giải và công thức KaTeX dễ đọc, không tràn ngang khung thẻ.
  - Cả 4 nút điều hướng lại bài thi đều đạt `min-height >= 48px` và `gap >= 10px`.

---

### Subtask 5: Modal/Popup, Toast & Tinh chỉnh hoàn thiện (Modal/Popup & Polish)

- **Files cần sửa:**
  - `css/components.css` (phần `.modal`, `.segmented`, `.switch`, `.setting-row`, `#guide-dialog`, `.toast-container`, `.toast`)
  - `css/teacher.css` (phần `#qeditor-dialog`, `#student-detail-dialog`, `.qe-opt-row`, `.math-toolbar`, `.analytics-toolbar`, `.blueprint-table-wrap`)

- **ID/Class CẤM ĐỤNG:**
  - Các hộp thoại `<dialog>` & lớp phủ: `#settings-dialog`, `#settings-form`, `[data-action="close-settings"]`, `#set-time`, `#set-time-output`, `input[name="shuffleQuestions"]`, `input[name="shuffleOptions"]`, `input[name="viewMode"]`, `input[name="explainMode"]`, `#settings-sync-note`, `#btn-save-settings`, `#confirm-dialog`, `#confirm-title`, `#confirm-message`, `#confirm-ok`, `#rename-dialog`, `#rename-form`, `[data-action="close-rename"]`, `#rename-input`, `#btn-save-rename`, `#guide-dialog`, `[data-action="close-guide"]`, `#guide-modal-title`, `#guide-modal-subtitle`, `#guide-modal-body`, `#qeditor-dialog`, `#qeditor-form`, `[data-action="close-qeditor"]`, `#qe-part`, `#qe-level`, `[data-math-snippet]`, `#qe-question`, `#qe-question-img-input`, `#qe-question-img-clear`, `#qe-question-img-preview`, `#qe-part1-wrap`, `#qe-options-list`, `#qe-part2-wrap`, `#qe-statements-list`, `#qe-part3-wrap`, `#qe-short-answer`, `#qe-explanation`, `#qe-math-preview`, `#student-detail-dialog`, `[data-action="close-student-detail"]`, `#student-detail-title`, `#student-detail-sub`, `#student-detail-body`, `#geogebra-modal`, `#toast-container`, `.toast`, `.is-leaving`.

- **Yêu cầu thay đổi chi tiết:**
  1. **Chuẩn hóa Bottom-Sheet trên Mobile (`<= 560px`) & Modal căn giữa trên Desktop:**
     - Toàn bộ `dialog.modal` trên Mobile mở từ đáy màn hình (`border-radius: 20px 20px 0 0; max-height: 90dvh;`), phần `.modal__content` có `padding-bottom: calc(var(--sp-4) + var(--safe-bottom))` để nút Lưu/Đồng ý không chạm vạch Home iPhone.
     - Nền `.modal__content` dùng `#111827` (`--c-bg-elevated`) với `border: 1px solid var(--c-border-strong)` và lớp phủ `::backdrop` tối sâu `rgba(4, 6, 12, 0.78)` làm nổi bật hộp thoại.
  2. **Nâng kích thước điều khiển trong Modal & Bộ soạn câu hỏi:**
     - Nâng `.segmented__item span` từ `38px` lên `min-height: 44px`, khi chọn (`input:checked + span`) nổi rõ nền `#111827`, chữ `var(--c-primary-text)` (`#34d399`) và viền `var(--c-primary-ring)`.
     - Các nút trong `.modal__footer .btn` và nút đóng `.modal__header .icon-btn` đạt chuẩn `min-height: 48px` trên Mobile, khoảng cách `gap: 10px`.
     - Trong `css/teacher.css`, nâng `.qe-opt-row__main .input` từ `36px` lên `min-height: 44px` và các nút công thức nhanh `.math-toolbar .btn--sm` lên `min-height: 38px` để dễ chạm sửa đề trên điện thoại/máy tính bảng.
  3. **Toast thông báo & Thanh trạng thái Offline (`#toast-container`, `#net-status`):**
     - Nâng độ tương phản `.toast` trên nền `#1a2333`, viền trái `4px` chuẩn màu trạng thái (`--c-primary`, `--c-success`, `--c-danger`, `--c-warning`); đảm bảo vị trí `top` của `.toast-container` không che khuất đồng hồ `#quiz-timer` khi đang làm bài.
  4. **Kiểm thử tổng thể toàn dự án (Final QA Regression):**
     - Rà soát lại toàn bộ 6 màn hình (`login`, `home`, `quiz`, `result`, `ai`, `teacher`) và 6 `<dialog>` ở hai độ phân giải Mobile (`390x844`, kiểm tra thêm biên hẹp `360x800`) và Desktop (`1440x900`).

- **Tiêu chí nghiệm thu (Definition of Done):**
  - Mọi `<dialog>` mở/đóng mượt mà, cuộn nội dung bên trong `.modal__body` độc lập không kéo trôi nền trang, không bị che khuất bởi bàn phím ảo hay thanh điều hướng đáy.
  - Kiểm tra hoàn tất ở `390x844` và `1440x900`: **0 lỗi Console**, **0 thanh cuộn ngang ngoài ý muốn**, **100% tính năng PWA Offline và chấm điểm 3 dạng câu hỏi hoạt động nguyên vẹn**.
