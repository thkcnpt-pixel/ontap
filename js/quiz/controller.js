/* ==========================================================================
   js/quiz/controller.js — Điều phối phiên làm bài & màn hình Kết quả
   - Khởi tạo bài thi (mới hoàn toàn hoặc "Chỉ làm lại những câu sai").
   - Đồng hồ đếm ngược (hoặc đếm xuôi nếu timeLimit = 0) + thanh tiến độ.
   - Chuyển đổi tức thì giữa 2 chế độ: Cuộn (scroll) <-> Từng câu (single).
   - Chế độ xem lời giải: 'instant' (hiện ngay khi chọn sai) hoặc 'after' (sau khi nộp).
   - Chấm điểm, lưu lịch sử (kèm fallback offline) và dựng màn hình Kết quả.
   Dev by Thkc
   ========================================================================== */

import { getState, setState, patchState } from '../core/state.js';
import { navigate, setLeaveGuard } from '../core/router.js';
import { escapeHtml, renderMathNow, renderSafeRichText, resetMathObserver } from '../core/dom.js';
import { saveResult } from '../services/history.service.js';
import { recordStudyActivity } from '../ui/streak.js';
import { saveSettings } from '../services/profile.service.js';
import {
  updateAiModelAfterQuiz,
  explainMistakeWithAi,
  generateAdaptiveRemedialQuiz,
  recordUserMistakeCauseInAiModel,
} from '../services/ai-diagnostic.service.js';
import {
  MISTAKE_CAUSES,
  ingestQuizResultToSrs,
  setMistakeCause,
  getMistakeCause,
} from '../services/spaced-review.service.js';
import {
  buildCbtPreSubmitReport,
  formatCbtConfirmMessage,
  syncCbtHeaderBadge,
  renderCbtResultBanner,
} from './cbt-exam-mode.js';
import {
  REPAIR_GROUPS,
  analyzeRepairResult,
  selectRepairQuestions,
  renderRepairRoomPanel,
  matchesReviewFilter,
} from './repair-room.js';

const ERRATA_ISSUE_TYPES = Object.freeze([
  { id: 'wrong_topic', label: 'Sai chuyên đề (topic)' },
  { id: 'wrong_level', label: 'Độ khó chưa sát (NB/TH/VD/VDC)' },
  { id: 'formula_display', label: 'Lỗi hiển thị công thức / hình vẽ' },
  { id: 'wrong_answer', label: 'Nghi ngờ đáp án / lời giải' },
]);
import { prepareQuizQuestions, sampleQuestionsByPartConfig } from './shuffle.js';
import { gradeQuestion, gradeQuiz, isAnswered } from './grader.js';
import {
  createQuestionCard,
  appendGroupedQuestionCards,
  syncQuestionCardState,
  renderPalette,
  updatePaletteState,
} from './renderer.js';

/** @type {number|null} */
let timerId = null;

/** Thời điểm lần cuối người dùng tương tác/chuyển câu (để tính timePerQuestion cho AI) */
let lastInteractionAt = 0;

/** Timer debounce ghi bản nháp khi đang gõ Phần 3 */
let draftSaveTimer = null;

/** Thời điểm bắt đầu bài theo đồng hồ đơn điệu (chống tua ngược giờ hệ thống) */
let monotonicAnchorMs = 0;

/** @type {Map<string, HTMLElement>} q.key -> .question-card trong màn làm bài */
const cardMap = new Map();

/** Theo dõi câu đang hiển thị ở chế độ Cuộn để đo timePerQuestion chính xác */
/** @type {IntersectionObserver|null} */
let scrollTimeObserver = null;
/** @type {number|null} */
let scrollTimeIntervalId = null;
/** @type {Map<string, number>} */
const visibleScrollCards = new Map();

/** @type {((opts: {title?: string, message: string, okText?: string}) => Promise<boolean>)|null} */
let confirmFn = null;

/** @type {((msg: string, type?: 'info'|'success'|'warning'|'error') => void)|null} */
let toastFn = null;

let boundEvents = false;
/** @type {'all'|'unanswered'|'flagged'} */
let paletteFilter = 'all';

const PALETTE_MODE_STORAGE_KEY = 'thkc_quiz_palette_mode';
/** @type {'bottom'|'side'} */
let paletteMode = 'bottom';

/**
 * Đọc chế độ vị trí Bảng câu hỏi từ localStorage (mặc định 'bottom').
 * @returns {'bottom'|'side'}
 */
function loadPaletteMode() {
  try {
    const raw = localStorage.getItem(PALETTE_MODE_STORAGE_KEY);
    return raw === 'side' ? 'side' : 'bottom';
  } catch {
    return 'bottom';
  }
}

/**
 * Áp dụng chế độ vị trí Bảng câu hỏi trên máy tính ('bottom' | 'side') mà không reset bài làm.
 * @param {'bottom'|'side'} mode
 * @param {{persist?: boolean, openOnSide?: boolean}} [opts]
 */
function applyPaletteMode(mode, { persist = true, openOnSide = false } = {}) {
  const nextMode = mode === 'side' ? 'side' : 'bottom';
  paletteMode = nextMode;

  if (persist) {
    try {
      localStorage.setItem(PALETTE_MODE_STORAGE_KEY, nextMode);
    } catch { /* bỏ qua nếu trình duyệt chặn storage */ }
  }

  const quizScreen = document.getElementById('screen-quiz');
  if (quizScreen) quizScreen.dataset.paletteMode = nextMode;

  const btn = document.getElementById('btn-quiz-palette-mode');
  if (btn) {
    const isSide = nextMode === 'side';
    const labelEl = btn.querySelector('.btn-palette-mode__label');
    if (labelEl) labelEl.textContent = isSide ? 'Bảng câu: Phải' : 'Bảng câu: Dưới';
    btn.setAttribute('aria-pressed', isSide ? 'true' : 'false');
    btn.setAttribute(
      'aria-label',
      isSide
        ? 'Vị trí bảng câu hỏi: Đang ở bên phải. Bấm để chuyển xuống dưới cùng'
        : 'Vị trí bảng câu hỏi: Đang ở dưới cùng. Bấm để chuyển sang bên phải'
    );
    btn.title = isSide
      ? 'Bảng câu hỏi đang ở bên phải — bấm để đưa xuống dưới cùng'
      : 'Bảng câu hỏi đang ở dưới cùng — bấm để đưa sang bên phải';
  }

  if (openOnSide && nextMode === 'side' && window.innerWidth >= 1024) {
    const paletteDetails = document.querySelector('#screen-quiz .palette');
    if (paletteDetails) paletteDetails.setAttribute('open', '');
  }
}

/* --------------------------------------------------------------------------
   Khởi tạo & gắn sự kiện cố định
   -------------------------------------------------------------------------- */

/**
 * Gắn sự kiện cho các nút trên màn hình Làm bài & Kết quả. Gọi 1 lần từ `app.js`.
 * @param {Object} helpers
 * @param {(opts: {title?: string, message: string, okText?: string}) => Promise<boolean>} helpers.confirm
 * @param {(msg: string, type?: 'info'|'success'|'warning'|'error') => void} helpers.toast
 */
export function initQuizController({ confirm, toast } = {}) {
  confirmFn = confirm || ((o) => Promise.resolve(window.confirm(o.message)));
  toastFn = toast || (() => {});

  if (boundEvents) return;
  boundEvents = true;

  // Toggle Cuộn <-> Từng câu ngay trên thanh Header thông minh
  const viewToggle = /** @type {HTMLInputElement} */ (document.getElementById('toggle-view-mode'));
  viewToggle?.addEventListener('change', () => {
    setViewMode(viewToggle.checked ? 'single' : 'scroll');
  });

  // Chuyển vị trí Bảng câu hỏi trên máy tính: Dưới cùng (mặc định) <-> Bên phải
  applyPaletteMode(loadPaletteMode(), { persist: false });
  const paletteModeBtn = document.getElementById('btn-quiz-palette-mode');
  paletteModeBtn?.addEventListener('click', () => {
    applyPaletteMode(paletteMode === 'side' ? 'bottom' : 'side', { persist: true, openOnSide: true });
    paletteModeBtn.blur();
  });

  // Điều hướng Từng câu
  document.getElementById('btn-prev')?.addEventListener('click', () => prevQuestion());
  document.getElementById('btn-next')?.addEventListener('click', () => nextQuestion());

  // Lọc nhanh trên Bảng câu hỏi (Tất cả / Chưa làm / Đã gắn cờ)
  document.getElementById('quiz-palette-filters')?.addEventListener('click', (e) => {
    const btn = /** @type {HTMLElement|null} */ (e.target)?.closest?.('.palette__filter');
    if (!btn) return;
    const nextFilter = btn.dataset.filter;
    if (nextFilter !== 'all' && nextFilter !== 'unanswered' && nextFilter !== 'flagged') return;
    paletteFilter = nextFilter;
    syncPaletteFilterButtons();
    updateProgressUI();
  });

  // Hỗ trợ phím tắt trên máy tính: 1-4 chọn A-D (Phần I), A/← câu trước, D/→ câu tiếp, F gắn cờ
  window.addEventListener('keydown', (e) => {
    if (document.documentElement.hasAttribute('data-disable-keys')) return;
    const quizScreen = document.getElementById('screen-quiz');
    if (document.body.dataset.screen !== 'quiz' || !quizScreen || quizScreen.hidden) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;

    const activeEl = /** @type {HTMLElement|null} */ (document.activeElement);
    const targetEl = /** @type {HTMLElement|null} */ (e.target);
    const nonTextInputTypes = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range']);
    const isEditable = (el) => {
      if (!el) return false;
      const t = el.tagName;
      if (t === 'INPUT') {
        const inputType = String(/** @type {HTMLInputElement} */ (el).type || 'text').toLowerCase();
        return !nonTextInputTypes.has(inputType);
      }
      return t === 'TEXTAREA' || t === 'SELECT' || Boolean(el.isContentEditable);
    };
    if (
      isEditable(activeEl) ||
      isEditable(targetEl) ||
      document.querySelector('dialog[open], .modal:not(dialog):not([hidden]), .ggb-modal:not([hidden])')
    ) return;

    const code = e.code || '';
    const pressed = String(e.key || '').toUpperCase();
    const keys = document.documentElement.dataset;

    if (e.key === 'ArrowLeft' || pressed === (keys.previous || 'A')) {
      e.preventDefault();
      prevQuestion();
      return;
    }
    if (e.key === 'ArrowRight' || pressed === (keys.next || 'D')) {
      e.preventDefault();
      nextQuestion();
      return;
    }

    if (pressed === (keys.flag || 'F')) {
      const quiz = getState('quiz');
      const curQ = quiz?.questions?.[quiz.currentIndex || 0];
      if (curQ && !quiz.submitted) {
        const flagBtn = cardMap.get(curQ.key)?.querySelector('.btn-flag-question');
        if (flagBtn) {
          e.preventDefault();
          /** @type {HTMLButtonElement} */ (flagBtn).click();
        }
      }
      return;
    }

    let optIdx = -1;
    if (!e.shiftKey) {
      const digit = /^(?:Digit|Numpad)[1-8]$/.test(code) ? code.slice(-1) : pressed;
      if (digit.length === 1) optIdx = (keys.digits || '1234').indexOf(digit);
    }

    if (optIdx >= 0) {
      const quiz = getState('quiz');
      const curQ = quiz?.questions?.[quiz.currentIndex || 0];
      if (curQ?.type === 'mcq' && !quiz.submitted && !quiz.checked?.[curQ.key]) {
        const card = cardMap.get(curQ.key);
        const btn = /** @type {HTMLButtonElement|undefined} */ (card?.querySelectorAll('.option')?.[optIdx]);
        if (btn && !btn.disabled) {
          e.preventDefault();
          const origIdx = Number(btn.dataset.index);
          handleUserAnswer(curQ.key, Number.isInteger(origIdx) ? origIdx : optIdx, card);
        }
      }
    }
  });

  // Nút Tạm dừng đồng hồ (chỉ bật khi tự luyện, không bật ở đề giao lớp)
  document.getElementById('btn-quiz-pause')?.addEventListener('click', async () => {
    const quiz = getState('quiz');
    if (!quiz || quiz.submitted || quiz.assignmentId) return;
    const pausedElapsedMs = Math.max(0, performance.now() - monotonicAnchorMs);
    stopTimer();
    stopScrollTimeTracker();
    await confirmFn({
      title: 'Đã tạm dừng bài làm',
      message: 'Đồng hồ đang tạm dừng. Bấm "Tiếp tục" khi bạn sẵn sàng quay lại làm bài.',
      okText: 'Tiếp tục',
    });
    monotonicAnchorMs = performance.now() - pausedElapsedMs;
    lastInteractionAt = Date.now();
    startTimer();
    if (getQuizViewMode() === 'scroll') startScrollTimeTracker();
  });

  // Giám sát chuyển tab / rời cửa sổ khi đang làm đề thi (chỉ tính khi khuất >= 4 giây)
  let tabHiddenAtMs = 0;
  let windowBlurredAtMs = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.body.dataset.screen !== 'quiz') {
      tabHiddenAtMs = 0;
      windowBlurredAtMs = 0;
      return;
    }
    const quiz = getState('quiz');
    if (!quiz || quiz.submitted) {
      tabHiddenAtMs = 0;
      windowBlurredAtMs = 0;
      return;
    }
    if (document.visibilityState === 'hidden') {
      tabHiddenAtMs = Date.now();
      windowBlurredAtMs = 0; // Tránh đếm trùng với window.blur khi ẩn cả tab
    } else if (document.visibilityState === 'visible' && tabHiddenAtMs > 0) {
      const awayMs = Date.now() - tabHiddenAtMs;
      tabHiddenAtMs = 0;
      if (awayMs >= 4000) {
        quiz.tabSwitches = (Number(quiz.tabSwitches) || 0) + 1;
        if (quiz.assignmentId || quiz.cbtMode) {
          syncCbtHeaderBadge(quiz);
          toastFn?.(`⚠️ Cảnh báo giám sát thi: Bạn đã rời màn hình làm bài ${Math.round(awayMs / 1000)}s (${quiz.tabSwitches} lần).`, 'warning');
        }
      }
    }
  });

  // Giám sát mất tiêu điểm cửa sổ (chia đôi màn hình / mở cửa sổ nổi >= 5 giây khi tab vẫn hiển thị)
  window.addEventListener('blur', () => {
    if (document.body.dataset.screen !== 'quiz' || document.visibilityState === 'hidden') return;
    const quiz = getState('quiz');
    if (!quiz || quiz.submitted) return;
    windowBlurredAtMs = Date.now();
  });

  window.addEventListener('focus', () => {
    if (windowBlurredAtMs <= 0) return;
    const blurMs = Date.now() - windowBlurredAtMs;
    windowBlurredAtMs = 0;
    if (document.body.dataset.screen !== 'quiz' || document.visibilityState === 'hidden') return;
    const quiz = getState('quiz');
    if (!quiz || quiz.submitted) return;
    if (blurMs >= 5000) {
      quiz.focusLossCount = (Number(quiz.focusLossCount) || 0) + 1;
      if (quiz.assignmentId || quiz.cbtMode) {
        syncCbtHeaderBadge(quiz);
        toastFn?.(`⚠️ Cảnh báo giám sát thi: Cửa sổ bài thi mất tiêu điểm ${Math.round(blurMs / 1000)}s (${quiz.focusLossCount} lần).`, 'warning');
      }
    }
  });

  // Nút Thoát bài làm — đưa Wizard về Step 1 gọn gàng
  document.getElementById('btn-quiz-exit')?.addEventListener('click', async () => {
    patchState('selection', { wizardStep: 1 });
    await navigate('home');
  });

  // Nút Nộp bài
  document.getElementById('btn-submit')?.addEventListener('click', () => {
    requestSubmitQuiz();
  });

  // Màn hình Kết quả: các nút hành động + nút Sinh Đề AI Lấp Lỗ Hổng + bộ lọc xem lại
  document.getElementById('btn-retry-wrong')?.addEventListener('click', () => retryWrongQuestions());
  document.getElementById('btn-retry-all')?.addEventListener('click', () => retryAllQuestions());
  const remedialBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-result-remedial-ai'));
  remedialBtn?.addEventListener('click', async () => {
    if (remedialBtn.disabled) return;
    remedialBtn.disabled = true;
    const last = getState('lastResult');
    const subj = last?.subjectId || 'toan';
    toastFn?.('🧠 AI đang phân tích lỗ hổng và rút trích đề khắc phục cá nhân hóa...', 'info');
    try {
      const remedial = await generateAdaptiveRemedialQuiz(subj, 12);
      if (remedial?.questions?.length > 0) {
        await startQuiz({
          subjectId: remedial.subjectId,
          subjectName: remedial.subjectName,
          questions: remedial.questions,
          isRetry: false,
          isRemedial: true,
        });
      } else {
        toastFn?.('Chưa tìm thấy câu hỏi phù hợp cho môn này.', 'warning');
      }
    } catch (err) {
      console.error('[ai] Lỗi tạo đề khắc phục:', err);
      toastFn?.('Không thể tạo đề khắc phục lúc này.', 'error');
    } finally {
      remedialBtn.disabled = false;
    }
  });
  document.getElementById('btn-result-home')?.addEventListener('click', () => {
    patchState('selection', { wizardStep: 1 });
    navigate('home');
  });

  const onlyWrongChk = /** @type {HTMLInputElement} */ (document.getElementById('review-only-wrong'));
  onlyWrongChk?.addEventListener('change', () => {
    const nextMode = onlyWrongChk.checked ? REPAIR_GROUPS.ALL_UNMET : 'all';
    filterReviewCards(nextMode);
    const repairEl = document.getElementById('result-repair-room');
    repairEl?._syncRepairReviewFilter?.(nextMode);
  });
}

/* --------------------------------------------------------------------------
   Bắt đầu phiên làm bài
   -------------------------------------------------------------------------- */

/**
 * Bắt đầu làm bài với danh sách câu hỏi gốc.
 * @param {Object} params
 * @param {string} params.subjectId
 * @param {string} params.subjectName
 * @param {string|null} [params.topicId=null]   Chuyên đề (null = trộn)
 * @param {string|null} [params.levelId=null]   Mức độ (null = trộn)
 * @param {Array<import('../services/data.service.js').Question>} params.questions
 * @param {boolean} [params.isRetry=false]
 * @param {boolean} [params.isRemedial=false]
 * @param {string|null} [params.assignmentId=null]
 * @param {number|null} [params.customDurationMin=null]
 */
export async function startQuiz({
  roadmapId = null,
  roadmapPractice = false,
  subjectId,
  subjectName,
  topicId = null,
  levelId = null,
  parts = null,
  assignmentId = null,
  allowSelectiveHarvest = true,
  analyticsTier = 'deep',
  customDurationMin = null,
  scoreVisibility = 'immediate',
  answerVisibility = 'immediate',
  resultsReleased = false,
  forceShuffleQuestions = false,
  forceShuffleOptions = false,
  allowRetake = true,
  studentCode = '',
  assignedClassId = null,
  assignedClassName = '',
  randomDrawConfig = null,
  questions,
  isRetry = false,
  isRemedial = false,
  cbtMode = false,
  isSrsReview = false,
  repairLabel = '',
  preserveQuestionOrder = false,
}) {
  const settings = getState('settings');
  const effectiveShuffleSettings = {
    ...settings,
    shuffleQuestions: preserveQuestionOrder ? false : (forceShuffleQuestions ? true : settings.shuffleQuestions),
    shuffleOptions: forceShuffleOptions ? true : settings.shuffleOptions,
  };

  // Tự động kiểm tra & khôi phục bản nháp nếu học sinh lỡ F5 / tụt pin giữa giờ (trong 4 giờ)
  const uid = getState('user')?.uid || 'anon';
  const partsScope = Array.isArray(parts) && parts.length ? `_p${[...parts].sort().join('-')}` : '';
  const draftScope = roadmapId ? 'lt9_' + roadmapId : assignmentId || `${subjectId}_${topicId || 'all'}_${levelId || 'all'}${partsScope}`;
  const draftKey = `thkc_quiz_draft_v1_${uid}_${draftScope}`;
  const existingDraft = (!isRetry && !isRemedial) ? loadQuizDraft(draftKey) : null;

  let sourceQuestions = questions;
  if (
    assignmentId &&
    existingDraft &&
    Array.isArray(existingDraft.drawnQuestionKeys) &&
    existingDraft.drawnQuestionKeys.length > 0 &&
    Array.isArray(questions)
  ) {
    const poolByKey = new Map(questions.map((q) => [String(q?.key || q?.id || ''), q]));
    const restoredPool = existingDraft.drawnQuestionKeys.map((k) => poolByKey.get(String(k))).filter(Boolean);
    if (restoredPool.length === existingDraft.drawnQuestionKeys.length) {
      sourceQuestions = restoredPool;
    } else {
      sourceQuestions = sampleQuestionsByPartConfig(questions, randomDrawConfig);
    }
  } else if (randomDrawConfig?.enabled) {
    sourceQuestions = sampleQuestionsByPartConfig(questions, randomDrawConfig);
  }
  let prepared = prepareQuizQuestions(sourceQuestions, effectiveShuffleSettings);

  if (!prepared.length) {
    toastFn?.('Không có câu hỏi nào trong phạm vi đã chọn.', 'warning');
    return false;
  }

  stopTimer();
  stopScrollTimeTracker();
  cardMap.clear();

  const limitMin = customDurationMin !== null ? Number(customDurationMin) : Number(settings.timeLimit);
  const durationSec = Math.max(0, limitMin || 0) * 60;
  lastInteractionAt = Date.now();

  let restoredAnswers = {};
  let restoredChecked = {};
  let restoredFlagged = {};
  const certainty = {}, changes = {};
  let restoredTimeMap = {};
  let restoredTabSwitches = 0;
  let restoredFocusLossCount = 0;
  let restoredCbtMode = Boolean(cbtMode);
  let restoredIsSrsReview = Boolean(isSrsReview);
  let restoredStartedAt = Date.now();
  let restoredCount = 0;
  let forceAutoSubmit = false;

  if (!isRetry && !isRemedial) {
    const draft = existingDraft;
    if (draft && typeof draft === 'object') {
      if (
        !assignmentId &&
        Array.isArray(draft.questions) &&
        draft.questions.length > 0 &&
        draft.answers &&
        Object.keys(draft.answers).length > 0
      ) {
        prepared = draft.questions;
      }
      const validKeys = new Set(prepared.map((q) => q.key));
      if (draft.answers && typeof draft.answers === 'object') {
        Object.entries(draft.answers).forEach(([k, v]) => {
          if (validKeys.has(k)) {
            restoredAnswers[k] = v;
            restoredCount += 1;
          }
        });
      }
      for (const key of validKeys) {
        if (['sure','unsure','guess'].includes(draft.certainty?.[key])) certainty[key] = draft.certainty[key];
        if (Number.isSafeInteger(draft.changes?.[key])) changes[key] = draft.changes[key];
      }
      if (draft.flagged && typeof draft.flagged === 'object') {
        Object.entries(draft.flagged).forEach(([k, v]) => {
          if (validKeys.has(k) && v) restoredFlagged[k] = true;
        });
      }
      if (restoredCount > 0) {
        restoredTimeMap = draft.timePerQuestion && typeof draft.timePerQuestion === 'object' ? { ...draft.timePerQuestion } : {};
        restoredTabSwitches = Number(draft.tabSwitches) || 0;
        restoredFocusLossCount = Number(draft.focusLossCount) || 0;
        if (typeof draft.cbtMode === 'boolean') restoredCbtMode = draft.cbtMode;
        if (typeof draft.isSrsReview === 'boolean') restoredIsSrsReview = draft.isSrsReview;
        if (draft.checked && typeof draft.checked === 'object' && (!assignmentId || answerVisibility === 'instant')) {
          Object.entries(draft.checked).forEach(([k, v]) => {
            if (validKeys.has(k) && v) restoredChecked[k] = true;
          });
        }
        if (durationSec > 0 && Number(draft.startedAt) > 0) {
          const elapsed = Math.floor((Date.now() - Number(draft.startedAt)) / 1000);
          if (assignmentId) {
            // Đề giao lớp học: giữ nguyên thời gian thực (wall-clock), hết giờ là thu bài ngay
            restoredStartedAt = Number(draft.startedAt);
            if (elapsed >= durationSec) forceAutoSubmit = true;
          } else {
            const safeElapsed = Math.max(0, Math.min(elapsed, Math.max(0, durationSec - 60)));
            restoredStartedAt = Date.now() - safeElapsed * 1000;
          }
        }
      }
    }
  }

  monotonicAnchorMs = performance.now() - Math.max(0, Date.now() - restoredStartedAt);

  setState('quiz', {
    subjectId,
    subjectName,
    topicId: topicId || null,
    levelId: levelId || null,
    parts: Array.isArray(parts) ? [...parts] : null,
    assignmentId: assignmentId || null,
    allowSelectiveHarvest,
    analyticsTier: analyticsTier === 'basic' ? 'basic' : 'deep',
    scoreVisibility: scoreVisibility === 'after_release' ? 'after_release' : 'immediate',
    answerVisibility: ['instant', 'after_release', 'never'].includes(answerVisibility) ? answerVisibility : 'immediate',
    resultsReleased: Boolean(resultsReleased),
    allowRetake: allowRetake !== false,
    studentCode: String(studentCode || '').trim().toUpperCase(),
    assignedClassId: assignedClassId || null,
    assignedClassName: String(assignedClassName || '').trim(),
    roadmapId,
    roadmapPractice,
    draftKey,
    questions: prepared,
    answers: restoredAnswers,
    checked: restoredChecked,
    flagged: restoredFlagged, certainty, changes,
    timePerQuestion: restoredTimeMap,
    tabSwitches: restoredTabSwitches,
    focusLossCount: restoredFocusLossCount,
    currentIndex: 0,
    startedAt: restoredStartedAt,
    durationSec,
    submitted: false,
    isRetry,
    isRemedial,
    cbtMode: restoredCbtMode,
    isSrsReview: restoredIsSrsReview,
    repairLabel: String(repairLabel || '').trim(),
  });

  paletteFilter = 'all';
  syncPaletteFilterButtons();
  renderQuizScreen();
  await navigate('quiz', { force: true });

  if (forceAutoSubmit) {
    toastFn?.('Đã hết thời gian làm bài kiểm tra! Hệ thống tự động nộp phần đã lưu.', 'warning');
    await submitQuiz({ auto: true });
    return true;
  }

  if (restoredCount > 0) {
    toastFn?.(`♻️ Đã tự động khôi phục ${restoredCount} câu bạn đã chọn trước khi tải lại trang.`, 'info');
  }

  // Đặt bảo vệ rời màn hình khi đang làm dở (làm nổi bật nút Ở lại làm tiếp)
  setLeaveGuard(async () => {
    const activeQuiz = getState('quiz');
    if (activeQuiz.submitted) return true;
    const ok = await confirmFn({
      title: 'Thoát bài đang làm?',
      message: 'Bài làm của bạn vẫn đang chạy. Bạn muốn ở lại làm tiếp hay thoát ra ngoài?',
      okText: 'Vẫn thoát',
      cancelText: 'Ở lại làm tiếp',
      emphasizeCancel: true,
    });
    if (ok && !activeQuiz.assignmentId) {
      clearQuizDraft(activeQuiz.draftKey);
    }
    return ok;
  });

  startTimer();
  return true;
}

/** Dọn dẹp khi rời màn hình quiz (được gọi từ hook leave của router). */
export function cleanupQuizScreen() {
  stopTimer();
  stopScrollTimeTracker();
  if (draftSaveTimer) {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = null;
  }
  cardMap.clear();
  resetMathObserver();
  document.body.classList.remove('has-quiz-nav');
}

/* --------------------------------------------------------------------------
   Dựng giao diện màn hình Làm bài
   -------------------------------------------------------------------------- */

function renderQuizScreen() {
  const quiz = getState('quiz');
  const settings = getState('settings');

  // Tiêu đề môn học trên Header
  const subjectEl = document.getElementById('quiz-subject');
  if (subjectEl) {
    subjectEl.textContent = quiz.repairLabel
      ? `${quiz.subjectName} (${quiz.repairLabel})`
      : quiz.isRetry
        ? `${quiz.subjectName} (Làm lại câu sai)`
        : quiz.subjectName;
  }
  const pauseBtn = document.getElementById('btn-quiz-pause');
  if (pauseBtn) pauseBtn.hidden = Boolean(quiz.assignmentId || quiz.cbtMode);
  syncCbtHeaderBadge(quiz);

  // Dựng danh sách thẻ câu hỏi (tự động bọc Nhóm dữ kiện chung 2 cột Desktop / thu gọn Mobile)
  const container = document.getElementById('quiz-container');
  container.innerHTML = '';
  const frag = document.createDocumentFragment();

  appendGroupedQuestionCards(frag, quiz.questions, (q, idx) => {
    const isChecked = (!quiz.assignmentId || quiz.answerVisibility === 'instant') && Boolean(quiz.checked?.[q.key]);
    const userAnswer = quiz.answers?.[q.key];
    const grade = isChecked ? gradeQuestion(q, userAnswer, { subjectId: quiz.subjectId }) : null;
    const card = createQuestionCard(q, idx, {
      userAnswer,
      revealed: isChecked,
      showExplanation: isChecked && (!grade?.isCorrect || Boolean(q.explanation)),
      openExplanation: isChecked && !grade?.isCorrect,
      locked: isChecked,
      flagged: Boolean(quiz.flagged?.[q.key]),
      onFlag: (qKey, btn) => {
        const cur = getState('quiz');
        cur.flagged = cur.flagged || {};
        cur.flagged[qKey] = !cur.flagged[qKey];
        btn.classList.toggle('is-flagged', cur.flagged[qKey]);
        btn.setAttribute('aria-pressed', cur.flagged[qKey] ? 'true' : 'false');
        updateProgressUI();
        saveQuizDraft(cur);
      },
      onAnswer: handleUserAnswer,
    });
    if (['toan','vatly','tinhoc'].includes(quiz.subjectId) && !quiz.assignmentId) {
      const select = document.createElement('select');
      select.className = 'a00-certainty';
      select.setAttribute('aria-label','Mức tự tin câu '+(idx+1));
      for (const [value,label] of Object.entries({'':'Mức tự tin (tùy chọn)',sure:'Chắc chắn',unsure:'Phân vân',guess:'Đoán'})) {
        select.add(new Option(label,value));
      }
      select.value = quiz.certainty[q.key] || '';
      select.disabled = isChecked;
      select.onchange = () => {
        if (quiz.checked[q.key]) return;
        quiz.certainty[q.key] = select.value;
        saveQuizDraft(quiz);
      };
      card.appendChild(select);
    }
    cardMap.set(q.key, card);
    return card;
  });
  container.appendChild(frag);

  // Dựng bảng câu hỏi (Palette) — tự mở sẵn bên phải trên desktop khi dùng side mode hoặc Phòng thi CBT
  const effectivePaletteMode = quiz.cbtMode && window.innerWidth >= 1024 ? 'side' : loadPaletteMode();
  applyPaletteMode(effectivePaletteMode, { persist: false });
  const paletteEl = document.getElementById('quiz-palette');
  renderPalette(paletteEl, quiz.questions, (idx) => goToQuestion(idx, { fromPalette: true }));
  const paletteDetails = document.querySelector('#screen-quiz .palette');
  if (paletteDetails && window.innerWidth >= 1024 && (paletteMode === 'side' || quiz.cbtMode)) {
    paletteDetails.setAttribute('open', '');
  }

  // Áp chế độ hiển thị (Cuộn / Từng câu)
  setViewMode(settings.viewMode, { silent: true });
  updateProgressUI();
}

/* --------------------------------------------------------------------------
   Xử lý khi người dùng trả lời 1 câu
   -------------------------------------------------------------------------- */

/**
 * @param {string} questionKey
 * @param {any} value
 * @param {HTMLElement} card
 * @param {{commit?: boolean}} [meta]
 */
function handleUserAnswer(questionKey, value, card, meta = {}) {
  const quiz = getState('quiz');
  if (quiz.submitted) return;

  const question = quiz.questions.find((q) => q.key === questionKey);
  if (!question) return;

  const qIdx = quiz.questions.indexOf(question);
  if (qIdx >= 0) quiz.currentIndex = qIdx;

  // Nếu câu này đã bị khóa do chấm tức thì trước đó -> bỏ qua (kể cả câu Trả lời ngắn)
  if (quiz.checked[questionKey]) return;

  // Cộng dồn thời gian suy nghĩ chính xác (chế độ Cuộn ưu tiên IntersectionObserver để tránh đếm trùng)
  const now = Date.now();
  const deltaSec = Math.min(180, Math.max(0, (now - (lastInteractionAt || quiz.startedAt || now)) / 1000));
  lastInteractionAt = now;
  quiz.timePerQuestion = quiz.timePerQuestion || {};
  if (getQuizViewMode() !== 'scroll' || !scrollTimeObserver) {
    quiz.timePerQuestion[questionKey] = Math.round(((Number(quiz.timePerQuestion[questionKey]) || 0) + deltaSec) * 10) / 10;
  } else if (!(Number(quiz.timePerQuestion[questionKey]) > 0)) {
    quiz.timePerQuestion[questionKey] = Math.round(Math.min(1, deltaSec) * 10) / 10;
  }

  const previousAnswer = quiz.answers[questionKey];
  if (question.type === 'mcq' && previousAnswer != null && previousAnswer !== value) {
    quiz.changes[questionKey] = (quiz.changes[questionKey] || 0) + 1;
  }
  quiz.answers[questionKey] = value;
  if (question.type === 'short' && !meta.commit) {
    clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(() => saveQuizDraft(getState('quiz')), 300);
  } else {
    saveQuizDraft(quiz);
  }

  // Bài giao lớp học (assignmentId) hoặc Phòng thi CBT mặc định chế độ thi nghiêm ngặt ('after')
  const explainMode = (quiz.roadmapId || quiz.cbtMode) ? 'after' : quiz.assignmentId
    ? (quiz.answerVisibility === 'instant' ? 'instant' : 'after')
    : getState('settings').explainMode;
  const shouldInstantCheck =
    explainMode === 'instant' &&
    isAnswered(value, question) &&
    ((question.type !== 'short' && question.type !== 'truefalse') || meta.commit === true);

  if (shouldInstantCheck) {
    quiz.checked[questionKey] = true;
    const select = cardMap.get(questionKey)?.querySelector('.a00-certainty');
    if (select) select.disabled = true;
    saveQuizDraft(quiz);
    const grade = gradeQuestion(question, value, { subjectId: quiz.subjectId });
    document.dispatchEvent(new CustomEvent('study-tone', { detail: grade.isCorrect }));
    syncQuestionCardState(card, question, {
      userAnswer: value,
      revealed: true,
      showExplanation: !grade.isCorrect || Boolean(question.explanation),
      openExplanation: !grade.isCorrect,
      locked: true,
      subjectId: quiz.subjectId,
    });
  } else {
    if (question.type === 'mcq' || meta.commit) document.dispatchEvent(new CustomEvent('study-tone'));
    syncQuestionCardState(card, question, {
      userAnswer: value,
      revealed: false,
      showExplanation: false,
      locked: false,
      subjectId: quiz.subjectId,
    });
  }

  const delay = Number(document.documentElement.dataset.advance);
  if (delay > 0 && question.type === 'mcq' && getQuizViewMode() === 'single') {
    clearTimeout(advanceTimer);
    advanceTimer = setTimeout(() => {
      if (getState('quiz') === quiz && !quiz.submitted && quiz.currentIndex === qIdx &&
          document.body.dataset.screen === 'quiz' && !document.querySelector('dialog[open]') &&
          getQuizViewMode() === 'single' && !document.hidden) nextQuestion();
    }, delay * 1000);
  }
  updateProgressUI();
}

let advanceTimer;

export function refreshQuizPreferences() {
  if (document.body.dataset.screen !== 'quiz') return;
  clearTimeout(advanceTimer);
  if (getQuizViewMode() === 'single') goToQuestion(getState('quiz').currentIndex || 0, {direction:'none'});
  else updateProgressUI();
}

/**
 * Áp lại cài đặt ngay khi người dùng chỉnh Popup Cài đặt giữa lúc đang làm bài.
 */
export function applyLiveSettingsToQuiz() {
  if (document.body.dataset.screen !== 'quiz') return;
  const settings = getState('settings');
  setViewMode(settings.viewMode, { silent: true });
}

/* --------------------------------------------------------------------------
   Chế độ hiển thị: Cuộn (scroll) <-> Từng câu (single)
   -------------------------------------------------------------------------- */

export function getQuizViewMode() {
  const container = document.getElementById('quiz-container');
  return container?.dataset.mode === 'single' ? 'single' : 'scroll';
}

/**
 * @param {'scroll'|'single'} mode
 * @param {{silent?: boolean}} [opts]
 */
export function setViewMode(mode, opts = {}) {
  const cleanMode = mode === 'single' ? 'single' : 'scroll';
  const container = document.getElementById('quiz-container');
  const navEl = document.getElementById('quiz-nav');
  const toggleEl = /** @type {HTMLInputElement} */ (document.getElementById('toggle-view-mode'));

  if (container) {
    container.dataset.mode = cleanMode;
    if (cleanMode==='scroll') container.removeAttribute('data-grouped');
  }
  if (toggleEl) toggleEl.checked = cleanMode === 'single';
  if (navEl) navEl.hidden = cleanMode !== 'single';

  document.body.classList.toggle('has-quiz-nav', cleanMode === 'single');

  const quiz = getState('quiz');
  if (cleanMode === 'single') {
    stopScrollTimeTracker();
    goToQuestion(quiz.currentIndex || 0, { direction: 'none' });
  } else {
    // Bỏ trạng thái ẩn/active của chế độ từng câu
    cardMap.forEach((card) => {
      card.classList.remove('is-active', 'slide-from-left', 'slide-from-right');
    });
    container?.querySelectorAll('.stimulus-group').forEach((g) => g.classList.remove('has-active'));
    startScrollTimeTracker();
    updateProgressUI();
  }

  if (!opts.silent) {
    saveSettings({ viewMode: cleanMode });
  }
}

/**
 * Chuyển tới câu thứ `index` (0-based).
 * @param {number} index
 * @param {{direction?: 'next'|'prev'|'none', fromPalette?: boolean}} [opts]
 */
export function goToQuestion(index, opts = {}) {
  clearTimeout(advanceTimer);
  const quiz = getState('quiz');
  const total = quiz.questions.length;
  if (!total) return;

  const target = Math.min(Math.max(0, index), total - 1);
  const prevIdx = quiz.currentIndex;

  // Cập nhật thời gian xem câu trước đó & reset mốc tương tác để không cộng dồn sang câu kế tiếp
  const nowMs = Date.now();
  if (getQuizViewMode() === 'single' && prevIdx !== target && !quiz.submitted) {
    const prevQ = quiz.questions[prevIdx];
    if (prevQ && !quiz.checked?.[prevQ.key]) {
      const deltaSec = Math.min(180, Math.max(0, (nowMs - (lastInteractionAt || quiz.startedAt || nowMs)) / 1000));
      quiz.timePerQuestion = quiz.timePerQuestion || {};
      quiz.timePerQuestion[prevQ.key] = Math.round(((Number(quiz.timePerQuestion[prevQ.key]) || 0) + deltaSec) * 10) / 10;
    }
  }
  lastInteractionAt = nowMs;

  quiz.currentIndex = target;

  const targetQ = quiz.questions[target];
  const targetCard = cardMap.get(targetQ.key);

  if (getQuizViewMode() === 'single') {
    const dir = opts.direction || (target > prevIdx ? 'next' : target < prevIdx ? 'prev' : 'none');

    const group = Number(document.documentElement.dataset.group) || 1;
    const first = Math.floor(target / group) * group;
    const visible = new Set(quiz.questions.slice(first, first + group).map(q => q.key));
    document.getElementById('quiz-container')?.toggleAttribute('data-grouped', group > 1);
    cardMap.forEach((card, key) => {
      const active = visible.has(key);
      card.classList.toggle('is-active', active);
      card.classList.remove('slide-from-left', 'slide-from-right');
      if (active && group === 1 && dir !== 'none') {
        card.classList.add(dir === 'next' ? 'slide-from-right' : 'slide-from-left');
      }
    });
    document.querySelectorAll('#quiz-container .stimulus-group').forEach((g) => {
      g.classList.toggle('has-active', Boolean(g.querySelector('.question-card.is-active')));
    });

    const posEl = document.getElementById('quiz-position');
    const prevBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-prev'));
    const nextBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-next'));

    if (posEl) posEl.textContent = `${target + 1} / ${total}`;
    if (prevBtn) prevBtn.disabled = target <= 0;
    if (nextBtn) nextBtn.disabled = target >= total - 1;

    if (group > 1) targetCard?.scrollIntoView({behavior:'smooth',block:'center'});
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  } else if (targetCard) {
    // Chế độ cuộn: cuộn mượt tới thẻ câu hỏi và nháy viền
    targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    targetCard.classList.remove('is-flash');
    void targetCard.offsetWidth; // reflow để chạy lại animation
    targetCard.classList.add('is-flash');
  }

  // Đóng bảng câu hỏi trên mobile sau khi chọn
  if (opts.fromPalette) {
    const details = document.querySelector('.palette');
    if (details && window.innerWidth < 640) details.removeAttribute('open');
  }

  updateProgressUI();
}

export function nextQuestion() {
  const quiz = getState('quiz');
  if (quiz.currentIndex < quiz.questions.length - 1) {
    goToQuestion(quiz.currentIndex + 1, { direction: 'next' });
  }
}

export function prevQuestion() {
  const quiz = getState('quiz');
  if (quiz.currentIndex > 0) {
    goToQuestion(quiz.currentIndex - 1, { direction: 'prev' });
  }
}

/* --------------------------------------------------------------------------
   Tiến độ & Đồng hồ
   -------------------------------------------------------------------------- */

function updateProgressUI() {
  const quiz = getState('quiz');
  const total = quiz.questions.length;
  const answeredCount = quiz.questions.filter((q) => isAnswered(quiz.answers[q.key], q)).length;
  const percent = total > 0 ? Math.round((answeredCount / total) * 100) : 0;

  const textEl = document.getElementById('quiz-progress-text');
  const barEl = document.getElementById('quiz-progress-bar');
  const progressWrap = barEl?.parentElement;

  const root = document.documentElement;
  const goal = Math.min(total,Number(root.dataset.goal)||0);
  const units = root.hasAttribute('data-percent') ? percent+'%' : answeredCount+'/'+total+' câu đã làm';
  if (textEl) textEl.textContent = units + (goal ? (answeredCount>=goal?' · ✓ ':' · Mục tiêu ')+goal : '');
  if (getQuizViewMode()==='single' && Number(root.dataset.group)>1) {
    const index=quiz.currentIndex || 0;
    cardMap.forEach((card,key)=>card.classList.toggle('is-current-question',key===quiz.questions[index]?.key));
    const pos=document.getElementById('quiz-position');
    if(pos)pos.textContent=(index+1)+' / '+total;
    const prev=document.getElementById('btn-prev'), next=document.getElementById('btn-next');
    if(prev)prev.disabled=index<=0;
    if(next)next.disabled=index>=total-1;
  }
  if (barEl) barEl.style.width = `${percent}%`;
  if (progressWrap) progressWrap.setAttribute('aria-valuenow', String(percent));

  const paletteEl = document.getElementById('quiz-palette');
  const stats = updatePaletteState(
    paletteEl,
    quiz.questions,
    quiz.answers,
    quiz.checked,
    quiz.currentIndex,
    getQuizViewMode(),
    quiz.subjectId,
    quiz.flagged,
    paletteFilter
  );

  const filtersEl = document.getElementById('quiz-palette-filters');
  if (filtersEl && stats) {
    const allBtn = filtersEl.querySelector('[data-filter="all"]');
    const unansBtn = filtersEl.querySelector('[data-filter="unanswered"]');
    const flagBtn = filtersEl.querySelector('[data-filter="flagged"]');
    if (allBtn) allBtn.textContent = `Tất cả (${stats.total})`;
    if (unansBtn) unansBtn.textContent = `Chưa làm (${stats.unanswered})`;
    if (flagBtn) flagBtn.textContent = `Đã gắn cờ (${stats.flaggedCount})`;
  }
  const emptyEl = document.getElementById('quiz-palette-empty');
  if (emptyEl && stats) {
    emptyEl.hidden = stats.visibleCount > 0;
  }
}

function syncPaletteFilterButtons() {
  document.querySelectorAll('#quiz-palette-filters .palette__filter').forEach((btn) => {
    const active = /** @type {HTMLElement} */ (btn).dataset.filter === paletteFilter;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function formatTime(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const warnedAtOneMinute = new WeakSet();
function startTimer() {
  stopTimer();
  const timerEl = document.getElementById('quiz-timer');
  if (!timerEl) return;

  const tick = () => {
    const quiz = getState('quiz');
    if (quiz.submitted) { stopTimer(); return; }

    const elapsedSec = Math.max(0, Math.floor((performance.now() - monotonicAnchorMs) / 1000));

    if (quiz.durationSec <= 0) {
      // Không giới hạn thời gian -> đếm xuôi
      timerEl.textContent = formatTime(elapsedSec);
      timerEl.className = 'timer is-unlimited';
      return;
    }

    const remaining = quiz.durationSec - elapsedSec;
    if (remaining > 0 && remaining <= 60 && !warnedAtOneMinute.has(quiz)) {
      warnedAtOneMinute.add(quiz);
      document.dispatchEvent(new CustomEvent('study-tone',{detail:'warning'}));
    }
    timerEl.textContent = formatTime(remaining);

    timerEl.classList.remove('is-unlimited', 'is-warning', 'is-danger');
    if (remaining <= 60) {
      timerEl.classList.add('is-danger');
    } else if (remaining <= quiz.durationSec * 0.2) {
      timerEl.classList.add('is-warning');
    }

    if (remaining <= 0) {
      stopTimer();
      toastFn?.('Đã hết thời gian làm bài! Hệ thống tự động nộp bài.', 'warning');
      submitQuiz({ auto: true });
    }
  };

  tick();
  timerId = window.setInterval(tick, 1000);
}

function stopTimer() {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

function stopScrollTimeTracker() {
  if (scrollTimeObserver) {
    scrollTimeObserver.disconnect();
    scrollTimeObserver = null;
  }
  if (scrollTimeIntervalId !== null) {
    clearInterval(scrollTimeIntervalId);
    scrollTimeIntervalId = null;
  }
  visibleScrollCards.clear();
}

function startScrollTimeTracker() {
  stopScrollTimeTracker();
  if (typeof IntersectionObserver === 'undefined') return;
  if (getQuizViewMode() !== 'scroll') return;

  const quiz = getState('quiz');
  if (!quiz || quiz.submitted || !cardMap.size) return;

  scrollTimeObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        const key = /** @type {HTMLElement} */ (entry.target)?.dataset?.questionKey;
        if (!key) return;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.55) {
          visibleScrollCards.set(key, entry.intersectionRatio);
        } else {
          visibleScrollCards.delete(key);
        }
      });
    },
    { threshold: 0.55 }
  );

  cardMap.forEach((card, key) => {
    card.dataset.questionKey = key;
    scrollTimeObserver.observe(card);
  });

  scrollTimeIntervalId = window.setInterval(() => {
    const activeQuiz = getState('quiz');
    if (!activeQuiz || activeQuiz.submitted || getQuizViewMode() !== 'scroll') {
      stopScrollTimeTracker();
      return;
    }
    if (document.body.dataset.screen !== 'quiz' || document.visibilityState === 'hidden') return;

    const activeKeys = [];
    visibleScrollCards.forEach((ratio, qKey) => {
      if (!activeQuiz.checked?.[qKey]) {
        activeKeys.push({ qKey, ratio });
      }
    });
    if (!activeKeys.length) return;

    const shareSec = Math.min(1, Math.max(0.1, Math.round((1 / activeKeys.length) * 10) / 10));
    activeQuiz.timePerQuestion = activeQuiz.timePerQuestion || {};
    activeKeys.forEach(({ qKey }) => {
      activeQuiz.timePerQuestion[qKey] =
        Math.round(((Number(activeQuiz.timePerQuestion[qKey]) || 0) + shareSec) * 10) / 10;
    });
  }, 1000);
}

/* --------------------------------------------------------------------------
   Nộp bài & Màn hình Kết quả
   -------------------------------------------------------------------------- */

async function requestSubmitQuiz() {
  const quiz = getState('quiz');
  if (quiz.submitted) return;

  const total = quiz.questions.length;
  const answeredCount = quiz.questions.filter(q => quiz.roadmapId
    ? gradeQuestion(q, quiz.answers[q.key], { subjectId: quiz.subjectId }).isFullyAnswered
    : isAnswered(quiz.answers[q.key], q)).length;
  const remaining = total - answeredCount;
  if (quiz.roadmapPractice && remaining) {
    const first = quiz.questions.findIndex(q => !gradeQuestion(q, quiz.answers[q.key], { subjectId: quiz.subjectId }).isFullyAnswered);
    goToQuestion(first);
    toastFn?.('Còn ' + remaining + ' câu chưa đủ đáp án. Hãy chọn đủ cả bốn ý Đúng/Sai trước khi nộp bài luyện.', 'warning');
    return;
  }
  if (!quiz.assignmentId && remaining === 0 && document.documentElement.hasAttribute('data-quick-submit')) {
    return submitQuiz({auto:false});
  }

  if (quiz.cbtMode) {
    const elapsedSec = monotonicAnchorMs ? Math.max(0, Math.floor((performance.now() - monotonicAnchorMs) / 1000)) : 0;
    const remainingSec = quiz.durationSec > 0 ? Math.max(0, quiz.durationSec - elapsedSec) : 0;
    const report = buildCbtPreSubmitReport(quiz.questions, quiz.answers, quiz.flagged, {
      tabSwitches: quiz.tabSwitches,
      focusLossCount: quiz.focusLossCount,
      remainingSec,
    });
    const ok = await confirmFn({
      title: '🖥️ Kiểm tra bài trước khi nộp',
      message: formatCbtConfirmMessage(report),
      okText: 'Xác nhận nộp bài',
      cancelText: report.firstIncompleteIndex >= 0 ? 'Quay lại câu thiếu' : 'Tiếp tục làm',
    });
    if (ok) {
      await submitQuiz({ auto: false });
    } else if (report.firstIncompleteIndex >= 0) {
      goToQuestion(report.firstIncompleteIndex);
    }
    return;
  }

  const message = remaining > 0
    ? `Bạn còn ${remaining}/${total} câu chưa trả lời. Bạn có chắc chắn muốn nộp bài ngay?`
    : `Bạn đã hoàn thành ${total}/${total} câu. Xác nhận nộp bài?`;

  const ok = await confirmFn({
    title: 'Nộp bài',
    message,
    okText: 'Nộp bài',
  });

  if (ok) await submitQuiz({ auto: false });
}

/**
 * Chấm điểm, lưu lịch sử (có fallback offline) và chuyển sang màn Kết quả.
 * @param {{auto?: boolean}} [opts]
 */
export async function submitQuiz(opts = {}) {
  const quiz = getState('quiz');
  if (quiz.submitted) return;

  const archiveOwner = getState('user')?.uid;
  quiz.submitted = true;
  clearQuizDraft(quiz.draftKey);
  stopTimer();
  stopScrollTimeTracker();
  setLeaveGuard(null);

  const durationSec = Math.max(1, Math.floor((Date.now() - quiz.startedAt) / 1000));
  /** @type {Awaited<ReturnType<() => import('../services/classroom.service.js')>>|null} */
  let classroomMod = null;
  if (quiz.assignmentId) {
    try {
      classroomMod = await import('../services/classroom.service.js');
      const revealed = await classroomMod.commitAndRevealAssignmentAnswers(
        quiz.assignmentId,
        quiz.questions,
        quiz.answers,
        {
          durationSec,
          tabSwitches: Number(quiz.tabSwitches) || 0,
          focusLossCount: Number(quiz.focusLossCount) || 0,
          classId: quiz.assignedClassId || null,
          className: quiz.assignedClassName || '',
          scoreVisibility: quiz.scoreVisibility || 'immediate',
          answerVisibility: quiz.answerVisibility || 'immediate',
          resultsReleased: Boolean(quiz.resultsReleased),
          allowRetake: quiz.allowRetake !== false,
        }
      );
      if (Array.isArray(revealed) && revealed.length) {
        quiz.questions = revealed;
      }
    } catch (err) {
      console.warn('[controller] Commit-then-Reveal đáp án lỗi:', err);
    }
  }

  const deferredGrading = Boolean(quiz.assignmentId) && quiz.questions.some(
    (q) => q.answer === undefined && !(Array.isArray(q.statements) && q.statements.some((s) => typeof s.answer === 'boolean'))
  );

  let graded;
  if (deferredGrading) {
    const total = quiz.questions.length;
    const answeredCount = quiz.questions.filter((q) => isAnswered(quiz.answers?.[q.key], q)).length;
    graded = {
      score: 0,
      percent: 0,
      earnedPoints: 0,
      maxPoints: total,
      total,
      correct: 0,
      wrong: 0,
      partial: 0,
      unanswered: Math.max(0, total - answeredCount),
      wrongIds: [],
      details: {},
    };
  } else {
    graded = gradeQuiz(quiz.questions, quiz.answers, { subjectId: quiz.subjectId });
  }

  const fullResult = {
    roadmapId: quiz.roadmapId || null,
    ...graded,
    certainty:quiz.certainty, changes:quiz.changes, flagged:quiz.flagged,
    deferredGrading,
    subjectId: quiz.subjectId,
    subjectName: quiz.subjectName,
    topicId: quiz.topicId || null,
    levelId: quiz.levelId || null,
    allowSelectiveHarvest: quiz.allowSelectiveHarvest !== false,
    assignmentId: quiz.assignmentId || null,
    scoreVisibility: quiz.scoreVisibility || 'immediate',
    answerVisibility: quiz.answerVisibility || 'immediate',
    resultsReleased: Boolean(quiz.resultsReleased),
    allowRetake: quiz.allowRetake !== false,
    studentCode: quiz.studentCode || '',
    classId: quiz.assignedClassId || null,
    className: quiz.assignedClassName || '',
    durationSec,
    timePerQuestion: { ...(quiz.timePerQuestion || {}) },
    tabSwitches: Number(quiz.tabSwitches) || 0,
    focusLossCount: Number(quiz.focusLossCount) || 0,
    isRetry: quiz.isRetry,
    isRemedial: Boolean(quiz.isRemedial),
    cbtMode: Boolean(quiz.cbtMode),
    isSrsReview: Boolean(quiz.isSrsReview),
    createdAt: Date.now(),
    drawnQuestionKeys: quiz.questions.map((q) => String(q?.key || q?.id || '')).filter(Boolean),
    questions: quiz.questions,
    answers: { ...quiz.answers },
  };

  // Chỉ chạy mô hình AI chẩn đoán năng lực chuyên sâu khi đề KHÔNG ở chế độ Cơ bản và đã có đáp án chấm điểm
  const isBasicOnly = quiz.analyticsTier === 'basic';
  let sessionDiagnosis = null;
  if (!quiz.roadmapId && !isBasicOnly && !deferredGrading) {
    try {
      const aiOut = await updateAiModelAfterQuiz(fullResult);
      sessionDiagnosis = aiOut.sessionDiagnosis;
      fullResult.aiDiagnosis = sessionDiagnosis;
    } catch (err) {
      console.warn('[controller] Cập nhật AI model lỗi:', err);
    }
  }

  setState('lastResult', fullResult);
  if (!deferredGrading && !quiz.roadmapId) {
    try {
      ingestQuizResultToSrs(getState('user')?.uid || 'anon', fullResult);
      window.dispatchEvent(new CustomEvent('srs-updated'));
    } catch (err) {
      console.warn('[controller] Cập nhật Sổ lỗi SRS lỗi:', err);
    }
  }
  if (!deferredGrading && ['toan','vatly','tinhoc'].includes(quiz.subjectId)) {
    fullResult.archiveId = globalThis.crypto?.randomUUID?.() || quiz.subjectId+'-'+quiz.startedAt;
    fullResult.archiveOwner = archiveOwner;
    saveDetailedAttempt(fullResult);
  }
  renderResultScreen(fullResult);
  if (quiz.roadmapId) {
    const syncEl = document.getElementById('result-sync-status');
    if (syncEl) {
      syncEl.className = 'sync-status';
      syncEl.textContent = 'Luyện tập 9+ · Lưu riêng trong lộ trình, không tính vào điểm thi.';
    }
    window.dispatchEvent(new CustomEvent('lt9-submit', { detail: { quiz, graded } }));
  }
  await navigate('result', { replace: true, force: true });
  document.dispatchEvent(new CustomEvent('study-tone',{detail:'finish'}));

  if (quiz.roadmapId) return;

  // Lưu lên Firestore (nếu rớt mạng -> history.service tự xếp vào localStorage)
  const syncEl = document.getElementById('result-sync-status');
  if (syncEl) {
    syncEl.className = 'sync-status';
    syncEl.textContent = deferredGrading
      ? 'Đang gửi bài làm lên phòng thi...'
      : 'Đang lưu kết quả & cập nhật mô hình AI...';
  }

  // Chặn đóng tab đột ngột trong lúc đang đẩy bài nộp lên Firestore (chống mất bài khi HS tắt tab sớm)
  const preventEarlyClose = (e) => {
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', preventEarlyClose);

  const streakUid = getState('user')?.uid || '';
  const answeredForStreak = Math.max(0, (Number(fullResult.total) || 0) - (Number(fullResult.unanswered) || 0));
  if (!deferredGrading && streakUid && answeredForStreak > 0) {
    recordStudyActivity(streakUid, {
      answeredCount: answeredForStreak,
      total: fullResult.total,
      timestamp: fullResult.createdAt,
      syncCloud: false,
      toast: true,
    });
  }

  try {
    // Chạy song song lưu lịch sử cá nhân (chỉ khi đã chấm điểm) & nộp bài vào bảng điểm lớp
    const [historyOutcome, submissionOutcome] = await Promise.allSettled([
      deferredGrading ? Promise.resolve({ status: 'synced' }) : saveResult(fullResult),
      quiz.assignmentId
        ? (classroomMod ? Promise.resolve(classroomMod) : import('../services/classroom.service.js'))
          .then((m) => m.submitAssignmentResult(quiz.assignmentId, fullResult, sessionDiagnosis))
        : Promise.resolve(null),
    ]);

    const historyOk = historyOutcome.status === 'fulfilled';
    const submissionOk = submissionOutcome.status === 'fulfilled';

    if (deferredGrading && submissionOk && streakUid && answeredForStreak > 0) {
      recordStudyActivity(streakUid, {
        answeredCount: answeredForStreak,
        total: fullResult.total,
        timestamp: fullResult.createdAt,
        syncCloud: true,
        toast: true,
      });
    }

    if (!historyOk) {
      console.error('[controller] Lỗi lưu lịch sử cá nhân:', historyOutcome.reason);
    }
    if (!submissionOk) {
      console.error('[controller] Lỗi nộp bài vào bảng điểm lớp:', submissionOutcome.reason);
    }

    if (historyOk && submissionOk) {
      updateResultSyncBadge(historyOutcome.value?.status || 'synced');
    } else if (!historyOk && !submissionOk) {
      updateResultSyncBadge('error');
    } else if (quiz.assignmentId && !submissionOk) {
      updateResultSyncBadge('error');
    } else {
      updateResultSyncBadge('queued');
    }
  } catch (err) {
    console.error('[controller] Lỗi lưu kết quả:', err);
    updateResultSyncBadge('error');
  } finally {
    window.removeEventListener('beforeunload', preventEarlyClose);
  }
}

/**
 * Cập nhật dòng trạng thái đồng bộ trên màn Kết quả.
 * @param {'synced'|'queued'|'error'} status
 */
export function updateResultSyncBadge(status) {
  if (getState('lastResult')?.roadmapId) return;
  const syncEl = document.getElementById('result-sync-status');
  if (!syncEl) return;

  syncEl.classList.remove('is-ok', 'is-pending', 'is-error');
  if (status === 'synced') {
    syncEl.classList.add('is-ok');
    syncEl.textContent = '✓ Đã đồng bộ kết quả & cập nhật mô hình AI lên đám mây.';
  } else if (status === 'queued') {
    syncEl.classList.add('is-pending');
    syncEl.textContent = '⏳ Đang offline — kết quả & dữ liệu AI đã lưu vào máy, tự đồng bộ khi có mạng.';
  } else {
    syncEl.classList.add('is-error');
    syncEl.textContent = '⚠ Không thể lưu kết quả.';
  }
}

async function saveDetailedAttempt(result) {
  try {
    const { saveAttempt } = await import('../services/a00-archive.js');
    await saveAttempt(result.archiveOwner,result);
  } catch {
    toastFn?.('Không lưu được hồ sơ học tập trên thiết bị. Kiểm tra dung lượng trình duyệt.', 'warning');
  }
}

function renderResultScreen(result) {
  document.getElementById('lt9-result').hidden = true;
  const isDeferred = Boolean(result.deferredGrading);
  const canShowScore = !isDeferred && (!result.assignmentId || result.resultsReleased === true || (result.scoreVisibility || 'immediate') === 'immediate');
  const canShowAnswers = !isDeferred && (!result.assignmentId || (result.answerVisibility || 'immediate') === 'immediate' || result.answerVisibility === 'instant' || (result.answerVisibility === 'after_release' && result.resultsReleased === true));

  // Vòng điểm
  const ringEl = /** @type {HTMLElement} */ (document.querySelector('.score-ring'));
  const scoreEl = document.getElementById('result-score');
  const totalEl = document.getElementById('result-total');
  const percentEl = document.getElementById('result-percent');
  const subjectEl = document.getElementById('result-subject');

  if (ringEl) {
    ringEl.style.setProperty('--percent', String(canShowScore ? result.percent : 0));
    ringEl.classList.remove('is-good', 'is-mid', 'is-low');
    if (canShowScore) {
      ringEl.classList.add(result.percent >= 80 ? 'is-good' : result.percent >= 50 ? 'is-mid' : 'is-low');
    }
  }
  const earnedDisplay = result.earnedPoints !== undefined ? result.earnedPoints : result.correct;
  const maxDisplay = result.maxPoints !== undefined ? result.maxPoints : result.total;
  const fmtPts = (n) => (Number.isFinite(Number(n)) ? String(Math.round(Number(n) * 100) / 100) : '0');
  if (scoreEl) scoreEl.textContent = canShowScore ? fmtPts(earnedDisplay) : '🔒';
  if (totalEl) totalEl.textContent = fmtPts(maxDisplay);
  if (percentEl) {
    const partialCount = Number(result.partial) || 0;
    const partialNote = partialCount > 0 ? ` · ${partialCount} câu Đ/S đạt điểm thành phần` : '';
    percentEl.textContent = canShowScore
      ? `${result.score} điểm · ${result.correct}/${result.total} câu (${result.percent}%)${partialNote}`
      : isDeferred
        ? `✅ Đã ghi nhận bài nộp (${Math.max(0, (result.total || 0) - (result.unanswered || 0))}/${result.total || 0} câu đã làm) — Giáo viên sẽ chấm và công bố điểm.`
        : '🔒 Đã nộp bài thành công — điểm số sẽ hiển thị khi giáo viên công bố kết quả.';
  }
  if (subjectEl) subjectEl.textContent = result.subjectName;

  // Thống kê
  document.getElementById('result-correct').textContent = canShowScore ? String(result.correct) : '—';
  document.getElementById('result-wrong').textContent = canShowScore ? String(result.wrong) : '—';
  document.getElementById('result-unanswered').textContent = String(result.unanswered);
  document.getElementById('result-time').textContent = formatTime(result.durationSec);

  // Nút "Chỉ làm lại những câu sai": khóa nếu đã đúng tuyệt đối 100% hoặc đang khóa kết quả / không cho làm lại
  const retryWrongBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-retry-wrong'));
  const retryAllBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-retry-all'));
  const printBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-student-print-result'));
  if (retryWrongBtn) {
    retryWrongBtn.hidden = Boolean(result.roadmapId) || !canShowAnswers || (result.assignmentId && result.allowRetake === false);
    retryWrongBtn.disabled = result.wrongIds.length === 0;
    retryWrongBtn.textContent = result.wrongIds.length > 0
      ? `Chỉ làm lại những câu sai (${result.wrongIds.length})`
      : 'Đã đúng toàn bộ câu hỏi 🎉';
  }
  if (retryAllBtn) retryAllBtn.hidden = Boolean(result.roadmapId) || !canShowAnswers || (Boolean(result.assignmentId) && result.allowRetake === false);
  if (printBtn) printBtn.hidden = !canShowAnswers;

  // Hiển thị hộp Chẩn Đoán Năng Lực AI Tức Thì ngay trên màn Kết quả (+ Banner Phòng thi CBT nếu có)
  const aiBox = document.getElementById('result-ai-diagnosis');
  const cbtBannerHtml = result.cbtMode ? renderCbtResultBanner(result) : '';
  if (aiBox && ((result.aiDiagnosis && canShowScore) || cbtBannerHtml)) {
    let diagHtml = '';
    if (result.aiDiagnosis && canShowScore) {
      const diag = result.aiDiagnosis;
      const archHtml = Array.isArray(diag.topArchetypes) && diag.topArchetypes.length > 0
        ? `<div class="ai-tag-list">${diag.topArchetypes
            .map((a) => {
              const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(String(a.color || '')) ? a.color : '#7aa2f7';
              return `<span class="ai-archetype-chip" style="--arch-color:${safeColor}">${escapeHtml(a.icon)} ${escapeHtml(a.name)} (${Number(a.count) || 0} câu)</span>`;
            })
            .join('')}</div>`
        : '';
      const weakHtml = diag.weakestAxis
        ? `<p class="small muted" style="margin-top:6px">📉 Chuyên đề cần bù đắp: <strong>${escapeHtml(diag.weakestAxis.label)}</strong> (Mức độ vững kiến thức: <strong>${Number(diag.weakestAxis.masteryPercent) || 0}%</strong>)</p>`
        : '';

      const hasFinitePred = diag.predictedScore10 !== null
        && diag.predictedScore10 !== undefined
        && diag.predictedScore10 !== ''
        && typeof diag.predictedScore10 !== 'boolean'
        && Number.isFinite(Number(diag.predictedScore10));
      const predDisplay = diag.predictedDisplay || (hasFinitePred ? `${diag.predictedScore10}đ` : 'Chưa có dữ liệu');

      diagHtml = `
      <div class="ai-result-card">
        <div class="ai-result-card__head">
          <span class="badge badge--info">🧠 Nhận xét hành vi làm bài</span>
          <span class="small muted">Điểm ước lượng: <strong>${escapeHtml(predDisplay)}</strong> · Độ tin cậy dữ liệu: <strong>${Number(diag.confidencePercent) || 0}%</strong></span>
        </div>
        <h3 class="ai-result-card__title">${escapeHtml(diag.headline)}</h3>
        ${archHtml}
        <p class="ai-result-card__desc">${escapeHtml(diag.recommendation)}</p>
        ${weakHtml}
      </div>
    `;
    }
    aiBox.innerHTML = `${cbtBannerHtml}${diagHtml}`;
    aiBox.hidden = false;
  } else if (aiBox) {
    aiBox.hidden = true;
  }

  // Reset checkbox lọc câu sai & dựng Phòng chữa bài thông minh (tôn trọng quyền xem điểm/đáp án)
  const onlyWrongChk = /** @type {HTMLInputElement} */ (document.getElementById('review-only-wrong'));
  if (onlyWrongChk) onlyWrongChk.checked = false;

  const repairRoomEl = document.getElementById('result-repair-room');
  const repairAnalysis = renderRepairRoomPanel(repairRoomEl, result, {
    onStartRepair: (_selection, opts) => startRepairPractice(opts.mode, opts),
    onFilterReview: (filterMode, meta) => {
      filterReviewCards(filterMode, meta);
      if (onlyWrongChk) onlyWrongChk.checked = filterMode !== 'all';
      if (filterMode !== 'all') {
        document.getElementById('h-review')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
  });
  updateReviewFilterBar('all');

  // Danh sách xem lại bài làm kèm Accordion lời giải + Nút "🤖 Hỏi Gia sư AI tại sao em sai?"
  const reviewWrap = document.getElementById('result-review');
  if (!reviewWrap) return;
  reviewWrap.innerHTML = '';

  if (!canShowAnswers) {
    reviewWrap.innerHTML = '<p class="muted small" style="padding:12px 0">🔒 Đáp án &amp; lời giải chi tiết đang được giáo viên khóa cho đến khi công bố kết quả.</p>';
    return;
  }

  const frag = document.createDocumentFragment();
  const seenReviewKeys = new Set();
  appendGroupedQuestionCards(frag, result.questions, (q, idx) => {
    const qKey = String(q.key ?? q.id ?? `q_${idx}`);
    const detailKey = seenReviewKeys.has(qKey) ? `${qKey}#${idx}` : qKey;
    seenReviewKeys.add(qKey);
    const detail = result.details?.[detailKey] ?? result.details?.[q.key];
    const repairItem = repairAnalysis?.itemByDetailKey?.[detailKey] || null;
    const card = createQuestionCard(q, idx, {
      userAnswer: detail?.userAnswer,
      revealed: true,
      showExplanation: true,
      openExplanation: !detail?.isCorrect, // Tự mở sẵn lời giải cho các câu làm sai
      locked: true,
    });
    card.dataset.repairGroup = repairItem
      ? repairItem.group
      : (detail?.isCorrect ? 'correct' : (!detail?.answered ? REPAIR_GROUPS.UNANSWERED : (q.type === 'truefalse' && detail?.points > 0 ? REPAIR_GROUPS.PARTIAL_TF : REPAIR_GROUPS.WRONG)));
    card.dataset.confidentWrong = repairItem?.isConfidentWrong ? '1' : '0';
    if (repairItem?.isConfidentWrong) {
      const headEl = card.querySelector('.question-card__head');
      if (headEl) {
        const confBadge = document.createElement('span');
        confBadge.className = 'repair-confident-badge';
        confBadge.textContent = 'Tự tin nhưng sai';
        headEl.appendChild(confBadge);
      }
    }

    if (['toan','vatly','tinhoc'].includes(result.subjectId) && canShowScore) {
      const details = document.createElement('details');
      if (q.qualityFlag === 'key_mismatch') {
        const notice = document.createElement('p');
        notice.className = 'small';
        notice.textContent = 'Câu đang chờ kiểm tra đáp án. Kết quả câu này được loại khỏi đánh giá năng lực.';
        card.appendChild(notice);
      }
      const title = document.createElement('summary');
      title.textContent = 'Hệ số câu hỏi và mức độ tin cậy';
      details.appendChild(title);
      details.addEventListener('toggle',async () => {
        if (!details.open || details.childElementCount > 1) return;
        const {itemParameters} = await import('../services/knowledge-graph.service.js');
        if (details.childElementCount > 1) return;
        const rows = q.type === 'truefalse' ? q.statements : [null];
        for (const statement of rows) {
          const p = itemParameters(q,statement);
          const line = document.createElement('p');
          line.className = 'small';
          const prefix = statement ? 'Ý '+statement.id+' · ' : '';
          line.textContent = prefix+'Độ khó b = '+p.b.toFixed(2)+' · a = '+p.a+' · c = '+p.c+
            ' · '+p.expectedSec+' giây tham khảo · '+
            (p.sampleSize ? 'b tạm tính từ '+p.sampleSize+' bài, a và c theo mức độ.' :
            'Ước lượng ban đầu, chưa hiệu chỉnh thực nghiệm.');
          details.appendChild(line);
        }
      });
      card.appendChild(details);
    }

    // Gắn nhãn nguyên nhân sai + nút Gia sư AI Socratic cho các câu làm sai hoặc chưa đạt điểm tối đa
    if (!detail?.isCorrect) {
      const srsUid = getState('user')?.uid || 'anon';
      const causeBar = document.createElement('div');
      causeBar.className = 'mistake-cause-bar';
      const causeLabel = document.createElement('span');
      causeLabel.className = 'mistake-cause-bar__label';
      causeLabel.textContent = 'Vì sao bạn sai câu này? (tùy chọn)';
      const chipsWrap = document.createElement('div');
      chipsWrap.className = 'mistake-cause-chips';
      let currentCause = getMistakeCause(srsUid, q.key);

      const syncCauseChips = () => {
        chipsWrap.querySelectorAll('.mistake-cause-chip').forEach((chipEl) => {
          const cid = /** @type {HTMLElement} */ (chipEl).dataset.causeId || '';
          const active = cid === currentCause;
          chipEl.classList.toggle('is-active', active);
          chipEl.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
      };

      MISTAKE_CAUSES.forEach((c) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'mistake-cause-chip';
        chip.dataset.causeId = c.id;
        chip.setAttribute('aria-pressed', currentCause === c.id ? 'true' : 'false');
        chip.textContent = `${c.icon} ${c.shortLabel}`;
        chip.addEventListener('click', () => {
          const nextCause = currentCause === c.id ? null : c.id;
          currentCause = nextCause;
          setMistakeCause(srsUid, q.key, nextCause, {
            question: q,
            subjectId: result.subjectId,
            subjectName: result.subjectName,
          });
          recordUserMistakeCauseInAiModel(result.subjectId, q.key, nextCause);
          if (result.archiveId) {
            result.causes ||= {};
            result.causes[q.key] = nextCause;
            saveDetailedAttempt(result);
          }
          syncCauseChips();
          window.dispatchEvent(new CustomEvent('srs-updated'));
        });
        chipsWrap.appendChild(chip);
      });
      syncCauseChips();
      causeBar.append(causeLabel, chipsWrap);
      card.appendChild(causeBar);

      const tutorWrap = document.createElement('div');
      tutorWrap.className = 'ai-tutor-box';
      const tutorBtn = document.createElement('button');
      tutorBtn.type = 'button';
      tutorBtn.className = 'btn btn--ghost btn--sm ai-tutor-btn';
      const spentSec = result.timePerQuestion?.[q.key];
      tutorBtn.textContent = spentSec
        ? `🤖 Phân tích nguyên nhân sai bằng AI (Thời gian làm: ${spentSec}s)`
        : '🤖 Phân tích nguyên nhân sai bằng AI';

      const tutorOutput = document.createElement('div');
      tutorOutput.className = 'ai-tutor-output math-content';
      tutorOutput.hidden = true;

      tutorBtn.addEventListener('click', async () => {
        if (!tutorOutput.hidden) {
          tutorOutput.hidden = true;
          return;
        }
        tutorBtn.disabled = true;
        const origText = tutorBtn.textContent;
        tutorBtn.textContent = '⏳ Gia sư AI đang phân tích lỗi tư duy...';
        try {
          const userCause = getMistakeCause(srsUid, q.key);
          const explanation = await explainMistakeWithAi(q, detail?.userAnswer, detail, { userCause });
          renderSafeRichText(tutorOutput, explanation);
          tutorOutput.hidden = false;
          renderMathNow(tutorOutput, { force: true });
        } catch (err) {
          tutorOutput.textContent = 'Không thể phân tích lúc này.';
          tutorOutput.hidden = false;
        } finally {
          tutorBtn.disabled = false;
          tutorBtn.textContent = origText;
        }
      });

      tutorWrap.appendChild(tutorBtn);
      tutorWrap.appendChild(tutorOutput);
      card.appendChild(tutorWrap);
    }

    // Nút nhỏ "🚩 Báo lỗi câu hỏi / góp ý nhãn chuyên đề, mức độ" trên mọi thẻ xem lại
    const errataWrap = document.createElement('div');
    errataWrap.className = 'errata-inline-box';
    const flagBtn = document.createElement('button');
    flagBtn.type = 'button';
    flagBtn.className = 'btn btn--ghost btn--sm errata-flag-btn';
    flagBtn.textContent = `🚩 Báo lỗi câu ${q.id}`;

    const formBox = document.createElement('div');
    formBox.className = 'errata-inline-form';
    formBox.hidden = true;

    const selectEl = document.createElement('select');
    selectEl.className = 'input';
    ERRATA_ISSUE_TYPES.forEach((it) => {
      const opt = document.createElement('option');
      opt.value = it.id;
      opt.textContent = it.label;
      selectEl.appendChild(opt);
    });

    const noteEl = document.createElement('input');
    noteEl.type = 'text';
    noteEl.className = 'input';
    noteEl.placeholder = 'Ghi chú ngắn (VD: Đáp án đúng phải là C / thuộc chuyên đề HHTD...)';

    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'btn btn--primary btn--sm';
    sendBtn.textContent = 'Gửi báo cáo';

    flagBtn.addEventListener('click', () => {
      formBox.hidden = !formBox.hidden;
    });

    sendBtn.addEventListener('click', async () => {
      sendBtn.disabled = true;
      try {
        const { submitQuestionErrataReport } = await import('../services/question-harvester.service.js');
        await submitQuestionErrataReport({
          question: q,
          issueType: selectEl.value,
          note: noteEl.value,
        });
        formBox.hidden = true;
        flagBtn.textContent = '✓ Đã gửi góp ý câu hỏi';
        flagBtn.disabled = true;
        toastFn?.(`✓ Đã ghi nhận góp ý cho câu ${q.id}. Cảm ơn bạn!`, 'success');
      } catch (err) {
        toastFn?.(err.message || 'Không gửi được báo cáo lúc này.', 'error');
      } finally {
        sendBtn.disabled = false;
      }
    });

    formBox.append(selectEl, noteEl, sendBtn);
    errataWrap.append(flagBtn, formBox);
    card.appendChild(errataWrap);

    return card;
  });
  reviewWrap.appendChild(frag);
}

function updateReviewFilterBar(filterMode = 'all', meta = null) {
  const bar = document.getElementById('result-review-filter-bar');
  if (!bar) return;
  if (!filterMode || filterMode === 'all') {
    bar.hidden = true;
    bar.innerHTML = '';
    return;
  }
  const labels = {
    [REPAIR_GROUPS.ALL_UNMET]: 'Tất cả câu chưa đạt',
    [REPAIR_GROUPS.WRONG]: 'Riêng câu sai (0 điểm)',
    [REPAIR_GROUPS.UNANSWERED]: 'Riêng câu bỏ trống',
    [REPAIR_GROUPS.PARTIAL_TF]: 'Đúng/Sai chưa trọn điểm',
    [REPAIR_GROUPS.CONFIDENT_WRONG]: 'Tự tin nhưng sai',
  };
  const label = meta?.label || labels[filterMode] || 'Nhóm đã lọc';
  const countPart = Number.isFinite(Number(meta?.count)) ? ` (${Number(meta.count)} câu)` : '';
  bar.hidden = false;
  bar.innerHTML = `
    <span class="small">Đang lọc xem lại: <strong>${escapeHtml(label)}${escapeHtml(countPart)}</strong></span>
    <button type="button" class="btn btn--ghost btn--sm" data-action="clear-repair-filter">Hiện tất cả</button>
  `;
  bar.querySelector('[data-action="clear-repair-filter"]')?.addEventListener('click', () => {
    filterReviewCards('all');
    const onlyWrongChk = /** @type {HTMLInputElement|null} */ (document.getElementById('review-only-wrong'));
    if (onlyWrongChk) onlyWrongChk.checked = false;
    const repairEl = document.getElementById('result-repair-room');
    repairEl?._syncRepairReviewFilter?.('all');
  });
}

function filterReviewCards(filterOrBool, meta = null) {
  const reviewWrap = document.getElementById('result-review');
  if (!reviewWrap) return;
  const filterMode = typeof filterOrBool === 'boolean'
    ? (filterOrBool ? REPAIR_GROUPS.ALL_UNMET : 'all')
    : (filterOrBool || 'all');

  let visibleCount = 0;
  reviewWrap.querySelectorAll('.question-card').forEach((card) => {
    const group = card.dataset.repairGroup || (card.dataset.state === 'correct' ? 'correct' : REPAIR_GROUPS.WRONG);
    const isConfidentWrong = card.dataset.confidentWrong === '1';
    const show = matchesReviewFilter({ group, isConfidentWrong }, filterMode);
    card.hidden = !show;
    if (show) visibleCount += 1;
  });
  reviewWrap.querySelectorAll('.stimulus-group').forEach((groupEl) => {
    groupEl.hidden = !groupEl.querySelector('.question-card:not([hidden])');
  });

  updateReviewFilterBar(filterMode, meta ? { ...meta, count: visibleCount } : { count: visibleCount });
}

/* --------------------------------------------------------------------------
   Làm lại câu sai / Làm lại toàn bộ / Phòng chữa bài thông minh
   -------------------------------------------------------------------------- */

function startRepairPractice(mode = REPAIR_GROUPS.ALL_UNMET, { prioritizeConfidentWrong = true } = {}) {
  const last = getState('lastResult');
  const analysis = analyzeRepairResult(last);
  if (!analysis.accessible || !analysis.permissions.canRetake) {
    toastFn?.(analysis.permissions.reason || 'Không thể mở phiên chữa bài lúc này.', 'warning');
    return;
  }

  const selection = selectRepairQuestions(analysis, mode, { prioritizeConfidentWrong });
  if (selection.blocked || !selection.questions.length) {
    toastFn?.(selection.reason || 'Nhóm đã chọn không có câu nào để luyện lại.', 'warning');
    return;
  }

  if (selection.hasCertaintyPriority) {
    toastFn?.(`Ưu tiên ${selection.prioritizedCount} câu "Chắc chắn" nhưng sai lên đầu phiên chữa bài.`, 'info');
  }

  startQuiz({
    subjectId: last.subjectId,
    subjectName: last.subjectName,
    topicId: last.topicId || null,
    levelId: last.levelId || null,
    allowSelectiveHarvest: last.allowSelectiveHarvest !== false,
    analyticsTier: last.allowSelectiveHarvest === false ? 'basic' : 'deep',
    questions: selection.questions,
    isRetry: true,
    repairLabel: selection.label,
    preserveQuestionOrder: selection.hasCertaintyPriority,
  });
}

function retryWrongQuestions() {
  const last = getState('lastResult');
  if (!last || !last.wrongIds?.length) return;

  const wrongSet = new Set(last.wrongIds);
  const wrongQuestions = last.questions.filter((q) => wrongSet.has(q.key));

  startQuiz({
    subjectId: last.subjectId,
    subjectName: last.subjectName,
    topicId: last.topicId || null,
    levelId: last.levelId || null,
    questions: wrongQuestions,
    isRetry: true,
  });
}

function retryAllQuestions() {
  const last = getState('lastResult');
  if (!last || !last.questions?.length) return;

  startQuiz({
    subjectId: last.subjectId,
    subjectName: last.subjectName,
    topicId: last.topicId || null,
    levelId: last.levelId || null,
    questions: last.questions,
    isRetry: false,
  });
}

/**
 * Mở lại màn hình Kết quả & Xem lại từ 1 snapshot lịch sử bài làm cũ (không ghi đè lịch sử/AI).
 */
export async function viewSavedResultSnapshot(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.questions) || !snapshot.questions.length) return;
  const graded = gradeQuiz(snapshot.questions, snapshot.answers || {}, { subjectId: snapshot.subjectId });
  const keepNum = (v, fallback) => (v !== undefined && v !== null && Number.isFinite(Number(v)) ? Number(v) : fallback);
  const savedEarned = keepNum(snapshot.earnedPoints, graded.earnedPoints);
  const savedMax = keepNum(snapshot.maxPoints, graded.maxPoints);
  const fullResult = {
    ...graded,
    score: keepNum(snapshot.score, graded.score),
    earnedPoints: savedEarned,
    maxPoints: savedMax,
    percent: savedMax > 0 ? Math.round((savedEarned / savedMax) * 100) : graded.percent,
    correct: keepNum(snapshot.correct, graded.correct),
    wrong: keepNum(snapshot.wrong, graded.wrong),
    unanswered: keepNum(snapshot.unanswered, graded.unanswered),
    total: keepNum(snapshot.total, graded.total),
    subjectId: snapshot.subjectId,
    subjectName: snapshot.subjectName || snapshot.subjectId,
    topicId: snapshot.topicId || null,
    levelId: snapshot.levelId || null,
    assignmentId: snapshot.assignmentId || null,
    scoreVisibility: snapshot.scoreVisibility || 'immediate',
    answerVisibility: snapshot.answerVisibility || 'immediate',
    resultsReleased: Boolean(snapshot.resultsReleased),
    allowRetake: snapshot.allowRetake !== false,
    durationSec: Number(snapshot.durationSec) || 0,
    createdAt: Number(snapshot.createdAt) || Date.now(),
    questions: snapshot.questions,
    answers: snapshot.answers || {},
  };
  setState('lastResult', fullResult);
  if (!deferredGrading && !quiz.roadmapId) {
    try {
      ingestQuizResultToSrs(getState('user')?.uid || 'anon', fullResult);
      window.dispatchEvent(new CustomEvent('srs-updated'));
    } catch (err) {
      console.warn('[controller] Cập nhật Sổ lỗi SRS lỗi:', err);
    }
  }
  renderResultScreen(fullResult);
  updateResultSyncBadge('synced');
  await navigate('result', { force: true });
}

/* --------------------------------------------------------------------------
   Tự động lưu & khôi phục bản nháp bài làm (chống mất bài khi F5 / tụt pin)
   -------------------------------------------------------------------------- */

const DRAFT_MAX_AGE_MS = 4 * 60 * 60 * 1000; // 4 giờ

function loadQuizDraft(draftKey) {
  if (!draftKey) return null;
  try {
    const raw = localStorage.getItem(draftKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.savedAt || Date.now() - Number(parsed.savedAt) > DRAFT_MAX_AGE_MS) {
      localStorage.removeItem(draftKey);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveQuizDraft(quiz) {
  if (!quiz?.draftKey || quiz.submitted || quiz.isRetry || quiz.isRemedial) return;
  try {
    const answers = quiz.answers || {};
    const flagged = {};
    Object.entries(quiz.flagged || {}).forEach(([k, v]) => {
      if (v) flagged[k] = true;
    });
    if (Object.keys(answers).length === 0 && Object.keys(flagged).length === 0) return;
    localStorage.setItem(
      quiz.draftKey,
      JSON.stringify({
        answers,
        checked: quiz.checked || {},
        flagged, certainty:quiz.certainty, changes:quiz.changes,
        timePerQuestion: quiz.timePerQuestion || {},
        tabSwitches: Number(quiz.tabSwitches) || 0,
        focusLossCount: Number(quiz.focusLossCount) || 0,
        startedAt: quiz.startedAt || Date.now(),
        durationSec: quiz.durationSec || 0,
        cbtMode: Boolean(quiz.cbtMode),
        isSrsReview: Boolean(quiz.isSrsReview),
        ...(quiz.assignmentId && Array.isArray(quiz.questions)
          ? { drawnQuestionKeys: quiz.questions.map((q) => String(q?.key || q?.id || '')).filter(Boolean) }
          : {}),
        ...(!quiz.assignmentId && Array.isArray(quiz.questions) && quiz.questions.length <= 60
          ? { questions: quiz.questions }
          : {}),
        savedAt: Date.now(),
      })
    );
  } catch { /* ignore quota errors */ }
}

function clearQuizDraft(draftKey) {
  if (!draftKey) return;
  try {
    localStorage.removeItem(draftKey);
  } catch { /* ignore */ }
}
