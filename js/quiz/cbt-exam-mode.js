/* ==========================================================================
   js/quiz/cbt-exam-mode.js — Chế độ Phòng thi máy tính (CBT Exam Mode)
   - Kiểm tra mức độ hoàn thành câu hỏi (bao gồm Đúng/Sai 4 mệnh đề).
   - Tổng hợp báo cáo trước khi nộp bài & định dạng thông báo xác nhận.
   - Đồng bộ badge trạng thái phòng thi trên header & banner kết quả tác phong.
   Dev by Thkc
   ========================================================================== */

import { isAnswered } from './grader.js';
import { escapeHtml } from '../core/dom.js';

/**
 * Kiểm tra câu hỏi đã được trả lời đầy đủ chưa.
 * Với câu Đúng/Sai (`truefalse`), bắt buộc phải chọn đủ tất cả mệnh đề.
 * @param {Object} question
 * @param {any} userAnswer
 * @returns {boolean}
 */
export function isQuestionCompletelyAnswered(question, userAnswer) {
  if (
    question?.type === 'truefalse' &&
    Array.isArray(question.statements) &&
    question.statements.length > 0
  ) {
    return question.statements.every((s) => typeof userAnswer?.[s.id] === 'boolean');
  }
  return isAnswered(userAnswer, question);
}

function resolvePartKey(question) {
  const part = Number(question?.part);
  if (part === 1 || part === 2 || part === 3) return `part${part}`;
  if (question?.type === 'truefalse') return 'part2';
  if (question?.type === 'short') return 'part3';
  return 'part1';
}

function hasPartialTrueFalseAnswer(question, userAnswer) {
  if (!userAnswer || typeof userAnswer !== 'object') return false;
  if (Array.isArray(question?.statements) && question.statements.length > 0) {
    const count = question.statements.filter((s) => typeof userAnswer[s.id] === 'boolean').length;
    return count > 0 && count < question.statements.length;
  }
  const boolCount = Object.values(userAnswer).filter((v) => typeof v === 'boolean').length;
  return boolCount > 0 && boolCount < 4;
}

/**
 * Tổng hợp báo cáo trạng thái làm bài trước khi nộp ở chế độ CBT.
 * @param {Array<Object>} questions
 * @param {Object} answers
 * @param {Object} flagged
 * @param {{tabSwitches?: number, focusLossCount?: number, remainingSec?: number}} [meta]
 */
export function buildCbtPreSubmitReport(questions = [], answers = {}, flagged = {}, meta = {}) {
  const parts = {
    part1: { total: 0, answered: 0, unanswered: 0, partialTf: 0 },
    part2: { total: 0, answered: 0, unanswered: 0, partialTf: 0 },
    part3: { total: 0, answered: 0, unanswered: 0, partialTf: 0 },
  };

  let completedCount = 0;
  let unansweredCount = 0;
  let partialTfCount = 0;
  let flaggedCount = 0;
  let firstIncompleteIndex = -1;

  const list = Array.isArray(questions) ? questions : [];
  for (let i = 0; i < list.length; i += 1) {
    const q = list[i];
    const qid = q?.key || q?.id;
    const ans = qid ? answers?.[qid] : undefined;
    const bucket = parts[resolvePartKey(q)];
    bucket.total += 1;

    if (qid && flagged?.[qid]) {
      flaggedCount += 1;
    }

    if (isQuestionCompletelyAnswered(q, ans)) {
      bucket.answered += 1;
      completedCount += 1;
      continue;
    }

    bucket.unanswered += 1;
    unansweredCount += 1;
    if (firstIncompleteIndex === -1) {
      firstIncompleteIndex = i;
    }

    const isTf = q?.type === 'truefalse' || Number(q?.part) === 2;
    if (isTf && (isAnswered(ans, q) || hasPartialTrueFalseAnswer(q, ans))) {
      bucket.partialTf += 1;
      partialTfCount += 1;
    }
  }

  return {
    parts,
    totalQuestions: list.length,
    completedCount,
    unansweredCount,
    partialTfCount,
    flaggedCount,
    firstIncompleteIndex,
    tabSwitches: Number(meta?.tabSwitches) || 0,
    focusLossCount: Number(meta?.focusLossCount) || 0,
    remainingSec: Number(meta?.remainingSec) || 0,
  };
}

/**
 * Tạo thông báo xác nhận nộp bài rõ ràng từ báo cáo CBT.
 * @param {ReturnType<typeof buildCbtPreSubmitReport>} report
 * @returns {string}
 */
export function formatCbtConfirmMessage(report = {}) {
  const total = Number(report.totalQuestions) || 0;
  const completed = Number(report.completedCount) || 0;
  const unanswered = Number(report.unansweredCount) || 0;
  const partialTf = Number(report.partialTfCount) || 0;
  const flagged = Number(report.flaggedCount) || 0;
  const violations = (Number(report.tabSwitches) || 0) + (Number(report.focusLossCount) || 0);
  const parts = report.parts || {};

  const lines = [
    'Xác nhận nộp bài phòng thi CBT?',
    `• Đã hoàn thành đầy đủ: ${completed}/${total} câu.`,
  ];

  if (unanswered > 0) {
    const details = [];
    if ((parts.part1?.unanswered || 0) > 0) {
      details.push(`Phần I còn ${parts.part1.unanswered} câu trống`);
    }
    if ((parts.part2?.unanswered || 0) > 0) {
      const p2 = parts.part2;
      const partialNote = (p2.partialTf || 0) > 0 ? `, gồm ${p2.partialTf} câu chưa chọn đủ 4 mệnh đề` : '';
      details.push(`Phần II còn ${p2.unanswered} câu chưa xong${partialNote}`);
    }
    if ((parts.part3?.unanswered || 0) > 0) {
      details.push(`Phần III còn ${parts.part3.unanswered} câu trống`);
    }
    const suffix = details.length > 0 ? ` (${details.join('; ')})` : '';
    lines.push(`• Chưa hoàn thành: ${unanswered} câu${suffix}.`);
  } else if (partialTf > 0) {
    lines.push(`• Phần II: ${partialTf} câu chưa chọn đủ 4 mệnh đề.`);
  }

  if (flagged > 0) {
    lines.push(`• Đang gắn cờ phân vân: ${flagged} câu.`);
  }
  if (violations > 0) {
    lines.push(`• Cảnh báo rời màn hình: ${violations} lần.`);
  }

  return lines.join('\n');
}

/**
 * Đồng bộ badge trạng thái phòng thi CBT trên smart header.
 * @param {Object} quiz
 */
export function syncCbtHeaderBadge(quiz) {
  if (typeof document === 'undefined') return;
  const row = document.querySelector('#quiz-header .smart-header__row');
  if (!row) return;

  const timerEl = document.getElementById('quiz-timer');
  let badge = document.getElementById('quiz-cbt-badge');
  if (!badge) {
    badge = document.createElement('span');
    badge.id = 'quiz-cbt-badge';
    badge.className = 'cbt-header-badge';
    if (timerEl && timerEl.parentNode === row) {
      row.insertBefore(badge, timerEl);
    } else {
      row.appendChild(badge);
    }
  }

  if (!quiz?.cbtMode || quiz?.submitted) {
    badge.hidden = true;
    badge.classList.remove('is-warn', 'is-danger');
    return;
  }

  badge.hidden = false;
  const violations = (Number(quiz.tabSwitches) || 0) + (Number(quiz.focusLossCount) || 0);
  badge.textContent = violations === 0
    ? '🖥️ Phòng thi'
    : `🖥️ Phòng thi · Cảnh báo: ${violations}`;
  badge.classList.toggle('is-warn', violations >= 1 && violations < 3);
  badge.classList.toggle('is-danger', violations >= 3);
}

/**
 * Render banner tóm tắt tác phong phòng thi máy tính trong màn Kết quả.
 * @param {Object} result
 * @returns {string}
 */
export function renderCbtResultBanner(result) {
  if (!result?.cbtMode) return '';

  const avgSec = Math.round((Number(result.durationSec) || 0) / Math.max(1, Number(result.total) || 1));
  const tabSwitches = Number(result.tabSwitches) || 0;
  const focusLossCount = Number(result.focusLossCount) || 0;
  const violations = tabSwitches + focusLossCount;

  const statusText = violations === 0
    ? 'Nghiêm túc 100%'
    : `Có ${violations} lần rời màn hình`;
  const statusClass = violations === 0 ? 'is-clean' : (violations >= 3 ? 'is-danger' : 'is-warn');

  return `
    <div class="cbt-result-banner ${escapeHtml(statusClass)}">
      <div class="cbt-result-banner__title">🖥️ Tác phong phòng thi máy tính</div>
      <div class="cbt-result-banner__meta">
        <span>Kỷ luật: <strong>${escapeHtml(statusText)}</strong></span>
        <span>Tốc độ TB: <strong>${escapeHtml(String(avgSec))}s/câu</strong></span>
        <span>Chuyển tab: <strong>${escapeHtml(String(tabSwitches))}</strong></span>
        <span>Mất tiêu điểm: <strong>${escapeHtml(String(focusLossCount))}</strong></span>
      </div>
    </div>
  `.trim();
}
