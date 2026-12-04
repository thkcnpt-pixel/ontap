/* ==========================================================================
   js/ui/guide-modal.js — Hướng dẫn sử dụng chuyên biệt theo vai trò
   - Chế độ Học sinh: chỉ hiện hướng dẫn dành cho Học sinh (5 mục rõ ràng).
   - Chế độ Giáo viên: chỉ hiện hướng dẫn dành cho Giáo viên (5 mục rõ ràng).
   Dev by Thkc
   ========================================================================== */

import { getState } from '../core/state.js';

const STUDENT_GUIDE_SECTIONS = [
  {
    icon: '📚',
    title: '1. Tự luyện theo Môn, Chuyên đề & Mức độ',
    items: [
      'Bước 1: Chọn môn học (Toán, Vật lý, Tin học, Tiếng Anh) tại trang chủ.',
      'Bước 2: Chọn chuyên đề cần ôn và mức độ phù hợp (Nhận biết, Thông hiểu, Vận dụng, Vận dụng cao) hoặc chọn "Tất cả".',
      'Bước 3: Tích chọn các dạng câu hỏi muốn luyện (Phần I, Phần II, Phần III), chọn số lượng câu hoặc chế độ Đề Chuẩn THPT 2025, tùy chỉnh thời gian rồi bấm "Bắt đầu làm bài".',
    ],
  },
  {
    icon: '🏫',
    title: '2. Tham gia Lớp học & Nhập Mã đề thi 6 số',
    items: [
      'Vào thi ngay bằng mã đề: Nhập mã đề 6 số do giáo viên cung cấp vào ô "Nhập Mã Đề Thi Online" và bấm "Vào thi".',
      'Tham gia lớp học: Nhập họ tên thật và Mã lớp 6 ký tự, sau đó bấm "Xin vào lớp". Khi giáo viên duyệt, các đề giao riêng cho lớp sẽ tự động hiển thị.',
    ],
  },
  {
    icon: '✅',
    title: '3. Cách tính điểm 3 dạng câu hỏi chuẩn Bộ GD&ĐT',
    items: [
      'Phần I (Trắc nghiệm 4 lựa chọn): Chọn 1 đáp án đúng (A, B, C hoặc D) — đúng được 0.25 điểm.',
      'Phần II (Đúng / Sai 4 mệnh đề a, b, c, d): Đúng 1 ý = 0.1đ · Đúng 2 ý = 0.25đ · Đúng 3 ý = 0.5đ · Đúng cả 4 ý = 1.0đ.',
      'Phần III (Trả lời ngắn): Nhập số kết quả (chấp nhận cả dấu phẩy "," và dấu chấm "." thập phân, ví dụ 1,5 hoặc 1.5).',
    ],
  },
  {
    icon: '🧠',
    title: '4. Xem Phân tích AI, Giải thích lỗi sai & Ôn lại',
    items: [
      'Sau mỗi bài làm, mở "Hồ sơ năng lực AI" để xem biểu đồ điểm mạnh / điểm yếu và bấm "Sinh đề AI lấp lỗ hổng" để luyện đúng phần còn yếu.',
      'Ở màn hình Kết quả, bạn có thể bấm "Chỉ làm lại câu sai", xem lời giải chi tiết, mở mô hình 3D GeoGebra (với câu Hình học) hoặc bấm "Báo lỗi câu hỏi" nếu phát hiện sai sót.',
    ],
  },
  {
    icon: '⚙️',
    title: '5. Cài đặt làm bài, Chế độ Sáng/Tối & Học Offline',
    items: [
      'Bấm biểu tượng ☀️ / 🌙 trên thanh trên cùng để chuyển đổi giữa chế độ Tối dịu mắt ban đêm và chế độ Sáng ban ngày.',
      'Bấm ⚙️ để chọn chế độ hiển thị (Từng câu có vuốt ngang hoặc Cuộn toàn bài), thời gian làm bài và hiển thị đáp án ngay.',
      'Các chuyên đề bạn đã mở sẽ được lưu đệm để có thể ôn tập ngay cả khi mất mạng; điểm số sẽ tự đồng bộ khi có mạng trở lại.',
    ],
  },
];

const TEACHER_GUIDE_SECTIONS = [
  {
    icon: '🏫',
    title: '1. Tạo Lớp học, Duyệt học sinh & Giới hạn 5 lớp',
    items: [
      'Tại tab "Lớp học", nhập tên lớp, chọn môn học và bấm "+ Tạo lớp" để nhận Mã lớp 6 ký tự gửi cho học sinh.',
      'Mỗi giáo viên được quản lý tối đa 5 lớp học cùng lúc. Khi đạt 5/5 lớp, hãy bấm "Xóa lớp" ở lớp cũ đã hoàn thành để tạo lớp mới.',
      'Khi học sinh gửi yêu cầu vào lớp, bấm "Duyệt" hoặc "Từ chối" trực tiếp ngay trên thẻ lớp học.',
    ],
  },
  {
    icon: '📋',
    title: '2. Thiết kế Đề thi theo Ma trận & Phát hành Mã đề 6 số',
    items: [
      'Tại tab "Tạo đề Ma trận", chọn mẫu nhanh (THPT Toán, Lý/Tin, 45 phút, 15 phút) hoặc tự thêm từng dòng Chuyên đề × Phần I/II/III × Mức độ (NB/TH/VD/VDC).',
      'Bấm "Sinh & Xem Trước Bộ Câu Hỏi" để kiểm tra đề trước khi giao; bạn có thể ghim câu tâm đắc hoặc bấm "Đổi câu" để thay từng câu lẻ.',
      'Bấm "Phát Hành Đề Online" để cấp Mã đề 6 số cho học sinh thi trực tuyến có bấm giờ, hoặc bấm "Đẩy sang Kho & Xuất Đề In A4" để in ra giấy.',
    ],
  },
  {
    icon: '📝',
    title: '3. Tự đưa đề riêng (.docx, JSON) & Gắn ảnh câu hỏi / đáp án',
    items: [
      'Tại tab "Đưa đề riêng", tải trực tiếp file Word (.docx) — hệ thống tự chuyển công thức Word Equation sang KaTeX, tự rút ảnh và tự nhận đáp án gạch chân/tô đỏ (không tốn token ảnh). Nếu dùng MathType cũ, bấm MathType → Toggle TeX trong Word trước khi lưu.',
      'Với đề giấy/PDF, mở mục "Mẹo đưa đề có đáp án chuẩn nhất" để sao chép Prompt gửi sang Gemini cá nhân rồi dán kết quả vào web.',
      'Bật "Cho phép đóng góp câu hỏi" để hệ thống tự lọc trùng, phân loại và mở khóa báo cáo năng lực AI chuyên sâu cho đề thi (nếu tắt sẽ chỉ hiển thị thống kê điểm số cơ bản).',
    ],
  },
  {
    icon: '🖨️',
    title: '4. Trộn mã đề & Xuất file in A4 (PDF / Word)',
    items: [
      'Mở tab "Kho & Xuất Đề In A4" ngay trong Không gian Giáo viên để soạn và trộn đề in ấn.',
      'Chọn câu hỏi từ ngân hàng (hoặc nhận tự động từ Ma trận đề), bấm "Xuất PDF A4" hoặc "Xuất Word (.doc)" với nhiều mã đề trộn độc lập.',
    ],
  },
  {
    icon: '📊',
    title: '5. Xem thống kê lớp, Xuất bảng điểm CSV & Xử lý báo lỗi',
    items: [
      'Tại tab "Thống kê & Kiểm duyệt", chọn đề đã phát hành để xem bảng điểm, phân nhóm năng lực học sinh và tải file bảng điểm CSV.',
      'Theo dõi danh sách báo lỗi câu hỏi từ học sinh/giáo viên và duyệt câu hỏi ứng viên ngay trong cùng một màn hình.',
    ],
  },
];

function renderGuideContent(mode) {
  const isTeacher = mode === 'teacher';
  const titleEl = document.getElementById('guide-modal-title');
  const subtitleEl = document.getElementById('guide-modal-subtitle');
  const bodyEl = document.getElementById('guide-modal-body');
  if (!bodyEl) return;

  if (titleEl) {
    titleEl.textContent = isTeacher
      ? 'Hướng dẫn sử dụng — Chế độ Giáo viên'
      : 'Hướng dẫn sử dụng — Chế độ Học sinh';
  }
  if (subtitleEl) {
    subtitleEl.textContent = isTeacher
      ? 'Các thao tác quản lý lớp học, ra đề online và chấm điểm dành cho Giáo viên.'
      : 'Các bước tự luyện, vào lớp học và làm đề thi trực tuyến dành cho Học sinh.';
  }

  const sections = isTeacher ? TEACHER_GUIDE_SECTIONS : STUDENT_GUIDE_SECTIONS;
  bodyEl.innerHTML = '';

  sections.forEach((sec, idx) => {
    const details = document.createElement('details');
    details.className = 'guide-section';
    if (idx === 0) details.open = true;

    const summary = document.createElement('summary');
    summary.className = 'guide-section__summary';
    const iconSpan = document.createElement('span');
    iconSpan.className = 'guide-section__icon';
    iconSpan.textContent = sec.icon;
    const titleSpan = document.createElement('span');
    titleSpan.className = 'guide-section__title';
    titleSpan.textContent = sec.title;
    summary.append(iconSpan, titleSpan);

    const list = document.createElement('ul');
    list.className = 'guide-section__list';
    sec.items.forEach((txt) => {
      const li = document.createElement('li');
      li.textContent = txt;
      list.appendChild(li);
    });

    details.append(summary, list);
    bodyEl.appendChild(details);
  });
}

export function openGuideModal(explicitMode) {
  const dialog = document.getElementById('guide-dialog');
  if (!dialog) return;

  const user = getState('user');
  const mode = explicitMode || (user?.viewRole === 'teacher' ? 'teacher' : 'student');
  renderGuideContent(mode);

  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  document.body.classList.add('is-locked');
}

export function closeGuideModal() {
  const dialog = document.getElementById('guide-dialog');
  if (!dialog) return;
  if (dialog.open && typeof dialog.close === 'function') {
    dialog.close();
  } else {
    dialog.removeAttribute('open');
  }
  document.body.classList.remove('is-locked');
}

export function initGuideModal() {
  const dialog = document.getElementById('guide-dialog');
  if (!dialog) return;

  document.addEventListener('click', (e) => {
    const openBtn = e.target?.closest?.('[data-action="open-guide"]');
    if (openBtn) {
      openGuideModal(openBtn.dataset.guideMode || undefined);
      return;
    }
    if (e.target?.closest?.('[data-action="close-guide"]')) {
      closeGuideModal();
    }
  });

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) closeGuideModal();
  });

  dialog.addEventListener('close', () => {
    document.body.classList.remove('is-locked');
  });
}
