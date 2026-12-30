/* ==========================================================================
   js/quiz/shuffle.js — Thuật toán xáo trộn Fisher-Yates có khóa vị trí
   - Mọi phần tử có thuộc tính `shuffle: false` sẽ được giữ nguyên đúng
     chỉ số (index) ban đầu trong mảng.
   - Chỉ các phần tử được phép xáo trộn mới hoán đổi vị trí cho nhau.
   - Bảo toàn nguyên khối các Nhóm Dữ Kiện Chung (`groupId` + `stimulus`):
     khi đảo đề, cả nhóm di chuyển cùng nhau và giữ nguyên thứ tự nội bộ.
   Dev by Thkc
   ========================================================================== */

import { buildAtomicQuestionUnits } from './stimulus-group.js';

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
    ...(q.stimulus && typeof q.stimulus === 'object' ? { stimulus: { ...q.stimulus } } : {}),
    options: Array.isArray(q.options)
      ? q.options.map((opt, idx) => (
          typeof opt === 'string'
            ? { text: opt, shuffle: true, index: idx }
            : { ...opt, index: typeof opt?.index === 'number' ? opt.index : idx }
        ))
      : [],
    statements: Array.isArray(q.statements) ? q.statements.map((s) => ({ ...s })) : undefined,
  }));

  const getQuestionPart = getQuestionPartNumber;

  const shuffleBucketAtomic = (bucket) => {
    const units = buildAtomicQuestionUnits(bucket);
    const shuffledUnits = shuffleWithLockedPositions(units, (u) => !u.locked);
    return shuffledUnits.flatMap((u) => u.items);
  };

  let orderedQuestions = cloned;
  if (shuffleQuestions) {
    // Đảo câu hỏi trong nội bộ từng Phần I, II, III — giữ nguyên thứ tự các Phần
    // và đảo NGUYÊN NHÓM đối với các câu chung dữ kiện (giữ đúng thứ tự nội bộ nhóm)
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
      ...shuffleBucketAtomic(partBuckets.get(1)),
      ...shuffleBucketAtomic(partBuckets.get(2)),
      ...shuffleBucketAtomic(partBuckets.get(3)),
      ...[...extraBuckets.values()].flatMap((b) => shuffleBucketAtomic(b)),
    ];
  } else if (cloned.some((q) => q?.groupId && q?.stimulus)) {
    // Không đảo câu hỏi nhưng vẫn đảm bảo câu cùng nhóm nằm liền kề đúng thứ tự nội bộ
    orderedQuestions = buildAtomicQuestionUnits(cloned).flatMap((u) => u.items);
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

export function getQuestionPartNumber(q) {
  const p = Number(q?.part);
  if (p === 1 || p === 2 || p === 3) return p;
  if (q?.type === 'truefalse') return 2;
  if (q?.type === 'short') return 3;
  return 1;
}

export function countQuestionsByPart(questions = []) {
  const counts = { part1: 0, part2: 0, part3: 0, total: 0 };
  if (!Array.isArray(questions)) return counts;
  for (const q of questions) {
    const p = getQuestionPartNumber(q);
    if (p === 2) counts.part2 += 1;
    else if (p === 3) counts.part3 += 1;
    else counts.part1 += 1;
    counts.total += 1;
  }
  return counts;
}

export function normalizeRandomDrawConfig(rawConfig, questionsOrCounts = []) {
  const poolCounts = Array.isArray(questionsOrCounts)
    ? countQuestionsByPart(questionsOrCounts)
    : {
        part1: Math.max(0, Math.floor(Number(questionsOrCounts?.part1) || 0)),
        part2: Math.max(0, Math.floor(Number(questionsOrCounts?.part2) || 0)),
        part3: Math.max(0, Math.floor(Number(questionsOrCounts?.part3) || 0)),
        total: Math.max(0, Math.floor(Number(questionsOrCounts?.total) || 0)),
      };
  if (!Array.isArray(questionsOrCounts)) {
    poolCounts.total = poolCounts.part1 + poolCounts.part2 + poolCounts.part3;
  }
  if (!rawConfig || typeof rawConfig !== 'object' || !rawConfig.enabled) {
    return {
      enabled: false,
      part1: poolCounts.part1,
      part2: poolCounts.part2,
      part3: poolCounts.part3,
      drawTotal: poolCounts.total,
      poolCounts,
    };
  }
  const clamp = (val, max) => Math.max(0, Math.min(max, Math.floor(Number(val) || 0)));
  let part1 = clamp(rawConfig.part1, poolCounts.part1);
  let part2 = clamp(rawConfig.part2, poolCounts.part2);
  let part3 = clamp(rawConfig.part3, poolCounts.part3);
  if (part1 + part2 + part3 < 1 && poolCounts.total >= 1) {
    if (poolCounts.part1 > 0) part1 = 1;
    else if (poolCounts.part2 > 0) part2 = 1;
    else if (poolCounts.part3 > 0) part3 = 1;
  }
  return {
    enabled: true,
    part1,
    part2,
    part3,
    drawTotal: part1 + part2 + part3,
    poolCounts,
  };
}

export function sampleQuestionsByPartConfig(questions = [], rawConfig = null) {
  if (!Array.isArray(questions) || questions.length === 0) return [];
  const cfg = normalizeRandomDrawConfig(rawConfig, questions);
  if (!cfg.enabled || cfg.drawTotal >= questions.length) {
    return [...questions];
  }
  const buckets = { 1: [], 2: [], 3: [] };
  for (const q of questions) {
    buckets[getQuestionPartNumber(q)].push(q);
  }
  const pickRandom = (arr, k) => {
    if (k <= 0 || arr.length === 0) return [];
    if (k >= arr.length) return buildAtomicQuestionUnits(arr).flatMap((u) => u.items);

    const units = buildAtomicQuestionUnits(arr);
    const hasGroups = units.some((u) => u.kind === 'group' && u.items.length > 1);
    if (!hasGroups) {
      const copy = [...arr];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = copy[i];
        copy[i] = copy[j];
        copy[j] = tmp;
      }
      return copy.slice(0, k);
    }

    // Xáo trộn các đơn vị nguyên tử (nhóm giữ nguyên khối) rồi chọn đủ k câu không xé lẻ nhóm
    for (let i = units.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = units[i];
      units[i] = units[j];
      units[j] = tmp;
    }
    const chosen = [];
    for (const unit of units) {
      if (chosen.length + unit.items.length <= k) {
        chosen.push(...unit.items);
      }
      if (chosen.length >= k) break;
    }
    if (chosen.length === 0 && units.length > 0) {
      const smallest = [...units].sort((a, b) => a.items.length - b.items.length)[0];
      chosen.push(...smallest.items.slice(0, k));
    }
    return chosen;
  };
  return [
    ...pickRandom(buckets[1], cfg.part1),
    ...pickRandom(buckets[2], cfg.part2),
    ...pickRandom(buckets[3], cfg.part3),
  ];
}
