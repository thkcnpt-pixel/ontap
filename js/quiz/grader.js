/* ==========================================================================
   js/quiz/grader.js — Chấm điểm 3 dạng câu hỏi & tổng hợp kết quả bài thi
   - MCQ / TrueFalse: so khớp chỉ số gốc (option.index === question.answer).
   - Trả lời ngắn (short): chuẩn hóa siêu nới lỏng (.trim(), .toLowerCase(),
     xóa dấu câu cơ bản, gộp khoảng trắng thừa, chuẩn hóa số thập phân).
     So khớp trùng hoặc chứa từ khóa chuẩn là cho điểm.
   Dev by Thkc
   ========================================================================== */

/**
 * Chuẩn hóa chuỗi câu trả lời ngắn theo đặc tả SRS:
 * - `.trim()`, `.toLowerCase()`, chuẩn hóa Unicode NFC
 * - Đổi dấu phẩy giữa 2 chữ số thành dấu chấm (`3,14` -> `3.14`)
 * - Xóa dấu câu cơ bản (giữ lại chữ cái tiếng Việt có dấu, chữ số, dấu `.`, `-`, `/`, `+`)
 * - Gộp nhiều khoảng trắng liên tiếp thành 1 khoảng trắng
 * @param {any} input
 * @returns {string}
 */
export function normalizeShortAnswer(input) {
  if (input === null || input === undefined) return '';
  return String(input)
    .normalize('NFC')
    .replace(/[\u2212\u2013\u2014]/g, '-')
    .trim()
    .toLowerCase()
    .replace(/(^|[+-]|\s)[.,](\d)/g, '$10.$2')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(^|[^\d])\.(?=\s|$)|\.(?!\d)/g, '$1 ')
    .replace(/[!"#$%&'()*,:;<=>?@[\\\]^_`{|}~…“”‘’«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Chuyển đổi 1 biểu thức số thuần hoặc phân số `a/b` sang giá trị số thực.
 * Từ chối chuỗi chứa nhiều số rời nhau (VD `"1 2"` -> `NaN`).
 * @param {string} str
 * @returns {number}
 */
export function parseMathNumeric(str) {
  const s = String(str || '').trim();
  if (!s) return Number.NaN;
  if (/^[+-]?\d+(\.\d+)?$/.test(s)) return Number(s);
  const frac = s.match(/^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)$/);
  if (frac) {
    const den = Number(frac[2]);
    if (Number.isFinite(den) && Math.abs(den) > 1e-12) {
      return Number(frac[1]) / den;
    }
  }
  return Number.NaN;
}

const VALID_UNIT_SUFFIX_RE = /^(?:[a-zA-Z°µμΩ%]+(?:\s*[./*^·-]\s*[a-zA-Z0-9°µμΩ-]+)*|\(?[a-zA-Z°µμΩ/0-9^*.-]+\)?)$/i;
const MULTI_VALUE_WORD_RE = /\b(hoac|hoặc|hay|va|và|or|and)\b/i;

/**
 * Tách trị số và hậu tố đơn vị đã chuẩn hóa từ chuỗi có tiền tố biến ("x = -3,5", "Đáp án: 25")
 * hoặc kèm đơn vị ("25 cm", "12 m/s", "5 giây", "10 (m/s^2).").
 * Chặn chuỗi chứa nhiều số rời hoặc nhiều đáp án ("25 hoặc 30", "1 2", "2x + 3").
 * @param {any} rawInput
 * @returns {{ value: number, unit: string }}
 */
export function extractNumberAndUnit(rawInput) {
  const invalid = { value: Number.NaN, unit: '' };
  if (rawInput === null || rawInput === undefined) return invalid;
  let s = String(rawInput)
    .normalize('NFC')
    .replace(/[\u2212\u2013\u2014]/g, '-')
    .trim();
  if (!s) return invalid;

  // Chặn chuỗi liệt kê nhiều đáp án
  if (MULTI_VALUE_WORD_RE.test(s)) return invalid;

  // Chuẩn hóa số thập phân dấu phẩy ("-3,5" -> "-3.5", ",5" -> "0.5")
  s = s
    .replace(/(^|[+\-=≈~:\s]),(\d)/g, '$10.$2')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d),(\d)/g, '$1.$2');

  // Cắt tiền tố diễn đạt hoặc tên biến ("Đáp án là:", "x =", "v_tb ≈")
  s = s.replace(
    /^\s*(?:(?:đáp\s*(?:án|số)|dap\s*(?:an|so)|kết\s*quả|ket\s*qua)\s*(?:là|la)?\s*[=:≈~]?\s*|[a-zA-ZΔαβγωφλμρ][a-zA-Z0-9_]*\s*[=:≈~]\s*)/i,
    ''
  ).trim();

  if (!s) return invalid;

  const numDirect = parseMathNumeric(s);
  if (Number.isFinite(numDirect)) return { value: numDirect, unit: '' };

  // Lấy đúng 1 số hoặc phân số ở đầu, phần còn lại chỉ được là đơn vị hợp lệ
  const m = s.match(/^([+-]?\d+(?:\.\d+)?(?:\s*\/\s*[+-]?\d+(?:\.\d+)?)?)\s*(.*)$/);
  if (!m) return invalid;

  const numVal = parseMathNumeric(m[1]);
  if (!Number.isFinite(numVal)) return invalid;

  let rest = (m[2] || '').trim();
  if (!rest) return { value: numVal, unit: '' };

  // Bỏ dấu chấm kết câu và ngoặc đơn bọc quanh đơn vị
  rest = rest.replace(/[.。]+$/, '').trim();
  rest = rest.replace(/^\((.+)\)$/, '$1').trim();
  rest = rest.replace(/[.。]+$/, '').trim();
  if (!rest) return { value: numVal, unit: '' };

  // Không cho phép biểu thức toán học hay số độc lập thứ hai ở phần đơn vị (chỉ cho phép số mũ nhỏ ở đơn vị như m/s2, cm^3, m2)
  const strippedUnitExp = rest.replace(/(?:m|cm|mm|km|dm|s|h|g|kg)\s*\^?\s*[23]\b/gi, 'u');
  if (/\d/.test(strippedUnitExp) || /[+\-*/=<>]/.test(rest.replace(/\//g, '').replace(/\^/g, ''))) {
    // Kiểm tra lại trường hợp đơn vị có dấu gạch chéo hoặc mũ âm như m/s, km/h, m.s^-1
    const cleanCompoundUnit = rest.replace(/\s+/g, '');
    if (!/^[a-zA-Z°µμΩ%]+(?:[./*·-][a-zA-Z°µμΩ]+(?:\^?-?\d)?|\^?-?\d)*$/i.test(cleanCompoundUnit)) {
      return invalid;
    }
  }

  // Chuẩn hóa đơn vị thông dụng
  const normalizedUnit = rest
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/giây/g, 's')
    .replace(/phút/g, 'min')
    .replace(/giờ/g, 'h')
    .replace(/độ/g, 'deg')
    .replace(/tấn/g, 'tan')
    .replace(/m\/s\^2/g, 'm/s2')
    .replace(/\^([23])(?![0-9])/g, '$1');

  if (normalizedUnit.length > 16) return invalid;
  if (VALID_UNIT_SUFFIX_RE.test(normalizedUnit) || /^[a-z°µμω%]+(?:\/[a-z°µμω]+)?(?:\^?-?[23])?$/i.test(normalizedUnit)) {
    return { value: numVal, unit: normalizedUnit };
  }

  return invalid;
}

function countDecimalPlaces(rawStr) {
  const s = String(rawStr || '').trim().replace(/(\d),(\d)/g, '$1.$2');
  const m = s.match(/\d+\.(\d+)/);
  return m ? m[1].length : 0;
}

/**
 * Bỏ dấu tiếng Việt để hỗ trợ so khớp từ khóa ngay cả khi người dùng gõ không dấu.
 * @param {string} str
 * @returns {string}
 */
function stripDiacritics(str) {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

/** Thang điểm chuẩn cho câu Đúng/Sai 4 ý: đúng 1 ý = 0.1đ, 2 ý = 0.25đ, 3 ý = 0.5đ, 4 ý = 1.0đ */
const TF_POINTS_MAP = [0, 0.1, 0.25, 0.5, 1.0];

/**
 * Kiểm tra người dùng đã trả lời đầy đủ câu hỏi này chưa (dùng cho thanh tiến độ & Palette).
 * Với câu Đúng/Sai 4 ý: phải chọn đủ cả 4 ý (a, b, c, d) mới tính là đã hoàn thành câu.
 * @param {any} userAnswer
 * @param {import('../services/data.service.js').Question} [question]
 * @returns {boolean}
 */
export function isAnswered(userAnswer, question) {
  if (userAnswer === null || userAnswer === undefined) return false;
  if (typeof userAnswer === 'string') return userAnswer.trim().length > 0;
  if (typeof userAnswer === 'number') return Number.isFinite(userAnswer);
  if (typeof userAnswer === 'object') {
    if (question && Array.isArray(question.statements) && question.statements.length > 0) {
      return question.statements.every((s) => typeof userAnswer[s.id] === 'boolean');
    }
    const boolKeys = Object.keys(userAnswer).filter((k) => typeof userAnswer[k] === 'boolean');
    return boolKeys.length >= 4;
  }
  return false;
}

/**
 * So khớp câu trả lời ngắn với 1 đáp án mẫu (siêu nới lỏng):
 * 1) Khớp chính xác chuỗi sau khi chuẩn hóa.
 * 2) Nếu cả hai là số hợp lệ (VD: "05" và "5", "3,50" và "3.5") -> so sánh trị số.
 * 3) Khớp không dấu (VD: "ha noi" với "Hà Nội").
 * 4) Nếu đáp án mẫu là từ khóa (>= 2 ký tự, không phải số thuần) nằm trọn
 *    trong câu trả lời của người dùng (VD: trả lời "Đáp án là Bảng tuần hoàn" khớp "bảng tuần hoàn").
 * @param {string} userRaw
 * @param {string} targetRaw
 * @returns {boolean}
 */
function matchShortKeyword(userRaw, targetRaw, tolerance) {
  const u = normalizeShortAnswer(userRaw);
  const t = normalizeShortAnswer(targetRaw);
  if (!u || !t) return false;

  if (u === t) return true;

  // So sánh số học (hỗ trợ số thập phân, phân số a/b, tiền tố "x =" và đơn vị đo lường "25 cm")
  const uNumDirect = parseMathNumeric(u);
  const uParsed = Number.isFinite(uNumDirect)
    ? { value: uNumDirect, unit: '' }
    : extractNumberAndUnit(userRaw);
  const tNumDirect = parseMathNumeric(t);
  const tParsed = Number.isFinite(tNumDirect)
    ? { value: tNumDirect, unit: '' }
    : extractNumberAndUnit(targetRaw);
  const uNum = uParsed.value;
  const tNum = tParsed.value;

  if (Number.isFinite(uNum) && Number.isFinite(tNum)) {
    if (uParsed.unit && tParsed.unit && uParsed.unit !== tParsed.unit) {
      return false;
    }
    const hasExplicitTol = tolerance !== undefined && tolerance !== null && Number.isFinite(Number(tolerance));
    if (hasExplicitTol) {
      const tol = Math.max(1e-9, Number(tolerance));
      if (Math.abs(uNum - tNum) <= tol) return true;
    } else {
      const targetStr = String(targetRaw || '').trim();
      const isTargetFraction = /\d\s*\/\s*\d/.test(targetStr);
      const tDec = countDecimalPlaces(targetStr);
      const uDec = countDecimalPlaces(String(userRaw || ''));

      if (!isTargetFraction && ((Number.isInteger(tNum) && tDec === 0) || tDec === 1)) {
        // Số nguyên hoặc thập phân 1 chữ số: chỉ khớp chính xác (VD "1,50" == "1.5", nhưng "1.45" != "1.5")
        if (Math.abs(uNum - tNum) <= 1e-6) return true;
      } else {
        // Hỗ trợ dung sai làm tròn thập phân hợp lý (VD "0,33" khớp "1/3", "3.14" khớp "3.1416")
        const decPlaces = isTargetFraction ? Math.max(2, uDec || 2) : Math.max(2, tDec);
        const tol = Math.max(1e-6, 0.5 * Math.pow(10, -decPlaces) + 1e-7);
        if (Math.abs(uNum - tNum) <= tol) return true;
      }
    }
  }

  // Khớp chính xác khi bỏ dấu tiếng Việt
  const uAscii = stripDiacritics(u);
  const tAscii = stripDiacritics(t);
  if (uAscii === tAscii) return true;

  // Khớp tiền tố diễn đạt tự nhiên (VD "đáp án là ...") cho từ khóa chữ, chặn nhồi nhiều đáp án
  if (t.length >= 2 && !Number.isFinite(tNum) && u.length <= t.length + 14) {
    const strippedPrefix = uAscii.replace(/^(dap an la|dap an|ket qua la|ket qua|la)\s+/, '').trim();
    if (strippedPrefix === tAscii) return true;
  }

  return false;
}

/**
 * Xác định điểm tối đa của 1 câu theo thang chuẩn THPT 2025 của Bộ GD&ĐT.
 * - Ưu tiên `question.points` nếu giáo viên chỉ định cụ thể.
 * - Phần I (MCQ): 0.25đ | Phần II (Đúng/Sai 4 ý): 1.0đ | Phần III (Trả lời ngắn): 0.5đ (Toán) / 0.25đ (môn khác).
 * @param {import('../services/data.service.js').Question} question
 * @param {string} [subjectId]
 * @returns {number}
 */
export function getQuestionMaxPoints(question, subjectId = '') {
  const customPts = Number(question?.points);
  if (Number.isFinite(customPts) && customPts > 0) return customPts;
  if (question?.type === 'truefalse') return 1.0;
  if (question?.type === 'mcq') return 0.25;
  const subj = String(subjectId || question?.subjectId || '').toLowerCase();
  const keyPrefix = String(question?.key || question?.id || '').toUpperCase();
  const isMath = subj === 'toan' || keyPrefix.startsWith('TOAN-');
  return isMath ? 0.5 : 0.25;
}

/**
 * Chấm điểm 1 câu hỏi.
 * - MCQ / Short: đúng được 1.0 điểm, sai 0 điểm.
 * - TrueFalse (4 ý a, b, c, d): đúng 1 ý = 0.1đ, 2 ý = 0.25đ, 3 ý = 0.5đ, 4 ý = 1.0đ.
 * @param {import('../services/data.service.js').Question} question
 * @param {any} userAnswer
 * @returns {{
 *   answered: boolean,
 *   isFullyAnswered: boolean,
 *   isCorrect: boolean,
 *   points: number,
 *   maxPoints: number,
 *   correctCount?: number,
 *   totalStatements?: number,
 *   correctDisplay: string
 * }}
 */
export function gradeQuestion(question, userAnswer, opts = {}) {
  const maxPoints = getQuestionMaxPoints(question, opts.subjectId);

  if (question.type === 'truefalse' && Array.isArray(question.statements) && question.statements.length > 0) {
    const stmts = question.statements;
    const ansObj = userAnswer && typeof userAnswer === 'object' ? userAnswer : {};
    let answeredCount = 0;
    let correctCount = 0;

    stmts.forEach((s) => {
      const picked = ansObj[s.id];
      if (typeof picked === 'boolean') {
        answeredCount += 1;
        if (picked === s.answer) {
          correctCount += 1;
        }
      }
    });

    const totalStatements = stmts.length;
    const answered = answeredCount > 0;
    const isFullyAnswered = answeredCount === totalStatements;
    const isCorrect = correctCount === totalStatements;

    let ratio = 0;
    if (totalStatements === 4) {
      ratio = TF_POINTS_MAP[correctCount] ?? 0;
    } else if (totalStatements > 0) {
      ratio = correctCount / totalStatements;
    }
    const points = Math.round(ratio * maxPoints * 1000) / 1000;

    const correctDisplay = stmts
      .map((s) => `${s.id}) ${s.answer ? 'Đúng' : 'Sai'}`)
      .join(' · ');

    return {
      answered,
      isFullyAnswered,
      isCorrect,
      points,
      maxPoints,
      correctCount,
      totalStatements,
      correctDisplay,
    };
  }

  const answered = isAnswered(userAnswer, question);

  if (question.type === 'mcq') {
    const correctPos = question.options.findIndex((o) => o.index === question.answer);
    const correctOpt = correctPos >= 0 ? question.options[correctPos] : null;
    const letter = correctPos >= 0 ? String.fromCharCode(65 + correctPos) : '';
    const correctDisplay = correctOpt
      ? (correctOpt.text ? `${letter ? `${letter}. ` : ''}${correctOpt.text}` : (letter ? `Phương án ${letter}` : ''))
      : '';
    const isCorrect = answered && Number(userAnswer) === Number(question.answer);
    return {
      answered,
      isFullyAnswered: answered,
      isCorrect,
      points: isCorrect ? maxPoints : 0,
      maxPoints,
      correctDisplay,
    };
  }

  // Câu trả lời ngắn (question.answer là mảng các đáp án chấp nhận)
  const acceptedList = Array.isArray(question.answer) ? question.answer : [question.answer];
  const correctDisplay = acceptedList.join(' / ');
  const isCorrect = answered && acceptedList.some((target) => matchShortKeyword(String(userAnswer), String(target), question.tolerance));

  return {
    answered,
    isFullyAnswered: answered,
    isCorrect,
    points: isCorrect ? maxPoints : 0,
    maxPoints,
    correctDisplay,
  };
}

/**
 * Chấm toàn bộ bài làm và tổng hợp thống kê cho màn hình Kết quả & Lịch sử.
 * `wrongIds` bao gồm cả câu làm sai / chưa đủ điểm tối đa và câu bỏ trống để tính năng
 * "Chỉ làm lại những câu sai" không bỏ sót câu nào.
 * @param {Array<import('../services/data.service.js').Question>} questions
 * @param {Object<string, any>} answers  Map `question.key` -> câu trả lời
 * @returns {{
 *   total: number,
 *   correct: number,
 *   wrong: number,
 *   unanswered: number,
 *   earnedPoints: number,
 *   score: number,
 *   percent: number,
 *   wrongIds: string[],
 *   details: Object<string, any>
 * }}
 */
export function gradeQuiz(questions, answers = {}, opts = {}) {
  const total = Array.isArray(questions) ? questions.length : 0;
  let correct = 0;
  let wrong = 0;
  let partial = 0;
  let unanswered = 0;
  let rawPoints = 0;
  let totalMaxPoints = 0;
  /** @type {string[]} */
  const wrongIds = [];
  /** @type {Object<string, any>} */
  const details = {};

  let idx = 0;
  for (const q of questions || []) {
    const qKey = q.key ?? q.id ?? `q_${idx}`;
    const userAnswer = answers[qKey];
    const res = gradeQuestion(q, userAnswer, opts);
    const detailKey = Object.prototype.hasOwnProperty.call(details, qKey) ? `${qKey}#${idx}` : qKey;
    details[detailKey] = { ...res, userAnswer };
    idx += 1;
    rawPoints += res.points;
    totalMaxPoints += res.maxPoints;

    if (!res.answered) {
      unanswered += 1;
      wrongIds.push(qKey);
    } else if (res.isCorrect) {
      correct += 1;
    } else {
      wrong += 1;
      if (q.type === 'truefalse' && res.points > 0) {
        partial += 1;
      }
      wrongIds.push(qKey);
    }
  }

  const earnedPoints = Math.round(rawPoints * 100) / 100;
  const maxPoints = Math.round(totalMaxPoints * 100) / 100;
  const score = totalMaxPoints > 0 ? Math.round((rawPoints / totalMaxPoints) * 1000) / 100 : 0;
  const percent = totalMaxPoints > 0 ? Math.round((rawPoints / totalMaxPoints) * 100) : 0;

  return {
    total,
    correct,
    wrong,
    partial,
    unanswered,
    earnedPoints,
    maxPoints,
    score,
    percent,
    wrongIds,
    details,
  };
}
