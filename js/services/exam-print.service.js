/* ==========================================================================
   js/services/exam-print.service.js — Engine in đề thi chuẩn VN (PDF A4 & Word)
   Dùng chung cho cả Teacher Studio (Giáo viên) và App chính (Học sinh).
   - 4 mẫu đề chuẩn thị trường Việt Nam cho Giáo viên + 1 mẫu riêng Học sinh.
   - Phân tách nhận diện thương hiệu:
     + Học sinh: tiêu đề đầu trang mặc định "Tài liệu thuộc web onluyendevbythkc.click"
     + Giáo viên: đề hành chính sạch, chỉ có dòng credit rất nhỏ & mờ ở chân mỗi trang.
   - Hỗ trợ trộn N mã đề độc lập + Bảng đáp án tổng hợp + Thang điểm + Lời giải chi tiết.
   Dev by Thkc
   ========================================================================== */

export const SITE_BRAND_URL = 'onluyendevbythkc.click';
export const STUDENT_BRAND_HEADER = 'Tài liệu ôn luyện thuộc web onluyendevbythkc.click';
export const TEACHER_FOOTER_WATERMARK = 'onluyendevbythkc.click';
export const PRINT_PROFILE_STORAGE_KEY = 'thkc_exam_print_profile_v1';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const SUB_LETTERS = ['a', 'b', 'c', 'd'];

/** Danh sách 4 mẫu in chuẩn Việt Nam cho Giáo viên */
export const TEACHER_PRINT_TEMPLATES = Object.freeze([
  {
    id: 'bo_gddt_2025',
    name: 'Chuẩn Bộ GD&ĐT (THPT 2025)',
    shortDesc: 'Header 2 cột hành chính, khung mã đề, dòng Họ tên & SBD',
    badge: 'Phổ biến nhất',
  },
  {
    id: 'dinh_ki_truong',
    name: 'Kiểm tra Định kì / Học kì',
    shortDesc: 'Có Lớp, Ngày thi và khung chấm Điểm + Lời phê giáo viên',
    badge: 'THCS / THPT',
  },
  {
    id: 'tiet_kiem_15p',
    name: 'Kiểm tra 15 phút / Tiết kiệm giấy',
    shortDesc: 'Header gọn, cỡ chữ 11pt, hỗ trợ chia 2 cột câu hỏi',
    badge: 'Gọn nhẹ',
  },
  {
    id: 'phieu_on_tap',
    name: 'Phiếu ôn tập / Lớp học thêm',
    shortDesc: 'Khung hiện đại, hiện tên giáo viên, lớp, chuyên đề ôn',
    badge: 'Trung tâm',
  },
]);

/** Cấu hình thông tin mẫu in mặc định của Giáo viên */
export const DEFAULT_PRINT_META = Object.freeze({
  templateId: 'bo_gddt_2025',
  department: 'SỞ GD&ĐT ................................',
  school: 'TRƯỜNG THPT ................................',
  examTitle: 'ĐỀ KIỂM TRA ĐỊNH KÌ',
  schoolYear: 'NĂM HỌC 2025 – 2026',
  subject: 'TOÁN HỌC',
  gradeClass: '12',
  duration: '90',
  examDate: '',
  examCodeStart: '101',
  variantCount: 1,
  teacherName: '',
  note: 'Thí sinh không được sử dụng tài liệu. Cán bộ coi thi không giải thích gì thêm.',
  columns: 1,
  includeAnswerKey: true,
  includeSolutions: false,
  includeScoreScale: true,
  exportScope: 'full', // 'full' | 'exam_only' | 'answer_only'
});

/** Escape HTML an toàn */
export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Chuyển xuống dòng thành <br> */
export function formatTextWithBreaks(str) {
  if (!str) return '';
  return escapeHtml(str).replace(/\n/g, '<br>');
}

/** Chuyển LaTeX cơ bản sang HTML/Unicode sạch cho MS Word (.doc) */
export function formatLatexForWord(raw) {
  let text = escapeHtml(raw || '');
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, m) => `<div style="text-align:center; font-style:italic; margin: 3px 0;">${cleanMathExpr(m)}</div>`);
  text = text.replace(/\$([^$]+?)\$/g, (_, m) => `<span style="font-style:italic;">${cleanMathExpr(m)}</span>`);
  return text.replace(/\n/g, '<br>');
}

function cleanMathExpr(m) {
  let s = String(m || '')
    .replace(/\\(?:text|mathrm|mathbf|mathbb|textbf)\{([^}]*)\}/g, '$1')
    .replace(/\^\{([^}]+)\}/g, '<sup>$1</sup>')
    .replace(/\^([0-9a-zA-Z+-])/g, '<sup>$1</sup>')
    .replace(/_\{([^}]+)\}/g, '<sub>$1</sub>')
    .replace(/_([0-9a-zA-Z])/g, '<sub>$1</sub>');

  // Chạy 2 lượt từ trong ra ngoài để xử lý phân số lồng nhau
  for (let pass = 0; pass < 2; pass += 1) {
    s = s
      .replace(/\\(?:d|t)?frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)')
      .replace(/\\sqrt\[([^\]]+)\]\{([^{}]*)\}/g, '<sup>$1</sup>&radic;($2)')
      .replace(/\\sqrt\{([^{}]*)\}/g, '&radic;($1)');
  }

  return s
    .replace(/\\(?:d|t)?frac\{([^}]*)\}\{([^}]*)\}/g, '($1)/($2)')
    .replace(/\\(?:vec|overrightarrow)\{([^}]*)\}/g, '$1&#8407;')
    .replace(/\\widehat\{([^}]*)\}/g, '&#8736;$1')
    .replace(/\\overline\{([^}]*)\}/g, '<span style="text-decoration:overline;">$1</span>')
    .replace(/\^\\circ/g, '&deg;')
    .replace(/\\circ/g, '&deg;')
    .replace(/\\left\s*([.()[\]|{}]?)/g, (_, d) => (d === '.' ? '' : d))
    .replace(/\\right\s*([.()[\]|{}]?)/g, (_, d) => (d === '.' ? '' : d))
    .replace(/\\(sin|cos|tan|cot|arcsin|arccos|arctan|log|ln|lim|max|min|det|deg)\b/g, '$1')
    .replace(/\\int\b/g, '&int;')
    .replace(/\\sum\b/g, '&sum;')
    .replace(/\\infty\b/g, '&infin;')
    .replace(/\\in\b/g, '&isin;')
    .replace(/\\notin\b/g, '&notin;')
    .replace(/\\subset\b/g, '&sub;')
    .replace(/\\cup\b/g, '&cup;')
    .replace(/\\cap\b/g, '&cap;')
    .replace(/\\forall\b/g, '&forall;')
    .replace(/\\exists\b/g, '&exist;')
    .replace(/\\pm\b/g, '&plusmn;')
    .replace(/\\mp\b/g, '&#8723;')
    .replace(/\\parallel\b/g, '&#8741;')
    .replace(/\\angle\b/g, '&ang;')
    .replace(/\\ldots|\\cdots|\\dots/g, '&hellip;')
    .replace(/\\vdots/g, '&#8942;')
    .replace(/\\Omega/g, '&Omega;')
    .replace(/\\alpha/g, '&alpha;')
    .replace(/\\beta/g, '&beta;')
    .replace(/\\gamma/g, '&gamma;')
    .replace(/\\Delta/g, '&Delta;')
    .replace(/\\delta/g, '&delta;')
    .replace(/\\lambda/g, '&lambda;')
    .replace(/\\varphi/g, '&varphi;')
    .replace(/\\phi/g, '&phi;')
    .replace(/\\Phi/g, '&Phi;')
    .replace(/\\pi/g, '&pi;')
    .replace(/\\omega/g, '&omega;')
    .replace(/\\mu/g, '&mu;')
    .replace(/\\times/g, '&times;')
    .replace(/\\cdot/g, '&middot;')
    .replace(/\\approx/g, '&approx;')
    .replace(/\\neq/g, '&ne;')
    .replace(/\\leq|\\le\b/g, '&le;')
    .replace(/\\geq|\\ge\b/g, '&ge;')
    .replace(/\\Rightarrow/g, '&rArr;')
    .replace(/\\Leftrightarrow/g, '&hArr;')
    .replace(/\\rightarrow|\\to\b/g, '&rarr;')
    .replace(/\\perp/g, '&perp;')
    .replace(/\\[,;:! ]/g, ' ')
    .replace(/[{}]/g, '');
}

/** Đọc cấu hình in đã lưu trong localStorage */
export function loadSavedPrintProfile() {
  try {
    const raw = localStorage.getItem(PRINT_PROFILE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PRINT_META };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PRINT_META };
    return { ...DEFAULT_PRINT_META, ...parsed };
  } catch {
    return { ...DEFAULT_PRINT_META };
  }
}

/** Lưu cấu hình trường/giáo viên vào localStorage */
export function savePrintProfile(meta) {
  try {
    const clean = {
      templateId: meta.templateId || DEFAULT_PRINT_META.templateId,
      department: String(meta.department ?? ''),
      school: String(meta.school ?? ''),
      examTitle: String(meta.examTitle ?? ''),
      schoolYear: String(meta.schoolYear ?? ''),
      subject: String(meta.subject ?? ''),
      gradeClass: String(meta.gradeClass ?? ''),
      duration: String(meta.duration ?? ''),
      examDate: String(meta.examDate ?? ''),
      examCodeStart: String(meta.examCodeStart ?? '101'),
      teacherName: String(meta.teacherName ?? ''),
      note: String(meta.note ?? ''),
      columns: Number(meta.columns) === 2 ? 2 : 1,
    };
    localStorage.setItem(PRINT_PROFILE_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
}

/** Chuẩn hóa 1 câu hỏi từ nhiều nguồn khác nhau (app chính / studio / bank) */
export function normalizeQuestionForPrint(q, idx = 0) {
  if (!q || typeof q !== 'object') return null;
  const part = Number(q.part) || (q.type === 'truefalse' ? 2 : q.type === 'short' ? 3 : 1);
  const type = q.type || (part === 2 ? 'truefalse' : part === 3 ? 'short' : 'mcq');

  if (part === 2 || type === 'truefalse') {
    const statements = (Array.isArray(q.statements) ? q.statements : []).map((st, sIdx) => ({
      id: st.id || SUB_LETTERS[sIdx] || String(sIdx + 1),
      text: st.text || st.statement || '',
      answer: typeof st.answer === 'boolean'
        ? st.answer
        : (Array.isArray(q.answer) ? Boolean(q.answer[sIdx]) : false),
    }));
    return {
      id: String(q.id || q.key || `tf_${idx + 1}`),
      part: 2,
      type: 'truefalse',
      question: q.question || q.stem || q.text || '',
      image: q.image || null,
      statements,
      answer: statements.map((s) => s.answer),
      explanation: q.explanation || '',
      level: q.level || '',
      topic: q.topic || '',
    };
  }

  if (part === 3 || type === 'short') {
    const shortAns = Array.isArray(q.answer)
      ? q.answer.map(String)
      : (q.answer !== undefined && q.answer !== null && q.answer !== '' ? [String(q.answer)] : []);
    return {
      id: String(q.id || q.key || `short_${idx + 1}`),
      part: 3,
      type: 'short',
      question: q.question || q.text || '',
      image: q.image || null,
      answer: shortAns,
      explanation: q.explanation || '',
      level: q.level || '',
      topic: q.topic || '',
    };
  }

  // Part 1: MCQ
  const rawOptions = Array.isArray(q.options) ? q.options : [];
  const options = rawOptions.map((opt) => {
    if (typeof opt === 'string') return { text: opt, image: null, shuffle: true };
    return { text: opt?.text || '', image: opt?.image || null, shuffle: opt?.shuffle !== false };
  });

  // Ánh xạ lại vị trí đáp án đúng nếu câu hỏi đã đi qua bộ trộn `shuffle.js` (có `opt.index`)
  let answerIdx = 0;
  if (typeof q.correctIndex === 'number') {
    answerIdx = q.correctIndex;
  } else if (typeof q.answer === 'number') {
    const mappedIdx = rawOptions.findIndex(
      (o) => typeof o === 'object' && o !== null && typeof o.index === 'number' && o.index === q.answer
    );
    answerIdx = mappedIdx >= 0 ? mappedIdx : q.answer;
  }

  return {
    id: String(q.id || q.key || `mcq_${idx + 1}`),
    part: 1,
    type: 'mcq',
    question: q.question || q.text || '',
    image: q.image || null,
    options,
    answer: answerIdx,
    explanation: q.explanation || '',
    level: q.level || '',
    topic: q.topic || '',
  };
}

/** Fisher-Yates shuffle trả về mảng mới */
function shuffleArray(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Trộn 1 câu MCQ nhưng tôn trọng thuộc tính shuffle: false */
function shuffleMcqOptions(q) {
  if (q.part !== 1 || !Array.isArray(q.options) || q.options.length < 2) {
    return { ...q };
  }
  const tagged = q.options.map((opt, idx) => ({
    ...opt,
    _isCorrect: idx === q.answer,
  }));
  const fixedIndices = [];
  const movable = [];
  tagged.forEach((opt, idx) => {
    if (opt.shuffle === false) fixedIndices.push({ idx, opt });
    else movable.push(opt);
  });
  const shuffledMovable = shuffleArray(movable);
  const finalOpts = new Array(tagged.length);
  fixedIndices.forEach(({ idx, opt }) => {
    finalOpts[idx] = opt;
  });
  let mPtr = 0;
  for (let i = 0; i < finalOpts.length; i++) {
    if (!finalOpts[i]) finalOpts[i] = shuffledMovable[mPtr++];
  }
  const newAnswer = finalOpts.findIndex((o) => o._isCorrect);
  return {
    ...q,
    options: finalOpts.map(({ text, image, shuffle }) => ({
      text,
      image: image || null,
      shuffle,
    })),
    answer: newAnswer >= 0 ? newAnswer : 0,
  };
}

/**
 * Tạo N mã đề độc lập từ danh sách câu hỏi chuẩn hóa.
 * Mã đề đầu tiên giữ nguyên thứ tự hiện tại nếu variantCount === 1 & !shuffleFirstVariant.
 * Các mã đề tiếp theo tự động trộn câu hỏi trong từng phần và trộn phương án A/B/C/D.
 */
export function buildExamVariants(rawQuestions, {
  examCodeStart = '101',
  variantCount = 1,
  shuffleFirstVariant = false,
} = {}) {
  const normalized = (rawQuestions || [])
    .map((q, idx) => normalizeQuestionForPrint(q, idx))
    .filter(Boolean);

  const count = Math.max(1, Math.min(8, Number(variantCount) || 1));
  const baseCodeStr = String(examCodeStart || '101').trim() || '101';
  const baseCodeNum = /^\d+$/.test(baseCodeStr) ? Number(baseCodeStr) : null;

  const baseP1 = normalized.filter((q) => q.part === 1);
  const baseP2 = normalized.filter((q) => q.part === 2);
  const baseP3 = normalized.filter((q) => q.part === 3);

  const variants = [];
  for (let v = 0; v < count; v++) {
    const code = baseCodeNum !== null
      ? String(baseCodeNum + v).padStart(baseCodeStr.length, '0')
      : (v === 0 ? baseCodeStr : `${baseCodeStr}-${v + 1}`);

    const shouldShuffle = v > 0 || shuffleFirstVariant;
    const p1 = shouldShuffle ? shuffleArray(baseP1).map(shuffleMcqOptions) : baseP1.map((q) => ({ ...q }));
    const p2 = shouldShuffle ? shuffleArray(baseP2).map((q) => ({ ...q })) : baseP2.map((q) => ({ ...q }));
    const p3 = shouldShuffle ? shuffleArray(baseP3).map((q) => ({ ...q })) : baseP3.map((q) => ({ ...q }));

    variants.push({
      code,
      part1: p1,
      part2: p2,
      part3: p3,
      total: p1.length + p2.length + p3.length,
    });
  }
  return variants;
}

/** Resolve URL ảnh tuyệt đối khi xuất Word */
function resolveImgSrc(src, forWord) {
  if (!src) return '';
  if (forWord && typeof window !== 'undefined') {
    try {
      return new URL(src, window.location.href).href;
    } catch {
      return src;
    }
  }
  return src;
}

/** Định dạng ngày thi thân thiện */
function formatExamDateVN(dateStr) {
  const clean = String(dateStr || '').trim();
  if (!clean) return '';
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return clean;
}

/** Render phần đầu đề (Header) theo mẫu đã chọn và vai trò */
function renderVariantHeader(variant, meta, roleMode) {
  const totalCount = Number(meta.displayTotalCount) || variant.total;
  const durationText = meta.duration ? `${escapeHtml(meta.duration)} phút` : '...... phút';
  const dateText = formatExamDateVN(meta.examDate);

  // ==================== MẪU RIÊNG CHO HỌC SINH ====================
  if (roleMode === 'student') {
    const today = dateText || new Date().toLocaleDateString('vi-VN');
    return `
      <div style="border: 1.5px solid #1e293b; border-radius: 6px; padding: 8px 12px; margin-bottom: 10px; background: #f8fafc;">
        <div style="text-align: center; font-weight: bold; font-size: 11.5pt; text-transform: uppercase; letter-spacing: 0.4px; color: #0f172a; border-bottom: 1px dashed #64748b; padding-bottom: 5px; margin-bottom: 6px;">
          ${escapeHtml(STUDENT_BRAND_HEADER)}
        </div>
        <table style="width: 100%; border-collapse: collapse; font-size: 11pt;">
          <tr>
            <td style="width: 65%; vertical-align: top; padding: 1px 4px 1px 0;">
              <div style="font-weight: bold; font-size: 12pt; text-transform: uppercase;">${escapeHtml(meta.examTitle || 'ĐỀ ÔN LUYỆN TỰ HỌC')}</div>
              <div><strong>Môn / Chủ đề:</strong> ${escapeHtml(meta.subject || 'Tổng hợp')}</div>
            </td>
            <td style="width: 35%; text-align: right; vertical-align: top; padding: 1px 0 1px 4px;">
              <div><strong>Số câu:</strong> ${totalCount} câu</div>
              <div><strong>Thời gian:</strong> ${durationText} &bull; <strong>Ngày:</strong> ${escapeHtml(today)}</div>
            </td>
          </tr>
        </table>
      </div>
      <div style="margin-bottom: 10px; padding-bottom: 5px; border-bottom: 1px solid #000; font-size: 11pt;">
        <strong>Họ và tên:</strong> ........................................................................... &nbsp;&nbsp;
        <strong>Lớp:</strong> ......................
      </div>
    `;
  }

  // ==================== CÁC MẪU CHUẨN VIỆT NAM CHO GIÁO VIÊN ====================
  const tpl = meta.templateId || 'bo_gddt_2025';
  const deptHtml = meta.department
    ? `<div style="font-size: 11pt; text-transform: uppercase;">${escapeHtml(meta.department)}</div>`
    : '';
  const schoolHtml = `<div style="font-weight: bold; font-size: 11.5pt; text-transform: uppercase;">${escapeHtml(meta.school || 'TRƯỜNG THPT')}</div>`;
  const yearHtml = meta.schoolYear
    ? `<div style="font-weight: bold; font-size: 11pt; text-transform: uppercase;">${escapeHtml(meta.schoolYear)}</div>`
    : '';
  const dateLine = dateText ? `<div style="font-size: 10.5pt; font-style: italic;">Ngày thi: ${escapeHtml(dateText)}</div>` : '';
  const classLine = meta.gradeClass ? ` – Lớp ${escapeHtml(meta.gradeClass)}` : '';

  // Mẫu 2: Kiểm tra định kì / Học kì (có khung Điểm & Lời phê)
  if (tpl === 'dinh_ki_truong') {
    return `
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 8px;">
        <tr>
          <td style="width: 45%; text-align: center; vertical-align: top; padding: 2px;">
            ${deptHtml}
            ${schoolHtml}
            <div style="width: 100px; border-bottom: 1px solid #000; margin: 4px auto;"></div>
            <div style="font-size: 10.5pt; font-style: italic;">Đề chính thức (${totalCount} câu)</div>
          </td>
          <td style="width: 55%; text-align: center; vertical-align: top; padding: 2px;">
            <div style="font-weight: bold; font-size: 12pt; text-transform: uppercase;">${escapeHtml(meta.examTitle || 'ĐỀ KIỂM TRA HỌC KÌ')}</div>
            ${yearHtml}
            <div style="font-weight: bold; font-size: 11.5pt;">MÔN: ${escapeHtml(meta.subject || 'TOÁN HỌC')}${classLine}</div>
            <div style="font-size: 11pt; font-style: italic;">Thời gian làm bài: ${durationText} (không kể thời gian phát đề)</div>
            ${dateLine}
            <div style="margin-top: 4px;">
              <span style="border: 1.5px solid #000; padding: 1px 10px; font-weight: bold; font-size: 11pt;">Mã đề: ${escapeHtml(variant.code)}</span>
            </div>
          </td>
        </tr>
      </table>
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 11pt;">
        <tr>
          <td style="border: 1px solid #000; padding: 5px 8px; width: 62%; vertical-align: top;">
            <div><strong>Họ và tên học sinh:</strong> ...........................................................</div>
            <div style="margin-top: 4px;"><strong>Lớp:</strong> ..................... &nbsp;&nbsp;&nbsp; <strong>Số báo danh:</strong> ......................</div>
          </td>
          <td style="border: 1px solid #000; padding: 5px 8px; width: 14%; text-align: center; vertical-align: top;">
            <strong>Điểm</strong>
            <div style="height: 28px;"></div>
          </td>
          <td style="border: 1px solid #000; padding: 5px 8px; width: 24%; vertical-align: top;">
            <strong>Lời phê của giáo viên</strong>
            <div style="height: 28px;"></div>
          </td>
        </tr>
      </table>
    `;
  }

  // Mẫu 3: Kiểm tra 15 phút / Tiết kiệm giấy
  if (tpl === 'tiet_kiem_15p') {
    return `
      <div style="border-bottom: 1.5px solid #000; padding-bottom: 5px; margin-bottom: 8px;">
        <table style="width: 100%; border-collapse: collapse; font-size: 10.5pt;">
          <tr>
            <td style="vertical-align: top; width: 68%;">
              <div style="font-weight: bold; text-transform: uppercase;">${escapeHtml(meta.school || 'TRƯỜNG THPT')} &bull; ${escapeHtml(meta.examTitle || 'KIỂM TRA 15 PHÚT')}</div>
              <div><strong>Môn:</strong> ${escapeHtml(meta.subject || 'TOÁN HỌC')}${classLine} &nbsp;|&nbsp; <strong>Thời gian:</strong> ${durationText}${dateText ? ` &nbsp;|&nbsp; <strong>Ngày:</strong> ${escapeHtml(dateText)}` : ''}</div>
            </td>
            <td style="vertical-align: top; text-align: right; width: 32%;">
              <span style="border: 1px solid #000; padding: 2px 8px; font-weight: bold;">Mã đề: ${escapeHtml(variant.code)}</span>
              <div style="font-size: 10pt; margin-top: 2px;">(${totalCount} câu)</div>
            </td>
          </tr>
        </table>
        <div style="margin-top: 5px; font-size: 10.5pt;">
          <strong>Họ và tên:</strong> ............................................................... &nbsp;
          <strong>Lớp:</strong> ................. &nbsp;
          <strong>Điểm:</strong> ...........
        </div>
      </div>
    `;
  }

  // Mẫu 4: Phiếu ôn tập / Lớp học thêm
  if (tpl === 'phieu_on_tap') {
    return `
      <div style="border: 1.5px solid #000; padding: 8px 12px; margin-bottom: 10px;">
        <table style="width: 100%; border-collapse: collapse; font-size: 11pt;">
          <tr>
            <td style="width: 65%; vertical-align: top;">
              <div style="font-weight: bold; text-transform: uppercase; font-size: 11.5pt;">${escapeHtml(meta.school || 'LỚP ÔN LUYỆN CHUYÊN ĐỀ')}</div>
              <div style="font-weight: bold; font-size: 12.5pt; text-transform: uppercase; margin-top: 2px;">${escapeHtml(meta.examTitle || 'PHIẾU BÀI TẬP ÔN LUYỆN')}</div>
              <div style="margin-top: 2px;">
                <strong>Môn:</strong> ${escapeHtml(meta.subject || 'TOÁN HỌC')}${classLine}
                ${meta.teacherName ? ` &nbsp;&bull;&nbsp; <strong>GV:</strong> ${escapeHtml(meta.teacherName)}` : ''}
              </div>
            </td>
            <td style="width: 35%; text-align: right; vertical-align: top;">
              <div style="display: inline-block; border: 1.5px solid #000; padding: 2px 10px; font-weight: bold;">Mã phiếu: ${escapeHtml(variant.code)}</div>
              <div style="margin-top: 4px; font-size: 10.5pt;">Thời gian: <strong>${durationText}</strong> (${totalCount} câu)</div>
              ${dateText ? `<div style="font-size: 10.5pt;">Ngày: ${escapeHtml(dateText)}</div>` : ''}
            </td>
          </tr>
        </table>
        <div style="margin-top: 6px; padding-top: 5px; border-top: 1px dashed #333; font-size: 11pt;">
          <strong>Họ và tên học sinh:</strong> ............................................................... &nbsp;&nbsp;
          <strong>Lớp / Nhóm:</strong> .........................
        </div>
      </div>
    `;
  }

  // Mẫu 1 (mặc định): Chuẩn Bộ GD&ĐT (THPT 2025)
  return `
    <table style="width: 100%; border-collapse: collapse; margin-bottom: 8px;">
      <tr>
        <td style="width: 46%; text-align: center; vertical-align: top; padding: 2px;">
          ${deptHtml}
          ${schoolHtml}
          <div style="font-size: 10.5pt; font-style: italic; margin-top: 2px;">(Đề thi gồm ${totalCount} câu)</div>
          <div style="width: 110px; border-bottom: 1px solid #000; margin: 4px auto;"></div>
        </td>
        <td style="width: 54%; text-align: center; vertical-align: top; padding: 2px;">
          <div style="font-weight: bold; font-size: 12pt; text-transform: uppercase;">${escapeHtml(meta.examTitle || 'ĐỀ KIỂM TRA ĐỊNH KÌ')}</div>
          ${yearHtml}
          <div style="font-weight: bold; font-size: 11.5pt;">MÔN: ${escapeHtml(meta.subject || 'TOÁN HỌC')}${classLine}</div>
          <div style="font-size: 11pt; font-style: italic;">Thời gian làm bài: ${durationText} (không kể thời gian phát đề)</div>
          ${dateLine}
          <div style="margin-top: 4px;">
            <span style="border: 1.5px solid #000; padding: 2px 12px; font-weight: bold; font-size: 11pt;">Mã đề: ${escapeHtml(variant.code)}</span>
          </div>
        </td>
      </tr>
    </table>
    <div style="margin-bottom: 10px; padding-bottom: 6px; border-bottom: 1px solid #000; font-size: 11.5pt;">
      <strong>Họ và tên thí sinh:</strong> ........................................................................... &nbsp;&nbsp;&nbsp;
      <strong>Số báo danh:</strong> ...........................
    </div>
  `;
}

/** Render nội dung câu hỏi của 1 mã đề (3 phần chuẩn Bộ GD&ĐT) */
function renderVariantBody(variant, meta, forWord) {
  const fmt = (txt) => (forWord ? formatLatexForWord(txt) : formatTextWithBreaks(txt));
  const { part1, part2, part3 } = variant;
  const useTwoCols = !forWord && Number(meta.columns) === 2 && meta.templateId === 'tiet_kiem_15p';
  const bodyWrapperStart = useTwoCols
    ? `<div style="column-count: 2; column-gap: 18px; column-rule: 0.5pt solid #ccc;">`
    : `<div>`;
  let html = bodyWrapperStart;

  if (part1.length > 0) {
    html += `
      <div style="font-weight: bold; margin: 8px 0 6px 0; text-transform: uppercase; break-after: avoid;">
        PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn.
        <span style="font-weight: normal; text-transform: none; font-style: italic;">
          Thí sinh trả lời từ câu 1 đến câu ${part1.length}. Mỗi câu hỏi thí sinh chỉ chọn một phương án.
        </span>
      </div>
    `;
    part1.forEach((q, idx) => {
      const opts = q.options || [];
      const maxLen = Math.max(...opts.map((o) => String(o.text || '').length), 0);
      const cols = useTwoCols ? (maxLen <= 14 ? 2 : 1) : (maxLen <= 18 ? 4 : 2);
      const colWidth = cols === 4 ? '25%' : cols === 2 ? '50%' : '100%';

      let optsTable = `<table style="width: 100%; border-collapse: collapse; margin-top: 3px;">`;
      for (let r = 0; r < opts.length; r += cols) {
        optsTable += `<tr>`;
        for (let c = 0; c < cols; c++) {
          const opt = opts[r + c];
          if (opt) {
            const optImgSrc = opt.image ? resolveImgSrc(opt.image, forWord) : '';
            const optImg = optImgSrc
              ? `<div style="margin-top:3px;"><img src="${escapeHtml(optImgSrc)}" style="max-height:90px;max-width:100%;" /></div>`
              : '';
            optsTable += `<td style="width: ${colWidth}; vertical-align: top; padding: 2px 6px 2px 0;"><strong>${LETTERS[r + c]}.</strong> ${fmt(opt.text)}${optImg}</td>`;
          } else {
            optsTable += `<td style="width: ${colWidth};"></td>`;
          }
        }
        optsTable += `</tr>`;
      }
      optsTable += `</table>`;

      const imgHtml = q.image
        ? `<div style="text-align: center; margin: 5px 0;"><img src="${escapeHtml(resolveImgSrc(q.image, forWord))}" style="max-height: 155px; max-width: 100%;" /></div>`
        : '';

      html += `
        <div class="print-avoid-break" style="margin-bottom: 9px;">
          <div><strong>Câu ${idx + 1}:</strong> ${fmt(q.question)}</div>
          ${imgHtml}
          ${optsTable}
        </div>
      `;
    });
  }

  if (part2.length > 0) {
    html += `
      <div style="font-weight: bold; margin: 12px 0 6px 0; text-transform: uppercase; break-after: avoid;">
        PHẦN II. Câu trắc nghiệm đúng sai.
        <span style="font-weight: normal; text-transform: none; font-style: italic;">
          Thí sinh trả lời từ câu 1 đến câu ${part2.length}. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.
        </span>
      </div>
    `;
    part2.forEach((q, idx) => {
      const imgHtml = q.image
        ? `<div style="text-align: center; margin: 5px 0;"><img src="${escapeHtml(resolveImgSrc(q.image, forWord))}" style="max-height: 155px; max-width: 100%;" /></div>`
        : '';

      const rowsHtml = (q.statements || []).map((st, sIdx) => `
        <tr>
          <td style="border: 1px solid #000; padding: 3px 6px; vertical-align: top;">
            <strong>${SUB_LETTERS[sIdx] || st.id})</strong> ${fmt(st.text)}
          </td>
          <td style="border: 1px solid #000; padding: 3px 6px; width: 72px; text-align: center; vertical-align: middle; font-size: 10.5pt;">
            Đ / S
          </td>
        </tr>
      `).join('');

      html += `
        <div class="print-avoid-break" style="margin-bottom: 11px;">
          <div style="margin-bottom: 4px;"><strong>Câu ${idx + 1}:</strong> ${fmt(q.question)}</div>
          ${imgHtml}
          <table style="width: 100%; border-collapse: collapse; margin-top: 3px;">
            <thead>
              <tr style="background: #f3f4f6;">
                <th style="border: 1px solid #000; padding: 3px 6px; text-align: left; font-size: 10.5pt;">Mệnh đề</th>
                <th style="border: 1px solid #000; padding: 3px 6px; width: 72px; text-align: center; font-size: 10.5pt;">Đúng / Sai</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      `;
    });
  }

  if (part3.length > 0) {
    html += `
      <div style="font-weight: bold; margin: 12px 0 6px 0; text-transform: uppercase; break-after: avoid;">
        PHẦN III. Câu trắc nghiệm trả lời ngắn.
        <span style="font-weight: normal; text-transform: none; font-style: italic;">
          Thí sinh trả lời từ câu 1 đến câu ${part3.length}.
        </span>
      </div>
    `;
    part3.forEach((q, idx) => {
      const imgHtml = q.image
        ? `<div style="text-align: center; margin: 5px 0;"><img src="${escapeHtml(resolveImgSrc(q.image, forWord))}" style="max-height: 155px; max-width: 100%;" /></div>`
        : '';

      html += `
        <div class="print-avoid-break" style="margin-bottom: 9px;">
          <div><strong>Câu ${idx + 1}:</strong> ${fmt(q.question)}</div>
          ${imgHtml}
          <div style="margin-top: 4px; font-style: italic;">Đáp số: ...........................................</div>
        </div>
      `;
    });
  }

  html += `</div>`;

  // Dòng kết thúc chuẩn đề thi VN
  html += `
    <div style="text-align: center; font-weight: bold; margin-top: 14px; font-size: 11.5pt;">
      ----------- HẾT -----------
    </div>
  `;
  if (meta.note) {
    html += `<div style="text-align: center; font-style: italic; font-size: 10pt; margin-top: 2px;">${escapeHtml(meta.note)}</div>`;
  }
  return html;
}

/** Tính gợi ý thang điểm chuẩn Bộ GD&ĐT 2025 */
function renderScoreScaleBox(sampleVariant, meta = null) {
  const counts = meta && meta.displayPartCounts ? meta.displayPartCounts : null;
  const n1 = counts ? Number(counts.part1) || 0 : sampleVariant.part1.length;
  const n2 = counts ? Number(counts.part2) || 0 : sampleVariant.part2.length;
  const n3 = counts ? Number(counts.part3) || 0 : sampleVariant.part3.length;
  const p1Max = +(n1 * 0.25).toFixed(2);
  const p2Max = +(n2 * 1.0).toFixed(2);
  const p3Max = +(n3 * 0.5).toFixed(2);
  const total = +(p1Max + p2Max + p3Max).toFixed(2);

  const lines = [];
  if (n1 > 0) lines.push(`<li><strong>Phần I (${n1} câu):</strong> Mỗi câu trả lời đúng được <strong>0,25 điểm</strong> (tối đa ${p1Max} điểm).</li>`);
  if (n2 > 0) lines.push(`<li><strong>Phần II (${n2} câu):</strong> Đúng 1 ý được <strong>0,1 điểm</strong>; đúng 2 ý được <strong>0,25 điểm</strong>; đúng 3 ý được <strong>0,5 điểm</strong>; đúng cả 4 ý được <strong>1,0 điểm</strong> (tối đa ${p2Max} điểm).</li>`);
  if (n3 > 0) lines.push(`<li><strong>Phần III (${n3} câu):</strong> Mỗi câu trả lời đúng được <strong>0,5 điểm</strong> (tối đa ${p3Max} điểm).</li>`);

  if (!lines.length) return '';
  return `
    <div style="border: 1px solid #333; padding: 6px 10px; margin-bottom: 10px; font-size: 10.5pt; background: #fafafa;">
      <div style="font-weight: bold; margin-bottom: 3px;">QUY ƯỚC THANG ĐIỂM THAM KHẢO (Tổng: ${total} điểm):</div>
      <ul style="margin: 0; padding-left: 18px;">${lines.join('')}</ul>
    </div>
  `;
}

/** Render bảng đáp án của 1 mã đề */
function renderSingleVariantAnswerKey(variant) {
  const { part1, part2, part3 } = variant;
  let html = '';

  if (part1.length > 0) {
    html += `<div style="font-weight: bold; margin: 6px 0 4px 0;">PHẦN I. Trắc nghiệm nhiều phương án</div>`;
    html += `<table style="width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 11pt;">`;
    for (let i = 0; i < part1.length; i += 10) {
      html += `<tr>`;
      for (let j = 0; j < 10; j++) {
        const q = part1[i + j];
        html += `<td style="border: 1px solid #000; padding: 3px 4px; text-align: center;">${q ? `<strong>${i + j + 1}.</strong> ${LETTERS[q.answer] || '?'}` : ''}</td>`;
      }
      html += `</tr>`;
    }
    html += `</table>`;
  }

  if (part2.length > 0) {
    html += `<div style="font-weight: bold; margin: 6px 0 4px 0;">PHẦN II. Trắc nghiệm Đúng / Sai</div>`;
    html += `<table style="width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 11pt;">
      <tr style="background: #f3f4f6;">
        <th style="border: 1px solid #000; padding: 3px 6px; width: 72px;">Câu</th>
        <th style="border: 1px solid #000; padding: 3px 6px;">a)</th>
        <th style="border: 1px solid #000; padding: 3px 6px;">b)</th>
        <th style="border: 1px solid #000; padding: 3px 6px;">c)</th>
        <th style="border: 1px solid #000; padding: 3px 6px;">d)</th>
      </tr>`;
    part2.forEach((q, idx) => {
      const cells = [0, 1, 2, 3].map((sIdx) => {
        const st = (q.statements || [])[sIdx];
        const label = st ? (st.answer ? 'Đúng' : 'Sai') : '-';
        return `<td style="border: 1px solid #000; padding: 3px 6px; text-align: center;">${label}</td>`;
      }).join('');
      html += `<tr><td style="border: 1px solid #000; padding: 3px 6px; text-align: center; font-weight: bold;">Câu ${idx + 1}</td>${cells}</tr>`;
    });
    html += `</table>`;
  }

  if (part3.length > 0) {
    html += `<div style="font-weight: bold; margin: 6px 0 4px 0;">PHẦN III. Trả lời ngắn</div>`;
    html += `<table style="width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 11pt;">`;
    part3.forEach((q, idx) => {
      html += `<tr>
        <td style="border: 1px solid #000; padding: 3px 8px; width: 80px; font-weight: bold;">Câu ${idx + 1}</td>
        <td style="border: 1px solid #000; padding: 3px 8px;">${escapeHtml((q.answer || []).join(' / ') || '—')}</td>
      </tr>`;
    });
    html += `</table>`;
  }

  return html;
}

/** Render Bảng đáp án tổng hợp cho nhiều mã đề (VD: 101, 102, 103, 104) */
function renderMultiVariantSummaryAnswerKey(variants) {
  let html = '';
  const maxP1 = Math.max(...variants.map((v) => v.part1.length), 0);
  const maxP2 = Math.max(...variants.map((v) => v.part2.length), 0);
  const maxP3 = Math.max(...variants.map((v) => v.part3.length), 0);

  if (maxP1 > 0) {
    html += `<div style="font-weight: bold; margin: 6px 0 4px 0;">PHẦN I. Bảng đáp án đối chiếu theo Mã đề</div>`;
    html += `<table style="width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 10.5pt;">
      <thead>
        <tr style="background: #f3f4f6;">
          <th style="border: 1px solid #000; padding: 3px 5px; width: 56px;">Câu</th>
          ${variants.map((v) => `<th style="border: 1px solid #000; padding: 3px 5px;">Mã ${escapeHtml(v.code)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>`;
    for (let i = 0; i < maxP1; i++) {
      html += `<tr>
        <td style="border: 1px solid #000; padding: 2px 5px; text-align: center; font-weight: bold;">${i + 1}</td>
        ${variants.map((v) => {
          const q = v.part1[i];
          return `<td style="border: 1px solid #000; padding: 2px 5px; text-align: center;">${q ? (LETTERS[q.answer] || '?') : '-'}</td>`;
        }).join('')}
      </tr>`;
    }
    html += `</tbody></table>`;
  }

  if (maxP2 > 0) {
    html += `<div style="font-weight: bold; margin: 8px 0 4px 0;">PHẦN II. Đáp án Đúng/Sai theo Mã đề (thứ tự a-b-c-d)</div>`;
    html += `<table style="width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 10.5pt;">
      <thead>
        <tr style="background: #f3f4f6;">
          <th style="border: 1px solid #000; padding: 3px 5px; width: 56px;">Câu</th>
          ${variants.map((v) => `<th style="border: 1px solid #000; padding: 3px 5px;">Mã ${escapeHtml(v.code)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>`;
    for (let i = 0; i < maxP2; i++) {
      html += `<tr>
        <td style="border: 1px solid #000; padding: 2px 5px; text-align: center; font-weight: bold;">Câu ${i + 1}</td>
        ${variants.map((v) => {
          const q = v.part2[i];
          if (!q) return `<td style="border: 1px solid #000; padding: 2px 5px; text-align: center;">-</td>`;
          const compact = (q.statements || []).map((s, sIdx) => `${SUB_LETTERS[sIdx]}:${s.answer ? 'Đ' : 'S'}`).join(' · ');
          return `<td style="border: 1px solid #000; padding: 2px 5px; text-align: center;">${compact}</td>`;
        }).join('')}
      </tr>`;
    }
    html += `</tbody></table>`;
  }

  if (maxP3 > 0) {
    html += `<div style="font-weight: bold; margin: 8px 0 4px 0;">PHẦN III. Đáp án Trả lời ngắn theo Mã đề</div>`;
    html += `<table style="width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 10.5pt;">
      <thead>
        <tr style="background: #f3f4f6;">
          <th style="border: 1px solid #000; padding: 3px 5px; width: 56px;">Câu</th>
          ${variants.map((v) => `<th style="border: 1px solid #000; padding: 3px 5px;">Mã ${escapeHtml(v.code)}</th>`).join('')}
        </tr>
      </thead>
      <tbody>`;
    for (let i = 0; i < maxP3; i++) {
      html += `<tr>
        <td style="border: 1px solid #000; padding: 2px 5px; text-align: center; font-weight: bold;">Câu ${i + 1}</td>
        ${variants.map((v) => {
          const q = v.part3[i];
          return `<td style="border: 1px solid #000; padding: 2px 5px; text-align: center;">${q ? escapeHtml((q.answer || []).join(' / ') || '—') : '-'}</td>`;
        }).join('')}
      </tr>`;
    }
    html += `</tbody></table>`;
  }

  return html;
}

/** Render lời giải chi tiết cho 1 mã đề */
function renderVariantSolutions(variant, forWord) {
  const fmt = (txt) => (forWord ? formatLatexForWord(txt) : formatTextWithBreaks(txt));
  const renderSection = (title, list) => {
    if (!list.length) return '';
    let sHtml = `<div style="font-weight: bold; margin: 8px 0 4px 0;">${title}</div>`;
    list.forEach((q, idx) => {
      sHtml += `
        <div class="print-avoid-break" style="margin-bottom: 7px;">
          <strong>Câu ${idx + 1}:</strong> ${q.explanation ? fmt(q.explanation) : '<em>Chưa có lời giải chi tiết.</em>'}
        </div>
      `;
    });
    return sHtml;
  };
  return `
    <div style="font-weight: bold; margin: 12px 0 6px 0; text-transform: uppercase;">
      HƯỚNG DẪN GIẢI CHI TIẾT (MÃ ĐỀ ${escapeHtml(variant.code)})
    </div>
    ${renderSection('Phần I. Trắc nghiệm nhiều phương án:', variant.part1)}
    ${renderSection('Phần II. Trắc nghiệm Đúng / Sai:', variant.part2)}
    ${renderSection('Phần III. Trả lời ngắn:', variant.part3)}
  `;
}

/**
 * Tạo HTML hoàn chỉnh sẵn sàng in A4 (PDF) hoặc xuất Word (.doc).
 * Sử dụng `table > tfoot` cho bản in trình duyệt để lặp chân trang tự động trên MỌI trang A4.
 *
 * @param {Object} options
 * @param {Array} options.questions - Danh sách câu hỏi
 * @param {'teacher'|'student'} [options.roleMode='teacher']
 * @param {Object} [options.meta={}]
 * @param {boolean} [options.forWord=false]
 * @param {boolean} [options.shuffleFirstVariant=false]
 * @returns {string}
 */
export function buildExamDocumentHTML({
  questions = [],
  roleMode = 'teacher',
  meta = {},
  forWord = false,
  shuffleFirstVariant = false,
} = {}) {
  const safeRole = roleMode === 'teacher' ? 'teacher' : 'student';
  const mergedMeta = { ...DEFAULT_PRINT_META, ...meta };
  const effectiveVariantCount = safeRole === 'teacher' ? (Number(mergedMeta.variantCount) || 1) : 1;
  const variants = buildExamVariants(questions, {
    examCodeStart: mergedMeta.examCodeStart || '101',
    variantCount: effectiveVariantCount,
    shuffleFirstVariant,
  });

  if (!variants.length || variants[0].total === 0) {
    return `<div style="padding: 20px; font-family: 'Times New Roman', serif;">Chưa có câu hỏi nào để in.</div>`;
  }

  const scope = mergedMeta.exportScope || 'full'; // 'full' | 'exam_only' | 'answer_only'
  const showExamBody = scope !== 'answer_only';
  const showAnswerKey = scope === 'answer_only' || (scope === 'full' && mergedMeta.includeAnswerKey !== false);
  const showSolutions = scope !== 'exam_only' && Boolean(mergedMeta.includeSolutions);

  const fontSize = (safeRole === 'teacher' && mergedMeta.templateId === 'tiet_kiem_15p') ? '11pt' : '12pt';
  let contentHtml = '';

  // 1) Phần ĐỀ THI (1 hoặc nhiều mã đề)
  if (showExamBody) {
    variants.forEach((variant, vIdx) => {
      if (vIdx > 0) {
        contentHtml += `<div class="print-page-break" style="page-break-before: always; break-before: page;"></div>`;
      }
      contentHtml += renderVariantHeader(variant, mergedMeta, safeRole);
      contentHtml += renderVariantBody(variant, mergedMeta, forWord);
    });
  }

  // 2) Phần ĐÁP ÁN & HƯỚNG DẪN CHẤM (ngắt trang riêng khi đi kèm đề)
  if (showAnswerKey || showSolutions) {
    if (showExamBody) {
      contentHtml += `<div class="print-page-break" style="page-break-before: always; break-before: page;"></div>`;
    }

    const answerHeading = variants.length > 1
      ? `ĐÁP ÁN &amp; HƯỚNG DẪN CHẤM TỔNG HỢP (${variants.length} MÃ ĐỀ: ${variants.map((v) => escapeHtml(v.code)).join(', ')})`
      : `ĐÁP ÁN &amp; HƯỚNG DẪN CHẤM${safeRole === 'teacher' ? ` – MÃ ĐỀ ${escapeHtml(variants[0].code)}` : ''}`;

    contentHtml += `
      <div style="text-align: center; font-weight: bold; font-size: 13pt; text-transform: uppercase; margin-bottom: 6px;">
        ${answerHeading}
      </div>
      <div style="text-align: center; font-size: 11pt; margin-bottom: 10px;">
        Môn: <strong>${escapeHtml(mergedMeta.subject || 'Tổng hợp')}</strong>
        ${safeRole === 'teacher' && mergedMeta.examTitle ? ` &bull; ${escapeHtml(mergedMeta.examTitle)}` : ''}
      </div>
    `;

    if (safeRole === 'teacher' && mergedMeta.includeScoreScale !== false && showAnswerKey) {
      contentHtml += renderScoreScaleBox(variants[0], mergedMeta);
    }

    if (showAnswerKey) {
      if (variants.length > 1) {
        contentHtml += renderMultiVariantSummaryAnswerKey(variants);
      } else {
        contentHtml += renderSingleVariantAnswerKey(variants[0]);
      }
    }

    if (showSolutions) {
      // Nếu có nhiều mã đề, in lời giải theo mã đề đầu tiên để tránh trùng lặp hàng chục trang
      contentHtml += renderVariantSolutions(variants[0], forWord);
    }
  }

  // 3) Chân trang lặp lại trên MỌI trang in A4
  const footerCellHtml = safeRole === 'teacher'
    ? `<div style="text-align: right; font-size: 7.5pt; color: #9ca3af; opacity: 0.45; letter-spacing: 0.2px; padding-top: 6px;">
         ${escapeHtml(TEACHER_FOOTER_WATERMARK)}
       </div>`
    : `<div style="text-align: center; font-size: 8.5pt; color: #475569; border-top: 0.5pt solid #cbd5e1; padding-top: 4px; margin-top: 6px;">
         ${escapeHtml(STUDENT_BRAND_HEADER)}
       </div>`;

  // Với Word (.doc), trả trực tiếp nội dung + chân trang cuối (Word hỗ trợ mso-footer riêng)
  if (forWord) {
    return `
      <div style="font-family: 'Times New Roman', Times, serif; font-size: ${fontSize}; color: #000; line-height: 1.4;">
        ${contentHtml}
        <div style="margin-top: 14px;">${footerCellHtml}</div>
      </div>
    `;
  }

  // Với PDF in trình duyệt: mỗi khối là 1 <tr> riêng để không kẹt ngắt trang A4
  return `
    <table class="exam-print-shell" style="width: 100%; border-collapse: collapse; font-family: 'Times New Roman', Times, serif; font-size: ${fontSize}; color: #000; line-height: 1.4;">
      <tbody>
        <tr>
          <td style="padding: 0; border: none; vertical-align: top;">
            ${contentHtml}
          </td>
        </tr>
      </tbody>
      <tfoot style="display: table-footer-group;">
        <tr>
          <td style="padding: 0; border: none;">
            ${footerCellHtml}
          </td>
        </tr>
      </tfoot>
    </table>
  `;
}

/** Tạo tên file xuất Word (.doc) an toàn không dấu */
export function buildWordFilename(meta = {}) {
  const rawSubject = String(meta.subject || 'De_Thi').trim();
  const scopeTag = meta.exportScope === 'answer_only' ? '_Dap_An' : '';
  const codeTag = meta.examCodeStart ? `_Ma${String(meta.examCodeStart).trim()}` : '';
  const slug = rawSubject
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, (c) => (c === 'đ' ? 'd' : 'D'))
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Da_Mon';
  return `De_Thi_${slug}${codeTag}${scopeTag}.doc`;
}

/** Tải xuống file Word (.doc) */
export function downloadExamWord({ questions, roleMode = 'teacher', meta = {}, shuffleFirstVariant = false }) {
  const bodyContent = buildExamDocumentHTML({
    questions,
    roleMode,
    meta,
    forWord: true,
    shuffleFirstVariant,
  });
  const filename = buildWordFilename(meta);
  const docTitle = filename.replace(/\.doc$/i, '').replace(/_/g, ' ');
  const footerText = roleMode === 'teacher' ? TEACHER_FOOTER_WATERMARK : STUDENT_BRAND_HEADER;

  const wordHtml = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office"
          xmlns:w="urn:schemas-microsoft-com:office:word"
          xmlns="http://www.w3.org/TR/REC-html40">
    <head>
      <meta charset="utf-8" />
      <title>${escapeHtml(docTitle)}</title>
      <!--[if gte mso 9]>
      <xml>
        <w:WordDocument>
          <w:View>Print</w:View>
          <w:Zoom>100</w:Zoom>
          <w:DoNotOptimizeForBrowser/>
        </w:WordDocument>
      </xml>
      <![endif]-->
      <style>
        @page Section1 {
          size: 21cm 29.7cm;
          margin: 1.5cm 1.5cm 1.5cm 1.5cm;
          mso-header-margin: 1cm;
          mso-footer-margin: 0.8cm;
          mso-footer: f1;
        }
        div.Section1 { page: Section1; }
        p.MsoFooter, li.MsoFooter, div.MsoFooter {
          margin: 0;
          font-family: "Times New Roman", Times, serif;
          font-size: 7.5pt;
          color: #a0a0a0;
          text-align: right;
        }
        body {
          font-family: "Times New Roman", Times, serif;
          font-size: 12pt;
          color: #000000;
        }
      </style>
    </head>
    <body>
      <div class="Section1">
        ${bodyContent}
      </div>
      <div style="mso-element:footer" id="f1">
        <p class="MsoFooter">${escapeHtml(footerText)}</p>
      </div>
    </body>
    </html>
  `;

  const blob = new Blob(['\ufeff', wordHtml], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return filename;
}

/** Render vào vùng in ẩn, chạy KaTeX và kích hoạt window.print() */
export async function printExamToPdf({
  printAreaEl,
  questions,
  roleMode = 'teacher',
  meta = {},
  shuffleFirstVariant = false,
  renderMathFn = null,
}) {
  if (!printAreaEl) return;
  printAreaEl.innerHTML = buildExamDocumentHTML({
    questions,
    roleMode,
    meta,
    forWord: false,
    shuffleFirstVariant,
  });

  if (typeof renderMathFn === 'function') {
    renderMathFn(printAreaEl);
  } else if (typeof window !== 'undefined' && typeof window.renderMathInElement === 'function') {
    window.renderMathInElement(printAreaEl, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
        { left: '\\(', right: '\\)', display: false },
        { left: '\\[', right: '\\]', display: true },
      ],
      throwOnError: false,
    });
  }

  // Đợi font KaTeX và toàn bộ ảnh tải xong (tối đa 2.5s) trước khi mở hộp thoại in
  const imgs = Array.from(printAreaEl.querySelectorAll('img')).map((img) => {
    if (img.complete) return Promise.resolve();
    return new Promise((res) => {
      img.addEventListener('load', res, { once: true });
      img.addEventListener('error', res, { once: true });
    });
  });
  const fontsReady = typeof document !== 'undefined' && document.fonts?.ready ? document.fonts.ready : Promise.resolve();
  await Promise.race([
    Promise.all([fontsReady, ...imgs]),
    new Promise((res) => setTimeout(res, 2500)),
  ]);
  await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  window.print();
}

// Cho phép các trang non-module (như teacher_studio.html) truy cập trực tiếp
if (typeof window !== 'undefined') {
  window.ExamPrintService = {
    SITE_BRAND_URL,
    STUDENT_BRAND_HEADER,
    TEACHER_FOOTER_WATERMARK,
    TEACHER_PRINT_TEMPLATES,
    DEFAULT_PRINT_META,
    loadSavedPrintProfile,
    savePrintProfile,
    normalizeQuestionForPrint,
    buildExamVariants,
    buildExamDocumentHTML,
    buildWordFilename,
    downloadExamWord,
    printExamToPdf,
  };
}
