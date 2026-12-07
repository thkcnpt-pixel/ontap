/* ==========================================================================
   js/quiz/shuffle.js — Thuật toán xáo trộn Fisher-Yates có khóa vị trí
   - Mọi phần tử có thuộc tính `shuffle: false` sẽ được giữ nguyên đúng
     chỉ số (index) ban đầu trong mảng.
   - Chỉ các phần tử được phép xáo trộn mới hoán đổi vị trí cho nhau.
   Dev by Thkc
   ========================================================================== */

/**
 * Xáo trộn mảng nhưng giữ nguyên vị trí các phần tử có `shuffle === false`.
 * Không làm thay đổi mảng truyền vào (trả về mảng mới).
 * @template T
 * @param {T[]} items
 * @param {(item: T) => boolean} [canShuffle] Mặc định: item?.shuffle !== false
 * @returns {T[]}
 */
export function shuffleWithLockedPositions(items, canShuffle = (item) => item?.shuffle !== false) {
  if (!Array.isArray(items) || items.length <= 1) {
    return Array.isArray(items) ? [...items] : [];
  }

  const result = [...items];
  const movableIndices = [];
  const movableValues = [];

  for (let i = 0; i < result.length; i += 1) {
    if (canShuffle(result[i])) {
      movableIndices.push(i);
      movableValues.push(result[i]);
    }
  }

  if (movableValues.length <= 1) return result;

  // Fisher-Yates chuẩn trên tập phần tử được phép di chuyển
  for (let i = movableValues.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = movableValues[i];
    movableValues[i] = movableValues[j];
    movableValues[j] = tmp;
  }

  // Đặt lại vào các vị trí khả dụng, các vị trí shuffle:false giữ nguyên
  for (let k = 0; k < movableIndices.length; k += 1) {
    result[movableIndices[k]] = movableValues[k];
  }

  return result;
}

/**
 * Chuẩn bị danh sách câu hỏi cho phiên làm bài dựa theo cài đặt:
 * - Xáo trộn thứ tự câu hỏi nếu `settings.shuffleQuestions === true`
 *   (tôn trọng `question.shuffle === false`).
 * - Xáo trộn thứ tự đáp án của từng câu MCQ nếu `settings.shuffleOptions === true`
 *   (tôn trọng `option.shuffle === false`, ví dụ "Cả A và B đều đúng").
 *   Lưu ý: mỗi option giữ nguyên `option.index` (chỉ số gốc) nên việc chấm điểm
 *   bằng `question.answer` không bị ảnh hưởng sau khi xáo.
 * @param {Array<Object>} questions
 * @param {{shuffleQuestions?: boolean, shuffleOptions?: boolean}} [settings]
 * @returns {Array<Object>}
 */
export function prepareQuizQuestions(questions, settings = {}) {
  if (!Array.isArray(questions)) return [];

  const { shuffleQuestions = false, shuffleOptions = false } = settings;

  const cloned = questions.map((q) => ({
    ...q,
    options: Array.isArray(q.options)
      ? q.options.map((opt, idx) => (
          typeof opt === 'string'
            ? { text: opt, shuffle: true, index: idx }
            : { ...opt, index: typeof opt?.index === 'number' ? opt.index : idx }
        ))
      : [],
    statements: Array.isArray(q.statements) ? q.statements.map((s) => ({ ...s })) : undefined,
  }));

  const getQuestionPart = (q) => {
    const p = Number(q?.part);
    if (p === 1 || p === 2 || p === 3) return p;
    if (q?.type === 'truefalse') return 2;
    if (q?.type === 'short') return 3;
    return 1;
  };

  let orderedQuestions = cloned;
  if (shuffleQuestions) {
    // Đảo câu hỏi trong nội bộ từng Phần I, II, III — giữ nguyên thứ tự các Phần
    const partBuckets = new Map([[1, []], [2, []], [3, []]]);
    const extraBuckets = new Map();
    for (const q of cloned) {
      const partNum = getQuestionPart(q);
      if (partBuckets.has(partNum)) {
        partBuckets.get(partNum).push(q);
      } else {
        if (!extraBuckets.has(partNum)) extraBuckets.set(partNum, []);
        extraBuckets.get(partNum).push(q);
      }
    }
    orderedQuestions = [
      ...shuffleWithLockedPositions(partBuckets.get(1), (q) => q.shuffle !== false),
      ...shuffleWithLockedPositions(partBuckets.get(2), (q) => q.shuffle !== false),
      ...shuffleWithLockedPositions(partBuckets.get(3), (q) => q.shuffle !== false),
      ...[...extraBuckets.values()].flatMap((b) => shuffleWithLockedPositions(b, (q) => q.shuffle !== false)),
    ];
  }

  if (!shuffleOptions) return orderedQuestions;

  const LETTER_REF_RE = /\b(cả|đáp án|phương án|ý)\s+[a-d]\b|\b[a-d]\s*(và|,|&|hoặc)\s*[a-d]\b|\bboth\s+[a-d]\b/i;
  const LOCK_END_RE = /(tất cả|cả\s*3|cả\s*ba|mọi)\s*.*(đều\s*(đúng|sai)|trên)|all of the above|none of the above/i;

  return orderedQuestions.map((q) => {
    if (q.type !== 'mcq' || !Array.isArray(q.options) || q.options.length <= 1) {
      return q;
    }
    const hasLetterRef = q.options.some((opt) => LETTER_REF_RE.test(String(opt?.text || '')));
    if (hasLetterRef) return q;

    return {
      ...q,
      options: shuffleWithLockedPositions(
        q.options,
        (opt) => opt.shuffle !== false && !LOCK_END_RE.test(String(opt?.text || ''))
      ),
    };
  });
}
