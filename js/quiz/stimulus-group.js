/* ==========================================================================
   js/quiz/stimulus-group.js — Mô hình & Nhận diện Nhóm Dữ Kiện Chung (CH-04)
   Hỗ trợ toàn web cho mọi môn học (Anh, Toán, Lý, Hóa, Sinh, Tin, Sử...):
   - Chuẩn hóa, hydrate/dehydrate và xuất/nhập JSON bảo toàn ngữ liệu chung.
   - Nhận diện tự động 2 dạng ngữ liệu phổ biến:
     (1) Đoạn dữ kiện chung đứng TRƯỚC cụm câu (Anh & Việt).
     (2) Đoạn dữ kiện chung LẶP LẠI ở đầu từng câu liên tiếp (như đề chuẩn DOCX).
   - Không gom nhầm câu đơn có chung câu lệnh hướng dẫn (VD: sắp xếp hội thoại,
     phát âm, trọng âm, chọn đáp án đúng).
   - Gắn cờ `groupNeedsConfirm` khi biên nhóm mơ hồ để giáo viên xác nhận/tách.
   - Cung cấp bộ thao tác GV (gộp, tách nhóm, tách 1 câu, sửa dữ kiện, xác nhận)
     và hàm đóng gói đơn vị nguyên tử cho thuật toán đảo đề / rút câu / in ấn.
   Dev by Thkc
   ========================================================================== */

import { isSafeResourceUrl } from '../core/dom.js';

export const EXAM_JSON_SCHEMA_VERSION = 2;

/* --------------------------------------------------------------------------
   1. Chuẩn hóa văn bản & đối tượng stimulus an toàn XSS
   -------------------------------------------------------------------------- */

function sanitizeTextKeepingMath(raw) {
  if (typeof raw !== 'string') return '';
  const mathPlaceholders = [];
  const stash = (m) => {
    const idx = mathPlaceholders.length;
    mathPlaceholders.push(m);
    return `\u0000MATH_${idx}\u0000`;
  };
  let text = raw
    .replace(/\r\n/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$$$1$$')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$$$$$1$$$$')
    .replace(/\$\$[\s\S]*?\$\$/g, stash)
    .replace(/\$[^$\n]+?\$/g, stash)
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*?)?\/?>/g, '');

  text = text.replace(/\u0000MATH_(\d+)\u0000/g, (_, idx) => mathPlaceholders[Number(idx)] || '');
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

function sanitizeStimulusImage(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return null;
  return isSafeResourceUrl(s, { allowDataImage: true }) ? s : null;
}

/**
 * Chuẩn hóa đối tượng dữ kiện chung (`stimulus`).
 * @param {any} raw
 * @returns {{ title: string, instruction: string, content: string, image: string|null } | null}
 */
export function sanitizeStimulus(raw) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const content = sanitizeTextKeepingMath(raw);
    return content ? { title: '', instruction: '', content, image: null } : null;
  }
  if (typeof raw !== 'object') return null;
  const title = sanitizeTextKeepingMath(String(raw.title || '')).slice(0, 200);
  const instruction = sanitizeTextKeepingMath(String(raw.instruction || ''));
  const content = sanitizeTextKeepingMath(String(raw.content ?? raw.text ?? raw.passage ?? ''));
  const image = sanitizeStimulusImage(raw.image);
  if (!title && !instruction && !content && !image) return null;
  return { title, instruction, content, image };
}

/**
 * Kiểm tra câu hỏi có dữ kiện chung hợp lệ không.
 * @param {any} q
 * @returns {boolean}
 */
export function hasValidStimulus(q) {
  const st = q?.stimulus;
  if (!st || typeof st !== 'object') return false;
  return Boolean(
    (typeof st.content === 'string' && st.content.trim()) ||
    (typeof st.instruction === 'string' && st.instruction.trim()) ||
    (typeof st.title === 'string' && st.title.trim()) ||
    (typeof st.image === 'string' && st.image.trim())
  );
}

/**
 * Chuẩn hóa các trường nhóm dữ kiện chung trên 1 câu hỏi (không làm hỏng câu đơn cũ).
 * @param {Object} q
 * @returns {Object}
 */
export function normalizeQuestionGroupFields(q) {
  if (!q || typeof q !== 'object') return q;
  const copy = { ...q };
  const rawStimulus = copy.stimulus ?? copy.sharedStimulus ?? copy.passage ?? copy.sharedContext ?? null;
  const stimulus = sanitizeStimulus(rawStimulus);
  const rawGroupId = String(copy.groupId || '').trim();

  if (stimulus || rawGroupId) {
    copy.groupId = rawGroupId || `grp_auto_${String(copy.id || copy.key || '1').slice(-8)}`;
    if (stimulus) copy.stimulus = stimulus;
    else delete copy.stimulus;

    const orderNum = Number(copy.groupOrder);
    if (Number.isInteger(orderNum) && orderNum > 0) copy.groupOrder = orderNum;
    else delete copy.groupOrder;

    const sizeNum = Number(copy.groupSize);
    if (Number.isInteger(sizeNum) && sizeNum > 0) copy.groupSize = sizeNum;
    else delete copy.groupSize;

    const refNum = Number(copy.groupRefNum);
    if (Number.isInteger(refNum) && refNum > 0) copy.groupRefNum = refNum;
    else delete copy.groupRefNum;

    const refStart = Number(copy.groupRefStart);
    const refEnd = Number(copy.groupRefEnd);
    if (Number.isInteger(refStart) && refStart > 0) copy.groupRefStart = refStart;
    else delete copy.groupRefStart;
    if (Number.isInteger(refEnd) && refEnd > 0) copy.groupRefEnd = refEnd;
    else delete copy.groupRefEnd;

    if (copy.groupNeedsConfirm) {
      copy.groupNeedsConfirm = true;
      copy.groupConfirmReason = String(copy.groupConfirmReason || 'Nhóm nhận diện tự động có dấu hiệu mơ hồ — vui lòng kiểm tra và xác nhận.').trim();
    } else {
      delete copy.groupNeedsConfirm;
      delete copy.groupConfirmReason;
    }
  } else {
    delete copy.groupId;
    delete copy.groupOrder;
    delete copy.groupSize;
    delete copy.groupRefNum;
    delete copy.groupRefStart;
    delete copy.groupRefEnd;
    delete copy.groupNeedsConfirm;
    delete copy.groupConfirmReason;
    delete copy.stimulus;
  }
  delete copy.sharedStimulus;
  delete copy.passage;
  delete copy.sharedContext;
  return copy;
}

/* --------------------------------------------------------------------------
   2. Hydrate / Dehydrate & Xuất / Nhập JSON bảo toàn
   -------------------------------------------------------------------------- */

/**
 * Rút từ điển `stimuli` theo `groupId` từ danh sách câu hỏi.
 * @param {Array<Object>} questions
 * @returns {Record<string, { id: string, title: string, instruction: string, content: string, image: string|null, refStart: number|null, refEnd: number|null, needsConfirm: boolean, confirmReason: string }>}
 */
export function extractStimuliDictionary(questions = []) {
  const dict = {};
  for (const q of Array.isArray(questions) ? questions : []) {
    const gid = String(q?.groupId || '').trim();
    if (!gid) continue;
    const st = sanitizeStimulus(q?.stimulus);
    if (!st && !dict[gid]) continue;
    if (!dict[gid]) {
      dict[gid] = {
        id: gid,
        title: st?.title || '',
        instruction: st?.instruction || '',
        content: st?.content || '',
        image: st?.image || null,
        refStart: Number.isInteger(Number(q.groupRefStart)) && Number(q.groupRefStart) > 0 ? Number(q.groupRefStart) : null,
        refEnd: Number.isInteger(Number(q.groupRefEnd)) && Number(q.groupRefEnd) > 0 ? Number(q.groupRefEnd) : null,
        needsConfirm: Boolean(q.groupNeedsConfirm),
        confirmReason: String(q.groupConfirmReason || ''),
      };
    } else if (st) {
      if (!dict[gid].image && st.image) dict[gid].image = st.image;
      if (!dict[gid].content && st.content) dict[gid].content = st.content;
      if (!dict[gid].instruction && st.instruction) dict[gid].instruction = st.instruction;
      if (!dict[gid].title && st.title) dict[gid].title = st.title;
    }
  }
  return dict;
}

/**
 * Bù đầy đủ `q.stimulus`, `groupOrder`, `groupSize` từ từ điển `stimuliMap` hoặc từ các câu cùng `groupId`.
 * @param {Array<Object>} questions
 * @param {Record<string, Object>|null} [stimuliMap=null]
 * @returns {Array<Object>}
 */
export function hydrateQuestionStimuli(questions = [], stimuliMap = null) {
  if (!Array.isArray(questions)) return [];
  const dict = {};
  if (stimuliMap && typeof stimuliMap === 'object') {
    for (const [gid, rawSt] of Object.entries(stimuliMap)) {
      const cleanId = String(gid || rawSt?.id || '').trim();
      const st = sanitizeStimulus(rawSt);
      if (cleanId && st) {
        dict[cleanId] = {
          ...st,
          refStart: Number.isInteger(Number(rawSt?.refStart)) ? Number(rawSt.refStart) : null,
          refEnd: Number.isInteger(Number(rawSt?.refEnd)) ? Number(rawSt.refEnd) : null,
          needsConfirm: Boolean(rawSt?.needsConfirm),
          confirmReason: String(rawSt?.confirmReason || ''),
        };
      }
    }
  }
  // Thu thập thêm từ chính mảng câu hỏi
  for (const q of questions) {
    const gid = String(q?.groupId || '').trim();
    if (!gid) continue;
    const st = sanitizeStimulus(q?.stimulus);
    if (st) {
      if (!dict[gid]) {
        dict[gid] = {
          ...st,
          refStart: Number.isInteger(Number(q.groupRefStart)) ? Number(q.groupRefStart) : null,
          refEnd: Number.isInteger(Number(q.groupRefEnd)) ? Number(q.groupRefEnd) : null,
          needsConfirm: Boolean(q.groupNeedsConfirm),
          confirmReason: String(q.groupConfirmReason || ''),
        };
      } else {
        if (!dict[gid].image && st.image) dict[gid].image = st.image;
        if (!dict[gid].content && st.content) dict[gid].content = st.content;
        if (!dict[gid].instruction && st.instruction) dict[gid].instruction = st.instruction;
        if (!dict[gid].title && st.title) dict[gid].title = st.title;
      }
    }
  }

  // Đếm kích thước nhóm thực tế
  const groupCounts = new Map();
  const groupSeq = new Map();
  for (const q of questions) {
    const gid = String(q?.groupId || '').trim();
    if (gid && dict[gid]) {
      groupCounts.set(gid, (groupCounts.get(gid) || 0) + 1);
    }
  }

  return questions.map((q) => {
    const clean = normalizeQuestionGroupFields(q);
    const gid = String(clean?.groupId || '').trim();
    if (!gid || !dict[gid]) {
      if (gid && !hasValidStimulus(clean)) {
        delete clean.groupId;
        delete clean.groupOrder;
        delete clean.groupSize;
      }
      return clean;
    }
    const entry = dict[gid];
    const nextOrder = (groupSeq.get(gid) || 0) + 1;
    groupSeq.set(gid, nextOrder);
    clean.stimulus = {
      title: clean.stimulus?.title || entry.title || '',
      instruction: clean.stimulus?.instruction || entry.instruction || '',
      content: clean.stimulus?.content || entry.content || '',
      image: clean.stimulus?.image || entry.image || null,
    };
    clean.groupOrder = Number.isInteger(clean.groupOrder) && clean.groupOrder > 0 ? clean.groupOrder : nextOrder;
    clean.groupSize = groupCounts.get(gid) || clean.groupSize || 1;
    if (!clean.groupRefStart && entry.refStart) clean.groupRefStart = entry.refStart;
    if (!clean.groupRefEnd && entry.refEnd) clean.groupRefEnd = entry.refEnd;
    if (!clean.groupNeedsConfirm && entry.needsConfirm) {
      clean.groupNeedsConfirm = true;
      clean.groupConfirmReason = entry.confirmReason || '';
    }
    return clean;
  });
}

/**
 * Khi lưu lên Firestore `teacher_exams/{examId}`: giữ nguyên text `stimulus` để tương thích ngược,
 * chỉ rút gọn ảnh `data:image/` trùng lặp giữa các câu cùng nhóm vào `stimuliMap` để không phình dung lượng.
 * @param {Array<Object>} questions
 * @returns {{ questions: Array<Object>, stimuli: Record<string, Object> }}
 */
export function prepareQuestionsAndStimuliForStorage(questions = []) {
  const hydrated = hydrateQuestionStimuli(questions);
  const stimuli = extractStimuliDictionary(hydrated);
  const seenImgGroups = new Set();
  const compactQuestions = hydrated.map((q) => {
    if (!q?.groupId || !q?.stimulus) return q;
    const gid = q.groupId;
    const isDataImg = typeof q.stimulus.image === 'string' && q.stimulus.image.startsWith('data:image/');
    if (isDataImg && seenImgGroups.has(gid)) {
      return {
        ...q,
        stimulus: { ...q.stimulus, image: null },
      };
    }
    if (isDataImg) seenImgGroups.add(gid);
    return q;
  });
  return { questions: compactQuestions, stimuli };
}

/**
 * Xuất đề thi sang gói JSON chuẩn CH-04 bảo toàn 100% nhóm dữ kiện, đáp án, lời giải và ảnh.
 * @param {{ title?: string, subjectId?: string, questions?: Array<Object> }} params
 */
export function buildExamJsonExportPayload({ title = '', subjectId = 'toan', questions = [] } = {}) {
  const hydrated = hydrateQuestionStimuli(questions);
  const stimuli = extractStimuliDictionary(hydrated);
  return {
    schemaVersion: EXAM_JSON_SCHEMA_VERSION,
    format: 'ontap-exam-v2',
    exportedAt: new Date().toISOString(),
    title: String(title || '').trim(),
    subjectId: String(subjectId || 'toan').trim(),
    stimuli,
    questions: hydrated.map((q) => {
      const copy = structuredClone(q);
      // Nếu stimulus đã nằm trong stimuli dictionary, vẫn giữ bản đầy đủ để tương thích công cụ cũ
      return copy;
    }),
  };
}

/**
 * Nhập dữ liệu JSON đề thi (hỗ trợ cả CH-04 có `stimuli` lẫn mảng câu hỏi cũ).
 * @param {any} parsedJson
 * @param {{ subjectId?: string, autoDetectGroups?: boolean }} [opts]
 * @returns {{ questions: Array<Object>, title: string, subjectId: string, detectedGroups: number }}
 */
export function importExamJsonPayload(parsedJson, { subjectId = '', autoDetectGroups = true } = {}) {
  const rawList = Array.isArray(parsedJson)
    ? parsedJson
    : (Array.isArray(parsedJson?.questions) ? parsedJson.questions : []);
  if (!rawList.length) {
    throw new Error('File JSON không chứa mảng câu hỏi hợp lệ.');
  }
  const stimuliMap = (!Array.isArray(parsedJson) && parsedJson?.stimuli && typeof parsedJson.stimuli === 'object')
    ? parsedJson.stimuli
    : null;
  const resolvedSubject = String(parsedJson?.subjectId || subjectId || '').trim();
  const resolvedTitle = String(parsedJson?.title || '').trim();

  let hydrated = hydrateQuestionStimuli(rawList, stimuliMap);
  const alreadyHasGroups = hydrated.some((q) => Boolean(q?.groupId && hasValidStimulus(q)));
  if (!alreadyHasGroups && autoDetectGroups) {
    hydrated = detectAndGroupSharedStimuli(hydrated, { subjectId: resolvedSubject });
  }
  const summary = getQuestionGroupsSummary(hydrated);
  return {
    questions: hydrated,
    title: resolvedTitle,
    subjectId: resolvedSubject,
    detectedGroups: summary.groupCount,
  };
}

/* --------------------------------------------------------------------------
   3. Bộ nhận diện Nhóm Dữ Kiện Chung (Tiếng Anh & Tiếng Việt, mọi môn)
   -------------------------------------------------------------------------- */

/**
 * Các câu lệnh hướng dẫn CÂU ĐƠN điển hình — tuyệt đối KHÔNG coi là ngữ liệu dùng chung.
 */
const STANDALONE_ONLY_INSTRUCTION_RE = new RegExp(
  [
    'best\\s+arrangement\\s+of\\s+(?:utterances|sentences)',
    'indicate\\s+the\\s+best\\s+arrangement',
    'differs?\\s+from\\s+the\\s+other\\s+three\\s+in\\s+(?:pronunciation|the\\s+position\\s+of)',
    'underlined\\s+part\\s+differs?',
    'position\\s+of\\s+(?:primary|main)\\s+stress',
    'underlined\\s+part\\s+that\\s+needs\\s+correction',
    'sentence\\s+that\\s+(?:is\\s+closest|best\\s+combines)',
    'most\\s+suitable\\s+response\\s+to\\s+complete',
    'chọn\\s+(?:một\\s+)?(?:đáp\\s+án|phương\\s+án)\\s+đúng\\s+nhất\\s+(?:cho\\s+mỗi\\s+câu|dưới\\s+đây)',
    'khoanh\\s+tròn\\s+(?:vào\\s+)?(?:chữ\\s+cái|đáp\\s+án)',
    'trắc\\s+nghiệm\\s+nhiều\\s+phương\\s+án\\s+lựa\\s+chọn',
  ].join('|'),
  'i'
);

/**
 * Dấu hiệu nhận diện dòng dẫn nhập dữ kiện chung (Anh & Việt).
 */
const STIMULUS_CUE_LINE_EN_RE = /^(?:read\s+the\s+following\s+(?:passage|advertisement|leaflet|announcement|notice|email|letter|article|text|excerpt|dialogue|conversation|report|flyer|brochure|story|extract|blog|review)\b|questions?\s+\d+\s*(?:-|–|—|to)\s*\d+\b|use\s+the\s+following\s+(?:information|table|graph|chart|diagram|data|passage|text)\s+to\s+answer\b|the\s+following\s+(?:passage|table|graph|chart|diagram|information|data)\s+(?:applies|is\s+used)\s+(?:to|for)\s+questions?\b)/i;

const STIMULUS_CUE_LINE_VI_RE = /^(?:(?:đọc|xem|quan\s+sát|nghiên\s+cứu|sử\s+dụng|dùng|dựa\s+vào|cho|căn\s+cứ\s+vào)\s+(?:chung\s+)?(?:đoạn\s+(?:văn|trích|tư\s+liệu|ngữ\s+liệu|thông\s+tin|hội\s+thoại|mã|chương\s+trình)|bài\s+(?:đọc|văn|thơ|toán)|ngữ\s+liệu|tư\s+liệu|dữ\s+kiện|thông\s+tin|tình\s+huống|thí\s+nghiệm|bảng\s+(?:số\s+liệu|thông\s+tin|kết\s+quả|dữ\s+liệu)|biểu\s+đồ|đồ\s+thị|sơ\s+đồ|hình\s+vẽ|mạch\s+điện|phản\s+ứng)\b|(?:đoạn\s+(?:văn|trích|tư\s+liệu|ngữ\s+liệu)|ngữ\s+liệu|tư\s+liệu|dữ\s+kiện\s+chung|thông\s+tin\s+chung)\s*(?:\d*\s*[:(\-–]|dùng\s+cho\s+câu))/i;

/**
 * Rút khoảng số câu tham chiếu từ dòng hướng dẫn (VD: "from 1 to 6", "Questions 23-30", "từ câu 1 đến câu 4", "cho câu 5 và câu 6").
 * @param {string} text
 * @returns {{ start: number, end: number } | null}
 */
export function extractQuestionRangeFromText(text) {
  const s = String(text || '');
  const patterns = [
    /\bfrom\s+(?:questions?\s+|blanks?\s+)?(\d{1,3})\s+to\s+(?:questions?\s+|blanks?\s+)?(\d{1,3})\b/i,
    /\bquestions?\s+(\d{1,3})\s*(?:-|–|—|to|and|&)\s*(\d{1,3})\b/i,
    /\bnumbered\s+blanks?\s+(\d{1,3})\s*(?:-|–|—|to)\s*(\d{1,3})\b/i,
    /\btừ\s+(?:câu\s+)?(\d{1,3})\s*(?:đến|tới|-|–|—)\s*(?:câu\s+)?(\d{1,3})\b/i,
    /\b(?:cho|trả\s+lời)\s+(?:các\s+)?câu\s+(?:hỏi\s+)?(\d{1,3})\s*(?:đến|tới|và|,|-|–|—)\s*(?:câu\s+)?(\d{1,3})\b/i,
    /\bcâu\s+(\d{1,3})\s*(?:-|–|—|đến|tới|và)\s*(?:câu\s+)?(\d{1,3})\b/i,
  ];
  for (const rx of patterns) {
    const m = rx.exec(s);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      if (Number.isInteger(a) && Number.isInteger(b) && a > 0 && b > a && b - a <= 30) {
        return { start: a, end: b };
      }
    }
  }
  return null;
}

/**
 * Kiểm tra 1 dòng văn bản có phải là câu mở đầu ngữ liệu dùng chung (header cue) không.
 * Dùng cả cho Word parser (tách khối ngữ liệu trước cụm câu) lẫn bộ phân tích ngữ liệu.
 * @param {string} line
 * @returns {{ isCue: boolean, lang: 'en'|'vi'|null, range: { start: number, end: number } | null }}
 */
export function detectStimulusCueLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed || trimmed.length < 12) return { isCue: false, lang: null, range: null };
  if (STANDALONE_ONLY_INSTRUCTION_RE.test(trimmed)) return { isCue: false, lang: null, range: null };

  const isEn = STIMULUS_CUE_LINE_EN_RE.test(trimmed);
  const isVi = !isEn && STIMULUS_CUE_LINE_VI_RE.test(trimmed);
  if (!isEn && !isVi) {
    // Kiểm tra dòng có cụm chỉ khoảng câu rõ ràng cho ngữ liệu chung (VD: "Dữ liệu dùng cho câu 1 đến câu 3:")
    const range = extractQuestionRangeFromText(trimmed);
    const hasSharedNoun = /(?:dữ\s+kiện|thông\s+tin|đoạn\s+văn|tư\s+liệu|ngữ\s+liệu|bảng|biểu\s+đồ|thí\s+nghiệm|passage|text|extract|article|leaflet|advertisement|context|table|graph|diagram)/i.test(trimmed);
    if (range && hasSharedNoun && !/^(?:câu|question)\s*\d+/i.test(trimmed)) {
      return { isCue: true, lang: /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(trimmed) ? 'vi' : 'en', range };
    }
    return { isCue: false, lang: null, range: null };
  }

  const range = extractQuestionRangeFromText(trimmed);
  // Với tiếng Việt "Cho hàm số ..." là câu hỏi đơn trừ khi nhắc nhiều câu hoặc ngữ liệu/tư liệu/dữ kiện chung
  if (isVi && /^cho\s+/i.test(trimmed) && !range && !/(?:đoạn\s+(?:văn|trích|tư\s+liệu|ngữ\s+liệu)|dữ\s+kiện\s+chung|thông\s+tin\s+chung|các\s+câu\s+hỏi)/i.test(trimmed)) {
    return { isCue: false, lang: null, range: null };
  }

  return { isCue: true, lang: isEn ? 'en' : 'vi', range };
}

/**
 * Tách 1 khối dữ kiện chung thô thành `{ title, instruction, content, image }`.
 * @param {string} rawBlock
 * @returns {{ title: string, instruction: string, content: string, image: string|null }}
 */
export function splitStimulusInstructionAndBody(rawBlock) {
  const clean = sanitizeTextKeepingMath(String(rawBlock || ''));
  if (!clean) return { title: '', instruction: '', content: '', image: null };

  const lines = clean.split('\n').map((l) => l.trimEnd());
  const nonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
  if (nonEmptyIdx < 0) return { title: '', instruction: '', content: '', image: null };

  let instruction = '';
  let bodyLines = lines.slice(nonEmptyIdx);

  // Kiểm tra dòng đầu tiên (hoặc 2 dòng đầu gộp lại nếu xuống dòng giữa câu dẫn nhập) có phải instruction không
  const firstLine = bodyLines[0].trim();
  const cueFirst = detectStimulusCueLine(firstLine);
  if (cueFirst.isCue) {
    // Trường hợp toàn bộ câu dẫn nhập + thân đoạn văn dính trên 1 dòng duy nhất (không có \n)
    const singleLineCueSplit = bodyLines.length === 1
      ? /^([^.!?:]+[.!?:])\s+([\s\S]{20,})$/.exec(firstLine)
      : null;
    if (
      singleLineCueSplit &&
      detectStimulusCueLine(singleLineCueSplit[1].trim()).isCue &&
      !/^(?:on\s+your\s+answer\s+sheet|to\s+indicate|and\s+(?:mark|answer|choose)|để\s+trả\s+lời|trả\s+lời\s+các\s+câu|từ\s+câu)/i.test(singleLineCueSplit[2].trim())
    ) {
      instruction = singleLineCueSplit[1].trim();
      bodyLines = [singleLineCueSplit[2].trim()];
    } else {
      instruction = firstLine;
      bodyLines = bodyLines.slice(1);
      // Nếu dòng dẫn nhập chưa kết thúc bằng dấu chấm / hai chấm và dòng tiếp theo là phần nối của nó
      if (
        bodyLines.length > 0 &&
        !/[.!?:]$/.test(instruction) &&
        /^(?:on\s+your\s+answer\s+sheet|to\s+indicate|and\s+(?:mark|answer|choose)|để\s+trả\s+lời|trả\s+lời\s+các\s+câu|từ\s+câu)/i.test(bodyLines[0].trim())
      ) {
        instruction = `${instruction} ${bodyLines[0].trim()}`;
        bodyLines = bodyLines.slice(1);
      }
    }
  }

  while (bodyLines.length && !bodyLines[0].trim()) bodyLines.shift();

  // Nếu dòng đầu của phần thân là tiêu đề ngắn in hoa / tiêu đề nổi bật (VD: "LIVES THAT INSPIRE US", "GO GREEN, GO PLASTIC-FREE!")
  let title = '';
  if (bodyLines.length >= 2) {
    const candidateTitle = bodyLines[0].trim();
    const isShort = candidateTitle.length >= 4 && candidateTitle.length <= 90;
    const isAllCaps = /[A-ZÀ-Ỹ]/.test(candidateTitle) && candidateTitle === candidateTitle.toUpperCase() && !/[.(]\d+[.)]/.test(candidateTitle);
    const isExplicitHeading = /^(?:đoạn\s+tư\s+liệu|ngữ\s+liệu|bài\s+đọc|tình\s+huống|thí\s+nghiệm|dữ\s+kiện)\s*\d*\s*[:.\-–]?$/i.test(candidateTitle);
    if (isShort && (isAllCaps || isExplicitHeading) && !/^\[\s*I+\s*\]/.test(candidateTitle)) {
      title = candidateTitle;
      bodyLines = bodyLines.slice(1);
      while (bodyLines.length && !bodyLines[0].trim()) bodyLines.shift();
    }
  }

  const content = bodyLines.join('\n').trim();
  return {
    title,
    instruction,
    content: content || (!instruction ? clean : ''),
    image: null,
  };
}

const SPECIAL_WHITESPACE_RE = /[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g;
const INLINE_MATH_EMPH_RE = /\$\s*(?=[^$\n]*\\(?:underline|textbf|textit|emph)\b)(?:\\(?:underline|textbf|textit|textrm|text|emph)\s*\{\s*)+([^{}$\n]*?)(?:\s*\})+\s*\$/g;
const INLINE_MD_BOLD_RE = /\*\*([^*\n]+?)\*\*/g;
const INLINE_HTML_EMPH_RE = /<(u|b)\b[^>]*>((?:(?!<\/\1>)[^\n])*?)<\/\1>/gi;
const COMBINED_EMPH_TOKEN_RE = /(\$\s*(?=[^$\n]*\\(?:underline|textbf|textit|emph)\b)(?:\\(?:underline|textbf|textit|textrm|text|emph)\s*\{\s*)+[^{}$\n]*?(?:\s*\})+\s*\$|\*\*[^*\n]+?\*\*|<(u|b)\b[^>]*>(?:(?!<\/\2>)[^\n])*?<\/\2>)/gi;

const QUESTION_TAIL_START_RE = /^(?:mark\s+the\s+letter\b|questions?\s*\d+\b|câu\s*(?:hỏi\s*)?\d+\b|which\s+of\s+the\s+following\b|what\s+(?:is|are|does|do|did|can|could|would|should|might)\b|the\s+(?:word|phrase|sentence|author|writer|passage|paragraph)\b|in\s+which\s+paragraph\b|according\s+to\b|where\s+(?:in|could|does|would)\b|why\s+(?:is|are|does|do|did)\b|how\s+(?:many|much|does|do|did|can)\b|who\s+(?:is|was|are|were|can|does)\b|chọn\s+(?:phương\s+án|đáp\s+án|câu|ý)\b|phát\s+biểu\s+nào\b|nhận\s+định\s+nào\b|theo\s+(?:đoạn|bài|tư\s+liệu|ngữ\s+liệu|bảng|biểu\s+đồ)\b)/i;

const QUESTION_STEM_ONLY_PREFIX_RE = /^(?:mark\s+the\s+letter\b|questions?\s*\d+\s*[:.)]|câu\s*(?:hỏi\s*)?\d+\s*[:.)]|choose\s+the\s+(?:best|correct)\b|chọn\s+(?:một\s+)?(?:phương\s+án|đáp\s+án)\b)/i;

function stripInlineEmphasis(text) {
  let cur = String(text || '');
  for (let pass = 0; pass < 3; pass += 1) {
    const next = cur
      .replace(INLINE_MATH_EMPH_RE, '$1')
      .replace(INLINE_MD_BOLD_RE, '$1')
      .replace(INLINE_HTML_EMPH_RE, '$2');
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

function normMatchChar(ch) {
  if (ch === '“' || ch === '”') return '"';
  if (ch === '‘' || ch === '’') return "'";
  if (ch === '–' || ch === '—') return '-';
  return ch;
}

/**
 * Chuẩn hóa dòng để so khớp tiền tố lặp giữa các câu liên tiếp
 * (bỏ qua khoảng trắng đặc biệt, dấu nháy và vỏ nhấn mạnh/gạch chân cục bộ).
 * @param {string} line
 */
function normalizeLineForPrefixMatch(line) {
  return stripInlineEmphasis(
    String(line || '')
      .normalize('NFC')
      .replace(SPECIAL_WHITESPACE_RE, ' ')
  )
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Phân tích 1 dòng thành văn bản chuẩn hóa kèm ánh xạ vị trí ký tự về chuỗi gốc và các span nhấn mạnh.
 * @param {string} rawLine
 */
function buildCanonicalStyledMap(rawLine) {
  const src = String(rawLine || '').normalize('NFC');
  const segments = [];
  let lastIdx = 0;
  COMBINED_EMPH_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = COMBINED_EMPH_TOKEN_RE.exec(src)) !== null) {
    if (m.index > lastIdx) {
      const plainChunk = src.slice(lastIdx, m.index);
      segments.push({ raw: plainChunk, plain: plainChunk, isStyled: false, rawStart: lastIdx, rawEnd: m.index });
    }
    const rawTok = m[0];
    const plainTok = stripInlineEmphasis(rawTok);
    segments.push({ raw: rawTok, plain: plainTok, isStyled: true, rawStart: m.index, rawEnd: m.index + rawTok.length });
    lastIdx = m.index + rawTok.length;
  }
  if (lastIdx < src.length) {
    const rest = src.slice(lastIdx);
    segments.push({ raw: rest, plain: rest, isStyled: false, rawStart: lastIdx, rawEnd: src.length });
  }

  const displayChars = [];
  const matchChars = [];
  const charToRawEnd = [];
  const spans = [];
  let pendingSpace = false;
  let pendingSpaceRawEnd = 0;

  for (const seg of segments) {
    const normPlain = seg.plain.replace(SPECIAL_WHITESPACE_RE, ' ');
    let spanStart = null;
    let spanEnd = null;
    for (let ci = 0; ci < normPlain.length; ci += 1) {
      const ch = normPlain[ci];
      const curRawEnd = seg.isStyled ? seg.rawEnd : (seg.rawStart + ci + 1);
      if (/\s/.test(ch)) {
        if (displayChars.length > 0) {
          pendingSpace = true;
          pendingSpaceRawEnd = curRawEnd;
        }
      } else {
        if (pendingSpace) {
          displayChars.push(' ');
          matchChars.push(' ');
          charToRawEnd.push(pendingSpaceRawEnd);
          pendingSpace = false;
        }
        if (seg.isStyled && spanStart === null) spanStart = displayChars.length;
        displayChars.push(ch);
        matchChars.push(normMatchChar(ch));
        charToRawEnd.push(curRawEnd);
        if (seg.isStyled) spanEnd = displayChars.length;
      }
    }
    if (seg.isStyled && spanStart !== null && spanEnd !== null && spanEnd > spanStart) {
      let cleanRaw = seg.raw.replace(SPECIAL_WHITESPACE_RE, ' ').trim();
      const plainTrim = normPlain.trim();
      if (/^<u\b/i.test(cleanRaw) && plainTrim && !/[${}\\]/.test(plainTrim)) {
        cleanRaw = `$\\underline{\\text{${plainTrim}}}$`;
      } else if (/^<b\b/i.test(cleanRaw) && plainTrim && !/[*]/.test(plainTrim)) {
        cleanRaw = `**${plainTrim}**`;
      }
      spans.push({
        start: spanStart,
        end: spanEnd,
        raw: cleanRaw,
        hasUnderline: /\\underline|<u\b/i.test(seg.raw),
      });
    }
  }

  return {
    src,
    displayStr: displayChars.join(''),
    matchStr: matchChars.join(''),
    charToRawEnd,
    spans,
  };
}

/**
 * Hợp nhất các đoạn gạch chân/nhấn mạnh cục bộ không chồng lấn từ nhiều phiên bản của cùng 1 dòng đoạn văn.
 * @param {string[]} lineVariants
 * @returns {string}
 */
function mergeStyledLineVariants(lineVariants = []) {
  if (!Array.isArray(lineVariants) || lineVariants.length === 0) return '';
  const cleanFirst = String(lineVariants[0] || '').normalize('NFC').replace(SPECIAL_WHITESPACE_RE, ' ');
  if (lineVariants.length === 1) return cleanFirst;

  const maps = lineVariants.map(buildCanonicalStyledMap);
  const baseMap = maps[0];
  if (!baseMap.matchStr) return cleanFirst;

  const alignedMaps = maps.filter((mp) => mp.matchStr === baseMap.matchStr);
  const mapsWithSpans = alignedMaps.filter((mp) => mp.spans.length > 0);
  if (mapsWithSpans.length === 0) return cleanFirst;
  if (mapsWithSpans.length === 1) {
    const idx = maps.indexOf(mapsWithSpans[0]);
    return String(lineVariants[idx >= 0 ? idx : 0] || '').normalize('NFC').replace(SPECIAL_WHITESPACE_RE, ' ');
  }

  // Gộp các span trùng vị trí [start, end)
  const byRange = new Map();
  for (const mp of mapsWithSpans) {
    for (const sp of mp.spans) {
      const key = `${sp.start}:${sp.end}`;
      const prev = byRange.get(key);
      if (!prev || (sp.hasUnderline && !prev.hasUnderline) || (sp.hasUnderline === prev.hasUnderline && sp.raw.length > prev.raw.length)) {
        byRange.set(key, sp);
      }
    }
  }

  const sortedSpans = [...byRange.values()].sort((a, b) => (a.start - b.start) || ((b.end - b.start) - (a.end - a.start)));
  const accepted = [];
  let hadOverlapConflict = false;
  for (const sp of sortedSpans) {
    const last = accepted[accepted.length - 1];
    if (!last || last.end <= sp.start) {
      accepted.push(sp);
    } else {
      hadOverlapConflict = true;
      if (sp.hasUnderline && !last.hasUnderline) {
        accepted[accepted.length - 1] = sp;
      }
    }
  }

  if (hadOverlapConflict) {
    // Kiểm tra dòng đơn giữ nhiều ký hiệu \underline nhất nếu xung đột chồng lấn làm giảm số gạch chân
    let bestSingleIdx = -1;
    let bestUnderlineCount = -1;
    maps.forEach((mp, idx) => {
      if (mp.matchStr !== baseMap.matchStr) return;
      const uCount = mp.spans.filter((s) => s.hasUnderline).length;
      if (uCount > bestUnderlineCount) {
        bestUnderlineCount = uCount;
        bestSingleIdx = idx;
      }
    });
    const mergedUnderlineCount = accepted.filter((s) => s.hasUnderline).length;
    if (bestSingleIdx >= 0 && bestUnderlineCount > mergedUnderlineCount) {
      return String(lineVariants[bestSingleIdx] || '').normalize('NFC').replace(SPECIAL_WHITESPACE_RE, ' ');
    }
  }

  let out = '';
  let cursor = 0;
  for (const sp of accepted) {
    out += baseMap.displayStr.slice(cursor, sp.start) + sp.raw;
    cursor = sp.end;
  }
  out += baseMap.displayStr.slice(cursor);
  return out;
}

/**
 * Phát hiện tiền tố câu chung thuộc đoạn văn bị dính liền trên cùng dòng phân nhánh `commonLen` với câu hỏi riêng.
 * @param {string[][]} linesList
 * @param {number} commonLen
 * @returns {{ sharedPrefix: string, rawPrefixes: string[], rawTails: string[] } | null}
 */
function detectInlineSharedPrefixAtBranch(linesList, commonLen) {
  if (!Array.isArray(linesList) || linesList.length < 2) return null;
  for (const lines of linesList) {
    if (!Array.isArray(lines) || lines.length <= commonLen || !String(lines[commonLen] || '').trim()) {
      return null;
    }
  }

  const hasLeadingCue = commonLen >= 1 && detectStimulusCueLine(linesList[0][0] || '').isCue;
  const minPrefixLen = hasLeadingCue ? 20 : 45;

  const maps = linesList.map((lines) => buildCanonicalStyledMap(lines[commonLen]));
  let lcp = maps[0].matchStr.length;
  for (let idx = 1; idx < maps.length; idx += 1) {
    const a = maps[0].matchStr;
    const b = maps[idx].matchStr;
    const limit = Math.min(lcp, b.length);
    let k = 0;
    while (k < limit && a[k] === b[k]) k += 1;
    lcp = k;
    if (lcp < minPrefixLen) return null;
  }

  const baseMatch = maps[0].matchStr;
  const candidates = [];
  const boundaryRe = /[.!?]["”')\]]*\s+/g;
  let bm;
  while ((bm = boundaryRe.exec(baseMatch)) !== null) {
    const punctChunk = bm[0].trimEnd();
    const prefixEnd = bm.index + punctChunk.length;
    const tailStart = bm.index + bm[0].length;
    if (prefixEnd < minPrefixLen) continue;
    if (tailStart <= lcp) {
      candidates.push({ prefixEnd });
    }
  }

  // Trường hợp hỗn hợp: một số câu xuống dòng ngay sau dấu kết câu ở `lcp`, các câu khác nối khoảng trắng + câu hỏi riêng trên cùng dòng
  if (
    lcp >= minPrefixLen &&
    /[.!?]["”')\]]*$/.test(baseMatch.slice(0, lcp)) &&
    maps.some((mp) => mp.matchStr.length > lcp && mp.matchStr[lcp] === ' ') &&
    maps.every((mp, idx) => (mp.matchStr.length === lcp && linesList[idx].length > commonLen + 1) || (mp.matchStr.length > lcp && mp.matchStr[lcp] === ' '))
  ) {
    if (!candidates.some((c) => c.prefixEnd === lcp)) {
      candidates.push({ prefixEnd: lcp });
    }
  }

  if (candidates.length === 0) return null;

  const validCandidates = [];
  for (const cand of candidates) {
    const prefixNorm = baseMatch.slice(0, cand.prefixEnd).trim();
    if (QUESTION_STEM_ONLY_PREFIX_RE.test(prefixNorm)) continue;
    if (STANDALONE_ONLY_INSTRUCTION_RE.test(prefixNorm) && !detectStimulusCueLine(prefixNorm).isCue) continue;

    const effectiveTails = [];
    let allHaveTail = true;
    let anyMatchesQuestionPattern = false;

    for (let idx = 0; idx < maps.length; idx += 1) {
      const mp = maps[idx];
      const inlineTail = mp.matchStr.slice(cand.prefixEnd).trim();
      const nextLineTail = linesList[idx].slice(commonLen + 1).join(' ').trim();
      const fullTail = inlineTail || nextLineTail;
      if (!fullTail) {
        allHaveTail = false;
        break;
      }
      effectiveTails.push(fullTail);
      if (QUESTION_TAIL_START_RE.test(inlineTail || fullTail)) {
        anyMatchesQuestionPattern = true;
      }
    }

    if (!allHaveTail) continue;
    const tailsDiffer = new Set(effectiveTails).size > 1;
    if (!tailsDiffer && !anyMatchesQuestionPattern) continue;

    validCandidates.push({
      prefixEnd: cand.prefixEnd,
      anyMatchesQuestionPattern,
      tailsDiffer,
    });
  }

  if (validCandidates.length === 0) return null;

  // Ưu tiên ranh giới câu đầu tiên mà phần đuôi bắt đầu ngay bằng mẫu câu hỏi riêng (Mark the letter / Question N / ...),
  // nếu không có thì lấy ranh giới câu dài nhất mà phần đuôi khác nhau giữa các câu.
  const chosen = validCandidates.find((c) => c.anyMatchesQuestionPattern)
    || validCandidates[validCandidates.length - 1];

  const rawPrefixes = [];
  const rawTails = [];
  for (let idx = 0; idx < maps.length; idx += 1) {
    const mp = maps[idx];
    const cutRawPos = mp.charToRawEnd[chosen.prefixEnd - 1] ?? mp.src.length;
    rawPrefixes.push(mp.src.slice(0, cutRawPos).trim());
    rawTails.push(mp.src.slice(cutRawPos).trim());
  }

  const sharedPrefix = mergeStyledLineVariants(rawPrefixes);
  return { sharedPrefix, rawPrefixes, rawTails };
}

/**
 * Trích số thứ tự tham chiếu gốc của 1 câu hỏi trong nhóm (VD: blank (7) -> 7, chỗ trống (3) -> 3, hoặc _sourceQNum).
 * @param {Object} q
 * @param {number|null} fallbackRef
 * @returns {number|null}
 */
function extractQuestionRefNum(q, fallbackRef = null) {
  const stem = String(q?.question || '');
  const m = /(?:numbered\s+blank|blank|chỗ\s+trống|vị\s+trí|ô\s+trống)\s*\(?(\d{1,3})\)?/i.exec(stem);
  if (m) {
    const n = Number(m[1]);
    if (Number.isInteger(n) && n > 0) return n;
  }
  if (Number.isInteger(q?._sourceQNum) && q._sourceQNum > 0) return q._sourceQNum;
  if (Number.isInteger(q?.groupRefNum) && q.groupRefNum > 0) return q.groupRefNum;
  return fallbackRef;
}

/**
 * Tìm tiền tố chung theo ranh giới dòng giữa 2 câu hỏi liên tiếp.
 * @param {string[]} linesA
 * @param {string[]} linesB
 * @returns {number} Số dòng đầu khớp nhau
 */
function countCommonLeadingLines(linesA, linesB) {
  const max = Math.min(linesA.length, linesB.length);
  let k = 0;
  while (k < max) {
    if (normalizeLineForPrefixMatch(linesA[k]) !== normalizeLineForPrefixMatch(linesB[k])) break;
    k += 1;
  }
  return k;
}

/**
 * Kiểm tra 1 tiền tố lặp `prefixLines` có thực sự là dữ kiện/đoạn văn chung (không phải chỉ 1 dòng lệnh câu đơn).
 * @param {string[]} prefixLines
 * @returns {{ valid: boolean, ambiguous: boolean, reason: string, range: { start: number, end: number } | null }}
 */
function evaluateRepeatedPrefixAsStimulus(prefixLines) {
  const raw = prefixLines.join('\n').trim();
  if (!raw || raw.length < 40) {
    return { valid: false, ambiguous: false, reason: '', range: null };
  }

  const parsed = splitStimulusInstructionAndBody(raw);
  const fullInstr = parsed.instruction || '';
  const body = parsed.content || '';
  const title = parsed.title || '';

  // Chặn câu lệnh đơn thuần (như Câu 13–17 arrangement trong đề Tiếng Anh)
  if (!body && !title) {
    return { valid: false, ambiguous: false, reason: '', range: null };
  }
  if (STANDALONE_ONLY_INSTRUCTION_RE.test(raw) && body.length < 80) {
    return { valid: false, ambiguous: false, reason: '', range: null };
  }

  const range = extractQuestionRangeFromText(fullInstr || raw);
  const hasCue = Boolean(fullInstr) || detectStimulusCueLine(prefixLines[0] || '').isCue;
  const hasImageToken = /\[IMG_\d+\]/.test(raw);
  const hasBlanks = /\(\d{1,3}\)\s*(?:\.{2,}|_{2,}|…)/.test(body);
  const bodyTextLen = (title ? `${title}\n` : '') + body;

  // Nếu có dòng dẫn nhập + thân đoạn rõ ràng -> chắc chắn là nhóm thật
  if (hasCue && (bodyTextLen.length >= 45 || hasImageToken || hasBlanks)) {
    const ambiguous = !range;
    return {
      valid: true,
      ambiguous,
      reason: ambiguous ? 'Đoạn dữ kiện chung không ghi rõ khoảng số câu — giáo viên vui lòng xác nhận biên nhóm.' : '',
      range,
    };
  }

  // Không có dòng dẫn nhập chuẩn, nhưng nhiều câu liên tiếp lặp y hệt cùng 1 đoạn dữ kiện dài (>= 110 ký tự hoặc có ảnh/chỗ trống)
  if ((bodyTextLen.length >= 110 && !STANDALONE_ONLY_INSTRUCTION_RE.test(raw)) || hasBlanks || (hasImageToken && bodyTextLen.length >= 25)) {
    const ambiguous = !range && bodyTextLen.length < 180 && !hasBlanks;
    return {
      valid: true,
      ambiguous,
      reason: ambiguous ? 'Nhận diện từ đoạn văn lặp lại không có dòng dẫn nhập chuẩn — giáo viên vui lòng xác nhận.' : '',
      range,
    };
  }

  return { valid: false, ambiguous: false, reason: '', range: null };
}

/**
 * Tự động phát hiện và gom nhóm dữ kiện chung cho danh sách câu hỏi vừa bóc tách.
 * Hỗ trợ đồng thời:
 * - `preBlocks`: mảng các khối ngữ liệu đứng TRƯỚC câu hỏi tại vị trí `beforeQuestionIndex` (từ Word/text parser).
 * - Lặp ngữ liệu ở đầu từng câu liên tiếp (như `de_thi_chuan_de_1.docx` và đề xuất từ Gemini).
 *
 * @param {Array<Object>} rawQuestions
 * @param {{ preBlocks?: Array<{ beforeQuestionIndex: number, text: string, partHint?: number|null, range?: {start:number,end:number}|null, lang?: string|null }>, subjectId?: string }} [opts]
 * @returns {Array<Object>}
 */
export function detectAndGroupSharedStimuli(rawQuestions = [], { preBlocks = [] } = {}) {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) return [];

  const questions = rawQuestions.map((q) => ({ ...q }));
  const usedGroupIds = new Set(questions.map((q) => q?.groupId).filter(Boolean));
  let groupSeq = 0;
  const makeGroupId = () => {
    do {
      groupSeq += 1;
    } while (usedGroupIds.has(`grp_${groupSeq}`));
    const gid = `grp_${groupSeq}`;
    usedGroupIds.add(gid);
    return gid;
  };

  /* ---- PHA 1: Gắn các khối dữ kiện đứng TRƯỚC cụm câu (Header Passage Blocks) ---- */
  if (Array.isArray(preBlocks) && preBlocks.length > 0) {
    const sortedBlocks = [...preBlocks]
      .filter((b) => b && typeof b.text === 'string' && b.text.trim())
      .sort((a, b) => a.beforeQuestionIndex - b.beforeQuestionIndex);

    for (let bi = 0; bi < sortedBlocks.length; bi += 1) {
      const blk = sortedBlocks[bi];
      const startIdx = Math.max(0, Math.min(questions.length, Number(blk.beforeQuestionIndex) || 0));
      if (startIdx >= questions.length) continue;

      const parsedStim = splitStimulusInstructionAndBody(blk.text);
      const hasImgTok = /\[IMG_\d+\]/.test(blk.text);
      if (!parsedStim.content && !parsedStim.title && !hasImgTok) continue;
      if (STANDALONE_ONLY_INSTRUCTION_RE.test(blk.text) && parsedStim.content.length < 80) continue;

      const nextBlkStart = bi + 1 < sortedBlocks.length
        ? Math.max(startIdx, Math.min(questions.length, Number(sortedBlocks[bi + 1].beforeQuestionIndex) || questions.length))
        : questions.length;

      const range = blk.range || extractQuestionRangeFromText(parsedStim.instruction || blk.text);
      const anchorPart = Number(questions[startIdx]?.part) || 1;
      const memberIndices = [];
      let needsConfirm = false;
      let confirmReason = '';

      if (range) {
        const expectedCount = range.end - range.start + 1;
        // Ưu tiên khớp theo `_sourceQNum` nếu các câu có đánh số khớp khoảng [start..end]
        for (let qi = startIdx; qi < nextBlkStart; qi += 1) {
          const q = questions[qi];
          if (q.groupId) break;
          if ((Number(q.part) || 1) !== anchorPart && memberIndices.length > 0) break;
          const qNum = Number(q._sourceQNum);
          if (Number.isInteger(qNum) && qNum >= range.start && qNum <= range.end) {
            memberIndices.push(qi);
          } else if (memberIndices.length < expectedCount && (!Number.isInteger(qNum) || qNum < range.start)) {
            memberIndices.push(qi);
          } else {
            break;
          }
        }
        if (memberIndices.length !== expectedCount) {
          needsConfirm = true;
          confirmReason = `Dữ kiện ghi khoảng câu ${range.start}–${range.end} (${expectedCount} câu) nhưng khớp được ${memberIndices.length} câu — giáo viên kiểm tra lại.`;
        }
      } else {
        // Không ghi khoảng câu cụ thể -> tìm câu tiếp theo có dấu hiệu gắn với ngữ liệu (tối đa tới block tiếp theo hoặc câu đơn khác)
        needsConfirm = true;
        confirmReason = 'Dữ kiện chung không ghi rõ khoảng số câu (VD: từ câu 1 đến câu 4) — giáo viên cần xác nhận hoặc tách câu đơn.';
        for (let qi = startIdx; qi < nextBlkStart; qi += 1) {
          const q = questions[qi];
          if (q.groupId) break;
          if ((Number(q.part) || 1) !== anchorPart && memberIndices.length > 0) break;
          if (STANDALONE_ONLY_INSTRUCTION_RE.test(q.question || '') && memberIndices.length > 0) break;
          memberIndices.push(qi);
        }
      }

      if (memberIndices.length >= 1) {
        if (memberIndices.length === 1 && !range) {
          // 1 câu duy nhất không có khoảng câu -> vẫn gắn ngữ liệu nếu có nội dung dài và đánh dấu GV xác nhận
          needsConfirm = true;
          confirmReason = 'Chỉ tìm thấy 1 câu sau khối ngữ liệu chung — giáo viên kiểm tra xem có thiếu câu hoặc cần gộp thêm không.';
        }
        const gid = makeGroupId();
        const refStart = range?.start || extractQuestionRefNum(questions[memberIndices[0]], memberIndices[0] + 1);
        const refEnd = range?.end || extractQuestionRefNum(questions[memberIndices[memberIndices.length - 1]], memberIndices[memberIndices.length - 1] + 1);

        memberIndices.forEach((qi, pos) => {
          const q = questions[qi];
          const refNum = extractQuestionRefNum(q, refStart ? refStart + pos : pos + 1);
          q.groupId = gid;
          q.groupOrder = pos + 1;
          q.groupSize = memberIndices.length;
          if (refStart) q.groupRefStart = refStart;
          if (refEnd) q.groupRefEnd = refEnd;
          if (refNum) q.groupRefNum = refNum;
          q.stimulus = { ...parsedStim };
          if (needsConfirm) {
            q.groupNeedsConfirm = true;
            q.groupConfirmReason = confirmReason;
          }
        });
      }
    }
  }

  /* ---- PHA 2: Phát hiện ngữ liệu LẶP LẠI ở đầu từng câu liên tiếp (như de_thi_chuan_de_1.docx) ---- */
  let i = 0;
  while (i < questions.length) {
    if (questions[i].groupId) {
      i += 1;
      continue;
    }

    const qStart = questions[i];
    const startPart = Number(qStart.part) || 1;
    const lines0 = String(qStart.question || '').split('\n');

    if (i + 1 >= questions.length || questions[i + 1].groupId || (Number(questions[i + 1].part) || 1) !== startPart) {
      i += 1;
      continue;
    }

    const lines1 = String(questions[i + 1].question || '').split('\n');
    const common01 = countCommonLeadingLines(lines0, lines1);
    const inline01 = detectInlineSharedPrefixAtBranch([lines0, lines1], common01);
    if (common01 === 0 && !inline01) {
      i += 1;
      continue;
    }

    const candidatePrefix01 = inline01
      ? [...lines0.slice(0, common01), inline01.sharedPrefix]
      : lines0.slice(0, common01);
    const eval01 = evaluateRepeatedPrefixAsStimulus(candidatePrefix01);
    if (!eval01.valid) {
      i += 1;
      continue;
    }

    // Mở rộng chuỗi các câu liên tiếp có cùng tiền tố dòng `commonLen` (kèm tiền tố câu trên dòng phân nhánh nếu có)
    let commonLen = common01;
    let activeLinesList = [lines0, lines1];
    let activeInline = inline01;
    let endIdx = i + 1;
    while (endIdx + 1 < questions.length) {
      const nextQ = questions[endIdx + 1];
      if (nextQ.groupId || (Number(nextQ.part) || 1) !== startPart) break;
      const nextLines = String(nextQ.question || '').split('\n');
      const k = countCommonLeadingLines(lines0.slice(0, commonLen), nextLines);
      if (k < commonLen) {
        const nextInlineAtK = detectInlineSharedPrefixAtBranch([...activeLinesList, nextLines], k);
        const shorterCand = nextInlineAtK
          ? [...lines0.slice(0, k), nextInlineAtK.sharedPrefix]
          : lines0.slice(0, k);
        const shorterEval = evaluateRepeatedPrefixAsStimulus(shorterCand);
        if (!shorterEval.valid || (!nextInlineAtK && k < Math.max(2, commonLen - 1))) break;
        commonLen = k;
        activeInline = nextInlineAtK;
        activeLinesList.push(nextLines);
        endIdx += 1;
        continue;
      }

      // k === commonLen
      const nextInline = detectInlineSharedPrefixAtBranch([...activeLinesList, nextLines], commonLen);
      if (activeInline && !nextInline) {
        // Câu tiếp theo không còn chia sẻ phần cuối đoạn văn dính liền trên dòng `commonLen`
        const withoutInlineEval = commonLen >= 2
          ? evaluateRepeatedPrefixAsStimulus(lines0.slice(0, commonLen))
          : { valid: false };
        if (!withoutInlineEval.valid) break;
        activeInline = null;
      } else {
        activeInline = nextInline;
      }
      activeLinesList.push(nextLines);
      endIdx += 1;
    }

    const memberIndices = [];
    for (let k = i; k <= endIdx; k += 1) memberIndices.push(k);

    const mergedPrefixLines = [];
    for (let lineIdx = 0; lineIdx < commonLen; lineIdx += 1) {
      mergedPrefixLines.push(
        mergeStyledLineVariants(activeLinesList.map((qLines) => qLines[lineIdx] || ''))
      );
    }
    if (activeInline) {
      mergedPrefixLines.push(activeInline.sharedPrefix);
    }

    const finalEval = evaluateRepeatedPrefixAsStimulus(mergedPrefixLines);
    if (!finalEval.valid) {
      i += 1;
      continue;
    }

    const rawPrefix = mergedPrefixLines.join('\n').trim();
    const parsedStim = splitStimulusInstructionAndBody(rawPrefix);

    const range = finalEval.range || extractQuestionRangeFromText(parsedStim.instruction || rawPrefix);
    let needsConfirm = finalEval.ambiguous;
    let confirmReason = finalEval.reason;

    if (range) {
      const expectedCount = range.end - range.start + 1;
      if (memberIndices.length !== expectedCount) {
        needsConfirm = true;
        confirmReason = `Ngữ liệu ghi khoảng câu ${range.start}–${range.end} (${expectedCount} câu) nhưng tìm thấy ${memberIndices.length} câu — giáo viên kiểm tra lại.`;
      }
    }

    const gid = makeGroupId();
    const refStart = range?.start || extractQuestionRefNum(questions[memberIndices[0]], memberIndices[0] + 1);
    const refEnd = range?.end || extractQuestionRefNum(questions[memberIndices[memberIndices.length - 1]], memberIndices[memberIndices.length - 1] + 1);

    memberIndices.forEach((qi, pos) => {
      const q = questions[qi];
      const qLines = activeLinesList[pos];
      const remainingStem = activeInline
        ? [activeInline.rawTails[pos], ...qLines.slice(commonLen + 1)].filter((s) => s && s.trim()).join('\n').trim()
        : qLines.slice(commonLen).join('\n').trim();
      const refNum = extractQuestionRefNum(
        { ...q, question: remainingStem || q.question },
        refStart ? refStart + pos : pos + 1
      );

      q.groupId = gid;
      q.groupOrder = pos + 1;
      q.groupSize = memberIndices.length;
      if (refStart) q.groupRefStart = refStart;
      if (refEnd) q.groupRefEnd = refEnd;
      if (refNum) q.groupRefNum = refNum;
      q.stimulus = { ...parsedStim };
      q.question = remainingStem || `Chọn phương án đúng cho vị trí (${refNum || pos + 1}).`;
      if (needsConfirm) {
        q.groupNeedsConfirm = true;
        q.groupConfirmReason = confirmReason;
      }
    });

    i = endIdx + 1;
  }

  // Dọn cờ tạm `_sourceQNum`
  return questions.map((q) => {
    const clean = normalizeQuestionGroupFields(q);
    delete clean._sourceQNum;
    return clean;
  });
}

/* --------------------------------------------------------------------------
   4. Công cụ Giáo viên: Gộp / Tách / Sửa / Xác nhận nhóm
   -------------------------------------------------------------------------- */

function reindexGroupMembers(questions, groupId) {
  const members = questions.filter((q) => q?.groupId === groupId);
  if (members.length === 0) return;
  members.forEach((q, idx) => {
    q.groupOrder = idx + 1;
    q.groupSize = members.length;
  });
}

/**
 * Gộp các câu hỏi tại `indices` thành 1 nhóm dữ kiện chung liền kề (đưa về vị trí câu đầu tiên được chọn).
 * @param {Array<Object>} questions
 * @param {number[]} indices
 * @param {{ title?: string, instruction?: string, content?: string, image?: string|null }} stimulusInput
 * @returns {Array<Object>}
 */
export function mergeQuestionsIntoGroup(questions = [], indices = [], stimulusInput = {}) {
  if (!Array.isArray(questions) || !Array.isArray(indices) || indices.length < 2) {
    return Array.isArray(questions) ? [...questions] : [];
  }
  const uniqSorted = [...new Set(indices.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < questions.length))]
    .sort((a, b) => a - b);
  if (uniqSorted.length < 2) return [...questions];

  const cleanStim = sanitizeStimulus(stimulusInput);
  if (!cleanStim) {
    throw new Error('Vui lòng nhập nội dung dữ kiện chung trước khi gộp nhóm.');
  }

  const next = questions.map((q) => ({ ...q }));
  const selectedSet = new Set(uniqSorted);
  const anchorIdx = uniqSorted[0];
  const oldAffectedGroups = new Set();

  const selectedItems = uniqSorted.map((idx) => {
    const q = next[idx];
    if (q.groupId) oldAffectedGroups.add(q.groupId);
    return q;
  });

  // Sinh groupId duy nhất chưa trùng
  const existingIds = new Set(next.map((q) => q?.groupId).filter(Boolean));
  let gidNum = existingIds.size + 1;
  while (existingIds.has(`grp_${gidNum}`)) gidNum += 1;
  const newGroupId = `grp_${gidNum}`;

  const refNums = selectedItems.map((q, pos) => Number(q.groupRefNum) || (anchorIdx + pos + 1));
  const refStart = Math.min(...refNums);
  const refEnd = Math.max(...refNums);

  const groupedItems = selectedItems.map((q, pos) => {
    const item = {
      ...q,
      groupId: newGroupId,
      groupOrder: pos + 1,
      groupSize: selectedItems.length,
      groupRefStart: refStart,
      groupRefEnd: refEnd,
      groupRefNum: refNums[pos],
      stimulus: { ...cleanStim },
    };
    delete item.groupNeedsConfirm;
    delete item.groupConfirmReason;
    return item;
  });

  // Xếp lại mảng sao cho nhóm mới nằm liền kề tại vị trí anchorIdx
  const result = [];
  let inserted = false;
  for (let idx = 0; idx < next.length; idx += 1) {
    if (idx === anchorIdx) {
      result.push(...groupedItems);
      inserted = true;
    }
    if (!selectedSet.has(idx)) {
      result.push(next[idx]);
    }
  }
  if (!inserted) result.push(...groupedItems);

  for (const oldGid of oldAffectedGroups) {
    reindexGroupMembers(result, oldGid);
  }
  return result;
}

/**
 * Tách toàn bộ nhóm `groupId` thành các câu đơn độc lập.
 * @param {Array<Object>} questions
 * @param {string} groupId
 * @param {{ keepStimulusInStem?: boolean }} [opts]
 * @returns {Array<Object>}
 */
export function splitGroupToStandalone(questions = [], groupId = '', { keepStimulusInStem = false } = {}) {
  if (!Array.isArray(questions) || !groupId) return Array.isArray(questions) ? [...questions] : [];
  return questions.map((q) => {
    if (q?.groupId !== groupId) return q;
    const copy = { ...q };
    if (keepStimulusInStem && hasValidStimulus(copy)) {
      const prefixParts = [copy.stimulus.instruction, copy.stimulus.title, copy.stimulus.content].filter(Boolean);
      if (prefixParts.length) {
        copy.question = `${prefixParts.join('\n')}\n${copy.question || ''}`.trim();
      }
      if (!copy.image && copy.stimulus.image) {
        copy.image = copy.stimulus.image;
      }
    }
    delete copy.groupId;
    delete copy.groupOrder;
    delete copy.groupSize;
    delete copy.groupRefNum;
    delete copy.groupRefStart;
    delete copy.groupRefEnd;
    delete copy.groupNeedsConfirm;
    delete copy.groupConfirmReason;
    delete copy.stimulus;
    return copy;
  });
}

/**
 * Tách riêng 1 câu tại vị trí `index` khỏi nhóm dữ kiện chung của nó.
 * @param {Array<Object>} questions
 * @param {number} index
 * @param {{ keepStimulusInStem?: boolean }} [opts]
 * @returns {Array<Object>}
 */
export function detachQuestionFromGroup(questions = [], index = -1, { keepStimulusInStem = false } = {}) {
  if (!Array.isArray(questions) || index < 0 || index >= questions.length) {
    return Array.isArray(questions) ? [...questions] : [];
  }
  const target = questions[index];
  const gid = target?.groupId;
  if (!gid) return [...questions];

  const next = questions.map((q, idx) => {
    if (idx !== index) return { ...q };
    const copy = { ...q };
    if (keepStimulusInStem && hasValidStimulus(copy)) {
      const prefixParts = [copy.stimulus.instruction, copy.stimulus.title, copy.stimulus.content].filter(Boolean);
      if (prefixParts.length) {
        copy.question = `${prefixParts.join('\n')}\n${copy.question || ''}`.trim();
      }
      if (!copy.image && copy.stimulus.image) copy.image = copy.stimulus.image;
    }
    delete copy.groupId;
    delete copy.groupOrder;
    delete copy.groupSize;
    delete copy.groupRefNum;
    delete copy.groupRefStart;
    delete copy.groupRefEnd;
    delete copy.groupNeedsConfirm;
    delete copy.groupConfirmReason;
    delete copy.stimulus;
    return copy;
  });

  reindexGroupMembers(next, gid);
  return next;
}

/**
 * Cập nhật nội dung dữ kiện chung cho toàn bộ câu thuộc `groupId` (và đánh dấu đã xác nhận nếu cần).
 * @param {Array<Object>} questions
 * @param {string} groupId
 * @param {{ title?: string, instruction?: string, content?: string, image?: string|null, confirm?: boolean }} patch
 * @returns {Array<Object>}
 */
export function updateGroupStimulus(questions = [], groupId = '', patch = {}) {
  if (!Array.isArray(questions) || !groupId) return Array.isArray(questions) ? [...questions] : [];
  const existingSample = questions.find((q) => q?.groupId === groupId)?.stimulus || {};
  const mergedStim = sanitizeStimulus({
    title: patch.title !== undefined ? patch.title : existingSample.title,
    instruction: patch.instruction !== undefined ? patch.instruction : existingSample.instruction,
    content: patch.content !== undefined ? patch.content : existingSample.content,
    image: patch.image !== undefined ? patch.image : existingSample.image,
  });
  if (!mergedStim) {
    throw new Error('Dữ kiện chung không được để trống hoàn toàn.');
  }
  return questions.map((q) => {
    if (q?.groupId !== groupId) return q;
    const copy = { ...q, stimulus: { ...mergedStim } };
    if (patch.confirm !== false) {
      delete copy.groupNeedsConfirm;
      delete copy.groupConfirmReason;
    }
    return copy;
  });
}

/**
 * Xác nhận 1 nhóm mơ hồ là nhóm hợp lệ.
 * @param {Array<Object>} questions
 * @param {string} groupId
 * @returns {Array<Object>}
 */
export function confirmQuestionGroup(questions = [], groupId = '') {
  if (!Array.isArray(questions) || !groupId) return Array.isArray(questions) ? [...questions] : [];
  return questions.map((q) => {
    if (q?.groupId !== groupId) return q;
    const copy = { ...q };
    delete copy.groupNeedsConfirm;
    delete copy.groupConfirmReason;
    return copy;
  });
}

/**
 * Thống kê tóm tắt các nhóm dữ kiện chung trong 1 đề thi.
 * @param {Array<Object>} questions
 */
export function getQuestionGroupsSummary(questions = []) {
  const list = Array.isArray(questions) ? questions : [];
  const groupMap = new Map();
  let standaloneCount = 0;

  list.forEach((q, idx) => {
    if (q?.groupId && hasValidStimulus(q)) {
      if (!groupMap.has(q.groupId)) {
        groupMap.set(q.groupId, {
          groupId: q.groupId,
          indices: [],
          stimulus: q.stimulus,
          refStart: q.groupRefStart || null,
          refEnd: q.groupRefEnd || null,
          needsConfirm: Boolean(q.groupNeedsConfirm),
          confirmReason: q.groupConfirmReason || '',
        });
      }
      const g = groupMap.get(q.groupId);
      g.indices.push(idx);
      if (q.groupNeedsConfirm) {
        g.needsConfirm = true;
        if (!g.confirmReason && q.groupConfirmReason) g.confirmReason = q.groupConfirmReason;
      }
    } else {
      standaloneCount += 1;
    }
  });

  const groups = [...groupMap.values()];
  const groupedQuestionCount = groups.reduce((s, g) => s + g.indices.length, 0);
  const needsConfirmCount = groups.filter((g) => g.needsConfirm).length;

  return {
    totalQuestions: list.length,
    groupCount: groups.length,
    groupedQuestionCount,
    standaloneCount,
    needsConfirmCount,
    groups,
  };
}

/* --------------------------------------------------------------------------
   5. Đóng gói đơn vị nguyên tử (cho đảo đề, rút câu ngẫu nhiên & in ấn)
   -------------------------------------------------------------------------- */

/**
 * Gom danh sách câu hỏi thành các đơn vị nguyên tử:
 * - Câu đơn: `{ kind: 'single', groupId: null, locked: q.shuffle === false, items: [q] }`
 * - Nhóm dữ kiện chung: `{ kind: 'group', groupId, locked: anyItemLocked, items: sortedByGroupOrder }`
 * Mọi câu có cùng `groupId` trong cùng danh sách luôn đi chung 1 đơn vị và giữ đúng thứ tự nội bộ.
 * @param {Array<Object>} questions
 * @returns {Array<{ kind: 'single'|'group', groupId: string|null, locked: boolean, items: Array<Object> }>}
 */
export function buildAtomicQuestionUnits(questions = []) {
  if (!Array.isArray(questions) || questions.length === 0) return [];
  const units = [];
  const groupUnitMap = new Map();

  for (const q of questions) {
    const gid = q?.groupId && hasValidStimulus(q) ? String(q.groupId) : '';
    if (!gid) {
      units.push({
        kind: 'single',
        groupId: null,
        locked: q?.shuffle === false,
        items: [q],
      });
      continue;
    }
    if (!groupUnitMap.has(gid)) {
      const unit = {
        kind: 'group',
        groupId: gid,
        locked: q?.shuffle === false,
        items: [q],
      };
      groupUnitMap.set(gid, unit);
      units.push(unit);
    } else {
      const unit = groupUnitMap.get(gid);
      unit.items.push(q);
      if (q?.shuffle === false) unit.locked = true;
    }
  }

  // Giữ nguyên thứ tự nội bộ trong từng nhóm (ưu tiên groupOrder, sau đó groupRefNum)
  for (const unit of units) {
    if (unit.kind === 'group' && unit.items.length > 1) {
      unit.items = unit.items
        .map((item, origIdx) => ({ item, origIdx }))
        .sort((a, b) => {
          const oa = Number(a.item?.groupOrder);
          const ob = Number(b.item?.groupOrder);
          if (Number.isFinite(oa) && Number.isFinite(ob) && oa !== ob) return oa - ob;
          const ra = Number(a.item?.groupRefNum);
          const rb = Number(b.item?.groupRefNum);
          if (Number.isFinite(ra) && Number.isFinite(rb) && ra !== rb) return ra - rb;
          return a.origIdx - b.origIdx;
        })
        .map((x) => x.item);
    }
  }

  return units;
}
