/* ==========================================================================
   js/services/difficulty-rubric.service.js
   Bộ Sườn Đánh Giá Mức Độ Câu Hỏi Theo Từng Môn & Engine Giải Nháp Nén Micro-Trace:
   - Chuẩn hóa độc lập 100% theo tiêu chí hệ thống (không phụ thuộc nhãn chủ quan của GV).
   - 5 Hồ sơ Bộ sườn chuyên biệt theo đặc thù môn:
     + STEM_CALC (Toán, Vật lý, Hóa học)
     + BIO_HYBRID (Sinh học: kết hợp bài tập quy luật di truyền & lý thuyết cơ chế/sinh thái)
     + ENGLISH (Tiếng Anh: phạm vi ngữ cảnh từ -> câu -> đoạn -> hàm ý toàn bài)
     + CS_IT (Tin học: độ phức tạp lần vết thuật toán / SQL / mạng / AI)
     + SOCIAL_HUMANITIES (Lịch sử, Địa lý, GDKT&PL, Ngữ văn)
   - Giải nháp ký hiệu siêu nén (`Micro-Trace` <= 25 từ/câu) giúp AI tính thật 100%
     để đếm bước tư duy & đối chiếu phát hiện sai đáp án gốc (`key_mismatch`) mà giảm ~85% Output Token.
   - Cache 2 lớp: Local LRU theo chữ ký câu lẻ + Cloudflare Edge/KV theo lô (`rubric:v1:...`),
     kèm chia lô tự động dưới trần 64 KB & giãn nhịp bảo vệ quota 15 RPM.
   Dev by Thkc
   ========================================================================== */

import { invokeGeminiSingleKeyWithRetry } from '../core/ai-config.js';
import { getSubjectTopicsMeta, loadTopics } from './data.service.js';
import { buildQuestionSignatures } from './question-harvester.service.js';
import { parseMathNumeric } from '../quiz/grader.js';

const LOCAL_RUBRIC_CACHE_KEY = 'thkc_item_rubric_cache_v1';
const MAX_LOCAL_CACHE_ITEMS = 600;
const TEXT_BATCH_MAX_ITEMS = 18;
const TEXT_BATCH_MAX_CHARS = 22000;
const VISION_BATCH_MAX_ITEMS = 2;
const VISION_BATCH_MAX_CHARS = 380 * 1024;
const INTER_BATCH_DELAY_MS = 1200;

export const VALID_COGNITIVE_LEVELS = Object.freeze(['NB', 'TH', 'VD', 'VDC']);

/** Trọng số chẩn đoán năng lực chuẩn hóa theo 4 mức độ nhận thức */
export const LEVEL_DIAGNOSTIC_WEIGHTS = Object.freeze({
  NB: 1.0,
  TH: 1.5,
  VD: 2.2,
  VDC: 3.0,
});

/**
 * 5 Bộ sườn định lượng mức độ nhận thức theo đặc thù môn học.
 */
export const SUBJECT_RUBRIC_PROFILES = Object.freeze({
  STEM_CALC: {
    id: 'STEM_CALC',
    subjects: ['toan', 'vatly', 'hoahoc'],
    preferredTextModel: 'gemini-3.5-flash-lite',
    preferredHeavyModel: 'gemini-3.5-flash',
    criteriaCompact: [
      'NB (st=1): Nhớ trực tiếp định nghĩa/công thức/tính chất/đơn vị hoặc thay số 1 phép tính thẳng vào công thức gốc, không biến đổi trung gian.',
      'TH (st=2): Hiểu bản chất đại lượng/đồ thị cơ bản, biến đổi đại số tường minh 1-2 bước từ 1 công thức hoặc 1 phương trình phản ứng đơn.',
      'VD (st=3..4): Kết hợp >=2 công thức/định luật/phản ứng nối tiếp, giải hệ/đổi biến/tích phân từng phần/bảo toàn hoặc bài toán thực tế nhiều bước quen thuộc.',
      'VDC (st>=5): Phát hiện mối liên hệ ẩn, đặt ẩn phụ không mẫu mực, hàm hợp/cực trị hình học-đồ thị ghép, biện luận tham số nhiều nhánh hoặc bẫy điều kiện biên tinh vi.',
    ].join('\n'),
  },
  BIO_HYBRID: {
    id: 'BIO_HYBRID',
    subjects: ['sinhhoc'],
    preferredTextModel: 'gemini-3.5-flash-lite',
    preferredHeavyModel: 'gemini-3.5-flash',
    criteriaCompact: [
      'NB (st=1): Nhận diện khái niệm, bào quan, giai đoạn phân bào/phiên mã/dịch mã, nhân tố tiến hóa hoặc quy luật sinh thái nêu trực tiếp.',
      'TH (st=2): Giải thích mối quan hệ nhân-quả 1 bước (đột biến điểm -> chuỗi polipeptit), tính nhanh tỉ lệ giao tử/kiểu hình phép lai 1 tính trạng hoặc Hardy-Weinberg cơ bản.',
      'VD (st=3..4): Bài tập liên kết/hoán vị gen/tương tác gen 2-3 bước, phân tích lưới thức ăn/tháp sinh thái hoặc đếm mệnh đề đúng từ 3-4 phát biểu liên kết.',
      'VDC (st>=5): Phả hệ kết hợp xác suất di truyền quần thể nhiều thế hệ, bài toán tích hợp nhiều quy luật di truyền đồng thời hoặc biện luận phép lai phức hợp.',
    ].join('\n'),
  },
  ENGLISH: {
    id: 'ENGLISH',
    subjects: ['tienganh'],
    preferredTextModel: 'gemini-3.5-flash-lite',
    preferredHeavyModel: 'gemini-3.5-flash-lite',
    criteriaCompact: [
      'NB (st=1): Quy tắc phát âm/trọng âm cơ bản, dấu hiệu chia thì trực tiếp (yesterday/since), hậu tố từ loại đơn giản (-tion/-ly) hoặc từ vựng cơ bản cô lập.',
      'TH (st=2): Hiểu nghĩa ngữ cảnh trong 1 câu để chọn từ/liên từ/đại từ quan hệ/câu bị động-điều kiện chuẩn, hoặc tìm chi tiết nêu trực tiếp (stated detail) trong đoạn đọc.',
      'VD (st=3..4): Collocations/Phrasal verbs theo ngữ cảnh, sắp xếp hội thoại/đoạn văn mạch lạc, câu đọc hiểu cần paraphrase từ đồng nghĩa hoặc quy chiếu liên câu.',
      'VDC (st>=5): Suy luận hàm ý toàn bài (infer/imply/author tone), thành ngữ (idioms), phân biệt từ gần nghĩa sắc thái tinh tế (nuance) hoặc điền mệnh đề học thuật phức tạp.',
    ].join('\n'),
  },
  CS_IT: {
    id: 'CS_IT',
    subjects: ['tinhoc'],
    preferredTextModel: 'gemini-3.5-flash-lite',
    preferredHeavyModel: 'gemini-3.5-flash',
    criteriaCompact: [
      'NB (st=1): Nhớ khái niệm mạng/AI/đạo đức số, thẻ HTML/thuộc tính CSS đơn lẻ, cú pháp lệnh Python hoặc từ khóa SQL cơ bản.',
      'TH (st=2): Nhẩm kết quả đoạn lệnh tuần tự/rẽ nhánh if-else/vòng lặp 1 tầng ngắn, câu truy vấn SQL 1 bảng có WHERE/ORDER BY.',
      'VD (st=3..4): Lần vết (trace) vòng lặp lồng nhau, hàm thao tác danh sách/xâu nhiều bước, SQL JOIN 2-3 bảng kèm GROUP BY hoặc tìm lỗi logic chương trình.',
      'VDC (st>=5): Đánh giá độ phức tạp thuật toán, đệ quy/quy hoạch động/tìm kiếm tối ưu hoặc xử lý trường hợp biên dữ liệu phức tạp.',
    ].join('\n'),
  },
  SOCIAL_HUMANITIES: {
    id: 'SOCIAL_HUMANITIES',
    subjects: ['lichsu', 'dialy', 'gdktpl', 'gdcd', 'nguvan'],
    preferredTextModel: 'gemini-3.5-flash-lite',
    preferredHeavyModel: 'gemini-3.5-flash-lite',
    criteriaCompact: [
      'NB (st=1): Nhận biết sự kiện, mốc thời gian, địa danh, điều luật hoặc biện pháp tu từ/thể thơ hiển nhiên.',
      'TH (st=2): Giải thích nguyên nhân - ý nghĩa 1 chiều, phân biệt 2 khái niệm gần nhau hoặc đọc trực tiếp số liệu từ bảng/biểu đồ.',
      'VD (st=3..4): So sánh điểm tương đồng/khác biệt bản chất giữa các giai đoạn/vùng kinh tế, tính tỉ trọng-tốc độ tăng trưởng rút nhận xét, hoặc giải quyết tình huống pháp luật-kinh tế nhiều chủ thể.',
      'VDC (st>=5): Tổng hợp quy luật xuyên nhiều chuyên đề, đánh giá nhận định lịch sử-xã hội sâu hoặc phân tích tình huống thực tiễn đa chiều có nhiễu.',
    ].join('\n'),
  },
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function getRubricProfileForSubject(subjectId = 'toan') {
  const clean = String(subjectId || 'toan').trim().toLowerCase();
  for (const profile of Object.values(SUBJECT_RUBRIC_PROFILES)) {
    if (profile.subjects.includes(clean)) return profile;
  }
  return SUBJECT_RUBRIC_PROFILES.STEM_CALC;
}

function readLocalRubricCache() {
  try {
    const raw = localStorage.getItem(LOCAL_RUBRIC_CACHE_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === 'object' ? obj : {};
  } catch {
    return {};
  }
}

function writeLocalRubricCache(cacheObj) {
  try {
    const keys = Object.keys(cacheObj);
    if (keys.length > MAX_LOCAL_CACHE_ITEMS) {
      keys
        .sort((a, b) => (cacheObj[a]?.t || 0) - (cacheObj[b]?.t || 0))
        .slice(0, keys.length - MAX_LOCAL_CACHE_ITEMS)
        .forEach((k) => { delete cacheObj[k]; });
    }
    localStorage.setItem(LOCAL_RUBRIC_CACHE_KEY, JSON.stringify(cacheObj));
  } catch { /* ignore quota error */ }
}

function buildItemCacheKey(subjectId, q) {
  const sig = buildQuestionSignatures(q);
  const numTag = sig.numberKey ? sig.numberKey.replace(/[^0-9.,-]/g, '').slice(0, 24) : 'no_num';
  const pol = sig.isNegativeStem ? 'neg' : 'pos';
  return `${String(subjectId || 'toan').toLowerCase()}:${q?.part || 1}:${pol}:${sig.simHashHex}:${numTag}`;
}

function shortFnvHashHex(str) {
  let h1 = 2166136261;
  let h2 = 16777619;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 16777619);
    h2 ^= c;
    h2 = Math.imul(h2, 2166136261);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

async function compressDataUrlForVisionRubric(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const mime = (dataUrl.slice(5, commaIdx).split(';')[0] || 'image/jpeg').trim();
    const b64 = dataUrl.slice(commaIdx + 1);
    return b64.length <= 36000 ? { mimeType: mime, data: b64 } : null;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 480;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || 1) * scale));
        const h = Math.max(1, Math.round((img.height || 1) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const outUrl = canvas.toDataURL('image/webp', 0.52);
        const comma = outUrl.indexOf(',');
        resolve(comma > 0 ? { mimeType: 'image/webp', data: outUrl.slice(comma + 1) } : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function normalizeShortAnswerScalar(val) {
  return String(val ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/,/g, '.');
}

/**
 * Đối chiếu đáp án do AI tự giải (`aiAns`) với đáp án gốc của giáo viên (`q`).
 * Chỉ gắn cờ `key_mismatch` khi độ tin cậy AI cao (`cf >= 0.78`) để tránh báo động giả.
 * @returns {'verified'|'key_mismatch'|'unverified'}
 */
export function verifyTeacherKeyAgainstAi(q, aiAns, confidence = 0.8) {
  const cf = Number(confidence) || 0;
  if (aiAns === undefined || aiAns === null) return 'unverified';

  if (q?.type === 'mcq' || q?.part === 1) {
    const aiIdx = Number(aiAns);
    if (!Number.isInteger(aiIdx) || !Number.isInteger(q?.answer)) return 'unverified';
    if (aiIdx === q.answer) return 'verified';
    return cf >= 0.78 ? 'key_mismatch' : 'unverified';
  }

  if (q?.type === 'truefalse' || q?.part === 2) {
    const stmts = Array.isArray(q?.statements) ? q.statements : [];
    if (!Array.isArray(aiAns) || aiAns.length !== stmts.length || !stmts.length) return 'unverified';
    const allMatch = stmts.every((s, idx) => Boolean(s.answer) === Boolean(aiAns[idx]));
    if (allMatch) return 'verified';
    return cf >= 0.78 ? 'key_mismatch' : 'unverified';
  }

  if (q?.type === 'short' || q?.part === 3) {
    const teacherRaw = Array.isArray(q?.answer) ? q.answer : [q?.answer];
    const teacherList = teacherRaw.map(normalizeShortAnswerScalar).filter(Boolean);
    const aiCandidates = (Array.isArray(aiAns) ? aiAns : [aiAns]).map(normalizeShortAnswerScalar).filter(Boolean);
    if (!teacherList.length || !aiCandidates.length) return 'unverified';

    const matched = aiCandidates.some((aStr) => teacherList.some((tStr) => {
      if (aStr === tStr) return true;
      const aNum = parseMathNumeric(aStr);
      const tNum = parseMathNumeric(tStr);
      if (Number.isFinite(aNum) && Number.isFinite(tNum)) {
        const tol = Math.max(1e-2, Math.abs(tNum) * 0.015);
        return Math.abs(aNum - tNum) <= tol;
      }
      return false;
    }));
    if (matched) return 'verified';
    return cf >= 0.78 ? 'key_mismatch' : 'unverified';
  }

  return 'unverified';
}

function summarizeLevelFromStatements(slvMap) {
  if (!slvMap || typeof slvMap !== 'object') return 'TH';
  const scoreOf = { NB: 1, TH: 2, VD: 3, VDC: 4 };
  const byScore = [null, 'NB', 'TH', 'VD', 'VDC'];
  const vals = Object.values(slvMap).filter((lv) => VALID_COGNITIVE_LEVELS.includes(lv));
  if (!vals.length) return 'TH';
  const avg = vals.reduce((s, lv) => s + scoreOf[lv], 0) / vals.length;
  return byScore[Math.min(4, Math.max(1, Math.round(avg)))] || 'TH';
}

function formatCompactQuestionForPrompt(q, localIdx) {
  const part = q?.part || (q?.type === 'truefalse' ? 2 : q?.type === 'short' ? 3 : 1);
  if (part === 2 && Array.isArray(q?.statements)) {
    const stmtsText = q.statements
      .map((s, idx) => `${s.id || ['a', 'b', 'c', 'd'][idx]}:${String(s.text || '').slice(0, 260)}`)
      .join(' | ');
    return `[#${localIdx}|P2] ${String(q.question || '').slice(0, 550)} || Ý: ${stmtsText}`;
  }
  if (part === 3) {
    return `[#${localIdx}|P3] ${String(q.question || '').slice(0, 600)}`;
  }
  const optsText = (Array.isArray(q?.options) ? q.options : [])
    .map((o, idx) => `${idx}:${String(typeof o === 'string' ? o : o?.text || '').slice(0, 180)}`)
    .join(' | ');
  return `[#${localIdx}|P1] ${String(q.question || '').slice(0, 550)} || ĐA: ${optsText}`;
}

async function resolveTopicCatalogString(subjectId) {
  let topics = [];
  try {
    topics = await loadTopics(subjectId, { includeEmpty: true });
  } catch {
    topics = getSubjectTopicsMeta(subjectId);
  }
  if (!Array.isArray(topics) || !topics.length) {
    topics = getSubjectTopicsMeta(subjectId);
  }
  const clean = (topics || []).map((t) => `${t.id}:${t.name}`).join('; ');
  return clean || 'CHUNG:Chuyên đề chung';
}

/**
 * Gửi 1 lô câu hỏi lên Gemini để giải nháp nén (`Micro-Trace`) + chấm mức độ theo Bộ sườn môn học.
 */
async function evaluateSingleBatch(batchItems, subjectId, topicGuideStr, isVisionBatch = false) {
  const profile = getRubricProfileForSubject(subjectId);
  const itemLines = batchItems.map((entry, idx) => formatCompactQuestionForPrompt(entry.q, idx)).join('\n');

  const promptText = [
    `Bạn là Hội đồng Khảo thí Quốc gia môn "${subjectId}" (Hồ sơ: ${profile.id}).`,
    `Mã chuyên đề hợp lệ (tp): ${topicGuideStr}.`,
    'BỘ SƯỜN ĐÁNH GIÁ MỨC ĐỘ BẮT BUỘC (NB | TH | VD | VDC):',
    profile.criteriaCompact,
    'QUY TẮC BẮT BUỘC:',
    '1. TỰ GIẢI THẬT từng câu bằng chuỗi ký hiệu nén "tr" (<=22 từ, KHÔNG viết văn xuôi dài dòng, chỉ ghi phép biến đổi/suy luận cốt lõi -> kết quả).',
    '2. Đếm số bước suy luận thực tế "st" từ "tr" rồi chiếu vào Bộ sườn trên để chốt "lv" (NB|TH|VD|VDC). KHÔNG phán đoán theo độ dài đề hay dạng câu.',
    '3. Với câu [P2] (Đúng/Sai 4 ý a,b,c,d): chấm mức độ riêng từng ý trong "slv":{"a":"NB|TH|VD|VDC","b":...,"c":...,"d":...} và trả "ans":[bool,bool,bool,bool].',
    '4. Với câu [P1] (MCQ): trả "ans" là chỉ số đáp án đúng (0..3). Với câu [P3] (Trả lời ngắn): trả "ans" là chuỗi kết quả số/chữ gọn.',
    '5. Trả về DUY NHẤT mảng JSON thuần (không markdown): [{"i":0,"tp":"...","tr":"...","st":2,"lv":"TH","slv":null,"ans":0,"cf":0.9}].',
    'DANH SÁCH CÂU HỎI:',
    itemLines,
  ].join('\n');

  const parts = [{ text: promptText }];
  if (isVisionBatch) {
    for (let idx = 0; idx < batchItems.length; idx += 1) {
      const imgData = await compressDataUrlForVisionRubric(batchItems[idx].q?.image);
      if (imgData) {
        parts.push({ text: `Ảnh đính kèm của câu [#${idx}]:` });
        parts.push({ inlineData: imgData });
      }
    }
  }

  const hasComplexStem = profile.id === 'STEM_CALC' && batchItems.some((it) => /\\int|\\log|\\sqrt|oxyz|mặt cầu|cực trị|dao động|điện xoay chiều|este|điện phân/i.test(it.q?.question || ''));
  const modelToUse = (isVisionBatch || hasComplexStem)
    ? profile.preferredHeavyModel
    : profile.preferredTextModel;

  const batchCacheKey = !isVisionBatch
    ? `rubric:v1:${String(subjectId || 'toan').toLowerCase()}:${shortFnvHashHex(itemLines)}`
    : '';

  const payload = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: 'application/json',
    },
  };

  const rawOut = await invokeGeminiSingleKeyWithRetry('evaluate-rubric', payload, batchCacheKey, {
    preferredModel: modelToUse,
  });
  if (!rawOut) return new Map();

  const cleaned = rawOut.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return new Map();
  }
  const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.items) ? parsed.items : []);
  const resultMap = new Map();

  arr.forEach((row) => {
    const idx = Number(row?.i);
    if (!Number.isInteger(idx) || idx < 0 || idx >= batchItems.length) return;
    const rawLv = String(row?.lv || '').toUpperCase();
    let slv = null;
    if (row?.slv && typeof row.slv === 'object') {
      slv = {};
      ['a', 'b', 'c', 'd'].forEach((k) => {
        const v = String(row.slv[k] || '').toUpperCase();
        if (VALID_COGNITIVE_LEVELS.includes(v)) slv[k] = v;
      });
      if (!Object.keys(slv).length) slv = null;
    }
    const levelId = VALID_COGNITIVE_LEVELS.includes(rawLv)
      ? rawLv
      : (slv ? summarizeLevelFromStatements(slv) : 'TH');

    resultMap.set(idx, {
      topicId: row?.tp ? String(row.tp).trim().toUpperCase() : null,
      microTrace: String(row?.tr || '').trim().slice(0, 280),
      stepsCount: Math.max(1, Math.min(10, Number(row?.st) || 1)),
      levelId,
      stmtLevels: slv,
      aiAnswer: row?.ans,
      aiConfidence: Math.round(Math.min(1, Math.max(0.1, Number(row?.cf) || 0.8)) * 100) / 100,
    });
  });

  return resultMap;
}

/**
 * Đánh giá hàng loạt danh sách câu hỏi mới theo Bộ sườn môn học:
 * - Tận dụng Local Item Cache trước (0 token cho câu đã từng chấm).
 * - Tách lô Văn bản (<=18 câu, <24KB) và lô Hình ảnh (<=2 câu, ảnh nén WebP <=480px) để không vượt 64KB của Worker.
 * - Đối chiếu đáp án tự động để gắn cờ `verified` hoặc `key_mismatch`.
 * @param {Array<Object>} questions
 * @param {string} [subjectId='toan']
 * @returns {Promise<{evaluatedMap: Map<string, Object>, stats: {cachedHits: number, aiEvaluated: number, keyMismatches: number}}>}
 */
export async function evaluateQuestionsBatchWithRubric(questions = [], subjectId = 'toan') {
  const cleanSubj = String(subjectId || 'toan').trim().toLowerCase();
  const evaluatedMap = new Map();
  let cachedHits = 0;
  let aiEvaluated = 0;
  let keyMismatches = 0;

  if (!Array.isArray(questions) || !questions.length) {
    return { evaluatedMap, stats: { cachedHits, aiEvaluated, keyMismatches } };
  }

  const localCache = readLocalRubricCache();
  const uncachedText = [];
  const uncachedVision = [];

  questions.forEach((q) => {
    const qId = String(q?.id || q?.key || '').trim();
    if (!qId || !q?.question) return;
    const itemKey = buildItemCacheKey(cleanSubj, q);
    const hit = localCache[itemKey];

    if (hit && VALID_COGNITIVE_LEVELS.includes(hit.levelId)) {
      const qualityFlag = verifyTeacherKeyAgainstAi(q, hit.aiAnswer, hit.aiConfidence);
      if (qualityFlag === 'key_mismatch') keyMismatches += 1;
      evaluatedMap.set(qId, {
        ...hit,
        rubricLevel: hit.levelId,
        aiSuggestedAnswer: hit.aiAnswer,
        qualityFlag,
        diagnosticWeight: LEVEL_DIAGNOSTIC_WEIGHTS[hit.levelId] || 1.5,
        evalSource: 'ai_rubric',
      });
      cachedHits += 1;
      return;
    }

    const hasInlineImg = typeof q.image === 'string' && q.image.startsWith('data:image/');
    if (hasInlineImg) uncachedVision.push({ qId, q, itemKey });
    else uncachedText.push({ qId, q, itemKey });
  });

  if (!uncachedText.length && !uncachedVision.length) {
    return { evaluatedMap, stats: { cachedHits, aiEvaluated, keyMismatches } };
  }

  const topicGuideStr = await resolveTopicCatalogString(cleanSubj);
  const batches = [];

  // Đóng gói các lô văn bản dưới ngưỡng 18 câu & 22KB ký tự
  let currentBatch = [];
  let currentChars = 0;
  uncachedText.forEach((entry) => {
    const estLen = (entry.q?.question?.length || 0) + 260;
    if (
      currentBatch.length >= TEXT_BATCH_MAX_ITEMS
      || (currentBatch.length > 0 && currentChars + estLen > TEXT_BATCH_MAX_CHARS)
    ) {
      batches.push({ items: currentBatch, vision: false });
      currentBatch = [];
      currentChars = 0;
    }
    currentBatch.push(entry);
    currentChars += estLen;
  });
  if (currentBatch.length) batches.push({ items: currentBatch, vision: false });

  // Đóng gói riêng các lô có ảnh đính kèm (kiểm soát đồng thời <= 2 câu/lô và tổng dung lượng <= 380KB)
  let currentVisionBatch = [];
  let currentVisionChars = 0;
  uncachedVision.forEach((entry) => {
    const estVisionLen = (entry.q?.image?.length || 0) + (entry.q?.question?.length || 0) + 512;
    if (
      currentVisionBatch.length >= VISION_BATCH_MAX_ITEMS
      || (currentVisionBatch.length > 0 && currentVisionChars + estVisionLen > VISION_BATCH_MAX_CHARS)
    ) {
      batches.push({ items: currentVisionBatch, vision: true });
      currentVisionBatch = [];
      currentVisionChars = 0;
    }
    currentVisionBatch.push(entry);
    currentVisionChars += estVisionLen;
  });
  if (currentVisionBatch.length) batches.push({ items: currentVisionBatch, vision: true });

  for (let bIdx = 0; bIdx < batches.length; bIdx += 1) {
    if (bIdx > 0) await sleep(INTER_BATCH_DELAY_MS);
    const { items, vision } = batches[bIdx];
    const batchRes = await evaluateSingleBatch(items, cleanSubj, topicGuideStr, vision);

    batchRes.forEach((resItem, localIdx) => {
      const target = items[localIdx];
      if (!target) return;
      const qualityFlag = verifyTeacherKeyAgainstAi(target.q, resItem.aiAnswer, resItem.aiConfidence);
      if (qualityFlag === 'key_mismatch') keyMismatches += 1;

      const enriched = {
        ...resItem,
        rubricLevel: resItem.levelId,
        aiSuggestedAnswer: resItem.aiAnswer,
        qualityFlag,
        diagnosticWeight: LEVEL_DIAGNOSTIC_WEIGHTS[resItem.levelId] || 1.5,
        evalSource: 'ai_rubric',
      };
      evaluatedMap.set(target.qId, enriched);
      localCache[target.itemKey] = { ...resItem, t: Date.now() };
      aiEvaluated += 1;
    });
  }

  writeLocalRubricCache(localCache);
  return { evaluatedMap, stats: { cachedHits, aiEvaluated, keyMismatches } };
}

/**
 * Wrapper On-Demand Rubric & Key-Check cho màn hình xem trước Đề riêng GV (`teacher-lms-view.js`).
 * Hỗ trợ cả các câu hỏi mới bóc tách chưa có `id`/`key` và trả về kết quả chuẩn hóa theo chỉ số câu.
 * @param {Array<Object>} questions
 * @param {string} [subjectId='toan']
 * @returns {Promise<{results: Array<Object|null>, evaluatedMap: Map<string, Object>, stats: {cachedHits: number, aiEvaluated: number, keyMismatches: number}}>}
 */
export async function evaluateQuestionsWithRubric(questions = [], subjectId = 'toan') {
  if (!Array.isArray(questions) || !questions.length) {
    return {
      results: [],
      evaluatedMap: new Map(),
      stats: { cachedHits: 0, aiEvaluated: 0, keyMismatches: 0 },
    };
  }
  const keyed = questions.map((q, idx) => {
    const existingId = String(q?.id || q?.key || '').trim();
    return existingId ? { q, qId: existingId } : { q: { ...q, id: `__audit_${idx}` }, qId: `__audit_${idx}` };
  });
  const { evaluatedMap, stats } = await evaluateQuestionsBatchWithRubric(
    keyed.map((x) => x.q),
    subjectId
  );
  const results = keyed.map(({ qId }) => {
    const item = evaluatedMap.get(qId);
    if (!item) return null;
    return {
      rubricLevel: item.rubricLevel || item.levelId || 'TH',
      aiSuggestedAnswer: item.aiSuggestedAnswer !== undefined ? item.aiSuggestedAnswer : item.aiAnswer,
      qualityFlag: item.qualityFlag || 'unverified',
      microTrace: item.microTrace || '',
      levelId: item.levelId || 'TH',
      topicId: item.topicId || '',
      aiConfidence: item.aiConfidence ?? 0,
    };
  });
  return { results, evaluatedMap, stats };
}

/**
 * Bung nháp nén `microTrace` thành lời giải chi tiết sư phạm chuẩn KaTeX (2-4 dòng súc tích).
 * Chỉ gọi khi câu hỏi tinh hoa chuẩn bị thăng hạng Kho chung hoặc cần lời giải gốc chuẩn hóa,
 * có lưu cache dùng chung trên Cloudflare KV (`explain:${qId}:canonical`).
 * @param {Object} q
 * @returns {Promise<string>}
 */
export async function synthesizeCanonicalExplanationFromTrace(q) {
  if (!q || !q.question) return '';
  const existing = String(q.explanation || '').trim();
  if (existing.length >= 12) return existing;

  const qKey = String(q.id || q.key || 'q').replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 80);
  const kvKey = `explain:${qKey}:canonical`;

  let ansDisplay = '';
  if (q.type === 'mcq' && Array.isArray(q.options) && Number.isInteger(q.answer)) {
    const opt = q.options[q.answer];
    ansDisplay = opt ? (typeof opt === 'string' ? opt : opt.text || '') : `Phương án ${q.answer + 1}`;
  } else if (q.type === 'truefalse' && Array.isArray(q.statements)) {
    ansDisplay = q.statements.map((s) => `${s.id}:${s.answer ? 'Đúng' : 'Sai'}`).join(', ');
  } else if (q.answer !== undefined) {
    ansDisplay = Array.isArray(q.answer) ? q.answer.join(' hoặc ') : String(q.answer);
  }

  const prompt = [
    'Viết lời giải chi tiết ngắn gọn (2-4 câu, công thức đặt trong $...$, KHÔNG dùng thẻ HTML) cho câu hỏi sau:',
    `Đề bài: ${String(q.question).slice(0, 700)}`,
    `Đáp án đúng: ${ansDisplay}`,
    ...(q.microTrace ? [`Các bước biến đổi cốt lõi (bám sát): ${q.microTrace}`] : []),
  ].join('\n');

  const out = await invokeGeminiSingleKeyWithRetry(
    'explain-question',
    { contents: [{ role: 'user', parts: [{ text: prompt }] }] },
    kvKey
  );
  return out ? out.replace(/<\/?[a-zA-Z][^<>]*>/g, '').trim() : '';
}

