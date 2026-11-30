/* ==========================================================================
   js/services/exam-ingest.service.js
   Công cụ Giáo viên Tự Đưa Đề Riêng Lên Web (Teacher Custom Exam Ingestion):
   1. Phân tích cú pháp đề thi từ văn bản Word / Google Docs (Regex chuẩn 3 phần:
      Phần I MCQ, Phần II Đúng/Sai 4 ý a-b-c-d, Phần III Trả lời ngắn) hoặc gọi
      Gemini AI Parser (Lazy Loading qua Cloudflare Worker / API Key).
   2. Tự động gán nhãn Chuyên đề (`topicId`), Mức độ (`NB`/`TH`/`VD`/`VDC`),
      và Vi kỹ năng đồ thị tri thức (`skill`) + làm sạch thẻ HTML chống XSS.
   3. Lưu trọn 1 đề riêng vào ĐÚNG 1 document `teacher_exams/{examId}` (tiết kiệm
      tuyệt đối lượt đọc Firestore), cấp ID bất biến `T{mã_GV}-{MÔN}-{CĐ}-{MỨC}-{6_SỐ}`,
      đồng thời phát hành thành Đề Online 6 số và (nếu giáo viên bật cho phép)
      đẩy ứng viên sang kho thu nhận có chọn lọc (`candidate_questions`).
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
  where,
  serverTimestamp,
} from '../core/firebase.js';
import { getState } from '../core/state.js';
import { getTaxonomySync, loadTopics } from './data.service.js';
import { getSavedAiProxyUrl } from './knowledge-graph.service.js';
import { getSavedGeminiKey } from './ai-diagnostic.service.js';

const LOCAL_TEACHER_EXAMS_KEY = 'thkc_teacher_custom_exams_v1';

const SUBJECT_CODES = Object.freeze({
  toan: 'TOAN',
  vatly: 'VATLY',
  tinhoc: 'TINHOC',
  tienganh: 'TIENGANH',
});

/** Luật từ khóa gợi ý nhanh `topicId` + `skill` khi nhập đề offline không cần AI */
const AUTO_TAG_RULES = Object.freeze({
  toan: [
    { topicId: 'NHTP', skill: 'tp_thetich', rx: /khối tròn xoay|thể tích.*tích phân|quay quanh trục/i },
    { topicId: 'NHTP', skill: 'tp_chuyendong', rx: /vận tốc|gia tốc|quãng đường.*t\(s\)|chuyển động.*tích phân/i },
    { topicId: 'NHTP', skill: 'tp_dientich', rx: /nguyên hàm|tích phân|\\int|hình phẳng giới hạn/i },
    { topicId: 'XSDK', skill: 'xs_bayes', rx: /xác suất có điều kiện|bayes|công thức xác suất toàn phần|bernoulli/i },
    { topicId: 'XSCD', skill: 'xs_trochoi_congnhan', rx: /xác suất|biến cố|xúc xắc|rút ngẫu nhiên/i },
    { topicId: 'DEM', skill: 'xs_dem_tuduy', rx: /quy tắc đếm|hoán vị|chỉnh hợp|tổ hợp|xếp chỗ|chia kẹo/i },
    { topicId: 'HHTD', skill: 'oxyz_pt', rx: /oxyz|mặt cầu\s*\([sS]\)|phương trình mặt phẳng|vectơ pháp tuyến|vectơ chỉ phương|tọa độ điểm/i },
    { topicId: 'HHTD', skill: 'hkg_conic', rx: /elip|hypebol|parabol|\boxy\b/i },
    { topicId: 'HHKG', skill: 'hkg_goc_kc', rx: /góc nhị diện|khoảng cách từ.*đến mặt phẳng|hai đường thẳng chéo nhau/i },
    { topicId: 'HHKG', skill: 'hkg_thetich', rx: /hình chóp|lăng trụ|khối đa diện|khối nón|khối trụ|khối cầu/i },
    { topicId: 'UDTH', skill: 'tc_quyhoach_he', rx: /quy hoạch tuyến tính|miền nghiệm|hệ bất phương trình|đồ thị euler/i },
    { topicId: 'DSTC', skill: 'tc_dothi_dayso', rx: /cấp số cộng|cấp số nhân|dãy số|lãi suất|vay vốn|tài chính/i },
    { topicId: 'HSDH', skill: 'hs_bac123', rx: /đạo hàm|đồng biến|nghịch biến|cực trị|tiệm cận|đồ thị hàm số/i },
  ],
  vatly: [
    { topicId: 'HATNHAN', skill: null, rx: /hạt nhân|phóng xạ|phân hạch|nhiệt hạch|chu kì bán rã|proton|neutron|amu/i },
    { topicId: 'TUTRUONG', skill: null, rx: /từ trường|cảm ứng từ|từ thông|lực từ|xoay chiều|cuộn dây|nam châm|tesla/i },
    { topicId: 'KHI', skill: null, rx: /khí lí tưởng|đẳng nhiệt|đẳng áp|đẳng tích|áp suất|mol khí|xilanh|pittông/i },
    { topicId: 'NHIET', skill: null, rx: /nhiệt lượng|nội năng|nhiệt dung|nóng chảy|hóa hơi|celsius|kelvin/i },
  ],
  tinhoc: [
    { topicId: 'LAPTRINH', skill: null, rx: /python|def |while |for |thuật toán|mã giả|độ phức tạp|danh sách/i },
    { topicId: 'CSDL', skill: null, rx: /sql|select |khóa chính|khóa ngoài|cơ sở dữ liệu|csdl|bảng dữ liệu/i },
    { topicId: 'WEB', skill: null, rx: /html|css|thẻ <|trang web|biểu mẫu|font-|hyperlink|selector/i },
    { topicId: 'MANG', skill: null, rx: /mạng|ip\b|tcp|router|switch|modem|access point|wifi|giao thức|tường lửa/i },
    { topicId: 'DAODUC', skill: null, rx: /bản quyền|sở hữu trí tuệ|văn hóa mạng|ứng xử|tin giả|lừa đảo/i },
    { topicId: 'HUONGNGHIEP', skill: null, rx: /nghề|kiểm thử|quản trị mạng|lập trình viên|hướng nghiệp/i },
    { topicId: 'AI', skill: null, rx: /trí tuệ nhân tạo|\bai\b|học máy|chatbot|nhận dạng|trợ lí ảo/i },
  ],
  tienganh: [
    { topicId: 'DOCDIEN', skill: null, rx: /read the following passage/i },
    { topicId: 'NGUPHAP', skill: null, rx: /the more|the higher|since |recently|yesterday|while |first time/i },
    { topicId: 'TUVUNG', skill: null, rx: /.{1,}/i },
  ],
});

/**
 * Làm sạch chuỗi để tuân thủ Quy tắc #4 (Chống XSS, bỏ thẻ HTML, đổi `\(...\)` sang `$...$`).
 * @param {string} raw
 * @returns {string}
 */
export function sanitizeQuestionText(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$$$1$$')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$$$$$1$$$$')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Tự động gợi ý `{ topicId, levelId, skill }` cho 1 câu hỏi thô dựa trên môn học & nội dung.
 * @param {string} subjectId
 * @param {Object} qRaw
 * @returns {{topicId: string, levelId: 'NB'|'TH'|'VD'|'VDC', skill: string|null}}
 */
export function suggestQuestionTags(subjectId, qRaw) {
  const subj = SUBJECT_CODES[subjectId] ? subjectId : 'toan';
  const rules = AUTO_TAG_RULES[subj] || AUTO_TAG_RULES.toan;
  const text = `${qRaw?.question || ''} ${qRaw?.explanation || ''}`;

  let topicId = qRaw?.topicId || '';
  let skill = qRaw?.skill || null;

  if (!topicId) {
    for (const r of rules) {
      if (r.rx.test(text)) {
        topicId = r.topicId;
        if (!skill && r.skill) skill = r.skill;
        break;
      }
    }
  }
  if (!topicId) {
    const tax = getTaxonomySync();
    const firstTopic = tax?.subjects?.find((s) => s.id === subj)?.topics?.[0]?.id;
    topicId = firstTopic || (subj === 'toan' ? 'HSDH' : subj === 'vatly' ? 'NHIET' : subj === 'tinhoc' ? 'AI' : 'NGUPHAP');
  }

  let levelId = qRaw?.levelId;
  if (!['NB', 'TH', 'VD', 'VDC'].includes(levelId)) {
    const part = Number(qRaw?.part) || 1;
    const len = text.length;
    const hardMath = /\\int|cực trị|nhỏ nhất|lớn nhất|khoảng cách|xác suất có điều kiện|bayes|quy hoạch/i.test(text);
    if (part === 3) levelId = hardMath || len > 260 ? 'VDC' : 'VD';
    else if (part === 2) levelId = hardMath ? 'VD' : 'TH';
    else if (hardMath || len > 230) levelId = 'VD';
    else if (len > 120) levelId = 'TH';
    else levelId = 'NB';
  }

  return { topicId, levelId, skill };
}

/**
 * Sinh mã giáo viên ngắn gọn 4 ký tự từ UID để gắn vào tiền tố ID câu hỏi (`TGVxxxx-...`).
 * @param {string} uid
 */
export function buildTeacherShortCode(uid) {
  const clean = String(uid || 'GV01').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `TGV${clean.slice(0, 4).padEnd(4, '0')}`;
}

/**
 * Bộ phân tích văn bản đề thi từ Word / Google Docs (Offline Regex Parser — không tốn quota API):
 * Nhận diện chuẩn định dạng giáo viên Việt Nam thường soạn:
 * - Câu hỏi bắt đầu bằng `Câu 1:` / `Câu 1.` / `Question 1:`
 * - Đáp án MCQ: `A. ... B. ... C. ... D. ...` (đánh dấu đúng bằng `*A.` hoặc dòng `Đáp án: B`)
 * - Đúng/Sai 4 ý: `a) ... [Đúng/Sai]` hoặc dòng `Đáp án: Đ-S-Đ-S` / `a-Đ, b-S, c-Đ, d-S`
 * - Trả lời ngắn: dòng `Đáp án: 12,5` (khi không có A/B/C/D và a/b/c/d)
 * - Lời giải: dòng bắt đầu bằng `Lời giải:` hoặc `Giải thích:` hoặc `HD:`
 * @param {string} rawText
 * @param {string} [subjectId='toan']
 * @returns {Array<Object>}
 */
export function parseWordTextToQuestions(rawText, subjectId = 'toan') {
  const cleaned = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  // Tách các khối theo dòng bắt đầu bằng "Câu <số>" hoặc "Question <số>"
  const lines = cleaned.split('\n');
  const blocks = [];
  let current = [];
  let currentPartHint = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^phần\s*(i|1)\b/i.test(trimmed)) { currentPartHint = 1; continue; }
    if (/^phần\s*(ii|2)\b/i.test(trimmed)) { currentPartHint = 2; continue; }
    if (/^phần\s*(iii|3)\b/i.test(trimmed)) { currentPartHint = 3; continue; }

    if (/^(?:câu|question)\s*\d+\s*[.:)\-]/i.test(trimmed)) {
      if (current.length) blocks.push({ lines: current, partHint: currentPartHint });
      current = [trimmed.replace(/^(?:câu|question)\s*\d+\s*[.:)\-]\s*/i, '')];
    } else if (current.length) {
      current.push(line);
    }
  }
  if (current.length) blocks.push({ lines: current, partHint: currentPartHint });

  const parsedQuestions = [];

  blocks.forEach((blk) => {
    const blockText = blk.lines.join('\n').trim();
    if (!blockText) return;

    // Tách phần Lời giải (nếu có)
    let mainBody = blockText;
    let explanation = '';
    const explMatch = /\n\s*(?:lời giải|giải thích|hướng dẫn|hd)\s*[:\-]\s*([\s\S]*)$/i.exec(blockText);
    if (explMatch) {
      explanation = sanitizeQuestionText(explMatch[1]);
      mainBody = blockText.slice(0, explMatch.index).trim();
    }

    // Tách dòng Đáp án tường minh (nếu có): "Đáp án: B" | "Đáp án: Đ S Đ S" | "Đáp án: 1,5"
    let explicitAnsRaw = '';
    const ansLineMatch = /\n\s*(?:đáp án|đ\/a|answer|key)\s*[:=]\s*([^\n]+)$/i.exec(mainBody);
    if (ansLineMatch) {
      explicitAnsRaw = ansLineMatch[1].trim();
      mainBody = mainBody.slice(0, ansLineMatch.index).trim();
    }

    // Kiểm tra xem có phải Phần II (4 mệnh đề chữ thường a), b), c), d))
    const tfRegex = /(?:^|\n)\s*(\*?)([a-d])\s*\)\s*([\s\S]*?)(?=(?:\n\s*\*?[a-d]\s*\)\s)|$)/g;
    const tfMatches = [...mainBody.matchAll(tfRegex)];
    if (tfMatches.length >= 2 && (blk.partHint === 2 || tfMatches.length >= 4 || !/(?:^|\n)\s*\*?[A-D]\s*[.)]/.test(mainBody))) {
      const firstIdx = tfMatches[0].index ?? 0;
      const stem = sanitizeQuestionText(mainBody.slice(0, firstIdx));
      const ansTokens = explicitAnsRaw
        ? explicitAnsRaw.toLowerCase().split(/[\s,;|\-/]+/).filter(Boolean)
        : [];

      const statements = tfMatches.slice(0, 4).map((m, idx) => {
        const starred = m[1] === '*';
        const sId = m[2].toLowerCase();
        let sText = m[3].trim();
        let sAns = starred ? true : null;

        // Hậu tố [Đúng] / (Sai) ngay cuối mệnh đề
        const inlineTag = /\s*[\[(]\s*(đúng|dung|đ|true|sai|s|false)\s*[\])]\s*$/i.exec(sText);
        if (inlineTag) {
          const tok = inlineTag[1].toLowerCase();
          sAns = tok === 'đúng' || tok === 'dung' || tok === 'đ' || tok === 'true';
          sText = sText.slice(0, inlineTag.index).trim();
        } else if (ansTokens[idx]) {
          const tok = ansTokens[idx].replace(/^[a-d][:=.-]?/, '');
          if (['đ', 'đúng', 'dung', 'd', 'true', 't', '1'].includes(tok)) sAns = true;
          else if (['s', 'sai', 'false', 'f', '0'].includes(tok)) sAns = false;
        }
        if (sAns === null) sAns = false;

        return {
          id: sId,
          text: sanitizeQuestionText(sText),
          answer: sAns,
        };
      });

      const qObj = {
        part: 2,
        type: 'truefalse',
        question: stem || 'Xét tính đúng sai của các mệnh đề sau:',
        statements,
        answer: statements.map((s) => s.answer),
        explanation,
      };
      parsedQuestions.push({ ...qObj, ...suggestQuestionTags(subjectId, qObj) });
      return;
    }

    // Kiểm tra xem có phải Phần I (MCQ: A. B. C. D. trên từng dòng hoặc cùng dòng)
    const mcqRegex = /(?:^|\n|\s{2,})(\*?)([A-D])\s*[.)]\s*([\s\S]*?)(?=(?:\n\s*\*?[A-D]\s*[.)]\s|\s{2,}\*?[A-D]\s*[.)]\s)|$)/g;
    const mcqMatches = [...mainBody.matchAll(mcqRegex)];
    if (mcqMatches.length >= 2) {
      const firstIdx = mcqMatches[0].index ?? 0;
      const stem = sanitizeQuestionText(mainBody.slice(0, firstIdx));
      let correctIdx = 0;
      if (/^[A-Da-d]$/.test(explicitAnsRaw)) {
        correctIdx = explicitAnsRaw.toUpperCase().charCodeAt(0) - 65;
      }

      const options = mcqMatches.slice(0, 4).map((m, idx) => {
        if (m[1] === '*') correctIdx = idx;
        const optText = sanitizeQuestionText(m[3]);
        const lockOrder = /cả\s+[a-d]|tất cả đều/i.test(optText);
        return { text: optText, shuffle: !lockOrder };
      });

      if (correctIdx < 0 || correctIdx >= options.length) correctIdx = 0;
      const qObj = {
        part: 1,
        type: 'mcq',
        question: stem,
        options,
        answer: correctIdx,
        explanation,
      };
      if (qObj.question) {
        parsedQuestions.push({ ...qObj, ...suggestQuestionTags(subjectId, qObj) });
      }
      return;
    }

    // Mặc định Phần III: Trả lời ngắn
    const rawAnsStr = explicitAnsRaw || '0';
    const ansVariants = new Set(
      rawAnsStr
        .split(/[;|/]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    );
    [...ansVariants].forEach((val) => {
      if (val.includes(',')) ansVariants.add(val.replace(',', '.'));
      if (val.includes('.')) ansVariants.add(val.replace('.', ','));
    });

    const qObj = {
      part: 3,
      type: 'short',
      question: sanitizeQuestionText(mainBody),
      options: [],
      answer: [...ansVariants],
      explanation,
    };
    if (qObj.question) {
      parsedQuestions.push({ ...qObj, ...suggestQuestionTags(subjectId, qObj) });
    }
  });

  return parsedQuestions;
}

/**
 * Dùng Gemini 2.5 Flash (qua Cloudflare Worker Proxy hoặc API Key) để bóc tách văn bản đề thô
 * thành mảng câu hỏi chuẩn Schema Phần 1, 2, 3 + tự động gán `topicId` và `levelId`.
 * @param {string} rawText
 * @param {string} [subjectId='toan']
 * @returns {Promise<Array<Object>>}
 */
export async function parseExamTextWithGemini(rawText, subjectId = 'toan') {
  const proxyUrl = getSavedAiProxyUrl();
  const directKey = getSavedGeminiKey();
  if (!proxyUrl && !directKey) {
    throw new Error('Chưa cấu hình URL Cloudflare Proxy hoặc Gemini API Key (có thể dùng nút Phân tích Nhanh Offline ngay bên cạnh).');
  }

  const topics = await loadTopics(subjectId);
  const topicGuide = topics.map((t) => `${t.id}: ${t.name}`).join('; ');

  const prompt = [
    `Bạn là bộ chuyển đổi đề thi chuẩn Bộ GD&ĐT Việt Nam cho môn "${subjectId}".`,
    `Danh sách mã chuyên đề hợp lệ (topicId): ${topicGuide || 'CHUNG'}.`,
    'Hãy trích xuất văn bản đề dưới đây thành mảng JSON các câu hỏi. TUYỆT ĐỐI KHÔNG dùng thẻ HTML (<br>, <b>, <sup>); công thức toán đặt trong $...$ hoặc $$...$$.',
    'Mỗi phần tử tuân thủ đúng 1 trong 3 dạng:',
    '1) MCQ: {"part":1,"type":"mcq","topicId":"...","levelId":"NB|TH|VD|VDC","question":"...","options":[{"text":"...","shuffle":true},...],"answer":0,"explanation":"..."} (answer là số 0..3).',
    '2) Đúng/Sai: {"part":2,"type":"truefalse","topicId":"...","levelId":"TH|VD","question":"...","statements":[{"id":"a","text":"...","answer":true},{"id":"b",...},{"id":"c",...},{"id":"d",...}],"explanation":"..."}.',
    '3) Trả lời ngắn: {"part":3,"type":"short","topicId":"...","levelId":"VD|VDC","question":"...","answer":["1,5","1.5"],"explanation":"..."}.',
    'Chỉ trả về JSON thuần dạng {"questions":[...]}. Văn bản đề:',
    String(rawText || '').slice(0, 18000),
  ].join('\n');

  const geminiPayload = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.15,
      responseMimeType: 'application/json',
    },
  };

  let res;
  if (proxyUrl) {
    res = await fetch(proxyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'parse-exam',
        model: 'gemini-2.5-flash',
        payload: geminiPayload,
      }),
    });
  } else {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(directKey)}`;
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(geminiPayload),
    });
  }

  if (!res.ok) throw new Error(`Gemini trả về HTTP ${res.status}`);
  const data = await res.json();
  const textOut = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  const parsed = JSON.parse(textOut);
  const rawList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.questions) ? parsed.questions : []);

  return rawList.map((q) => {
    const cleanQ = {
      ...q,
      question: sanitizeQuestionText(q.question || ''),
      explanation: sanitizeQuestionText(q.explanation || ''),
    };
    if (Array.isArray(cleanQ.options)) {
      cleanQ.options = cleanQ.options.map((o) => ({
        text: sanitizeQuestionText(typeof o === 'string' ? o : o?.text || ''),
        shuffle: o?.shuffle !== false,
      }));
    }
    if (Array.isArray(cleanQ.statements)) {
      cleanQ.statements = cleanQ.statements.map((s, idx) => ({
        id: s.id || ['a', 'b', 'c', 'd'][idx] || `s${idx + 1}`,
        text: sanitizeQuestionText(s.text || ''),
        answer: Boolean(s.answer),
      }));
      cleanQ.answer = cleanQ.statements.map((s) => s.answer);
    }
    return { ...cleanQ, ...suggestQuestionTags(subjectId, cleanQ) };
  }).filter((q) => q.question);
}

function readLocalTeacherExams() {
  try {
    const raw = localStorage.getItem(LOCAL_TEACHER_EXAMS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeLocalTeacherExams(list) {
  try {
    localStorage.setItem(LOCAL_TEACHER_EXAMS_KEY, JSON.stringify(list));
  } catch { /* ignore */ }
}

/**
 * Lưu Đề Riêng Giáo Viên thành ĐÚNG 1 document nguyên khối `teacher_exams/{examId}` (1 lượt đọc khi mở đề)
 * và cấp ID bất biến `T{mã_GV}-{MÔN}-{CHUYÊN_ĐỀ}-{MỨC}-{6_SỐ}` cho từng câu.
 * @param {Object} params
 * @param {string} params.title
 * @param {string} params.subjectId
 * @param {number} [params.durationMin=45]
 * @param {string|null} [params.classId=null]
 * @param {boolean} [params.requireApproval=true]
 * @param {boolean} [params.allowSelectiveHarvest=true]  Cho phép hệ thống chọn lọc câu tốt vào kho chung
 * @param {Array<Object>} params.questions
 * @returns {Promise<{teacherExamDoc: Object, preparedQuestions: Array<Object>}>}
 */
export async function saveTeacherCustomExam({
  title,
  subjectId = 'toan',
  durationMin = 45,
  classId = null,
  requireApproval = true,
  allowSelectiveHarvest = true,
  questions = [],
}) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập để lưu đề riêng.');
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Vui lòng nhập tên đề thi.');
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error('Đề thi cần có ít nhất 1 câu hỏi hợp lệ.');
  }

  const teacherPrefix = buildTeacherShortCode(user.uid);
  const subjCode = SUBJECT_CODES[subjectId] || subjectId.toUpperCase();
  const baseTimeSeq = Date.now() % 900000;

  const preparedQuestions = questions.map((q, idx) => {
    const tags = suggestQuestionTags(subjectId, q);
    const seq = String(baseTimeSeq + idx + 1).padStart(6, '0');
    const qId = q.id && /^T[A-Z0-9]+-[A-Z]+-[A-Z]+-[A-Z]+-\d+$/.test(q.id)
      ? q.id
      : `${teacherPrefix}-${subjCode}-${tags.topicId}-${tags.levelId}-${seq}`;

    return {
      ...q,
      id: qId,
      key: qId,
      subjectId,
      topicId: tags.topicId,
      levelId: tags.levelId,
      skill: tags.skill,
      question: sanitizeQuestionText(q.question || ''),
      explanation: sanitizeQuestionText(q.explanation || ''),
      contributorUid: user.uid,
      contributorName: user.displayName || (user.email ? user.email.split('@')[0] : 'Giáo viên'),
    };
  });

  const code = String(Math.floor(100000 + Math.random() * 900000));
  const examId = `texam_${code}_${Date.now().toString(36)}`;
  const now = Date.now();

  const teacherExamDoc = {
    id: examId,
    code,
    isCustomTeacherExam: true,
    title: cleanTitle,
    subjectId,
    durationMin: Math.max(5, Number(durationMin) || 45),
    classId: classId || null,
    requireApproval: Boolean(requireApproval),
    allowSelectiveHarvest: Boolean(allowSelectiveHarvest),
    teacherId: user.uid,
    teacherName: user.displayName || (user.email ? user.email.split('@')[0] : 'Giáo viên'),
    questionCount: preparedQuestions.length,
    questionKeys: preparedQuestions.map((q) => q.id),
    questions: preparedQuestions, // Lưu gộp toàn bộ câu hỏi trong 1 document duy nhất -> 1 lượt đọc!
    status: 'open',
    createdAt: now,
  };

  // Lưu cache cục bộ trước để dùng ngay cả khi rớt mạng
  const localList = readLocalTeacherExams();
  localList.unshift(teacherExamDoc);
  writeLocalTeacherExams(localList);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      await setDoc(doc(db, COLLECTIONS.TEACHER_EXAMS, examId), {
        ...teacherExamDoc,
        updatedAt: serverTimestamp(),
      });
      // Đồng bộ luôn bản ghi nhẹ sang `assignments/{examId}` (nhúng kèm `customExamRef`) để học sinh nhập Mã đề 6 số mở thi như mọi đề khác
      await setDoc(doc(db, COLLECTIONS.ASSIGNMENTS, examId), {
        id: examId,
        code,
        isCustomTeacherExam: true,
        customExamRef: examId,
        allowSelectiveHarvest: Boolean(allowSelectiveHarvest),
        title: cleanTitle,
        subjectId,
        classId: classId || null,
        teacherId: user.uid,
        teacherName: teacherExamDoc.teacherName,
        durationMin: teacherExamDoc.durationMin,
        questionKeys: teacherExamDoc.questionKeys,
        questionCount: preparedQuestions.length,
        requireApproval: Boolean(requireApproval),
        status: 'open',
        createdAt: now,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('[exam-ingest] Không ghi được teacher_exams lên Firestore (đã lưu cục bộ):', err);
    }
  }

  return { teacherExamDoc, preparedQuestions };
}

/**
 * Tải trọn bộ câu hỏi của 1 Đề Riêng Giáo Viên chỉ với ĐÚNG 1 lượt đọc Firestore (`teacher_exams/{examId}`).
 * @param {string} examId
 * @returns {Promise<Array<Object>>}
 */
export async function loadCustomTeacherExamQuestions(examId) {
  if (!examId) return [];
  const localHit = readLocalTeacherExams().find((e) => e.id === examId);
  if (localHit && Array.isArray(localHit.questions) && localHit.questions.length) {
    return structuredClone(localHit.questions);
  }

  try {
    const snap = await getDoc(doc(db, COLLECTIONS.TEACHER_EXAMS, examId));
    if (snap.exists() && Array.isArray(snap.data()?.questions)) {
      return structuredClone(snap.data().questions);
    }
  } catch (err) {
    console.warn('[exam-ingest] Không đọc được teacher_exams:', err);
  }
  return [];
}

/**
 * Lấy danh sách các Đề Riêng mà giáo viên hiện tại đã tải lên.
 */
export async function fetchMyCustomTeacherExams() {
  const user = getState('user') || auth.currentUser;
  const local = readLocalTeacherExams().filter((e) => !user?.uid || e.teacherId === user.uid);
  if (!user?.uid || (typeof navigator !== 'undefined' && !navigator.onLine)) return local;

  try {
    const q = query(collection(db, COLLECTIONS.TEACHER_EXAMS), where('teacherId', '==', user.uid));
    const snap = await getDocs(q);
    const byId = new Map();
    local.forEach((item) => byId.set(item.id, item));
    snap.forEach((d) => byId.set(d.id, { id: d.id, ...d.data() }));
    return [...byId.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch {
    return local;
  }
}
