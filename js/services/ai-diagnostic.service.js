import { targets, eligible, prepareEvidence, recordReferenceExam, confidence, forecast } from './learning-evidence.js';
import { ensureTaxonomyLoaded, getReferencePacks } from './data.service.js';
/* ==========================================================================
   js/services/ai-diagnostic.service.js — Lõi AI Đánh Giá Năng Lực & Tự Học Liên Tục
   - Thuật toán 1: Bayesian Knowledge Tracing (BKT) — Cập nhật xác suất thành thạo
     P(L_t) sau mỗi câu hỏi học sinh làm (càng làm nhiều càng hội tụ chính xác).
   - Thuật toán 2: Item Response Theory (IRT 2PL/Elo) + Crowd Calibration —
     Tự động hiệu chỉnh độ khó thực tế của câu hỏi từ dữ liệu đám đông (10.000 users).
   - Thuật toán 3: Micro-Cognitive Statement Diagnosis — Phân tích đứt gãy tư duy
     ở 4 mệnh đề Đúng/Sai (a: Nhận biết -> b: Thông hiểu -> c: Vận dụng -> d: Vận dụng cao).
   - Thuật toán 4: 6 Khuôn Mẫu Lỗi Sai Đã Huấn Luyện (Pre-trained Error Archetypes).
   - Thuật toán 5: Adaptive Remedial Generator & Gemini Socratic Tutor.
   Dev by Thkc
   ========================================================================== */

import {
  auth,
  db,
  COLLECTIONS,
  doc,
  getDoc,
  setDoc,
  getDocs,
  collection,
  query,
  limit,
  serverTimestamp,
  increment,
} from '../core/firebase.js';

import { getState, setState } from '../core/state.js';
import {
  getSavedGeminiKey,
  saveGeminiKey,
  invokeGeminiSingleKeyWithRetry,
} from '../core/ai-config.js';
import { isOnline, withTimeout, enqueue, registerFlusher } from './offline.service.js';
import { loadQuestions, inferTopicFromQuestion, getSubjectTopicsMeta } from './data.service.js';

function ensureSubjectLongitudinalLite(model, subj, createIfMissing = false) {
  const empty = {
    longitudinal: { testsCompleted: 0, knowledgeNodes: {}, lastSessionDiff: null },
    graphTopicStats: {},
    graphOpStats: {
      modeling: { attempts: 0, correct: 0 },
      calculation: { attempts: 0, correct: 0 },
      spatial: { attempts: 0, correct: 0 },
    },
  };
  if (!model || typeof model !== 'object') return empty;
  if (!createIfMissing && (!model.subjects || !model.subjects[subj])) {
    if (subj === 'toan' && model.longitudinal && (model.longitudinal.testsCompleted || 0) > 0) {
      return {
        longitudinal: model.longitudinal,
        graphTopicStats: model.graphTopicStats || {},
        graphOpStats: model.graphOpStats || empty.graphOpStats,
      };
    }
    return empty;
  }
  const br = model.subjects?.[subj];
  if (br && typeof br === 'object') {
    if (!br.longitudinal || typeof br.longitudinal !== 'object') {
      br.longitudinal = subj === 'toan' && model.longitudinal ? { ...model.longitudinal } : { ...empty.longitudinal };
    }
    if (!br.graphTopicStats || typeof br.graphTopicStats !== 'object') {
      br.graphTopicStats = subj === 'toan' && model.graphTopicStats ? { ...model.graphTopicStats } : {};
    }
    if (!br.graphOpStats || typeof br.graphOpStats !== 'object') {
      br.graphOpStats = subj === 'toan' && model.graphOpStats ? { ...model.graphOpStats } : { ...empty.graphOpStats };
    }
    return br;
  }
  return empty;
}

const AI_STORAGE_PREFIX = 'thkc_ai_model_';
const LOCAL_TEACHER_EXAMS_KEY = 'thkc_teacher_custom_exams_v1';

async function writeAiModelRemote(payload, uid) {
  if (!uid || !payload) return;
  await setDoc(doc(db, COLLECTIONS.USERS, uid), { aiModel: payload, aiUpdatedAt: serverTimestamp() }, { merge: true });
}

registerFlusher('aiModel', writeAiModelRemote);

/* --------------------------------------------------------------------------
   1. BỘ THAM SỐ KHUÔN MẪU ĐÃ HUẤN LUYỆN (PRE-TRAINED BKT & IRT PRIORS)
   -------------------------------------------------------------------------- */

/**
 * Tham số Bayesian Knowledge Tracing (BKT) chuẩn hóa cho từng mức độ nhận thức:
 * - pInit (P(L_0)): Xác suất nắm kiến thức ban đầu trước khi huấn luyện
 * - pTransit (P(T)): Tốc độ học tăng thêm sau mỗi câu được xem lời giải
 * - pSlip (P(S)): Xác suất đã hiểu bài nhưng sơ suất làm sai
 * - pGuess (P(G)): Xác suất chưa hiểu bài nhưng đoán mò trúng
 */
export const BKT_PRIORS = Object.freeze({
  NB:  { label: 'Nhận biết',     weight: 1.0, pInit: 0.62, pTransit: 0.14, pSlip: 0.08, pGuess: 0.25 },
  TH:  { label: 'Thông hiểu',    weight: 1.5, pInit: 0.50, pTransit: 0.12, pSlip: 0.10, pGuess: 0.22 },
  VD:  { label: 'Vận dụng',      weight: 2.5, pInit: 0.36, pTransit: 0.10, pSlip: 0.12, pGuess: 0.15 },
  VDC: { label: 'Vận dụng cao',  weight: 4.0, pInit: 0.22, pTransit: 0.08, pSlip: 0.14, pGuess: 0.08 },
});

/**
 * 6 Khuôn mẫu lỗi sai điển hình đã được huấn luyện (Pre-trained Error Archetypes).
 */
export const ERROR_ARCHETYPES = Object.freeze({
  CONCEPT_GAP: {
    id: 'CONCEPT_GAP',
    name: 'Hổng kiến thức & công thức nền tảng',
    icon: '🧱',
    severity: 'high',
    color: '#f7768e',
    description: 'Sai nhiều ở các câu Nhận biết / Thông hiểu (Phần I và mệnh đề a, b Phần II).',
    remedy: 'Cần ôn lại định nghĩa, bảng công thức gốc và làm các bài tập cơ bản trước khi giải bài tổng hợp.',
  },
  APPLICATION_DROP: {
    id: 'APPLICATION_DROP',
    name: 'Đứt gãy tư duy bước Vận dụng (Mệnh đề c, d)',
    icon: '📉',
    severity: 'medium',
    color: '#e0af68',
    description: 'Nắm vững lý thuyết ở mệnh đề a, b nhưng bị kẹt khi ghép nhiều bước giải ở mệnh đề c, d hoặc bài toán thực tế.',
    remedy: 'Luyện phương pháp phân rã bài toán thành các bước trung gian và tập trung đọc kỹ lời giải của mệnh đề c, d.',
  },
  CALCULATION_TRAP: {
    id: 'CALCULATION_TRAP',
    name: 'Sập bẫy biến đổi tính toán & đơn vị',
    icon: '⚠️',
    severity: 'medium',
    color: '#ff9e64',
    description: 'Dành nhiều thời gian suy nghĩ (> 90 giây/câu) nhưng sai ở bước điền đáp án ngắn (Phần III) hoặc nhầm dấu/cận.',
    remedy: 'Kiểm tra kỹ đơn vị, điều kiện xác định, dấu trị tuyệt đối và quy tắc làm tròn số thập phân ở Phần III.',
  },
  RUSH_GUESSING: {
    id: 'RUSH_GUESSING',
    name: 'Tâm lý vội vàng / Đoán mò chưa đọc kỹ đề',
    icon: '⚡',
    severity: 'high',
    color: '#bb9af7',
    description: 'Trả lời sai với thời gian phản hồi cực ngắn (< 12 giây/câu), bỏ qua các dữ kiện quan trọng trong giả thiết.',
    remedy: 'Dành tối thiểu 25–40 giây gạch chân các từ khóa ("không đúng", "nhỏ nhất", đơn vị đo) trước khi chốt đáp án.',
  },
  SPATIAL_3D_GAP: {
    id: 'SPATIAL_3D_GAP',
    name: 'Hạn chế tưởng tượng hình học & mô hình 3D',
    icon: '🧊',
    severity: 'medium',
    color: '#7dcfff',
    description: 'Tỷ lệ sai cao ở các câu hỏi Tích phân thể tích vật thể tròn xoay, tọa độ không gian Oxyz hoặc góc/khoảng cách.',
    remedy: 'Mở mô hình tương tác GeoGebra 3D đi kèm mỗi câu hỏi để xoay khối đa diện/khối tròn xoay và quan sát thiết diện.',
  },
  FORGETTING_DECAY: {
    id: 'FORGETTING_DECAY',
    name: 'Hao hụt trí nhớ theo đường cong Ebbinghaus',
    icon: '⏳',
    severity: 'low',
    color: '#7aa2f7',
    description: 'Chuyên đề từng đạt điểm cao trước đây nhưng đã quá 7–14 ngày chưa ôn tập lại dẫn đến giảm xác suất phản xạ.',
    remedy: 'Sử dụng tính năng "Đề AI Lấp Lỗ Hổng" để ôn tập ngắt quãng (Spaced Repetition) 10 câu/ngày.',
  },
});

/**
 * Bản đồ Trục Năng Lực chuẩn cho từng môn (dùng để vẽ Biểu đồ Radar 6 trục).
 */
export const SUBJECT_SKILL_AXES = Object.freeze({
  toan: [
    { id: 'chuong_1', label: 'Đạo hàm & Hàm số', short: 'Hàm số' },
    { id: 'chuong_2', label: 'Nguyên hàm & Tích phân', short: 'Tích phân' },
    { id: 'chuong_3', label: 'Tổ hợp & Xác suất', short: 'Xác suất' },
    { id: 'chuong_4', label: 'Đồ thị, Dãy số & Tài chính', short: 'Toán thực tế' },
    { id: 'chuong_5', label: 'Tọa độ không gian Oxyz', short: 'Hệ Oxyz' },
    { id: 'chuong_6', label: 'Hình học không gian', short: 'Hình không gian' },
  ],
  vatly: [
    { id: 'vl_nhiet', label: 'Vật lí Nhiệt & Khí lí tưởng', short: 'Nhiệt & Khí' },
    { id: 'vl_tu', label: 'Từ trường & Cảm ứng điện từ', short: 'Từ trường' },
    { id: 'vl_hatnhan', label: 'Vật lí Hạt nhân & Phóng xạ', short: 'Hạt nhân' },
    { id: 'vl_daodong', label: 'Dao động & Sóng cơ/điện từ', short: 'Dao động & Sóng' },
    { id: 'vl_thucnghiem', label: 'Thí nghiệm & Đồ thị Vật lí', short: 'Thí nghiệm' },
    { id: 'vl_tonghop', label: 'Bài toán Vận dụng thực tế', short: 'Thực tế' },
  ],
  tinhoc: [
    { id: 'th_csdl', label: 'Cơ sở dữ liệu & SQL', short: 'CSDL & SQL' },
    { id: 'th_html', label: 'Thiết kế Web HTML & CSS', short: 'HTML/CSS' },
    { id: 'th_python', label: 'Lập trình Python & Thuật toán', short: 'Python' },
    { id: 'th_mang', label: 'Mạng máy tính & An toàn số', short: 'Mạng & Bảo mật' },
    { id: 'th_ai', label: 'Trí tuệ nhân tạo & Khoa học dữ liệu', short: 'AI & Dữ liệu' },
    { id: 'th_hethong', label: 'Máy tính & Xã hội tri thức', short: 'Hệ thống số' },
  ],
  hoahoc: [
    { id: 'hh_este', label: 'Ester – Lipid & Xà phòng', short: 'Ester & Lipid' },
    { id: 'hh_cacbo', label: 'Carbohydrate', short: 'Carbohydrate' },
    { id: 'hh_amine', label: 'Amine – Amino acid – Protein', short: 'Amine & Protein' },
    { id: 'hh_polime', label: 'Polymer & Vật liệu polymer', short: 'Polymer' },
    { id: 'hh_dienhoa', label: 'Pin điện & Điện phân', short: 'Điện hóa' },
    { id: 'hh_kimloai', label: 'Đại cương kim loại & Phức chất', short: 'Kim loại' },
  ],
  sinhhoc: [
    { id: 'sh_dtpt', label: 'Di truyền phân tử (ADN, ARN)', short: 'DT Phân tử' },
    { id: 'sh_dtnst', label: 'Di truyền NST & Quy luật Mendel', short: 'DT NST' },
    { id: 'sh_dtqt', label: 'Di truyền quần thể & Người', short: 'DT Quần thể' },
    { id: 'sh_tienhoa', label: 'Tiến hóa & Hình thành loài', short: 'Tiến hóa' },
    { id: 'sh_sinhthai', label: 'Sinh thái học & Hệ sinh thái', short: 'Sinh thái' },
    { id: 'sh_thucnghiem', label: 'Bài tập Phả hệ & Vận dụng thực tế', short: 'Phả hệ & VD' },
  ],
  tienganh: [
    { id: 'ta_nguphap', label: 'Ngữ pháp & Cấu trúc câu', short: 'Ngữ pháp' },
    { id: 'ta_tuvung', label: 'Từ vựng & Cụm động từ', short: 'Từ vựng' },
    { id: 'ta_docdien', label: 'Đọc điền thông báo / tờ rơi', short: 'Đọc điền' },
    { id: 'ta_sapxep', label: 'Sắp xếp hội thoại / đoạn văn', short: 'Sắp xếp câu' },
    { id: 'ta_dochieu', label: 'Đọc hiểu văn bản dài', short: 'Đọc hiểu' },
    { id: 'ta_giaotiep', label: 'Ngữ cảnh & Giao tiếp thực tế', short: 'Ngữ cảnh' },
  ],
  lichsu: [
    { id: 'ls_thegioi', label: 'Thế giới trong & sau Chiến tranh lạnh', short: 'Thế giới' },
    { id: 'ls_asean', label: 'ASEAN: Những chặng đường lịch sử', short: 'ASEAN' },
    { id: 'ls_chongphap', label: 'CMT8 (1945) & Kháng chiến chống Pháp', short: 'Chống Pháp' },
    { id: 'ls_chongmy', label: 'Kháng chiến chống Mỹ & Bảo vệ Tổ quốc', short: 'Chống Mỹ' },
    { id: 'ls_doimoi', label: 'Công cuộc Đổi mới từ 1986 đến nay', short: 'Đổi mới' },
    { id: 'ls_doingoai', label: 'Đối ngoại Việt Nam & Hồ Chí Minh', short: 'Đối ngoại' },
  ],
});

/* --------------------------------------------------------------------------
   2. KHỞI TẠO & LƯU TRỮ MÔ HÌNH AI CỦA HỌC SINH (LOCAL + FIRESTORE)
   -------------------------------------------------------------------------- */

function createDefaultSubjectBranch() {
  return {
    totalQuizzes: 0,
    totalQuestionsAnswered: 0,
    totalCorrect: 0,
    totalTimeSec: 0,
    theta: 0.0,
    predictedScore10: null,
    confidence: 0.25,
    cognitiveLevels: {
      NB:  { mastery: BKT_PRIORS.NB.pInit,  attempts: 0, correct: 0 },
      TH:  { mastery: BKT_PRIORS.TH.pInit,  attempts: 0, correct: 0 },
      VD:  { mastery: BKT_PRIORS.VD.pInit,  attempts: 0, correct: 0 },
      VDC: { mastery: BKT_PRIORS.VDC.pInit, attempts: 0, correct: 0 },
    },
    statementBreakdown: {
      a: { attempts: 0, correct: 0, label: 'Mệnh đề a (Nhận biết)' },
      b: { attempts: 0, correct: 0, label: 'Mệnh đề b (Thông hiểu)' },
      c: { attempts: 0, correct: 0, label: 'Mệnh đề c (Vận dụng)' },
      d: { attempts: 0, correct: 0, label: 'Mệnh đề d (Vận dụng cao)' },
    },
    skills: {},
    archetypeCounts: {
      CONCEPT_GAP: 0,
      APPLICATION_DROP: 0,
      CALCULATION_TRAP: 0,
      RUSH_GUESSING: 0,
      SPATIAL_3D_GAP: 0,
      FORGETTING_DECAY: 0,
    },
    wrongQuestionBank: {},
    scoreHistory: [],
    recentExamQuestionPool: [],
    lastQuizContext: null,
    updatedAt: Date.now(),
  };
}

export function createDefaultAiModel() {
  return {
    version: 3,
    lastActiveSubjectId: 'toan',
    totalQuizzes: 0,
    totalQuestionsAnswered: 0,
    totalCorrect: 0,
    totalTimeSec: 0,
    theta: 0.0,
    predictedScore10: null,
    confidence: 0.25,
    cognitiveLevels: {
      NB:  { mastery: BKT_PRIORS.NB.pInit,  attempts: 0, correct: 0 },
      TH:  { mastery: BKT_PRIORS.TH.pInit,  attempts: 0, correct: 0 },
      VD:  { mastery: BKT_PRIORS.VD.pInit,  attempts: 0, correct: 0 },
      VDC: { mastery: BKT_PRIORS.VDC.pInit, attempts: 0, correct: 0 },
    },
    statementBreakdown: {
      a: { attempts: 0, correct: 0, label: 'Mệnh đề a (Nhận biết)' },
      b: { attempts: 0, correct: 0, label: 'Mệnh đề b (Thông hiểu)' },
      c: { attempts: 0, correct: 0, label: 'Mệnh đề c (Vận dụng)' },
      d: { attempts: 0, correct: 0, label: 'Mệnh đề d (Vận dụng cao)' },
    },
    skills: {},
    archetypeCounts: {
      CONCEPT_GAP: 0,
      APPLICATION_DROP: 0,
      CALCULATION_TRAP: 0,
      RUSH_GUESSING: 0,
      SPATIAL_3D_GAP: 0,
      FORGETTING_DECAY: 0,
    },
    wrongQuestionBank: {},
    scoreHistory: [],
    subjects: {},
    updatedAt: Date.now(),
  };
}

function isFiniteScore(val) {
  return val !== null && val !== undefined && val !== '' && typeof val !== 'boolean' && Number.isFinite(Number(val));
}

function thetaToScore10Local(theta) {
  const num = Number(theta);
  const clamped = Number.isFinite(num) ? Math.round(Math.min(3.0, Math.max(-3.0, num)) * 1000) / 1000 : 0.0;
  const p = 1 / (1 + Math.exp(-0.85 * clamped));
  return Math.round(Math.min(10, Math.max(1.2, p * 10.2)) * 100) / 100;
}

const COG_DIFF_WEIGHTS = Object.freeze({ NB: 0.25, TH: 0.50, VD: 0.80, VDC: 1.00 });

/**
 * Tính chỉ số độ khó đề `diff` trong `[0.25, 1.0]` dựa trên các câu học sinh ĐÃ trả lời.
 * @param {Array<Object>} questions
 * @param {Object} details
 * @returns {number}
 */
export function computeQuizDifficultyIndex(questions = [], details = {}) {
  const stmtLevelMap = { a: 'NB', b: 'TH', c: 'VD', d: 'VDC' };
  let sum = 0;
  let count = 0;
  (Array.isArray(questions) ? questions : []).forEach((q, idx) => {
    if (!q) return;
    const det = details?.[q.key] ?? (q.id != null ? details?.[q.id] : undefined);
    if (det?.answered !== true) return;

    let levelW = null;
    if (q.type === 'truefalse' && Array.isArray(q.statements) && q.statements.length > 0) {
      const userAnsObj = det.userAnswer && typeof det.userAnswer === 'object' ? det.userAnswer : {};
      let stmtSum = 0;
      let stmtCnt = 0;
      q.statements.forEach((s) => {
        if (typeof userAnsObj[s.id] !== 'boolean') return;
        const sId = String(s.id || '').toLowerCase();
        const rawSLv = s.levelId || q.stmtLevels?.[sId] || stmtLevelMap[sId] || 'TH';
        const sLv = COG_DIFF_WEIGHTS[rawSLv] !== undefined ? rawSLv : 'TH';
        stmtSum += COG_DIFF_WEIGHTS[sLv];
        stmtCnt += 1;
      });
      if (stmtCnt > 0) levelW = stmtSum / stmtCnt;
    }
    if (levelW === null) {
      const lv = inferCognitiveLevel(q, idx);
      levelW = COG_DIFF_WEIGHTS[lv] ?? 0.50;
    }

    const empP = q?.empiricalIrt?.p;
    const qDiff = (typeof empP === 'number' && Number.isFinite(empP) && empP >= 0.05 && empP <= 0.95)
      ? (0.7 * levelW + 0.3 * (1 - empP))
      : levelW;
    sum += qDiff;
    count += 1;
  });

  if (count <= 0) return 0.55;
  return Math.min(1.0, Math.max(0.25, sum / count));
}

const MAX_WRONG_BANK_ENTRIES = 50;
const MAX_RECENT_EXAM_POOL = 12;
const STATIC_BANK_KEY_RE = /^[A-Z0-9]+-[A-Z0-9_]+-(?:NB|TH|VD|VDC)-\d{4,}$/;

function trimWrongQuestionBank(bank, maxCount = MAX_WRONG_BANK_ENTRIES) {
  if (!bank || typeof bank !== 'object') return {};
  const entries = Object.entries(bank).filter(([, w]) => w && typeof w === 'object');
  if (entries.length <= maxCount) return Object.fromEntries(entries);
  entries.sort((a, b) => (Number(b[1]?.lastWrongAt) || 0) - (Number(a[1]?.lastWrongAt) || 0));
  return Object.fromEntries(entries.slice(0, maxCount));
}

function buildCompactRootWrongBank(mergedBank, fallbackSubjectId, maxCount = MAX_WRONG_BANK_ENTRIES) {
  if (!mergedBank || typeof mergedBank !== 'object') return {};
  const entries = Object.entries(mergedBank)
    .filter(([, w]) => w && typeof w === 'object')
    .sort((a, b) => (Number(b[1]?.lastWrongAt) || 0) - (Number(a[1]?.lastWrongAt) || 0))
    .slice(0, maxCount)
    .map(([k, w]) => [
      k,
      {
        key: w.key || k,
        subjectId: w.subjectId || fallbackSubjectId || null,
        topicId: w.topicId || null,
        grade: w.grade || null,
        levelId: w.levelId || null,
        axisId: w.axisId || null,
        level: w.level || null,
        archetype: w.archetype || 'APPLICATION_DROP',
        has3D: Boolean(w.has3D),
        count: Number(w.count) || 1,
        lastWrongAt: Number(w.lastWrongAt) || 0,
      },
    ]);
  return Object.fromEntries(entries);
}

function isCustomOrNonStaticQuestion(q, fullResult = {}) {
  if (!q || typeof q !== 'object') return false;
  if (fullResult?.assignmentId || q.isCustomTeacherExam) return true;
  if (typeof q.evalSource === 'string' && q.evalSource && q.evalSource !== 'static_bank' && q.evalSource !== 'bank') {
    return true;
  }
  const key = String(q.key || q.id || '').trim();
  return !key || !STATIC_BANK_KEY_RE.test(key);
}

function normalizeBranchShape(raw = {}) {
  const def = createDefaultSubjectBranch();
  const nextCog = {};
  for (const lv of ['NB', 'TH', 'VD', 'VDC']) {
    const rawLv = raw?.cognitiveLevels?.[lv] || {};
    const defLv = def.cognitiveLevels[lv];
    const m = Number(rawLv.mastery);
    nextCog[lv] = {
      mastery: Number.isFinite(m) ? Math.min(0.99, Math.max(0.03, m)) : defLv.mastery,
      attempts: Number.isFinite(Number(rawLv.attempts)) ? Number(rawLv.attempts) : 0,
      correct: Number.isFinite(Number(rawLv.correct)) ? Number(rawLv.correct) : 0,
    };
  }
  const hasAnswered = (Number(raw?.totalQuestionsAnswered) || 0) > 0;
  return {
    ...def,
    ...raw,
    cognitiveLevels: nextCog,
    statementBreakdown: { ...def.statementBreakdown, ...(raw?.statementBreakdown || {}) },
    archetypeCounts: { ...def.archetypeCounts, ...(raw?.archetypeCounts || {}) },
    skills: raw?.skills && typeof raw.skills === 'object' ? raw.skills : {},
    wrongQuestionBank: trimWrongQuestionBank(raw?.wrongQuestionBank, MAX_WRONG_BANK_ENTRIES),
    scoreHistory: Array.isArray(raw?.scoreHistory) ? raw.scoreHistory.slice(-30) : [],
    recentExamQuestionPool: Array.isArray(raw?.recentExamQuestionPool) ? raw.recentExamQuestionPool.slice(-MAX_RECENT_EXAM_POOL) : [],
    predictedScore10: hasAnswered && isFiniteScore(raw?.predictedScore10) ? Number(raw.predictedScore10) : null,
    theta: Number.isFinite(Number(raw?.theta)) ? Number(raw.theta) : def.theta,
    confidence: Number.isFinite(Number(raw?.confidence)) ? Number(raw.confidence) : def.confidence,
  };
}

/**
 * Chi tiết dự đoán điểm thi & khoảng dao động `± margin` cho MỘT môn học.
 * Trả `null` khi môn chưa làm câu nào (`totalQuestionsAnswered <= 0`).
 * @param {Object|null} branch nhánh môn (`model.subjects[id]`)
 * @returns {{score10: number, margin: number, min10: number, max10: number, confidence: number, questions: number}|null}
 */
export function getSubjectPredictionDetail(branch) {
  if (branch?.evidence) {
    if (!Number.isFinite(branch.predictedScore10)) return null;
    return {score10:branch.predictedScore10, margin:null, confidence:branch.confidence, questions:branch.evidence.recent.length};
  }
  const n = Number(branch?.totalQuestionsAnswered) || 0;
  if (n <= 0) return null;

  const irt = thetaToScore10Local(Number(branch?.theta) || 0);
  const hist = (Array.isArray(branch?.scoreHistory) ? branch.scoreHistory : [])
    .filter((h) => isFiniteScore(h?.score) && Number(h.score) >= 0 && Number(h.score) <= 10 && (!isFiniteScore(h?.n) || Number(h.n) > 0))
    .slice(-5);

  const calcFallbackAnchor = () => {
    const correct = Math.max(0, Number(branch?.totalCorrect) || 0);
    let fb = Math.min(10, (correct / n) * 10);
    const vdAttempts = (Number(branch?.cognitiveLevels?.VD?.attempts) || 0)
      + (Number(branch?.cognitiveLevels?.VDC?.attempts) || 0);
    if (vdAttempts === 0) fb = Math.min(8.0, fb);
    return fb;
  };

  let anchor;
  if (hist.length) {
    let ws = 0;
    let wt = 0;
    hist.forEach((h, i) => {
      const w = (i + 1) * Math.min(1, (isFiniteScore(h.n) ? Number(h.n) : 10) / 10);
      const d = isFiniteScore(h.diff) ? Number(h.diff) : 0.55;
      const rawScore = Number(h.score);
      let effectiveScore = rawScore;
      if (d < 0.55) {
        const ceiling = 6.5 + 3.5 * Math.max(0, (d - 0.20) / 0.35);
        effectiveScore = rawScore * (ceiling / 10);
      } else if (d > 0.55) {
        effectiveScore = Math.min(10, rawScore * (1 + 0.15 * ((d - 0.55) / 0.45)));
      }
      ws += effectiveScore * w;
      wt += w;
    });
    anchor = wt > 0 ? ws / wt : calcFallbackAnchor();
  } else {
    anchor = calcFallbackAnchor();
  }

  const blended = 0.5 * irt + 0.5 * anchor;
  const reliability = n / (n + 6);
  const out = 5.5 + (blended - 5.5) * reliability;
  const score10 = Math.round(Math.min(10, Math.max(0, out)) * 10) / 10;

  const rawMargin = 0.3 + 1.3 / Math.sqrt(1 + n / 8);
  const margin = Math.min(1.6, Math.max(0.3, Math.round(rawMargin * 10) / 10));
  const min10 = Math.round(Math.max(0, score10 - margin) * 10) / 10;
  const max10 = Math.round(Math.min(10, score10 + margin) * 10) / 10;
  const computedConf = Math.round(Math.min(0.98, 0.25 + 0.73 * (1 - Math.exp(-n / 60))) * 100) / 100;
  const confidence = (isFiniteScore(branch?.confidence) && Number(branch.confidence) !== 0.25)
    ? Math.min(0.99, Math.max(0.05, Number(branch.confidence)))
    : computedConf;

  return {
    score10,
    margin,
    min10,
    max10,
    confidence,
    questions: n,
  };
}

/**
 * Điểm dự đoán hiệu chỉnh cho MỘT môn (đồng nhất 100% với `getSubjectPredictionDetail`).
 * @param {Object|null} branch nhánh môn (`model.subjects[id]`)
 * @returns {number|null}
 */
export function computeSubjectPredictedScore(branch) {
  return getSubjectPredictionDetail(branch)?.score10 ?? null;
}

/**
 * Định dạng chuỗi hiển thị điểm dự đoán kèm biên độ `±`.
 * @param {number|null|undefined} score10
 * @param {number|null|undefined} [margin]
 * @param {string} [unit='đ']
 * @returns {string}
 */
export function formatPredictedScore(score10, margin, unit = 'đ') {
  if (!isFiniteScore(score10)) return 'Chưa có dữ liệu';
  const s = Math.round(Number(score10) * 10) / 10;
  const u = unit ? ` ${unit}` : '';
  if (isFiniteScore(margin) && Number(margin) > 0) {
    const m = Math.round(Number(margin) * 10) / 10;
    return `${s} ± ${m}${u}`;
  }
  return `${s}${u}`;
}

/**
 * Tổng hợp năng lực toàn bộ các môn ĐÃ có dữ liệu (không trộn môn chưa học).
 * @param {Object} model
 * @returns {{score10: number|null, margin: number|null, confidence: number, totalQuestions: number, subjects: Array<{id: string, score10: number, margin: number, questions: number}>}}
 */
export function getOverallAiSummary(model) {
  const rows = [];
  const subs = model?.subjects && typeof model.subjects === 'object' ? model.subjects : {};
  if (Object.keys(subs).length === 0 && (Number(model?.totalQuestionsAnswered) || 0) > 0) {
    const legacyBranch = getSubjectAiProfile(model, 'toan', { createIfMissing: false });
    const detail = getSubjectPredictionDetail(legacyBranch);
    if (detail) {
      rows.push({
        id: 'toan',
        score10: detail.score10,
        margin: detail.margin,
        questions: detail.questions,
        conf: detail.confidence,
      });
    }
  } else {
    for (const [id, raw] of Object.entries(subs)) {
      const detail = getSubjectPredictionDetail(raw);
      if (!detail) continue;
      rows.push({
        id,
        score10: detail.score10,
        margin: detail.margin,
        questions: detail.questions,
        conf: detail.confidence,
      });
    }
  }
  if (!rows.length) return { score10: null, margin: null, confidence: 0, totalQuestions: 0, subjects: [] };
  const wSum = rows.reduce((s, r) => s + Math.min(60, r.questions), 0) || 1;
  const avg = rows.reduce((s, r) => s + r.score10 * Math.min(60, r.questions), 0) / wSum;
  const avgMargin = rows.reduce((s, r) => s + r.margin * Math.min(60, r.questions), 0) / wSum;
  return {
    score10: Math.round(avg * 10) / 10,
    margin: rows.some(r=>r.margin == null) ? null : Math.round(avgMargin * 10) / 10,
    confidence: rows.reduce((s, r) => s + r.conf, 0) / rows.length,
    totalQuestions: rows.reduce((s, r) => s + r.questions, 0),
    subjects: rows.map(({ id, score10, margin, questions }) => ({ id, score10, margin, questions })),
  };
}

/**
 * Khởi tạo lười hoặc lấy nhánh AI riêng biệt cho một môn (`model.subjects[subjectId]`).
 * @param {Object} model
 * @param {string} [subjectId='toan']
 * @param {{createIfMissing?: boolean}} [opts]
 */
export function getSubjectAiProfile(model, subjectId = 'toan', { createIfMissing = false } = {}) {
  const subj = String(subjectId || 'toan').toLowerCase();
  if (!model || typeof model !== 'object') return createDefaultSubjectBranch();
  model.subjects = model.subjects && typeof model.subjects === 'object' ? model.subjects : {};

  if (!model.subjects[subj]) {
    if (!createIfMissing) {
      // Chỉ dùng nhánh gốc cũ cho môn Toán nếu dữ liệu cũ chưa tách `subjects`
      if (subj === 'toan' && ((Number(model.totalQuestionsAnswered) || 0) > 0 || (Number(model.totalQuizzes) || 0) > 0) && Object.keys(model.subjects).length === 0) {
        return normalizeBranchShape({
          totalQuizzes: model.totalQuizzes,
          totalQuestionsAnswered: model.totalQuestionsAnswered,
          totalCorrect: model.totalCorrect,
          totalTimeSec: model.totalTimeSec,
          theta: model.theta,
          predictedScore10: model.predictedScore10,
          confidence: model.confidence,
          cognitiveLevels: model.cognitiveLevels,
          statementBreakdown: model.statementBreakdown,
          skills: model.skills,
          archetypeCounts: model.archetypeCounts,
          wrongQuestionBank: model.wrongQuestionBank,
          scoreHistory: model.scoreHistory,
          longitudinal: model.longitudinal,
        });
      }
      return createDefaultSubjectBranch();
    }
    model.subjects[subj] = createDefaultSubjectBranch();
  } else {
    model.subjects[subj] = normalizeBranchShape(model.subjects[subj]);
  }
  ensureSubjectLongitudinalLite(model, subj, createIfMissing);
  return model.subjects[subj];
}

/**
 * Nạp mô hình AI của học sinh từ cache localStorage + gộp với bản trên Firestore (`users/{uid}.aiModel`).
 * @param {Object|null} [remoteModel]
 * @returns {Object}
 */
export function hydrateAiModel(remoteModel = null) {
  const uid = auth.currentUser?.uid || getState('user')?.uid;
  let localModel = null;
  if (uid) {
    try {
      const raw = localStorage.getItem(`${AI_STORAGE_PREFIX}${uid}`);
      if (raw) localModel = JSON.parse(raw);
    } catch { /* ignore */ }
  }

  let chosen = createDefaultAiModel();
  if (localModel && remoteModel) {
    const remoteWins = (Number(remoteModel.totalQuestionsAnswered) || 0) >= (Number(localModel.totalQuestionsAnswered) || 0);
    chosen = remoteWins ? { ...chosen, ...remoteModel } : { ...chosen, ...localModel };
    // Gộp theo từng môn: giữ nhánh có nhiều câu hơn (root chỉ phản ánh môn thi gần nhất)
    const mergedSubjects = {};
    const ls = localModel.subjects || {};
    const rs = remoteModel.subjects || {};
    for (const id of new Set([...Object.keys(ls), ...Object.keys(rs)])) {
      const l = ls[id];
      const r = rs[id];
      mergedSubjects[id] = !l ? r : !r ? l
        : ((Number(r.totalQuestionsAnswered) || 0) >= (Number(l.totalQuestionsAnswered) || 0) ? r : l);
    }
    chosen.subjects = mergedSubjects;
  } else if (remoteModel) {
    chosen = { ...chosen, ...remoteModel };
  } else if (localModel) {
    chosen = { ...chosen, ...localModel };
  }

  // Đảm bảo các nhánh con luôn tồn tại và không chứa NaN
  const defModel = createDefaultAiModel();
  const nextCog = {};
  for (const lv of ['NB', 'TH', 'VD', 'VDC']) {
    const rawLv = chosen.cognitiveLevels?.[lv] || {};
    const defLv = defModel.cognitiveLevels[lv];
    const m = Number(rawLv.mastery);
    nextCog[lv] = {
      mastery: Number.isFinite(m) ? Math.min(0.99, Math.max(0.03, m)) : defLv.mastery,
      attempts: Number.isFinite(Number(rawLv.attempts)) ? Number(rawLv.attempts) : 0,
      correct: Number.isFinite(Number(rawLv.correct)) ? Number(rawLv.correct) : 0,
    };
  }
  chosen.cognitiveLevels = nextCog;
  chosen.statementBreakdown = { ...defModel.statementBreakdown, ...(chosen.statementBreakdown || {}) };
  chosen.archetypeCounts = { ...defModel.archetypeCounts, ...(chosen.archetypeCounts || {}) };
  chosen.skills = chosen.skills || {};
  chosen.wrongQuestionBank = chosen.wrongQuestionBank || {};
  chosen.scoreHistory = Array.isArray(chosen.scoreHistory) ? chosen.scoreHistory.slice(-30) : [];
  chosen.subjects = chosen.subjects && typeof chosen.subjects === 'object' ? chosen.subjects : {};
  Object.keys(chosen.subjects).forEach((sId) => {
    chosen.subjects[sId] = normalizeBranchShape(chosen.subjects[sId]);
  });
  chosen.predictedScore10 = (Number(chosen.totalQuestionsAnswered) || 0) > 0 && isFiniteScore(chosen.predictedScore10)
    ? Number(chosen.predictedScore10)
    : null;
  if (!Number.isFinite(Number(chosen.theta))) chosen.theta = defModel.theta;
  if (!Number.isFinite(Number(chosen.confidence))) chosen.confidence = defModel.confidence;

  setState('aiModel', chosen);
  if (uid) saveAiModelLocal(uid, chosen);
  return chosen;
}

function saveAiModelLocal(uid, model) {
  if (!uid || !model) return;
  try {
    localStorage.setItem(`${AI_STORAGE_PREFIX}${uid}`, JSON.stringify(model));
  } catch (err) {
    console.warn('[ai] Không lưu được aiModel vào localStorage:', err);
  }
}

/* --------------------------------------------------------------------------
   3. SUY LUẬN MỨC ĐỘ NHẬN THỨC & TRỤC KỸ NĂNG TỪ CÂU HỎI
   -------------------------------------------------------------------------- */

/**
 * Mức độ nhận thức (NB, TH, VD, VDC) của câu hỏi: lấy từ `levelId` của ngân hàng câu hỏi;
 * câu không có `levelId` (VD: đề giáo viên tự nhập) được suy luận tự động dựa trên:
 * - Phần thi (Phần I, II, III)
 * - Độ dài & độ phức tạp biểu thức Toán/Lý/Tin (tích phân, cực trị, hình 3D, thực tế)
 * - Vị trí câu hỏi trong bài
 * @param {Object} q
 * @param {number} [idx=0]
 * @returns {'NB'|'TH'|'VD'|'VDC'}
 */
export function inferCognitiveLevel(q, idx = 0) {
  if (!q) return 'NB';
  // Câu trong ngân hàng đã có mức độ chính thức -> dùng luôn
  if (q.levelId === 'NB' || q.levelId === 'TH' || q.levelId === 'VD' || q.levelId === 'VDC') return q.levelId;
  const text = `${q.question || ''} ${q.explanation || ''}`.toLowerCase();
  const hasComplexMath = /\\int|\\overrightarrow|cực trị|nhỏ nhất|lớn nhất|thể tích|khoảng cách|xác suất có điều kiện|bayes|quy hoạch/.test(text);

  if (q.part === 3 || q.type === 'short') {
    return hasComplexMath || text.length > 260 ? 'VDC' : 'VD';
  }
  if (q.part === 2 || q.type === 'truefalse') {
    return hasComplexMath ? 'VD' : 'TH';
  }
  // Phần 1 (MCQ)
  if (hasComplexMath && text.length > 220) return 'VD';
  if (idx >= 8 || text.length > 140) return 'TH';
  return 'NB';
}

/** Chuyên đề của ngân hàng câu hỏi -> Trục kỹ năng của biểu đồ Radar (`môn:chuyên đề` -> axisId). */
const TOPIC_TO_AXIS = Object.freeze({
  'toan:HSDH': 'chuong_1', 'toan:DAOHAM11': 'chuong_1', 'toan:ALG10': 'chuong_1', 'toan:LUONGGIAC11': 'chuong_1', 'toan:MULOG11': 'chuong_1',
  'toan:NHTP': 'chuong_2',
  'toan:DEM': 'chuong_3', 'toan:XSCD': 'chuong_3', 'toan:XSDK': 'chuong_3', 'toan:TK1012': 'chuong_3',
  'toan:UDTH': 'chuong_4', 'toan:DSTC': 'chuong_4',
  'toan:HHTD': 'chuong_5', 'toan:VECTO10': 'chuong_5',
  'toan:HHKG': 'chuong_6',
  'vatly:NHIET': 'vl_nhiet', 'vatly:KHI': 'vl_nhiet',
  'vatly:TUTRUONG': 'vl_tu', 'vatly:DIEN': 'vl_tu',
  'vatly:HATNHAN': 'vl_hatnhan',
  'vatly:DAODONG': 'vl_daodong', 'vatly:SONG': 'vl_daodong',
  'vatly:THINGHIEM': 'vl_thucnghiem',
  'vatly:COHOC10': 'vl_tonghop',
  'tinhoc:AI': 'th_ai', 'tinhoc:MANG': 'th_mang', 'tinhoc:WEB': 'th_html',
  'tinhoc:CSDL': 'th_csdl', 'tinhoc:LAPTRINH': 'th_python',
  'tinhoc:DAODUC': 'th_hethong', 'tinhoc:HUONGNGHIEP': 'th_hethong',
  'hoahoc:ESTE': 'hh_este', 'hoahoc:CACBO': 'hh_cacbo', 'hoahoc:AMINE': 'hh_amine',
  'hoahoc:POLIME': 'hh_polime', 'hoahoc:DIENHOA': 'hh_dienhoa', 'hoahoc:KIMLOAI': 'hh_kimloai',
  'sinhhoc:DTPT': 'sh_dtpt', 'sinhhoc:DTNST': 'sh_dtnst', 'sinhhoc:DTQT': 'sh_dtqt',
  'sinhhoc:TIENHOA': 'sh_tienhoa', 'sinhhoc:SINHTHAI': 'sh_sinhthai',
  'tienganh:NGUPHAP': 'ta_nguphap', 'tienganh:TUVUNG': 'ta_tuvung',
  'tienganh:DOCDIEN': 'ta_docdien', 'tienganh:DOCHIEU': 'ta_dochieu',
  'tienganh:SAPXEP': 'ta_sapxep', 'tienganh:GIAOTIEP': 'ta_giaotiep',
  'lichsu:TGCT': 'ls_thegioi', 'lichsu:ASEAN': 'ls_asean',
  'lichsu:CMT8KCCP': 'ls_chongphap', 'lichsu:KCCM': 'ls_chongmy',
  'lichsu:DOIMOI': 'ls_doimoi', 'lichsu:DOINGOAI': 'ls_doingoai',
});

/**
 * Ánh xạ câu hỏi vào Trục Kỹ Năng (Skill Axis) của môn học để vẽ biểu đồ Radar.
 * @param {Object} q
 * @returns {string} axisId
 */
export function inferSkillAxisId(q) {
  if (!q) return 'general';
  const subj = String(q.subjectId || 'toan').toLowerCase();
  const mapped = TOPIC_TO_AXIS[`${subj}:${q.topicId}`];
  if (mapped) return mapped;

  const inferred = inferTopicFromQuestion(q, subj);
  const inferredMapped = TOPIC_TO_AXIS[`${subj}:${inferred.topicId}`];
  if (inferredMapped) return inferredMapped;

  const text = `${q.question || ''} ${q.explanation || ''}`.toLowerCase();

  if (subj === 'toan') {
    if (/xác suất|tổ hợp|chỉnh hợp|hoán vị|chia kẹo|con xúc xắc|rút ngẫu nhiên|mẫu số liệu/.test(text)) return 'chuong_3';
    if (/nguyên hàm|tích phân|\\int|diện tích hình phẳng|khối tròn xoay/.test(text)) return 'chuong_2';
    if (/oxyz|mặt phẳng|mặt cầu|vectơ|tọa độ/.test(text)) return 'chuong_5';
    if (/lăng trụ|hình chóp|góc nhị diện|khoảng cách|khối đa diện|khối nón|khối trụ/.test(text)) return 'chuong_6';
    if (/cấp số|dãy số|đồ thị|quy hoạch|lãi suất|tài chính|hệ phương trình/.test(text)) return 'chuong_4';
    return 'chuong_1';
  }

  if (subj === 'vatly') {
    if (/nhiệt|khí|áp suất|đẳng nhiệt|đẳng tích|nội năng|nhiệt dung/.test(text)) return 'vl_nhiet';
    if (/từ trường|cảm ứng từ|từ thông|lực từ|khung dây|dòng điện|điện trường|tụ điện/.test(text)) return 'vl_tu';
    if (/hạt nhân|phóng xạ|đồng vị|năng lượng liên kết|phân hạch|nhiệt hạch/.test(text)) return 'vl_hatnhan';
    if (/dao động|sóng|con lắc|biên độ|tần số|giao thoa/.test(text)) return 'vl_daodong';
    if (/thí nghiệm|đồ thị|sai số|dụng cụ/.test(text)) return 'vl_thucnghiem';
    return 'vl_tonghop';
  }

  if (subj === 'tinhoc') {
    if (/sql|select|from|where|cơ sở dữ liệu|khóa chính|khóa ngoài|bảng/.test(text)) return 'th_csdl';
    if (/html|css|thẻ|<div|<p|<a|thuộc tính|trang web/.test(text)) return 'th_html';
    if (/def |for |while |python|danh sách|mảng|thuật toán/.test(text)) return 'th_python';
    if (/mạng|ip|tcp|router|bảo mật|an toàn|giao thức/.test(text)) return 'th_mang';
    if (/trí tuệ nhân tạo|ai|học máy|nhận dạng|robot/.test(text)) return 'th_ai';
    return 'th_hethong';
  }

  if (subj === 'tienganh') {
    if (/read the following passage/.test(text)) return 'ta_dochieu';
    if (/advertisement|leaflet|announcement|notice/.test(text)) return 'ta_docdien';
    if (/arrangement|conversation|utterances|sentences to make/.test(text)) return 'ta_sapxep';
    if (/communicative|response|exchange/.test(text)) return 'ta_giaotiep';
    if (/the more|the higher|since |while |had |have been|relative|passive/.test(text)) return 'ta_nguphap';
    return 'ta_tuvung';
  }

  return `${subj}_core`;
}

/* --------------------------------------------------------------------------
   4. CÔNG THỨC BAYESIAN KNOWLEDGE TRACING (BKT) & IRT UPDATE
   -------------------------------------------------------------------------- */

/**
 * Cập nhật xác suất thành thạo P(L_t) theo định lý Bayes sau 1 quan sát (Đúng / Sai).
 * @param {number} pPrev   Xác suất thành thạo trước đó P(L_{t-1}) in [0.02, 0.99]
 * @param {boolean} isCorrect Học sinh trả lời đúng hay sai
 * @param {'NB'|'TH'|'VD'|'VDC'} level
 * @param {number} [crowdDifficulty=0.5] Độ khó thực tế từ đám đông (0.1 dễ -> 0.9 khó)
 * @returns {number} Xác suất thành thạo mới P(L_t)
 */
export function updateBayesianMastery(pPrev, isCorrect, level = 'TH', crowdDifficulty = 0.5) {
  const prior = BKT_PRIORS[level] || BKT_PRIORS.TH;
  const L = Math.min(Math.max(Number(pPrev) || prior.pInit, 0.03), 0.98);

  // Điều chỉnh hệ số Slip và Guess theo độ khó thực tế của câu hỏi từ đám đông
  const diffFactor = Math.min(Math.max(crowdDifficulty, 0.1), 0.9);
  const S = Math.min(0.35, prior.pSlip * (0.7 + diffFactor * 0.6));
  const G = Math.max(0.04, prior.pGuess * (1.3 - diffFactor * 0.6));
  const T = prior.pTransit;

  let pPosterior;
  if (isCorrect) {
    const num = L * (1 - S);
    const den = num + (1 - L) * G;
    pPosterior = den > 0 ? num / den : L;
  } else {
    const num = L * S;
    const den = num + (1 - L) * (1 - G);
    pPosterior = den > 0 ? num / den : L;
  }

  // Bước chuyển trạng thái học tập sau khi làm câu hỏi & xem giải thích
  const pNext = pPosterior + (1 - pPosterior) * (isCorrect ? T * 0.65 : T * 0.35);
  return Math.round(Math.min(Math.max(pNext, 0.04), 0.99) * 1000) / 1000;
}

function buildCompactQuestionSnapshot(q, subjectId, topicMeta) {
  if (!q || typeof q !== 'object') return null;
  const cleanImg = (val) => (typeof val === 'string' && !val.startsWith('data:image/') ? val : null);
  const cleanExplanation = (val, maxLen = 300) => {
    if (typeof val !== 'string' || !val) return '';
    const cleaned = val
      .replace(/<img[^>]+src=["']\s*data:image\/[^"']*["'][^>]*>/gi, '')
      .replace(/!\[[^\]]*\]\(\s*data:image\/[^)]*\)/gi, '')
      .replace(/data:image\/[^\s"'<>)]+/gi, '')
      .trim();
    return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trimEnd()}…` : cleaned;
  };
  return {
    key: q.key || q.id,
    id: q.id || q.key,
    part: q.part || (q.type === 'truefalse' ? 2 : q.type === 'short' ? 3 : 1),
    type: q.type || 'mcq',
    subjectId,
    topicId: topicMeta?.topicId || q.topicId || null,
    grade: topicMeta?.grade || Number(q.grade) || 12,
    levelId: q.levelId || 'TH',
    skill: q.skill || null,
    question: q.question || '',
    image: cleanImg(q.image),
    options: Array.isArray(q.options)
      ? q.options.map((o) => ({ text: o?.text || '', shuffle: o?.shuffle !== false, index: o?.index ?? 0 }))
      : [],
    ...(Array.isArray(q.statements)
      ? {
        statements: q.statements.map((s) => ({
          id: s.id || '',
          text: s.text || '',
          ...(typeof s.answer === 'boolean' ? { answer: s.answer } : {}),
          explanation: cleanExplanation(s.explanation, 300),
          ...(s.levelId ? { levelId: s.levelId } : {}),
        })),
      }
      : {}),
    ...(q.stmtLevels ? { stmtLevels: q.stmtLevels } : {}),
    ...(q.empiricalIrt ? { empiricalIrt: q.empiricalIrt } : {}),
    ...(q.microTrace ? { microTrace: q.microTrace } : {}),
    ...(q.answer !== undefined ? { answer: q.answer } : {}),
    explanation: cleanExplanation(q.explanation, 300),
    shuffle: q.shuffle !== false,
  };
}

/**
 * Cập nhật hồ sơ nhận thức AI (BKT + IRT 3PL cố định + Đồ thị tri thức dọc tách riêng theo môn) ngay sau khi học sinh nộp bài.
 * @param {Object} fullResult Kết quả bài thi từ controller.js
 * @returns {Promise<{model: Object, sessionDiagnosis: Object}>}
 */
export async function updateAiModelAfterQuiz(fullResult) {
  const model = hydrateAiModel();
  const subj = String(fullResult.subjectId || 'toan').toLowerCase();
  const modern = Object.hasOwn(targets,subj);
  let questions = Array.isArray(fullResult.questions) ? fullResult.questions : [];
  let details = fullResult.details || {};
  if (modern) {
    const valid = questions.filter(q=>eligible(q,fullResult));
    const durationSec = Number(fullResult.durationSec || 0)*valid.length/(questions.length || 1);
    fullResult = {...fullResult, questions:valid, durationSec, excludedAll: !valid.length, filteredOut:valid.length !== questions.length};
    questions = valid;
  }
  const answeredCount = questions.filter((q) => {
    const det = details?.[q?.key] ?? (q?.id != null ? details?.[q.id] : undefined);
    return det?.answered === true;
  }).length;

  if (!questions.length || answeredCount === 0) {
    return { model, sessionDiagnosis: buildSessionDiagnosis(fullResult, model, []) };
  }

  // Preserve the pre-subject Math profile before writing any new subject.
  if (modern && !Object.keys(model.subjects).length && model.totalQuestionsAnswered > 0) {
    model.subjects.toan = getSubjectAiProfile(model,'toan');
  }
  const branch = getSubjectAiProfile(model, subj, { createIfMissing: true });
  model.lastActiveSubjectId = subj;

  const now = Date.now();
  const kg = await import('./knowledge-graph.service.js');
  const before = branch.evidence ? branch.predictedScore10 : null;
  if (modern) {
    await ensureTaxonomyLoaded();
    const raw = fullResult;
    fullResult = prepareEvidence(raw,subj,branch,now,inferCognitiveLevel);
    recordReferenceExam(raw,fullResult,branch.evidence,getReferencePacks());
    ({questions,details} = fullResult);
  }
  const normalizedTimes = kg.normalizeQuestionTimes(
    questions,
    details,
    fullResult.timePerQuestion || {},
    fullResult.durationSec
  );

  branch.totalQuizzes = (Number(branch.totalQuizzes) || 0) + 1;
  branch.totalTimeSec = (Number(branch.totalTimeSec) || 0) + (Number(fullResult.durationSec) || 0);

  const detectedArchetypesInSession = new Map();
  const avgTimePerQ = questions.length > 0 ? (Number(fullResult.durationSec) || 30) / questions.length : 30;
  const sessionTopicIds = new Set();
  const gradeCounts = new Map();

  questions.forEach((q, idx) => {
    const det = details[q.key] || {};
    const isCorrect = Boolean(det.isCorrect);
    const answered = Boolean(det.answered);
    const qTimeSec = Math.min(300, Math.max(1, Number(normalizedTimes[q.key]) || avgTimePerQ));
    const level = modern ? q.level : inferCognitiveLevel(q, idx);
    const axisId = inferSkillAxisId({ ...q, subjectId: subj });
    const skillKey = `${subj}:${axisId}`;
    const topicMeta = inferTopicFromQuestion({ ...q, subjectId: subj }, subj);
    if (topicMeta?.topicId) sessionTopicIds.add(topicMeta.topicId);
    const qGrade = Number(topicMeta?.grade) || 12;
    gradeCounts.set(qGrade, (gradeCounts.get(qGrade) || 0) + 1);

    if (!answered) return;
    branch.totalQuestionsAnswered = (Number(branch.totalQuestionsAnswered) || 0) + 1;

    // Cổng bảo vệ BKT: bỏ qua câu thuộc đề riêng tư chưa kiểm định hoặc câu bị lệch đáp án gốc
    const isUnratedOrSuspect = q.evalSource === 'unrated_private'
      || q.levelId === 'CUSTOM'
      || q.qualityFlag === 'key_mismatch'
      || fullResult.allowSelectiveHarvest === false;
    if (isUnratedOrSuspect) {
      if (isCorrect) branch.totalCorrect = (Number(branch.totalCorrect) || 0) + 1;
      return;
    }

    const crowdDiff = (q.empiricalIrt && typeof q.empiricalIrt.p === 'number')
      ? Math.min(0.92, Math.max(0.08, 1 - q.empiricalIrt.p))
      : 0.5;
    const validCogLevels = new Set(['NB', 'TH', 'VD', 'VDC']);

    // 1) Câu Đúng/Sai 4 mệnh đề -> Cập nhật BKT công bằng theo từng mệnh đề đã chọn
    let effectiveCorrectRatio = isCorrect ? 1 : 0;
    if (q.type === 'truefalse' && Array.isArray(q.statements) && q.statements.length > 0) {
      const userAnsObj = det.userAnswer && typeof det.userAnswer === 'object' ? det.userAnswer : {};
      const stmtLevelMap = { a: 'NB', b: 'TH', c: 'VD', d: 'VDC' };
      let correctEasy = 0;
      let wrongHard = 0;
      let stmtDone = 0;
      let stmtRight = 0;

      q.statements.forEach((s) => {
        const sId = String(s.id || '').toLowerCase();
        const rawSLv = s.levelId || q.stmtLevels?.[sId] || stmtLevelMap[sId] || 'TH';
        const sLevel = validCogLevels.has(rawSLv) ? rawSLv : 'TH';
        const picked = userAnsObj[s.id];
        if (typeof picked !== 'boolean') return;
        stmtDone += 1;
        const stmtCorrect = picked === s.answer;
        if (stmtCorrect) stmtRight += 1;

        if (branch.statementBreakdown[sId]) {
          branch.statementBreakdown[sId].attempts += 1;
          if (stmtCorrect) branch.statementBreakdown[sId].correct += 1;
        }

        const cog = branch.cognitiveLevels[sLevel];
        if (cog) {
          cog.attempts += 1;
          if (stmtCorrect) cog.correct += 1;
          const observed = q.empiricalIrt?.statements?.[s.id]?.p;
          const statementDifficulty = Number.isFinite(observed) ? 1-observed : crowdDiff;
          const next = updateBayesianMastery(cog.mastery, stmtCorrect, sLevel, statementDifficulty);
          cog.mastery += (next-cog.mastery)*(modern ? q.weight/q.statements.length : 1);
        }

        if ((sLevel === 'NB' || sLevel === 'TH') && stmtCorrect) correctEasy += 1;
        if ((sLevel === 'VD' || sLevel === 'VDC') && !stmtCorrect) wrongHard += 1;
      });

      if (stmtDone > 0) {
        effectiveCorrectRatio = modern ? q.ratio : Number(det.maxPoints) > 0
          ? Math.min(1, (Number(det.points) || 0) / Number(det.maxPoints))
          : (stmtRight / q.statements.length);
      }
      if (effectiveCorrectRatio > 0) {
        branch.totalCorrect = (Number(branch.totalCorrect) || 0) + effectiveCorrectRatio;
      }

      if (correctEasy >= 2 && wrongHard >= 1) {
        branch.archetypeCounts.APPLICATION_DROP = (branch.archetypeCounts.APPLICATION_DROP || 0) + 1;
        detectedArchetypesInSession.set('APPLICATION_DROP', (detectedArchetypesInSession.get('APPLICATION_DROP') || 0) + 1);
      }
    } else {
      if (isCorrect) branch.totalCorrect = (Number(branch.totalCorrect) || 0) + 1;
      const cog = branch.cognitiveLevels[level];
      if (cog) {
        cog.attempts += 1;
        if (isCorrect) cog.correct += 1;
        const next = updateBayesianMastery(cog.mastery, isCorrect, level, crowdDiff);
        cog.mastery += (next-cog.mastery)*(modern ? q.weight : 1);
      }
    }

    // 2) Cập nhật BKT cho Trục Kỹ Năng (Skill Axis) riêng trong nhánh môn
    const prevSkill = branch.skills[skillKey] || {
      subjectId: subj,
      axisId,
      mastery: BKT_PRIORS[level].pInit,
      attempts: 0,
      correct: 0,
      avgTimeSec: 25,
      lastAt: now,
    };

    const daysSinceLast = (now - (prevSkill.lastAt || now)) / (24 * 3600 * 1000);
    if (daysSinceLast > 7 && prevSkill.mastery > 0.65 && !isCorrect) {
      branch.archetypeCounts.FORGETTING_DECAY = (branch.archetypeCounts.FORGETTING_DECAY || 0) + 1;
      detectedArchetypesInSession.set('FORGETTING_DECAY', (detectedArchetypesInSession.get('FORGETTING_DECAY') || 0) + 1);
    }

    const skillHit = q.type === 'truefalse' ? effectiveCorrectRatio >= 0.5 : isCorrect;
    prevSkill.attempts += 1;
    prevSkill.correct += modern ? q.ratio : Number(skillHit);
    const observations = modern && q.type === 'truefalse'
      ? q.statements.map(s=>[s.levelId, s.answer === det.userAnswer[s.id]]) : [[level,skillHit]];
    for (const [lv,hit] of observations) {
      const next = updateBayesianMastery(prevSkill.mastery,hit,lv,crowdDiff);
      prevSkill.mastery += (next-prevSkill.mastery)*(modern ? q.weight/observations.length : 1);
    }
    prevSkill.avgTimeSec = Math.round(((prevSkill.avgTimeSec * (prevSkill.attempts - 1)) + qTimeSec) / prevSkill.attempts);
    prevSkill.lastAt = now;
    branch.skills[skillKey] = prevSkill;

    // 3) Nhận diện Khuôn Mẫu Lỗi Sai cho câu chưa đạt điểm tối đa
    if (!isCorrect) {
      let primaryArchetype = 'CONCEPT_GAP';

      if (q.type === 'truefalse') {
        if (q.geogebra || /Oxyz|hình chóp|lăng trụ|không gian|mặt cầu/.test(`${q.question}`.toLowerCase())) {
          primaryArchetype = 'SPATIAL_3D_GAP';
        } else if (!modern && answered && qTimeSec < 15) {
          primaryArchetype = 'RUSH_GUESSING';
        } else {
          primaryArchetype = null;
        }
      } else if (!modern && answered && qTimeSec < 11 && level !== 'NB') {
        primaryArchetype = 'RUSH_GUESSING';
      } else if (q.geogebra || ['chuong_2', 'chuong_5', 'chuong_6'].includes(axisId)) {
        if (q.geogebra || /thể tích|khối tròn xoay|oxyz|mặt phẳng|mặt cầu|hình chóp|lăng trụ|khoảng cách/.test(`${q.question}`.toLowerCase())) {
          primaryArchetype = 'SPATIAL_3D_GAP';
        }
      } else if ((q.type === 'short' || qTimeSec > 75) && answered) {
        primaryArchetype = 'CALCULATION_TRAP';
      } else if (level === 'VD' || level === 'VDC') {
        primaryArchetype = 'APPLICATION_DROP';
      }

      if (primaryArchetype) {
        branch.archetypeCounts[primaryArchetype] = (branch.archetypeCounts[primaryArchetype] || 0) + 1;
        detectedArchetypesInSession.set(
          primaryArchetype,
          (detectedArchetypesInSession.get(primaryArchetype) || 0) + 1
        );
      }

      const prevWrong = branch.wrongQuestionBank[q.key];
      const wrongEntry = {
        key: q.key,
        subjectId: subj,
        topicId: topicMeta?.topicId || q.topicId || fullResult.topicId || null,
        grade: qGrade,
        levelId: q.levelId || fullResult.levelId || null,
        axisId,
        level,
        archetype: primaryArchetype || 'APPLICATION_DROP',
        has3D: Boolean(q.geogebra),
        count: (prevWrong?.count || 0) + 1,
        lastWrongAt: now,
      };
      if (isCustomOrNonStaticQuestion(q, fullResult)) {
        wrongEntry.snapshot = buildCompactQuestionSnapshot(q, subj, topicMeta);
      }
      branch.wrongQuestionBank[q.key] = wrongEntry;
    } else if (branch.wrongQuestionBank[q.key] || model.wrongQuestionBank?.[q.key]) {
      delete branch.wrongQuestionBank[q.key];
      if (model.wrongQuestionBank && model.wrongQuestionBank[q.key]) {
        delete model.wrongQuestionBank[q.key];
      }
    }
  });

  // Giữ tối đa 50 câu sai gần nhất trong nhánh môn
  branch.wrongQuestionBank = trimWrongQuestionBank(branch.wrongQuestionBank, MAX_WRONG_BANK_ENTRIES);

  // Lưu pool câu hỏi của đề vừa thi (tối đa 12 câu gọn) để ôn bù đúng đề/khối lớp
  const poolSnaps = questions
    .slice(0, MAX_RECENT_EXAM_POOL)
    .map((q) => buildCompactQuestionSnapshot(q, subj, inferTopicFromQuestion({ ...q, subjectId: subj }, subj)))
    .filter(Boolean);
  branch.recentExamQuestionPool = poolSnaps;

  const dominantGrade = [...gradeCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 12;
  branch.lastQuizContext = {
    subjectId: subj,
    grade: dominantGrade,
    topicIds: [...sessionTopicIds],
    assignmentId: fullResult.assignmentId || null,
    updatedAt: now,
  };

  // 4) Cập nhật Đồ thị tri thức dọc & thống nhất 1 thước đo năng lực Theta duy nhất
  try {
    await kg.updateKnowledgeGraphFromQuiz(fullResult, model, inferCognitiveLevel, modern);
  } catch (err) {
    console.warn('[ai] Cập nhật Longitudinal Knowledge Graph lỗi:', err);
  }

  const longBranch = kg.ensureSubjectLongitudinalProfile(model, subj, { createIfMissing: true });
  branch.theta = kg.computeUnifiedSubjectTheta(longBranch.longitudinal);
  branch.confidence = modern ? confidence(branch.evidence,branch.longitudinal.knowledgeNodes,getReferencePacks()) : Math.round(Math.min(0.98, 0.25 + 0.73 * (1 - Math.exp(-branch.totalQuestionsAnswered / 60))) * 100) / 100;
  branch.updatedAt = now;

  if (answeredCount > 0) {
    const diffIndex = computeQuizDifficultyIndex(questions, details);
    branch.scoreHistory.push({
      date: now,
      subjectId: subj,
      score: Number(fullResult.score) || 0,
      predicted: modern ? before : branch.predictedScore10,
      n: answeredCount,
      diff: Math.round(diffIndex * 100) / 100,
    });
    if (branch.scoreHistory.length > 30) {
      branch.scoreHistory = branch.scoreHistory.slice(-30);
    }
  }
  if (modern) {
    const score = forecast(branch,kg,getReferencePacks(),now);
    const evidence = branch.evidence;
    const hasCoverage = evidence.exams?.length > 0 ||
      (evidence.recent.length >= 60 && new Set(evidence.recent.map(row=>row.topic)).size >= 3);
    branch.predictedScore10 = Number.isFinite(score) && hasCoverage
      ? Math.round(score*10)/10 : null;
  } else branch.predictedScore10 = computeSubjectPredictedScore(branch);
  if (!modern && branch.scoreHistory.length > 0) {
    branch.scoreHistory[branch.scoreHistory.length - 1].predicted = branch.predictedScore10;
  }

  // Đồng bộ tham chiếu mức gốc sang môn vừa thi để UI cũ đọc tương thích
  model.totalQuizzes = branch.totalQuizzes;
  model.totalQuestionsAnswered = branch.totalQuestionsAnswered;
  model.totalCorrect = branch.totalCorrect;
  model.totalTimeSec = branch.totalTimeSec;
  model.theta = branch.theta;
  model.predictedScore10 = branch.predictedScore10;
  model.confidence = branch.confidence;
  model.cognitiveLevels = branch.cognitiveLevels;
  model.statementBreakdown = branch.statementBreakdown;
  model.archetypeCounts = branch.archetypeCounts;
  model.skills = { ...(model.skills || {}), ...branch.skills };
  model.wrongQuestionBank = buildCompactRootWrongBank(
    { ...(model.wrongQuestionBank || {}), ...branch.wrongQuestionBank },
    subj,
    MAX_WRONG_BANK_ENTRIES
  );
  model.scoreHistory = branch.scoreHistory;
  model.updatedAt = now;

  setState('aiModel', model);
  const uid = auth.currentUser?.uid || getState('user')?.uid;
  if (uid) {
    saveAiModelLocal(uid, model);
    if (isOnline()) {
      writeAiModelRemote(model, uid).catch((err) => {
        console.warn('[ai] Không đồng bộ được aiModel lên Firestore, xếp hàng offline:', err);
        enqueue({ type: 'aiModel', uid, payload: model, dedupeKey: `aiModel:${uid}` });
      });
    } else {
      enqueue({ type: 'aiModel', uid, payload: model, dedupeKey: `aiModel:${uid}` });
    }
  }

  const sessionDiagnosis = buildSessionDiagnosis(fullResult, model, [...detectedArchetypesInSession.entries()]);
  return { model, sessionDiagnosis };
}

/**
 * Tạo báo cáo chẩn đoán tức thì cho bài thi vừa nộp (hiển thị ngay trên màn Kết quả).
 */
export function buildSessionDiagnosis(fullResult, model, sessionArchetypes = []) {
  const subj = String(fullResult.subjectId || 'toan').toLowerCase();
  const branch = getSubjectAiProfile(model, subj, { createIfMissing: false });
  const detail = getSubjectPredictionDetail(branch);
  const predictedScore10 = detail ? detail.score10 : null;
  const predictedMargin = detail ? detail.margin : null;
  const predictedDisplay = detail ? formatPredictedScore(detail.score10, detail.margin, 'đ') : 'Chưa có dữ liệu';
  const confidencePercent = branch.evidence ? Math.round(branch.confidence*100) : detail ? Math.round(((branch.confidence && branch.confidence !== 0.25 ? branch.confidence : detail.confidence) || 0.25) * 100) : 0;
  const longProfile = ensureSubjectLongitudinalLite(model, subj, false).longitudinal;

  const topArchetypes = sessionArchetypes
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([id, count]) => ({
      ...(ERROR_ARCHETYPES[id] || ERROR_ARCHETYPES.CONCEPT_GAP),
      count,
    }));

  const watchlistChanges = longProfile?.lastSessionDiff?.current_test_diff?.watchlistChanges;
  const watchNotes = [];
  if (watchlistChanges?.resolvedInThisTest?.length) {
    watchNotes.push(`✅ Tiến bộ so với đề trước: ${watchlistChanges.resolvedInThisTest[0]}`);
  }
  if (watchlistChanges?.repeatedInThisTest?.length) {
    watchNotes.push(`🚨 Cảnh báo tái phạm: ${watchlistChanges.repeatedInThisTest[0]}`);
  } else if (watchlistChanges?.newlyDetected?.length) {
    watchNotes.push(`📌 Ghi sổ theo dõi: ${watchlistChanges.newlyDetected[0]}`);
  }

  const questions = Array.isArray(fullResult?.questions) ? fullResult.questions : [];
  const details = fullResult?.details || {};
  const answeredInSession = questions.length > 0
    ? questions.filter((q) => (details?.[q?.key] ?? (q?.id != null ? details?.[q.id] : undefined))?.answered === true).length
    : -1;
  if (fullResult.excludedAll) {
    return {
      headline:'Lượt này chưa có câu đủ điều kiện đánh giá năng lực.',
      predictedScore10,predictedMargin,predictedDisplay,confidencePercent,
      topArchetypes:[],weakestAxis:null,recommendation:'Hồ sơ năng lực được giữ nguyên.',
    };
  }
  if (answeredInSession === 0) {
    return {
      headline: 'Chưa ghi nhận câu trả lời nào trong lượt nộp này.',
      predictedScore10,
      predictedMargin,
      predictedDisplay,
      confidencePercent,
      topArchetypes: [],
      weakestAxis: null,
      recommendation: 'Hãy hoàn thành các câu hỏi trong đề để hệ thống phân tích hành vi làm bài và dự đoán điểm thi.',
    };
  }

  // Nếu không có lỗi nào trong bài (đúng 100%)
  if (topArchetypes.length === 0 && fullResult.wrongIds?.length === 0) {
    return {
      headline: 'Xuất sắc! Bạn đã nắm vững toàn bộ kiến thức trong bài thi này.',
      predictedScore10,
      predictedMargin,
      predictedDisplay,
      confidencePercent,
      topArchetypes: [],
      weakestAxis: null,
      recommendation: watchNotes.join(' · ') || 'Bạn có thể thử sức với các chuyên đề Vận dụng cao hoặc bài toán thực tế có mô hình 3D.',
    };
  }

  // Tìm trục kỹ năng yếu nhất của môn vừa thi
  const axes = SUBJECT_SKILL_AXES[subj] || SUBJECT_SKILL_AXES.toan;
  let weakestAxis = null;
  let minMastery = 1.0;

  axes.forEach((ax) => {
    const sk = branch.skills[`${subj}:${ax.id}`];
    if (sk && sk.attempts > 0 && sk.mastery < minMastery) {
      minMastery = sk.mastery;
      weakestAxis = { ...ax, masteryPercent: Math.round(sk.mastery * 100), attempts: sk.attempts };
    }
  });

  const primary = topArchetypes[0] || ERROR_ARCHETYPES.CONCEPT_GAP;
  return {
    headline: `Phát hiện khuôn mẫu thiếu sót chính: ${primary.name}`,
    predictedScore10,
    predictedMargin,
    predictedDisplay,
    confidencePercent,
    topArchetypes,
    weakestAxis,
    recommendation: watchNotes.length > 0 ? `${watchNotes.join(' · ')} — ${primary.remedy}` : primary.remedy,
  };
}

/* --------------------------------------------------------------------------
   6. THUẬT TOÁN SINH ĐỀ AI KHẮC PHỤC LỖ HỔNG (ADAPTIVE REMEDIAL QUIZ)
   -------------------------------------------------------------------------- */

/**
 * Tự động rút trích bộ đề ôn bù ngắn gọn 6–8 câu (5 phút) đúng khối lớp & chuyên đề vừa sai:
 * - Khóa số lượng câu trong `[6, 8]` (mặc định 7).
 * - Đọc đúng nhánh `model.subjects[subjectId]`, ưu tiên câu sai & câu cùng khối lớp trong đề vừa làm (`lastResult` / `teacher_exams`),
 *   rồi mới lấy từ kho tĩnh `loadQuestions` các chuyên đề CÙNG `grade` (tuyệt đối không lẫn câu Lớp 12 vào bài ôn bù Lớp 11).
 * @param {string|null} [preferredSubjectId=null]
 * @param {number} [targetCount=7]
 * @param {{grade?: number|null, topicId?: string|null}} [opts={}]
 * @returns {Promise<{subjectId: string, subjectName: string, questions: Array<Object>, focusSummary: string, grade: number}>}
 */
export async function generateAdaptiveRemedialQuiz(preferredSubjectId = null, targetCount = 12, opts = {}) {
  const model = getState('aiModel') || hydrateAiModel();
  const parsedCount = Number(targetCount);
  const effectiveCount = Math.min(20, Math.max(6, Number.isFinite(parsedCount) && parsedCount >= 6 ? Math.round(parsedCount) : 12));

  const loadedSubjects = getState('subjects') || [];
  const availableSubjIds = new Set(loadedSubjects.map((s) => s.id));
  let subjectId = preferredSubjectId ? String(preferredSubjectId).toLowerCase() : '';

  if (!subjectId) {
    subjectId = model.lastActiveSubjectId || getState('selection')?.subjectId || loadedSubjects[0]?.id || 'toan';
  }
  if (availableSubjIds.size && !availableSubjIds.has(subjectId) && !model.subjects?.[subjectId]) {
    subjectId = loadedSubjects[0]?.id || subjectId;
  }

  const branch = getSubjectAiProfile(model, subjectId, { createIfMissing: false });
  const wrongList = Object.values(branch.wrongQuestionBank || {}).filter((w) => w.subjectId === subjectId);

  const subjectNames = {
    toan: 'Toán học',
    vatly: 'Vật lí',
    tinhoc: 'Tin học',
    hoahoc: 'Hóa học',
    sinhhoc: 'Sinh học',
    tienganh: 'Tiếng Anh',
    lichsu: 'Lịch sử',
    gdqp: 'GDQP & AN',
  };

  // Xác định khối lớp mục tiêu (`targetGrade`) & chuyên đề vừa làm (`targetTopicIds`)
  const lastResult = getState('lastResult');
  const lastResultSameSubj = lastResult && String(lastResult.subjectId || '').toLowerCase() === subjectId ? lastResult : null;
  const ctx = branch.lastQuizContext || {};
  const explicitGrade = Number(opts?.grade);

  let targetGrade = Number.isFinite(explicitGrade) && explicitGrade >= 10 && explicitGrade <= 12
    ? explicitGrade
    : (Number(ctx.grade) || 0);

  if (!targetGrade && wrongList.length > 0) {
    const sortedWrong = [...wrongList].sort((a, b) => (b.lastWrongAt || 0) - (a.lastWrongAt || 0));
    const latestWrong = sortedWrong[0];
    if (Number(latestWrong?.grade)) {
      targetGrade = Number(latestWrong.grade);
    } else if (latestWrong?.topicId) {
      const meta = getSubjectTopicsMeta(subjectId).find((t) => t.id === latestWrong.topicId);
      if (meta?.grade) targetGrade = meta.grade;
    }
  }
  if (!targetGrade && lastResultSameSubj?.questions?.length) {
    const firstMeta = inferTopicFromQuestion({ ...lastResultSameSubj.questions[0], subjectId }, subjectId);
    targetGrade = firstMeta.grade || 12;
  }
  if (!targetGrade) targetGrade = 12;

  const targetTopicSet = new Set([
    ...(opts?.topicId ? [opts.topicId] : []),
    ...(Array.isArray(ctx.topicIds) ? ctx.topicIds : []),
    ...wrongList.map((w) => w.topicId).filter(Boolean),
  ]);

  // Tìm trục kỹ năng yếu nhất của môn này
  const axes = SUBJECT_SKILL_AXES[subjectId] || SUBJECT_SKILL_AXES.toan;
  let weakestAxis = axes[0];
  let lowestMastery = 1.0;
  axes.forEach((ax) => {
    const sk = branch.skills?.[`${subjectId}:${ax.id}`];
    const m = sk ? sk.mastery : 0.45;
    if (m < lowestMastery) {
      lowestMastery = m;
      weakestAxis = ax;
    }
  });

  // Gom nguồn câu hỏi từ đề vừa làm / đề giáo viên cục bộ trước, rồi mới nạp các pack cùng `targetGrade` từ ngân hàng tĩnh
  const candidatePool = [];
  const seenKey = new Set();
  const pushCandidate = (q, sourcePriority = 2) => {
    if (!q || !q.question) return;
    const key = String(q.key || q.id || '');
    if (!key || seenKey.has(key)) return;
    const meta = inferTopicFromQuestion({ ...q, subjectId }, subjectId);
    const qGrade = Number(q.grade) || Number(meta.grade) || 12;
    // Chốt chặn cứng: chỉ nhận câu hỏi đúng khối lớp `targetGrade`
    if (qGrade !== targetGrade) return;
    seenKey.add(key);
    candidatePool.push({
      ...q,
      key,
      id: q.id || key,
      subjectId,
      topicId: meta.topicId || q.topicId,
      grade: qGrade,
      _priority: sourcePriority,
    });
  };

  // 1) Snapshot câu sai lưu trong wrongQuestionBank
  const sortedWrongList = [...wrongList].sort(
    (a, b) => ((b.count || 1) * 2 + (b.has3D ? 1 : 0)) - ((a.count || 1) * 2 + (a.has3D ? 1 : 0))
  );
  sortedWrongList.forEach((w) => {
    if (w.snapshot) pushCandidate(w.snapshot, 0);
  });

  // 2) Câu cùng môn từ lần làm bài gần nhất & recentExamQuestionPool
  if (lastResultSameSubj && Array.isArray(lastResultSameSubj.questions)) {
    lastResultSameSubj.questions.forEach((q) => pushCandidate(q, 1));
  }
  if (Array.isArray(branch.recentExamQuestionPool)) {
    branch.recentExamQuestionPool.forEach((q) => pushCandidate(q, 1));
  }

  // 3) Câu từ đề riêng giáo viên lưu cục bộ (cùng môn, cùng khối lớp)
  try {
    const rawLocalExams = localStorage.getItem(LOCAL_TEACHER_EXAMS_KEY);
    const localExams = rawLocalExams ? JSON.parse(rawLocalExams) : [];
    if (Array.isArray(localExams)) {
      localExams
        .filter((ex) => String(ex?.subjectId || '').toLowerCase() === subjectId && Array.isArray(ex.questions))
        .slice(0, 6)
        .forEach((ex) => ex.questions.forEach((q) => pushCandidate(q, 1)));
    }
  } catch { /* ignore */ }

  // 4) Tải ngân hàng tĩnh CHỈ cho các chuyên đề thuộc đúng `targetGrade`
  const sameGradeTopics = getSubjectTopicsMeta(subjectId)
    .filter((t) => Number(t.grade) === targetGrade)
    .map((t) => t.id);

  if (sameGradeTopics.length > 0) {
    try {
      const bankPacks = await Promise.all(
        sameGradeTopics.map((tId) => loadQuestions(subjectId, { topicId: tId }).catch(() => []))
      );
      bankPacks.flat().forEach((q) => pushCandidate(q, 2));
    } catch { /* ignore */ }
  }

  const wrongKeySet = new Set(sortedWrongList.map((w) => w.key));
  const selected = [];
  const usedKeys = new Set();

  // Bước chọn 1: ưu tiên các câu từng làm sai (tối đa 50% đề ôn bù)
  for (const q of candidatePool) {
    if (selected.length >= Math.ceil(effectiveCount * 0.5)) break;
    if (wrongKeySet.has(q.key) && !usedKeys.has(q.key)) {
      selected.push(q);
      usedKeys.add(q.key);
    }
  }

  // Bước chọn 2: ưu tiên câu thuộc đúng chuyên đề vừa làm / chuyên đề sai trong `targetTopicSet`
  const targetLevel = lowestMastery < 0.45 ? 'NB' : lowestMastery < 0.65 ? 'TH' : 'VD';
  for (const q of candidatePool) {
    if (selected.length >= effectiveCount) break;
    if (usedKeys.has(q.key)) continue;
    const qLevel = inferCognitiveLevel(q);
    if (targetTopicSet.has(q.topicId) && (qLevel === targetLevel || q.geogebra)) {
      selected.push(q);
      usedKeys.add(q.key);
    }
  }

  for (const q of candidatePool) {
    if (selected.length >= effectiveCount) break;
    if (usedKeys.has(q.key)) continue;
    if (targetTopicSet.has(q.topicId) || inferSkillAxisId(q) === weakestAxis.id) {
      selected.push(q);
      usedKeys.add(q.key);
    }
  }

  // Bước chọn 3: bù thêm câu CÙNG khối lớp `targetGrade` (tuyệt đối không sang khối khác)
  for (const q of candidatePool) {
    if (selected.length >= effectiveCount) break;
    if (!usedKeys.has(q.key)) {
      selected.push(q);
      usedKeys.add(q.key);
    }
  }

  // Nếu nguồn đề lớp học cùng khối lớp có ít hơn 6 câu (ví dụ đề 4 câu mà kho tĩnh chưa có pack lớp đó),
  // tạo thêm biến thể luyện lại từ chính các câu cùng khối lớp đó để giữ đủ 6 câu (0% lẫn khối lớp khác).
  if (selected.length > 0 && selected.length < 6) {
    const baseLen = selected.length;
    let cloneIdx = 0;
    while (selected.length < 6) {
      const src = selected[cloneIdx % baseLen];
      cloneIdx += 1;
      selected.push({
        ...src,
        key: `${src.key}__rem${cloneIdx}`,
        id: `${src.id}__rem${cloneIdx}`,
      });
    }
  }

  const finalQuestions = selected.slice(0, effectiveCount).map((q) => {
    const clean = { ...q };
    delete clean._priority;
    return clean;
  });

  const topicLabels = getSubjectTopicsMeta(subjectId)
    .filter((t) => targetTopicSet.has(t.id) && Number(t.grade) === targetGrade)
    .map((t) => t.name);
  const focusLabel = topicLabels[0] || weakestAxis.short;

  const estMinutes = Math.max(5, Math.round(finalQuestions.length * 0.8));
  return {
    subjectId,
    grade: targetGrade,
    subjectName: `${subjectNames[subjectId] || subjectId} (Lớp ${targetGrade}) · Ôn bù ${finalQuestions.length} câu (${focusLabel})`,
    questions: finalQuestions,
    focusSummary: `Bộ ôn bù ${estMinutes} phút (${finalQuestions.length} câu · Lớp ${targetGrade}) tập trung vào "${focusLabel}" và các câu vừa làm sai.`,
  };
}

/* --------------------------------------------------------------------------
   7. GIA SƯ AI SOCRATIC & CHẨN ĐOÁN SÂU (LAZY LOADING + CLOUDFLARE KV CACHE)
   -------------------------------------------------------------------------- */

export { getSavedGeminiKey, saveGeminiKey };

const USER_CAUSE_TO_ARCHETYPE = Object.freeze({
  concept_gap: 'CONCEPT_GAP',
  careless: 'CALCULATION_TRAP',
  misread: 'RUSH_GUESSING',
  time_pressure: 'RUSH_GUESSING',
});

const USER_CAUSE_LABELS = Object.freeze({
  concept_gap: 'Hổng kiến thức',
  careless: 'Tính nhầm / Cẩu thả',
  misread: 'Đọc sai đề',
  time_pressure: 'Hết giờ / Áp lực',
});

const USER_CAUSE_OFFLINE_ADVICE = Object.freeze({
  concept_gap: '• 📚 Lời khuyên theo nguyên nhân (Hổng kiến thức): Hãy mở lại phần tóm tắt định nghĩa/công thức nền tảng của chuyên đề này và làm 3–5 câu mức Nhận biết trước khi làm tiếp.',
  careless: '• ⚡ Lời khuyên theo nguyên nhân (Tính nhầm / Cẩu thả): Sau mỗi bước biến đổi, hãy kiểm tra nhanh dấu âm/dương, điều kiện xác định và thử lại bằng giá trị đặc biệt.',
  misread: '• 👀 Lời khuyên theo nguyên nhân (Đọc sai đề): Hãy gạch chân các từ khóa phủ định ("không", "sai", "trừ"), đơn vị đo và yêu cầu cuối cùng của đề trước khi tính.',
  time_pressure: '• ⏱️ Lời khuyên theo nguyên nhân (Hết giờ / Áp lực): Nên chốt nhanh các câu Nhận biết trong dưới 45 giây và đánh dấu bỏ qua tạm thời câu tính dài để tránh mất điểm oan.',
});

/**
 * Ghi nhận nguyên nhân sai do học sinh tự gắn nhãn vào mô hình AI cục bộ.
 * Tránh cộng trùng khi học sinh đổi nhãn cho cùng 1 câu hỏi.
 * @param {string} subjectId
 * @param {string} questionKey
 * @param {string|null} causeId
 * @returns {boolean}
 */
export function recordUserMistakeCauseInAiModel(subjectId, questionKey, causeId) {
  const key = String(questionKey || '').trim();
  if (!key) return false;

  const model = getState('aiModel') || hydrateAiModel();
  const subj = String(subjectId || 'toan').toLowerCase();
  const branch = getSubjectAiProfile(model, subj, { createIfMissing: true });
  branch.userMistakeCauses = branch.userMistakeCauses && typeof branch.userMistakeCauses === 'object'
    ? branch.userMistakeCauses
    : {};

  const wrongEntry = branch.wrongQuestionBank?.[key] || null;
  const prevCause = wrongEntry?.userCause ?? branch.userMistakeCauses[key] ?? null;
  const nextCause = causeId && USER_CAUSE_TO_ARCHETYPE[causeId] ? causeId : null;

  if (prevCause === nextCause) return true;

  if (prevCause && USER_CAUSE_TO_ARCHETYPE[prevCause]) {
    const prevArch = USER_CAUSE_TO_ARCHETYPE[prevCause];
    branch.archetypeCounts[prevArch] = Math.max(0, (branch.archetypeCounts[prevArch] || 0) - 1);
  }
  if (nextCause && USER_CAUSE_TO_ARCHETYPE[nextCause]) {
    const nextArch = USER_CAUSE_TO_ARCHETYPE[nextCause];
    branch.archetypeCounts[nextArch] = (branch.archetypeCounts[nextArch] || 0) + 1;
  }

  if (wrongEntry) {
    wrongEntry.userCause = nextCause;
  }
  if (nextCause) {
    branch.userMistakeCauses[key] = nextCause;
  } else {
    delete branch.userMistakeCauses[key];
  }

  branch.updatedAt = Date.now();
  model.updatedAt = branch.updatedAt;
  setState('aiModel', model);

  const uid = auth.currentUser?.uid || getState('user')?.uid;
  if (uid) saveAiModelLocal(uid, model);
  return true;
}

/**
 * Phân tích sâu 1 câu hỏi học sinh làm sai (Lazy-loaded Socratic Tutor):
 * - BẢN VÁ KỸ THUẬT #2: Tạo khóa cache chuẩn `explain:${q.key}:${normalizedWrongOption}`.
 * - Kiểm tra local cache trước, sau đó gửi `action: 'explain-question'` + `cacheKey` lên Cloudflare Worker
 *   để tận dụng **Cloudflare KV Shared Cache** cho cả lớp dùng chung.
 * @param {Object} question
 * @param {any} userAnswer
 * @param {Object} gradeDetail
 * @param {{ userCause?: string|null }} [opts={}]
 * @returns {Promise<string>}
 */
export async function explainMistakeWithAi(question, userAnswer, gradeDetail, opts = {}) {
  const level = inferCognitiveLevel(question);
  const levelInfo = BKT_PRIORS[level] || BKT_PRIORS.TH;

  let userPickedText = 'Bỏ trống (Chưa trả lời)';
  let wrongOptToken = 'empty';
  if (question.type === 'mcq' && typeof userAnswer === 'number') {
    const opt = question.options?.find((o) => o.index === userAnswer);
    userPickedText = opt ? opt.text : `Phương án số ${userAnswer + 1}`;
    wrongOptToken = `opt_${userAnswer}`;
  } else if (question.type === 'truefalse' && userAnswer && typeof userAnswer === 'object') {
    userPickedText = (question.statements || [])
      .map((s) => `${s.id}) ${typeof userAnswer[s.id] === 'boolean' ? (userAnswer[s.id] ? 'Đúng' : 'Sai') : 'Trống'}`)
      .join(', ');
    wrongOptToken = (question.statements || [])
      .map((s) => `${s.id}${userAnswer[s.id] === true ? 'T' : userAnswer[s.id] === false ? 'F' : 'N'}`)
      .join('');
  } else if (userAnswer !== null && userAnswer !== undefined && String(userAnswer).trim() !== '') {
    userPickedText = String(userAnswer);
    wrongOptToken = String(userAnswer).trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_').slice(0, 32);
  }

  const userCause = opts?.userCause && USER_CAUSE_LABELS[opts.userCause] ? opts.userCause : null;
  const userCauseLabel = userCause ? USER_CAUSE_LABELS[userCause] : null;
  const sharedKvCacheKey = `explain:${question.key}:${wrongOptToken}${userCause ? `:${userCause}` : ''}`;

  // 1) Kiểm tra cache cục bộ trên máy trước
  try {
    const localHit = localStorage.getItem(`thkc_explain_cache_${sharedKvCacheKey}`);
    if (localHit) return localHit;
  } catch { /* ignore */ }

  // 2) Gọi qua Cloudflare Worker (có Edge + KV Cache dùng chung cho cả lớp) hoặc 1 Gemini Free Key duy nhất
  const prompt = [
    'Bạn là Gia sư AI Sư phạm THPT chuyên sâu chương trình GDPT 2018.',
    `Câu hỏi (${levelInfo.label}): ${question.question}`,
    `Học sinh đã chọn/trả lời: ${userPickedText}`,
    ...(userCauseLabel ? [`Học sinh tự nhận diện nguyên nhân sai: ${userCauseLabel}`] : []),
    `Đáp án đúng chuẩn: ${gradeDetail?.correctDisplay || ''}`,
    `Lời giải gốc: ${question.explanation || 'Không có'}`,
    ...(question.microTrace ? [`Các bước giải chuẩn (bám sát): ${question.microTrace}`] : []),
    'Hãy phân tích ngắn gọn trong 3 ý rõ ràng (dùng ký hiệu toán $...$ chuẩn KaTeX nếu có):',
    '1. [Bẫy tư duy / Nguyên nhân sai]: Chỉ ra vì sao học sinh lại nhầm sang đáp án đó (do làm ẩu hay hổng kiến thức tiên quyết lớp 10-11?).',
    '2. [Chìa khóa phương pháp]: Nêu công thức hoặc bước chuyển đổi cốt lõi để giải nhanh câu này.',
    '3. [Mẹo tránh sai lần sau]: 1 câu ghi nhớ ngắn gọn.',
  ].join('\n');

  try {
    const aiText = await invokeGeminiSingleKeyWithRetry(
      'explain-question',
      { contents: [{ parts: [{ text: prompt }] }] },
      sharedKvCacheKey
    );
    if (aiText) {
      const cleaned = aiText.trim();
      try {
        localStorage.setItem(`thkc_explain_cache_${sharedKvCacheKey}`, cleaned);
      } catch { /* ignore */ }
      return cleaned;
    }
  } catch (err) {
    console.warn('[ai] Gọi Gemini API lỗi, chuyển sang Socratic Engine nội bộ:', err);
  }

  // Fallback Socratic Engine (luôn chạy tức thì khi chưa cấu hình Key hoặc Offline)
  const lines = [];
  lines.push(`🔍 [Chẩn đoán Nhận thức — Mức ${levelInfo.label}]:`);

  if (question.type === 'truefalse' && Array.isArray(question.statements)) {
    const wrongStmts = question.statements.filter((s) => {
      const picked = userAnswer && typeof userAnswer === 'object' ? userAnswer[s.id] : undefined;
      return picked !== s.answer;
    });
    const wrongIds = wrongStmts.map((s) => s.id.toUpperCase()).join(', ');
    lines.push(`• Bạn bị mất điểm ở mệnh đề: ${wrongIds || 'a, b, c, d'}.`);
    if (wrongStmts.some((s) => s.id === 'c' || s.id === 'd') && !wrongStmts.some((s) => s.id === 'a')) {
      lines.push('• Nhận xét AI: Bạn nắm tốt giả thiết cơ bản ở ý A, B nhưng bị đứt gãy tư duy ở bước Vận dụng (ý C, D). Hãy chú ý lấy kết quả của mệnh đề A, B làm dữ kiện bắc cầu để tính mệnh đề C, D.');
    } else {
      lines.push('• Nhận xét AI: Bạn bị nhầm lẫn ngay từ mệnh đề cơ bản đầu tiên. Hãy kiểm tra lại công thức định nghĩa và dấu của biểu thức.');
    }
  } else if (question.type === 'short') {
    lines.push(`• Bạn điền "${userPickedText}" trong khi đáp án chuẩn là "${gradeDetail?.correctDisplay || ''}".`);
    lines.push('• Nhận xét AI: Với câu Trả lời ngắn Phần III (c_i = 0), lỗi phổ biến nhất là quên đổi đơn vị, làm tròn sai hàng thập phân hoặc thiếu dấu âm/dương.');
  } else {
    const cleanCorrect = String(gradeDetail?.correctDisplay || '').trim().replace(/\.+$/, '');
    lines.push(`• Phương án bạn chọn ("${userPickedText}") là phương án nhiễu thường gặp.`);
    lines.push(`• Đáp án đúng là: ${cleanCorrect}.`);
  }

  if (userCause && USER_CAUSE_OFFLINE_ADVICE[userCause]) {
    lines.push(USER_CAUSE_OFFLINE_ADVICE[userCause]);
  }
  if (question.geogebra) {
    lines.push('• 🧊 Gợi ý trực quan 3D: Câu hỏi này có mô hình GeoGebra 3D bên dưới lời giải — hãy bấm "Xem & tương tác trên GeoGebra" để xoay hình khối và quan sát trực tiếp.');
  }
  if (question.explanation) {
    lines.push(`• 💡 Hướng dẫn cốt lõi: ${question.explanation.slice(0, 280)}${question.explanation.length > 280 ? '...' : ''}`);
  }

  return lines.join('\n');
}
