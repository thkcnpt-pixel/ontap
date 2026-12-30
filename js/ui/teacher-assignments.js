import { escapeHtml, isSafeResourceUrl } from '../core/dom.js';

export const OPT_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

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

export function getOptionText(opt) {
  if (opt && typeof opt === 'object') return safeDisplayText(opt);
  return String(opt ?? '');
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

  let lastStimGroupId = '';
  const questionsHtml = questions.map((q, idx) => {
    const num = idx + 1;
    const stem = safeDisplayText(q?.question ?? q?.prompt ?? q?.text ?? '');
    const partNum = q?.part || (q?.type === 'truefalse' ? 2 : (q?.type === 'short' ? 3 : 1));
    const partLabel = partNum === 2 ? 'Phần II (Đúng/Sai)' : (partNum === 3 ? 'Phần III (Trả lời ngắn)' : 'Phần I (MCQ)');
    const qImgHtml = q?.image && isSafeResourceUrl(q.image)
      ? `<img class="azota-q-img" src="${escapeHtml(q.image)}" alt="Hình câu ${num}" loading="lazy" />`
      : '';

    let stimulusHtml = '';
    const hasStim = Boolean(q?.groupId && q?.stimulus && (q.stimulus.content || q.stimulus.instruction || q.stimulus.title || q.stimulus.image));
    if (hasStim && q.groupId !== lastStimGroupId) {
      lastStimGroupId = q.groupId;
      const st = q.stimulus;
      const stImgHtml = st.image && isSafeResourceUrl(st.image)
        ? `<img class="azota-q-img" src="${escapeHtml(st.image)}" alt="Hình dữ kiện chung" loading="lazy" />`
        : '';
      const rangeNote = q.groupRefStart && q.groupRefEnd ? ` (tham chiếu ${q.groupRefStart}–${q.groupRefEnd})` : '';
      stimulusHtml = `
        <div class="lms-box exam-preview-stimulus">
          <div class="xsmall muted" style="font-weight:700;margin-bottom:4px">📚 Dữ kiện chung${escapeHtml(rangeNote)}</div>
          ${st.instruction ? `<div class="xsmall muted math-content" style="font-style:italic;margin-bottom:4px">${escapeHtml(st.instruction)}</div>` : ''}
          ${st.title ? `<div class="small math-content" style="font-weight:700;margin-bottom:4px">${escapeHtml(st.title)}</div>` : ''}
          ${st.content ? `<div class="small math-content" style="white-space:pre-line;line-height:1.55">${escapeHtml(st.content)}</div>` : ''}
          ${stImgHtml}
        </div>
      `;
    } else if (!hasStim) {
      lastStimGroupId = '';
    }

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

    return `${stimulusHtml}
      <article class="azota-q-card">
        <header class="azota-q-card__head">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <strong>Câu ${num}</strong>
            <span class="badge">${escapeHtml(partLabel)}</span>
            ${q?.groupRefNum && q.groupRefNum !== num ? `<span class="badge badge--warn">Tham chiếu #${q.groupRefNum}</span>` : ''}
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
