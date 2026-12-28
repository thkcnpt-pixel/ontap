import { retention, targets, eligible, prepareEvidence } from './learning-evidence.js';
/* ==========================================================================
   js/services/knowledge-graph.service.js — Longitudinal Cognitive Diagnosis Engine
   Thiết kế theo 4 nguyên tắc cốt lõi + 4 bản vá kỹ thuật chuẩn Đo lường ĐGNL:
   1. Hạ tầng tối giản (Quy mô Lớp/Trường):
      - 1 Google Gemini Free API Key duy nhất + Simple Retry (đợi 3-6s nếu chạm 15 RPM).
      - 100% Lazy Loading: Lúc nộp bài chỉ tính IRT 3PL + EMA + Watchlist cục bộ (0 gọi API).
      - Tách rõ Cache: `/explain-question` dùng chung Cloudflare KV (`explain:qKey:wrongOpt`),
        còn `/analyze-progress` lưu riêng theo `attemptId` trong hồ sơ của từng học sinh.
   2. Hồ sơ Xuyên suốt (`Longitudinal StudentProfile`) & IRT 3PL Tham số cố định:
      - Không tự hiệu chuẩn đám đông, không trừ tay 80% gây phạt kép.
      - Gán sẵn (a_i, b_i, c_i) chuẩn: MCQ (c_i = 0.25), Từng mệnh đề Đúng/Sai a,b,c,d (c_i = 0.45),
        Trả lời ngắn (c_i = 0.00).
      - Time-Decay an toàn: CHỈ suy giảm theta về 0 khi `theta > 0`; nếu `theta <= 0` thì giữ nguyên
        `theta` (tránh học sinh mất gốc bỏ lâu lại được tăng điểm), chỉ giảm `retentionFactor`.
      - Luôn clamp `theta` trong `[-3.0, +3.0]` và chặn `P_i >= 1e-6` tránh lỗi chia 0 khi `c_i = 0`.
   3. Sổ theo dõi nhận thức (`Cognitive Watchlist`) nối giữa các bài thi:
      - Lưu `CARELESS_SLIP`, `LUCKY_GUESS` và lỗ hổng tiên quyết lớp 10–11 (`PREREQ_GAP`).
      - Tự động đối chiếu ở bài sau: ghi nhận Tiến bộ (`RESOLVED`) hoặc Cảnh báo lặp lại (`ESCALATED`).
   4. Payload Gemini Tối ưu (`previous_summary` + `current_test_diff`):
      - Nếu `testsCompletedBefore === 0` -> gắn `isFirstTest: true` để nhận xét nền tảng ban đầu.
      - Trần thời gian mỗi câu `MAX_QUESTION_TIME_SEC = 300` (5 phút) để tránh treo tab làm lệch `pacing`.
   Dev by Thkc
   ========================================================================== */

import { auth } from '../core/firebase.js';
import { getState } from '../core/state.js';
import { getTaxonomySync, getSubjectTopicsMeta, inferTopicFromQuestion } from './data.service.js';
import {
  getSavedAiProxyUrl,
  saveAiProxyUrl,
  invokeGeminiSingleKeyWithRetry,
} from '../core/ai-config.js';
import { isOnline } from './offline.service.js';

const ATTEMPT_REPORT_CACHE_PREFIX = 'thkc_attempt_ai_report_';
const LOCAL_EXPLAIN_CACHE_PREFIX = 'thkc_explain_cache_';

/** Trần thời gian tối đa tính cho 1 câu hỏi (300 giây = 5 phút) để chống mở tab bỏ đó làm lệch Pacing */
export const MAX_QUESTION_TIME_SEC = 300;

/** Hệ số suy giảm trí nhớ mỗi ngày không ôn tập (lambda = 0.015 / ngày) */
const DECAY_LAMBDA_PER_DAY = 0.015;

/* --------------------------------------------------------------------------
   1. BẢNG THAM SỐ IRT 3PL CỐ ĐỊNH CHUẨN (a_i, b_i, c_i)
   -------------------------------------------------------------------------- */

/**
 * Tham số IRT 3PL cố định theo định dạng câu hỏi & mức độ nhận thức:
 * - MCQ (4 lựa chọn): c = 0.25
 * - Từng mệnh đề Đúng/Sai riêng lẻ (a, b, c, d): c = 0.45 (chống cộng quá nhiều điểm khi đoán bừa 1 ý)
 * - Trả lời ngắn (Điền số / từ khóa): c = 0.00 (không thể khoanh lụi)
 */
export const FIXED_IRT_3PL_PARAMS = Object.freeze({
  mcq: {
    NB:  { a: 1.0, b: -1.2, c: 0.25, expectedSec: 30 },
    TH:  { a: 1.2, b: -0.3, c: 0.25, expectedSec: 50 },
    VD:  { a: 1.5, b:  0.8, c: 0.25, expectedSec: 90 },
    VDC: { a: 1.8, b:  1.8, c: 0.25, expectedSec: 150 },
  },
  truefalse_statement: {
    a: { level: 'NB',  a: 1.1, b: -1.0, c: 0.45, expectedSec: 25 },
    b: { level: 'TH',  a: 1.3, b: -0.2, c: 0.45, expectedSec: 35 },
    c: { level: 'VD',  a: 1.5, b:  0.7, c: 0.45, expectedSec: 55 },
    d: { level: 'VDC', a: 1.7, b:  1.6, c: 0.45, expectedSec: 80 },
  },
  short: {
    NB:  { a: 1.3, b: -0.5, c: 0.00, expectedSec: 45 },
    TH:  { a: 1.4, b:  0.2, c: 0.00, expectedSec: 70 },
    VD:  { a: 1.6, b:  1.0, c: 0.00, expectedSec: 120 },
    VDC: { a: 2.0, b:  2.0, c: 0.00, expectedSec: 180 },
  },
});

/* --------------------------------------------------------------------------
   2. ĐỒ THỊ TRI THỨC ĐA TẦNG TOÀN DIỆN LỚP 10-11-12 & KIẾN THỨC TIÊN QUYẾT
   -------------------------------------------------------------------------- */

export const KNOWLEDGE_GRAPH = Object.freeze({
  toan: {
    id: 'toan',
    name: 'Toán học THPT & Đánh giá Năng lực (Lớp 10 – 11 – 12)',
    domains: [
      {
        id: 'toan_daiso',
        name: '1. Đại Số, Phương Trình, Chuỗi Số & Tài Chính (10–11–12)',
        icon: '🔢',
        chapters: [
          {
            id: 'ds_nentang_10_11',
            name: 'Đại số nền tảng, Lượng giác & Mũ - Logarit (10–11)',
            topics: [
              {
                id: 'hs_bac123',
                name: 'Mô hình hàm bậc nhất, bậc hai, bậc ba & phân thức',
                lessonIds: ['bai_01', 'bai_02', 'bai_03'],
                featureIdx: 0,
                prereqId: 'alg_10_quadratic',
                prereqName: 'Tam thức bậc hai, Định lý Vi-ét & Dấu nhị thức (Lớp 10)',
              },
              {
                id: 'hs_luonggiac_mu',
                name: 'Hàm số & Phương trình Lượng giác, Mũ và Logarit',
                lessonIds: ['bai_04', 'bai_05'],
                featureIdx: 0,
                prereqId: 'alg_11_trig_log',
                prereqName: 'Công thức biến đổi lượng giác & Phép tính lũy thừa - logarit (Lớp 11)',
              },
            ],
          },
          {
            id: 'taichinh_dothi',
            name: 'Quy hoạch tuyến tính, Dãy số & Toán tài chính',
            topics: [
              {
                id: 'tc_quyhoach_he',
                name: 'Hệ phương trình, Hệ bất phương trình & Quy hoạch tuyến tính',
                lessonIds: ['bai_01', 'bai_02'],
                featureIdx: 4,
                prereqId: 'alg_10_linear_sys',
                prereqName: 'Biểu diễn miền nghiệm bất phương trình bậc nhất hai ẩn (Lớp 10)',
              },
              {
                id: 'tc_dothi_dayso',
                name: 'Cấp số cộng, Cấp số nhân, Giới hạn & Toán tài chính lãi suất',
                lessonIds: ['bai_04', 'bai_05'],
                featureIdx: 4,
                prereqId: 'alg_11_sequence',
                prereqName: 'Số hạng tổng quát & Tổng n số hạng đầu của CSC - CSN (Lớp 11)',
              },
            ],
          },
        ],
      },
      {
        id: 'toan_giaitich',
        name: '2. Giải Tích Hàm Số & Vi Tích Phân (11–12)',
        icon: '📈',
        chapters: [
          {
            id: 'ham_so',
            name: 'Ứng dụng Đạo hàm & Khảo sát Đồ thị Hàm số',
            topics: [
              {
                id: 'hs_cohoc_tonghop',
                name: 'Ý nghĩa cơ học của Đạo hàm v(t), a(t) & Cực trị thực tế',
                lessonIds: ['bai_07', 'bai_08'],
                featureIdx: 0,
                prereqId: 'calc_11_derivative',
                prereqName: 'Quy tắc tính đạo hàm hàm hợp & Tiếp tuyến đồ thị (Lớp 11)',
              },
            ],
          },
          {
            id: 'tich_phan',
            name: 'Nguyên hàm, Tích phân & Ứng dụng Thực tiễn',
            topics: [
              {
                id: 'tp_chuyendong',
                name: 'Tích phân chuyển động, Tốc độ biến thiên & Vi phân thực tế',
                lessonIds: ['bai_01', 'bai_02', 'bai_03', 'bai_04'],
                featureIdx: 1,
                prereqId: 'calc_11_kinematics',
                prereqName: 'Liên hệ đạo hàm - nguyên hàm giữa Quãng đường s(t), Vận tốc v(t), Gia tốc a(t)',
              },
              {
                id: 'tp_dientich',
                name: 'Tích phân Diện tích hình thang cong & Đồ thị cắt nhau',
                lessonIds: ['bai_05', 'bai_06', 'bai_10'],
                featureIdx: 2,
                prereqId: 'calc_12_abs_integral',
                prereqName: 'Phương trình hoành độ giao điểm & Khử dấu giá trị tuyệt đối |f(x) - g(x)|',
              },
              {
                id: 'tp_thetich',
                name: 'Tích phân Thể tích khối tròn xoay & Thiết diện vật thể 3D',
                lessonIds: ['bai_07', 'bai_08', 'bai_09'],
                featureIdx: 3,
                prereqId: 'geom_11_cross_section',
                prereqName: 'Công thức diện tích thiết diện S(x) & Phép quay quanh trục Ox',
              },
            ],
          },
        ],
      },
      {
        id: 'toan_hinh',
        name: '3. Hình Học Phẳng (Conic), Không Gian & Tọa Độ Oxyz (10–11–12)',
        icon: '🧊',
        chapters: [
          {
            id: 'hinh_conic_10',
            name: 'Đường Conic & Hệ thức lượng phẳng (10–12)',
            topics: [
              {
                id: 'hkg_conic',
                name: 'Mô hình Đường tròn, Elip, Hypebol & Parabol thực tế',
                lessonIds: ['bai_06'],
                featureIdx: 6,
                prereqId: 'geom_10_conic',
                prereqName: 'Phương trình chính tắc và tiêu cự của Elip, Hypebol, Parabol (Lớp 10)',
              },
            ],
          },
          {
            id: 'hinh_khong_gian',
            name: 'Hình học không gian thuần túy (11–12)',
            topics: [
              {
                id: 'hkg_goc_kc',
                name: 'Góc đường - mặt, Góc nhị diện & Khoảng cách chéo nhau',
                lessonIds: ['bai_01', 'bai_02', 'bai_03', 'bai_04'],
                featureIdx: 6,
                prereqId: 'geom_11_perpendicular',
                prereqName: 'Chứng minh đường vuông góc mặt, Định lý 3 đường vuông góc & Hệ thức lượng tam giác vuông (Lớp 10–11)',
              },
              {
                id: 'hkg_thetich',
                name: 'Thể tích khối đa diện (Chóp, Lăng trụ) & Khối Nón - Trụ - Cầu',
                lessonIds: ['bai_05', 'bai_06'],
                featureIdx: 6,
                prereqId: 'geom_11_altitude',
                prereqName: 'Xác định chân đường cao hình chóp & Tâm mặt cầu ngoại tiếp (Lớp 11)',
              },
            ],
          },
          {
            id: 'oxyz',
            name: 'Phương pháp tọa độ trong không gian Oxyz (12)',
            topics: [
              {
                id: 'oxyz_vecto',
                name: 'Vectơ trong không gian, Tích vô hướng - có hướng & Ứng dụng',
                lessonIds: ['bai_01', 'bai_02', 'bai_03'],
                featureIdx: 5,
                prereqId: 'geom_10_vector',
                prereqName: 'Các phép toán vectơ, Quy tắc hình hộp & Tích vô hướng (Lớp 10)',
              },
              {
                id: 'oxyz_pt',
                name: 'Phương trình Mặt cầu, Mặt phẳng & Đường thẳng trong Oxyz',
                lessonIds: ['bai_04', 'bai_05', 'bai_06', 'bai_07'],
                featureIdx: 5,
                prereqId: 'geom_12_normal_vec',
                prereqName: 'Xác định cặp vectơ chỉ phương và tích có hướng tìm vectơ pháp tuyến',
              },
              {
                id: 'oxyz_cuctri',
                name: 'Bài toán Cực trị hình học không gian Oxyz (VDC)',
                lessonIds: ['bai_08', 'bai_09', 'bai_10'],
                featureIdx: 5,
                prereqId: 'alg_10_inequality',
                prereqName: 'Bất đẳng thức tam giác, Bất đẳng thức Cauchy/Bunyakovsky & Hình chiếu điểm',
              },
            ],
          },
        ],
      },
      {
        id: 'toan_thongke',
        name: '4. Thống Kê Số Liệu, Tổ Hợp & Xác Suất (10–11–12 & ĐGNL)',
        icon: '🎲',
        chapters: [
          {
            id: 'to_hop_dem',
            name: 'Đại số Tổ hợp, Quy tắc đếm & Chia kẹo Euler (10–11–12)',
            topics: [
              {
                id: 'xs_dem_tuduy',
                name: 'Quy tắc đếm tư duy, Xếp chỗ & Hoán vị vòng tròn',
                lessonIds: ['bai_01', 'bai_02', 'bai_03', 'bai_04', 'bai_05'],
                featureIdx: 7,
                prereqId: 'prob_10_combinatorics',
                prereqName: 'Phân biệt Quy tắc cộng - nhân, Hoán vị P_n, Chỉnh hợp A_n^k và Tổ hợp C_n^k (Lớp 10)',
              },
              {
                id: 'xs_euler_bernoulli',
                name: 'Bài toán Chia kẹo Euler & Công thức lặp Bernoulli',
                lessonIds: ['bai_06'],
                featureIdx: 7,
                prereqId: 'prob_10_binomial',
                prereqName: 'Nhị thức Newton & Nguyên lý bù trừ trong bài toán đếm (Lớp 10)',
              },
            ],
          },
          {
            id: 'xac_suat_bayes',
            name: 'Xác suất cổ điển, Xác suất có điều kiện & Bayes (11–12)',
            topics: [
              {
                id: 'xs_trochoi_congnhan',
                name: 'Biến cố hợp - giao, Quy tắc cộng - nhân & Xác suất trò chơi',
                lessonIds: ['bai_03', 'bai_04', 'bai_05'],
                featureIdx: 8,
                prereqId: 'prob_11_independent',
                prereqName: 'Biến cố xung khắc, Biến cố độc lập & Biến cố đối (Lớp 11)',
              },
              {
                id: 'xs_bayes',
                name: 'Xác suất có điều kiện, Sơ đồ cây & Công thức Bayes thực tế',
                lessonIds: ['bai_07', 'bai_08'],
                featureIdx: 8,
                prereqId: 'prob_12_total_prob',
                prereqName: 'Công thức xác suất toàn phần P(B) = P(A)P(B|A) + P(Ā)P(B|Ā)',
              },
            ],
          },
        ],
      },
      {
        id: 'toan_logic_dgnl',
        name: '5. Tư Duy Logic, Lý Thuyết Đồ Thị & Mô Hình Hóa ĐGNL',
        icon: '🕸️',
        chapters: [
          {
            id: 'ly_thuyet_do_thi',
            name: 'Lý thuyết Đồ thị & Tối ưu hóa mạng lưới',
            topics: [
              {
                id: 'lg_dothi_euler',
                name: 'Đường đi Euler, Hamilton & Bài toán đường đi ngắn nhất',
                lessonIds: ['bai_03'],
                featureIdx: 4,
                prereqId: 'logic_10_graph',
                prereqName: 'Bậc của đỉnh trong đồ thị, Chu trình & Cây khung tối tiểu (Chuyên đề Toán 11–12)',
              },
            ],
          },
        ],
      },
    ],
  },
});

/** Tra cứu nhanh thông tin Topic (bao gồm `prereqName`) theo `topicId` */
const TOPIC_LOOKUP = new Map();
KNOWLEDGE_GRAPH.toan.domains.forEach((dom) => {
  dom.chapters.forEach((ch) => {
    ch.topics.forEach((tp) => {
      TOPIC_LOOKUP.set(tp.id, {
        ...tp,
        chapterId: ch.id,
        chapterName: ch.name,
        domainId: dom.id,
        domainName: dom.name,
      });
    });
  });
});

export function getTopicMetadata(topicId, subjectId = null) {
  const fromMath = TOPIC_LOOKUP.get(topicId);
  if (fromMath && (!subjectId || subjectId === 'toan')) return fromMath;

  const cleanId = String(topicId || '');
  let subj = subjectId;
  let rawTopicCode = cleanId;
  if (!subj && cleanId.includes('_')) {
    const idx = cleanId.indexOf('_');
    subj = cleanId.slice(0, idx);
    rawTopicCode = cleanId.slice(idx + 1);
  }
  if (subj) {
    const meta = getSubjectTopicsMeta(subj).find((t) => t.id === rawTopicCode || `${subj}_${t.id}` === cleanId);
    if (meta) {
      return {
        id: `${subj}_${meta.id}`,
        name: meta.name,
        grade: meta.grade,
        domain: meta.domain,
        prereqId: meta.prereqId,
        prereqName: meta.prereqName,
      };
    }
  }
  return fromMath || null;
}

/* --------------------------------------------------------------------------
   3. CÔNG THỨC TOÁN HỌC IRT 3PL CỐ ĐỊNH, TIME-DECAY AN TOÀN & CHỈ SỐ PHẨM CHẤT
   -------------------------------------------------------------------------- */

/**
 * Clamp giá trị năng lực theta luôn nằm trong khoảng chuẩn `[-3.0, +3.0]`.
 * @param {number} val
 * @returns {number}
 */
export function clampTheta(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0.0;
  return Math.round(Math.min(3.0, Math.max(-3.0, num)) * 1000) / 1000;
}

/**
 * BẢN VÁ KỸ THUẬT #1 — Time-Decay An Toàn:
 * - CHỈ suy giảm `theta` về 0 khi `theta > 0`.
 * - Nếu `theta <= 0` thì GIỮ NGUYÊN `theta` (tuyệt đối không nhân `exp(-lambda*days)` để tránh
 *   việc học sinh đang âm điểm bỏ lâu không học lại được kéo điểm tăng về 0!).
 * - Luôn giảm `retentionFactor` theo thời gian để hệ thống biết độ tươi mới của kiến thức.
 * @param {number} theta
 * @param {number} lastPracticedAt Epoch ms
 * @param {number} [nowMs]
 * @returns {{decayedTheta: number, retentionFactor: number, daysElapsed: number}}
 */
export function applySafeTimeDecay(theta, lastPracticedAt, nowMs = Date.now(), halfLife = null) {
  const cleanTheta = clampTheta(theta);
  if (!lastPracticedAt || lastPracticedAt <= 0) {
    return { decayedTheta: cleanTheta, retentionFactor: 1.0, daysElapsed: 0 };
  }
  const daysElapsed = Math.max(0, (nowMs - Number(lastPracticedAt)) / (24 * 3600 * 1000));
  const retentionFactor = halfLife > 0 ? retention(daysElapsed,halfLife) : Math.round(Math.exp(-DECAY_LAMBDA_PER_DAY * daysElapsed) * 1000) / 1000;

  // Chỉ suy giảm theta về 0 khi theta > 0; giữ nguyên nếu theta <= 0
  const decayedTheta = cleanTheta > 0
    ? clampTheta(cleanTheta * retentionFactor)
    : cleanTheta;

  return { decayedTheta, retentionFactor, daysElapsed: Math.round(daysElapsed * 10) / 10 };
}

/**
 * Tính xác suất trả lời đúng P_i(theta) theo mô hình IRT 3PL chuẩn:
 * P_i(theta) = c_i + (1 - c_i) / (1 + exp(-a_i * (theta - b_i)))
 * Luôn chặn `P_i >= 1e-6` và `P_i <= 1 - 1e-6` để tránh lỗi chia 0 khi `c_i = 0` (Phần III).
 * @param {number} theta
 * @param {{a: number, b: number, c: number}} params
 * @returns {number}
 */
export function computeIrt3plProbability(theta, { a = 1.2, b = 0.0, c = 0.25 } = {}) {
  const cleanTheta = clampTheta(theta);
  const cleanC = Math.min(0.5, Math.max(0.0, Number(c) || 0));
  const z = Math.max(-15, Math.min(15, Number(a || 1.2) * (cleanTheta - Number(b || 0))));
  const logistic = 1 / (1 + Math.exp(-z));
  const rawP = cleanC + (1 - cleanC) * logistic;
  return Math.min(1 - 1e-6, Math.max(1e-6, rawP));
}

/**
 * Cập nhật cộng dồn `theta` theo đạo hàm hợp lý IRT 3PL (Không phạt kép 80%):
 * dTheta = eta * a_i * ((P_i - c_i) / (P_i * (1 - c_i))) * (y_i - P_i)
 * Trong đó `P_i` đã được chặn `>= 1e-6` nên hoàn toàn an toàn kể cả khi `c_i = 0` ở Phần III.
 * @param {number} currentTheta
 * @param {boolean} isCorrect
 * @param {{a: number, b: number, c: number}} params
 * @param {number} [attemptsSoFar=0]
 * @returns {number} newTheta in [-3.0, +3.0]
 */
export function updateThetaIrt3pl(currentTheta, isCorrect, params, attemptsSoFar = 0) {
  const theta = clampTheta(currentTheta);
  const a = Number(params?.a) || 1.2;
  const b = Number(params?.b) || 0.0;
  const c = Math.min(0.5, Math.max(0.0, Number(params?.c) || 0));

  const P = computeIrt3plProbability(theta, { a, b, c });
  const y = isCorrect ? 1.0 : 0.0;

  // Tỉ số thông tin khả năng không phải đoán mò: (P - c) / (P * (1 - c))
  const effectiveNum = Math.max(0, P - c);
  const effectiveDen = Math.max(1e-6, P * (1 - c));
  const infoWeight = effectiveNum / effectiveDen;

  // Bước nhảy học tập giảm dần nhẹ khi số câu đã làm tăng để hội tụ ổn định
  const eta = 0.36 / (1 + 0.04 * Math.min(50, Math.max(0, Number(attemptsSoFar) || 0)));
  const delta = eta * a * infoWeight * (y - P);

  return clampTheta(theta + delta);
}

/**
 * Quy đổi `theta in [-3.0, +3.0]` sang thang điểm 10 hoặc phần trăm thành thạo `[5%, 98%]`.
 */
export function thetaToMasteryPercent(theta) {
  const p = 1 / (1 + Math.exp(-0.95 * clampTheta(theta)));
  return Math.round(Math.min(98, Math.max(5, p * 100)));
}

export function thetaToScore10(theta) {
  const p = 1 / (1 + Math.exp(-0.85 * clampTheta(theta)));
  return Math.round(Math.min(10, Math.max(1.2, p * 10.2)) * 100) / 100;
}

/* --------------------------------------------------------------------------
   4. ÁNH XẠ CÂU HỎI VÀO ĐỒ THỊ TRI THỨC 5 MIỀN
   -------------------------------------------------------------------------- */

/** Chỉ số đặc trưng (đầu vào mạng nơ-ron) tương ứng với từng vi chủ đề của đồ thị tri thức. */
const SKILL_FEATURE_IDX = Object.freeze({
  hs_bac123: 0, hs_luonggiac_mu: 0, hs_cohoc_tonghop: 0,
  tp_chuyendong: 1, tp_dientich: 2, tp_thetich: 3,
  tc_quyhoach_he: 4, tc_dothi_dayso: 4, lg_dothi_euler: 4,
  oxyz_vecto: 5, oxyz_pt: 5, oxyz_cuctri: 5,
  hkg_conic: 6, hkg_goc_kc: 6, hkg_thetich: 6,
  xs_dem_tuduy: 7, xs_euler_bernoulli: 7,
  xs_trochoi_congnhan: 8, xs_bayes: 8,
});

/**
 * Ánh xạ câu hỏi thuộc BẤT KỲ môn nào vào nút đồ thị tri thức tương ứng.
 * - Với Toán: ưu tiên `q.skill` nếu thuộc cây Toán 5 miền; nếu không (VD Toán 10–11 hoặc đề GV), dùng `inferTopicFromQuestion`.
 * - Với Vật lý & các môn khác: dùng `inferTopicFromQuestion` từ `taxonomy.json` kèm `prereqName` chuẩn.
 * @param {Object|null} q
 * @param {string} [fallbackSubjectId='toan']
 */
export function mapQuestionToGraphTopic(q, fallbackSubjectId = 'toan') {
  const subj = String(q?.subjectId || fallbackSubjectId || 'toan').toLowerCase();
  if (subj === 'toan') {
    const meta = q && q.skill ? TOPIC_LOOKUP.get(q.skill) : null;
    if (meta) {
      return {
        subjectId: 'toan',
        domainId: meta.domainId,
        chapterId: meta.chapterId,
        topicId: meta.id,
        topicMeta: meta,
        featureIdx: SKILL_FEATURE_IDX[meta.id] ?? 0,
      };
    }
  }

  const inferred = inferTopicFromQuestion(q, subj);
  const nodeId = `${subj}_${inferred.topicId}`;
  return {
    subjectId: subj,
    domainId: `${subj}_core`,
    chapterId: `${subj}_ch_${inferred.grade || 12}`,
    topicId: nodeId,
    topicMeta: {
      id: nodeId,
      name: inferred.name,
      grade: inferred.grade,
      domain: inferred.domain,
      prereqId: inferred.prereqId,
      prereqName: inferred.prereqName,
    },
    featureIdx: 0,
  };
}

/* --------------------------------------------------------------------------
   5. LONGITUDINAL STUDENT PROFILE & COGNITIVE WATCHLIST (TÁCH ĐỘC LẬP TỪNG MÔN)
   -------------------------------------------------------------------------- */

function createDefaultLongitudinalShape() {
  return {
    testsCompleted: 0,
    avgScore10: 0,
    axesEma: {
      accuracy: 0.60,
      carefulness: 0.75,
      consistency: 0.75,
      pacing: 0.75,
      resilience: 0.45,
    },
    prevAxesEma: {
      accuracy: 0.60,
      carefulness: 0.75,
      consistency: 0.75,
      pacing: 0.75,
      resilience: 0.45,
    },
    knowledgeNodes: {},
    watchlist: {
      slips: {},
      luckyGuesses: {},
      prerequisites: {},
    },
    lastSessionDiff: null,
  };
}

function normalizeLongitudinalShape(cur = {}) {
  const defaults = createDefaultLongitudinalShape();
  const safeCur = cur && typeof cur === 'object' ? cur : {};
  return {
    ...defaults,
    ...safeCur,
    axesEma: { ...defaults.axesEma, ...(safeCur.axesEma || {}) },
    prevAxesEma: { ...defaults.prevAxesEma, ...(safeCur.prevAxesEma || {}) },
    knowledgeNodes: safeCur.knowledgeNodes && typeof safeCur.knowledgeNodes === 'object' ? safeCur.knowledgeNodes : {},
    watchlist: {
      slips: safeCur.watchlist?.slips && typeof safeCur.watchlist.slips === 'object' ? safeCur.watchlist.slips : {},
      luckyGuesses: safeCur.watchlist?.luckyGuesses && typeof safeCur.watchlist.luckyGuesses === 'object' ? safeCur.watchlist.luckyGuesses : {},
      prerequisites: safeCur.watchlist?.prerequisites && typeof safeCur.watchlist.prerequisites === 'object' ? safeCur.watchlist.prerequisites : {},
    },
  };
}

export function ensureLongitudinalProfile(aiModel, subjectId = null) {
  if (subjectId) {
    return ensureSubjectLongitudinalProfile(aiModel, subjectId).longitudinal;
  }
  aiModel.longitudinal = normalizeLongitudinalShape(aiModel.longitudinal);
  return aiModel.longitudinal;
}

/**
 * Đảm bảo nhánh Hồ sơ Dọc riêng cho từng môn học (`aiModel.subjects[subjectId]`).
 * @param {Object} aiModel
 * @param {string} [subjectId='toan']
 * @param {{createIfMissing?: boolean}} [opts]
 */
export function ensureSubjectLongitudinalProfile(aiModel, subjectId = 'toan', { createIfMissing = true } = {}) {
  const subj = String(subjectId || 'toan').toLowerCase();
  if (!aiModel || typeof aiModel !== 'object') {
    return {
      longitudinal: createDefaultLongitudinalShape(),
      graphTopicStats: {},
      graphOpStats: {
        modeling: { attempts: 0, correct: 0 },
        calculation: { attempts: 0, correct: 0 },
        spatial: { attempts: 0, correct: 0 },
      },
    };
  }

  if (!createIfMissing && (!aiModel.subjects || !aiModel.subjects[subj])) {
    // Tương thích ngược: chỉ dùng nhánh gốc cũ cho môn Toán nếu `subjects.toan` chưa được tạo
    if (subj === 'toan' && aiModel.longitudinal && (aiModel.longitudinal.testsCompleted || 0) > 0) {
      return {
        longitudinal: normalizeLongitudinalShape(aiModel.longitudinal),
        graphTopicStats: aiModel.graphTopicStats || {},
        graphOpStats: aiModel.graphOpStats || {
          modeling: { attempts: 0, correct: 0 },
          calculation: { attempts: 0, correct: 0 },
          spatial: { attempts: 0, correct: 0 },
        },
      };
    }
    return {
      longitudinal: createDefaultLongitudinalShape(),
      graphTopicStats: {},
      graphOpStats: {
        modeling: { attempts: 0, correct: 0 },
        calculation: { attempts: 0, correct: 0 },
        spatial: { attempts: 0, correct: 0 },
      },
    };
  }

  aiModel.subjects = aiModel.subjects && typeof aiModel.subjects === 'object' ? aiModel.subjects : {};
  if (!aiModel.subjects[subj] || typeof aiModel.subjects[subj] !== 'object') {
    const legacySeed = subj === 'toan' && aiModel.longitudinal ? aiModel.longitudinal : {};
    aiModel.subjects[subj] = {
      longitudinal: normalizeLongitudinalShape(legacySeed),
      graphTopicStats: subj === 'toan' && aiModel.graphTopicStats ? { ...aiModel.graphTopicStats } : {},
      graphOpStats: subj === 'toan' && aiModel.graphOpStats
        ? { ...aiModel.graphOpStats }
        : {
            modeling: { attempts: 0, correct: 0 },
            calculation: { attempts: 0, correct: 0 },
            spatial: { attempts: 0, correct: 0 },
          },
    };
  } else {
    const br = aiModel.subjects[subj];
    br.longitudinal = normalizeLongitudinalShape(br.longitudinal);
    br.graphTopicStats = br.graphTopicStats && typeof br.graphTopicStats === 'object' ? br.graphTopicStats : {};
    br.graphOpStats = br.graphOpStats && typeof br.graphOpStats === 'object'
      ? br.graphOpStats
      : {
          modeling: { attempts: 0, correct: 0 },
          calculation: { attempts: 0, correct: 0 },
          spatial: { attempts: 0, correct: 0 },
        };
  }

  return aiModel.subjects[subj];
}

/**
 * Chuẩn hóa thời gian mỗi câu: tránh bắt nhầm lỗi vội vàng khi học sinh làm trên giấy / cuộn trang đọc đề.
 * Nếu tổng thời gian thực tế đủ dài (`avg >= 14s`) nhưng có nhiều câu bị ghi < 4s do bấm nhanh sau khi giải nháp,
 * phân bổ lại thời gian theo trọng số độ khó và dạng thức câu hỏi.
 * @param {Array<Object>} questions
 * @param {Object} details
 * @param {Object} rawTimeMap
 * @param {number} totalDurationSec
 * @returns {Record<string, number>}
 */
export function normalizeQuestionTimes(questions = [], details = {}, rawTimeMap = {}, totalDurationSec = 0) {
  const out = {};
  if (!Array.isArray(questions) || !questions.length) return out;

  const totalDur = Math.max(questions.length * 3, Number(totalDurationSec) || 0);
  const answeredCount = questions.filter((q) => details?.[q.key]?.answered).length || questions.length;
  const avgPerAnswered = totalDur / Math.max(1, answeredCount);

  let rawSum = 0;
  let fastClicksOnLongSession = 0;
  let maxSingleRaw = 0;

  for (const q of questions) {
    const t = Math.min(MAX_QUESTION_TIME_SEC, Math.max(0, Number(rawTimeMap?.[q.key]) || 0));
    rawSum += t;
    if (t > maxSingleRaw) maxSingleRaw = t;
    if (details?.[q.key]?.answered && t > 0 && t < 4) {
      fastClicksOnLongSession += 1;
    }
  }

  const hasScrollSkew =
    (avgPerAnswered >= 14 && fastClicksOnLongSession >= 2) ||
    (questions.length >= 5 && totalDur > 0 && maxSingleRaw > totalDur * 0.45) ||
    (totalDur >= 60 && rawSum < totalDur * 0.35);

  if (!hasScrollSkew && rawSum > 0) {
    for (const q of questions) {
      const t = Number(rawTimeMap?.[q.key]);
      out[q.key] = Math.min(MAX_QUESTION_TIME_SEC, Math.max(1, Number.isFinite(t) && t > 0 ? t : avgPerAnswered));
    }
    return out;
  }

  const levelWeights = { NB: 1.0, TH: 1.35, VD: 1.9, VDC: 2.6 };
  const weights = questions.map((q) => {
    const lv = q?.levelId || 'TH';
    const baseW = levelWeights[lv] || 1.35;
    const typeMul = q?.type === 'truefalse' ? 1.8 : q?.type === 'short' ? 1.6 : 1.0;
    return baseW * typeMul;
  });
  const sumW = weights.reduce((s, w) => s + w, 0) || 1;

  questions.forEach((q, idx) => {
    const est = (totalDur * weights[idx]) / sumW;
    out[q.key] = Math.round(Math.min(MAX_QUESTION_TIME_SEC, Math.max(2, est)) * 10) / 10;
  });
  return out;
}

/**
 * Thước đo năng lực tổng hợp duy nhất (`theta` in [-3.0, +3.0]) từ các nút kiến thức trong môn.
 * @param {Object} subjectLongProfile
 * @returns {number}
 */
export function computeUnifiedSubjectTheta(subjectLongProfile) {
  const nodes = Object.values(subjectLongProfile?.knowledgeNodes || {});
  const now = Date.now();
  let weightedSum = 0;
  let weightTotal = 0;

  for (const node of nodes) {
    const attempts = Number(node?.attempts) || 0;
    if (attempts <= 0) continue;
    const decayed = applySafeTimeDecay(node.theta, node.lastPracticedAt, now, node.halfLife);
    const w = Math.max(0.2, Math.min(1.0, attempts / 5));
    weightedSum += decayed.decayedTheta * w;
    weightTotal += w;
  }

  if (weightTotal <= 0) return 0.0;
  return clampTheta(weightedSum / weightTotal);
}

/**
 * Cập nhật toàn bộ Hồ sơ Dài hạn (`Longitudinal StudentProfile`), 5 Trục Phẩm Chất ĐGNL
 * và đối chiếu **Sổ Theo Dõi Nhận Thức (`Cognitive Watchlist`)** ngay sau khi nộp bài.
 * Chạy 100% cục bộ trong < 10ms, KHÔNG gọi Gemini API (Lazy Loading).
 */
export async function updateKnowledgeGraphFromQuiz(fullResult, aiModel, inferLevelFn, prepared = false) {
  const subjectId = String(fullResult.subjectId || 'toan').toLowerCase();
  const modern = Object.hasOwn(targets,subjectId);
  if (modern && !prepared) {
    const valid = (fullResult.questions || []).filter(q=>eligible(q,fullResult));
    if (!valid.length) return;
    const branch = ensureSubjectLongitudinalProfile(aiModel,subjectId);
    fullResult = prepareEvidence({...fullResult,questions:valid},subjectId,branch,Date.now(),inferLevelFn || (()=>'TH'));
  }
  const subjBranch = ensureSubjectLongitudinalProfile(aiModel, subjectId, { createIfMissing: true });
  const longProfile = subjBranch.longitudinal;
  const topicStats = subjBranch.graphTopicStats || {};
  const opStats = subjBranch.graphOpStats || {
    modeling: { attempts: 0, correct: 0 },
    calculation: { attempts: 0, correct: 0 },
    spatial: { attempts: 0, correct: 0 },
  };

  const questions = Array.isArray(fullResult.questions) ? fullResult.questions : [];
  const details = fullResult.details || {};
  const normalizedTimes = normalizeQuestionTimes(
    questions,
    details,
    fullResult.timePerQuestion || {},
    fullResult.durationSec
  );
  const now = Date.now();
  const testsCompletedBefore = Number(longProfile.testsCompleted) || 0;

  // Lưu lại snapshot 5 trục cũ trước khi cập nhật bài mới
  const prevAxesSnapshot = { ...(longProfile.axesEma || {}) };
  longProfile.prevAxesEma = prevAxesSnapshot;

  // Lưu snapshot trạng thái Watchlist cũ để tạo `previous_summary`
  const previousWatchlistSummary = {
    testsCompletedBefore,
    isFirstTest: testsCompletedBefore === 0,
    fiveAxesEMA: {
      accuracy: Math.round((prevAxesSnapshot.accuracy || 0.6) * 100),
      carefulness: Math.round((prevAxesSnapshot.carefulness || 0.75) * 100),
      consistency: Math.round((prevAxesSnapshot.consistency || 0.75) * 100),
      pacing: Math.round((prevAxesSnapshot.pacing || 0.75) * 100),
      resilience: Math.round((prevAxesSnapshot.resilience || 0.45) * 100),
    },
    recurringSlips: Object.values(longProfile.watchlist.slips || {})
      .filter((s) => s.status !== 'RESOLVED')
      .map((s) => `${s.topicName} (lặp lại ${s.count} đề)`),
    unverifiedLuckyGuesses: Object.values(longProfile.watchlist.luckyGuesses || {})
      .filter((g) => g.status === 'VERIFY_NEEDED')
      .map((g) => g.topicName),
    unresolvedPrerequisites: Object.values(longProfile.watchlist.prerequisites || {})
      .filter((p) => p.status !== 'RESOLVED')
      .map((p) => `${p.prereqName} -> ảnh hưởng ${p.topicName}`),
  };

  // Biến thống kê trong bài hiện tại để tính 5 trục phẩm chất & đối chiếu Watchlist
  let easyAttempted = 0;
  let easySlips = 0;
  let hardAttempted = 0;
  let hardCorrect = 0;
  let pacingGoodCount = 0;
  let consistencyPenalty = 0;

  const sessionTopicTouch = new Map();
  const decayedInSession = new Set();
  const fallbackAvgSec = questions.length > 0
    ? Math.min(MAX_QUESTION_TIME_SEC, Math.max(5, (Number(fullResult.durationSec) || 30) / questions.length))
    : 30;

  questions.forEach((q, idx) => {
    const det = details[q.key];
    if (!det || det.answered === false) return;

    const level = typeof inferLevelFn === 'function' ? inferLevelFn(q, idx) : 'TH';
    const rawSpentSec = Number(normalizedTimes[q.key]) || fallbackAvgSec;
    const spentSec = Math.min(MAX_QUESTION_TIME_SEC, Math.max(1, rawSpentSec));

    const mapped = mapQuestionToGraphTopic(q, subjectId);
    const weight = modern ? q.weight : 1;
    const topicMeta = mapped.topicMeta || getTopicMetadata(mapped.topicId, subjectId) || { id: mapped.topicId, name: mapped.topicId, prereqName: 'Kiến thức nền tảng THPT' };

    const node = longProfile.knowledgeNodes[mapped.topicId] || {
      topicId: mapped.topicId,
      theta: 0.0,
      attempts: 0,
      correct: 0,
      pointsSum: 0,
      confidence: 0.15,
      lastPracticedAt: now,
      retentionFactor: 1.0,
    };

    // Chỉ áp dụng Safe Time-Decay 1 lần duy nhất cho nhánh thực sự có câu hỏi trong bài này
    if (!decayedInSession.has(mapped.topicId)) {
      decayedInSession.add(mapped.topicId);
      if (node.attempts > 0) {
        const decayed = applySafeTimeDecay(node.theta, node.lastPracticedAt, now, node.halfLife);
        node.theta = decayed.decayedTheta;
      }
    }

    if (modern) {
      const topic = inferTopicFromQuestion(q,subjectId);
      node.bankTopic = topic.topicId;
      node.topicName = topic.name || topic.topicId;
      node.halfLife ||= 7;
      const days = Math.max(0,(now-node.lastPracticedAt)/86400000);
      // Spaced recall adjusts half-life more than immediate practice.
      const gain = days >= 1 ? 1 : .2;
      node.halfLife = Math.min(180,Math.max(1,node.halfLife*2**(gain*weight*(q.ratio-.5))));
      node.evidenceCount = (node.evidenceCount || 0)+weight;
    }
    const touch = sessionTopicTouch.get(mapped.topicId) || {
      topicId: mapped.topicId,
      topicMeta,
      easyWrong: 0,
      easyRight: 0,
      hardRightFastMcq: 0,
      hardRightSolid: 0,
      total: 0,
      right: 0,
    };
    touch.total += 1;
    touch.right += modern ? q.ratio : Number(!!det.isCorrect);

    // 2) Cập nhật IRT 3PL theo đúng định dạng câu hỏi
    if (q.type === 'truefalse' && Array.isArray(q.statements) && q.statements.length > 0) {
      // BẢN VÁ KỸ THUẬT #3: Mỗi mệnh đề Đúng/Sai a, b, c, d có c_i = 0.45
      const userAnsObj = det.userAnswer && typeof det.userAnswer === 'object' ? det.userAnswer : {};
      const stmtSec = spentSec / q.statements.length;
      q.statements.forEach((s) => {
        const sId = String(s.id || 'a').toLowerCase();
        const sParams = modern
          ? itemParameters(q, s)
          : FIXED_IRT_3PL_PARAMS.truefalse_statement[sId] || FIXED_IRT_3PL_PARAMS.truefalse_statement.b;
        const picked = userAnsObj[s.id];
        if (typeof picked !== 'boolean') return; // Không phạt mệnh đề học sinh chưa làm
        const stmtCorrect = picked === s.answer;

        const share = modern ? weight/q.statements.length : 1;
        const next = updateThetaIrt3pl(node.theta, stmtCorrect, sParams, node.attempts);
        node.theta += share*(next-node.theta);
        node.attempts += share;
        if (stmtCorrect) node.correct += share;

        if (modern ? ['NB','TH'].includes(s.levelId) : sId === 'a' || sId === 'b') {
          easyAttempted += 1;
          if (!stmtCorrect && (node.theta >= 0.25 || stmtSec < 8)) {
            easySlips += 1;
            touch.easyWrong += 1;
          } else if (stmtCorrect) {
            touch.easyRight += 1;
          }
        } else {
          hardAttempted += 1;
          if (stmtCorrect) hardCorrect += 1;
        }
      });
      node.pointsSum += modern ? weight*q.ratio : Number(det.points) || 0;
      if (spentSec >= 35 && spentSec <= MAX_QUESTION_TIME_SEC) {
        pacingGoodCount += 1;
      }
    } else {
      const formatGroup = q.type === 'short' || q.part === 3 ? FIXED_IRT_3PL_PARAMS.short : FIXED_IRT_3PL_PARAMS.mcq;
      const qParams = modern ? itemParameters(q, null, level) : formatGroup[level] || formatGroup.TH;
      const isCorrect = Boolean(det.isCorrect);
      const prevTheta = node.theta;

      const next = updateThetaIrt3pl(prevTheta, isCorrect, qParams, node.attempts);
      node.theta += weight*(next-prevTheta);
      node.attempts += weight;
      if (isCorrect) node.correct += weight;
      node.pointsSum += modern ? weight*q.ratio : Number(det.points) || 0;

      // Kiểm tra Pacing hợp lý (trong khoảng 0.35x -> 2.2x thời gian chuẩn, đã trần 300s)
      if (spentSec >= qParams.expectedSec * 0.35 && spentSec <= Math.min(MAX_QUESTION_TIME_SEC, qParams.expectedSec * 2.2)) {
        pacingGoodCount += 1;
      }

      // Phân loại Careless Slip vs Lucky Guess
      if (level === 'NB' || level === 'TH') {
        easyAttempted += 1;
        if (!isCorrect) {
          if (prevTheta >= 0.25 || spentSec < 12) {
            easySlips += 1;
            touch.easyWrong += 1;
            consistencyPenalty += 0.15;
          }
        } else {
          touch.easyRight += 1;
        }
      } else {
        // Câu khó (VD / VDC)
        hardAttempted += 1;
        if (isCorrect) {
          hardCorrect += 1;
          const isFastMcq = qParams.c >= 0.2 && spentSec < qParams.expectedSec * 0.35;
          if (!modern && isFastMcq && (prevTheta < -0.1 || touch.easyWrong > 0)) {
            touch.hardRightFastMcq += 1;
            consistencyPenalty += 0.2;
          } else {
            touch.hardRightSolid += 1;
          }
        }
      }
    }

    node.confidence = Math.round(Math.min(0.98, 1 - Math.exp(-node.attempts / 12)) * 100) / 100;
    node.lastPracticedAt = now;
    node.retentionFactor = 1.0;
    longProfile.knowledgeNodes[mapped.topicId] = node;
    sessionTopicTouch.set(mapped.topicId, touch);

    // Giữ tương thích với graphTopicStats
    const prevSt = topicStats[mapped.topicId] || { attempts: 0, correct: 0, pointsSum: 0 };
    prevSt.attempts += weight;
    prevSt.correct += modern ? weight*q.ratio : Number(!!det.isCorrect);
    prevSt.pointsSum += modern ? weight*q.ratio : Number(det.points) || 0;
    topicStats[mapped.topicId] = prevSt;

    // Cập nhật Cấp 4: Thao tác tư duy
    const text = `${q.question || ''}`.toLowerCase();
    if (q.geogebra || mapped.domainId === 'toan_hinh' || mapped.topicId === 'tp_thetich') {
      opStats.spatial.attempts += weight;
      opStats.spatial.correct += modern ? weight*q.ratio : Number(!!det.isCorrect);
    }
    if (text.length > 180 || mapped.topicId === 'tp_chuyendong' || mapped.topicId === 'xs_bayes') {
      opStats.modeling.attempts += weight;
      opStats.modeling.correct += modern ? weight*q.ratio : Number(!!det.isCorrect);
    }
    if (q.part === 3 || q.type === 'short' || (q.type === 'truefalse' && det.correctCount >= 2)) {
      opStats.calculation.attempts += weight;
      opStats.calculation.correct += modern ? weight*q.ratio : Number(!!det.isCorrect);
    }
  });

  subjBranch.graphTopicStats = topicStats;
  subjBranch.graphOpStats = opStats;
  // Giữ tham chiếu ở gốc cho tương thích ngược với các view hiện tại
  aiModel.longitudinal = longProfile;
  aiModel.graphTopicStats = topicStats;
  aiModel.graphOpStats = opStats;

  // 3) Đối chiếu & Cập nhật Sổ Theo Dõi Nhận Thức (Cognitive Watchlist)
  const watchlistChanges = {
    resolvedInThisTest: [],
    repeatedInThisTest: [],
    newlyDetected: [],
  };

  sessionTopicTouch.forEach((touch, topicId) => {
    const node = longProfile.knowledgeNodes[topicId];
    const tName = touch.topicMeta.name;
    const prereqName = touch.topicMeta.prereqName;

    // 3a) Đối chiếu CARELESS_SLIP (Biết làm nhưng ẩu)
    const existingSlip = longProfile.watchlist.slips[topicId];
    const hasSlipThisTime = touch.easyWrong > 0 && (node.theta >= 0.2 || touch.hardRightSolid > 0);

    if (hasSlipThisTime) {
      if (existingSlip) {
        existingSlip.count += 1;
        existingSlip.streakClean = 0;
        existingSlip.status = existingSlip.count >= 2 ? 'ESCALATED' : 'ACTIVE';
        existingSlip.lastSeenAt = now;
        watchlistChanges.repeatedInThisTest.push(`Tái phạm lỗi làm ẩu ở "${tName}" (lặp lại ${existingSlip.count} đề)`);
      } else {
        longProfile.watchlist.slips[topicId] = {
          topicId,
          topicName: tName,
          count: 1,
          streakClean: 0,
          status: 'ACTIVE',
          lastSeenAt: now,
        };
        watchlistChanges.newlyDetected.push(`Phát hiện lỗi làm ẩu câu cơ bản ở "${tName}" dù năng lực nhánh này khá tốt`);
      }
    } else if (existingSlip && existingSlip.status !== 'RESOLVED' && touch.easyRight >= 1 && touch.easyWrong === 0) {
      existingSlip.streakClean = (existingSlip.streakClean || 0) + 1;
      existingSlip.status = 'RESOLVED';
      existingSlip.resolvedAt = now;
      watchlistChanges.resolvedInThisTest.push(`Đã khắc phục thành công lỗi làm ẩu ở "${tName}"`);
    }

    // 3b) Đối chiếu LUCKY_GUESS (Nghi vấn khoanh lụi trúng câu khó)
    const existingGuess = longProfile.watchlist.luckyGuesses[topicId];
    if (existingGuess && existingGuess.status === 'VERIFY_NEEDED') {
      if (touch.hardRightSolid >= 1 || (touch.right === touch.total && touch.total >= 2)) {
        existingGuess.status = 'VERIFIED';
        watchlistChanges.resolvedInThisTest.push(`Đã kiểm chứng thực lực ở "${tName}" (không còn nghi vấn khoanh lụi)`);
      } else if (touch.right === 0) {
        existingGuess.status = 'EXPOSED_GAP';
        watchlistChanges.repeatedInThisTest.push(`Xác nhận câu đúng ở đề trước thuộc "${tName}" là khoanh lụi — đề này đã lộ lỗ hổng`);
      }
    } else if (touch.hardRightFastMcq > 0 && (touch.easyWrong > 0 || node.theta < 0.1)) {
      longProfile.watchlist.luckyGuesses[topicId] = {
        topicId,
        topicName: tName,
        count: (existingGuess?.count || 0) + 1,
        status: 'VERIFY_NEEDED',
        lastSeenAt: now,
      };
      watchlistChanges.newlyDetected.push(`Nghi vấn khoanh lụi câu khó ở "${tName}" (cần kiểm chứng lại ở đề sau bằng câu điền đáp án ngắn)`);
    }

    // 3c) Đối chiếu PREREQ_GAP (Lỗ hổng kiến thức tiên quyết lớp 10-11)
    const existingPrereq = longProfile.watchlist.prerequisites[topicId];
    if (node.theta <= -0.35 && touch.right < touch.total) {
      if (existingPrereq) {
        existingPrereq.count += 1;
        existingPrereq.status = existingPrereq.count >= 2 ? 'ESCALATED' : 'ACTIVE';
        existingPrereq.theta = node.theta;
        watchlistChanges.repeatedInThisTest.push(`Chưa xử lý xong lỗ hổng tiên quyết "${prereqName}" (kéo điểm "${tName}" xuống)`);
      } else {
        longProfile.watchlist.prerequisites[topicId] = {
          topicId,
          topicName: tName,
          prereqName,
          count: 1,
          status: 'ACTIVE',
          theta: node.theta,
          lastSeenAt: now,
        };
        watchlistChanges.newlyDetected.push(`Phát hiện lỗ hổng kiến thức tiên quyết: "${prereqName}"`);
      }
    } else if (existingPrereq && existingPrereq.status !== 'RESOLVED' && node.theta >= 0.15) {
      existingPrereq.status = 'RESOLVED';
      existingPrereq.theta = node.theta;
      watchlistChanges.resolvedInThisTest.push(`Đã lấp được lỗ hổng tiên quyết "${prereqName}" (nhánh "${tName}" đã vượt ngưỡng an toàn)`);
    }
  });

  // 4) Cập nhật EMA cho 5 Trục Phẩm Chất Làm Bài Chuẩn ĐGNL
  const sessionAccuracy = Number(fullResult.maxPoints) > 0
    ? Math.min(1, Math.max(0, (Number(fullResult.earnedPoints) || 0) / Number(fullResult.maxPoints)))
    : (fullResult.total > 0 ? Math.min(1, (Number(fullResult.correct) || 0) / fullResult.total) : 0.5);
  const sessionCarefulness = easyAttempted > 0 ? Math.max(0.1, 1 - (easySlips / easyAttempted)) : prevAxesSnapshot.carefulness;
  const sessionConsistency = Math.max(0.15, Math.min(0.98, 1 - consistencyPenalty));
  const sessionPacing = questions.length > 0 ? Math.max(0.2, Math.min(0.98, pacingGoodCount / questions.length)) : prevAxesSnapshot.pacing;
  const sessionResilience = hardAttempted > 0 ? Math.max(0.1, hardCorrect / hardAttempted) : prevAxesSnapshot.resilience;

  const alpha = testsCompletedBefore === 0 ? 0.75 : 0.35; // Bài đầu tiên hội tụ nhanh, các bài sau mượt theo EMA
  const updateEma = (prev, curr) => Math.round(((1 - alpha) * (Number(prev) || 0.6) + alpha * curr) * 1000) / 1000;

  longProfile.axesEma = {
    accuracy: updateEma(prevAxesSnapshot.accuracy, sessionAccuracy),
    carefulness: updateEma(prevAxesSnapshot.carefulness, sessionCarefulness),
    consistency: updateEma(prevAxesSnapshot.consistency, sessionConsistency),
    pacing: updateEma(prevAxesSnapshot.pacing, sessionPacing),
    resilience: updateEma(prevAxesSnapshot.resilience, sessionResilience),
  };

  const currScore10 = Number(fullResult.score) || 0;
  const prevAvgScore = Number(longProfile.avgScore10) || currScore10;
  longProfile.testsCompleted = testsCompletedBefore + 1;
  longProfile.avgScore10 = Math.round((((prevAvgScore * testsCompletedBefore) + currScore10) / longProfile.testsCompleted) * 100) / 100;

  // 5) Đóng gói Payload chuẩn 2 phần (`previous_summary` + `current_test_diff`) để sẵn sàng khi học sinh bấm xem AI
  const fmtDelta = (currVal, prevVal) => {
    const diff = Math.round((currVal - prevVal) * 100);
    return diff >= 0 ? `+${diff}%` : `${diff}%`;
  };
  const scoreDiff = Math.round((currScore10 - prevAvgScore) * 100) / 100;

  // Cắt tỉa Sổ theo dõi nhận thức (tối đa 20 mục / nhóm) để document `users/{uid}` luôn gọn < 30KB
  const pruneBucket = (bucket, limit = 20) => {
    if (!bucket || typeof bucket !== 'object') return {};
    const entries = Object.entries(bucket);
    if (entries.length <= limit) return bucket;
    entries.sort((a, b) => {
      const aRes = a[1]?.status === 'RESOLVED' ? 1 : 0;
      const bRes = b[1]?.status === 'RESOLVED' ? 1 : 0;
      if (aRes !== bRes) return aRes - bRes;
      return (Number(b[1]?.lastSeenAt || b[1]?.detectedAt) || 0) - (Number(a[1]?.lastSeenAt || a[1]?.detectedAt) || 0);
    });
    return Object.fromEntries(entries.slice(0, limit));
  };
  if (longProfile.watchlist) {
    longProfile.watchlist.slips = pruneBucket(longProfile.watchlist.slips, 18);
    longProfile.watchlist.luckyGuesses = pruneBucket(longProfile.watchlist.luckyGuesses, 16);
    longProfile.watchlist.prerequisites = pruneBucket(longProfile.watchlist.prerequisites, 16);
  }

  longProfile.lastSessionDiff = {
    attemptId: `att_${fullResult.createdAt || now}`,
    previous_summary: previousWatchlistSummary,
    current_test_diff: {
      isFirstTest: testsCompletedBefore === 0,
      testTitle: fullResult.subjectName || 'Bài kiểm tra',
      score10: currScore10,
      scoreDeltaVsAvg: testsCompletedBefore === 0 ? 'Bài đầu tiên (Baseline)' : (scoreDiff >= 0 ? `+${scoreDiff}đ` : `${scoreDiff}đ`),
      fiveAxesCurrent: {
        accuracy: Math.round(longProfile.axesEma.accuracy * 100),
        carefulness: Math.round(longProfile.axesEma.carefulness * 100),
        consistency: Math.round(longProfile.axesEma.consistency * 100),
        pacing: Math.round(longProfile.axesEma.pacing * 100),
        resilience: Math.round(longProfile.axesEma.resilience * 100),
      },
      fiveAxesDelta: {
        accuracy: fmtDelta(longProfile.axesEma.accuracy, prevAxesSnapshot.accuracy),
        carefulness: fmtDelta(longProfile.axesEma.carefulness, prevAxesSnapshot.carefulness),
        consistency: fmtDelta(longProfile.axesEma.consistency, prevAxesSnapshot.consistency),
        pacing: fmtDelta(longProfile.axesEma.pacing, prevAxesSnapshot.pacing),
        resilience: fmtDelta(longProfile.axesEma.resilience, prevAxesSnapshot.resilience),
      },
      watchlistChanges,
    },
  };
}

/* --------------------------------------------------------------------------
   6. QUẢN LÝ PROXY URL & MẠNG NƠ-RON MLP HỖ TRỢ DỰ ĐOÁN NHÁNH CHƯA THI
   -------------------------------------------------------------------------- */

let baseWeightsCache = null;

export { getSavedAiProxyUrl, saveAiProxyUrl, invokeGeminiSingleKeyWithRetry };

export async function loadNeuralWeights() {
  return null;
}

export function runNeuralForward() {
  return null;
}

/* --------------------------------------------------------------------------
   7. DỰNG CÂY TRI THỨC 5 MIỀN KÈM THETA IRT 3PL & TIÊN QUYẾT 10-11-12
   -------------------------------------------------------------------------- */

export function buildEvaluatedKnowledgeTree(aiModel, subjectId = 'toan') {
  const cleanSubj = String(subjectId || 'toan').toLowerCase();
  const subjBranch = ensureSubjectLongitudinalProfile(aiModel, cleanSubj, { createIfMissing: false });
  const longProfile = subjBranch.longitudinal;
  const nodesMap = longProfile.knowledgeNodes || {};
  const topicStats = subjBranch.graphTopicStats || {};
  const opStats = subjBranch.graphOpStats || {};
  const featureSums = new Array(9).fill(0);
  const featureCounts = new Array(9).fill(0);
  const now = Date.now();

  let domainsList = KNOWLEDGE_GRAPH[cleanSubj]?.domains;
  if (!Array.isArray(domainsList)) {
    const topics = getSubjectTopicsMeta(cleanSubj);
    const subjMeta = getTaxonomySync()?.subjects?.find((s) => s.id === cleanSubj);
    const byDomain = new Map();
    topics.forEach((t) => {
      const domName = t.domain || `Chuyên đề trọng tâm ${subjMeta?.name || cleanSubj.toUpperCase()}`;
      if (!byDomain.has(domName)) byDomain.set(domName, []);
      byDomain.get(domName).push({
        id: `${cleanSubj}_${t.id}`,
        name: t.name,
        lessonIds: [t.id],
        grade: t.grade,
        featureIdx: 0,
        prereqId: t.prereqId,
        prereqName: t.prereqName,
      });
    });

    let domIdx = 0;
    domainsList = [...byDomain.entries()].map(([domName, domTopics]) => {
      domIdx += 1;
      return {
        id: `${cleanSubj}_dom_${domIdx}`,
        name: domName,
        icon: subjMeta?.icon || '📚',
        chapters: [
          {
            id: `${cleanSubj}_ch_${domIdx}`,
            name: domName,
            topics: domTopics,
          },
        ],
      };
    });
  } else if (cleanSubj === 'toan') {
    const extraTopics = getSubjectTopicsMeta('toan')
      .filter((t) => ['ALG10', 'VECTO10', 'LUONGGIAC11', 'MULOG11', 'DAOHAM11', 'TK1012'].includes(t.id))
      .map((t) => ({
        id: `toan_${t.id}`,
        name: t.name,
        lessonIds: [t.id],
        grade: t.grade,
        featureIdx: 0,
        prereqId: t.prereqId,
        prereqName: t.prereqName,
      }));
    const hasExtraActivity = extraTopics.some((tp) => (nodesMap[tp.id]?.attempts || 0) > 0);
    if (hasExtraActivity) {
      domainsList = [
        ...domainsList,
        {
          id: 'toan_10_11_extra',
          name: '6. Chuyên đề Nền tảng Lớp 10 – 11 & Thống kê',
          icon: '📘',
          chapters: [{ id: 'toan_ch_10_11', name: 'Chuyên đề Toán 10 – 11 & Thống kê ghép nhóm', topics: extraTopics }],
        },
      ];
    }
  }

  const tree = domainsList.map((dom) => {
    let domAttempts = 0;
    let domWeightedTheta = 0;
    let domWeightSum = 0;

    const chapters = dom.chapters.map((ch) => {
      let chAttempts = 0;
      let chWeightedTheta = 0;
      let chWeightSum = 0;

      const topics = ch.topics.map((tp) => {
        const node = nodesMap[tp.id];
        const legacySt = topicStats[tp.id] || { attempts: 0, correct: 0, pointsSum: 0 };
        const attempts = node ? node.attempts : legacySt.attempts;
        const correct = node ? node.correct : legacySt.correct;

        let theta = 0.0;
        let retentionFactor = 1.0;
        let masteryPercent = null;

        if (attempts > 0) {
          if (node) {
            const decayed = applySafeTimeDecay(node.theta, node.lastPracticedAt, now, node.halfLife);
            theta = decayed.decayedTheta;
            retentionFactor = decayed.retentionFactor;
          } else {
            const ratio = legacySt.pointsSum / attempts;
            theta = clampTheta((ratio - 0.5) * 3.2);
          }
          masteryPercent = thetaToMasteryPercent(theta);

          const confWeight = Math.max(0.2, Math.min(1.0, attempts / 5));
          chAttempts += attempts;
          chWeightedTheta += theta * confWeight;
          chWeightSum += confWeight;

          if (tp.featureIdx !== undefined) {
            featureSums[tp.featureIdx] += masteryPercent / 100;
            featureCounts[tp.featureIdx] += 1;
          }
        }

        return {
          ...tp,
          attempts,
          correct,
          theta,
          retentionFactor,
          masteryPercent,
          status: masteryPercent === null ? 'untested' : masteryPercent >= 72 ? 'strong' : masteryPercent >= 52 ? 'mid' : 'weak',
        };
      });

      domAttempts += chAttempts;
      domWeightedTheta += chWeightedTheta;
      domWeightSum += chWeightSum;

      const chTheta = chWeightSum > 0 ? clampTheta(chWeightedTheta / chWeightSum) : 0;
      const chMastery = chWeightSum > 0 ? thetaToMasteryPercent(chTheta) : null;

      return {
        ...ch,
        attempts: chAttempts,
        theta: chTheta,
        masteryPercent: chMastery,
        status: chMastery === null ? 'untested' : chMastery >= 72 ? 'strong' : chMastery >= 52 ? 'mid' : 'weak',
        topics,
      };
    });

    const domTheta = domWeightSum > 0 ? clampTheta(domWeightedTheta / domWeightSum) : 0;
    const domMastery = domWeightSum > 0 ? thetaToMasteryPercent(domTheta) : null;

    return {
      ...dom,
      attempts: domAttempts,
      theta: domTheta,
      masteryPercent: domMastery,
      status: domMastery === null ? 'untested' : domMastery >= 72 ? 'strong' : domMastery >= 52 ? 'mid' : 'weak',
      chapters,
    };
  });

  const featureVector = new Array(12).fill(0.5);
  for (let i = 0; i < 9; i += 1) {
    if (featureCounts[i] > 0) {
      featureVector[i] = Math.min(0.98, Math.max(0.05, featureSums[i] / featureCounts[i]));
    }
  }
  const getOpRate = (op) => {
    const attempts = Number(op?.attempts) || 0;
    const correct = Number(op?.correct) || 0;
    return Math.min(0.98, Math.max(0.05, (correct + 1.5) / (attempts + 3.0)));
  };
  featureVector[9] = getOpRate(opStats.modeling);
  featureVector[10] = getOpRate(opStats.calculation);
  featureVector[11] = getOpRate(opStats.spatial);

  return { tree, featureVector, opStats, longProfile };
}

/* --------------------------------------------------------------------------
   8. ĐÁNH GIÁ TIẾN TRÌNH DÀI HẠN (DÙNG CHUNG `invokeGeminiSingleKeyWithRetry` TỪ `ai-config.js`)
   -------------------------------------------------------------------------- */

/**
 * Đánh giá Tiến trình Dài hạn (Longitudinal Evaluation):
 * - BẢN VÁ KỸ THUẬT #2: Tuyệt đối KHÔNG lưu `/analyze-progress` vào Cloudflare KV chung.
 *   Lưu riêng theo `attemptId` vào `localStorage` / hồ sơ cá nhân của học sinh để F5 không gọi lại API.
 * - BẢN VÁ KỸ THUẬT #4: Nếu `isFirstTest === true` (`testsCompletedBefore === 0`), hướng dẫn Gemini
 *   nhận xét kiểu "Đánh giá nền tảng ban đầu" thay vì so sánh quá khứ.
 * - LAZY LOADING: Mặc định `callLlm = false` khi chỉ mở màn hình; chỉ khi người dùng bấm nút
 *   "🧠 Xem Gia sư AI Nhận xét Tiến trình" (`forceLlm = true`) mới gọi Gemini API.
 */
export async function runDeepCognitiveEvaluation(aiModel, { forceLlm = false, subjectId = null } = {}) {
  const activeSubj = String(subjectId || aiModel?.lastActiveSubjectId || 'toan').toLowerCase();
  const { tree, featureVector, opStats, longProfile } = buildEvaluatedKnowledgeTree(aiModel, activeSubj);

  const sessionDiff = longProfile.lastSessionDiff || {
    attemptId: `att_init_${longProfile.testsCompleted || 0}`,
    previous_summary: {
      testsCompletedBefore: Math.max(0, (longProfile.testsCompleted || 0) - 1),
      isFirstTest: (longProfile.testsCompleted || 0) <= 1,
      fiveAxesEMA: {
        accuracy: Math.round((longProfile.axesEma?.accuracy || 0.6) * 100),
        carefulness: Math.round((longProfile.axesEma?.carefulness || 0.75) * 100),
        consistency: Math.round((longProfile.axesEma?.consistency || 0.75) * 100),
        pacing: Math.round((longProfile.axesEma?.pacing || 0.75) * 100),
        resilience: Math.round((longProfile.axesEma?.resilience || 0.45) * 100),
      },
      recurringSlips: Object.values(longProfile.watchlist?.slips || {}).map((s) => s.topicName),
      unverifiedLuckyGuesses: Object.values(longProfile.watchlist?.luckyGuesses || {}).map((g) => g.topicName),
      unresolvedPrerequisites: Object.values(longProfile.watchlist?.prerequisites || {}).map((p) => `${p.prereqName} -> ${p.topicName}`),
    },
    current_test_diff: {
      isFirstTest: (longProfile.testsCompleted || 0) <= 1,
      testTitle: 'Tổng hợp hồ sơ hiện tại',
      score10: longProfile.avgScore10 || 0,
      scoreDeltaVsAvg: 'Baseline',
      watchlistChanges: { resolvedInThisTest: [], repeatedInThisTest: [], newlyDetected: [] },
    },
  };

  const uid = auth.currentUser?.uid || getState('user')?.uid || 'anon';
  const personalAttemptCacheKey = `${ATTEMPT_REPORT_CACHE_PREFIX}${uid}_${activeSubj}_${sessionDiff.attemptId}`;

  // 1) Kiểm tra cache theo `attemptId` trong hồ sơ cục bộ của chính học sinh đó (F5 không tốn API)
  let cachedPersonalReport = null;
  try {
    const raw = localStorage.getItem(personalAttemptCacheKey);
    if (raw) cachedPersonalReport = JSON.parse(raw);
  } catch { /* ignore */ }

  let llmReport = cachedPersonalReport;
  let engineSource = cachedPersonalReport
    ? 'Gia sư AI Gemini (Đã lưu theo AttemptId trong hồ sơ cá nhân)'
    : 'IRT 3PL + Sổ Theo Dõi Hành Vi Học Tập';

  // 2) Lazy Loading: Chỉ gọi Gemini khi học sinh chủ động bấm nút (`forceLlm === true`) và chưa có cache cho attemptId này
  if (forceLlm && !llmReport) {
    const isFirst = Boolean(sessionDiff.previous_summary?.isFirstTest || sessionDiff.current_test_diff?.isFirstTest);
    const compactPayload = {
      isFirstTest: isFirst,
      previous_summary: sessionDiff.previous_summary,
      current_test_diff: sessionDiff.current_test_diff,
    };

    const systemInstruction = isFirst
      ? 'Đây là BÀI THI ĐẦU TIÊN của học sinh (isFirstTest: true). Hãy viết nhận xét kiểu "Đánh giá nền tảng ban đầu (Baseline)", tuyệt đối KHÔNG bịa ra việc so sánh với các bài thi quá khứ.'
      : 'Hãy đóng vai Gia sư đồng hành theo sát tiến trình, đối chiếu `previous_summary` và `current_test_diff` để chỉ rõ sự thay đổi qua thời gian (tiến bộ ở đâu, lỗi ẩu hay lỗ hổng nào giậm chân tại chỗ).';

    const prompt = [
      'Bạn là Gia sư AI Chẩn đoán Năng lực THPT theo chuẩn IRT 3PL.',
      systemInstruction,
      'Trả về đúng JSON hợp lệ theo schema 4 trường sau (không bọc markdown):',
      '{',
      '  "cognitivePersona": "Nhận xét tiến bộ / Định hình nền tảng ban đầu và biến thiên 5 trục phẩm chất (Thực lực, Cẩn thận, Nhất quán, Tốc độ, Vượt khó)",',
      '  "contrastiveReasoning": "Phân tích Sổ theo dõi nhận thức (Watchlist): chỉ rõ lỗi làm ẩu (CARELESS_SLIP), câu nghi khoanh lụi (LUCKY_GUESS) hoặc sự phân hóa giữa các nhánh Toán Số / Hình / Thống kê",',
      '  "bottleneckOperation": "Chẩn đoán lỗ hổng kiến thức tiên quyết lớp 10-11 (prerequisites) nào đang cản trở nhánh lớp 12",',
      '  "actionPlan": "Đề xuất đúng 2-3 mục tiêu ôn tập cụ thể, rõ số câu và dạng bài cho lần làm đề tới"',
      '}',
      `PAYLOAD: ${JSON.stringify(compactPayload)}`,
    ].join('\n');

    try {
      const rawText = await invokeGeminiSingleKeyWithRetry(
        'analyze-progress',
        {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
        },
        '' // Không truyền cacheKey để Cloudflare Worker không lưu vào KV chung!
      );

      if (rawText) {
        llmReport = JSON.parse(rawText.replace(/```json|```/g, '').trim());
        engineSource = 'Gemini 3.5 Flash-Lite (Longitudinal Tutor — 1 Free Key)';
        try {
          localStorage.setItem(personalAttemptCacheKey, JSON.stringify(llmReport));
        } catch { /* ignore */ }
      }
    } catch (err) {
      console.warn('[longitudinal-ai] Gọi Gemini lỗi, hiển thị kết quả từ Watchlist:', err);
    }
  }

  const finalReport = llmReport || buildLongitudinalWatchlistReport(tree, longProfile, sessionDiff);

  return {
    tree,
    longProfile,
    sessionDiff,
    neuralResult: null,
    neuralMeta: null,
    report: finalReport,
    engineSource,
    hasCachedLlm: Boolean(llmReport),
    evaluatedAt: Date.now(),
  };
}

function buildLongitudinalWatchlistReport(tree, longProfile, sessionDiff) {
  const testedDomains = tree.filter((d) => d.masteryPercent !== null);
  const isFirst = (longProfile.testsCompleted || 0) <= 1;

  if ((longProfile.testsCompleted || 0) === 0 || testedDomains.length === 0) {
    return {
      cognitivePersona: 'Chưa có bài làm (Đang chờ bài thi đầu tiên để thiết lập Hồ sơ Nền tảng Baseline)',
      contrastiveReasoning: 'Hệ thống sử dụng mô hình IRT 3PL cố định (MCQ c=0.25, Đúng/Sai từng ý c=0.45, Trả lời ngắn c=0.00) để tự động tách biệt lỗi làm ẩu (Careless Slip) và khoanh lụi câu khó (Lucky Guess).',
      bottleneckOperation: 'Sổ theo dõi nhận thức (Cognitive Watchlist) sẽ tự động ghi lại các lỗ hổng tiên quyết lớp 10–11 sau khi bạn nộp bài đầu tiên.',
      actionPlan: 'Hãy hoàn thành 1 bài luyện tập hoặc đề giáo viên giao để khởi tạo 5 trục phẩm chất ĐGNL.',
    };
  }

  const diff = sessionDiff?.current_test_diff || {};
  const changes = diff.watchlistChanges || { resolvedInThisTest: [], repeatedInThisTest: [], newlyDetected: [] };
  const axes = longProfile.axesEma || {};

  const persona = isFirst
    ? `[Đánh giá nền tảng ban đầu - Đề số 1] Điểm đạt ${diff.score10 || longProfile.avgScore10}đ. Chỉ số Cẩn thận đạt ${Math.round((axes.carefulness || 0.75) * 100)}%, Nhất quán đạt ${Math.round((axes.consistency || 0.75) * 100)}%, Vượt khó đạt ${Math.round((axes.resilience || 0.45) * 100)}%.`
    : `[Tiến trình Đề số ${longProfile.testsCompleted} · Biến thiên ${diff.scoreDeltaVsAvg || '+0đ'}] Thực lực: ${Math.round((axes.accuracy || 0.6) * 100)}% (${diff.fiveAxesDelta?.accuracy || '+0%'}) · Cẩn thận: ${Math.round((axes.carefulness || 0.75) * 100)}% (${diff.fiveAxesDelta?.carefulness || '+0%'}) · Tốc độ: ${Math.round((axes.pacing || 0.75) * 100)}% (${diff.fiveAxesDelta?.pacing || '+0%'}).`;

  const watchParts = [];
  if (changes.resolvedInThisTest?.length) {
    watchParts.push(`✅ Tiến bộ rõ rệt: ${changes.resolvedInThisTest.join('; ')}.`);
  }
  if (changes.repeatedInThisTest?.length) {
    watchParts.push(`🚨 Lỗi tái diễn qua nhiều đề: ${changes.repeatedInThisTest.join('; ')}.`);
  }
  if (changes.newlyDetected?.length) {
    watchParts.push(`📌 Ghi vào Sổ theo dõi mới: ${changes.newlyDetected.join('; ')}.`);
  }
  if (watchParts.length === 0) {
    const sortedDom = [...testedDomains].sort((a, b) => (b.masteryPercent || 0) - (a.masteryPercent || 0));
    watchParts.push(`Phong độ ổn định. Nhánh mạnh nhất hiện tại là "${sortedDom[0].name}" (${sortedDom[0].masteryPercent}%).`);
  }

  const activePrereqs = Object.values(longProfile.watchlist?.prerequisites || {}).filter((p) => p.status !== 'RESOLVED');
  const bottleneck = activePrereqText(activePrereqs);

  // Đề xuất đúng 2-3 mục tiêu cụ thể cho đề tới
  const targets = [];
  const activeSlips = Object.values(longProfile.watchlist?.slips || {}).filter((s) => s.status !== 'RESOLVED');
  const activeGuesses = Object.values(longProfile.watchlist?.luckyGuesses || {}).filter((g) => g.status === 'VERIFY_NEEDED');

  if (activePrereqs.length > 0) {
    targets.push(`1) Ôn lại kiến thức gốc "${activePrereqs[0].prereqName}" và làm 6 câu cơ bản thuộc "${activePrereqs[0].topicName}".`);
  }
  if (activeSlips.length > 0) {
    targets.push(`${targets.length + 1}) Rèn tính cẩn thận ở "${activeSlips[0].topicName}": dành tối thiểu 25s kiểm tra điều kiện biên trước khi khoanh.`);
  }
  if (activeGuesses.length > 0) {
    targets.push(`${targets.length + 1}) Kiểm chứng lại "${activeGuesses[0].topicName}" bằng 3 câu Trả lời ngắn Phần III (c_i = 0, không thể khoanh lụi).`);
  }
  if (targets.length === 0) {
    targets.push('1) Duy trì chuỗi làm bài cẩn thận và nâng dần tỷ lệ câu Vận dụng cao (Mệnh đề d & Phần III).');
  }

  return {
    cognitivePersona: persona,
    contrastiveReasoning: watchParts.join(' '),
    bottleneckOperation: bottleneck,
    actionPlan: targets.slice(0, 3).join(' '),
  };
}

function activePrereqText(activePrereqs) {
  if (!activePrereqs || activePrereqs.length === 0) {
    return 'Chưa phát hiện lỗ hổng kiến thức tiên quyết lớp 10–11 nghiêm trọng nào (tất cả các nhánh đã làm đều có θ > -0.35).';
  }
  return activePrereqs
    .slice(0, 2)
    .map((p) => `Cần bù đắp gốc "${p.prereqName}" để giải quyết triệt để nhánh "${p.topicName}" (θ = ${p.theta})`)
    .join(' · ');
}

export { LOCAL_EXPLAIN_CACHE_PREFIX };

/** Shrink a group's observed log odds toward the level prior. This is a
 * provisional difficulty estimate, not a fitted 3PL discrimination. */
export function itemParameters(q, statement = null, level = q.levelId) {
  const group = statement ? FIXED_IRT_3PL_PARAMS.truefalse_statement :
    q.type === 'short' ? FIXED_IRT_3PL_PARAMS.short : FIXED_IRT_3PL_PARAMS.mcq;
  const inferred = statement?.levelId || statement?.level || q.stmtLevels?.[statement?.id] || level;
  const prior = statement ? Object.values(group).find(p => p.level === inferred) || group.b :
    group[inferred] || group.TH;
  const stats = statement ? q.empiricalIrt?.statements?.[statement.id] || statement.empiricalIrt : q.empiricalIrt;
  const n = Number.isSafeInteger(stats?.sampleSize) && stats.sampleSize > 0 ? stats.sampleSize : 0;
  const observed = n && Number.isFinite(stats.p) && stats.p >= 0 && stats.p <= 1;
  if (!observed) return {...prior, source:'level_prior', sampleSize:0};
  const logOdds = Math.log(((1-stats.p)*n+.5)/(stats.p*n+.5));
  const weight = Math.min(.75,n/(n+40));
  const b = prior.b + weight*(Math.max(-2.5,Math.min(2.5,logOdds))-prior.b);
  return {...prior, b, source:'provisional_group', sampleSize:n, p:stats.p,
    rPb:stats.rPb ?? null, medianTimeSec:stats.medianTimeSec ?? null};
}
