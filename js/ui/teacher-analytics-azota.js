/* ==========================================================================
   js/ui/teacher-analytics-azota.js
   Giao diện Thống Kê Trực Tuyến Kiểu Azota cho Giáo Viên:
   - So sánh KPI liên lớp cho đề giao nhiều lớp.
   - Ma trận câu hỏi & phân bố % chọn đáp án (A/B/C/D, Đúng/Sai a-b-c-d, Trả lời ngắn)
     kèm danh sách học sinh chọn từng phương án nhiễu để chữa đề trực tiếp trên lớp.
   - Phổ điểm & Bảng phân loại học lực chuẩn phổ thông (Giỏi / Khá / Đạt / Chưa đạt).
   - Tờ bài làm chi tiết từng câu của học sinh (Answer Grid, lọc câu sai / làm nhanh,
     chuyển lịch sử lần làm bài, thời gian làm từng câu, lời giải chi tiết).
   - Sổ điểm trực tuyến theo Lớp & Hồ sơ học tập cá nhân HS (biểu đồ đường SVG).
   Dev by Thkc
   ========================================================================== */

import { escapeHtml, isSafeResourceUrl } from '../core/dom.js';
import { gradeQuestion } from '../quiz/grader.js';

const OPT_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

/**
 * Lấy điểm của 1 bài nộp theo chế độ: lần đầu (`first`), cao nhất (`best`), hoặc gần nhất (`latest`).
 * @param {Object} sub
 * @param {'first'|'best'|'latest'} [scoreMode='latest']
 * @returns {number}
 */
export function resolveSubmissionScore(sub, scoreMode = 'latest') {
  if (!sub || typeof sub !== 'object') return 0;
  if (sub.approvalStatus === 'rejected') return 0;
  const latest = Number(sub.score);
  const first = Number(sub.firstScore);
  const best = Number(sub.bestScore);
  if (scoreMode === 'first' && Number.isFinite(first)) return Math.round(first * 100) / 100;
  if (scoreMode === 'best' && Number.isFinite(best)) return Math.round(best * 100) / 100;
  return Number.isFinite(latest) ? Math.round(latest * 100) / 100 : 0;
}

/**
 * Xác định lớp của 1 bài nộp từ `sub.classId`, hoặc đối chiếu ngược vào `classesMap`.
 * @param {Object} sub
 * @param {Object|null} exam
 * @param {Map<string, Object>} classesMap
 * @returns {{classId: string, className: string}}
 */
export function resolveSubmissionClass(sub, exam, classesMap = new Map()) {
  const uid = sub?.studentUid || sub?.id || '';
  if (sub?.classId && classesMap.has(sub.classId)) {
    const cls = classesMap.get(sub.classId);
    return { classId: cls.id, className: cls.name || sub.className || 'Lớp học' };
  }
  if (sub?.classId && sub?.className) {
    return { classId: sub.classId, className: sub.className };
  }
  const examClassIds = [
    ...(Array.isArray(exam?.classIds) ? exam.classIds : []),
    ...(exam?.classId ? [exam.classId] : []),
  ];
  for (const cid of examClassIds) {
    const cls = classesMap.get(cid);
    if (!cls) continue;
    if (cls.membersMap?.[uid] || (Array.isArray(cls.approvedStudentIds) && cls.approvedStudentIds.includes(uid))) {
      return { classId: cls.id, className: cls.name || 'Lớp học' };
    }
  }
  if (examClassIds.length === 1 && classesMap.has(examClassIds[0])) {
    const cls = classesMap.get(examClassIds[0]);
    return { classId: cls.id, className: cls.name || 'Lớp học' };
  }
  for (const cls of classesMap.values()) {
    if (cls.membersMap?.[uid] || (Array.isArray(cls.approvedStudentIds) && cls.approvedStudentIds.includes(uid))) {
      return { classId: cls.id, className: cls.name || 'Lớp học' };
    }
  }
  return { classId: '__free__', className: sub?.className || 'Thí sinh tự do' };
}

/**
 * Tổng hợp KPI so sánh giữa các lớp làm cùng 1 đề.
 */
export function buildClassComparisonStats(exam, submissions = [], classesMap = new Map(), scoreMode = 'latest') {
  const groups = new Map();
  const examClassIds = [
    ...(Array.isArray(exam?.classIds) ? exam.classIds : []),
    ...(exam?.classId ? [exam.classId] : []),
  ];
  const uniqueExamClassIds = [...new Set(examClassIds.filter(Boolean))];

  uniqueExamClassIds.forEach((cid) => {
    const cls = classesMap.get(cid);
    const rosterTotal = cls?.rosterMap ? Object.keys(cls.rosterMap).length : (cls?.approvedStudentIds?.length || 0);
    groups.set(cid, {
      classId: cid,
      className: cls?.name || cid,
      rosterTotal,
      scores: [],
    });
  });

  submissions.forEach((sub) => {
    const { classId, className } = resolveSubmissionClass(sub, exam, classesMap);
    if (!groups.has(classId)) {
      const cls = classesMap.get(classId);
      const rosterTotal = cls?.rosterMap ? Object.keys(cls.rosterMap).length : 0;
      groups.set(classId, { classId, className, rosterTotal, scores: [] });
    }
    groups.get(classId).scores.push(resolveSubmissionScore(sub, scoreMode));
  });

  return [...groups.values()].map((g) => {
    const count = g.scores.length;
    const avg = count ? Math.round((g.scores.reduce((a, b) => a + b, 0) / count) * 100) / 100 : 0;
    const max = count ? Math.max(...g.scores) : null;
    const min = count ? Math.min(...g.scores) : null;
    const pass = g.scores.filter((s) => s >= 5).length;
    const good = g.scores.filter((s) => s >= 8).length;
    return {
      ...g,
      submittedCount: count,
      avgScore: avg,
      maxScore: max,
      minScore: min,
      passRate: count ? Math.round((pass / count) * 100) : 0,
      goodRate: count ? Math.round((good / count) * 100) : 0,
    };
  });
}

export function renderClassComparisonHtml(stats = [], activeClassFilter = 'all') {
  if (!Array.isArray(stats) || stats.length < 2) return '';
  return `
    <div class="lms-box azota-class-compare" style="margin-bottom:12px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <strong class="small">🏫 So sánh nhanh giữa các lớp (${stats.length} nhóm)</strong>
        <small class="muted">Bấm vào 1 lớp để lọc nhanh bảng điểm bên dưới</small>
      </div>
      <div class="lms-table-wrap">
        <table class="lms-table azota-compare-table">
          <thead>
            <tr>
              <th>Lớp / Nhóm</th>
              <th>Đã nộp</th>
              <th>Điểm TB</th>
              <th>Cao / Thấp</th>
              <th>Đạt (≥5đ)</th>
              <th>Giỏi (≥8đ)</th>
            </tr>
          </thead>
          <tbody>
            ${stats.map((st) => {
              const isSelected = activeClassFilter === st.classId;
              const ratioText = st.rosterTotal > 0 ? `${st.submittedCount}/${st.rosterTotal}` : `${st.submittedCount} HS`;
              return `
                <tr class="azota-clickable-row ${isSelected ? 'is-selected' : ''}" data-azota-filter-class="${escapeHtml(st.classId)}">
                  <td><strong>${escapeHtml(st.className)}</strong></td>
                  <td>${ratioText}</td>
                  <td><strong>${st.submittedCount ? `${st.avgScore}đ` : '—'}</strong></td>
                  <td>${st.submittedCount ? `${st.maxScore} / ${st.minScore}` : '—'}</td>
                  <td>${st.submittedCount ? `${st.passRate}%` : '—'}</td>
                  <td>${st.submittedCount ? `${st.goodRate}%` : '—'}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/**
 * Phân tích Ma trận câu hỏi kiểu Azota: tỷ lệ Đúng/Sai/Bỏ trống & phân bố chọn A/B/C/D từng câu.
 */
export function analyzeQuestionMatrix(questions = [], submissions = [], subjectId = '') {
  return questions.map((q, idx) => {
    const qKey = q.key || q.id;
    const eligibleSubs = submissions.filter(
      (sub) => !Array.isArray(sub?.drawnQuestionKeys) || sub.drawnQuestionKeys.length === 0 || sub.drawnQuestionKeys.includes(qKey)
    );
    const subDenom = eligibleSubs.length;
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;
    let totalTimeSec = 0;
    let timedCount = 0;

    // Phân bố chọn đáp án
    const mcqBuckets = q.type === 'mcq' && Array.isArray(q.options)
      ? q.options.map((_, i) => ({ index: i, letter: OPT_LETTERS[i] || String(i + 1), students: [] }))
      : [];
    const tfBuckets = q.type === 'truefalse' && Array.isArray(q.statements)
      ? q.statements.map((st) => ({ id: st.id, text: st.text, answer: st.answer, correct: 0, wrong: 0, blank: 0, wrongStudents: [] }))
      : [];
    const shortWrongMap = new Map(); // normalizedText -> { text, students: [] }

    eligibleSubs.forEach((sub) => {
      const rawAns = sub?.rawAnswers?.[qKey];
      const tSec = Number(sub?.timePerQuestion?.[qKey]);
      if (Number.isFinite(tSec) && tSec > 0) {
        totalTimeSec += tSec;
        timedCount += 1;
      }
      const res = gradeQuestion(q, rawAns, { subjectId });
      if (!res.answered) {
        unansweredCount += 1;
      } else if (res.isCorrect) {
        correctCount += 1;
      } else {
        wrongCount += 1;
      }

      const stuLabel = sub.studentName || sub.studentCode || 'Học sinh';
      if (q.type === 'mcq' && Number.isInteger(rawAns) && mcqBuckets[rawAns]) {
        mcqBuckets[rawAns].students.push(stuLabel);
      } else if (q.type === 'truefalse' && tfBuckets.length > 0) {
        const ansObj = rawAns && typeof rawAns === 'object' ? rawAns : {};
        tfBuckets.forEach((b) => {
          const picked = ansObj[b.id];
          if (typeof picked !== 'boolean') b.blank += 1;
          else if (picked === b.answer) b.correct += 1;
          else {
            b.wrong += 1;
            b.wrongStudents.push(stuLabel);
          }
        });
      } else if (q.type === 'short' && res.answered && !res.isCorrect) {
        const txt = String(rawAns).trim();
        const keyNorm = txt.toLowerCase();
        if (!shortWrongMap.has(keyNorm)) shortWrongMap.set(keyNorm, { text: txt, students: [] });
        shortWrongMap.get(keyNorm).students.push(stuLabel);
      }
    });

    const correctPct = subDenom ? Math.round((correctCount / subDenom) * 100) : 0;
    const wrongPct = subDenom ? Math.round((wrongCount / subDenom) * 100) : 0;
    const blankPct = subDenom ? Math.max(0, 100 - correctPct - wrongPct) : 0;
    const avgTimeSec = timedCount ? Math.round(totalTimeSec / timedCount) : 0;
    const topShortWrongs = [...shortWrongMap.values()]
      .sort((a, b) => b.students.length - a.students.length)
      .slice(0, 4);

    return {
      index: idx + 1,
      key: qKey,
      question: q,
      totalSubs: subDenom,
      correctCount,
      wrongCount,
      unansweredCount,
      correctPct,
      wrongPct,
      blankPct,
      avgTimeSec,
      mcqBuckets,
      tfBuckets,
      topShortWrongs,
    };
  });
}

function getOptionText(opt) {
  if (opt && typeof opt === 'object') return safeDisplayText(opt);
  return String(opt ?? '');
}

/**
 * Dựng giao diện Ma trận câu hỏi & phân bố % chọn đáp án kiểu Azota.
 */
export function renderQuestionMatrixHtml(matrix = [], { sortMode = 'wrong_desc' } = {}) {
  if (!matrix.length) {
    return '<p class="muted small" style="padding:12px">Không tải được danh sách câu hỏi của đề này.</p>';
  }
  const sorted = [...matrix];
  if (sortMode === 'wrong_desc') {
    sorted.sort((a, b) => (b.wrongPct + b.blankPct) - (a.wrongPct + a.blankPct) || a.index - b.index);
  } else if (sortMode === 'correct_desc') {
    sorted.sort((a, b) => b.correctPct - a.correctPct || a.index - b.index);
  } else {
    sorted.sort((a, b) => a.index - b.index);
  }

  return `
    <div class="azota-matrix-toolbar">
      <strong class="small">🧩 Phân tích từng câu hỏi (${matrix.length} câu)</strong>
      <select class="input" data-azota-q-sort style="width:auto;min-width:190px;padding:4px 8px;font-size:12px" aria-label="Sắp xếp câu hỏi">
        <option value="wrong_desc" ${sortMode === 'wrong_desc' ? 'selected' : ''}>Ưu tiên câu sai nhiều nhất</option>
        <option value="index_asc" ${sortMode === 'index_asc' ? 'selected' : ''}>Thứ tự Câu 1 → Câu ${matrix.length}</option>
        <option value="correct_desc" ${sortMode === 'correct_desc' ? 'selected' : ''}>Câu làm đúng nhiều nhất</option>
      </select>
    </div>
    <div class="azota-q-matrix-list">
      ${sorted.map((item) => {
        const q = item.question;
        const typeLabel = q.type === 'truefalse' ? 'Đúng / Sai' : q.type === 'short' ? 'Trả lời ngắn' : 'Trắc nghiệm';
        let distHtml = '';
        if (q.type === 'mcq' && item.mcqBuckets.length > 0) {
          distHtml = `
            <div class="azota-distractor-list">
              ${item.mcqBuckets.map((b) => {
                const pct = item.totalSubs ? Math.round((b.students.length / item.totalSubs) * 100) : 0;
                const isAns = b.index === q.answer;
                const optTxt = getOptionText(q.options?.[b.index]);
                return `
                  <details class="azota-distractor-row ${isAns ? 'is-correct' : (pct >= 25 ? 'is-trap' : '')}">
                    <summary>
                      <span class="azota-distractor-label"><strong>${b.letter}${isAns ? ' ✓' : ''}</strong> <span class="math-content">${escapeHtml(optTxt.slice(0, 120))}</span></span>
                      <span class="azota-distractor-meta">${pct}% (${b.students.length} HS)</span>
                    </summary>
                    <div class="azota-distractor-bar-track"><div class="azota-distractor-bar-fill" style="width:${pct}%"></div></div>
                    <div class="azota-distractor-students small muted">
                      ${b.students.length ? `HS chọn ${b.letter}: ${b.students.map((n) => escapeHtml(n)).join(', ')}` : `Chưa có học sinh chọn phương án ${b.letter}.`}
                    </div>
                  </details>
                `;
              }).join('')}
            </div>
          `;
        } else if (q.type === 'truefalse' && item.tfBuckets.length > 0) {
          distHtml = `
            <div class="azota-distractor-list">
              ${item.tfBuckets.map((b) => {
                const cPct = item.totalSubs ? Math.round((b.correct / item.totalSubs) * 100) : 0;
                return `
                  <details class="azota-distractor-row ${cPct < 50 ? 'is-trap' : 'is-correct'}">
                    <summary>
                      <span class="azota-distractor-label"><strong>Ý ${escapeHtml(String(b.id).toUpperCase())} (${b.answer ? 'Đúng' : 'Sai'})</strong>: <span class="math-content">${escapeHtml(String(b.text || '').slice(0, 120))}</span></span>
                      <span class="azota-distractor-meta">${cPct}% đúng · ${b.wrong} sai</span>
                    </summary>
                    <div class="azota-distractor-bar-track"><div class="azota-distractor-bar-fill" style="width:${cPct}%"></div></div>
                    <div class="azota-distractor-students small muted">
                      ${b.wrongStudents.length ? `HS chọn sai ý ${escapeHtml(b.id)}: ${b.wrongStudents.map((n) => escapeHtml(n)).join(', ')}` : 'Không có học sinh chọn sai ý này.'}
                    </div>
                  </details>
                `;
              }).join('')}
            </div>
          `;
        } else if (q.type === 'short') {
          const ansText = Array.isArray(q.answer) ? q.answer.join(' / ') : String(q.answer ?? '');
          distHtml = `
            <div class="small" style="margin-top:6px">
              <div>Đáp án chuẩn: <strong class="text-ok">${escapeHtml(ansText)}</strong></div>
              ${item.topShortWrongs.length > 0
                ? `<div class="muted" style="margin-top:4px">Đáp án sai phổ biến: ${item.topShortWrongs.map((w) => `<span class="badge badge--bad" style="margin:2px">${escapeHtml(w.text)} (${w.students.length} HS)</span>`).join('')}</div>`
                : '<div class="muted" style="margin-top:4px">Không có đáp án sai nổi bật.</div>'}
            </div>
          `;
        }

        return `
          <article class="azota-q-card">
            <header class="azota-q-card__head">
              <div>
                <strong>Câu ${item.index}</strong>
                <span class="badge" style="margin-left:6px">${typeLabel}</span>
                ${item.avgTimeSec > 0 ? `<small class="muted" style="margin-left:6px">⏱ TB ${item.avgTimeSec}s</small>` : ''}
              </div>
              <div class="azota-q-card__stats">
                <span class="status-badge status-badge--good">✓ ${item.correctPct}% (${item.correctCount})</span>
                <span class="status-badge status-badge--low">✗ ${item.wrongPct}% (${item.wrongCount})</span>
                ${item.unansweredCount > 0 ? `<span class="badge">Bỏ: ${item.unansweredCount}</span>` : ''}
              </div>
            </header>
            <div class="azota-q-card__stem math-content">${escapeHtml(q.question || '')}</div>
            ${q.image ? `<img class="azota-q-img" src="${escapeHtml(q.image)}" alt="Hình câu ${item.index}" loading="lazy" />` : ''}
            ${distHtml}
          </article>
        `;
      }).join('')}
    </div>
  `;
}

/**
 * Bảng phân loại học lực chuẩn phổ thông (Giỏi / Khá / Đạt / Chưa đạt).
 */
export function renderGradeDistributionSummaryHtml(submissions = [], scoreMode = 'latest') {
  const n = submissions.length;
  const scores = submissions.map((s) => resolveSubmissionScore(s, scoreMode));
  const tiers = [
    { label: 'Giỏi (8.0 – 10.0)', cls: 'status-badge--good', count: scores.filter((s) => s >= 8).length },
    { label: 'Khá (6.5 – 7.9)', cls: 'status-badge--mid', count: scores.filter((s) => s >= 6.5 && s < 8).length },
    { label: 'Đạt / TB (5.0 – 6.4)', cls: 'status-badge--mid', count: scores.filter((s) => s >= 5 && s < 6.5).length },
    { label: 'Chưa đạt (< 5.0)', cls: 'status-badge--low', count: scores.filter((s) => s < 5).length },
  ];
  return `
    <div class="lms-box" style="margin-top:12px">
      <strong class="small" style="display:block;margin-bottom:8px">📈 Bảng phân loại học lực (${n} bài nộp)</strong>
      <div class="lms-table-wrap">
        <table class="lms-table">
          <thead><tr><th>Xếp loại</th><th>Số lượng</th><th>Tỷ lệ</th><th>Thanh tỷ trọng</th></tr></thead>
          <tbody>
            ${tiers.map((t) => {
              const pct = n ? Math.round((t.count / n) * 1000) / 10 : 0;
              return `
                <tr>
                  <td><span class="status-badge ${t.cls}">${t.label}</span></td>
                  <td><strong>${t.count} HS</strong></td>
                  <td>${pct}%</td>
                  <td style="min-width:140px"><div class="wrong-bar-track"><div class="wrong-bar-fill" style="width:${Math.min(100, pct)}%;background:var(--c-primary)"></div></div></td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

/**
 * Dựng Tờ Bài Làm Chi Tiết Từng Câu của Học Sinh (kiểu Azota) trong modal.
 */
export function renderStudentAttemptSheetHtml({
  sub,
  exam,
  questions = [],
  filterMode = 'all',
  scoreMode = 'latest',
}) {
  const durStr = `${Math.floor((Number(sub.durationSec) || 0) / 60)}p ${(Number(sub.durationSec) || 0) % 60}s`;
  const displayScore = resolveSubmissionScore(sub, scoreMode);
  const attempts = Array.isArray(sub.attemptHistory) ? sub.attemptHistory : [];
  const rawAnswers = sub?.rawAnswers && typeof sub.rawAnswers === 'object' ? sub.rawAnswers : {};
  const timeMap = sub?.timePerQuestion && typeof sub.timePerQuestion === 'object' ? sub.timePerQuestion : {};

  const qByKey = new Map(questions.map((q) => [String(q.key || q.id), q]));
  let sheetQuestions;
  if (Array.isArray(sub?.drawnQuestionKeys) && sub.drawnQuestionKeys.length > 0) {
    sheetQuestions = sub.drawnQuestionKeys.map((k) => {
      const keyStr = String(k);
      return qByKey.get(keyStr) || {
        id: keyStr,
        key: keyStr,
        type: 'deleted',
        question: '[Câu hỏi cũ đã được giáo viên gỡ khỏi đề sau khi học sinh nộp bài]',
      };
    });
  } else {
    sheetQuestions = [...questions];
    Object.keys(rawAnswers).forEach((k) => {
      const keyStr = String(k);
      if (!qByKey.has(keyStr)) {
        sheetQuestions.push({
          id: keyStr,
          key: keyStr,
          type: 'deleted',
          question: '[Câu hỏi cũ đã được giáo viên gỡ khỏi đề sau khi học sinh nộp bài]',
        });
      }
    });
  }

  const evaluated = sheetQuestions.map((q, idx) => {
    const qKey = q.key || q.id;
    const userAns = rawAnswers[qKey];
    const res = q.type === 'deleted'
      ? { answered: userAns !== undefined && userAns !== null && userAns !== '', isCorrect: false, isDeleted: true }
      : gradeQuestion(q, userAns, { subjectId: exam?.subjectId || '' });
    const sec = Number(timeMap[qKey]) || 0;
    return { index: idx + 1, key: qKey, q, userAns, res, sec };
  });

  const wrongCount = evaluated.filter((e) => !e.res.isCorrect).length;
  const fastCount = evaluated.filter((e) => e.sec > 0 && e.sec < 5).length;

  const filtered = evaluated.filter((e) => {
    if (filterMode === 'wrong') return !e.res.isCorrect;
    if (filterMode === 'fast') return e.sec > 0 && e.sec < 5;
    return true;
  });

  const attemptsHtml = attempts.length > 1
    ? `
      <div class="lms-box" style="margin-bottom:10px">
        <strong class="small">🕒 Lịch sử các lần làm bài (${attempts.length} lần):</strong>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">
          ${attempts.map((a, i) => `
            <span class="badge ${i === attempts.length - 1 ? 'badge--info' : ''}">
              Lần ${i + 1}: <strong>${Number(a.score) || 0}đ</strong> (${Math.floor((Number(a.durationSec) || 0) / 60)}p${(Number(a.durationSec) || 0) % 60}s)
            </span>
          `).join('')}
        </div>
      </div>
    `
    : '';

  const gridHtml = evaluated.length > 0
    ? `
      <div class="azota-answer-grid" aria-label="Phiếu tô đáp án">
        ${evaluated.map((e) => {
          const stCls = !e.res.answered ? 'is-blank' : (e.res.isCorrect ? 'is-ok' : 'is-bad');
          return `<a class="azota-ans-chip ${stCls}" href="#azota-sheet-q-${e.index}" title="Câu ${e.index}: ${e.res.isCorrect ? 'Đúng' : 'Sai'}">${e.index}</a>`;
        }).join('')}
      </div>
    `
    : '';

  const itemsHtml = filtered.length > 0
    ? filtered.map((e) => {
        const { q, userAns, res, sec } = e;
        const stBadge = q.type === 'deleted'
          ? '<span class="badge">Câu cũ đã gỡ</span>'
          : (!res.answered
            ? '<span class="badge">Bỏ trống</span>'
            : (res.isCorrect ? '<span class="status-badge status-badge--good">✓ Đúng</span>' : '<span class="status-badge status-badge--low">✗ Sai</span>'));
        let detailAnsHtml = '';
        if (q.type === 'deleted') {
          const savedStr = userAns !== undefined ? JSON.stringify(userAns) : '(Bỏ trống)';
          detailAnsHtml = `
            <div class="small muted" style="margin-top:6px">
              Câu trả lời gốc đã lưu: <code>${escapeHtml(savedStr)}</code>
            </div>
          `;
        } else if (q.type === 'mcq' && Array.isArray(q.options)) {
          detailAnsHtml = `
            <ul class="azota-sheet-opts">
              ${q.options.map((opt, oi) => {
                const isPicked = userAns === oi;
                const isRight = q.answer === oi;
                const cls = isRight ? 'is-correct' : (isPicked ? 'is-picked-wrong' : '');
                return `
                  <li class="${cls}">
                    <strong>${OPT_LETTERS[oi] || oi + 1}.</strong>
                    <span class="math-content">${escapeHtml(getOptionText(opt))}</span>
                    ${isPicked ? ' <span class="badge badge--info">HS chọn</span>' : ''}
                    ${isRight ? ' <span class="badge badge--ok">Đáp án</span>' : ''}
                  </li>
                `;
              }).join('')}
            </ul>
          `;
        } else if (q.type === 'truefalse' && Array.isArray(q.statements)) {
          const ansObj = userAns && typeof userAns === 'object' ? userAns : {};
          detailAnsHtml = `
            <ul class="azota-sheet-opts">
              ${q.statements.map((st) => {
                const picked = ansObj[st.id];
                const ok = picked === st.answer;
                const pickedTxt = typeof picked === 'boolean' ? (picked ? 'Đúng' : 'Sai') : 'Bỏ trống';
                return `
                  <li class="${ok ? 'is-correct' : 'is-picked-wrong'}">
                    <strong>${escapeHtml(String(st.id).toUpperCase())})</strong>
                    <span class="math-content">${escapeHtml(st.text || '')}</span>
                    <div class="small muted">HS chọn: <strong>${pickedTxt}</strong> · Đáp án: <strong>${st.answer ? 'Đúng' : 'Sai'}</strong></div>
                  </li>
                `;
              }).join('')}
            </ul>
          `;
        } else {
          const rightTxt = Array.isArray(q.answer) ? q.answer.join(' / ') : String(q.answer ?? '');
          detailAnsHtml = `
            <div class="small" style="margin-top:6px">
              HS trả lời: <strong class="${res.isCorrect ? 'text-ok' : 'text-bad'}">${escapeHtml(userAns ? String(userAns) : '(Bỏ trống)')}</strong>
              · Đáp án đúng: <strong class="text-ok">${escapeHtml(rightTxt)}</strong>
            </div>
          `;
        }

        return `
          <article id="azota-sheet-q-${e.index}" class="azota-q-card ${res.isCorrect ? 'is-ok' : 'is-bad'}">
            <header class="azota-q-card__head">
              <div><strong>Câu ${e.index}</strong> ${stBadge}</div>
              <small class="muted">${sec > 0 ? `⏱ ${sec}s${sec < 5 ? ' (nhanh)' : ''}` : ''}</small>
            </header>
            <div class="azota-q-card__stem math-content">${escapeHtml(q.question || '')}</div>
            ${q.image ? `<img class="azota-q-img" src="${escapeHtml(q.image)}" alt="Hình câu ${e.index}" loading="lazy" />` : ''}
            ${detailAnsHtml}
            ${q.explanation ? `<details class="small" style="margin-top:6px"><summary class="muted" style="cursor:pointer">💡 Xem lời giải</summary><div class="math-content" style="margin-top:4px">${escapeHtml(q.explanation)}</div></details>` : ''}
          </article>
        `;
      }).join('')
    : '<p class="muted small" style="padding:10px">Không có câu hỏi nào khớp bộ lọc.</p>';

  const antiCheat = buildAntiCheatSummary(sub.tabSwitches, sub.focusLossCount);
  const antiCheatKpiCls = antiCheat.level === 'high'
    ? ' anticheat-kpi--high'
    : (antiCheat.level === 'warn' ? ' anticheat-kpi--warn' : '');
  const antiCheatBannerHtml = antiCheat.level !== 'clean'
    ? `<div class="anticheat-banner anticheat-banner--${antiCheat.level}" role="status">${escapeHtml(antiCheat.label)} — Kiểm tra các câu làm quá nhanh (&lt;5s) bên dưới để đối chiếu.</div>`
    : '';

  return `
    <div class="analytics-kpi-grid" style="margin-bottom:10px">
      <div class="analytics-kpi-card"><small>Điểm số</small><strong>${displayScore} đ</strong></div>
      <div class="analytics-kpi-card"><small>Đúng / Tổng</small><strong>${Number(sub.correct) || 0}/${Number(sub.total) || sheetQuestions.length}</strong></div>
      <div class="analytics-kpi-card"><small>Thời gian làm</small><strong>${durStr}</strong></div>
      <div class="analytics-kpi-card${antiCheatKpiCls}"><small>Giám sát chuyển tab</small><strong>${escapeHtml(antiCheat.detail)}</strong></div>
    </div>
    ${antiCheatBannerHtml}
    ${attemptsHtml}
    ${gridHtml}
    <div class="azota-sheet-filters">
      <button type="button" class="btn btn--sm ${filterMode === 'all' ? 'btn--primary' : 'btn--ghost'}" data-azota-sheet-filter="all">Tất cả (${evaluated.length})</button>
      <button type="button" class="btn btn--sm ${filterMode === 'wrong' ? 'btn--primary' : 'btn--ghost'}" data-azota-sheet-filter="wrong">Chỉ câu sai (${wrongCount})</button>
      <button type="button" class="btn btn--sm ${filterMode === 'fast' ? 'btn--primary' : 'btn--ghost'}" data-azota-sheet-filter="fast">Làm quá nhanh &lt;5s (${fastCount})</button>
    </div>
    <div class="azota-sheet-list">${itemsHtml}</div>
  `;
}

/**
 * Phân loại mức độ cảnh báo gian lận chuyển tab / mất tiêu điểm cho bảng giám sát Azota.
 * @param {number} tabSwitches
 * @param {number} focusLossCount
 * @returns {{level: 'clean'|'warn'|'high', tabSwitches: number, focusLossCount: number, label: string, detail: string}}
 */
export function buildAntiCheatSummary(tabSwitches = 0, focusLossCount = 0) {
  const tabs = Math.max(0, Math.floor(Number(tabSwitches) || 0));
  const focus = Math.max(0, Math.floor(Number(focusLossCount) || 0));
  const detail = focus > 0 ? `${tabs} chuyển tab · ${focus} mất tiêu điểm` : `${tabs} lần rời tab`;
  if (tabs >= 3 || tabs + focus >= 5) {
    return {
      level: 'high',
      tabSwitches: tabs,
      focusLossCount: focus,
      label: `🚨 Cảnh báo cao (${detail})`,
      detail,
    };
  }
  if (tabs >= 1 || focus >= 2) {
    return {
      level: 'warn',
      tabSwitches: tabs,
      focusLossCount: focus,
      label: `⚠️ Cần lưu ý (${detail})`,
      detail,
    };
  }
  return {
    level: 'clean',
    tabSwitches: 0,
    focusLossCount: focus,
    label: '✓ Ổn định (0 lần)',
    detail: '0 lần rời tab',
  };
}

/**
 * Dựng Sổ Điểm Trực Tuyến Theo Lớp (kiểu Azota) trên Web.
 */
export function renderClassOnlineGradebookHtml({
  classDoc,
  allClassExams = [],
  selectedExamIds = [],
  gradebook,
  scoreMode = 'first',
  includeNames = true,
}) {
  if (!classDoc) {
    return '<p class="muted small" style="padding:12px">Hãy chọn 1 lớp học ở danh sách trên để xem Sổ điểm trực tuyến.</p>';
  }
  const exams = Array.isArray(gradebook?.exams) ? gradebook.exams : [];
  const rows = Array.isArray(gradebook?.rows) ? gradebook.rows : [];
  const rosterCount = classDoc?.rosterMap ? Object.keys(classDoc.rosterMap).length : rows.length;
  const totalExpected = rows.length * exams.length;
  const totalSubmitted = rows.reduce((acc, r) => acc + (r.submittedCount || 0), 0);
  const completionPct = totalExpected ? Math.round((totalSubmitted / totalExpected) * 100) : 0;
  const validAvgs = rows.map((r) => r.avgScore).filter((v) => Number.isFinite(v));
  const classAvg = validAvgs.length ? Math.round((validAvgs.reduce((a, b) => a + b, 0) / validAvgs.length) * 100) / 100 : 0;
  const attentionCount = rows.filter((r) => (r.missingCount || 0) > 0 || (Number.isFinite(r.avgScore) && r.avgScore < 5)).length;

  const examPickerHtml = allClassExams.length > 0
    ? `
      <div class="lms-box" style="margin-bottom:12px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px">
          <strong class="small">📋 Chọn các bài kiểm tra đưa vào Sổ điểm (${selectedExamIds.length}/${allClassExams.length} đề)</strong>
          <div style="display:flex;gap:6px">
            <button type="button" class="btn btn--ghost btn--sm" data-azota-gb-select="all">Chọn tất cả</button>
            <button type="button" class="btn btn--ghost btn--sm" data-azota-gb-select="latest5">5 đề mới nhất</button>
          </div>
        </div>
        <div class="azota-exam-picker-chips">
          ${allClassExams.map((ex) => {
            const checked = selectedExamIds.includes(ex.id);
            return `
              <label class="azota-exam-chip ${checked ? 'is-checked' : ''}">
                <input type="checkbox" data-azota-gb-exam="${escapeHtml(ex.id)}" ${checked ? 'checked' : ''} />
                <span>${escapeHtml(ex.title || ex.code)}</span>
              </label>
            `;
          }).join('')}
        </div>
      </div>
    `
    : '<div class="lms-box"><p class="muted small">Lớp này chưa được giao đề thi nào. Hãy giao đề ở tab Tạo đề Ma trận hoặc Đưa đề riêng.</p></div>';

  const tableHtml = exams.length > 0 && rows.length > 0
    ? `
      <div class="lms-table-wrap azota-gradebook-wrap">
        <table class="lms-table azota-gradebook-table">
          <thead>
            <tr>
              <th class="is-sticky">Mã HS</th>
              ${includeNames ? '<th class="is-sticky-2">Họ và tên (bấm xem hồ sơ)</th>' : ''}
              ${exams.map((ex, i) => `<th title="${escapeHtml(ex.title || '')}">Đề ${i + 1}<br><small class="muted">${escapeHtml(String(ex.title || '').slice(0, 16))}</small></th>`).join('')}
              <th>ĐTB</th>
              <th>Hạng</th>
              <th>Nợ bài</th>
              <th>Tiến bộ (Δ)</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => `
              <tr>
                <td class="is-sticky"><strong>${escapeHtml(r.studentCode)}</strong></td>
                ${includeNames ? `<td class="is-sticky-2"><button type="button" class="azota-link-btn" data-azota-open-profile="${escapeHtml(r.studentCode)}">${escapeHtml(r.studentName || 'Học sinh')}</button></td>` : ''}
                ${r.cells.map((c, idx) => {
                  const ex = exams[idx];
                  if (!c) return '<td class="azota-cell-missing"><span class="muted small">Chưa nộp</span></td>';
                  const sc = Number(c.score) || 0;
                  const cls = sc >= 8 ? 'status-badge--good' : sc >= 5 ? 'status-badge--mid' : 'status-badge--low';
                  return `<td><button type="button" class="azota-score-btn status-badge ${cls}" data-azota-open-attempt="${escapeHtml(ex.id)}" data-azota-student-code="${escapeHtml(r.studentCode)}" data-azota-student-uid="${escapeHtml(c.studentUid || r.studentUid || '')}" title="Bấm xem bài làm chi tiết">${sc}đ</button></td>`;
                }).join('')}
                <td><strong>${Number.isFinite(r.avgScore) ? `${r.avgScore}đ` : '—'}</strong></td>
                <td>${r.rank ? `<span class="badge badge--info">#${r.rank}</span>` : '<span class="muted">—</span>'}</td>
                <td>${r.missingCount > 0 ? `<span class="badge badge--warn">${r.missingCount}</span>` : '<span class="small text-ok">0</span>'}</td>
                <td>${r.deltaScore !== null ? `<span class="status-badge ${r.deltaScore >= 0 ? 'status-badge--good' : 'status-badge--low'}">${r.deltaScore >= 0 ? `+${r.deltaScore}` : r.deltaScore}đ</span>` : '<span class="muted">—</span>'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `
    : (allClassExams.length > 0 ? '<p class="muted small" style="padding:12px">Chưa có dữ liệu điểm cho các đề đã chọn.</p>' : '');

  return `
    <div class="analytics-kpi-grid" style="margin-bottom:12px">
      <div class="analytics-kpi-card"><small>Sĩ số lớp</small><strong>${rosterCount} HS</strong></div>
      <div class="analytics-kpi-card"><small>Tỷ lệ hoàn thành</small><strong>${completionPct}%</strong></div>
      <div class="analytics-kpi-card"><small>Điểm TB lớp (${scoreMode === 'best' ? 'Cao nhất' : scoreMode === 'latest' ? 'Mới nhất' : 'Lần 1'})</small><strong>${validAvgs.length ? `${classAvg} đ` : '—'}</strong></div>
      <div class="analytics-kpi-card"><small>HS cần nhắc nhở</small><strong>${attentionCount} HS</strong></div>
    </div>
    ${examPickerHtml}
    ${tableHtml}
  `;
}

/**
 * Dựng Hồ Sơ Học Tập Cá Nhân Học Sinh kèm biểu đồ đường SVG so sánh với ĐTB lớp.
 */
export function renderStudentProfileModalHtml({
  studentRow,
  classDoc,
  exams = [],
  classAvgByExam = {},
}) {
  const points = exams.map((ex, idx) => {
    const cell = studentRow.cells?.[idx];
    return {
      idx: idx + 1,
      title: ex.title || `Đề ${idx + 1}`,
      examId: ex.id,
      score: cell ? Number(cell.score) : null,
      classAvg: Number.isFinite(classAvgByExam[ex.id]) ? classAvgByExam[ex.id] : null,
      cell,
    };
  });

  // Biểu đồ đường SVG nhẹ (0-dependency)
  const w = 520;
  const h = 160;
  const padX = 36;
  const padY = 18;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;
  const xFor = (i) => (points.length <= 1 ? padX + innerW / 2 : padX + (i / (points.length - 1)) * innerW);
  const yFor = (sc) => padY + innerH - (Math.max(0, Math.min(10, sc)) / 10) * innerH;

  const stuPts = points
    .map((p, i) => (p.score !== null ? `${xFor(i).toFixed(1)},${yFor(p.score).toFixed(1)}` : null))
    .filter(Boolean);
  const avgPts = points
    .map((p, i) => (p.classAvg !== null ? `${xFor(i).toFixed(1)},${yFor(p.classAvg).toFixed(1)}` : null))
    .filter(Boolean);

  const chartSvg = points.length > 0
    ? `
      <div class="lms-box" style="margin-bottom:12px">
        <strong class="small" style="display:block;margin-bottom:6px">📈 Biểu đồ tiến độ điểm (Xanh: Học sinh · Đứt nét: TB Lớp)</strong>
        <svg viewBox="0 0 ${w} ${h}" width="100%" height="160" role="img" aria-label="Biểu đồ tiến độ điểm học sinh">
          ${[0, 5, 8, 10].map((val) => {
            const y = yFor(val);
            return `<line x1="${padX}" y1="${y}" x2="${w - padX}" y2="${y}" stroke="currentColor" stroke-opacity="0.15" stroke-dasharray="3 3" />
                    <text x="6" y="${y + 4}" font-size="10" fill="currentColor" opacity="0.6">${val}đ</text>`;
          }).join('')}
          ${avgPts.length >= 2 ? `<polyline fill="none" stroke="#94a3b8" stroke-width="2" stroke-dasharray="5 4" points="${avgPts.join(' ')}" />` : ''}
          ${stuPts.length >= 2 ? `<polyline fill="none" stroke="var(--c-primary, #10b981)" stroke-width="2.5" points="${stuPts.join(' ')}" />` : ''}
          ${points.map((p, i) => {
            const x = xFor(i);
            const dot = p.score !== null
              ? `<circle cx="${x}" cy="${yFor(p.score)}" r="4" fill="var(--c-primary, #10b981)" /><text x="${x}" y="${yFor(p.score) - 7}" text-anchor="middle" font-size="10" font-weight="700" fill="currentColor">${p.score}</text>`
              : '';
            return `${dot}<text x="${x}" y="${h - 2}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.7">Đ${p.idx}</text>`;
          }).join('')}
        </svg>
      </div>
    `
    : '';

  return `
    <div class="analytics-kpi-grid" style="margin-bottom:10px">
      <div class="analytics-kpi-card"><small>Lớp</small><strong>${escapeHtml(classDoc?.name || '—')}</strong></div>
      <div class="analytics-kpi-card"><small>Điểm TB tích lũy</small><strong>${Number.isFinite(studentRow.avgScore) ? `${studentRow.avgScore} đ` : '—'}</strong></div>
      <div class="analytics-kpi-card"><small>Đã nộp / Tổng đề</small><strong>${studentRow.submittedCount || 0}/${exams.length}</strong></div>
      <div class="analytics-kpi-card"><small>Tiến bộ (Δ)</small><strong>${studentRow.deltaScore !== null ? `${studentRow.deltaScore >= 0 ? `+${studentRow.deltaScore}` : studentRow.deltaScore} đ` : '—'}</strong></div>
    </div>
    ${chartSvg}
    <div class="lms-table-wrap">
      <table class="lms-table">
        <thead>
          <tr><th>Đề thi</th><th>Điểm HS</th><th>TB Lớp</th><th>Thời gian</th><th>Hành động</th></tr>
        </thead>
        <tbody>
          ${points.map((p) => `
            <tr>
              <td><strong>Đề ${p.idx}:</strong> ${escapeHtml(p.title)}</td>
              <td>${p.score !== null ? `<span class="status-badge ${p.score >= 8 ? 'status-badge--good' : p.score >= 5 ? 'status-badge--mid' : 'status-badge--low'}">${p.score}đ</span>` : '<span class="badge badge--warn">Chưa nộp</span>'}</td>
              <td>${p.classAvg !== null ? `${p.classAvg}đ` : '—'}</td>
              <td>${p.cell ? `${Math.floor((p.cell.durationSec || 0) / 60)}p ${(p.cell.durationSec || 0) % 60}s` : '—'}</td>
              <td>${p.cell ? `<button type="button" class="btn btn--ghost btn--sm" data-azota-open-attempt="${escapeHtml(p.examId)}" data-azota-student-code="${escapeHtml(studentRow.studentCode)}" data-azota-student-uid="${escapeHtml(p.cell.studentUid || studentRow.studentUid || '')}">👁️ Xem bài</button>` : '—'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

/**
 * Sinh văn bản gọn đẹp danh sách học sinh chưa nộp bài để dán thẳng vào Zalo nhóm lớp.
 */
export function buildZaloMissingListText({ examTitle = '', className = '', missingList = [] }) {
  const header = `📢 Nhắc nhở các em CHƯA NỘP BÀI "${examTitle}"${className ? ` — Lớp ${className}` : ''} (${missingList.length} em):`;
  if (!missingList.length) {
    return `✅ Tất cả học sinh${className ? ` lớp ${className}` : ''} đã hoàn thành bài "${examTitle}"!`;
  }
  const lines = missingList.map((m, i) => `${i + 1}. ${m.studentCode ? `${m.studentCode} - ` : ''}${m.studentName || 'Học sinh'}`);
  return `${header}\n${lines.join('\n')}\nVui lòng hoàn thành và nộp bài sớm nhé!`;
}

/**
 * Sinh văn bản báo cáo kết quả học tập riêng của 1 học sinh để gửi Zalo Phụ huynh.
 */
export function buildZaloParentReportText(profile) {
  const name = profile?.studentName || profile?.studentCode || 'Học sinh';
  const cls = profile?.className ? ` (Lớp ${profile.className})` : '';
  const items = Array.isArray(profile?.items) ? profile.items : [];
  const doneItems = items.filter((it) => it.submitted);
  const missItems = items.filter((it) => !it.submitted);
  const rankStr = profile?.rank && profile?.classSize ? ` · Xếp hạng: ${profile.rank}/${profile.classSize}` : '';
  const avgStr = Number.isFinite(profile?.avgScore) ? `${profile.avgScore}đ` : 'chưa có';

  const lines = [
    `📋 BÁO CÁO KẾT QUẢ HỌC TẬP — Em ${name}${cls}`,
    `• Đã hoàn thành: ${doneItems.length}/${items.length} bài | Điểm TB: ${avgStr}${rankStr}`,
  ];
  if (doneItems.length > 0) {
    lines.push('• Chi tiết các bài đã làm:');
    doneItems.slice(-8).forEach((it) => {
      lines.push(`  - ${it.title}: ${it.latestScore}đ${Number.isFinite(it.classAvg) ? ` (TB lớp: ${it.classAvg}đ)` : ''}`);
    });
  }
  if (missItems.length > 0) {
    lines.push(`• Bài còn thiếu (${missItems.length} bài): ${missItems.map((m) => m.title).join(', ')}`);
  } else if (items.length > 0) {
    lines.push('• Em đã hoàn thành đầy đủ tất cả các bài được giao.');
  }
  if (Array.isArray(profile?.weakTopics) && profile.weakTopics.length > 0) {
    lines.push(`• Nội dung cần ôn thêm: ${profile.weakTopics.slice(0, 3).map((w) => w.label).join(', ')}`);
  }
  return lines.join('\n');
}

/**
 * Không gian Chi tiết Lớp học (1 Lớp × Nhiều Đề) chuẩn Azota với 3 tab con:
 * 1) Danh sách Đề đã giao cho lớp (tiến độ nộp, ĐTB, xem/xuất/copy chưa nộp)
 * 2) Sổ điểm tổng hợp đa đề
 * 3) Danh sách Học sinh & Tiến độ (bấm mở Hồ sơ 360°)
 */
export function renderClassWorkspaceHtml({
  classDoc,
  activeTab = 'exams',
  allClassExams = [],
  selectedExamIds = [],
  gradebook,
  submissionsByExam = {},
  scoreMode = 'first',
  includeNames = true,
  studentFilter = 'all',
}) {
  if (!classDoc) {
    return '<p class="muted small" style="padding:12px">Hãy chọn 1 lớp học ở danh sách trên để quản lý đề thi và sổ điểm lớp.</p>';
  }
  const rows = Array.isArray(gradebook?.rows) ? gradebook.rows : [];
  const rosterCount = classDoc?.rosterMap ? Object.keys(classDoc.rosterMap).length : rows.length;

  const navHtml = `
    <div class="analytics-subtabs" role="tablist" aria-label="Không gian chi tiết lớp học">
      <button type="button" class="btn btn--sm ${activeTab === 'exams' ? 'btn--primary' : 'btn--ghost'}" data-cls-tab="exams">📋 Đề của lớp (${allClassExams.length})</button>
      <button type="button" class="btn btn--sm ${activeTab === 'gradebook' ? 'btn--primary' : 'btn--ghost'}" data-cls-tab="gradebook">📒 Sổ điểm tổng hợp</button>
      <button type="button" class="btn btn--sm ${activeTab === 'students' ? 'btn--primary' : 'btn--ghost'}" data-cls-tab="students">👥 Học sinh lớp (${rosterCount})</button>
    </div>
  `;

  if (activeTab === 'gradebook') {
    return navHtml + renderClassOnlineGradebookHtml({
      classDoc,
      allClassExams,
      selectedExamIds,
      gradebook,
      scoreMode,
      includeNames,
    });
  }

  if (activeTab === 'students') {
    const filteredRows = rows.filter((r) => {
      if (studentFilter === 'missing') return (r.missingCount || 0) > 0;
      if (studentFilter === 'low') return Number.isFinite(r.avgScore) && r.avgScore < 5;
      if (studentFilter === 'good') return Number.isFinite(r.avgScore) && r.avgScore >= 8;
      return true;
    });
    return `
      ${navHtml}
      <div class="azota-matrix-toolbar">
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          <button type="button" class="btn btn--sm ${studentFilter === 'all' ? 'btn--primary' : 'btn--ghost'}" data-cls-stu-filter="all">Tất cả (${rows.length})</button>
          <button type="button" class="btn btn--sm ${studentFilter === 'missing' ? 'btn--primary' : 'btn--ghost'}" data-cls-stu-filter="missing">⏳ Đang nợ bài (${rows.filter((r) => (r.missingCount || 0) > 0).length})</button>
          <button type="button" class="btn btn--sm ${studentFilter === 'low' ? 'btn--primary' : 'btn--ghost'}" data-cls-stu-filter="low">🚨 ĐTB &lt; 5.0 (${rows.filter((r) => Number.isFinite(r.avgScore) && r.avgScore < 5).length})</button>
          <button type="button" class="btn btn--sm ${studentFilter === 'good' ? 'btn--primary' : 'btn--ghost'}" data-cls-stu-filter="good">🌟 ĐTB ≥ 8.0 (${rows.filter((r) => Number.isFinite(r.avgScore) && r.avgScore >= 8).length})</button>
        </div>
      </div>
      <div class="lms-table-wrap">
        <table class="lms-table">
          <thead>
            <tr>
              <th>Mã HS</th>
              ${includeNames ? '<th>Họ và tên</th>' : ''}
              <th>Đã nộp</th>
              <th>Nợ bài</th>
              <th>Điểm TB</th>
              <th>Hạng</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody>
            ${filteredRows.length > 0 ? filteredRows.map((r) => `
              <tr>
                <td><strong>${escapeHtml(r.studentCode)}</strong></td>
                ${includeNames ? `<td><button type="button" class="azota-link-btn" data-azota-open-profile="${escapeHtml(r.studentCode)}">${escapeHtml(r.studentName || 'Học sinh')}</button></td>` : ''}
                <td>${r.submittedCount || 0}/${gradebook?.exams?.length || 0}</td>
                <td>${r.missingCount > 0 ? `<span class="badge badge--warn">${r.missingCount}</span>` : '<span class="small text-ok">0</span>'}</td>
                <td><strong>${Number.isFinite(r.avgScore) ? `${r.avgScore}đ` : '—'}</strong></td>
                <td>${r.rank ? `<span class="badge badge--info">#${r.rank}</span>` : '—'}</td>
                <td style="display:flex;gap:4px;flex-wrap:wrap">
                  <button type="button" class="btn btn--primary btn--sm" data-azota-open-profile="${escapeHtml(r.studentCode)}">👤 Hồ sơ 360°</button>
                </td>
              </tr>
            `).join('') : `<tr><td colspan="${includeNames ? 7 : 6}" class="muted small" style="text-align:center;padding:12px">Không có học sinh nào khớp bộ lọc.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
  }

  // Tab mặc định: Danh sách Đề đã giao cho lớp (1 Lớp × Nhiều Đề)
  const examsListHtml = allClassExams.length > 0
    ? `
      <div class="lms-table-wrap">
        <table class="lms-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Tên đề thi / Bài tập</th>
              <th>Phạm vi</th>
              <th>Tiến độ nộp lớp này</th>
              <th>ĐTB lớp</th>
              <th>Thao tác nhanh</th>
            </tr>
          </thead>
          <tbody>
            ${allClassExams.map((ex, idx) => {
              const subs = Array.isArray(submissionsByExam[ex.id]) ? submissionsByExam[ex.id] : [];
              const scores = subs.map((s) => resolveSubmissionScore(s, scoreMode));
              const avg = scores.length ? (Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100) : null;
              const pct = rosterCount > 0 ? Math.min(100, Math.round((subs.length / rosterCount) * 100)) : 0;
              const linkedCount = Array.isArray(ex.classIds) ? ex.classIds.length : (ex.classId ? 1 : 0);
              const scopeTag = linkedCount > 1 ? `Chung ${linkedCount} lớp` : 'Riêng lớp';
              return `
                <tr>
                  <td>${idx + 1}</td>
                  <td>
                    <strong>${escapeHtml(ex.title || ex.code)}</strong><br>
                    <small class="muted">Mã: <code>${escapeHtml(ex.code)}</code> · ${ex.questionCount || 0} câu · ${ex.status === 'closed' ? '🔒 Đã đóng' : '🟢 Đang mở'}</small>
                  </td>
                  <td><span class="badge">${scopeTag}</span></td>
                  <td style="min-width:130px">
                    <div class="small"><strong>${subs.length}/${rosterCount || subs.length} HS</strong> (${pct}%)</div>
                    <div class="wrong-bar-track"><div class="wrong-bar-fill" style="width:${pct}%;background:var(--c-primary)"></div></div>
                  </td>
                  <td><strong>${avg !== null ? `${avg}đ` : '—'}</strong></td>
                  <td style="display:flex;gap:4px;flex-wrap:wrap">
                    <button type="button" class="btn btn--primary btn--sm" data-cls-open-exam="${escapeHtml(ex.id)}">👁️ Kết quả</button>
                    <button type="button" class="btn btn--ghost btn--sm" data-cls-export-exam="${escapeHtml(ex.id)}">📥 Xuất đề</button>
                    <button type="button" class="btn btn--ghost btn--sm" data-cls-copy-missing="${escapeHtml(ex.id)}" title="Copy danh sách HS chưa nộp gửi Zalo">📋 Copy chưa nộp</button>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `
    : '<div class="lms-box"><p class="muted small">Lớp này chưa được giao đề thi nào. Hãy giao đề ở tab Tạo đề Ma trận hoặc Đưa đề riêng.</p></div>';

  return navHtml + examsListHtml;
}

/**
 * Hồ sơ Học sinh 360° (xem riêng 1 học sinh xuyên suốt mọi đề lớp + đề tự do).
 */
export function renderStudent360ModalHtml({ profile, filterMode = 'all' }) {
  const items = Array.isArray(profile?.items) ? profile.items : [];
  const filtered = items.filter((it) => {
    if (filterMode === 'submitted') return it.submitted;
    if (filterMode === 'missing') return !it.submitted;
    if (filterMode === 'free') return it.isFreeExam;
    return true;
  });

  const doneCount = items.filter((i) => i.submitted).length;
  const missCount = items.filter((i) => !i.submitted).length;
  const freeCount = items.filter((i) => i.isFreeExam).length;

  // Biểu đồ đường SVG tiến độ điểm
  const chartItems = items.filter((i) => i.submitted || !i.isFreeExam);
  const w = 540;
  const h = 155;
  const padX = 36;
  const padY = 18;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;
  const xFor = (i) => (chartItems.length <= 1 ? padX + innerW / 2 : padX + (i / (chartItems.length - 1)) * innerW);
  const yFor = (sc) => padY + innerH - (Math.max(0, Math.min(10, sc)) / 10) * innerH;
  const stuPts = chartItems.map((p, i) => (p.submitted && Number.isFinite(p.latestScore) ? `${xFor(i).toFixed(1)},${yFor(p.latestScore).toFixed(1)}` : null)).filter(Boolean);
  const avgPts = chartItems.map((p, i) => (Number.isFinite(p.classAvg) ? `${xFor(i).toFixed(1)},${yFor(p.classAvg).toFixed(1)}` : null)).filter(Boolean);

  const chartSvg = chartItems.length > 0
    ? `
      <div class="lms-box" style="margin-bottom:10px">
        <strong class="small" style="display:block;margin-bottom:6px">📈 Biểu đồ tiến độ cá nhân (Xanh: Học sinh · Đứt nét: TB Lớp)</strong>
        <svg viewBox="0 0 ${w} ${h}" width="100%" height="155" role="img" aria-label="Biểu đồ tiến độ điểm học sinh">
          ${[0, 5, 8, 10].map((val) => {
            const y = yFor(val);
            return `<line x1="${padX}" y1="${y}" x2="${w - padX}" y2="${y}" stroke="currentColor" stroke-opacity="0.15" stroke-dasharray="3 3" />
                    <text x="6" y="${y + 4}" font-size="10" fill="currentColor" opacity="0.6">${val}đ</text>`;
          }).join('')}
          ${avgPts.length >= 2 ? `<polyline fill="none" stroke="#94a3b8" stroke-width="2" stroke-dasharray="5 4" points="${avgPts.join(' ')}" />` : ''}
          ${stuPts.length >= 2 ? `<polyline fill="none" stroke="var(--c-primary, #10b981)" stroke-width="2.5" points="${stuPts.join(' ')}" />` : ''}
          ${chartItems.map((p, i) => {
            const x = xFor(i);
            const dot = p.submitted && Number.isFinite(p.latestScore)
              ? `<circle cx="${x}" cy="${yFor(p.latestScore)}" r="4" fill="var(--c-primary, #10b981)" /><text x="${x}" y="${yFor(p.latestScore) - 7}" text-anchor="middle" font-size="10" font-weight="700" fill="currentColor">${p.latestScore}</text>`
              : '';
            return `${dot}<text x="${x}" y="${h - 2}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.7">Đ${i + 1}</text>`;
          }).join('')}
        </svg>
      </div>
    `
    : '';

  const weakHtml = Array.isArray(profile?.weakTopics) && profile.weakTopics.length > 0
    ? `
      <div class="lms-box" style="margin-bottom:10px">
        <strong class="small">🎯 Nội dung / Câu học sinh hay sai nhất</strong>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">
          ${profile.weakTopics.slice(0, 6).map((wItem) => `<span class="badge badge--bad">${escapeHtml(wItem.label)} (${wItem.count} lần)</span>`).join('')}
        </div>
      </div>
    `
    : '';

  const profileAntiCheat = buildAntiCheatSummary(profile.totalTabSwitches, profile.totalFocusLoss || 0);
  const profileAcCls = profileAntiCheat.level === 'high'
    ? ' anticheat-kpi--high'
    : (profileAntiCheat.level === 'warn' ? ' anticheat-kpi--warn' : '');

  return `
    <div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;margin-bottom:10px">
      <button type="button" class="btn btn--primary btn--sm" data-s360-action="copy-zalo">📋 Copy báo cáo Zalo Phụ huynh</button>
      <button type="button" class="btn btn--ghost btn--sm" data-s360-action="export-csv">📥 Xuất phiếu điểm cá nhân (CSV)</button>
    </div>
    <div class="analytics-kpi-grid" style="margin-bottom:10px">
      <div class="analytics-kpi-card"><small>Lớp &amp; Xếp hạng</small><strong>${escapeHtml(profile.className || 'Tự do')}${profile.rank ? ` (#${profile.rank}/${profile.classSize})` : ''}</strong></div>
      <div class="analytics-kpi-card"><small>Điểm TB tích lũy</small><strong>${Number.isFinite(profile.avgScore) ? `${profile.avgScore} đ` : '—'}</strong></div>
      <div class="analytics-kpi-card"><small>Đã nộp / Nợ bài</small><strong>${doneCount} nộp · ${missCount} nợ</strong></div>
      <div class="analytics-kpi-card${profileAcCls}"><small>Tổng rời tab</small><strong>${escapeHtml(profileAntiCheat.label)}</strong></div>
    </div>
    ${chartSvg}
    ${weakHtml}
    <div class="azota-sheet-filters">
      <button type="button" class="btn btn--sm ${filterMode === 'all' ? 'btn--primary' : 'btn--ghost'}" data-s360-filter="all">Tất cả (${items.length})</button>
      <button type="button" class="btn btn--sm ${filterMode === 'submitted' ? 'btn--primary' : 'btn--ghost'}" data-s360-filter="submitted">✅ Đã nộp (${doneCount})</button>
      <button type="button" class="btn btn--sm ${filterMode === 'missing' ? 'btn--primary' : 'btn--ghost'}" data-s360-filter="missing">⏳ Nợ bài (${missCount})</button>
      ${freeCount > 0 ? `<button type="button" class="btn btn--sm ${filterMode === 'free' ? 'btn--primary' : 'btn--ghost'}" data-s360-filter="free">🌐 Đề tự do (${freeCount})</button>` : ''}
    </div>
    <div class="lms-table-wrap">
      <table class="lms-table">
        <thead>
          <tr><th>Đề thi</th><th>Phạm vi</th><th>Điểm</th><th>TB Lớp</th><th>Thời gian</th><th>Xem bài</th></tr>
        </thead>
        <tbody>
          ${filtered.length > 0 ? filtered.map((it) => `
            <tr>
              <td><strong>${escapeHtml(it.title)}</strong></td>
              <td><span class="badge">${escapeHtml(it.scopeLabel)}</span></td>
              <td>${it.submitted ? `<span class="status-badge ${it.latestScore >= 8 ? 'status-badge--good' : it.latestScore >= 5 ? 'status-badge--mid' : 'status-badge--low'}">${it.latestScore}đ</span>${it.attemptCount > 1 ? ` <small class="muted">(${it.attemptCount} lần)</small>` : ''}` : '<span class="badge badge--warn">⏳ Chưa nộp</span>'}</td>
              <td>${Number.isFinite(it.classAvg) ? `${it.classAvg}đ` : '—'}</td>
              <td>${it.submitted ? `${Math.floor((it.durationSec || 0) / 60)}p ${(it.durationSec || 0) % 60}s` : '—'}</td>
              <td>${it.submitted ? `<button type="button" class="btn btn--ghost btn--sm" data-s360-open-attempt="${escapeHtml(it.examId)}">👁️ Xem bài</button>` : '—'}</td>
            </tr>
          `).join('') : '<tr><td colspan="6" class="muted small" style="text-align:center;padding:12px">Không có đề thi nào khớp bộ lọc.</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

/**
 * Định dạng mốc thời gian đề thi (`number` | Firestore Timestamp | `Date`) sang `dd/mm/yyyy HH:mm`.
 * @param {any} val
 * @returns {string}
 */
export function formatExamTimestamp(val) {
  if (!val) return '';
  let ms = NaN;
  if (typeof val === 'number') {
    ms = val;
  } else if (typeof val?.toMillis === 'function') {
    ms = val.toMillis();
  } else if (typeof val?.seconds === 'number') {
    ms = val.seconds * 1000;
  } else if (val instanceof Date) {
    ms = val.getTime();
  } else if (typeof val === 'string') {
    ms = Date.parse(val);
  }
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

/**
 * Lấy danh sách classId gắn với đề thi (hỗ trợ cả `classId` đơn và `classIds` mảng).
 * @param {Object|null} exam
 * @returns {string[]}
 */
export function extractAssignmentClassIds(exam) {
  if (!exam || typeof exam !== 'object') return [];
  const out = [];
  if (Array.isArray(exam.classIds)) {
    exam.classIds.forEach((id) => {
      const clean = String(id || '').trim();
      if (clean && !out.includes(clean)) out.push(clean);
    });
  }
  const single = String(exam.classId || '').trim();
  if (single && !out.includes(single)) out.push(single);
  return out;
}

/**
 * Mô tả phạm vi lớp được giao cho 1 đề thi (không gọi Firestore).
 * @param {Object|null} exam
 * @param {Map<string, Object>} [classesMap]
 */
export function formatAssignmentScopeInfo(exam, classesMap = new Map()) {
  const classIds = extractAssignmentClassIds(exam);
  const isFree = typeof exam?.allowFreeAccess === 'boolean'
    ? exam.allowFreeAccess
    : (classIds.length === 0 && exam?.assignmentScope !== 'private');
  if (classIds.length === 0) {
    return isFree
      ? { scopeType: 'free', isFree: true, classIds: [], classNames: [], label: 'Mở tự do (Mã 6 số)' }
      : { scopeType: 'private', isFree: false, classIds: [], classNames: [], label: 'Đã thu hồi (Tạm khóa)' };
  }
  const classNames = classIds.map((cid) => {
    const cls = classesMap instanceof Map ? classesMap.get(cid) : classesMap?.[cid];
    const rawName = cls?.name ? String(cls.name).trim() : '';
    return rawName || `Lớp đã xóa (${cid.slice(0, 6)})`;
  });
  if (classIds.length === 1) {
    const first = classNames[0];
    const singleLabel = /^lớp(\s|$)/i.test(first) ? first : `Lớp ${first}`;
    return {
      scopeType: 'single',
      isFree,
      classIds,
      classNames,
      label: isFree ? `${singleLabel} + Mở tự do` : singleLabel,
    };
  }
  const shown = classNames.slice(0, 2).join(', ');
  const extra = classNames.length > 2 ? ` +${classNames.length - 2}` : '';
  const multiLabel = `${classIds.length} lớp (${shown}${extra})`;
  return {
    scopeType: 'multi',
    isFree,
    classIds,
    classNames,
    label: isFree ? `${multiLabel} + Mở tự do` : multiLabel,
  };
}

/**
 * Lọc danh sách đề đã giao theo lớp và từ khóa tìm kiếm (tên đề, mã 6 số, tên lớp).
 * @param {Array<Object>} assignments
 * @param {{classFilter?: string, searchQuery?: string, classesMap?: Map<string, Object>}} [opts]
 * @returns {Array<Object>}
 */
export function filterTeacherAssignments(
  assignments = [],
  { classFilter = 'all', searchQuery = '', classesMap = new Map() } = {}
) {
  const list = Array.isArray(assignments) ? assignments : [];
  const clsFilter = String(classFilter || 'all').trim();
  const q = String(searchQuery || '').trim().toLowerCase();

  return list.filter((ex) => {
    const cids = extractAssignmentClassIds(ex);
    if (clsFilter === 'free') {
      const info = formatAssignmentScopeInfo(ex, classesMap);
      if (!info.isFree) return false;
    } else if (clsFilter && clsFilter !== 'all') {
      if (!cids.includes(clsFilter)) return false;
    }
    if (!q) return true;
    const scopeInfo = formatAssignmentScopeInfo(ex, classesMap);
    const haystack = [
      ex?.title || '',
      ex?.code || '',
      scopeInfo.classNames.join(' '),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

function safeDisplayText(val) {
  if (val === null || val === undefined) return '';
  if (Array.isArray(val)) {
    return val.map((item) => safeDisplayText(item)).filter(Boolean).join(' ; ');
  }
  if (typeof val === 'object') {
    return String(val.text ?? val.label ?? val.content ?? val.value ?? '');
  }
  return String(val);
}

/**
 * Dựng HTML chi tiết xem đề thi đã giao cho Giáo viên (chống XSS, tránh `[object Object]`).
 * @param {{exam: Object, questions?: Array<Object>, classesMap?: Map<string, Object>, subjectLabel?: string}} params
 * @returns {string}
 */
export function renderExamPreviewContentHtml({
  exam,
  questions = [],
  classesMap = new Map(),
  subjectLabel = '',
}) {
  if (!exam) {
    return '<p class="muted small" style="padding:12px">Không tìm thấy thông tin đề thi.</p>';
  }

  const scopeInfo = formatAssignmentScopeInfo(exam, classesMap);
  const createdStr = formatExamTimestamp(exam.createdAt) || 'Chưa rõ';
  const deadlineStr = formatExamTimestamp(exam.deadlineAt);
  const isClosed = exam.status === 'closed';
  const qCount = questions.length || Number(exam.questionCount) || (Array.isArray(exam.questionKeys) ? exam.questionKeys.length : 0);
  const rdc = exam.randomDrawConfig;
  const drawTotal = (Number(rdc?.part1) || 0) + (Number(rdc?.part2) || 0) + (Number(rdc?.part3) || 0);
  const qCountLabel = (rdc?.enabled && drawTotal > 0)
    ? `Rút ngẫu nhiên ${drawTotal}/${qCount} câu (${rdc.part1 || 0}-${rdc.part2 || 0}-${rdc.part3 || 0})`
    : `${qCount} câu`;
  const scoreVisLabel = exam.scoreVisibility === 'after_release'
    ? (exam.resultsReleased ? 'Đã công bố điểm' : 'Ẩn điểm tới khi GV công bố')
    : 'Hiện điểm ngay sau nộp';
  const ansVisLabel = exam.answerVisibility === 'never'
    ? 'Không hiện đáp án'
    : (exam.answerVisibility === 'instant'
      ? 'Hiện đáp án ngay khi chọn'
      : (exam.answerVisibility === 'immediate' ? 'Hiện đáp án ngay sau nộp' : 'Hiện đáp án khi GV công bố'));

  const metaHtml = `
    <div class="exam-preview-meta-grid">
      <div class="lms-box">
        <div class="xsmall muted">Mã đề 6 số</div>
        <strong><code>${escapeHtml(exam.code || '—')}</code></strong>
      </div>
      <div class="lms-box">
        <div class="xsmall muted">Phạm vi giao</div>
        <strong>${escapeHtml(scopeInfo.label)}</strong>
      </div>
      <div class="lms-box">
        <div class="xsmall muted">Môn · Thời lượng · Số câu</div>
        <strong>${escapeHtml(subjectLabel || exam.subjectId || 'Tổng hợp')} · ${Number(exam.durationMin) === 0 ? 'Không giới hạn' : `${Number(exam.durationMin) || 45} phút`} · ${escapeHtml(qCountLabel)}</strong>
      </div>
      <div class="lms-box">
        <div class="xsmall muted">Trạng thái &amp; Thời gian</div>
        <strong>${isClosed ? '🔒 Đã đóng' : '🟢 Đang mở'}</strong>
        <div class="xsmall muted">Tạo: ${escapeHtml(createdStr)}${deadlineStr ? ` · Hạn nộp: ${escapeHtml(deadlineStr)}` : ''}</div>
      </div>
    </div>
    <div class="exam-preview-flags">
      <span class="badge">${escapeHtml(scoreVisLabel)}</span>
      <span class="badge">${escapeHtml(ansVisLabel)}</span>
      ${exam.forceShuffleQuestions ? '<span class="badge badge--info">Trộn câu hỏi</span>' : ''}
      ${exam.forceShuffleOptions ? '<span class="badge badge--info">Trộn A/B/C/D</span>' : ''}
      ${exam.allowRetake ? '<span class="badge badge--ok">Cho phép làm lại</span>' : ''}
      ${exam.isCustomTeacherExam ? '<span class="badge badge--warn">Đề riêng GV</span>' : ''}
    </div>
  `;

  if (!Array.isArray(questions) || questions.length === 0) {
    return `${metaHtml}
      <div class="lms-box" style="margin-top:10px">
        <p class="muted small" style="margin:0">Không tải được danh sách câu hỏi của đề này (có thể đề chưa có câu hỏi hoặc đang ngoại tuyến).</p>
      </div>`;
  }

  const questionsHtml = questions.map((q, idx) => {
    const num = idx + 1;
    const stem = safeDisplayText(q?.question ?? q?.prompt ?? q?.text ?? '');
    const partNum = q?.part || (q?.type === 'truefalse' ? 2 : (q?.type === 'short' ? 3 : 1));
    const partLabel = partNum === 2 ? 'Phần II (Đúng/Sai)' : (partNum === 3 ? 'Phần III (Trả lời ngắn)' : 'Phần I (MCQ)');
    const qImgHtml = q?.image && isSafeResourceUrl(q.image)
      ? `<img class="azota-q-img" src="${escapeHtml(q.image)}" alt="Hình câu ${num}" loading="lazy" />`
      : '';

    let bodyDetailHtml = '';
    if (q?.type === 'truefalse' || partNum === 2 || Array.isArray(q?.statements)) {
      const statements = Array.isArray(q?.statements) ? q.statements : [];
      bodyDetailHtml = `
        <ul class="azota-sheet-opts">
          ${statements.map((st, sIdx) => {
            const sid = typeof st === 'object' && st ? (st.id || String.fromCharCode(97 + sIdx)) : String.fromCharCode(97 + sIdx);
            const stText = safeDisplayText(typeof st === 'object' && st ? (st.text ?? st.content ?? '') : st);
            const ansBool = typeof st === 'object' && st && typeof st.answer === 'boolean'
              ? st.answer
              : (Array.isArray(q?.answer) && typeof q.answer[sIdx] === 'boolean' ? q.answer[sIdx] : undefined);
            const ansBadge = typeof ansBool === 'boolean'
              ? `<span class="badge ${ansBool ? 'badge--ok' : 'badge--bad'}">${ansBool ? 'Đúng' : 'Sai'}</span>`
              : '<span class="badge">Chưa có đáp án</span>';
            return `
              <li class="${ansBool === true ? 'is-correct' : ''}">
                <strong>${escapeHtml(String(sid).toLowerCase())})</strong>
                <span class="math-content">${escapeHtml(stText)}</span>
                ${ansBadge}
              </li>
            `;
          }).join('')}
        </ul>
      `;
    } else if (Array.isArray(q?.options) && q.options.length > 0) {
      const ansIdx = typeof q.answer === 'number'
        ? q.answer
        : OPT_LETTERS.indexOf(String(q?.answer ?? '').trim().toUpperCase());
      bodyDetailHtml = `
        <ul class="azota-sheet-opts">
          ${q.options.map((opt, oi) => {
            const optText = getOptionText(opt);
            const optImg = opt && typeof opt === 'object' && isSafeResourceUrl(opt.image) ? opt.image : '';
            const isRight = oi === ansIdx;
            return `
              <li class="${isRight ? 'is-correct' : ''}">
                <strong>${OPT_LETTERS[oi] || oi + 1}.</strong>
                <span class="math-content">${escapeHtml(optText)}</span>
                ${isRight ? ' <span class="badge badge--ok">Đáp án đúng</span>' : ''}
                ${optImg ? `<img class="exam-preview-opt-img" src="${escapeHtml(optImg)}" alt="Hình đáp án ${OPT_LETTERS[oi] || oi + 1}" loading="lazy" />` : ''}
              </li>
            `;
          }).join('')}
        </ul>
      `;
    } else {
      const ansText = safeDisplayText(q?.answer);
      bodyDetailHtml = `
        <div class="small" style="margin-top:6px">
          Đáp án: <strong class="text-ok">${escapeHtml(ansText || 'Chưa có đáp án')}</strong>
        </div>
      `;
    }

    const explanationText = safeDisplayText(q?.explanation);
    const explanationHtml = explanationText
      ? `<details class="small" style="margin-top:6px"><summary class="muted" style="cursor:pointer">💡 Xem lời giải</summary><div class="math-content" style="margin-top:4px">${escapeHtml(explanationText)}</div></details>`
      : '';

    return `
      <article class="azota-q-card">
        <header class="azota-q-card__head">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <strong>Câu ${num}</strong>
            <span class="badge">${escapeHtml(partLabel)}</span>
            ${q?.levelId ? `<span class="badge badge--info">${escapeHtml(safeDisplayText(q.levelId))}</span>` : ''}
          </div>
          ${q?.id ? `<code class="xsmall muted">${escapeHtml(safeDisplayText(q.id))}</code>` : ''}
        </header>
        <div class="azota-q-card__stem math-content">${escapeHtml(stem)}</div>
        ${qImgHtml}
        ${bodyDetailHtml}
        ${explanationHtml}
      </article>
    `;
  }).join('');

  return `${metaHtml}<div class="exam-preview-list">${questionsHtml}</div>`;
}
