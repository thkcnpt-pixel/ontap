/* ==========================================================================
   js/services/question-harvester.service.js
   Bộ Máy "Thu Nhận Câu Hỏi Có Chọn Lọc" 2 Giai Đoạn & Hệ Thống Báo Lỗi / Hiệu Chỉnh Nhãn:
   - Giai đoạn A (Cách ly & Chống trùng lặp):
     + Khi giáo viên đăng đề riêng và bật `allowSelectiveHarvest`, câu hỏi đi vào
       kho tạm `candidate_questions` (`status: 'candidate'`), kèm kiểm tra trùng lặp
       Jaccard 3-gram + SimHash (> 80% tương đồng -> tự động gắn cờ `DUPLICATE`).
   - Giai đoạn B (Kiểm định thực nghiệm tự động khi có N >= 10 học sinh nộp bài):
     + Tính Độ khó thực nghiệm `p_i = rightCount / N`.
     + Tính Độ phân biệt Point-Biserial `r_pb = ((M1 - M0) / s_Y) * sqrt(p_i * (1 - p_i))`.
     + Tự động loại (`rejected`) nếu `r_pb < 0.15` (nghi ngờ sai đáp án / tối nghĩa).
     + Tự động thăng hạng (`promoted`) vào Lớp phủ `question_packs_overlay/{packId}`
       nếu `r_pb >= 0.25`, `0.08 <= p_i <= 0.92`, có lời giải & công thức hợp lệ,
       kèm hiệu chuẩn tham số IRT `b_i = ln((1 - p_i) / p_i)` và vinh danh giáo viên.
     + Các câu `0.15 <= r_pb < 0.25` chuyển sang `review_needed` để Admin duyệt 1 chạm.
   - Bảng Báo Lỗi & Sửa Nóng Câu Hỏi (`question_reports`):
     + Học sinh / Giáo viên báo lỗi câu hỏi; Admin sửa nóng trực tiếp lên Lớp phủ.
   Dev by Thkc
   ========================================================================== */

import {
  auth,
  db,
  ADMIN_EMAIL,
  COLLECTIONS,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  writeBatch,
  collection,
  query,
  where,
  limit,
  serverTimestamp,
} from '../core/firebase.js';
import { gradeQuestion } from '../quiz/grader.js';
import { getState } from '../core/state.js';
import {
  loadQuestions,
  loadTopics,
  packIdOf,
  upsertQuestionsToPackOverlay,
} from './data.service.js';

function stripUndefinedDeep(val) {
  if (Array.isArray(val)) return val.map(stripUndefinedDeep);
  if (val && typeof val === 'object' && Object.getPrototypeOf(val) === Object.prototype) {
    const out = {};
    Object.keys(val).forEach((k) => {
      if (val[k] !== undefined) out[k] = stripUndefinedDeep(val[k]);
    });
    return out;
  }
  return val;
}

const LOCAL_CANDIDATES_KEY = 'thkc_candidate_questions_v1';
const LOCAL_REPORTS_KEY = 'thkc_question_reports_v1';
const LOCAL_TEACHER_EXAMS_KEY = 'thkc_teacher_custom_exams_v1';
export const MIN_EMPIRICAL_SAMPLE_SIZE = 15;

const scheduledRubricTimers = new Map();
const inFlightRubricExams = new Set();

/* --------------------------------------------------------------------------
   1. TOÁN HỌC CHỐNG TRÙNG LẶP 4 CHỮ KÝ (IDF JACCARD + SIMHASH) & POINT-BISERIAL
   -------------------------------------------------------------------------- */

const SUPERSCRIPT_MAP = {
  '⁰': '^0', '¹': '^1', '²': '^2', '³': '^3', '⁴': '^4',
  '⁵': '^5', '⁶': '^6', '⁷': '^7', '⁸': '^8', '⁹': '^9',
  '⁺': '+', '⁻': '-',
};
const SUBSCRIPT_MAP = {
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4',
  '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
};

const COMMON_STOP_WORDS = new Set([
  'cua', 'cho', 'trong', 'cac', 'mot', 'hai', 'ba', 'bon', 'khi', 'nao', 'sau',
  'day', 'nhu', 'voi', 'tai', 'theo', 'tren', 'duoi', 'biet', 'rằng', 'rang',
  'hay', 'tim', 'tinh', 'gia', 'tri', 'ket', 'qua', 'phuong', 'an', 'cau', 'hoi',
  'cong', 'tru', 'bang', 'mu', '<n>',
]);

// Các cụm điều kiện phụ / hằng số tham chiếu / lời dẫn mẫu không làm đổi bản chất câu hỏi
const EXAM_BOILERPLATE_PATTERNS = [
  /\((?:cho|biết|cho biết)?\s*(?:nguyên tử khối|ntk|khối lượng mol)[^)]{0,160}\)/giu,
  /(?:cho|biết|cho biết)\s*(?:nguyên tử khối|ntk|khối lượng mol)\s*(?:của các nguyên tố)?\s*[:=]?\s*(?:[a-z]{1,2}\s*=\s*\d+(?:[.,]\d+)?[\s;,]*){2,}/giu,
  /bỏ qua\s+(?:mọi\s+)?(?:ma sát|lực cản|sức cản(?:\s+của)?\s+không khí|khối lượng(?:\s+của)?\s+(?:dây|ròng rọc|lò xo|thanh)|điện trở\s+dây\s+nối)/giu,
  /(?:ở|trong|đo ở)?\s*điều kiện tiêu chuẩn|\bđktc\b|\bđkc\b/giu,
  /lấy\s*g\s*(?:=|\\approx|≈)\s*(?:9[.,]8\d*|10)\s*(?:m\s*\/\s*s\s*(?:\^?\s*2|²)|m\s*[.·]\s*s\s*(?:\^?\s*-2|⁻²))?/giu,
  /lấy\s*(?:\\pi|pi|π)\s*(?:=|\\approx|≈)\s*3[.,]14\d*/giu,
  /\b(?:cho biết rằng|biết rằng|giả sử rằng|hãy xác định|hãy cho biết|chọn phương án trả lời)\b/giu,
];

/**
 * Chuẩn hóa sâu văn bản câu hỏi/đáp án (đồng nhất Unicode, LaTeX, số thập phân và gọt thông số phụ).
 */
export function normalizeForSimilarity(text, { stripBoilerplate = true } = {}) {
  let s = String(text || '').normalize('NFC').toLowerCase();
  if (!s) return '';

  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]/g, (ch) => SUPERSCRIPT_MAP[ch] || ch);
  s = s.replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (ch) => SUBSCRIPT_MAP[ch] || ch);

  if (stripBoilerplate) {
    for (const rx of EXAM_BOILERPLATE_PATTERNS) {
      s = s.replace(rx, ' ');
    }
  }

  return s
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\\(?:d|t)frac\b/g, '\\frac')
    .replace(/\\(?:left|right|displaystyle|mathrm|mathbf|mathit|text)\b/g, ' ')
    .replace(/([a-z])_\{?(\d+)\}?/g, '$1$2')
    .replace(/\$+/g, ' ')
    .replace(/\\cdot|[×·∗*]/g, ' * ')
    .replace(/(\d+(?:\.\d+)?)\s*\*\s*([\p{L}])/gu, '$1 $2')
    .replace(/(\d+(?:\.\d+)?)([\p{L}])/gu, '$1 $2')
    .replace(/\+/g, ' cong ')
    .replace(/[-−–—]/g, ' tru ')
    .replace(/\^/g, ' mu ')
    .replace(/=/g, ' bang ')
    .replace(/\\([a-z]+)/g, ' $1 ')
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .replace(/(?<!\d)\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractNumbersAndMask(normText) {
  if (!normText) return { masked: '', numbers: [] };
  const numbers = [];
  const masked = normText.replace(/(?<![\p{L}])\d+(?:\.\d+)?(?![\p{L}])/gu, (rawNum) => {
    const cleanNum = String(Number(rawNum));
    numbers.push(Number.isFinite(Number(rawNum)) ? cleanNum : rawNum);
    return '<n>';
  });
  return { masked: masked.replace(/\s+/g, ' ').trim(), numbers };
}

function computeSimHash32Int(tokens = []) {
  const bits = new Array(32).fill(0);
  for (let t = 0; t < tokens.length; t += 1) {
    const w = tokens[t];
    if (!w) continue;
    const weight = COMMON_STOP_WORDS.has(w) ? 1 : 2;
    let h = 2166136261;
    for (let i = 0; i < w.length; i += 1) {
      h ^= w.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    for (let b = 0; b < 32; b += 1) {
      bits[b] += ((h >>> b) & 1) ? weight : -weight;
    }
  }
  let out = 0;
  for (let b = 0; b < 32; b += 1) {
    if (bits[b] > 0) out |= (1 << b);
  }
  return out >>> 0;
}

function hammingDistance32(a, b) {
  let x = (a ^ b) >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function buildWordShingles(normText, k = 2) {
  const words = normText.split(' ').filter(Boolean);
  if (!words.length) return new Set();
  if (words.length <= k) return new Set([words.join(' ')]);
  const set = new Set();
  for (let i = 0; i <= words.length - k; i += 1) {
    set.add(words.slice(i, i + k).join(' '));
  }
  return set;
}

/**
 * Xây dựng bộ 4 chữ ký chuẩn hóa cho 1 câu hỏi:
 * - `coreStem`: Thân đề đã gọt nhiễu & thông số phụ.
 * - `sortedOptionsSig`: Tập phương án lựa chọn / mệnh đề Đúng-Sai đã sắp xếp (chống đảo A/B/C/D).
 * - `structureMask`: Khung cấu trúc bài toán sau khi thay số liệu thành `<n>`.
 * - `numberVec`: Vector số liệu cốt lõi trích từ đề bài.
 */
export function buildQuestionSignatures(q) {
  const rawQuestion = String(q?.question || '');
  const isNegativeStem = /\b(?:không\s+đúng|chưa\s+đúng|không\s+phải|ngoại\s+trừ|sai|not\s+true|incorrect|except|false)\b/iu.test(rawQuestion);
  const stem = normalizeForSimilarity(rawQuestion, { stripBoilerplate: true });
  let optionParts = [];
  if (q?.type === 'truefalse' && Array.isArray(q.statements) && q.statements.length) {
    optionParts = q.statements
      .map((s) => normalizeForSimilarity(typeof s === 'string' ? s : s?.text || '', { stripBoilerplate: true }))
      .filter(Boolean)
      .sort();
  } else if (Array.isArray(q?.options) && q.options.length) {
    optionParts = q.options
      .map((o) => normalizeForSimilarity(typeof o === 'string' ? o : o?.text || '', { stripBoilerplate: true }))
      .filter(Boolean)
      .sort();
  }
  const sortedOptionsSig = optionParts.join(' | ');
  const fullCanonical = sortedOptionsSig ? `${stem} || ${sortedOptionsSig}` : stem;

  const stemExtracted = extractNumbersAndMask(
    q?.type === 'truefalse' && sortedOptionsSig ? `${stem} ${sortedOptionsSig}` : stem
  );
  const fullMaskExtracted = extractNumbersAndMask(fullCanonical);

  const fullWords = fullCanonical.split(' ').filter((w) => w && w !== '||' && w !== '|');
  const maskWords = fullMaskExtracted.masked.split(' ').filter((w) => w && w !== '||' && w !== '|');

  const fullHashInt = computeSimHash32Int(fullWords);
  const maskHashInt = computeSimHash32Int(maskWords);

  const stemCandidates = [...new Set(stem.split(' ').filter((w) => w.length >= 3 && !COMMON_STOP_WORDS.has(w)))]
    .sort((a, b) => b.length - a.length)
    .slice(0, 3);
  const fullCandidates = [...new Set(maskWords.filter((w) => w.length >= 3 && !COMMON_STOP_WORDS.has(w)))]
    .sort((a, b) => b.length - a.length);
  const rareTokens = [...new Set([...stemCandidates, ...fullCandidates])].slice(0, 7);

  return {
    coreStem: stem,
    isNegativeStem,
    sortedOptionsSig,
    hasOptions: optionParts.length > 0,
    fullCanonical,
    structureMask: fullMaskExtracted.masked,
    numberVec: stemExtracted.numbers,
    numberKey: stemExtracted.numbers.join(','),
    fullWordsSet: new Set(fullWords),
    fullBigrams: buildWordShingles(fullWords.join(' '), 2),
    maskWordsSet: new Set(maskWords),
    maskBigrams: buildWordShingles(maskWords.join(' '), 2),
    stemWordsSet: new Set(stem.split(' ').filter(Boolean)),
    optionsWordsSet: new Set(sortedOptionsSig.split(' ').filter((w) => w && w !== '|')),
    fullHashInt,
    maskHashInt,
    simHashHex: fullHashInt.toString(16).padStart(8, '0'),
    rareTokens,
  };
}

function weightedSetJaccard(setA, setB, idfMap = null) {
  if (!setA.size || !setB.size) return 0;
  let interW = 0;
  let unionW = 0;
  const weightOf = (tok) => (idfMap && idfMap.get(tok)) || (COMMON_STOP_WORDS.has(tok) ? 0.7 : 1.4);

  setA.forEach((tok) => {
    const w = weightOf(tok);
    unionW += w;
    if (setB.has(tok)) interW += w;
  });
  setB.forEach((tok) => {
    if (!setA.has(tok)) unionW += weightOf(tok);
  });
  return unionW > 0 ? interW / unionW : 0;
}

function plainSetJaccard(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  setA.forEach((tok) => {
    if (setB.has(tok)) inter += 1;
  });
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Độ tương đồng văn bản kết hợp Tập từ có trọng số & Cụm 2 từ (0.0 -> 1.0).
 */
export function computeTextSimilarity(textA, textB) {
  const normA = normalizeForSimilarity(textA);
  const normB = normalizeForSimilarity(textB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;

  const j2 = plainSetJaccard(buildWordShingles(normA, 2), buildWordShingles(normB, 2));
  const j1 = weightedSetJaccard(
    new Set(normA.split(' ').filter(Boolean)),
    new Set(normB.split(' ').filter(Boolean))
  );
  return Math.round((0.55 * j2 + 0.45 * j1) * 1000) / 1000;
}

/**
 * Sinh chữ ký băm ngắn SimHash 32-bit dạng hex 8 ký tự để lưu trữ gọn nhẹ.
 */
export function computeSimHashHex(text) {
  const words = normalizeForSimilarity(text).split(' ').filter(Boolean);
  return computeSimHash32Int(words).toString(16).padStart(8, '0');
}

const VARIANT_ELIGIBLE_SUBJECTS = new Set(['toan', 'vatly', 'hoahoc', 'sinhhoc', 'tinhoc']);

/**
 * Xây chỉ mục băm ngược + trọng số IDF trên tập câu hỏi đối chiếu để lọc ứng viên siêu tốc (< 2ms).
 */
export function createSimilaritySearchIndex(initialItems = []) {
  const entries = [];
  const tokenToIndices = new Map();
  const docFreq = new Map();
  let idfCacheDirty = true;
  let idfMap = new Map();

  const addQuestion = (q) => {
    if (!q || !q.question) return;
    const sig = buildQuestionSignatures(q);
    const idx = entries.length;
    entries.push({ q, sig });

    sig.fullWordsSet.forEach((tok) => {
      docFreq.set(tok, (docFreq.get(tok) || 0) + 1);
    });
    sig.rareTokens.forEach((tok) => {
      let bucket = tokenToIndices.get(tok);
      if (!bucket) {
        bucket = [];
        tokenToIndices.set(tok, bucket);
      }
      bucket.push(idx);
    });
    idfCacheDirty = true;
  };

  const ensureIdf = () => {
    if (!idfCacheDirty) return idfMap;
    idfMap = new Map();
    const totalDocs = Math.max(10, entries.length);
    docFreq.forEach((df, tok) => {
      if (COMMON_STOP_WORDS.has(tok)) {
        idfMap.set(tok, 0.65);
      } else {
        const w = Math.min(3.2, Math.max(1.0, 1 + Math.log((totalDocs + 1) / (df + 1)) * 0.65));
        idfMap.set(tok, w);
      }
    });
    idfCacheDirty = false;
    return idfMap;
  };

  /**
   * Đối chiếu 1 câu hỏi mới với toàn bộ chỉ mục và phân thành 4 nhánh:
   * `DUPLICATE` | `VARIANT` | `NEW_OPTIONS` | `UNIQUE`.
   */
  const classifyAgainstIndex = (q, subjectId = 'toan') => {
    const sig = buildQuestionSignatures(q);
    if (!entries.length || !sig.coreStem) {
      return { relation: 'UNIQUE', maxSim: 0, maskSim: 0, matchedQuestion: null, sig };
    }

    const candidateIndices = new Set();
    const maxBucketScan = Math.max(120, Math.floor(entries.length * 0.12));
    sig.rareTokens.forEach((tok) => {
      const bucket = tokenToIndices.get(tok);
      if (bucket && bucket.length <= maxBucketScan) {
        for (let i = 0; i < bucket.length; i += 1) candidateIndices.add(bucket[i]);
      }
    });

    // Bổ sung quét khoảng cách bit SimHash chặt (<= 6/32 bit) để bắt câu cực ngắn không có từ hiếm
    for (let i = 0; i < entries.length; i += 1) {
      if (candidateIndices.has(i)) continue;
      const eSig = entries[i].sig;
      if (
        hammingDistance32(sig.fullHashInt, eSig.fullHashInt) <= 6
        || hammingDistance32(sig.maskHashInt, eSig.maskHashInt) <= 6
      ) {
        candidateIndices.add(i);
      }
    }

    const weights = ensureIdf();
    let bestDup = { sim: 0, q: null };
    let bestVariant = { maskSim: 0, fullSim: 0, q: null };
    let bestNewOpts = { stemSim: 0, fullSim: 0, q: null };
    let overallMaxSim = 0;

    const cleanSubj = String(subjectId || q?.subjectId || 'toan').toLowerCase();
    const allowVariant = VARIANT_ELIGIBLE_SUBJECTS.has(cleanSubj);

    for (const idx of candidateIndices) {
      const { q: refQ, sig: refSig } = entries[idx];
      if ((q?.part || 1) !== (refQ?.part || 1)) continue;

      const fullSim = sig.fullCanonical === refSig.fullCanonical
        ? 1.0
        : (0.55 * plainSetJaccard(sig.fullBigrams, refSig.fullBigrams)
          + 0.45 * weightedSetJaccard(sig.fullWordsSet, refSig.fullWordsSet, weights));

      if (fullSim > overallMaxSim) overallMaxSim = fullSim;

      const stemSim = sig.coreStem === refSig.coreStem
        ? 1.0
        : weightedSetJaccard(sig.stemWordsSet, refSig.stemWordsSet, weights);

      const optionsSim = (sig.hasOptions && refSig.hasOptions)
        ? (sig.sortedOptionsSig === refSig.sortedOptionsSig
          ? 1.0
          : weightedSetJaccard(sig.optionsWordsSet, refSig.optionsWordsSet, weights))
        : 1.0;

      // Chống xóa oan câu cùng thân đề ("Phát biểu nào sau đây đúng?") nhưng khác hẳn bộ đáp án
      if (sig.hasOptions && refSig.hasOptions && stemSim >= 0.88 && optionsSim < 0.65) {
        if (fullSim > bestNewOpts.fullSim) {
          bestNewOpts = { stemSim, fullSim, q: refQ };
        }
        continue;
      }

      // Bảo vệ cực tính câu hỏi: câu hỏi tìm ý "ĐÚNG" và câu hỏi tìm ý "SAI / KHÔNG ĐÚNG" trên cùng 4 đáp án không bao giờ bị xóa nhầm là trùng
      if (sig.isNegativeStem !== refSig.isNegativeStem) {
        if (fullSim >= 0.85 && fullSim > bestNewOpts.fullSim) {
          bestNewOpts = { stemSim, fullSim, q: refQ };
        }
        continue;
      }

      const sameNumbers = sig.numberKey === refSig.numberKey;
      const isNoNumberTheoryDup = sig.numberVec.length === 0 && refSig.numberVec.length === 0 && fullSim >= 0.84 && optionsSim >= 0.78;
      const isParameterizedDup = sameNumbers && fullSim >= 0.82 && optionsSim >= 0.75;
      const isNearExactDup = fullSim >= 0.93 && sameNumbers;

      if (isNearExactDup || isParameterizedDup || isNoNumberTheoryDup) {
        if (fullSim > bestDup.sim) {
          bestDup = { sim: fullSim, q: refQ };
        }
        if (fullSim >= 0.97) break;
        continue;
      }

      // Nhận diện câu Biến thể đổi số (cùng khung bài toán >= 88%, khác số liệu) -> kế thừa miễn phí mức độ
      if (allowVariant && sig.numberVec.length > 0 && !sameNumbers) {
        const maskSim = sig.structureMask === refSig.structureMask
          ? 1.0
          : (0.55 * plainSetJaccard(sig.maskBigrams, refSig.maskBigrams)
            + 0.45 * weightedSetJaccard(sig.maskWordsSet, refSig.maskWordsSet, weights));
        if (maskSim >= 0.88 && maskSim > bestVariant.maskSim) {
          bestVariant = { maskSim, fullSim, q: refQ };
        }
      }
    }

    if (bestDup.q) {
      return {
        relation: 'DUPLICATE',
        maxSim: Math.round(bestDup.sim * 1000) / 1000,
        maskSim: Math.round(bestDup.sim * 1000) / 1000,
        matchedQuestion: bestDup.q,
        sig,
      };
    }
    if (bestVariant.q) {
      return {
        relation: 'VARIANT',
        maxSim: Math.round(bestVariant.fullSim * 1000) / 1000,
        maskSim: Math.round(bestVariant.maskSim * 1000) / 1000,
        matchedQuestion: bestVariant.q,
        sig,
      };
    }
    if (bestNewOpts.q) {
      return {
        relation: 'NEW_OPTIONS',
        maxSim: Math.round(bestNewOpts.fullSim * 1000) / 1000,
        maskSim: 0,
        matchedQuestion: bestNewOpts.q,
        sig,
      };
    }
    return {
      relation: 'UNIQUE',
      maxSim: Math.round(overallMaxSim * 1000) / 1000,
      maskSim: 0,
      matchedQuestion: null,
      sig,
    };
  };

  initialItems.forEach(addQuestion);
  return { addQuestion, classifyAgainstIndex };
}

/**
 * Tính các chỉ số đo lường thực nghiệm cho 1 câu hỏi từ danh sách bài nộp của lớp:
 * - `p`: Tỷ lệ điểm trung bình, gồm cả điểm từng phần.
 * - `r_pb`: Tương quan điểm câu với phần còn lại của bài.
 * - `calibratedB`: Độ khó IRT quy đổi `clamp(ln((1 - p) / p), -2.5, 2.5)`.
 * @param {string} questionId
 * @param {Array<{score: number, wrongIds?: string[]}>} submissions
 */
export function computeItemPsychometrics(questionId, submissions = []) {
  const rows = [];
  const seen = new Set();
  const itemTimes = [];
  for (const sub of Array.isArray(submissions) ? submissions : []) {
    if (!sub || sub.isRetry || sub.deferredGrading || sub.gradingStatus === 'pending' ||
        sub.attemptHistory?.length > 1) continue;
    const person = sub.studentUid || sub.uid || sub.studentCode;
    if (person && seen.has(person)) continue;
    const detail = sub.details?.[questionId];
    const drawn = sub.drawnQuestionKeys || sub.questionKeys;
    if (drawn?.length && !drawn.includes(questionId)) continue;
    let fraction, rest;
    if (Number.isFinite(detail?.points) && detail.maxPoints > 0) {
      fraction = detail.points / detail.maxPoints;
      const other = Object.entries(sub.details).filter(([key]) => key !== questionId);
      if (other.length && other.every(([,d]) => Number.isFinite(d?.points) && d.maxPoints > 0)) {
        rest = other.reduce((sum,[,d]) => sum+d.points,0) / other.reduce((sum,[,d]) => sum+Number(d.maxPoints),0);
      }
    } else if (typeof detail?.isCorrect === 'boolean') {
      fraction = Number(detail.isCorrect);
      const other = Object.entries(sub.details).filter(([key]) => key !== questionId);
      if (other.length && other.every(([,d]) => typeof d?.isCorrect === 'boolean')) {
        rest = other.reduce((sum,[,d]) => sum+Number(d.isCorrect),0) / other.length;
      }
    } else if (Array.isArray(sub.wrongIds) && (drawn?.includes(questionId) || sub.wrongIds.includes(questionId))) {
      fraction = Number(!sub.wrongIds.includes(questionId));
    } else continue;
    if (!(fraction >= 0 && fraction <= 1)) continue;
    if (person) seen.add(person);
    rows.push({fraction,rest});
    const seconds = Number(sub.timePerQuestion?.[questionId]);
    if (seconds > 0 && seconds <= 600) itemTimes.push(seconds);
  }
  const n = rows.length;
  if (!n) return {sampleSize:0, p:null, rPb:null, calibratedB:null};
  const p = rows.reduce((sum,row)=>sum+row.fraction,0)/n;
  // Corrected item-rest correlation preserves partial credit without self-correlation.
  const paired = rows.filter(row=>Number.isFinite(row.rest));
  let xx=0, yy=0, xy=0;
  if (paired.length >= 2) {
    const mean = key => paired.reduce((sum,row)=>sum+row[key],0)/paired.length;
    const x = mean('fraction'), y = mean('rest');
    for (const row of paired) {
      xx += (row.fraction-x)**2;
      yy += (row.rest-y)**2;
      xy += (row.fraction-x)*(row.rest-y);
    }
  }
  const rPb = xx && yy ? xy/Math.sqrt(xx*yy) : 0;
  itemTimes.sort((a,b)=>a-b);
  const mid = Math.floor(itemTimes.length/2);
  const medianTimeSec = itemTimes.length ? (itemTimes[mid]+itemTimes[itemTimes.length-1-mid])/2 : null;
  const clampedP = Math.min(0.95, Math.max(0.05,p));
  const calibratedB = Math.round(
    Math.min(2.5, Math.max(-2.5, Math.log((1 - clampedP) / clampedP))) * 100
  ) / 100;

  return {
    sampleSize: n,
    p: Math.round(p * 1000) / 1000,
    pairedCount: paired.length,
    hasCorrelation: Boolean(xx && yy),
    rPb: Math.round(rPb * 1000) / 1000,
    calibratedB,
    ...(medianTimeSec !== null ? { medianTimeSec } : {}),
  };
}

const LEVEL_TO_RANK = { NB: 1, TH: 2, VD: 3, VDC: 4 };
const RANK_TO_LEVEL = [null, 'NB', 'TH', 'VD', 'VDC'];

/**
 * Tự hiệu chỉnh mượt mức độ nhận thức từ dữ liệu thực nghiệm của học sinh (`p`, `rPb`, `medianTimeSec`).
 * Chỉ dịch chuyển khi độ phân biệt tốt (`rPb >= 0.20`) và giới hạn tối đa ±1 bậc mỗi chu kỳ để chống nhiễu mẫu nhỏ.
 * @param {string} baseLevel
 * @param {{sampleSize:number, p:number, rPb:number, medianTimeSec?:number}} metrics
 * @returns {'NB'|'TH'|'VD'|'VDC'}
 */
export function calibrateLevelByPsychometrics(baseLevel, metrics) {
  const startRank = LEVEL_TO_RANK[baseLevel] || 2;
  if (!metrics || metrics.sampleSize < MIN_EMPIRICAL_SAMPLE_SIZE || metrics.rPb < 0.20) {
    return RANK_TO_LEVEL[startRank];
  }

  const { p, rPb, sampleSize, medianTimeSec } = metrics;
  let empRank = 2;
  if (p >= 0.78 && (!medianTimeSec || medianTimeSec <= 40)) empRank = 1;
  else if (p >= 0.55) empRank = 2;
  else if (p >= 0.30) empRank = 3;
  else if (rPb >= 0.25) empRank = 4;
  else empRank = 3;

  // Nếu thời gian làm trung vị rất dài (>75s) và tỷ lệ đúng dưới 60% thì tối thiểu là VD
  if (medianTimeSec && medianTimeSec >= 75 && p < 0.60 && empRank < 3) {
    empRank = 3;
  }

  const diff = empRank - startRank;
  if (Math.abs(diff) >= 2 || (sampleSize >= 25 && rPb >= 0.30 && Math.abs(diff) >= 1)) {
    const nextRank = Math.min(4, Math.max(1, startRank + Math.sign(diff)));
    return RANK_TO_LEVEL[nextRank];
  }
  return RANK_TO_LEVEL[startRank];
}

/**
 * Đúc lại mã ID định tuyến chuẩn Pack (`TGVxx-{SUBJ}-{TOPIC}-{FINAL_LEVEL}-{SEQ}`) ngay trước khi đưa vào `question_packs_overlay`
 * để regex tra cứu trong `data.service.js` định tuyến đúng 100% tới Pack mới sau khi hiệu chỉnh mức độ.
 */
export function rewritePromotedQuestionId(rawId, targetPackId) {
  const cleanId = String(rawId || '').trim();
  const cleanPack = String(targetPackId || '').trim().toUpperCase();
  if (!cleanPack) return cleanId;
  const m = cleanId.match(/^(T[A-Z0-9]+)-[A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+-(\d+)$/i);
  if (m) {
    return `${m[1].toUpperCase()}-${cleanPack}-${m[2]}`;
  }
  const seq = String(Date.now() % 900000).padStart(6, '0');
  return `TGV00-${cleanPack}-${seq}`;
}

function hasValidExplanationAndLatex(q) {
  const expl = String(q?.explanation || '').trim();
  if (expl.length < 10) return false;
  const full = `${q?.question || ''} ${expl}`;
  // Không chứa thẻ HTML thô và số dấu $ (sau khi bỏ $$) phải chẵn
  if (/<(br|div|span|p|b|i|sup|sub)\b/i.test(full)) return false;
  const singleDollars = (full.replace(/\$\$/g, '').match(/\$/g) || []).length;
  return singleDollars % 2 === 0;
}

/* --------------------------------------------------------------------------
   2. GIAI ĐOẠN A & B: ĐƯA VÀO KHO ỨNG VIÊN & KIỂM ĐỊNH THĂNG HẠNG TỰ ĐỘNG
   -------------------------------------------------------------------------- */

function readLocalList(key) {
  try {
    const raw = localStorage.getItem(key);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeLocalList(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch { /* ignore */ }
}

/**
 * Giai đoạn A: Đưa các câu hỏi từ Đề Riêng Giáo Viên (khi bật `allowSelectiveHarvest`)
 * vào kho ứng viên `candidate_questions`:
 * - Lọc trùng 4 chữ ký (SimHash + IDF Jaccard) trên cả Kho chính lẫn Kho ứng viên hiện có.
 * - Tự động kế thừa miễn phí `topicId` + `levelId` + `stmtLevels` cho câu Biến thể đổi số (`VARIANT`, 0 token).
 * - Gom ghi Firestore bằng `writeBatch` (thay thế vòng lặp `setDoc` tuần tự).
 * @param {Object} teacherExamDoc
 * @param {Array<Object>} preparedQuestions
 */
export async function stageCandidateQuestionsFromTeacherExam(teacherExamDoc, preparedQuestions = []) {
  if (!teacherExamDoc?.allowSelectiveHarvest || !Array.isArray(preparedQuestions) || !preparedQuestions.length) {
    return { staged: 0, duplicates: 0, variantsInherited: 0, needsAiCount: 0 };
  }

  const subjectId = String(teacherExamDoc.subjectId || 'toan').toLowerCase();

  // Tối ưu băng thông: chỉ tải đúng các chuyên đề xuất hiện trong đề nếu tất cả câu đều đã rõ chuyên đề
  const specificTopics = [...new Set(
    preparedQuestions
      .map((q) => q?.topicId)
      .filter((tid) => tid && tid !== 'CHUNG' && tid !== 'CUSTOM')
  )];
  const hasAmbiguousTopic = preparedQuestions.some((q) => !q?.topicId || q.topicId === 'CHUNG' || q.topicId === 'CUSTOM');

  let existingBankPool = [];
  try {
    if (!hasAmbiguousTopic && specificTopics.length > 0 && specificTopics.length <= 6) {
      const topicLists = await Promise.all(
        specificTopics.map((topicId) => loadQuestions(subjectId, { topicId }).catch(() => []))
      );
      existingBankPool = topicLists.flat();
    } else {
      existingBankPool = await loadQuestions(subjectId, {});
    }
  } catch { /* ignore */ }

  const localCandidates = readLocalList(LOCAL_CANDIDATES_KEY);
  const byId = new Map(localCandidates.map((c) => [c.id, c]));

  // Đưa cả các câu ứng viên đang chờ duyệt của cùng môn vào chỉ mục để bắt trùng chéo giữa các đề mới đăng
  let remoteSubjectCandidates = [];
  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const snap = await getDocs(query(
        collection(db, COLLECTIONS.CANDIDATE_QUESTIONS),
        where('subjectId', '==', subjectId),
        limit(120)
      ));
      snap.forEach((d) => {
        const data = { id: d.id, ...d.data() };
        remoteSubjectCandidates.push(data);
      });
    } catch { /* ignore */ }
  }

  const activeCandidateQuestions = [...byId.values(), ...remoteSubjectCandidates]
    .filter((c) => c?.subjectId === subjectId && c?.status !== 'rejected_duplicate' && c?.questionData?.question)
    .map((c) => c.questionData);

  const searchIndex = createSimilaritySearchIndex([...existingBankPool, ...activeCandidateQuestions]);

  let staged = 0;
  let duplicates = 0;
  let variantsInherited = 0;
  let needsAiCount = 0;
  const docsToWrite = [];
  const validLevels = new Set(['NB', 'TH', 'VD', 'VDC']);

  for (const q of preparedQuestions) {
    const matchRes = searchIndex.classifyAgainstIndex(q, subjectId);
    const { relation, maxSim, maskSim, matchedQuestion, sig } = matchRes;
    const isDup = relation === 'DUPLICATE';

    let finalTopicId = q.topicId;
    let finalLevelId = q.levelId;
    let evalSource = q.evalSource || 'needs_ai_rubric';
    let enrichedQuestionData = { ...q };

    if (isDup) {
      duplicates += 1;
      evalSource = 'duplicate_skipped';
    } else {
      staged += 1;
      if (relation === 'VARIANT' && matchedQuestion) {
        if (matchedQuestion.topicId && matchedQuestion.topicId !== 'CUSTOM' && matchedQuestion.topicId !== 'CHUNG') {
          finalTopicId = matchedQuestion.topicId;
        }
        if (validLevels.has(matchedQuestion.levelId)) {
          finalLevelId = matchedQuestion.levelId;
          evalSource = 'inherited_variant';
          variantsInherited += 1;
        } else {
          evalSource = 'needs_ai_rubric';
          needsAiCount += 1;
        }
        enrichedQuestionData = {
          ...enrichedQuestionData,
          topicId: finalTopicId,
          levelId: finalLevelId,
          ...(matchedQuestion.skill && !enrichedQuestionData.skill ? { skill: matchedQuestion.skill } : {}),
          ...(matchedQuestion.stmtLevels && !enrichedQuestionData.stmtLevels ? { stmtLevels: matchedQuestion.stmtLevels } : {}),
          evalSource,
          variantOfId: matchedQuestion.id || null,
        };
      } else {
        if (evalSource !== 'ai_rubric') {
          evalSource = 'needs_ai_rubric';
          needsAiCount += 1;
        }
        enrichedQuestionData = {
          ...enrichedQuestionData,
          evalSource,
        };
      }
      // Thêm ngay câu vừa chấp nhận vào chỉ mục để bắt luôn câu bị lặp ngay trong cùng 1 file .docx
      searchIndex.addQuestion(enrichedQuestionData);
    }

    let decisionNote = null;
    if (relation === 'VARIANT' && matchedQuestion) {
      decisionNote = `Biến thể đổi số (${Math.round(maskSim * 100)}% cùng khung với ${matchedQuestion.id}) — kế thừa miễn phí mức ${finalLevelId}.`;
    } else if (relation === 'NEW_OPTIONS' && matchedQuestion) {
      decisionNote = `Cùng câu dẫn với ${matchedQuestion.id} nhưng bộ đáp án mới — chờ AI chấm theo bộ sườn.`;
    }

    const candidateDoc = stripUndefinedDeep({
      id: String(q.id || ''),
      examId: String(teacherExamDoc.id || ''),
      examTitle: String(teacherExamDoc.title || '').slice(0, 200),
      subjectId,
      topicId: String(finalTopicId || 'CHUNG'),
      levelId: String(finalLevelId || 'TH'),
      targetPackId: String(packIdOf(subjectId, finalTopicId, finalLevelId) || ''),
      simHash: sig.simHashHex,
      maxSimilarity: maxSim,
      duplicateOfId: isDup ? (matchedQuestion?.id || null) : null,
      status: isDup ? 'rejected_duplicate' : 'candidate',
      rejectReason: isDup ? `Trùng lặp bản chất (${Math.round(maxSim * 100)}%) với câu ${matchedQuestion?.id || ''}`.slice(0, 480) : null,
      decisionNote: decisionNote ? decisionNote.slice(0, 480) : null,
      metrics: {
        sampleSize: 0,
        p: null,
        rPb: null,
        calibratedB: null,
        relation,
        evalSource,
        ...(relation === 'VARIANT' && matchedQuestion?.id ? { variantOfId: matchedQuestion.id } : {}),
      },
      contributorUid: String(q.contributorUid || teacherExamDoc.teacherId || ''),
      contributorName: String(q.contributorName || teacherExamDoc.teacherName || 'Giáo viên').slice(0, 100),
      questionData: enrichedQuestionData,
      createdAt: Date.now(),
    });

    byId.set(candidateDoc.id, candidateDoc);
    docsToWrite.push(candidateDoc);
  }

  // Ghi hàng loạt lên Firestore theo lô tối đa 450 câu / writeBatch (tránh N lượt mạng tuần tự)
  if ((typeof navigator === 'undefined' || navigator.onLine) && docsToWrite.length > 0) {
    const CHUNK = 450;
    for (let i = 0; i < docsToWrite.length; i += CHUNK) {
      try {
        const batch = writeBatch(db);
        const slice = docsToWrite.slice(i, i + CHUNK);
        slice.forEach((candidateDoc) => {
          batch.set(doc(db, COLLECTIONS.CANDIDATE_QUESTIONS, candidateDoc.id), {
            ...candidateDoc,
            updatedAt: serverTimestamp(),
          }, { merge: true });
        });
        await batch.commit();
      } catch (err) {
        console.warn('[harvester] Lỗi ghi writeBatch candidate_questions:', err);
      }
    }
  }

  writeLocalList(LOCAL_CANDIDATES_KEY, [...byId.values()]);

  // Lazy Trigger chống đốt token đề nháp: đề giao lớp chạy sau 6s, đề chưa giao lớp chờ 45s (hủy ngay nếu GV xóa đề)
  if (needsAiCount > 0) {
    const delayMs = teacherExamDoc.classId ? 6000 : 45000;
    scheduleLazyRubricEvaluation(teacherExamDoc.id, { delayMs });
  }

  return { staged, duplicates, variantsInherited, needsAiCount };
}

/**
 * Hủy lịch chấm AI ngầm cho 1 đề thi (gọi ngay khi Giáo viên xóa đề nháp -> tốn 0 token).
 * @param {string} examId
 */
export function cancelScheduledRubricEvaluation(examId) {
  const cleanId = String(examId || '').trim();
  if (!cleanId) return;
  const timer = scheduledRubricTimers.get(cleanId);
  if (timer) {
    clearTimeout(timer);
    scheduledRubricTimers.delete(cleanId);
  }
}

/**
 * Đặt lịch chạy ngầm đánh giá mức độ câu hỏi theo Bộ sườn môn học sau khoảng chờ an toàn.
 * @param {string} examId
 * @param {{delayMs?: number}} [opts]
 */
export function scheduleLazyRubricEvaluation(examId, { delayMs = 8000 } = {}) {
  const cleanId = String(examId || '').trim();
  if (!cleanId || inFlightRubricExams.has(cleanId)) return;
  cancelScheduledRubricEvaluation(cleanId);

  const timer = setTimeout(() => {
    scheduledRubricTimers.delete(cleanId);
    ensurePublicExamRubricEvaluated(cleanId).catch((err) => {
      console.warn('[harvester] Chấm ngầm AI Rubric lỗi:', err);
    });
  }, Math.max(1000, Number(delayMs) || 8000));

  scheduledRubricTimers.set(cleanId, timer);
}

/**
 * Đảm bảo toàn bộ câu hỏi `needs_ai_rubric` của 1 đề công khai đã được chấm theo Bộ sườn môn:
 * - Tự hủy nếu đề đã bị xóa / đóng hoặc không bật `allowSelectiveHarvest`.
 * - Đồng bộ kết quả lên `candidate_questions`, `teacher_exams` (ẩn đáp án & microTrace) và `teacher_exam_keys`.
 * @param {string} examId
 */
export async function ensurePublicExamRubricEvaluated(examId) {
  const cleanId = String(examId || '').trim();
  if (!cleanId || inFlightRubricExams.has(cleanId)) {
    return { evaluated: 0, keyMismatches: 0, skipped: true };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { evaluated: 0, keyMismatches: 0, skipped: true };
  }
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) return { evaluated: 0, keyMismatches: 0, skipped: true };

  inFlightRubricExams.add(cleanId);
  try {
    // 1) Kiểm tra đề vẫn còn tồn tại và đang mở (nếu GV vừa xóa nháp -> dừng ngay 0 token)
    let assignmentData = null;
    try {
      const aSnap = await getDoc(doc(db, COLLECTIONS.ASSIGNMENTS, cleanId));
      if (!aSnap.exists()) return { evaluated: 0, keyMismatches: 0, skipped: true };
      assignmentData = aSnap.data();
    } catch {
      return { evaluated: 0, keyMismatches: 0, skipped: true };
    }

    if (!assignmentData?.allowSelectiveHarvest || assignmentData.status === 'closed') {
      return { evaluated: 0, keyMismatches: 0, skipped: true };
    }

    const candidates = await fetchCandidateQuestions({ examId: cleanId });
    const pendingCands = candidates.filter(
      (c) => c.status === 'candidate'
        && (c.metrics?.evalSource === 'needs_ai_rubric' || c.questionData?.evalSource === 'needs_ai_rubric' || c.questionData?.evalSource === 'heuristic_pending')
    );
    if (!pendingCands.length) {
      return { evaluated: 0, keyMismatches: 0, skipped: false };
    }

    const subjectId = String(assignmentData.subjectId || pendingCands[0]?.subjectId || 'toan').toLowerCase();
    await loadTopics(subjectId, { includeEmpty: true }).catch(() => {});
    const { evaluateQuestionsBatchWithRubric } = await import('./difficulty-rubric.service.js');
    const questionsToEval = pendingCands.map((c) => c.questionData).filter(Boolean);
    const { evaluatedMap, stats } = await evaluateQuestionsBatchWithRubric(questionsToEval, subjectId);

    if (!evaluatedMap.size) {
      return { evaluated: 0, keyMismatches: 0, skipped: false };
    }

    // 2) Đồng bộ lên candidate_questions theo lô writeBatch
    const localMap = new Map(readLocalList(LOCAL_CANDIDATES_KEY).map((c) => [c.id, c]));
    const batch = writeBatch(db);
    let writeCount = 0;

    pendingCands.forEach((cand) => {
      const res = evaluatedMap.get(cand.id);
      if (!res) return;
      const nextTopic = res.topicId && res.topicId !== 'CUSTOM' ? res.topicId : cand.topicId;
      const nextLevel = res.levelId || cand.levelId;
      const nextPack = packIdOf(subjectId, nextTopic, nextLevel);

      const updatedQData = {
        ...cand.questionData,
        topicId: nextTopic,
        levelId: nextLevel,
        ...(res.stmtLevels ? { stmtLevels: res.stmtLevels } : {}),
        ...(res.microTrace ? { microTrace: res.microTrace } : {}),
        evalSource: 'ai_rubric',
        qualityFlag: res.qualityFlag,
        aiConfidence: res.aiConfidence,
      };
      if (Array.isArray(updatedQData.statements) && res.stmtLevels) {
        updatedQData.statements = updatedQData.statements.map((s) => ({
          ...s,
          ...(res.stmtLevels[String(s.id || '').toLowerCase()]
            ? { levelId: res.stmtLevels[String(s.id || '').toLowerCase()] }
            : {}),
        }));
      }

      const nextMetrics = {
        ...(cand.metrics || {}),
        evalSource: 'ai_rubric',
        qualityFlag: res.qualityFlag,
        aiConfidence: res.aiConfidence,
        stepsCount: res.stepsCount,
      };
      const nextNote = res.qualityFlag === 'key_mismatch'
        ? '⚠️ AI phát hiện đáp án gốc có dấu hiệu lệch với kết quả giải — đã tạm khóa khỏi Chẩn đoán năng lực & Kho chung.'
        : `AI chấm mức ${nextLevel} (${res.stepsCount} bước · tin cậy ${Math.round(res.aiConfidence * 100)}%).`;

      const updatedCand = {
        ...cand,
        topicId: nextTopic,
        levelId: nextLevel,
        targetPackId: nextPack,
        decisionNote: nextNote,
        metrics: nextMetrics,
        questionData: updatedQData,
        evaluatedAt: Date.now(),
      };
      localMap.set(cand.id, updatedCand);

      batch.set(doc(db, COLLECTIONS.CANDIDATE_QUESTIONS, cand.id), stripUndefinedDeep({
        id: String(cand.id || ''),
        examId: String(cand.examId || cleanId),
        subjectId,
        contributorUid: String(cand.contributorUid || user.uid),
        status: cand.status || 'candidate',
        topicId: String(nextTopic || 'CHUNG'),
        levelId: String(nextLevel || 'TH'),
        targetPackId: String(nextPack || ''),
        decisionNote: nextNote.slice(0, 480),
        metrics: nextMetrics,
        questionData: updatedQData,
        evaluatedAt: updatedCand.evaluatedAt,
        updatedAt: serverTimestamp(),
      }), { merge: true });
      writeCount += 1;
    });

    // 3) Đồng bộ nhãn mới sang teacher_exams (ẩn đáp án/microTrace) & teacher_exam_keys (lưu microTrace) nếu người chạy là chủ đề hoặc Admin
    const isOwnerOrAdmin = assignmentData.teacherId === user.uid || user.role === 'admin' || user.email === ADMIN_EMAIL;
    if (isOwnerOrAdmin && writeCount > 0) {
      try {
        const [examSnap, keySnap] = await Promise.all([
          getDoc(doc(db, COLLECTIONS.TEACHER_EXAMS, cleanId)),
          getDoc(doc(db, COLLECTIONS.TEACHER_EXAM_KEYS, cleanId)),
        ]);

        if (examSnap.exists()) {
          const examData = examSnap.data();
          const updatedPublicQs = (examData.questions || []).map((q) => {
            const r = evaluatedMap.get(q.id || q.key);
            if (!r) return q;
            const copy = {
              ...q,
              topicId: r.topicId && r.topicId !== 'CUSTOM' ? r.topicId : q.topicId,
              levelId: r.levelId || q.levelId,
              ...(r.stmtLevels ? { stmtLevels: r.stmtLevels } : {}),
              evalSource: 'ai_rubric',
              qualityFlag: r.qualityFlag,
              aiConfidence: r.aiConfidence,
            };
            delete copy.answer;
            delete copy.explanation;
            delete copy.microTrace;
            return copy;
          });
          batch.update(doc(db, COLLECTIONS.TEACHER_EXAMS, cleanId), {
            questions: updatedPublicQs,
            updatedAt: serverTimestamp(),
          });
        }

        if (keySnap.exists()) {
          const keyData = keySnap.data();
          const nextKeys = { ...(keyData.keys || {}) };
          evaluatedMap.forEach((r, qId) => {
            if (nextKeys[qId] && r.microTrace) {
              nextKeys[qId] = { ...nextKeys[qId], microTrace: r.microTrace };
            }
          });
          batch.update(doc(db, COLLECTIONS.TEACHER_EXAM_KEYS, cleanId), {
            keys: nextKeys,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        console.warn('[harvester] Không đọc được teacher_exams để đồng bộ nhãn:', err);
      }
    }

    if (writeCount > 0) {
      await batch.commit();
      writeLocalList(LOCAL_CANDIDATES_KEY, [...localMap.values()]);

      // Cập nhật cả bản cache đề cục bộ của Giáo viên
      const localExams = readLocalList(LOCAL_TEACHER_EXAMS_KEY);
      const exIdx = localExams.findIndex((e) => e?.id === cleanId);
      if (exIdx >= 0 && Array.isArray(localExams[exIdx].questions)) {
        localExams[exIdx].questions = localExams[exIdx].questions.map((q) => {
          const r = evaluatedMap.get(q.id || q.key);
          if (!r) return q;
          return {
            ...q,
            topicId: r.topicId && r.topicId !== 'CUSTOM' ? r.topicId : q.topicId,
            levelId: r.levelId || q.levelId,
            ...(r.stmtLevels ? { stmtLevels: r.stmtLevels } : {}),
            ...(r.microTrace ? { microTrace: r.microTrace } : {}),
            evalSource: 'ai_rubric',
            qualityFlag: r.qualityFlag,
            aiConfidence: r.aiConfidence,
          };
        });
        writeLocalList(LOCAL_TEACHER_EXAMS_KEY, localExams);
      }
    }

    return { evaluated: stats.aiEvaluated + stats.cachedHits, keyMismatches: stats.keyMismatches, skipped: false };
  } finally {
    inFlightRubricExams.delete(cleanId);
  }
}

function isCurrentUserVerifiedAdmin() {
  const user = getState('user') || auth.currentUser;
  const fbUser = auth.currentUser;
  const isAdmin = user?.role === 'admin' || user?.email === ADMIN_EMAIL || fbUser?.email === ADMIN_EMAIL;
  if (!isAdmin) return false;
  if (fbUser && fbUser.emailVerified === false) return false;
  return true;
}

/**
 * Giai đoạn B: Chạy Kiểm định Thực nghiệm & Tự hiệu chỉnh mức độ trên toàn bộ câu ứng viên của 1 đề công khai
 * ngay khi số học sinh nộp bài đạt `submissions.length >= minSample` (mặc định 15 học sinh):
 * - Chạy cho CẢ Giáo viên chủ đề (hiệu chỉnh `levelId` + `empiricalIrt` phục vụ chẩn đoán lớp học) LẪN Admin.
 * - Khi Admin mở: tự động bung lời giải chuẩn từ `microTrace` cho các câu tinh hoa trống lời giải,
 *   đúc lại ID khớp Pack mới và thăng hạng thẳng vào `question_packs_overlay`.
 * @param {string} examId
 * @param {Array<Object>} submissions
 * @param {number} [minSample=MIN_EMPIRICAL_SAMPLE_SIZE]
 */
export async function evaluateAndHarvestExamCandidates(examId, submissions = [], minSample = MIN_EMPIRICAL_SAMPLE_SIZE) {
  if (!examId || !Array.isArray(submissions) || submissions.length < minSample) {
    return {
      ready: false,
      sampleSize: Array.isArray(submissions) ? submissions.length : 0,
      minRequired: minSample,
      promoted: [],
      rejected: [],
      reviewNeeded: [],
    };
  }

  const candidates = await fetchCandidateQuestions({ examId });
  const activeCandidates = candidates.filter((c) => c.status === 'candidate' || c.status === 'review_needed');
  if (!activeCandidates.length) {
    return { ready: true, sampleSize: submissions.length, minRequired: minSample, promoted: [], rejected: [], reviewNeeded: [] };
  }

  // Đảm bảo taxonomy đã nạp trước khi tính packIdOf (tránh trả về chuỗi rỗng khi Admin F5 thẳng vào trang Giáo viên)
  if (activeCandidates[0]?.subjectId) {
    await loadTopics(activeCandidates[0].subjectId, { includeEmpty: true }).catch(() => {});
  }

  // Classroom submissions generally carry rawAnswers instead of graded details.
  // Reconstruct observable scores once, before computing each item-rest correlation.
  const samples = submissions.map(sub => {
    if (sub.details || !sub.rawAnswers) return sub;
    const drawn = new Set(sub.drawnQuestionKeys || sub.questionKeys || []);
    const details = {};
    for (const {id,questionData:q,subjectId} of candidates) {
      if (!q || (drawn.size ? !drawn.has(id) : !Object.hasOwn(sub.rawAnswers,id))) continue;
      if (q.type === 'truefalse' ? !q.statements?.every(s=>typeof s.answer==='boolean') :
          q.answer == null || (q.type === 'mcq' && !Array.isArray(q.options))) continue;
      details[id] = gradeQuestion(q,sub.rawAnswers[id],{subjectId});
    }
    return {...sub,details};
  });
  const canPromoteOverlay = isCurrentUserVerifiedAdmin();
  const promotedByPack = new Map();
  const promoted = [];
  const rejected = [];
  const reviewNeeded = [];
  const examQuestionUpdates = new Map();
  let synthesizedExplanationsCount = 0;

  for (const cand of activeCandidates) {
    const psych = computeItemPsychometrics(cand.id, samples);
    if (!psych.hasCorrelation || psych.pairedCount < minSample) {
      reviewNeeded.push({id:cand.id, metrics:psych, reason:'Chưa đủ bài có điểm từng câu và độ phân tán để tính độ phân biệt.'});
      continue;
    }
    const prevMetrics = cand.metrics || {};
    const qualityFlag = prevMetrics.qualityFlag || cand.questionData?.qualityFlag || 'unverified';
    const aiLevel = prevMetrics.aiLevel || cand.levelId || 'TH';
    const calibratedLevel = calibrateLevelByPsychometrics(aiLevel, psych);
    const pid = packIdOf(cand.subjectId, cand.topicId, calibratedLevel) || cand.targetPackId;

    let qData = {
      ...cand.questionData,
      levelId: calibratedLevel,
      empiricalIrt: {
        p: psych.p,
        rPb: psych.rPb,
        b: psych.calibratedB,
        sampleSize: psych.sampleSize,
        medianTimeSec: psych.medianTimeSec ?? null,
      },
    };

    if (qData.type === 'truefalse' && Array.isArray(qData.statements)) {
      const byStatement = {};
      for (const statement of qData.statements) {
        const seen = new Set();
        let right = 0, count = 0;
        for (const sub of samples) {
          const picked = sub.rawAnswers?.[cand.id]?.[statement.id] ?? sub.details?.[cand.id]?.userAnswer?.[statement.id];
          const person = sub.studentUid || sub.uid || sub.studentCode;
          if (typeof picked !== 'boolean' || typeof statement.answer !== 'boolean' ||
              sub.isRetry || sub.deferredGrading || sub.attemptHistory?.length > 1 ||
              sub.gradingStatus === 'pending' || (person && seen.has(person)) ||
              (sub.drawnQuestionKeys?.length && !sub.drawnQuestionKeys.includes(cand.id))) continue;
          if (person) seen.add(person);
          right += Number(picked === statement.answer);
          count++;
        }
        if (count >= minSample) byStatement[statement.id] = {sampleSize:count,p:right/count};
      }
      qData.empiricalIrt.statements = byStatement;
    }
    let validFormat = hasValidExplanationAndLatex(qData);
    const passesGoldStandard = psych.rPb >= 0.25 && psych.p >= 0.08 && psych.p <= 0.92 && qualityFlag !== 'key_mismatch';

    // Chỉ tốn token sinh lời giải đầy đủ cho đúng những câu tinh hoa đã vượt qua kiểm định thực nghiệm (tối đa 6 câu/lượt)
    if (canPromoteOverlay && passesGoldStandard && !validFormat && synthesizedExplanationsCount < 6) {
      try {
        const { synthesizeCanonicalExplanationFromTrace } = await import('./difficulty-rubric.service.js');
        const genExpl = await synthesizeCanonicalExplanationFromTrace(qData);
        if (genExpl && genExpl.length >= 12) {
          qData = { ...qData, explanation: genExpl };
          validFormat = hasValidExplanationAndLatex(qData);
          synthesizedExplanationsCount += 1;
        }
      } catch { /* ignore */ }
    }

    let nextStatus = 'review_needed';
    let reason = '';

    if (psych.rPb < 0.15 && qualityFlag !== 'key_mismatch') {
      reason = 'Độ phân biệt thấp. Cần kiểm tra nội dung và mẫu học sinh trước khi kết luận.';
      reviewNeeded.push({id:cand.id,metrics:psych,reason});
    } else if (qualityFlag === 'key_mismatch' && psych.rPb < 0.25) {
      nextStatus = 'rejected_low_rpb';
      reason = 'Lệch đáp án gốc và độ phân biệt thấp. Cần kiểm tra lại đáp án.';
      qData.qualityFlag = 'key_mismatch';
      rejected.push({ id: cand.id, metrics: psych, reason });
    } else if (passesGoldStandard && validFormat && canPromoteOverlay && pid) {
      nextStatus = 'promoted';
      const promotedId = rewritePromotedQuestionId(qData.id || cand.id, pid);
      const levelNote = calibratedLevel !== aiLevel ? ` · hiệu chỉnh ${aiLevel}->${calibratedLevel}` : '';
      reason = `Đạt chuẩn thực nghiệm (N=${psych.sampleSize}, p=${psych.p}, r_pb=${psych.rPb}${levelNote}) -> Kho ${pid}.`;
      const promotedQ = {
        ...qData,
        id: promotedId,
        key: promotedId,
        status: 'active',
      };
      delete promotedQ.microTrace;
      if (!promotedByPack.has(pid)) promotedByPack.set(pid, []);
      promotedByPack.get(pid).push(promotedQ);
      promoted.push({ id: cand.id, promotedId, packId: pid, metrics: psych });
    } else {
      nextStatus = 'review_needed';
      if (qualityFlag === 'key_mismatch') {
        reason = `⚠️ AI cảnh báo lệch đáp án gốc dù r_pb = ${psych.rPb} — chờ Admin kiểm tra đáp án trước khi vào kho.`;
      } else if (passesGoldStandard && !canPromoteOverlay) {
        reason = `🌟 Đạt chuẩn thực nghiệm (N=${psych.sampleSize}, p=${psych.p}, r_pb=${psych.rPb}, mức ${calibratedLevel}) — sẵn sàng tự động vào Kho chung khi Admin đồng bộ.`;
      } else if (!validFormat) {
        reason = `Chỉ số tốt (r_pb = ${psych.rPb}, mức ${calibratedLevel}) — chờ bổ sung lời giải để vào Kho chung.`;
      } else {
        reason = `Độ phân biệt khá (r_pb = ${psych.rPb}, p = ${psych.p}, mức ${calibratedLevel}) — chờ Admin duyệt 1 chạm.`;
      }
      reviewNeeded.push({ id: cand.id, metrics: psych, reason });
    }

    const mergedMetrics = {
      ...prevMetrics,
      ...psych,
      aiLevel,
      calibratedLevel,
      readyForOverlay: Boolean(passesGoldStandard),
    };

    cand.levelId = calibratedLevel;
    cand.targetPackId = pid;
    cand.questionData = qData;
    cand.status = nextStatus;
    cand.metrics = mergedMetrics;
    cand.decisionNote = reason;
    cand.evaluatedAt = Date.now();

    examQuestionUpdates.set(cand.id, {
      levelId: calibratedLevel,
      empiricalIrt: qData.empiricalIrt,
      qualityFlag: qData.qualityFlag || qualityFlag,
    });
  }

  // Ghi hàng loạt lên Firestore (candidate_questions + đồng bộ ngược empiricalIrt sang teacher_exams cho HS hưởng lợi ngay)
  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const batch = writeBatch(db);
      const user = getState('user') || auth.currentUser;
      activeCandidates.forEach((cand) => {
        if (!examQuestionUpdates.has(cand.id)) return;
        batch.set(doc(db, COLLECTIONS.CANDIDATE_QUESTIONS, cand.id), stripUndefinedDeep({
          id: String(cand.id || ''),
          examId: String(cand.examId || examId),
          subjectId: String(cand.subjectId || 'toan'),
          contributorUid: String(cand.contributorUid || user?.uid || ''),
          levelId: String(cand.levelId || 'TH'),
          targetPackId: String(cand.targetPackId || ''),
          questionData: cand.questionData,
          status: cand.status,
          metrics: cand.metrics,
          decisionNote: cand.decisionNote ? String(cand.decisionNote).slice(0, 480) : null,
          evaluatedAt: cand.evaluatedAt,
          updatedAt: serverTimestamp(),
        }), { merge: true });
      });
      const exSnap = await getDoc(doc(db, COLLECTIONS.TEACHER_EXAMS, examId)).catch(() => null);
      if (exSnap?.exists()) {
        const exData = exSnap.data();
        if (canPromoteOverlay || exData?.teacherId === user?.uid) {
          const nextPublicQs = (exData.questions || []).map((q) => {
            const upd = examQuestionUpdates.get(q.id || q.key);
            if (!upd) return q;
            const copy = {
              ...q,
              levelId: upd.levelId || q.levelId,
              empiricalIrt: upd.empiricalIrt,
              qualityFlag: upd.qualityFlag,
            };
            delete copy.answer;
            delete copy.explanation;
            delete copy.microTrace;
            return copy;
          });
          batch.update(doc(db, COLLECTIONS.TEACHER_EXAMS, examId), {
            questions: nextPublicQs,
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
    } catch (err) {
      console.warn('[harvester] Lỗi đồng bộ kết quả thực nghiệm:', err);
    }
  }

  // Đẩy toàn bộ các câu đạt chuẩn vào Lớp phủ Ngân hàng chung (Delta-Sync - chỉ Admin)
  if (promotedByPack.size > 0 && canPromoteOverlay) {
    assertAdminVerified();
    for (const [pid, qs] of promotedByPack.entries()) {
      await upsertQuestionsToPackOverlay(pid, qs);
    }
  }

  // Cập nhật lại cache local
  const allLocal = readLocalList(LOCAL_CANDIDATES_KEY);
  const mapLocal = new Map(allLocal.map((c) => [c.id, c]));
  activeCandidates.forEach((c) => mapLocal.set(c.id, c));
  writeLocalList(LOCAL_CANDIDATES_KEY, [...mapLocal.values()]);

  return {
    ready: true,
    sampleSize: submissions.length,
    minRequired: minSample,
    promoted,
    rejected,
    reviewNeeded,
  };
}

function assertAdminVerified() {
  const user = getState('user') || auth.currentUser;
  const fbUser = auth.currentUser;
  const isAdmin = user?.role === 'admin' || user?.email === ADMIN_EMAIL || fbUser?.email === ADMIN_EMAIL;
  if (!isAdmin) {
    throw new Error('Chỉ Quản trị viên mới có quyền cập nhật Kho câu hỏi chung (question_packs_overlay).');
  }
  if (fbUser && fbUser.emailVerified === false) {
    throw new Error('Tài khoản Quản trị viên cần xác minh email trước khi ghi Kho câu hỏi chung.');
  }
}

/**
 * Duyệt tay 1 chạm (dành cho Admin / Tổ trưởng chuyên môn) đối với câu ứng viên ở trạng thái `review_needed`.
 */
export async function manuallyPromoteOrRejectCandidate(candidateId, decision = 'promote') {
  const all = await fetchCandidateQuestions({});
  const target = all.find((c) => c.id === candidateId);
  if (!target) throw new Error('Không tìm thấy câu hỏi ứng viên.');

  if (decision === 'promote') {
    assertAdminVerified();
    if (target.subjectId) {
      await loadTopics(target.subjectId, { includeEmpty: true }).catch(() => {});
    }
    const pid = target.targetPackId || packIdOf(target.subjectId, target.topicId, target.levelId);
    if (!pid) throw new Error('Không xác định được Pack đích của câu hỏi.');
    let qToPromote = { ...target.questionData, levelId: target.levelId || target.questionData?.levelId };
    if (!hasValidExplanationAndLatex(qToPromote)) {
      try {
        const { synthesizeCanonicalExplanationFromTrace } = await import('./difficulty-rubric.service.js');
        const genExpl = await synthesizeCanonicalExplanationFromTrace(qToPromote);
        if (genExpl) qToPromote.explanation = genExpl;
      } catch { /* ignore */ }
    }
    const promotedId = rewritePromotedQuestionId(qToPromote.id || target.id, pid);
    qToPromote = { ...qToPromote, id: promotedId, key: promotedId, status: 'active' };
    delete qToPromote.microTrace;
    delete qToPromote.needsGeoGebra;
    delete qToPromote.geogebraMode;
    await upsertQuestionsToPackOverlay(pid, [qToPromote]);
    target.status = 'promoted';
    target.decisionNote = `Đã được duyệt thăng hạng vào kho chung (${pid}).`;
  } else {
    target.status = 'rejected_manual';
    target.decisionNote = 'Đã từ chối thủ công.';
  }

  const localMap = new Map(readLocalList(LOCAL_CANDIDATES_KEY).map((c) => [c.id, c]));
  localMap.set(target.id, target);
  writeLocalList(LOCAL_CANDIDATES_KEY, [...localMap.values()]);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      await updateDoc(doc(db, COLLECTIONS.CANDIDATE_QUESTIONS, target.id), {
        status: target.status,
        decisionNote: target.decisionNote,
        updatedAt: serverTimestamp(),
      });
    } catch { /* ignore */ }
  }
  return target;
}

/**
 * Cập nhật trạng thái hàng đợi GeoGebra cho câu hỏi ứng viên (chỉ Admin).
 * Lưu bên trong `questionData` để tương thích 100% Firestore Rules hiện hành.
 * @param {string} candidateId
 * @param {{ needsGeoGebra?: boolean, mode?: '2d'|'3d', file?: string, title?: string }} opts
 */
export async function updateCandidateGeoGebraQueue(candidateId, opts = {}) {
  assertAdminVerified();
  const all = await fetchCandidateQuestions({});
  const target = all.find((c) => c.id === candidateId);
  if (!target) throw new Error('Không tìm thấy câu hỏi ứng viên.');

  const qData = { ...(target.questionData || {}) };
  if (typeof opts.needsGeoGebra === 'boolean') {
    if (opts.needsGeoGebra) qData.needsGeoGebra = true;
    else delete qData.needsGeoGebra;
  }
  if (opts.mode === '2d' || opts.mode === '3d') {
    qData.geogebraMode = opts.mode;
  }
  if (typeof opts.file === 'string') {
    const cleanFile = opts.file.trim();
    if (cleanFile) {
      if (!/^assets\/geogebra\/[a-zA-Z0-9_/-]+\.ggb$/.test(cleanFile)) {
        throw new Error('Đường dẫn file phải có dạng assets/geogebra/.../*.ggb');
      }
      qData.geogebra = {
        file: cleanFile,
        app: (opts.mode || qData.geogebraMode) === '3d' ? '3d' : 'classic',
        title: (opts.title || '').trim() || `Câu ${target.id} · GeoGebra`,
      };
      delete qData.needsGeoGebra;
    } else {
      delete qData.geogebra;
    }
  }

  target.questionData = qData;

  const localMap = new Map(readLocalList(LOCAL_CANDIDATES_KEY).map((c) => [c.id, c]));
  localMap.set(target.id, target);
  writeLocalList(LOCAL_CANDIDATES_KEY, [...localMap.values()]);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    await updateDoc(doc(db, COLLECTIONS.CANDIDATE_QUESTIONS, target.id), {
      questionData: qData,
      updatedAt: serverTimestamp(),
    });
  }
  return target;
}
export async function fetchCandidateQuestions({ examId = null } = {}) {
  const user = getState('user') || auth.currentUser;
  const isAdmin = user?.email === ADMIN_EMAIL || user?.role === 'admin';
  const local = readLocalList(LOCAL_CANDIDATES_KEY);
  const byId = new Map();

  local.forEach((c) => {
    if (examId && c.examId !== examId) return;
    if (!isAdmin && user?.uid && c.contributorUid && c.contributorUid !== user.uid) return;
    byId.set(c.id, c);
  });

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      let qRef;
      if (examId) {
        qRef = query(collection(db, COLLECTIONS.CANDIDATE_QUESTIONS), where('examId', '==', examId), limit(60));
      } else if (isAdmin) {
        qRef = query(collection(db, COLLECTIONS.CANDIDATE_QUESTIONS), limit(60));
      } else if (user?.uid) {
        qRef = query(collection(db, COLLECTIONS.CANDIDATE_QUESTIONS), where('contributorUid', '==', user.uid), limit(60));
      }
      if (qRef) {
        const snap = await getDocs(qRef);
        snap.forEach((d) => byId.set(d.id, { id: d.id, ...d.data() }));
      }
    } catch (err) {
      console.warn('[harvester] Không đọc được candidate_questions:', err);
    }
  }

  return [...byId.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/* --------------------------------------------------------------------------
   3. BÁO LỖI CÂU HỎI & HIỆU CHỈNH NHÃN NÓNG (ERRATA & TAG CALIBRATION)
   -------------------------------------------------------------------------- */

export const REPORT_ISSUE_TYPES = Object.freeze([
  { id: 'wrong_topic', label: 'Sai chuyên đề (topic)' },
  { id: 'wrong_level', label: 'Độ khó chưa sát (NB/TH/VD/VDC)' },
  { id: 'formula_display', label: 'Lỗi hiển thị công thức / hình vẽ' },
  { id: 'wrong_answer', label: 'Nghi ngờ đáp án / lời giải' },
]);

/**
 * Học sinh hoặc Giáo viên gửi báo lỗi nhanh cho 1 câu hỏi bất kỳ.
 */
export async function submitQuestionErrataReport({
  question,
  issueType = 'wrong_answer',
  note = '',
  suggestedTopicId = null,
  suggestedLevelId = null,
}) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập để gửi báo cáo câu hỏi.');
  if (!question?.id) throw new Error('Thiếu mã định danh câu hỏi.');

  const reportId = `rep_${question.id}_${Date.now().toString(36)}`;
  const reportDoc = {
    id: reportId,
    questionId: question.id,
    subjectId: question.subjectId || 'toan',
    currentTopicId: question.topicId || '',
    currentLevelId: question.levelId || 'TH',
    suggestedTopicId: suggestedTopicId || question.topicId || '',
    suggestedLevelId: suggestedLevelId || question.levelId || 'TH',
    issueType,
    note: String(note || '').trim().slice(0, 500),
    questionSnapshot: {
      id: question.id,
      part: question.part,
      type: question.type,
      subjectId: question.subjectId,
      topicId: question.topicId,
      levelId: question.levelId,
      skill: question.skill || null,
      question: question.question,
      options: question.options || [],
      statements: question.statements || null,
      answer: question.answer,
      explanation: question.explanation || '',
      image: question.image || null,
      geogebra: question.geogebra || null,
    },
    reporterUid: user.uid,
    reporterEmail: user.email || '',
    status: 'open', // 'open' | 'resolved' | 'dismissed'
    createdAt: Date.now(),
  };

  const local = readLocalList(LOCAL_REPORTS_KEY);
  local.unshift(reportDoc);
  writeLocalList(LOCAL_REPORTS_KEY, local);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      await setDoc(doc(db, COLLECTIONS.QUESTION_REPORTS, reportId), {
        ...reportDoc,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('[errata] Lỗi ghi báo cáo lên Firestore (đã lưu cục bộ):', err);
    }
  }

  return reportDoc;
}

export async function fetchQuestionErrataReports() {
  const local = readLocalList(LOCAL_REPORTS_KEY);
  const byId = new Map(local.map((r) => [r.id, r]));

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const snap = await getDocs(query(collection(db, COLLECTIONS.QUESTION_REPORTS), limit(50)));
      snap.forEach((d) => byId.set(d.id, { id: d.id, ...d.data() }));
    } catch { /* ignore */ }
  }

  return [...byId.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/**
 * Sửa nóng câu hỏi hoặc hiệu chỉnh lại `topicId` / `levelId` ngay trên giao diện Web (giữ nguyên `id` gốc bất biến!).
 * Nếu đổi chuyên đề hoặc mức độ: đánh dấu ẩn ở pack cũ (`targetPackId` trỏ sang pack mới) và ghi câu hỏi vào pack mới.
 */
export async function applyHotfixFromErrataReport(report, patch = {}) {
  assertAdminVerified();
  if (!report?.questionSnapshot?.id) throw new Error('Báo cáo thiếu dữ liệu câu hỏi gốc.');
  const snap = report.questionSnapshot;

  const newTopicId = patch.topicId || report.suggestedTopicId || snap.topicId;
  const newLevelId = patch.levelId || report.suggestedLevelId || snap.levelId;
  const oldPackId = packIdOf(snap.subjectId, snap.topicId, snap.levelId);
  const newPackId = packIdOf(snap.subjectId, newTopicId, newLevelId);

  const updatedQuestion = {
    ...snap,
    topicId: newTopicId,
    levelId: newLevelId,
    question: patch.question !== undefined ? String(patch.question).trim() : snap.question,
    explanation: patch.explanation !== undefined ? String(patch.explanation).trim() : snap.explanation,
    answer: patch.answer !== undefined ? patch.answer : snap.answer,
    targetPackId: newPackId,
    status: patch.retire ? 'retired' : 'active',
  };

  // Nếu chuyển sang pack mới -> ghi bản đánh dấu chuyển hướng ở pack cũ để không bị lặp 2 nơi
  if (oldPackId && newPackId && oldPackId !== newPackId) {
    await upsertQuestionsToPackOverlay(oldPackId, [{
      id: snap.id,
      part: snap.part,
      type: snap.type,
      question: snap.question,
      targetPackId: newPackId,
      status: 'retired',
    }]);
  }

  if (newPackId) {
    await upsertQuestionsToPackOverlay(newPackId, [updatedQuestion]);
  }

  report.status = 'resolved';
  report.resolvedAt = Date.now();
  const localMap = new Map(readLocalList(LOCAL_REPORTS_KEY).map((r) => [r.id, r]));
  localMap.set(report.id, report);
  writeLocalList(LOCAL_REPORTS_KEY, [...localMap.values()]);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      await updateDoc(doc(db, COLLECTIONS.QUESTION_REPORTS, report.id), {
        status: 'resolved',
        resolvedAt: report.resolvedAt,
        updatedAt: serverTimestamp(),
      });
    } catch { /* ignore */ }
  }

  return { updatedQuestion, oldPackId, newPackId };
}

/**
 * [Admin] Xóa vĩnh viễn 1 câu hỏi ứng viên khỏi `candidate_questions` (Firestore + cache cục bộ).
 * @param {string} candidateId
 */
export async function deleteCandidateQuestion(candidateId) {
  assertAdminVerified();
  const cleanId = String(candidateId || '').trim();
  if (!cleanId) throw new Error('Thiếu mã câu hỏi ứng viên cần xóa.');

  const local = readLocalList(LOCAL_CANDIDATES_KEY).filter((c) => c.id !== cleanId);
  writeLocalList(LOCAL_CANDIDATES_KEY, local);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    await deleteDoc(doc(db, COLLECTIONS.CANDIDATE_QUESTIONS, cleanId));
  }
  return { deletedId: cleanId };
}

/**
 * [Admin] Dọn hàng loạt các câu ứng viên rác/đã bị loại khỏi `candidate_questions`.
 * @param {string[]} [statuses]
 * @returns {Promise<{deleted: number}>}
 */
export async function purgeCandidateQuestions(
  statuses = ['rejected_duplicate', 'rejected_low_rpb', 'rejected_manual']
) {
  assertAdminVerified();
  const allowSet = new Set(Array.isArray(statuses) ? statuses : []);
  const all = await fetchCandidateQuestions({});
  const targets = all.filter((c) => allowSet.has(c.status));
  if (!targets.length) return { deleted: 0 };

  const targetIds = new Set(targets.map((c) => c.id));
  const nextLocal = readLocalList(LOCAL_CANDIDATES_KEY).filter((c) => !targetIds.has(c.id));
  writeLocalList(LOCAL_CANDIDATES_KEY, nextLocal);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    for (let i = 0; i < targets.length; i += 400) {
      const batch = writeBatch(db);
      targets.slice(i, i + 400).forEach((c) => {
        batch.delete(doc(db, COLLECTIONS.CANDIDATE_QUESTIONS, c.id));
      });
      await batch.commit();
    }
  }
  return { deleted: targets.length };
}

/**
 * [Admin] Xóa vĩnh viễn 1 báo lỗi câu hỏi khỏi `question_reports` (Firestore + cache cục bộ).
 * @param {string} reportId
 */
export async function deleteQuestionErrataReport(reportId) {
  assertAdminVerified();
  const cleanId = String(reportId || '').trim();
  if (!cleanId) throw new Error('Thiếu mã báo lỗi cần xóa.');

  const local = readLocalList(LOCAL_REPORTS_KEY).filter((r) => r.id !== cleanId);
  writeLocalList(LOCAL_REPORTS_KEY, local);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    await deleteDoc(doc(db, COLLECTIONS.QUESTION_REPORTS, cleanId));
  }
  return { deletedId: cleanId };
}

/**
 * [Admin] Dọn hàng loạt các báo lỗi đã xử lý (`resolved` / `dismissed`) khỏi `question_reports`.
 * @param {{includeOpen?: boolean}} [opts]
 * @returns {Promise<{deleted: number}>}
 */
export async function purgeQuestionErrataReports({ includeOpen = false } = {}) {
  assertAdminVerified();
  const all = await fetchQuestionErrataReports();
  const targets = includeOpen
    ? all
    : all.filter((r) => r.status === 'resolved' || r.status === 'dismissed');
  if (!targets.length) return { deleted: 0 };

  const targetIds = new Set(targets.map((r) => r.id));
  const nextLocal = readLocalList(LOCAL_REPORTS_KEY).filter((r) => !targetIds.has(r.id));
  writeLocalList(LOCAL_REPORTS_KEY, nextLocal);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    for (let i = 0; i < targets.length; i += 400) {
      const batch = writeBatch(db);
      targets.slice(i, i + 400).forEach((r) => {
        batch.delete(doc(db, COLLECTIONS.QUESTION_REPORTS, r.id));
      });
      await batch.commit();
    }
  }
  return { deleted: targets.length };
}

/**
 * Khi giáo viên TÍCH CHỌN cho phép đóng góp câu hỏi:
 * 1) Kiểm tra trùng lặp với toàn bộ ngân hàng hiện có của môn (SimHash + Jaccard > 80%).
 * 2) Các câu chưa có trong hệ thống được phân loại đúng `{subjectId}-{topicId}-{levelId}`
 *    và đưa thẳng lên Lớp phủ Ngân hàng chung (`question_packs_overlay/{packId}`).
 * @param {Object} teacherExamDoc
 * @param {Array<Object>} preparedQuestions
 * @returns {Promise<{published: number, duplicates: number}>}
 */
/**
 * Đưa câu hỏi đóng góp từ Đề Riêng Giáo Viên vào kho đệm `candidate_questions`
 * (không đẩy thẳng lên `question_packs_overlay` dùng chung toàn hệ thống).
 * @param {Object} teacherExamDoc
 * @param {Array<Object>} preparedQuestions
 * @returns {Promise<{published: number, duplicates: number}>}
 */
export async function publishContributedQuestionsToSystem(teacherExamDoc, preparedQuestions = []) {
  if (!teacherExamDoc?.allowSelectiveHarvest || !preparedQuestions.length) {
    return { published: 0, duplicates: 0, variantsInherited: 0, needsAiCount: 0 };
  }
  const res = await stageCandidateQuestionsFromTeacherExam(teacherExamDoc, preparedQuestions);
  return {
    published: res?.staged || 0,
    duplicates: res?.duplicates || 0,
    variantsInherited: res?.variantsInherited || 0,
    needsAiCount: res?.needsAiCount || 0,
  };
}
