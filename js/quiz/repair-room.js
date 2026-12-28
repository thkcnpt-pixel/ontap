/* ==========================================================================
   js/quiz/repair-room.js — Phòng chữa bài thông minh (màn hình Kết quả)
   - Phân tách bài chưa đạt thành 3 nhóm rời nhau (không đếm trùng):
     1) wrong: Câu sai hoàn toàn (0 điểm)
     2) partial_tf: Câu Đúng/Sai đạt điểm thành phần (chưa trọn điểm)
     3) unanswered: Câu bỏ trống (chưa trả lời)
     cùng nhóm gộp all_unmet (= wrong ∪ partial_tf ∪ unanswered).
   - Tính điểm mất chính xác theo thang chấm từng câu của grader.js bằng đơn vị
     milli-điểm nguyên để tránh sai số dấu phẩy động và bảo đảm tổng điểm mất
     3 nhóm khớp tuyệt đối tổng điểm mất toàn bài.
   - Ưu tiên câu "Chắc chắn" (certainty === 'sure') nhưng sai/chưa trọn điểm
     chỉ dựa trên dữ liệu thực ghi nhận được; không suy đoán khi thiếu dữ liệu.
   - Tôn trọng tuyệt đối quyền xem điểm/đáp án, bảo mật đề chưa công bố,
     chế độ không cho làm lại và luồng riêng của Lộ trình 9+.
   Dev by Thkc
   ========================================================================== */

import { gradeQuestion } from './grader.js';
import { escapeHtml } from '../core/dom.js';

export const REPAIR_GROUPS = Object.freeze({
  ALL_UNMET: 'all_unmet',
  WRONG: 'wrong',
  UNANSWERED: 'unanswered',
  PARTIAL_TF: 'partial_tf',
  CONFIDENT_WRONG: 'confident_wrong',
});

const VALID_CERTAINTY = new Set(['sure', 'unsure', 'guess']);

const REPAIR_MODE_META = Object.freeze({
  [REPAIR_GROUPS.ALL_UNMET]: Object.freeze({
    id: REPAIR_GROUPS.ALL_UNMET,
    label: 'Tất cả chưa đạt',
    shortLabel: 'Tất cả chưa đạt',
    quizLabel: 'Chữa bài · Tất cả chưa đạt',
  }),
  [REPAIR_GROUPS.WRONG]: Object.freeze({
    id: REPAIR_GROUPS.WRONG,
    label: 'Riêng câu sai (0 điểm)',
    shortLabel: 'Câu sai (0đ)',
    quizLabel: 'Chữa bài · Câu sai',
  }),
  [REPAIR_GROUPS.UNANSWERED]: Object.freeze({
    id: REPAIR_GROUPS.UNANSWERED,
    label: 'Riêng câu bỏ trống',
    shortLabel: 'Bỏ trống',
    quizLabel: 'Chữa bài · Câu bỏ trống',
  }),
  [REPAIR_GROUPS.PARTIAL_TF]: Object.freeze({
    id: REPAIR_GROUPS.PARTIAL_TF,
    label: 'Đúng/Sai chưa trọn điểm',
    shortLabel: 'Đ/S chưa trọn điểm',
    quizLabel: 'Chữa bài · Đúng/Sai chưa trọn điểm',
  }),
  [REPAIR_GROUPS.CONFIDENT_WRONG]: Object.freeze({
    id: REPAIR_GROUPS.CONFIDENT_WRONG,
    label: 'Tự tin nhưng sai',
    shortLabel: 'Tự tin nhưng sai',
    quizLabel: 'Chữa bài · Tự tin nhưng sai',
  }),
});

const ICON_WRENCH = '<svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>';
const ICON_ALERT = '<svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>';
const ICON_CHECK = '<svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';
const ICON_FILTER = '<svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>';
const ICON_PLAY = '<svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3"/></svg>';

function toMilli(val) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n * 1000) : 0;
}

function fromMilli(milli, decimals = 2) {
  const factor = Math.pow(10, decimals);
  return Math.round((milli / 1000) * factor) / factor;
}

/**
 * Định dạng số điểm gọn theo chuẩn tiếng Việt (VD: 0,75 | 1 | 2,5).
 * @param {number} value
 * @returns {string}
 */
export function formatPointValue(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 100) / 100;
  return String(rounded).replace('.', ',');
}

/**
 * Kiểm tra chặt quyền xem phân tích điểm mất và quyền mở phiên luyện chữa bài.
 * Tuyệt đối không lộ kết quả hay phân nhóm đúng/sai khi đề chưa công bố hoặc bị khóa đáp án.
 * @param {Object|null|undefined} result
 */
export function getRepairRoomPermissions(result) {
  if (!result || typeof result !== 'object') {
    return {
      isDeferred: false,
      canShowScore: false,
      canShowAnswers: false,
      canViewAnalysis: false,
      canRetake: false,
      reason: 'Chưa có dữ liệu kết quả bài làm.',
    };
  }

  const questions = Array.isArray(result.questions) ? result.questions : [];
  const hasStrippedAnswers = Boolean(result.assignmentId) && questions.some(
    (q) => q && q.answer === undefined && !(Array.isArray(q.statements) && q.statements.some((s) => typeof s?.answer === 'boolean'))
  );
  const isDeferred = Boolean(result.deferredGrading) || hasStrippedAnswers;
  const isHidden = result.hidden === true;
  const scoreVis = result.scoreVisibility || 'immediate';
  const answerVis = result.answerVisibility || 'immediate';
  const released = result.resultsReleased === true;

  const canShowScore = !isDeferred && !isHidden && scoreVis !== 'hidden'
    && (!result.assignmentId || released || scoreVis === 'immediate');

  const canShowAnswers = !isDeferred && !isHidden && answerVis !== 'never' && answerVis !== 'hidden'
    && (!result.assignmentId || answerVis === 'immediate' || answerVis === 'instant' || (answerVis === 'after_release' && released));

  const canViewAnalysis = Boolean(canShowScore && canShowAnswers);

  let reason = null;
  if (!canViewAnalysis) {
    reason = isDeferred
      ? 'Bài nộp đang chờ chấm và công bố kết quả.'
      : 'Điểm hoặc đáp án của đề đang bị khóa cho đến khi giáo viên công bố.';
  } else if (result.roadmapId) {
    reason = 'Bài thuộc Lộ trình 9+ sử dụng quy trình chữa lỗi riêng để bảo toàn tiến độ lộ trình.';
  } else if (result.assignmentId && result.allowRetake === false) {
    reason = 'Đề lớp này không cho phép làm lại. Bạn vẫn có thể xem phân tích điểm mất và lọc xem lại từng nhóm câu.';
  }

  const canRetake = canViewAnalysis
    && !result.roadmapId
    && !(Boolean(result.assignmentId) && result.allowRetake === false);

  return {
    isDeferred,
    canShowScore,
    canShowAnswers,
    canViewAnalysis,
    canRetake,
    reason,
  };
}

function summarizeBucket(items, totalMaxMilli, totalLostMilli, { isSubset = false } = {}) {
  let maxMilli = 0;
  let earnedMilli = 0;
  let lostMilli = 0;
  let confidentWrongCount = 0;
  const keys = [];

  for (const item of items) {
    maxMilli += item.maxMilli;
    earnedMilli += item.earnedMilli;
    lostMilli += item.lostMilli;
    if (item.isConfidentWrong) confidentWrongCount += 1;
    keys.push(item.key);
  }

  const lostScale10 = totalMaxMilli > 0
    ? Math.round(((lostMilli / totalMaxMilli) * 10) * 100) / 100
    : 0;
  const shareOfLostPercent = totalLostMilli > 0
    ? Math.round((lostMilli / totalLostMilli) * 100)
    : 0;

  return {
    count: items.length,
    maxMilli,
    earnedMilli,
    lostMilli,
    maxPoints: fromMilli(maxMilli),
    earnedPoints: fromMilli(earnedMilli),
    lostPoints: fromMilli(lostMilli),
    lostScale10,
    shareOfLostPercent,
    confidentWrongCount,
    isSubset,
    keys,
  };
}

/**
 * Phân tích bài làm cho Phòng chữa bài thông minh:
 * - Phân hoạch mọi câu thành 4 nhóm rời nhau: correct, wrong, partial_tf, unanswered.
 * - Nhóm all_unmet = wrong ∪ partial_tf ∪ unanswered (tổng điểm mất khớp tuyệt đối, không đếm trùng).
 * - Tập con ưu tiên confident_wrong chỉ gắn khi dữ liệu thực certainty[qKey] === 'sure' và câu đã trả lời nhưng chưa trọn điểm.
 * @param {Object|null|undefined} result
 */
export function analyzeRepairResult(result) {
  const permissions = getRepairRoomPermissions(result);
  if (!permissions.canViewAnalysis) {
    const emptyBucket = summarizeBucket([], 0, 0);
    return {
      accessible: false,
      permissions,
      subjectId: result?.subjectId || null,
      totalQuestions: 0,
      correctCount: 0,
      totalMaxMilli: 0,
      totalEarnedMilli: 0,
      totalLostMilli: 0,
      totalMaxPoints: 0,
      totalEarnedPoints: 0,
      totalLostPoints: 0,
      scale10Earned: 0,
      scale10Lost: 0,
      isTenPointRawScale: false,
      hasCertaintyData: false,
      certaintyRecordedCount: 0,
      confidentWrongCount: 0,
      confidentWrongLostPoints: 0,
      items: [],
      itemByDetailKey: {},
      groups: {
        wrong: emptyBucket,
        partial_tf: emptyBucket,
        unanswered: emptyBucket,
        all_unmet: emptyBucket,
        confident_wrong: { ...emptyBucket, isSubset: true },
      },
    };
  }

  const questions = Array.isArray(result.questions) ? result.questions : [];
  const answers = result.answers && typeof result.answers === 'object' ? result.answers : {};
  const details = result.details && typeof result.details === 'object' ? result.details : {};
  const certaintyMap = result.certainty && typeof result.certainty === 'object' ? result.certainty : null;

  const seenKeys = new Set();
  const items = [];
  const itemByDetailKey = Object.create(null);

  let totalMaxMilli = 0;
  let totalEarnedMilli = 0;
  let totalLostMilli = 0;
  let correctCount = 0;
  let certaintyRecordedCount = 0;

  for (let idx = 0; idx < questions.length; idx += 1) {
    const q = questions[idx];
    if (!q || typeof q !== 'object') continue;

    const qKey = String(q.key ?? q.id ?? `q_${idx}`);
    const detailKey = seenKeys.has(qKey) ? `${qKey}#${idx}` : qKey;
    seenKeys.add(qKey);

    const userAnswer = answers[qKey];
    const cachedDetail = details[detailKey];
    const hasValidDetail = cachedDetail
      && typeof cachedDetail === 'object'
      && typeof cachedDetail.points === 'number'
      && Number.isFinite(cachedDetail.points)
      && typeof cachedDetail.maxPoints === 'number'
      && Number.isFinite(cachedDetail.maxPoints)
      && typeof cachedDetail.isCorrect === 'boolean'
      && typeof cachedDetail.answered === 'boolean';

    const grade = hasValidDetail
      ? cachedDetail
      : gradeQuestion(q, userAnswer, { subjectId: result.subjectId });

    const maxMilli = Math.max(0, toMilli(grade.maxPoints));
    const earnedMilli = Math.min(maxMilli, Math.max(0, toMilli(grade.points)));
    const lostMilli = Math.max(0, maxMilli - earnedMilli);

    totalMaxMilli += maxMilli;
    totalEarnedMilli += earnedMilli;
    totalLostMilli += lostMilli;

    let group;
    if (!grade.answered) {
      group = REPAIR_GROUPS.UNANSWERED;
    } else if (grade.isCorrect) {
      group = 'correct';
      correctCount += 1;
    } else if (q.type === 'truefalse' && earnedMilli > 0) {
      group = REPAIR_GROUPS.PARTIAL_TF;
    } else {
      group = REPAIR_GROUPS.WRONG;
    }

    const rawCert = certaintyMap ? certaintyMap[qKey] : null;
    const certainty = typeof rawCert === 'string' && VALID_CERTAINTY.has(rawCert) ? rawCert : null;
    if (certainty) certaintyRecordedCount += 1;

    // Chỉ đánh dấu tự tin nhưng sai khi có dữ liệu thực certainty === 'sure' và học sinh đã trả lời nhưng chưa đạt trọn điểm
    const isConfidentWrong = Boolean(certainty === 'sure' && grade.answered && !grade.isCorrect);

    const entry = {
      index: idx,
      key: qKey,
      detailKey,
      question: q,
      type: q.type || 'mcq',
      part: Number(q.part) || (q.type === 'truefalse' ? 2 : q.type === 'short' ? 3 : 1),
      group,
      answered: Boolean(grade.answered),
      isFullyAnswered: Boolean(grade.isFullyAnswered),
      isCorrect: Boolean(grade.isCorrect),
      maxMilli,
      earnedMilli,
      lostMilli,
      maxPoints: fromMilli(maxMilli),
      earnedPoints: fromMilli(earnedMilli),
      lostPoints: fromMilli(lostMilli),
      correctCount: grade.correctCount,
      totalStatements: grade.totalStatements,
      certainty,
      isConfidentWrong,
    };

    items.push(entry);
    itemByDetailKey[detailKey] = entry;
  }

  const wrongItems = items.filter((it) => it.group === REPAIR_GROUPS.WRONG);
  const partialTfItems = items.filter((it) => it.group === REPAIR_GROUPS.PARTIAL_TF);
  const unansweredItems = items.filter((it) => it.group === REPAIR_GROUPS.UNANSWERED);
  const allUnmetItems = items.filter((it) => it.group !== 'correct');
  const confidentWrongItems = allUnmetItems.filter((it) => it.isConfidentWrong);

  const wrongBucket = summarizeBucket(wrongItems, totalMaxMilli, totalLostMilli);
  const partialTfBucket = summarizeBucket(partialTfItems, totalMaxMilli, totalLostMilli);
  const unansweredBucket = summarizeBucket(unansweredItems, totalMaxMilli, totalLostMilli);
  const allUnmetBucket = summarizeBucket(allUnmetItems, totalMaxMilli, totalLostMilli);
  const confidentWrongBucket = summarizeBucket(confidentWrongItems, totalMaxMilli, totalLostMilli, { isSubset: true });

  const scale10Earned = totalMaxMilli > 0
    ? Math.round(((totalEarnedMilli / totalMaxMilli) * 10) * 100) / 100
    : 0;
  const scale10Lost = totalMaxMilli > 0
    ? Math.round(Math.max(0, 10 - scale10Earned) * 100) / 100
    : 0;

  return {
    accessible: true,
    permissions,
    subjectId: result.subjectId || null,
    totalQuestions: items.length,
    correctCount,
    totalMaxMilli,
    totalEarnedMilli,
    totalLostMilli,
    totalMaxPoints: fromMilli(totalMaxMilli),
    totalEarnedPoints: fromMilli(totalEarnedMilli),
    totalLostPoints: fromMilli(totalLostMilli),
    scale10Earned,
    scale10Lost,
    isTenPointRawScale: Math.abs(totalMaxMilli - 10000) <= 10,
    hasCertaintyData: certaintyRecordedCount > 0,
    certaintyRecordedCount,
    confidentWrongCount: confidentWrongBucket.count,
    confidentWrongLostPoints: confidentWrongBucket.lostPoints,
    items,
    itemByDetailKey,
    groups: {
      wrong: wrongBucket,
      partial_tf: partialTfBucket,
      unanswered: unansweredBucket,
      all_unmet: allUnmetBucket,
      confident_wrong: confidentWrongBucket,
    },
  };
}

/**
 * Kiểm tra 1 mục câu hỏi có khớp chế độ lọc xem lại hay không.
 * @param {{group?: string, isConfidentWrong?: boolean}} item
 * @param {string} filterMode
 * @returns {boolean}
 */
export function matchesReviewFilter(item, filterMode = 'all') {
  if (!filterMode || filterMode === 'all') return true;
  const group = item?.group || '';
  if (filterMode === REPAIR_GROUPS.ALL_UNMET) return group !== 'correct';
  if (filterMode === REPAIR_GROUPS.WRONG) return group === REPAIR_GROUPS.WRONG;
  if (filterMode === REPAIR_GROUPS.UNANSWERED) return group === REPAIR_GROUPS.UNANSWERED;
  if (filterMode === REPAIR_GROUPS.PARTIAL_TF) return group === REPAIR_GROUPS.PARTIAL_TF;
  if (filterMode === REPAIR_GROUPS.CONFIDENT_WRONG) return Boolean(item?.isConfidentWrong);
  return true;
}

/**
 * Trích xuất danh sách câu hỏi cho phiên luyện chữa bài theo nhóm đã chọn.
 * - Khi `prioritizeConfidentWrong` bật VÀ bài làm có dữ liệu `certainty` thực:
 *   đưa các câu `isConfidentWrong === true` lên đầu theo thứ tự gốc ổn định.
 * - Khi thiếu dữ liệu tự tin: giữ nguyên thứ tự gốc, không suy đoán.
 * @param {ReturnType<typeof analyzeRepairResult>} analysis
 * @param {string} [mode='all_unmet']
 * @param {{prioritizeConfidentWrong?: boolean}} [opts]
 */
export function selectRepairQuestions(analysis, mode = REPAIR_GROUPS.ALL_UNMET, opts = {}) {
  const safeMode = REPAIR_MODE_META[mode] ? mode : REPAIR_GROUPS.ALL_UNMET;
  const meta = REPAIR_MODE_META[safeMode];

  if (!analysis?.accessible || !analysis.permissions?.canRetake) {
    return {
      mode: safeMode,
      label: meta.quizLabel,
      shortLabel: meta.shortLabel,
      questions: [],
      keys: [],
      prioritizedCount: 0,
      hasCertaintyPriority: false,
      blocked: true,
      reason: analysis?.permissions?.reason || 'Không đủ quyền luyện lại bài này.',
    };
  }

  const matched = analysis.items.filter((item) => matchesReviewFilter(item, safeMode));
  const wantPriority = opts.prioritizeConfidentWrong !== false;

  let ordered = matched;
  let prioritizedCount = 0;

  if (wantPriority && analysis.hasCertaintyData) {
    const confidentFirst = [];
    const rest = [];
    for (const item of matched) {
      if (item.isConfidentWrong) confidentFirst.push(item);
      else rest.push(item);
    }
    prioritizedCount = confidentFirst.length;
    ordered = [...confidentFirst, ...rest];
  }

  return {
    mode: safeMode,
    label: meta.quizLabel,
    shortLabel: meta.shortLabel,
    questions: ordered.map((item) => item.question),
    keys: ordered.map((item) => item.key),
    prioritizedCount,
    hasCertaintyPriority: prioritizedCount > 0,
    blocked: false,
    reason: null,
  };
}

/**
 * Dựng giao diện Phòng chữa bài thông minh trên màn hình Kết quả.
 * Tự ẩn và xóa sạch DOM nếu người dùng chưa có quyền xem điểm/đáp án.
 * @param {HTMLElement|null} containerEl
 * @param {Object} result
 * @param {{
 *   onStartRepair?: (selection: ReturnType<typeof selectRepairQuestions>, opts: {mode: string, prioritizeConfidentWrong: boolean}) => void,
 *   onFilterReview?: (filterMode: string, meta: {label: string, count: number}) => void,
 * }} [callbacks]
 * @returns {ReturnType<typeof analyzeRepairResult>}
 */
export function renderRepairRoomPanel(containerEl, result, callbacks = {}) {
  const analysis = analyzeRepairResult(result);
  if (!containerEl) return analysis;

  if (!analysis.accessible) {
    containerEl._syncRepairReviewFilter = null;
    containerEl.hidden = true;
    containerEl.innerHTML = '';
    return analysis;
  }

  const { groups, permissions } = analysis;
  const totalUnmet = groups.all_unmet.count;

  containerEl.hidden = false;

  if (totalUnmet === 0) {
    containerEl._syncRepairReviewFilter = null;
    containerEl.innerHTML = `
      <div class="repair-room__head">
        <div class="repair-room__title-wrap">
          <h2 id="h-repair-room" class="panel__title">${ICON_WRENCH}<span>Phòng chữa bài thông minh</span></h2>
          <span class="repair-pill repair-pill--ok">${ICON_CHECK} Đạt trọn ${escapeHtml(formatPointValue(analysis.totalMaxPoints))} điểm</span>
        </div>
      </div>
      <p class="small muted repair-room__perfect">Bạn không bị mất điểm ở câu nào trong bài này. Không có câu cần chữa lại.</p>
    `;
    return analysis;
  }

  const lostRawText = `${formatPointValue(analysis.totalLostPoints)} / ${formatPointValue(analysis.totalMaxPoints)} điểm`;
  const scale10Suffix = !analysis.isTenPointRawScale && analysis.totalMaxPoints > 0
    ? ` (quy đổi -${formatPointValue(analysis.scale10Lost)} đ/10)`
    : '';

  const wrongPct = analysis.totalLostMilli > 0
    ? Math.max(0, Math.min(100, (groups.wrong.lostMilli / analysis.totalLostMilli) * 100))
    : 0;
  const partialPct = analysis.totalLostMilli > 0
    ? Math.max(0, Math.min(100, (groups.partial_tf.lostMilli / analysis.totalLostMilli) * 100))
    : 0;
  const unansweredPct = analysis.totalLostMilli > 0
    ? Math.max(0, 100 - wrongPct - partialPct)
    : 0;

  const partialSubnote = groups.partial_tf.count > 0
    ? `Đã giữ +${formatPointValue(groups.partial_tf.earnedPoints)}đ thành phần · còn thiếu ${formatPointValue(groups.partial_tf.lostPoints)}đ`
    : 'Không có câu Đúng/Sai đạt điểm thành phần';

  let certaintyHtml = '';
  if (analysis.hasCertaintyData && analysis.confidentWrongCount > 0) {
    certaintyHtml = `
      <div class="repair-certainty repair-certainty--warn" role="region" aria-label="Ưu tiên câu tự tin nhưng sai">
        <div class="repair-certainty__head">
          <span class="repair-certainty__title">${ICON_ALERT} Ưu tiên dữ liệu thực: <strong>${analysis.confidentWrongCount} câu</strong> chọn "Chắc chắn" nhưng chưa đạt</span>
          <span class="repair-certainty__loss">-${escapeHtml(formatPointValue(analysis.confidentWrongLostPoints))} điểm</span>
        </div>
        <p class="xsmall muted repair-certainty__note">Tập con này đã nằm trong 3 nhóm điểm mất ở trên (không cộng trùng tổng điểm mất). Nên chữa trước để sửa điểm mù kiến thức.</p>
        ${permissions.canRetake ? `
          <label class="checkbox small repair-certainty__toggle">
            <input type="checkbox" id="repair-prioritize-confident" checked />
            <span>Ưu tiên đưa câu "Chắc chắn" nhưng sai lên đầu khi luyện lại</span>
          </label>
        ` : ''}
      </div>
    `;
  } else if (analysis.hasCertaintyData) {
    certaintyHtml = `
      <div class="repair-certainty repair-certainty--neutral">
        <span class="small muted">Đã ghi nhận mức tự tin ở ${analysis.certaintyRecordedCount}/${analysis.totalQuestions} câu · Không có câu nào chọn "Chắc chắn" nhưng sai.</span>
      </div>
    `;
  } else {
    certaintyHtml = `
      <div class="repair-certainty repair-certainty--neutral">
        <span class="small muted">Bài làm này chưa có dữ liệu mức tự tin — hệ thống giữ nguyên thứ tự gốc, không suy đoán ưu tiên.</span>
      </div>
    `;
  }

  const modeButtonsData = [
    { id: REPAIR_GROUPS.ALL_UNMET, label: 'Tất cả chưa đạt', count: groups.all_unmet.count },
    { id: REPAIR_GROUPS.WRONG, label: 'Riêng câu sai', count: groups.wrong.count },
    { id: REPAIR_GROUPS.UNANSWERED, label: 'Riêng bỏ trống', count: groups.unanswered.count },
    { id: REPAIR_GROUPS.PARTIAL_TF, label: 'Đ/S chưa trọn điểm', count: groups.partial_tf.count },
  ];
  if (analysis.hasCertaintyData && analysis.confidentWrongCount > 0) {
    modeButtonsData.push({
      id: REPAIR_GROUPS.CONFIDENT_WRONG,
      label: 'Tự tin nhưng sai',
      count: groups.confident_wrong.count,
    });
  }

  const modeButtonsHtml = modeButtonsData.map((m, i) => `
    <button
      type="button"
      class="repair-mode-btn${i === 0 ? ' is-active' : ''}"
      data-repair-mode="${escapeHtml(m.id)}"
      aria-pressed="${i === 0 ? 'true' : 'false'}"
      ${m.count === 0 ? 'disabled' : ''}
    >
      <span class="repair-mode-btn__label">${escapeHtml(m.label)}</span>
      <span class="repair-mode-btn__count">${m.count}</span>
    </button>
  `).join('');

  const verifyFormula = `${formatPointValue(groups.wrong.lostPoints)} + ${formatPointValue(groups.partial_tf.lostPoints)} + ${formatPointValue(groups.unanswered.lostPoints)} = ${formatPointValue(analysis.totalLostPoints)} điểm`;

  containerEl.innerHTML = `
    <div class="repair-room__head">
      <div class="repair-room__title-wrap">
        <h2 id="h-repair-room" class="panel__title">${ICON_WRENCH}<span>Phòng chữa bài thông minh</span></h2>
        <span class="repair-pill repair-pill--loss">Mất ${escapeHtml(lostRawText)}${escapeHtml(scale10Suffix)}</span>
      </div>
      <p class="xsmall muted repair-room__sub">Phân tích điểm mất theo đúng thang chấm từng câu, tách rời 3 nhóm không đếm trùng.</p>
    </div>

    <div class="repair-bar" role="img" aria-label="Tỉ lệ điểm mất: Câu sai ${groups.wrong.shareOfLostPercent}%, Đúng/Sai chưa trọn điểm ${groups.partial_tf.shareOfLostPercent}%, Bỏ trống ${groups.unanswered.shareOfLostPercent}%">
      <span class="repair-bar__seg repair-bar__seg--wrong" style="width:${wrongPct.toFixed(2)}%"></span>
      <span class="repair-bar__seg repair-bar__seg--partial" style="width:${partialPct.toFixed(2)}%"></span>
      <span class="repair-bar__seg repair-bar__seg--unanswered" style="width:${unansweredPct.toFixed(2)}%"></span>
    </div>

    <div class="repair-breakdown-grid">
      <article class="repair-card repair-card--wrong">
        <div class="repair-card__top">
          <span class="repair-card__dot" aria-hidden="true"></span>
          <span class="repair-card__name">Câu sai (0 điểm)</span>
          <span class="repair-card__count">${groups.wrong.count} câu</span>
        </div>
        <strong class="repair-card__loss">-${escapeHtml(formatPointValue(groups.wrong.lostPoints))} đ</strong>
        <span class="xsmall muted">${groups.wrong.shareOfLostPercent}% tổng điểm mất${!analysis.isTenPointRawScale && groups.wrong.count > 0 ? ` · -${escapeHtml(formatPointValue(groups.wrong.lostScale10))} đ/10` : ''}</span>
      </article>

      <article class="repair-card repair-card--partial">
        <div class="repair-card__top">
          <span class="repair-card__dot" aria-hidden="true"></span>
          <span class="repair-card__name">Đúng/Sai chưa trọn điểm</span>
          <span class="repair-card__count">${groups.partial_tf.count} câu</span>
        </div>
        <strong class="repair-card__loss">-${escapeHtml(formatPointValue(groups.partial_tf.lostPoints))} đ</strong>
        <span class="xsmall muted">${escapeHtml(partialSubnote)}</span>
      </article>

      <article class="repair-card repair-card--unanswered">
        <div class="repair-card__top">
          <span class="repair-card__dot" aria-hidden="true"></span>
          <span class="repair-card__name">Câu bỏ trống</span>
          <span class="repair-card__count">${groups.unanswered.count} câu</span>
        </div>
        <strong class="repair-card__loss">-${escapeHtml(formatPointValue(groups.unanswered.lostPoints))} đ</strong>
        <span class="xsmall muted">${groups.unanswered.shareOfLostPercent}% tổng điểm mất${!analysis.isTenPointRawScale && groups.unanswered.count > 0 ? ` · -${escapeHtml(formatPointValue(groups.unanswered.lostScale10))} đ/10` : ''}</span>
      </article>
    </div>

    <p class="xsmall muted repair-room__verify">Kiểm khớp không đếm trùng: ${escapeHtml(verifyFormula)} (${totalUnmet}/${analysis.totalQuestions} câu chưa đạt).</p>

    ${certaintyHtml}

    <div class="repair-selector">
      <div class="repair-selector__label small">Chọn nhóm câu để chữa hoặc lọc xem lại:</div>
      <div class="repair-mode-list" role="group" aria-label="Chọn nhóm câu chữa bài">
        ${modeButtonsHtml}
      </div>
      <p id="repair-selection-summary" class="small muted repair-selector__summary"></p>
      <div class="repair-actions">
        ${permissions.canRetake
          ? `<button type="button" id="btn-repair-start" class="btn btn--primary">${ICON_PLAY} <span>Luyện lại nhóm đã chọn (${totalUnmet} câu)</span></button>`
          : `<span class="small muted repair-readonly-note">${escapeHtml(permissions.reason || 'Chế độ chỉ xem phân tích.')}</span>`
        }
        <button type="button" id="btn-repair-filter-review" class="btn btn--ghost">${ICON_FILTER} <span>Lọc xem lại nhóm này</span></button>
      </div>
    </div>
  `;

  let selectedMode = REPAIR_GROUPS.ALL_UNMET;
  let activeReviewFilter = 'all';

  const modeBtns = [...containerEl.querySelectorAll('.repair-mode-btn')];
  const priorityChk = /** @type {HTMLInputElement|null} */ (containerEl.querySelector('#repair-prioritize-confident'));
  const summaryEl = containerEl.querySelector('#repair-selection-summary');
  const startBtn = /** @type {HTMLButtonElement|null} */ (containerEl.querySelector('#btn-repair-start'));
  const filterBtn = /** @type {HTMLButtonElement|null} */ (containerEl.querySelector('#btn-repair-filter-review'));

  const syncSelectionUI = () => {
    const bucket = groups[selectedMode] || groups.all_unmet;
    const prioritize = priorityChk ? priorityChk.checked : false;
    const meta = REPAIR_MODE_META[selectedMode] || REPAIR_MODE_META[REPAIR_GROUPS.ALL_UNMET];

    modeBtns.forEach((btn) => {
      const isActive = /** @type {HTMLElement} */ (btn).dataset.repairMode === selectedMode;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });

    const prioInBucket = prioritize && analysis.hasCertaintyData ? bucket.confidentWrongCount : 0;
    if (summaryEl) {
      if (bucket.count === 0) {
        summaryEl.textContent = 'Nhóm này không có câu nào.';
      } else if (selectedMode === REPAIR_GROUPS.CONFIDENT_WRONG) {
        summaryEl.textContent = `Tập trung chữa ${bucket.count} câu chọn "Chắc chắn" nhưng chưa đạt (mất ${formatPointValue(bucket.lostPoints)} điểm).`;
      } else if (prioInBucket > 0) {
        summaryEl.textContent = `${meta.label}: ${bucket.count} câu (-${formatPointValue(bucket.lostPoints)}đ), ưu tiên đưa ${prioInBucket} câu "Chắc chắn" nhưng sai lên đầu.`;
      } else {
        summaryEl.textContent = `${meta.label}: ${bucket.count} câu (-${formatPointValue(bucket.lostPoints)}đ), giữ nguyên thứ tự gốc.`;
      }
    }

    if (startBtn) {
      startBtn.disabled = bucket.count === 0;
      const span = startBtn.querySelector('span');
      if (span) span.textContent = `Luyện lại: ${meta.shortLabel} (${bucket.count} câu)`;
    }

    if (filterBtn) {
      filterBtn.disabled = bucket.count === 0;
      const isFilteringThis = activeReviewFilter === selectedMode;
      filterBtn.classList.toggle('is-active', isFilteringThis);
      const span = filterBtn.querySelector('span');
      if (span) {
        span.textContent = isFilteringThis
          ? 'Đang lọc xem lại · Bấm để hiện tất cả'
          : `Lọc xem lại: ${meta.shortLabel} (${bucket.count})`;
      }
    }
  };

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextMode = /** @type {HTMLElement} */ (btn).dataset.repairMode;
      if (!nextMode || btn.hasAttribute('disabled')) return;
      selectedMode = nextMode;
      syncSelectionUI();
    });
  });

  priorityChk?.addEventListener('change', () => {
    syncSelectionUI();
  });

  startBtn?.addEventListener('click', () => {
    const prioritizeConfidentWrong = priorityChk ? priorityChk.checked : false;
    const selection = selectRepairQuestions(analysis, selectedMode, { prioritizeConfidentWrong });
    if (selection.blocked || !selection.questions.length) return;
    callbacks.onStartRepair?.(selection, { mode: selectedMode, prioritizeConfidentWrong });
  });

  filterBtn?.addEventListener('click', () => {
    const bucket = groups[selectedMode] || groups.all_unmet;
    const meta = REPAIR_MODE_META[selectedMode] || REPAIR_MODE_META[REPAIR_GROUPS.ALL_UNMET];
    const nextFilter = activeReviewFilter === selectedMode ? 'all' : selectedMode;
    activeReviewFilter = nextFilter;
    syncSelectionUI();
    callbacks.onFilterReview?.(nextFilter, {
      label: nextFilter === 'all' ? 'Tất cả câu' : meta.shortLabel,
      count: nextFilter === 'all' ? analysis.totalQuestions : bucket.count,
    });
  });

  // Cho phép controller đồng bộ lại trạng thái nút lọc khi người dùng bỏ tick #review-only-wrong
  containerEl._syncRepairReviewFilter = (externalFilter) => {
    activeReviewFilter = externalFilter || 'all';
    syncSelectionUI();
  };

  syncSelectionUI();
  return analysis;
}
