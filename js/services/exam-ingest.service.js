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
  writeBatch,
  collection,
  query,
  where,
  arrayUnion,
  serverTimestamp,
} from '../core/firebase.js';
import { getState } from '../core/state.js';
import { getTaxonomySync, loadTopics, inferTopicFromQuestion, getSubjectTopicsMeta } from './data.service.js';
import { invokeGeminiSingleKeyWithRetry } from '../core/ai-config.js';

const LOCAL_TEACHER_EXAMS_KEY = 'thkc_teacher_custom_exams_v1';

const SUBJECT_CODES = Object.freeze({
  toan: 'TOAN',
  vatly: 'VATLY',
  tinhoc: 'TINHOC',
  tienganh: 'TIENGANH',
  hoahoc: 'HOAHOC',
  sinhhoc: 'SINHHOC',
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
    { topicId: 'TK1012', skill: null, rx: /mẫu số liệu ghép nhóm|khoảng biến thiên|khoảng tứ phân vị|phương sai|độ lệch chuẩn|tứ phân vị/i },
    { topicId: 'HHTD', skill: 'oxyz_pt', rx: /oxyz|mặt cầu\s*\([sS]\)|phương trình mặt phẳng|vectơ pháp tuyến|vectơ chỉ phương|tọa độ điểm/i },
    { topicId: 'VECTO10', skill: 'hkg_conic', rx: /elip|hypebol|parabol|\boxy\b|tích vô hướng|định lí cosin|định lí sin/i },
    { topicId: 'HHKG', skill: 'hkg_goc_kc', rx: /góc nhị diện|khoảng cách từ.*đến mặt phẳng|hai đường thẳng chéo nhau/i },
    { topicId: 'HHKG', skill: 'hkg_thetich', rx: /hình chóp|lăng trụ|khối đa diện|khối nón|khối trụ|khối cầu/i },
    { topicId: 'UDTH', skill: 'tc_quyhoach_he', rx: /quy hoạch tuyến tính|miền nghiệm|hệ bất phương trình|đồ thị euler/i },
    { topicId: 'MULOG11', skill: 'hs_luonggiac_mu', rx: /lôgarit|logarit|\\log|\\ln|hàm số mũ|phương trình mũ|bất phương trình logarit/i },
    { topicId: 'LUONGGIAC11', skill: 'hs_luonggiac_mu', rx: /lượng giác|chu kì tuần hoàn|công thức cộng|phương trình lượng giác/i },
    { topicId: 'DAOHAM11', skill: 'hs_bac123', rx: /quy tắc tính đạo hàm|đạo hàm cấp hai|phương trình tiếp tuyến/i },
    { topicId: 'DSTC', skill: 'tc_dothi_dayso', rx: /cấp số cộng|cấp số nhân|dãy số|lãi suất|vay vốn|tài chính|giới hạn dãy số/i },
    { topicId: 'ALG10', skill: 'hs_bac123', rx: /mệnh đề|tập hợp|tam thức bậc hai|bất phương trình bậc hai/i },
    { topicId: 'HSDH', skill: 'hs_bac123', rx: /đạo hàm|đồng biến|nghịch biến|cực trị|tiệm cận|đồ thị hàm số/i },
  ],
  vatly: [
    { topicId: 'HATNHAN', skill: null, rx: /hạt nhân|phóng xạ|phân hạch|nhiệt hạch|chu kì bán rã|proton|neutron|amu/i },
    { topicId: 'TUTRUONG', skill: null, rx: /từ trường|cảm ứng từ|từ thông|lực từ|xoay chiều|cuộn dây|nam châm|tesla|máy biến áp/i },
    { topicId: 'KHI', skill: null, rx: /khí lí tưởng|đẳng nhiệt|đẳng áp|đẳng tích|áp suất|mol khí|xilanh|pittông|boyle|charles/i },
    { topicId: 'NHIET', skill: null, rx: /nhiệt lượng|nội năng|nhiệt dung|nóng chảy|hóa hơi|celsius|kelvin/i },
    { topicId: 'DAODONG', skill: null, rx: /dao động|điều hòa|con lắc|biên độ|tần số góc|chu kì dao động|pha ban đầu|cộng hưởng|li độ/i },
    { topicId: 'SONG', skill: null, rx: /bước sóng|sóng cơ|sóng dọc|sóng ngang|giao thoa|khe young|sóng dừng|bụng sóng|nút sóng|sóng điện từ/i },
    { topicId: 'DIEN', skill: null, rx: /điện tích|coulomb|điện trường|điện thế|hiệu điện thế|tụ điện|điện dung|cường độ dòng điện|điện trở|định luật ohm|suất điện động/i },
    { topicId: 'THINGHIEM', skill: null, rx: /sai số|thí nghiệm|dụng cụ đo|ampe kế|vôn kế|đồng hồ hiện số|cổng quang điện/i },
    { topicId: 'COHOC10', skill: null, rx: /gia tốc|định luật newton|lực ma sát|động năng|thế năng|cơ năng|động lượng|va chạm|momen lực/i },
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
  hoahoc: [
    { topicId: 'ESTE', skill: null, rx: /ester|este|lipid|chất béo|xà phòng|triolein|tristearin|thủy phân.*naoh/i },
    { topicId: 'CACBO', skill: null, rx: /glucose|fructose|saccharose|tinh bột|cellulose|carbohydrate|tráng bạc/i },
    { topicId: 'AMINE', skill: null, rx: /amine|amin|amino acid|glycine|alanine|peptide|protein|biuret|aniline/i },
    { topicId: 'POLIME', skill: null, rx: /polymer|polime|trùng hợp|trùng ngưng|cao su|tơ nilon|pe\b|pvc\b|chất dẻo/i },
    { topicId: 'DIENHOA', skill: null, rx: /pin điện|điện phân|thế điện cực|suất điện động|faraday|anode|cathode/i },
    { topicId: 'KIMLOAI', skill: null, rx: /kim loại|ăn mòn|phức chất|chuyển tiếp|sắt|đồng|nhôm|fe\b|cu\b|al\b/i },
  ],
  sinhhoc: [
    { topicId: 'DTPT', skill: null, rx: /adn|dna|arn|rna|phiên mã|dịch mã|codon|đột biến gen|operon|ribosome/i },
    { topicId: 'DTNST', skill: null, rx: /nhiễm sắc thể|nst|mendel|tương tác gen|liên kết gen|hoán vị gen|đa bội|lệch bội/i },
    { topicId: 'DTQT', skill: null, rx: /quần thể.*di truyền|hardy|weinberg|phả hệ|bệnh di truyền|tần số alen/i },
    { topicId: 'TIENHOA', skill: null, rx: /tiến hóa|darwin|chọn lọc tự nhiên|hình thành loài|cách li|hóa thạch/i },
    { topicId: 'SINHTHAI', skill: null, rx: /sinh thái|quần xã|hệ sinh thái|chuỗi thức ăn|lưới thức ăn|bậc dinh dưỡng|sinh quyển/i },
  ],
});

/**
 * Làm sạch chuỗi để tuân thủ Quy tắc #4 (Chống XSS, bỏ thẻ HTML, đổi `\(...\)` sang `$...$`).
 * @param {string} raw
 * @returns {string}
 */
export function sanitizeQuestionText(raw) {
  if (typeof raw !== 'string') return '';
  // Bảo vệ các vùng công thức toán $...$ và $$...$$ để không cắt nhầm dấu <, > bất đẳng thức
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
    const inferred = inferTopicFromQuestion({ ...qRaw, subjectId: subj }, subj);
    if (inferred?.topicId && inferred.topicId !== 'GENERAL') {
      topicId = inferred.topicId;
    } else {
      const tax = getTaxonomySync();
      const firstTopic = tax?.subjects?.find((s) => s.id === subj)?.topics?.[0]?.id;
      topicId = firstTopic || (subj === 'toan' ? 'HSDH' : subj === 'vatly' ? 'NHIET' : subj === 'tinhoc' ? 'AI' : 'NGUPHAP');
    }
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
 * Tách phần thân đề thi và phần BẢNG ĐÁP ÁN cuối trang Word (nếu có).
 * @param {string} cleanedText
 * @returns {{bodyText: string, answerTableText: string}}
 */
function splitBodyAndAnswerTable(cleanedText) {
  const headerRx = /^\s*(?:[-–=*#\s]*)(?:bảng\s+đáp\s+án|đáp\s+án\s+(?:và\s+hướng\s+dẫn|tham\s+khảo|biểu\s+điểm|chấm|đề\b|chi\s+tiết)|hướng\s+dẫn\s+chấm)\b[^\n]*$/im;
  const standaloneRx = /^\s*đáp\s*án\s*[:.]?\s*$/im;
  const m = headerRx.exec(cleanedText) || standaloneRx.exec(cleanedText);
  if (!m) return { bodyText: cleanedText, answerTableText: '' };

  const bodyText = cleanedText.slice(0, m.index).trim();
  const rest = cleanedText.slice(m.index).trim();
  const detailCut = /\n\s*(?:lời\s+giải\s+chi\s+tiết|hướng\s+dẫn\s+giải\s+chi\s+tiết)\b[^\n]*$/im.exec(rest);
  const answerTableText = detailCut ? rest.slice(0, detailCut.index).trim() : rest;
  return { bodyText, answerTableText };
}

/**
 * Phân tích bảng đáp án cuối trang Word thành tra cứu theo từng Phần & số thứ tự câu.
 * Hỗ trợ: `1A 2B`, `1. A`, `Câu 1: Đ-S-Đ-S`, `1: 1/2`, `1: -3,5`, và bảng 2 hàng ngang (`1 2 3` / `A B C`).
 * @param {string} answerSectionText
 * @returns {{byPart: {1: Map<number, any>, 2: Map<number, any>, 3: Map<number, any>}, byNum: Map<number, any>}}
 */
export function parseAnswerTableSection(answerSectionText) {
  const byPart = {
    1: new Map(),
    2: new Map(),
    3: new Map(),
  };
  const byNum = new Map();
  const raw = String(answerSectionText || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return { byPart, byNum };

  const parseTfList = (valStr) => {
    const tokens = valStr
      .toLowerCase()
      .replace(/[a-d]\s*[:.)-]\s*/g, ' ')
      .split(/[\s,;|/\-]+/)
      .filter(Boolean);
    if (tokens.length < 2) return null;
    const mapped = tokens.slice(0, 4).map((tok) => {
      if (['đ', 'đúng', 'dung', 'd', 'true', 't', '1'].includes(tok)) return true;
      if (['s', 'sai', 'false', 'f', '0'].includes(tok)) return false;
      return null;
    });
    return mapped.some((x) => x !== null) ? mapped : null;
  };

  const setEntry = (partCtx, num, val) => {
    if (!Number.isInteger(num) || num <= 0 || val === null || val === undefined) return;
    if (partCtx === 1 || partCtx === 2 || partCtx === 3) {
      byPart[partCtx].set(num, val);
    }
    if (!byNum.has(num)) byNum.set(num, val);
  };

  let partCtx = 0;
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);

  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];
    if (/^(?:[-–=*#\s]*)(?:bảng\s+đáp\s+án|đáp\s+án|hướng\s+dẫn\s+chấm)\b/i.test(line) && !/\d/.test(line)) {
      continue;
    }
    const partHeaderMatch = /^(?:phần|part)\s*(iii|ii|i|3|2|1)\b\s*[:.\-–)]*\s*(.*)$/i.exec(line);
    if (partHeaderMatch) {
      const pTok = partHeaderMatch[1].toLowerCase();
      partCtx = (pTok === 'iii' || pTok === '3') ? 3 : ((pTok === 'ii' || pTok === '2') ? 2 : 1);
      const rest = (partHeaderMatch[2] || '').trim();
      if (!rest || !/\d/.test(rest)) continue;
      line = rest;
    }

    // 1) Dạng bảng Word 2 hàng ngang: hàng i là "1   2   3   4", hàng i+1 là "A   B   C   D" hoặc "1/2   -3,5"
    const cleanNumRow = line.replace(/^câu\s*/i, '');
    if (/^\d+(?:\s{2,}|\t+)(?:\d+(?:\s{2,}|\t+)*)+$/.test(cleanNumRow) && i + 1 < lines.length) {
      const nums = cleanNumRow.split(/\s+/).map((x) => Number(x));
      const nextLine = lines[i + 1].replace(/^đáp\s*án\s*[:.]?\s*/i, '').trim();
      const vals = nextLine.split(/\s{2,}|\t+/).map((v) => v.trim()).filter(Boolean);
      const valTokens = vals.length === nums.length ? vals : nextLine.split(/\s+/).filter(Boolean);
      if (nums.length >= 2 && valTokens.length === nums.length) {
        nums.forEach((n, idx) => {
          const v = valTokens[idx];
          if (/^[A-Da-d]$/.test(v)) {
            setEntry(partCtx || 1, n, v.toUpperCase().charCodeAt(0) - 65);
          } else {
            const tf = parseTfList(v);
            if (tf) setEntry(partCtx || 2, n, tf);
            else setEntry(partCtx || 3, n, v);
          }
        });
        i += 1;
        continue;
      }
    }

    // 2) Dạng Đúng/Sai từng câu trên dòng: "Câu 1: Đ-S-Đ-S" hoặc "1. a) Đ b) S c) Đ d) S"
    const tfLineMatch = /^(?:câu\s*)?(\d+)\s*[.:)\-]?\s*((?:[a-d]\s*[:.)-]\s*)?(?:đúng|dung|đ|sai|s|true|false|t|f)(?:[\s,;|/\-]+(?:[a-d]\s*[:.)-]\s*)?(?:đúng|dung|đ|sai|s|true|false|t|f)){1,3})\s*$/i.exec(line);
    if (tfLineMatch) {
      const num = Number(tfLineMatch[1]);
      const tf = parseTfList(tfLineMatch[2]);
      if (tf) {
        setEntry(partCtx || 2, num, tf);
        continue;
      }
    }

    // 3) Dạng nhiều cặp MCQ trên cùng 1 dòng: "1A 2B 3C" hoặc "1.A  2.B  3-C" hoặc "Câu 1: A  Câu 2: B"
    const mcqPairs = [...line.matchAll(/(?:câu\s*)?(\d+)\s*[.:)\-]?\s*([A-D])(?=\s|$|[;,|])/gi)];
    if (mcqPairs.length >= 2 || (mcqPairs.length === 1 && partCtx !== 3 && !/[0-9/.,-]/.test(line.slice((mcqPairs[0].index || 0) + mcqPairs[0][0].length)))) {
      let matchedAllMcq = true;
      if (mcqPairs.length === 1) {
        const tail = line.slice((mcqPairs[0].index || 0) + mcqPairs[0][0].length).trim();
        if (tail.length > 0) matchedAllMcq = false;
      }
      if (matchedAllMcq) {
        mcqPairs.forEach((m) => {
          setEntry(partCtx || 1, Number(m[1]), m[2].toUpperCase().charCodeAt(0) - 65);
        });
        continue;
      }
    }

    // 4) Dạng Trả lời ngắn (giữ nguyên phân số 1/2, số âm -3,5): "Câu 1: 1/2" hoặc "1. -3,5"
    const shortPairs = [...line.matchAll(/(?:câu\s*)?(\d+)\s*[:.)\-]\s*([+-]?\d+(?:[.,]\d+)?(?:\s*\/\s*[+-]?\d+(?:[.,]\d+)?)?|[^;\t|]+?)(?=\s{2,}(?:câu\s*)?\d+\s*[:.)\-]|$|[;|\t])/gi)];
    if (shortPairs.length > 0) {
      shortPairs.forEach((m) => {
        const num = Number(m[1]);
        const valStr = m[2].trim();
        if (!valStr) return;
        if (/^[A-Da-d]$/.test(valStr) && partCtx !== 3) {
          setEntry(partCtx || 1, num, valStr.toUpperCase().charCodeAt(0) - 65);
        } else if (partCtx === 3) {
          setEntry(3, num, valStr);
        } else {
          const tf = parseTfList(valStr);
          if (tf) setEntry(partCtx || 2, num, tf);
          else setEntry(partCtx || 3, num, valStr);
        }
      });
    }
  }

  return { byPart, byNum };
}

/**
 * Chuẩn hóa chuỗi đáp án Phần III: giữ nguyên phân số `1/2`, không tách theo dấu `/`,
 * đồng thời bổ sung dạng thập phân tương đương nếu hữu hạn (`0.5` / `0,5`).
 * @param {string} rawAnsStr
 * @returns {string[]}
 */
function buildShortAnswerVariants(rawAnsStr) {
  const clean = String(rawAnsStr || '').trim();
  if (!clean) return [];
  const ansVariants = new Set(
    clean
      .split(/[;|]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  );
  [...ansVariants].forEach((val) => {
    if (val.includes(',')) ansVariants.add(val.replace(/(\d),(\d)/g, '$1.$2'));
    if (val.includes('.')) ansVariants.add(val.replace(/(\d)\.(\d)/g, '$1,$2'));
    const fracMatch = val.match(/^([+-]?\d+(?:[.,]\d+)?)\s*\/\s*([+-]?\d+(?:[.,]\d+)?)$/);
    if (fracMatch) {
      const num = Number(fracMatch[1].replace(',', '.'));
      const den = Number(fracMatch[2].replace(',', '.'));
      if (Number.isFinite(num) && Number.isFinite(den) && Math.abs(den) > 1e-12) {
        const decVal = num / den;
        if (Number.isFinite(decVal)) {
          const rounded = Number(decVal.toFixed(6));
          const decStr = String(rounded);
          if (Math.abs(rounded - decVal) < 1e-9 && decStr.length <= 8) {
            ansVariants.add(decStr);
            if (decStr.includes('.')) ansVariants.add(decStr.replace('.', ','));
          }
        }
      }
    }
  });
  return [...ansVariants];
}

/**
 * Bộ phân tích văn bản đề thi từ Word / Google Docs (Offline Regex Parser — không tốn quota API):
 * Nhận diện chuẩn định dạng giáo viên Việt Nam thường soạn:
 * - Câu hỏi bắt đầu bằng `Câu 1:` / `Câu 1.` / `Question 1:`
 * - Đáp án MCQ: `A. ... B. ... C. ... D. ...` (đánh dấu đúng bằng `*A.` hoặc dòng `Đáp án: B`)
 * - Đúng/Sai 4 ý: `a) ... [Đúng/Sai]` hoặc dòng `Đáp án: Đ-S-Đ-S` / `a-Đ, b-S, c-Đ, d-S`
 * - Trả lời ngắn: dòng `Đáp án: 12,5` hoặc `1/2` (khi không có A/B/C/D và a/b/c/d)
 * - Hỗ trợ đọc `BẢNG ĐÁP ÁN` ở cuối trang Word và gắn cờ `missingAnswer` nếu thiếu đáp án.
 * - Lời giải: dòng bắt đầu bằng `Lời giải:` hoặc `Giải thích:` hoặc `HD:`
 * @param {string} rawText
 * @param {string} [subjectId='toan']
 * @returns {Array<Object>}
 */
export function parseWordTextToQuestions(rawText, subjectId = 'toan') {
  const cleaned = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  const { bodyText, answerTableText } = splitBodyAndAnswerTable(cleaned);
  const answerTable = parseAnswerTableSection(answerTableText);

  // Tách các khối theo dòng bắt đầu bằng "Câu <số>" hoặc "Question <số>"
  const lines = bodyText.split('\n');
  const blocks = [];
  let current = [];
  let currentPartHint = null;
  let currentQNum = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^phần\s*(iii|3)\b/i.test(trimmed)) { currentPartHint = 3; continue; }
    if (/^phần\s*(ii|2)\b/i.test(trimmed)) { currentPartHint = 2; continue; }
    if (/^phần\s*(i|1)\b/i.test(trimmed)) { currentPartHint = 1; continue; }

    const qStart = /^(?:câu|question)\s*(\d+)\s*[.:)\-]\s*/i.exec(trimmed);
    if (qStart) {
      if (current.length) blocks.push({ lines: current, partHint: currentPartHint, qNum: currentQNum });
      currentQNum = Number(qStart[1]);
      current = [trimmed.slice(qStart[0].length)];
    } else if (current.length) {
      current.push(line);
    }
  }
  if (current.length) blocks.push({ lines: current, partHint: currentPartHint, qNum: currentQNum });

  const parsedQuestions = [];
  const partCounters = { 1: 0, 2: 0, 3: 0 };

  const hasPartScopedTable = Boolean(
    answerTable.byPart[1]?.size || answerTable.byPart[2]?.size || answerTable.byPart[3]?.size
  );
  const lookupTableAnswer = (partNum, qNum, partSeq) => {
    const partMap = answerTable.byPart[partNum];
    if (partMap) {
      if (qNum && partMap.has(qNum)) return partMap.get(qNum);
      if (partSeq && partMap.has(partSeq)) return partMap.get(partSeq);
    }
    if (!hasPartScopedTable && qNum && answerTable.byNum.has(qNum)) {
      return answerTable.byNum.get(qNum);
    }
    return undefined;
  };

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

    // Tách dòng Đáp án tường minh (nếu có): "Đáp án: B" | "Đáp án: Đ S Đ S" | "Đáp án: 1/2"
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
      partCounters[2] += 1;
      const firstIdx = tfMatches[0].index ?? 0;
      const stem = sanitizeQuestionText(mainBody.slice(0, firstIdx));
      const ansTokens = explicitAnsRaw
        ? explicitAnsRaw.toLowerCase().split(/[\s,;|\-/]+/).filter(Boolean)
        : [];
      const tableAns = lookupTableAnswer(2, blk.qNum, partCounters[2]);
      const tableTfArr = Array.isArray(tableAns) ? tableAns : null;

      let hasMissingStmtAns = false;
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
        } else if (tableTfArr && typeof tableTfArr[idx] === 'boolean') {
          sAns = tableTfArr[idx];
        }
        if (sAns === null) hasMissingStmtAns = true;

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
        ...(hasMissingStmtAns
          ? {
              missingAnswer: true,
              answerWarning: 'Chưa nhận diện đủ đáp án Đúng/Sai cho cả 4 ý (cần bổ sung trước khi lưu).',
            }
          : {}),
      };
      parsedQuestions.push({ ...qObj, ...suggestQuestionTags(subjectId, qObj) });
      return;
    }

    // Kiểm tra xem có phải Phần I (MCQ: A. B. C. D. trên từng dòng hoặc cùng dòng)
    const mcqRegex = /(?:^|\n|\s{2,})(\*?)([A-D])\s*[.)]\s*([\s\S]*?)(?=(?:\n\s*\*?[A-D]\s*[.)]\s|\s{2,}\*?[A-D]\s*[.)]\s)|$)/g;
    const mcqMatches = [...mainBody.matchAll(mcqRegex)];
    if (mcqMatches.length >= 2) {
      partCounters[1] += 1;
      const firstIdx = mcqMatches[0].index ?? 0;
      const stem = sanitizeQuestionText(mainBody.slice(0, firstIdx));
      let correctIdx = null;
      if (/^[A-Da-d]$/.test(explicitAnsRaw)) {
        correctIdx = explicitAnsRaw.toUpperCase().charCodeAt(0) - 65;
      }

      const options = mcqMatches.slice(0, 4).map((m, idx) => {
        if (m[1] === '*') correctIdx = idx;
        const optText = sanitizeQuestionText(m[3]);
        const lockOrder = /cả\s+[a-d]|tất cả đều/i.test(optText);
        return { index: idx, text: optText, shuffle: !lockOrder };
      });

      if (correctIdx === null) {
        const tableAns = lookupTableAnswer(1, blk.qNum, partCounters[1]);
        if (Number.isInteger(tableAns) && tableAns >= 0 && tableAns < options.length) {
          correctIdx = tableAns;
        }
      }

      const isValidIdx = Number.isInteger(correctIdx) && correctIdx >= 0 && correctIdx < options.length;
      const qObj = {
        part: 1,
        type: 'mcq',
        question: stem,
        options,
        answer: isValidIdx ? correctIdx : null,
        explanation,
        ...(!isValidIdx
          ? {
              missingAnswer: true,
              answerWarning: 'Chưa nhận diện được đáp án đúng (A/B/C/D) — vui lòng chọn lại trước khi lưu.',
            }
          : {}),
      };
      if (qObj.question) {
        parsedQuestions.push({ ...qObj, ...suggestQuestionTags(subjectId, qObj) });
      }
      return;
    }

    // Mặc định Phần III: Trả lời ngắn (giữ nguyên phân số a/b, không gán mặc định '0')
    partCounters[3] += 1;
    let rawAnsStr = explicitAnsRaw;
    if (!rawAnsStr) {
      const tableAns = lookupTableAnswer(3, blk.qNum, partCounters[3]);
      if (typeof tableAns === 'string') {
        rawAnsStr = tableAns.trim();
      }
    }
    const ansList = buildShortAnswerVariants(rawAnsStr);
    const hasMissingShort = ansList.length === 0;

    const qObj = {
      part: 3,
      type: 'short',
      question: sanitizeQuestionText(mainBody),
      options: [],
      answer: ansList,
      explanation,
      ...(hasMissingShort
        ? {
            missingAnswer: true,
            answerWarning: 'Chưa nhận diện được đáp án Trả lời ngắn — vui lòng nhập đáp án trước khi lưu.',
          }
        : {}),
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
export async function parseExamTextWithGemini(rawText, subjectId = 'toan', { classify = true } = {}) {
  let topicLine = '';
  if (classify) {
    let topics = [];
    try {
      topics = await loadTopics(subjectId, { includeEmpty: true });
    } catch {
      topics = getSubjectTopicsMeta(subjectId);
    }
    if (!topics.length) topics = getSubjectTopicsMeta(subjectId);
    const topicGuide = topics.map((t) => `${t.id}: ${t.name}`).join('; ');
    topicLine = `Danh sách mã chuyên đề hợp lệ (topicId): ${topicGuide || 'CHUNG'}.`;
  }

  const prompt = [
    `Bạn là bộ chuyển đổi đề thi chuẩn Bộ GD&ĐT Việt Nam cho môn "${subjectId}".`,
    ...(topicLine ? [topicLine] : ['KHÔNG cần phân loại topicId/levelId (đặt mặc định "CUSTOM").']),
    'Hãy trích xuất văn bản đề dưới đây thành mảng JSON các câu hỏi. TUYỆT ĐỐI KHÔNG dùng thẻ HTML (<br>, <b>, <sup>); công thức Toán/Lý/Hóa/Sinh đặt trong $...$ hoặc $$...$$. Giữ nguyên các mã [IMG_1], [IMG_2]... nếu có trong câu hỏi hoặc đáp án.',
    'Nếu cuối đề có bảng đáp án (VD: 1A 2B 3C...), hãy tự khớp đúng đáp án vào từng câu.',
    'Mỗi phần tử tuân thủ đúng 1 trong 3 dạng:',
    '1) MCQ: {"part":1,"type":"mcq","topicId":"...","levelId":"NB|TH|VD|VDC","question":"...","options":[{"text":"...","shuffle":true},...],"answer":0,"explanation":"..."} (answer là số 0..3).',
    '2) Đúng/Sai: {"part":2,"type":"truefalse","topicId":"...","levelId":"NB|TH|VD|VDC","question":"...","statements":[{"id":"a","text":"...","answer":true,"levelId":"NB|TH|VD|VDC"},{"id":"b",...},{"id":"c",...},{"id":"d",...}],"explanation":"..."}.',
    '3) Trả lời ngắn: {"part":3,"type":"short","topicId":"...","levelId":"NB|TH|VD|VDC","question":"...","answer":["1,5","1.5"],"explanation":"..."}.',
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

  const rawOut = await invokeGeminiSingleKeyWithRetry('parse-exam', geminiPayload);
  if (!rawOut) {
    throw new Error('Không gọi được Gemini AI (kiểm tra đăng nhập, kết nối mạng hoặc Gemini API Key cá nhân). Vui lòng thử lại hoặc dùng Bóc Tách Nhanh Offline.');
  }
  const cleanJsonText = rawOut.replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(cleanJsonText);
  } catch {
    throw new Error('Đề thi quá dài khiến AI trả về JSON chưa hoàn chỉnh. Vui lòng tách nhỏ đề (15–20 câu/lần) hoặc dùng Bóc Tách Nhanh Offline.');
  }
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
      const validLv = ['NB', 'TH', 'VD', 'VDC'];
      cleanQ.statements = cleanQ.statements.map((s, idx) => ({
        id: s.id || ['a', 'b', 'c', 'd'][idx] || `s${idx + 1}`,
        text: sanitizeQuestionText(s.text || ''),
        answer: Boolean(s.answer),
        ...(validLv.includes(s?.levelId) ? { levelId: s.levelId } : {}),
      }));
      cleanQ.answer = cleanQ.statements.map((s) => s.answer);
    }
    return classify
      ? { ...cleanQ, ...suggestQuestionTags(subjectId, cleanQ), evalSource: 'heuristic_pending' }
      : { ...cleanQ, topicId: 'CUSTOM', levelId: 'CUSTOM', skill: null, evalSource: 'unrated_private' };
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
/**
 * Tạo bản sao câu hỏi công khai đã loại bỏ toàn bộ đáp án và lời giải (dùng cho `teacher_exams/{examId}`).
 * @param {Array<Object>} questions
 * @returns {Array<Object>}
 */
export function stripQuestionAnswers(questions = []) {
  return (Array.isArray(questions) ? questions : []).map((q) => {
    const copy = { ...q };
    delete copy.answer;
    delete copy.explanation;
    delete copy.microTrace;
    if (Array.isArray(copy.statements)) {
      copy.statements = copy.statements.map((s) => {
        const st = { ...s };
        delete st.answer;
        return st;
      });
    }
    return copy;
  });
}

/**
 * Trích xuất bản đồ đáp án & lời giải theo ID câu hỏi (lưu vào `teacher_exam_keys/{examId}`).
 * @param {Array<Object>} questions
 * @returns {Record<string, Object>}
 */
export function buildExamAnswerKeyMap(questions = []) {
  const keys = {};
  (Array.isArray(questions) ? questions : []).forEach((q) => {
    const qId = String(q?.id || q?.key || '').trim();
    if (!qId) return;
    keys[qId] = {
      type: q.type || (q.part === 2 ? 'truefalse' : q.part === 3 ? 'short' : 'mcq'),
      ...(q.answer !== undefined ? { answer: q.answer } : {}),
      ...(Array.isArray(q.statements) ? { statementAnswers: q.statements.map((s) => Boolean(s.answer)) } : {}),
      ...(q.explanation ? { explanation: q.explanation } : {}),
      ...(q.microTrace ? { microTrace: q.microTrace } : {}),
    };
  });
  return keys;
}

/**
 * Ghép đáp án & lời giải từ `teacher_exam_keys/{examId}` vào danh sách câu hỏi chưa có đáp án.
 * Tương thích ngược: nếu câu hỏi đã có sẵn đáp án (đề cũ), giữ nguyên.
 * @param {Array<Object>} questions
 * @param {Object|null} keyDoc
 * @returns {Array<Object>}
 */
export function mergeExamAnswerKey(questions = [], keyDoc = null) {
  const keyMap = keyDoc?.keys && typeof keyDoc.keys === 'object' ? keyDoc.keys : {};
  return (Array.isArray(questions) ? questions : []).map((q) => {
    const qId = String(q?.id || q?.key || '').trim();
    const entry = keyMap[qId];
    if (!entry) return q;
    const merged = { ...q };
    if (entry.answer !== undefined && merged.answer === undefined) {
      merged.answer = entry.answer;
    }
    if (Array.isArray(entry.statementAnswers) && Array.isArray(merged.statements)) {
      merged.statements = merged.statements.map((s, idx) => ({
        ...s,
        answer: typeof s.answer === 'boolean' ? s.answer : Boolean(entry.statementAnswers[idx]),
      }));
      if (merged.answer === undefined) {
        merged.answer = merged.statements.map((s) => Boolean(s.answer));
      }
    }
    if (entry.explanation && !merged.explanation) {
      merged.explanation = entry.explanation;
    }
    if (entry.microTrace && !merged.microTrace) {
      merged.microTrace = entry.microTrace;
    }
    return merged;
  });
}

async function pickUniqueTeacherExamCode() {
  for (let i = 0; i < 5; i += 1) {
    const candidate = String(Math.floor(100000 + Math.random() * 900000));
    if (typeof navigator !== 'undefined' && !navigator.onLine) return candidate;
    try {
      const snap = await getDoc(doc(db, COLLECTIONS.EXAM_CODES, candidate));
      if (!snap.exists()) return candidate;
    } catch {
      return candidate;
    }
  }
  return String(Math.floor(100000 + Math.random() * 900000));
}

export async function saveTeacherCustomExam({
  title,
  subjectId = 'toan',
  durationMin = 45,
  classId = null,
  classIds = null,
  requireApproval = false,
  allowSelectiveHarvest = true,
  analyticsTier = 'deep',
  scoreVisibility = 'immediate',
  answerVisibility = 'after_release',
  forceShuffleQuestions = true,
  forceShuffleOptions = true,
  allowRetake = false,
  questions = [],
}) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập để lưu đề riêng.');
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Vui lòng nhập tên đề thi.');
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error('Đề thi cần có ít nhất 1 câu hỏi hợp lệ.');
  }

  // Kiểm tra bắt buộc không cho lưu đề nếu còn câu thiếu đáp án
  const missingNums = [];
  questions.forEach((q, idx) => {
    if (q?.missingAnswer) {
      missingNums.push(idx + 1);
      return;
    }
    if (q?.type === 'mcq') {
      const len = Array.isArray(q.options) ? q.options.length : 0;
      if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= len) {
        missingNums.push(idx + 1);
      }
    } else if (q?.type === 'truefalse') {
      const stmts = Array.isArray(q.statements) ? q.statements : [];
      if (!stmts.length || stmts.some((s) => typeof s?.answer !== 'boolean')) {
        missingNums.push(idx + 1);
      }
    } else if (q?.type === 'short') {
      const ansArr = Array.isArray(q.answer) ? q.answer : (q.answer !== undefined && q.answer !== null ? [q.answer] : []);
      if (ansArr.map((a) => String(a).trim()).filter(Boolean).length === 0) {
        missingNums.push(idx + 1);
      }
    }
  });
  if (missingNums.length > 0) {
    throw new Error(`⚠️ Phát hiện câu hỏi chưa có đáp án (Câu ${missingNums.join(', ')}). Vui lòng kiểm tra và bổ sung đáp án trước khi lưu!`);
  }

  const teacherPrefix = buildTeacherShortCode(user.uid);
  const subjCode = SUBJECT_CODES[subjectId] || subjectId.toUpperCase();
  const baseTimeSeq = Date.now() % 900000;

  const isPublicHarvest = Boolean(allowSelectiveHarvest);
  const preparedQuestions = questions.map((q, idx) => {
    const seq = String(baseTimeSeq + idx + 1).padStart(6, '0');
    const tags = isPublicHarvest
      ? suggestQuestionTags(subjectId, q)
      : { topicId: 'CUSTOM', levelId: 'CUSTOM', skill: null };
    const evalSource = !isPublicHarvest
      ? 'unrated_private'
      : (q.evalSource === 'ai_rubric' || q.evalSource === 'inherited_variant' ? q.evalSource : 'heuristic_pending');
    const qId = q.id && /^T[A-Z0-9]+-[A-Z]+-[A-Z0-9]+-[A-Z]+-\d+$/.test(q.id)
      ? q.id
      : `${teacherPrefix}-${subjCode}-${tags.topicId}-${tags.levelId}-${seq}`;

    const cleanQ = {
      ...q,
      id: qId,
      key: qId,
      subjectId,
      topicId: tags.topicId,
      levelId: tags.levelId,
      skill: tags.skill,
      evalSource,
      question: sanitizeQuestionText(q.question || ''),
      explanation: sanitizeQuestionText(q.explanation || ''),
      ...(Array.isArray(q.options)
        ? {
            options: q.options.map((opt, optIdx) => (
              typeof opt === 'string'
                ? { index: optIdx, text: sanitizeQuestionText(opt), shuffle: true }
                : { ...opt, index: Number.isInteger(opt?.index) ? opt.index : optIdx }
            )),
          }
        : {}),
      contributorUid: user.uid,
      contributorName: user.displayName || (user.email ? user.email.split('@')[0] : 'Giáo viên'),
    };
    delete cleanQ.missingAnswer;
    delete cleanQ.answerWarning;
    return cleanQ;
  });

  const code = await pickUniqueTeacherExamCode();
  const examId = `texam_${code}_${Date.now().toString(36)}`;
  const now = Date.now();
  const effectiveAnalyticsTier = !isPublicHarvest ? 'basic' : (analyticsTier || 'deep');

  const safeScoreVis = scoreVisibility === 'after_release' ? 'after_release' : 'immediate';
  const safeAnswerVis = ['immediate', 'after_release', 'never'].includes(answerVisibility)
    ? answerVisibility
    : 'after_release';
  const initialReleased = safeScoreVis === 'immediate' && safeAnswerVis === 'immediate';

  const normalizedClassIds = [];
  if (Array.isArray(classIds)) {
    classIds.forEach((id) => {
      const clean = String(id || '').trim();
      if (clean && !normalizedClassIds.includes(clean)) normalizedClassIds.push(clean);
    });
  }
  const singleClass = String(classId || '').trim();
  if (singleClass && !normalizedClassIds.includes(singleClass)) normalizedClassIds.push(singleClass);
  const limitedClassIds = normalizedClassIds.slice(0, 20);
  const effectiveClassId = limitedClassIds.length === 1 ? limitedClassIds[0] : null;
  const assignmentScope = limitedClassIds.length === 0
    ? 'free'
    : (limitedClassIds.length === 1 ? 'single_class' : 'multi_class');

  const teacherExamDoc = {
    id: examId,
    code,
    isCustomTeacherExam: true,
    title: cleanTitle,
    subjectId,
    durationMin: Math.max(5, Number(durationMin) || 45),
    classId: effectiveClassId,
    classIds: limitedClassIds,
    assignmentScope,
    requireApproval: Boolean(requireApproval),
    allowSelectiveHarvest: Boolean(allowSelectiveHarvest),
    analyticsTier: effectiveAnalyticsTier,
    teacherId: user.uid,
    teacherName: user.displayName || (user.email ? user.email.split('@')[0] : 'Giáo viên'),
    questionCount: preparedQuestions.length,
    questionKeys: preparedQuestions.map((q) => q.id),
    questions: preparedQuestions, // Bản đầy đủ lưu local sau khi đồng bộ đám mây thành công
    status: 'open',
    createdAt: now,
  };

  // Nén ảnh thích ứng 2 nấc nếu tổng kích thước document vượt ngưỡng 800 KB (tránh chạm trần 1 MiB của Firestore)
  const encoder = new TextEncoder();
  const estimateBytes = (obj) => encoder.encode(JSON.stringify(obj)).length;
  const compressAllImages = async (maxDim, quality) => {
    const recompress = async (dataUrl) => {
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return dataUrl;
      try {
        const res = await fetch(dataUrl);
        const blob = await res.blob();
        return await compressImageFileToDataUrl(blob, { maxDim, quality });
      } catch {
        return dataUrl;
      }
    };
    for (const q of teacherExamDoc.questions) {
      if (q.image) q.image = await recompress(q.image);
      if (Array.isArray(q.options)) {
        for (const opt of q.options) {
          if (opt && typeof opt === 'object' && opt.image) {
            opt.image = await recompress(opt.image);
          }
        }
      }
    }
  };
  if (estimateBytes(teacherExamDoc) > 800_000) {
    await compressAllImages(720, 0.62);
  }
  if (estimateBytes(teacherExamDoc) > 920_000) {
    await compressAllImages(540, 0.48);
  }

  const publicQuestions = stripQuestionAnswers(teacherExamDoc.questions);
  const publicTeacherExamDoc = {
    ...teacherExamDoc,
    questions: publicQuestions,
    hasSeparateKeys: true,
  };
  const answerKeyDoc = {
    id: examId,
    teacherId: user.uid,
    keys: buildExamAnswerKeyMap(teacherExamDoc.questions),
    createdAt: now,
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Thiết bị đang ngoại tuyến (offline). Không thể cấp mã đề Online — vui lòng kết nối mạng và thử lại.');
  }

  const payloadSize = estimateBytes(publicTeacherExamDoc);
  if (payloadSize > 980_000) {
    throw new Error(`Đề thi có dung lượng quá lớn (${Math.round(payloadSize / 1024)} KB > 980 KB giới hạn Firestore). Vui lòng giảm bớt số lượng ảnh hoặc tách làm 2 đề.`);
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, COLLECTIONS.TEACHER_EXAMS, examId), {
      ...publicTeacherExamDoc,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, COLLECTIONS.TEACHER_EXAM_KEYS, examId), {
      ...answerKeyDoc,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, COLLECTIONS.ASSIGNMENTS, examId), {
      id: examId,
      code,
      isCustomTeacherExam: true,
      customExamRef: examId,
      allowSelectiveHarvest: Boolean(allowSelectiveHarvest),
      analyticsTier: effectiveAnalyticsTier,
      title: cleanTitle,
      subjectId,
      classId: effectiveClassId,
      classIds: limitedClassIds,
      assignmentScope,
      teacherId: user.uid,
      teacherName: teacherExamDoc.teacherName,
      durationMin: teacherExamDoc.durationMin,
      questionKeys: teacherExamDoc.questionKeys,
      questionCount: preparedQuestions.length,
      requireApproval: Boolean(requireApproval),
      allowRetake: Boolean(allowRetake),
      scoreVisibility: safeScoreVis,
      answerVisibility: safeAnswerVis,
      resultsReleased: initialReleased,
      forceShuffleQuestions: Boolean(forceShuffleQuestions),
      forceShuffleOptions: Boolean(forceShuffleOptions),
      status: 'open',
      createdAt: now,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, COLLECTIONS.EXAM_CODES, code), {
      code,
      examId,
      teacherId: user.uid,
      createdAt: now,
    });
    limitedClassIds.forEach((cid) => {
      batch.update(doc(db, COLLECTIONS.CLASSES, cid), {
        assignmentIds: arrayUnion(examId),
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (err) {
    console.warn('[exam-ingest] Không ghi được teacher_exams lên Firestore:', err);
    throw new Error(`Không thể phát hành đề lên đám mây (${err?.message || 'Lỗi Firestore'}). Chưa cấp mã đề Online để tránh tạo mã ảo.`);
  }

  Object.assign(teacherExamDoc, {
    allowRetake: Boolean(allowRetake),
    scoreVisibility: safeScoreVis,
    answerVisibility: safeAnswerVis,
    resultsReleased: initialReleased,
    forceShuffleQuestions: Boolean(forceShuffleQuestions),
    forceShuffleOptions: Boolean(forceShuffleOptions),
  });

  // Chỉ lưu cache cục bộ sau khi đã phát hành thành công lên Firestore
  const localList = readLocalTeacherExams();
  localList.unshift(teacherExamDoc);
  writeLocalTeacherExams(localList);

  return { teacherExamDoc, preparedQuestions, cloudPublished: true, cloudError: '' };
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
 * Tải đáp án & lời giải từ `teacher_exam_keys/{examId}` (chỉ thành công sau khi học sinh đã ghi `submissions/{uid}` hoặc là GV/Admin).
 * @param {string} examId
 * @returns {Promise<Object|null>}
 */
export async function loadCustomTeacherExamAnswerKey(examId) {
  if (!examId) return null;
  const localHit = readLocalTeacherExams().find((e) => e.id === examId);
  if (localHit && Array.isArray(localHit.questions) && localHit.questions.length) {
    return { id: examId, keys: buildExamAnswerKeyMap(localHit.questions) };
  }
  try {
    const snap = await getDoc(doc(db, COLLECTIONS.TEACHER_EXAM_KEYS, examId));
    if (snap.exists()) return snap.data();
  } catch (err) {
    console.warn('[exam-ingest] Không đọc được teacher_exam_keys:', err);
  }
  return null;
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

/* ==========================================================================
   TIỆN ÍCH MỞ RỘNG v4.5.0: MẪU ĐỀ CHUẨN, PROMPT GEMINI, NÉN ẢNH, ĐỌC PDF/ẢNH/DOCX
   ========================================================================== */

export const EXAM_TEMPLATE_SAMPLE = `PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn
Câu 1: Đạo hàm của hàm số $y = x^3 - 3x^2 + 2$ là
*A. $y' = 3x^2 - 6x$
B. $y' = 3x^2 - 3x$
C. $y' = x^2 - 6x$
D. $y' = 3x^2 + 6x$
Lời giải: Áp dụng công thức $(x^n)' = n x^{n-1}$ ta được $y' = 3x^2 - 6x$.

PHẦN II. Câu trắc nghiệm đúng sai
Câu 2: Cho hàm số $f(x) = \\frac{x^2 + 1}{x}$ trên $(0; +\\infty)$.
a) $f'(x) = 1 - \\frac{1}{x^2}$ (Đ)
b) Hàm số đồng biến trên $(0; 1)$ (S)
c) Giá trị nhỏ nhất của hàm số trên $(0; +\\infty)$ bằng $2$ (Đ)
d) Phương trình $f(x) = 1$ có nghiệm dương (S)
Lời giải: $f(x) = x + \\frac{1}{x} \\ge 2$ theo BĐT Cô-si, dấu bằng xảy ra khi $x = 1$.

PHẦN III. Câu trắc nghiệm trả lời ngắn
Câu 3: Tính tích phân $I = \\int_0^1 (3x^2 + 1)\\,dx$.
Đáp án: 2
Lời giải: $I = (x^3 + x)\\big|_0^1 = 2$.`;

export const GEMINI_EXAM_PROMPT = `Bạn là chuyên gia số hóa đề thi đa môn (Toán, Vật lý, Hóa học, Sinh học, Tin học, Tiếng Anh...) chuẩn Bộ GD&ĐT Việt Nam.

NHIỆM VỤ:
Chuyển ĐẦY ĐỦ 100% câu hỏi từ đề thi (và bảng đáp án/lời giải nếu có) tôi gửi kèm thành 01 tệp Word (\`de_thi_chuan.docx\`) có nhúng sẵn hình ảnh PNG sắc nét VÀ kèm **lời giải chi tiết từng bước chuẩn sư phạm** cho từng câu để nạp thẳng vào hệ thống ôn tập trực tuyến.

I. YÊU CẦU THỰC THI PYTHON (\`python-docx\`):
1. Viết và chạy mã Python (\`python-docx\`, kết hợp \`pymupdf\`/\`fitz\`, \`Pillow\`, \`matplotlib\`, \`numpy\`) để xuất trực tiếp tệp \`de_thi_chuan.docx\`.
2. CHỐNG MẤT CÂU: Đếm tổng số câu trong tài liệu gốc và xuất đủ 100% số câu. TUYỆT ĐỐI không tóm tắt, không bỏ bớt câu dài, không viết \`# ... tương tự cho các câu còn lại\` trong mã Python.
3. BẮT BUỘC DÙNG RAW STRING (\`r"..."\` hoặc \`r'''...'''\`) cho MỌI chuỗi Python chứa LaTeX để tránh Python biến \`\\text\`, \`\\times\`, \`\\theta\`, \`\\frac\`, \`\\vec\`, \`\\alpha\`, \`\\beta\`, \`\\nu\`, \`\\rightarrow\` thành ký tự Tab/Newline/Control làm hỏng công thức.
4. Mỗi dòng văn bản tạo bằng \`doc.add_paragraph(...)\` độc lập. TUYỆT ĐỐI KHÔNG dùng bảng Word (\`doc.add_table\`) để chia cột dàn trang câu hỏi, đáp án hay đặt ảnh cạnh chữ.

II. CẤU TRÚC VĂN BẢN BÊN TRONG \`.DOCX\` (KHỚP BỘ ĐỌC TỰ ĐỘNG 100%):
1. Gom toàn bộ câu hỏi của tài liệu về đúng tối đa 3 phần chuẩn (chỉ tạo phần nào đề thực sự có) và đánh số lại \`Câu 1:\`, \`Câu 2:\`... liên tục trong từng phần:
   - \`PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn\`
   - \`PHẦN II. Câu trắc nghiệm đúng sai\`
   - \`PHẦN III. Câu trắc nghiệm trả lời ngắn\`
2. CẤM DÒNG TIÊU ĐỀ XEN GIỮA & BẢNG ĐÁP ÁN CUỐI BÀI:
   - TUYỆT ĐỐI KHÔNG chèn các dòng \`BÀI 1:...\`, \`CHƯƠNG 1:...\`, \`CHỦ ĐỀ:...\`, \`DẠNG 1:...\`, \`--- HẾT ---\` xen giữa các câu hỏi (sẽ làm bẩn lời giải câu liền trước).
   - TUYỆT ĐỐI KHÔNG tạo mục \`BẢNG ĐÁP ÁN\` hay \`HƯỚNG DẪN GIẢI\` riêng ở cuối file (vì đáp án và lời giải chi tiết đã gắn trực tiếp vào từng câu).
3. ĐOẠN VĂN / DỮ LIỆU DÙNG CHUNG NHIỀU CÂU (Reading/Cloze Tiếng Anh, cụm câu hỏi thông tin chung):
   - Trên web mỗi câu hiển thị độc lập và có trộn thứ tự. Nếu có đoạn văn/bối cảnh dùng chung cho các câu (VD: Câu 15–18), BẮT BUỘC đính kèm đoạn văn/dữ liệu chung đó vào ngay trong phần dẫn của TỪNG câu (\`Câu 15:\`, \`Câu 16:\`...), không để đoạn văn đứng lơ lửng ngoài câu hỏi.
4. CẤM KÝ TỰ MARKDOWN & THẺ HTML:
   - TUYỆT ĐỐI KHÔNG ghi ký tự Markdown (\`**\`, \`__\`, \`#\`, \`\\\`\`) vào văn bản hay trong lời giải (VD: ghi \`Câu 1: ...\`, KHÔNG ghi \`**Câu 1:** ...\`; ghi \`Lời giải: ...\`, KHÔNG ghi \`**Lời giải:** ...\`). Dấu \`*\` chỉ được dùng DUY NHẤT để đánh dấu đáp án đúng ở Phần I (\`*A.\`).
   - TUYỆT ĐỐI KHÔNG dùng thẻ HTML (\`<br>\`, \`<sup>\`, \`<sub>\`, \`<b>\`, \`<u>\`...).
   - Ngoại lệ riêng môn học: Tiếng Anh có phần gạch chân (phát âm/trọng âm/sửa lỗi) thì dùng LaTeX \`$\\underline{\\text{...}}$\` (VD: \`te$\\underline{\\text{a}}$cher\`); Tin học nếu câu hỏi nhắc tới thẻ HTML thì viết có khoảng trắng sau dấu mở \`< p >\`, \`< a >\` để không bị bộ lọc xóa nhầm.

III. QUY TẮC CÔNG THỨC LATEX (CHUẨN KATEX):
1. Mọi biểu thức, ký hiệu, đơn vị Toán - Lý - Hóa - Sinh đặt trong \`$ ... $\` (inline) hoặc \`$$ ... $$\` (block).
   - Công thức inline \`$ ... $\` phải nằm gọn trên 1 dòng, KHÔNG chứa ký tự xuống dòng \`\\n\` bên trong cặp dấu \`$\` (kể cả \`\\begin{cases} ... \\\\ ... \\end{cases}\`).
   - Dấu phần trăm trong \`$ ... $\` bắt buộc viết \`\\%\` (VD: \`$50\\%$\`). Chữ có dấu tiếng Việt hoặc đơn vị trong toán học bọc bằng \`\\text{...}\` (VD: \`$5\\text{ cm/s}^2$\`, \`$y_{\\text{CĐ}}$\`). Không dùng \`\\begin{eqnarray}\` hay \`\\tag{}\`.
   - Toán/Lý: \`$\\frac{a}{b}$\`, \`$\\sqrt{x}$\`, \`$\\int_a^b$\`, \`$\\vec{F}$\`, \`$\\widehat{ABC}$\`, \`$30^\\circ$\`, \`$\\Omega$\`, \`$\\lambda$\`, \`$\\Delta\\varphi$\`...
   - Hóa học: \`$\\text{H}_2\\text{SO}_4$\`, \`$\\text{Fe}^{3+}$\`, \`$\\text{CH}_3\\text{COOC}_2\\text{H}_5$\`, \`$\\xrightarrow{t^\\circ,\\text{ xt}}$\`, \`$\\rightleftharpoons$\`, \`$\\downarrow$\`, \`$\\uparrow$\`.
   - Sinh học: \`$\\text{AaBb} \\times \\text{aabb}$\`, \`$\\frac{\\underline{\\text{AB}}}{\\text{ab}}$\`, \`$5'\\text{-AUG-UAA-}3'$\`, \`$\\text{\\AA}$\`.

IV. ĐỊNH DẠNG CHI TIẾT 3 PHẦN & CHUẨN LỜI GIẢI CHI TIẾT SƯ PHẠM:
1. PHẦN I (Trắc nghiệm 4 lựa chọn):
   - Dòng dẫn: \`Câu 1: <nội dung câu hỏi>\`
   - (Ảnh đề bài nếu có)
   - 4 dòng phương án riêng biệt: \`A. ...\`, \`B. ...\`, \`C. ...\`, \`D. ...\`
   - Đặt dấu \`*\` sát ngay trước chữ cái đáp án đúng, không có khoảng trắng ở giữa (VD: \`*B. ...\`). Nếu đề gốc chưa có đáp án, tự giải chính xác và gắn \`*\`.
   - Dòng cuối câu: \`Lời giải: <bài giải chi tiết theo mục IV.4>\`
2. PHẦN II (Đúng/Sai 4 ý):
   - Dòng dẫn: \`Câu 1: <nội dung dẫn nhập chung>\`
   - (Ảnh đề bài nếu có)
   - 4 dòng mệnh đề BẮT BUỘC dùng chữ thường kèm dấu ngoặc đơn \`a) \`, \`b) \`, \`c) \`, \`d) \` (TUYỆT ĐỐI KHÔNG dùng dấu chấm \`a.\` hay chữ hoa \`A)\`).
   - Cuối mỗi dòng mệnh đề ghi đúng \`(Đ)\` hoặc \`(S)\` làm ký tự kết thúc dòng — TUYỆT ĐỐI KHÔNG đặt dấu chấm \`.\` hay chấm phẩy \`;\` sau \`(Đ)\` / \`(S)\`.
     Ví dụ chuẩn: \`a) Hàm số đồng biến trên khoảng $(0; 2)$ (Đ)\`
   - Dòng cuối câu: \`Lời giải: <giải thích chi tiết cả 4 ý a, b, c, d theo mục IV.4>\`
3. PHẦN III (Trả lời ngắn):
   - Dòng dẫn: \`Câu 1: <nội dung câu hỏi>\` (Nếu đáp số phải làm tròn mà đề gốc chưa ghi rõ bậc làm tròn, hãy bổ sung rõ vào cuối câu hỏi như \`(làm tròn kết quả đến hàng phần mười)\` hoặc \`(làm tròn đến hàng phần trăm)\` khớp với đáp số).
   - (Ảnh đề bài nếu có)
   - Dòng đáp án đặt ngay trước lời giải: \`Đáp án: <chỉ ghi con số>\` (VD: \`Đáp án: 4,7\` hoặc \`Đáp án: -1,25\` hoặc \`Đáp án: 1/2\`). TUYỆT ĐỐI KHÔNG ghi kèm đơn vị, không ghi \`x =\`, không ghi chữ giải thích trên dòng này.
   - Dòng cuối câu: \`Lời giải: <bài giải chi tiết từng bước tính ra đáp số theo mục IV.4>\`
4. QUY CHUẨN BẮT BUỘC CHO DÒNG \`Lời giải: ...\` (CHI TIẾT, DỄ HIỂU NHƯ SÁCH GIẢI CHUẨN):
   - CẤM GIẢI CỤT LỦN / ĐỐI PHÓ: Tuyệt đối không ghi sơ sài kiểu \`"Lời giải: Chọn B"\` hay \`"Áp dụng công thức ta được kết quả"\`. Nếu tài liệu gốc đã có sẵn lời giải tốt của giáo viên thì giữ trọn vẹn lập luận gốc và chuẩn hóa sang KaTeX; nếu gốc giải tắt hoặc chưa có lời giải thì BẮT BUỘC tự biên soạn lời giải chi tiết.
   - Với câu Lý thuyết / Ngữ pháp - Từ vựng Tiếng Anh (Phần I): Nêu rõ định nghĩa / định luật / cấu trúc ngữ pháp / nghĩa từ vựng cốt lõi $\\rightarrow$ giải thích rõ vì sao đáp án đúng là chính xác và chỉ nhanh lỗi sai hoặc bẫy thường nhầm của các phương án nhiễu.
   - Với câu Bài tập tính toán / Vận dụng (Phần I & Phần III): Trình bày rõ ràng đủ 3 bước sư phạm phân tách bằng dấu \`•\` hoặc \`$\\Rightarrow$\` (có thể bọc công thức biến đổi trọng tâm trong \`$$ ... $$\` để tự tách dòng đẹp trên web):
     \`Lời giải: • Phương pháp: <nêu công thức gốc/định luật, đổi đơn vị về chuẩn nếu cần>. • Thực hiện: <biến đổi đại số trung gian và thay số tường minh từng đại lượng>. • Kết luận: <tính ra kết quả chính xác, đối chiếu điều kiện/làm tròn khớp đáp án>.\`
   - Với câu Đúng/Sai 4 ý (Phần II): Phân tích nhanh dữ kiện gốc (VD: tính đạo hàm, tìm chu kì, đọc đồ thị, tính số mol...) rồi giải thích chi tiết CẢ 4 Ý phân tách bằng dấu \`•\`:
     \`Lời giải: <Phân tích dữ kiện chung nếu cần>. • a) Đúng: <chứng minh/thay số cụ thể>. • b) Sai: <chỉ rõ sai ở đâu và sửa lại kết quả/mệnh đề đúng phải là bao nhiêu>. • c) Đúng: <lập luận/tính toán rõ>. • d) Sai: <chứng minh/phản ví dụ và nêu giá trị đúng>.\` (BẮT BUỘC với mọi ý Sai phải chỉ rõ giá trị đúng để học sinh hiểu bản chất).
   - An toàn cú pháp: Gom toàn bộ lời giải của 1 câu vào 1 đoạn \`doc.add_paragraph(r"Lời giải: ...")\` duy nhất ở cuối câu (hoặc nếu tách ý thì TUYỆT ĐỐI không có dòng con nào bắt đầu bằng \`Câu <số>:\`, \`PHẦN I/II/III\` hay \`BẢNG ĐÁP ÁN\`, và không dùng dấu \`**\`).

V. QUY TẮC BẮT BUỘC NHÚNG HÌNH ẢNH & BẢNG BIỂU PNG VÀO \`.DOCX\` (KHÔNG ĐƯỢC BỎ SÓT):
1. Định dạng ảnh duy nhất: **PNG nền trắng \`#FFFFFF\`** (tuyệt đối không dùng SVG/WMF/EMF hay bảng Word \`add_table\`). TUYỆT ĐỐI CẤM bỏ trống ảnh hay ghi chữ \`[CẦN CHÈN ẢNH]\` bên trong tệp \`.docx\`.
2. Mọi **Bảng biến thiên, Bảng xét dấu, Bảng số liệu thống kê ghép nhóm, Bảng dữ liệu nhiều cột** BẮT BUỘC xuất thành ảnh PNG sắc nét chèn vào đề bài (vì web không kẻ khung bảng Word).
3. Chiến lược tạo ảnh PNG không đường lùi (BẮT BUỘC 100% câu/phương án có hình đều phải có file PNG thật được chèn bằng \`doc.add_picture(...)\`):
   - **Với đồ thị hàm số, đồ thị dao động/vận tốc/gia tốc/sóng, bảng biến thiên, bảng số liệu thống kê, hình phẳng có tọa độ tường minh:** Vẽ lại trực tiếp bằng \`matplotlib\` (\`dpi=200\`, nền trắng, \`bbox_inches='tight'\`, kiểm tra đúng phương trình đường cong, tọa độ cực trị/giao điểm, nét đứt gióng trục, dấu phẩy thập phân kiểu VN \`4,20\`).
   - **Với hình thí nghiệm, mạch điện, hình không gian 3D, công thức cấu tạo hóa học, sơ đồ sinh học/phả hệ, bản đồ:**
     + Bước 1 (Ưu tiên cắt/trích từ tệp gốc): Kiểm tra tệp đính kèm trong thư mục làm việc Python (\`os.listdir('.')\`). Nếu có tệp ảnh thì dùng \`Pillow\` cắt (\`crop\`) gọn đúng khung hình (chừa lề trắng ~12px, không dính chữ câu khác); nếu có tệp \`.docx\` thì trích ảnh từ \`word/media/*\` bằng \`zipfile\`; nếu có tệp \`.pdf\` và cài sẵn \`fitz\`/\`pdf2image\`/\`pypdf\` thì render \`dpi=250\` rồi \`crop\`.
     + Bước 2 (Bắt buộc vẽ tái tạo nếu không cắt được): Nếu môi trường Python không thấy tệp gốc trên đĩa hoặc thiếu thư viện đọc PDF/cắt ảnh, BẮT BUỘC dùng \`matplotlib\` / \`PIL.ImageDraw\` vẽ tái tạo lại hình vẽ, sơ đồ, mạch điện, hình học sát nhất với đề gốc thành PNG nền trắng rồi gọi \`doc.add_picture(...)\` — TUYỆT ĐỐI KHÔNG được bỏ qua hình.
4. Quy tắc "1 KHE ẢNH = 1 FILE PNG":
   - Mỗi đề bài chỉ nhận tối đa **01 ảnh** và mỗi phương án A/B/C/D nhận tối đa **01 ảnh**. Nếu 1 câu có nhiều hình thành phần (VD: Hình 1a và Hình 1b, hoặc bảng số liệu kèm đồ thị), BẮT BUỘC ghép chung thành **01 ảnh PNG duy nhất** (\`matplotlib\` subplots hoặc \`Pillow\`) trước khi chèn.
5. Vị trí chèn ảnh trong \`.docx\`:
   - Ảnh của đề bài (Phần I, II, III): gọi \`doc.add_picture(..., width=Inches(3.8))\` ngay bên dưới đoạn \`Câu X: ...\` (trước \`A.\` / \`a)\` / \`Đáp án:\`).
   - Ảnh của phương án chọn (Phần I): giữ đoạn văn \`A.\` (hoặc \`*A.\`), rồi gọi \`doc.add_picture(..., width=Inches(2.3))\` ngay bên dưới đoạn phương án đó (trước phương án kế tiếp).
   - TUYỆT ĐỐI KHÔNG chèn ảnh riêng lẻ vào trong từng ý \`a), b), c), d)\` của Phần II hoặc bên trong dòng \`Lời giải:\`.

VI. TỰ KIỂM TRA BẰNG CODE PYTHON TRƯỚC KHI LƯU FILE:
Trong script Python, trước dòng \`doc.save('de_thi_chuan.docx')\`, BẮT BUỘC kiểm tra bằng \`assert\`:
(1) Đủ 100% số câu như đề gốc;
(2) Khai báo biến \`EXPECTED_IMAGES\` (tổng số câu/phương án có hình vẽ hoặc bảng biểu trong đề) và chạy \`assert len(doc.inline_shapes) == EXPECTED_IMAGES\` để đảm bảo KHÔNG thiếu bất kỳ ảnh PNG nào trong \`.docx\`;
(3) Không có ký tự điều khiển \`\\t\`, \`\\x07\`, \`\\x08\`, \`\\x0b\`, \`\\x0c\` do quên raw string \`r"..."\`, và không chứa chữ \`[CẦN CHÈN ẢNH]\`;
(4) Số lượng dấu \`$\` trong mỗi đoạn là số chẵn;
(5) Mọi câu Phần II kết thúc bằng \`(Đ)\` hoặc \`(S)\` không dính dấu chấm phía sau;
(6) 100% câu hỏi đều có dòng \`Lời giải: ...\` giải thích chi tiết từng bước (không bỏ trống hay giải cụt lủn).

DỰ PHÒNG (CHỈ DÙNG KHI KHÔNG CÓ PYTHON):
Chỉ khi hệ thống hiện tại hoàn toàn không hỗ trợ chạy Python để tạo tệp \`.docx\` tải về, hãy ghi dòng đầu \`[KHÔNG TẠO ĐƯỢC FILE .DOCX]\` rồi xuất đầy đủ văn bản đề kèm lời giải chi tiết theo đúng định dạng chuẩn ở mục II, III, IV.`;

/**
 * Nén file ảnh (hoặc ảnh dán từ clipboard) về WebP/JPEG kích thước nhẹ (~20-60KB)
 * để lưu gọn gàng trong 1 document teacher_exams trên Firestore.
 * @param {File|Blob} file
 * @param {{maxDim?: number, quality?: number}} [opts]
 * @returns {Promise<string>} data URL
 */
export function compressImageFileToDataUrl(file, { maxDim = 960, quality = 0.78 } = {}) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('Không tìm thấy tệp ảnh.'));
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Xử lý nén ảnh quá thời gian chờ.'));
    }, 8000);
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };

    const reader = new FileReader();
    reader.onerror = () => done(reject, new Error('Không đọc được tệp ảnh.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => done(reject, new Error('Định dạng ảnh không hợp lệ.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return done(reject, new Error('Trình duyệt không hỗ trợ xử lý ảnh Canvas.'));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        let out = '';
        try {
          out = canvas.toDataURL('image/webp', quality);
        } catch {
          out = '';
        }
        if (!out || !out.startsWith('data:image/webp')) {
          out = canvas.toDataURL('image/jpeg', quality);
        }
        canvas.width = 0;
        canvas.height = 0;
        done(resolve, out);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

let jsZipLoaderPromise = null;

function ensureJsZipLoaded() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  if (jsZipLoaderPromise) return jsZipLoaderPromise;
  jsZipLoaderPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
    s.crossOrigin = 'anonymous';
    s.onload = () => (window.JSZip ? resolve(window.JSZip) : reject(new Error('Không khởi tạo được bộ giải nén .docx (JSZip).')));
    s.onerror = () => reject(new Error('Không tải được thư viện đọc Word (.docx). Hãy kiểm tra kết nối mạng.'));
    document.head.appendChild(s);
  });
  return jsZipLoaderPromise;
}

const OMML_SYMBOL_MAP = Object.freeze({
  '×': '\\times ',
  '÷': '\\div ',
  '±': '\\pm ',
  '∓': '\\mp ',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≠': '\\ne ',
  '≈': '\\approx ',
  '∞': '\\infty ',
  '→': '\\to ',
  '⇌': '\\rightleftharpoons ',
  '⇒': '\\Rightarrow ',
  '⇔': '\\Leftrightarrow ',
  '°': '^\\circ',
  'α': '\\alpha ',
  'β': '\\beta ',
  'γ': '\\gamma ',
  'Δ': '\\Delta ',
  'δ': '\\delta ',
  'λ': '\\lambda ',
  'μ': '\\mu ',
  'π': '\\pi ',
  'σ': '\\sigma ',
  'φ': '\\varphi ',
  'ω': '\\omega ',
  'Ω': '\\Omega ',
  '∈': '\\in ',
  '∉': '\\notin ',
  '⊂': '\\subset ',
  '∪': '\\cup ',
  '∩': '\\cap ',
  '∀': '\\forall ',
  '∃': '\\exists ',
  '⊥': '\\perp ',
  '∥': '\\parallel ',
  '·': '\\cdot ',
});

function localName(el) {
  return (el?.localName || el?.nodeName || '').replace(/^.*:/, '');
}

function directChild(el, name) {
  if (!el?.childNodes) return null;
  for (const ch of el.childNodes) {
    if (ch.nodeType === 1 && localName(ch) === name) return ch;
  }
  return null;
}

function directChildren(el, name) {
  const out = [];
  if (!el?.childNodes) return out;
  for (const ch of el.childNodes) {
    if (ch.nodeType === 1 && localName(ch) === name) out.push(ch);
  }
  return out;
}

function mapMathText(str) {
  let out = '';
  for (const ch of String(str || '')) {
    out += OMML_SYMBOL_MAP[ch] ?? ch;
  }
  return out;
}

/**
 * Chuyển đổi đệ quy nút Word Equation XML (OMML `<m:oMath>`) sang LaTeX chuẩn KaTeX.
 * Chạy 100% cục bộ trên trình duyệt — 0 token máy chủ, chính xác 100%.
 * @param {Node} node
 * @returns {string}
 */
export function ommlNodeToLatex(node) {
  if (!node) return '';
  if (node.nodeType === 3) return mapMathText(node.nodeValue || '');
  if (node.nodeType !== 1) return '';

  const tag = localName(node);
  const childrenLatex = (parent) => {
    let s = '';
    for (const ch of parent?.childNodes || []) s += ommlNodeToLatex(ch);
    return s;
  };

  switch (tag) {
    case 't':
      return mapMathText(node.textContent || '');
    case 'f': {
      const num = childrenLatex(directChild(node, 'num')).trim();
      const den = childrenLatex(directChild(node, 'den')).trim();
      return `\\frac{${num}}{${den}}`;
    }
    case 'rad': {
      const deg = childrenLatex(directChild(node, 'deg')).trim();
      const e = childrenLatex(directChild(node, 'e')).trim();
      return deg ? `\\sqrt[${deg}]{${e}}` : `\\sqrt{${e}}`;
    }
    case 'sSup': {
      const e = childrenLatex(directChild(node, 'e')).trim();
      const sup = childrenLatex(directChild(node, 'sup')).trim();
      return `{${e}}^{${sup}}`;
    }
    case 'sSub': {
      const e = childrenLatex(directChild(node, 'e')).trim();
      const sub = childrenLatex(directChild(node, 'sub')).trim();
      return `{${e}}_{${sub}}`;
    }
    case 'sSubSup': {
      const e = childrenLatex(directChild(node, 'e')).trim();
      const sub = childrenLatex(directChild(node, 'sub')).trim();
      const sup = childrenLatex(directChild(node, 'sup')).trim();
      return `{${e}}_{${sub}}^{${sup}}`;
    }
    case 'nary': {
      const pr = directChild(node, 'naryPr');
      const chrEl = pr ? directChild(pr, 'chr') : null;
      const chr = chrEl?.getAttribute('m:val') || chrEl?.getAttribute('val') || '∫';
      const op = chr === '∑' ? '\\sum' : chr === '∏' ? '\\prod' : '\\int';
      const sub = childrenLatex(directChild(node, 'sub')).trim();
      const sup = childrenLatex(directChild(node, 'sup')).trim();
      const e = childrenLatex(directChild(node, 'e')).trim();
      return `${op}${sub ? `_{${sub}}` : ''}${sup ? `^{${sup}}` : ''} ${e}`;
    }
    case 'd': {
      const pr = directChild(node, 'dPr');
      const begEl = pr ? directChild(pr, 'begChr') : null;
      const endEl = pr ? directChild(pr, 'endChr') : null;
      const beg = begEl?.getAttribute('m:val') || begEl?.getAttribute('val') || '(';
      const end = endEl?.getAttribute('m:val') || endEl?.getAttribute('val') || ')';
      const inner = directChildren(node, 'e').map((e) => childrenLatex(e).trim()).join(', ');
      const lDelim = beg === '{' ? '\\{' : beg === '[' ? '[' : beg === '|' ? '|' : '(';
      const rDelim = end === '}' ? '\\}' : end === ']' ? ']' : end === '|' ? '|' : ')';
      return `\\left${lDelim}${inner}\\right${rDelim}`;
    }
    case 'acc': {
      const pr = directChild(node, 'accPr');
      const chrEl = pr ? directChild(pr, 'chr') : null;
      const chr = chrEl?.getAttribute('m:val') || chrEl?.getAttribute('val') || '';
      const e = childrenLatex(directChild(node, 'e')).trim();
      if (chr === '⃗' || chr === '→') return `\\vec{${e}}`;
      if (chr === '̄' || chr === '¯') return `\\overline{${e}}`;
      return `\\hat{${e}}`;
    }
    case 'bar': {
      const e = childrenLatex(directChild(node, 'e')).trim();
      return `\\overline{${e}}`;
    }
    case 'm': {
      const rows = directChildren(node, 'mr').map((mr) =>
        directChildren(mr, 'e').map((e) => childrenLatex(e).trim()).join(' & ')
      );
      return `\\begin{cases} ${rows.join(' \\\\ ')} \\end{cases}`;
    }
    case 'limLow': {
      const e = childrenLatex(directChild(node, 'e')).trim();
      const lim = childrenLatex(directChild(node, 'lim')).trim();
      return `\\${e === 'lim' ? 'lim' : `operatorname{${e}}`}_{${lim}}`;
    }
    case 'rPr':
    case 'fPr':
    case 'radPr':
    case 'sSupPr':
    case 'sSubPr':
    case 'sSubSupPr':
    case 'naryPr':
    case 'dPr':
    case 'accPr':
    case 'mPr':
    case 'ctrlPr':
      return '';
    default:
      return childrenLatex(node);
  }
}

function isRunMarkedCorrect(rNode) {
  const rPr = directChild(rNode, 'rPr');
  if (!rPr) return false;
  const uEl = directChild(rPr, 'u');
  if (uEl) {
    const val = uEl.getAttribute('w:val') || uEl.getAttribute('val') || 'single';
    if (val !== 'none') return true;
  }
  const colorEl = directChild(rPr, 'color');
  if (colorEl) {
    const hex = String(colorEl.getAttribute('w:val') || colorEl.getAttribute('val') || '').toUpperCase();
    if (['FF0000', 'C00000', 'E00000', 'DC2626', 'D93025', 'EE0000'].includes(hex)) return true;
  }
  const hlEl = directChild(rPr, 'highlight');
  if (hlEl) {
    const val = String(hlEl.getAttribute('w:val') || hlEl.getAttribute('val') || '').toLowerCase();
    if (val && val !== 'none') return true;
  }
  return false;
}

/**
 * Giải nén & đọc trực tiếp file Word `.docx` ngay trên trình duyệt (JSZip + XML):
 * - Chuyển Word Equation (`<m:oMath>`) -> LaTeX `$ ... $`
 * - Nhận diện đáp án đúng bằng gạch chân / tô đỏ -> gắn dấu `*`
 * - Tách riêng ảnh nhúng giữ trên trình duyệt (nén gọn, gán mã `[IMG_1]`, `[IMG_2]`...)
 * - Phát hiện công thức MathType cũ để cảnh báo giáo viên bấm Toggle TeX
 * @param {File} file
 * @returns {Promise<{text: string, imageMap: Record<string, string>, imageCount: number, mathCount: number, hasMathType: boolean}>}
 */
export async function extractStructuredDocxFile(file) {
  if (!file) throw new Error('Chưa chọn tệp Word (.docx).');
  const JSZip = await ensureJsZipLoaded();
  const zip = await JSZip.loadAsync(await file.arrayBuffer());

  const docXmlStr = await zip.file('word/document.xml')?.async('string');
  if (!docXmlStr) throw new Error('Tệp .docx không hợp lệ (thiếu word/document.xml).');

  // 1) Đọc ánh xạ rId -> đường dẫn file ảnh trong word/media/
  const relsXmlStr = (await zip.file('word/_rels/document.xml.rels')?.async('string')) || '';
  const parser = new DOMParser();
  const relsDoc = parser.parseFromString(relsXmlStr, 'application/xml');
  const relMap = new Map();
  for (const rel of relsDoc.getElementsByTagName('Relationship')) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target') || '';
    if (id && target) relMap.set(id, target.replace(/^\/+/, ''));
  }

  let hasMathType = false;
  for (const path of Object.keys(zip.files)) {
    if (/word\/embeddings\/oleObject/i.test(path) || /\.wmf$/i.test(path)) {
      hasMathType = true;
      break;
    }
  }

  const docXml = parser.parseFromString(docXmlStr, 'application/xml');
  const imageMap = {};
  const rIdToToken = new Map();
  let imgSeq = 0;
  let mathCount = 0;

  async function resolveImageToken(rId) {
    if (!rId) return '';
    if (rIdToToken.has(rId)) return rIdToToken.get(rId);
    const target = relMap.get(rId);
    if (!target) return '';
    const fullPath = target.startsWith('word/') ? target : `word/${target.replace(/^\.\.\//, '')}`;
    const entry = zip.file(fullPath);
    if (!entry) return '';
    if (/\.(wmf|emf)$/i.test(fullPath)) {
      hasMathType = true;
      return '';
    }
    try {
      const blob = await entry.async('blob');
      const dataUrl = await compressImageFileToDataUrl(blob, { maxDim: 860, quality: 0.78 });
      imgSeq += 1;
      const token = `[IMG_${imgSeq}]`;
      imageMap[token] = dataUrl;
      rIdToToken.set(rId, token);
      return token;
    } catch {
      return '';
    }
  }

  async function extractParagraphText(pNode) {
    let out = '';
    let prevMarkedLetterRun = false;
    for (const ch of pNode.childNodes || []) {
      if (ch.nodeType !== 1) continue;
      const tag = localName(ch);
      if (tag === 'oMath' || tag === 'oMathPara') {
        prevMarkedLetterRun = false;
        const latex = ommlNodeToLatex(ch).trim();
        if (latex) {
          mathCount += 1;
          out += tag === 'oMathPara' ? ` $$${latex}$$ ` : `$${latex}$`;
        }
      } else if (tag === 'r') {
        if (directChild(ch, 'object')) hasMathType = true;
        const marked = isRunMarkedCorrect(ch);
        let runText = '';
        for (const rCh of ch.childNodes || []) {
          if (rCh.nodeType !== 1) continue;
          const rTag = localName(rCh);
          if (rTag === 't') runText += rCh.textContent || '';
          else if (rTag === 'tab') runText += '   ';
          else if (rTag === 'br') runText += '\n';
          else if (rTag === 'drawing' || rTag === 'pict') {
            const blips = rCh.getElementsByTagName('*');
            for (const b of blips) {
              const bName = localName(b);
              if (bName === 'blip' || bName === 'imagedata') {
                const rId = b.getAttribute('r:embed') || b.getAttribute('r:id') || b.getAttribute('embed');
                const tok = await resolveImageToken(rId);
                if (tok) runText += ` ${tok} `;
              }
            }
          }
        }
        if (marked && /^\s*([A-D])\s*[.)]/.test(runText)) {
          runText = runText.replace(/^(\s*)([A-D]\s*[.)])/, '$1*$2');
          prevMarkedLetterRun = false;
        } else if (marked && /^\s*([A-D])\s*$/.test(runText)) {
          runText = runText.replace(/^(\s*)([A-D])(\s*)$/, '$1*$2$3');
          prevMarkedLetterRun = true;
        } else {
          if (prevMarkedLetterRun && !/^\s*[.)]/.test(runText)) {
            out = out.replace(/\*([A-D])(\s*)$/, '$1$2');
          }
          prevMarkedLetterRun = false;
        }
        out += runText;
      } else if (tag === 'hyperlink') {
        prevMarkedLetterRun = false;
        out += await extractParagraphText(ch);
      }
    }
    return out.trim();
  }

  const lines = [];
  const body = docXml.getElementsByTagName('*');
  let bodyEl = null;
  for (const el of body) {
    if (localName(el) === 'body') {
      bodyEl = el;
      break;
    }
  }

  async function walkContainer(container) {
    for (const ch of container?.childNodes || []) {
      if (ch.nodeType !== 1) continue;
      const tag = localName(ch);
      if (tag === 'p') {
        const line = await extractParagraphText(ch);
        if (line) lines.push(line);
      } else if (tag === 'tbl') {
        const rows = directChildren(ch, 'tr');
        for (const tr of rows) {
          const cells = directChildren(tr, 'tc');
          const cellTexts = [];
          for (const tc of cells) {
            const subLines = [];
            for (const p of directChildren(tc, 'p')) {
              const t = await extractParagraphText(p);
              if (t) subLines.push(t);
            }
            if (subLines.length) cellTexts.push(subLines.join(' '));
          }
          if (cellTexts.length) lines.push(cellTexts.join('   '));
        }
      }
    }
  }

  await walkContainer(bodyEl);
  return {
    text: lines.join('\n').trim(),
    imageMap,
    imageCount: imgSeq,
    mathCount,
    hasMathType,
  };
}

/**
 * Lắp lại ảnh đã tách (`[IMG_1]`, `[IMG_2]`...) vào đúng `question.image` và `option.image`
 * sau khi bóc tách Offline hoặc AI máy chủ trả JSON về.
 * @param {Array<Object>} questions
 * @param {Record<string, string>} imageMap
 */
export function reattachDocxImagesToQuestions(questions = [], imageMap = {}) {
  if (!imageMap || !Object.keys(imageMap).length) return questions;
  const tokenRx = /\[IMG_\d+\]/g;

  return questions.map((q) => {
    const next = { ...q };
    if (typeof next.question === 'string') {
      const m = next.question.match(tokenRx);
      if (m && m.length) {
        if (!next.image && imageMap[m[0]]) next.image = imageMap[m[0]];
        next.question = next.question.replace(tokenRx, '').replace(/\s{2,}/g, ' ').trim();
      }
    }
    if (Array.isArray(next.options)) {
      next.options = next.options.map((o) => {
        const opt = typeof o === 'string' ? { text: o, shuffle: true } : { ...o };
        if (typeof opt.text === 'string') {
          const m = opt.text.match(tokenRx);
          if (m && m.length) {
            if (!opt.image && imageMap[m[0]]) opt.image = imageMap[m[0]];
            opt.text = opt.text.replace(tokenRx, '').replace(/\s{2,}/g, ' ').trim();
          }
        }
        return opt;
      });
    }
    if (Array.isArray(next.statements)) {
      next.statements = next.statements.map((st) => {
        const s = { ...st };
        if (typeof s.text === 'string') {
          const m = s.text.match(tokenRx);
          if (m && m.length) {
            if (!next.image && imageMap[m[0]]) next.image = imageMap[m[0]];
            s.text = s.text.replace(tokenRx, '').replace(/\s{2,}/g, ' ').trim();
          }
        }
        return s;
      });
    }
    if (typeof next.explanation === 'string') {
      const m = next.explanation.match(tokenRx);
      if (m && m.length) {
        if (!next.image && imageMap[m[0]]) next.image = imageMap[m[0]];
        next.explanation = next.explanation.replace(tokenRx, '').replace(/\s{2,}/g, ' ').trim();
      }
    }
    return next;
  });
}
