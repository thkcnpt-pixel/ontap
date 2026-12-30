/* ==========================================================================
   js/quiz/renderer.js — Dựng DOM câu hỏi, bảng số câu & gọi KaTeX auto-render
   Clone từ các <template> trong index.html: #tpl-question, #tpl-option.
   Dev by Thkc
   ========================================================================== */

import { gradeQuestion, isAnswered } from './grader.js';
import { hasValidStimulus } from './stimulus-group.js';
import { scheduleMathRender, renderMathNow, renderSafeRichText, isSafeResourceUrl } from '../core/dom.js';

const TYPE_BADGES = {
  mcq: 'Phần 1 · Trắc nghiệm',
  truefalse: 'Phần 2 · Đúng / Sai',
  short: 'Phần 3 · Trả lời ngắn',
};

/* --------------------------------------------------------------------------
   KaTeX Auto-render
   -------------------------------------------------------------------------- */

/* --------------------------------------------------------------------------
   Dựng 1 thẻ câu hỏi (.question-card)
   -------------------------------------------------------------------------- */

/**
 * Tạo phần tử `.question-card` từ `#tpl-question`.
 * @param {import('../services/data.service.js').Question} question
 * @param {number} displayIndex  Số thứ tự hiển thị (0-based)
 * @param {Object} [opts]
 * @param {any}     [opts.userAnswer]
 * @param {boolean} [opts.revealed=false]  Đã lộ đáp án/chấm điểm (review hoặc instant wrong)
 * @param {boolean} [opts.showExplanation=false] Hiện khung lời giải
 * @param {boolean} [opts.openExplanation=false] Mở sẵn accordion lời giải
 * @param {boolean} [opts.locked=false]    Khóa không cho sửa đáp án
 * @param {(questionKey: string, value: any, cardEl: HTMLElement) => void} [opts.onAnswer]
 * @returns {HTMLElement}
 */
export function createQuestionCard(question, displayIndex, opts = {}) {
  const {
    userAnswer = undefined,
    revealed = false,
    showExplanation = false,
    openExplanation = false,
    locked = false,
    onAnswer,
  } = opts;

  const tpl = /** @type {HTMLTemplateElement} */ (document.getElementById('tpl-question'));
  const optTpl = /** @type {HTMLTemplateElement} */ (document.getElementById('tpl-option'));
  const card = /** @type {HTMLElement} */ (tpl.content.firstElementChild.cloneNode(true));

  card.dataset.qid = question.key;
  card.dataset.index = String(displayIndex);
  card.dataset.type = question.type;

  // Header: Câu X + nhãn loại câu + nút gắn cờ phân vân
  const indexEl = card.querySelector('.question-card__index');
  const typeEl = card.querySelector('.question-card__type');
  indexEl.textContent = `Câu ${displayIndex + 1}`;
  typeEl.textContent = TYPE_BADGES[question.type] || 'Câu hỏi';
  const headEl = card.querySelector('.question-card__head');
  if (
    headEl &&
    question.groupId &&
    Number.isInteger(question.groupRefNum) &&
    question.groupRefNum > 0 &&
    question.groupRefNum !== displayIndex + 1
  ) {
    const refBadge = document.createElement('span');
    refBadge.className = 'badge badge--warn question-card__ref-badge';
    refBadge.textContent = `Tham chiếu #${question.groupRefNum}`;
    refBadge.title = `Câu này ứng với vị trí/số thứ tự ${question.groupRefNum} trong dữ kiện chung`;
    headEl.appendChild(refBadge);
  }
  if (headEl && !headEl.querySelector('.btn-flag-question')) {
    const flagBtn = document.createElement('button');
    flagBtn.type = 'button';
    flagBtn.className = 'btn btn--ghost btn--sm btn-flag-question';
    flagBtn.dataset.qid = question.key;
    flagBtn.setAttribute('aria-pressed', opts.flagged ? 'true' : 'false');
    flagBtn.title = 'Đánh dấu câu phân vân';
    flagBtn.innerHTML = '<svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/></svg>';
    if (opts.flagged) flagBtn.classList.add('is-flagged');
    if (typeof opts.onFlag === 'function') {
      flagBtn.addEventListener('click', () => opts.onFlag(question.key, flagBtn));
    }
    headEl.appendChild(flagBtn);
  }

  // Nội dung câu hỏi (dùng textContent để an toàn XSS, KaTeX sẽ parse công thức sau)
  const bodyEl = card.querySelector('.question-card__body');
  bodyEl.textContent = question.question;

  // Hình minh họa (nếu có)
  const figureEl = /** @type {HTMLElement} */ (card.querySelector('.question-card__figure'));
  const imgEl = /** @type {HTMLImageElement} */ (card.querySelector('.question-card__image'));
  if (question.image && isSafeResourceUrl(question.image)) {
    imgEl.loading = 'lazy';
    imgEl.src = question.image;
    imgEl.alt = `Hình minh họa câu ${displayIndex + 1}`;
    imgEl.onerror = () => { figureEl.hidden = true; };
    figureEl.hidden = false;
  } else {
    figureEl.hidden = true;
  }

  // Mô hình tương tác GeoGebra (nếu có, hiển thị trong lời giải)
  const ggbWrap = /** @type {HTMLElement|null} */ (card.querySelector('.question-card__geogebra'));
  const accTitleEl = /** @type {HTMLElement|null} */ (card.querySelector('.accordion__title'));
  if (ggbWrap) {
    if (question.geogebra?.file && isSafeResourceUrl(question.geogebra.file, { allowDataImage: false })) {
      const ggbLink = /** @type {HTMLAnchorElement} */ (ggbWrap.querySelector('.geogebra-link'));
      const ggbDownload = /** @type {HTMLAnchorElement} */ (ggbWrap.querySelector('.geogebra-download'));
      const titleText = question.geogebra.title || `Câu ${displayIndex + 1} · Hình tương tác GeoGebra`;
      const viewerUrl = `geogebra.html?file=${encodeURIComponent(question.geogebra.file)}&app=${encodeURIComponent(question.geogebra.app || 'classic')}&title=${encodeURIComponent(titleText)}`;
      ggbLink.href = viewerUrl;
      ggbLink.textContent = question.geogebra.app === '3d'
        ? '🧊 Xem & tương tác 3D trên GeoGebra'
        : '📐 Xem & tương tác trên GeoGebra';
      ggbDownload.href = question.geogebra.file;
      ggbWrap.hidden = false;
      if (accTitleEl) {
        accTitleEl.textContent = question.geogebra.app === '3d'
          ? '💡 Xem lời giải · 🧊 Có hình 3D GeoGebra'
          : '💡 Xem lời giải · 📐 Có hình GeoGebra';
      }
    } else {
      ggbWrap.hidden = true;
    }
  }

  const optionsWrap = /** @type {HTMLElement} */ (card.querySelector('.question-card__options'));
  const shortForm = /** @type {HTMLFormElement} */ (card.querySelector('.question-card__short'));
  const shortInput = /** @type {HTMLInputElement} */ (card.querySelector('.short-input'));

  if (question.type === 'mcq') {
    shortForm.hidden = true;
    optionsWrap.hidden = false;
    optionsWrap.setAttribute('role', 'radiogroup');
    optionsWrap.setAttribute('aria-label', `Đáp án câu ${displayIndex + 1}`);

    const canUseCompactGrid =
      question.options.length === 4 &&
      question.options.every((opt) => !opt?.image && String(opt?.text || '').trim().length <= 90);
    optionsWrap.classList.toggle('question-card__options--grid', canUseCompactGrid);

    question.options.forEach((opt, pos) => {
      const btn = /** @type {HTMLButtonElement} */ (optTpl.content.firstElementChild.cloneNode(true));
      const optIndex = Number.isInteger(opt?.index) ? opt.index : pos;
      btn.dataset.index = String(optIndex); // chỉ số gốc để chấm điểm

      const labelEl = btn.querySelector('.option__label');
      const textEl = btn.querySelector('.option__text');
      btn.querySelector('.option__kbd')?.remove();

      labelEl.textContent = String.fromCharCode(65 + pos); // A, B, C, D luôn theo thứ tự hiển thị
      textEl.textContent = opt.text || '';
      if (opt.image && isSafeResourceUrl(opt.image)) {
        const optImg = document.createElement('img');
        optImg.className = 'option__image';
        optImg.src = opt.image;
        optImg.alt = `Hình minh họa phương án ${String.fromCharCode(65 + pos)}`;
        optImg.loading = 'lazy';
        textEl.appendChild(optImg);
      }

      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        onAnswer?.(question.key, optIndex, card);
      });

      optionsWrap.appendChild(btn);
    });
  } else if (question.type === 'truefalse') {
    shortForm.hidden = true;
    optionsWrap.hidden = false;
    optionsWrap.removeAttribute('role');
    optionsWrap.setAttribute('aria-label', `Các mệnh đề Đúng/Sai câu ${displayIndex + 1}`);
    card._tfAnswers = userAnswer && typeof userAnswer === 'object' ? { ...userAnswer } : {};

    const statements = Array.isArray(question.statements) ? question.statements : [];
    statements.forEach((stmt) => {
      const row = document.createElement('div');
      row.className = 'tf-row';
      row.dataset.stmtId = stmt.id;

      const contentDiv = document.createElement('div');
      contentDiv.className = 'tf-row__content';

      const badgeSpan = document.createElement('span');
      badgeSpan.className = 'tf-row__label';
      badgeSpan.textContent = `${stmt.id})`;

      const textSpan = document.createElement('div');
      textSpan.className = 'tf-row__text math-content';
      textSpan.textContent = stmt.text;

      contentDiv.appendChild(badgeSpan);
      contentDiv.appendChild(textSpan);

      const actionsDiv = document.createElement('div');
      actionsDiv.className = 'tf-row__actions';
      actionsDiv.setAttribute('role', 'radiogroup');
      actionsDiv.setAttribute('aria-label', `Mệnh đề ${stmt.id}`);

      [
        { val: true, label: 'Đúng' },
        { val: false, label: 'Sai' },
      ].forEach(({ val, label }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tf-btn';
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', 'false');
        btn.dataset.stmtId = stmt.id;
        btn.dataset.val = String(val);
        btn.textContent = label;

        btn.addEventListener('click', () => {
          if (btn.disabled) return;
          const nextAns = {
            ...(card._tfAnswers && typeof card._tfAnswers === 'object' ? card._tfAnswers : {}),
            [stmt.id]: val,
          };
          card._tfAnswers = nextAns;
          const allPicked = isAnswered(nextAns, question);
          onAnswer?.(question.key, nextAns, card, { commit: allPicked });
        });

        actionsDiv.appendChild(btn);
      });

      row.appendChild(contentDiv);
      row.appendChild(actionsDiv);
      optionsWrap.appendChild(row);
    });
  } else {
    // Trả lời ngắn
    optionsWrap.hidden = true;
    shortForm.hidden = false;

    if (typeof userAnswer === 'string') {
      shortInput.value = userAnswer;
    }

    // Lưu câu trả lời ngay khi gõ để nếu hết giờ đột ngột vẫn tính điểm
    shortInput.addEventListener('input', () => {
      if (shortInput.readOnly) return;
      onAnswer?.(question.key, shortInput.value, card);
    });

    // Bấm "Xác nhận" hoặc Enter -> kích hoạt chấm tức thì (nếu đang bật chế độ instant)
    shortForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (shortInput.readOnly) return;
      onAnswer?.(question.key, shortInput.value, card, { commit: true });
    });
  }

  // Lời giải (Accordion)
  const accEl = /** @type {HTMLElement} */ (card.querySelector('.accordion'));
  const accText = /** @type {HTMLElement} */ (card.querySelector('.accordion__text') || card.querySelector('.accordion__inner'));
  renderSafeRichText(accText, question.explanation || 'Chưa có lời giải chi tiết cho câu hỏi này.');
  accEl.hidden = true;

  // Áp trạng thái ban đầu
  syncQuestionCardState(card, question, {
    userAnswer,
    revealed,
    showExplanation,
    openExplanation,
    locked,
  });

  scheduleMathRender(card, { immediate: displayIndex < 4 });
  return card;
}

/* --------------------------------------------------------------------------
   Dựng khung Nhóm Dữ Kiện Chung (2 cột Desktop, thu gọn Mobile)
   -------------------------------------------------------------------------- */

/**
 * Tạo phần tử `.stimulus-group` chứa khung dữ kiện chung (cột trái desktop /
 * khối thu gọn trên mobile) và cột `.stimulus-questions` chứa các câu hỏi thuộc nhóm.
 * @param {Object} stimulus
 * @param {{ groupId: string, startNum: number, endNum: number, refStart?: number|null, refEnd?: number|null, isSingleReview?: boolean }} meta
 * @returns {{ groupEl: HTMLElement, questionsWrap: HTMLElement }}
 */
export function createStimulusGroupWrapper(stimulus, meta = {}) {
  const groupEl = document.createElement('section');
  groupEl.className = 'stimulus-group';
  groupEl.dataset.groupId = String(meta.groupId || '');

  const pane = document.createElement('aside');
  pane.className = 'stimulus-pane';
  pane.setAttribute('aria-label', 'Dữ kiện chung của nhóm câu hỏi');

  const head = document.createElement('header');
  head.className = 'stimulus-pane__head';

  const metaWrap = document.createElement('div');
  metaWrap.className = 'stimulus-pane__meta';

  const badge = document.createElement('span');
  badge.className = 'badge badge--info';
  badge.textContent = 'Dữ kiện chung';

  const rangeSpan = document.createElement('span');
  rangeSpan.className = 'stimulus-pane__range';
  const startNum = Number(meta.startNum) || 1;
  const endNum = Number(meta.endNum) || startNum;
  const rangeBase = endNum > startNum ? `Câu ${startNum}–${endNum}` : `Câu ${startNum}`;
  const hasRefDiff =
    Number.isInteger(meta.refStart) &&
    Number.isInteger(meta.refEnd) &&
    (meta.refStart !== startNum || meta.refEnd !== endNum);
  const singleRefNote =
    endNum === startNum && Number.isInteger(meta.singleRefNum) && meta.singleRefNum !== startNum
      ? ` · Tham chiếu #${meta.singleRefNum}`
      : '';
  rangeSpan.textContent = hasRefDiff
    ? `${rangeBase} · Tham chiếu gốc ${meta.refStart}–${meta.refEnd}`
    : `${rangeBase}${singleRefNote}`;

  metaWrap.append(badge, rangeSpan);

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'btn btn--ghost btn--sm stimulus-pane__toggle';
  toggleBtn.setAttribute('aria-expanded', 'true');
  toggleBtn.textContent = 'Thu gọn';
  toggleBtn.addEventListener('click', () => {
    const collapsed = pane.classList.toggle('is-collapsed');
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    toggleBtn.textContent = collapsed ? 'Mở dữ kiện' : 'Thu gọn';
  });

  head.append(metaWrap, toggleBtn);
  pane.appendChild(head);

  const body = document.createElement('div');
  body.className = 'stimulus-pane__body';

  if (stimulus?.instruction) {
    const instrEl = document.createElement('p');
    instrEl.className = 'stimulus-pane__instruction math-content';
    instrEl.textContent = stimulus.instruction;
    body.appendChild(instrEl);
  }
  if (stimulus?.title) {
    const titleEl = document.createElement('h3');
    titleEl.className = 'stimulus-pane__title math-content';
    titleEl.textContent = stimulus.title;
    body.appendChild(titleEl);
  }
  if (stimulus?.content) {
    const contentEl = document.createElement('div');
    contentEl.className = 'stimulus-pane__content math-content';
    contentEl.textContent = stimulus.content;
    body.appendChild(contentEl);
  }
  if (stimulus?.image && isSafeResourceUrl(stimulus.image)) {
    const fig = document.createElement('figure');
    fig.className = 'stimulus-pane__figure';
    const img = document.createElement('img');
    img.className = 'stimulus-pane__image';
    img.loading = 'lazy';
    img.src = stimulus.image;
    img.alt = stimulus.title || 'Hình minh họa dữ kiện chung';
    img.onerror = () => { fig.hidden = true; };
    fig.appendChild(img);
    body.appendChild(fig);
  }

  pane.appendChild(body);
  scheduleMathRender(pane, { immediate: true });

  const questionsWrap = document.createElement('div');
  questionsWrap.className = 'stimulus-questions';

  groupEl.append(pane, questionsWrap);
  return { groupEl, questionsWrap };
}

/**
 * Dựng danh sách thẻ câu hỏi vào `targetEl` (DocumentFragment hoặc HTMLElement),
 * tự động bọc các câu có cùng `groupId` + `stimulus` (kể cả 1 câu lẻ ôn tập có `stimulus`)
 * trong `.stimulus-group` và giữ nguyên câu đơn cũ không bọc thừa.
 * @param {HTMLElement|DocumentFragment} targetEl
 * @param {Array<Object>} questions
 * @param {(question: Object, index: number) => HTMLElement} buildCardFn
 */
export function appendGroupedQuestionCards(targetEl, questions, buildCardFn) {
  if (!targetEl || !Array.isArray(questions)) return;
  let i = 0;
  while (i < questions.length) {
    const q = questions[i];
    if (!hasValidStimulus(q)) {
      const card = buildCardFn(q, i);
      if (card) targetEl.appendChild(card);
      i += 1;
      continue;
    }

    const gid = String(q.groupId || `grp_single_${i}`);
    let end = i;
    while (
      end + 1 < questions.length &&
      hasValidStimulus(questions[end + 1]) &&
      String(questions[end + 1].groupId || '') === gid
    ) {
      end += 1;
    }

    const { groupEl, questionsWrap } = createStimulusGroupWrapper(q.stimulus, {
      groupId: gid,
      startNum: i + 1,
      endNum: end + 1,
      refStart: q.groupRefStart || null,
      refEnd: q.groupRefEnd || null,
      singleRefNum: i === end ? (q.groupRefNum || null) : null,
    });

    for (let k = i; k <= end; k += 1) {
      const card = buildCardFn(questions[k], k);
      if (card) questionsWrap.appendChild(card);
    }

    targetEl.appendChild(groupEl);
    i = end + 1;
  }
}

/* --------------------------------------------------------------------------
   Cập nhật trạng thái 1 thẻ câu hỏi (không dựng lại DOM)
   -------------------------------------------------------------------------- */

/**
 * Đồng bộ giao diện `.question-card` khi người dùng chọn đáp án hoặc khi lộ kết quả.
 * @param {HTMLElement} card
 * @param {import('../services/data.service.js').Question} question
 * @param {Object} state
 * @param {any}     [state.userAnswer]
 * @param {boolean} [state.revealed=false]
 * @param {boolean} [state.showExplanation=false]
 * @param {boolean} [state.openExplanation=false]
 * @param {boolean} [state.locked=false]
 */
export function syncQuestionCardState(card, question, state = {}) {
  const {
    userAnswer,
    revealed = false,
    showExplanation = false,
    openExplanation = false,
    locked = false,
    subjectId = null,
  } = state;

  const grade = gradeQuestion(question, userAnswer, { subjectId: subjectId || question.subjectId });
  const feedbackEl = /** @type {HTMLElement} */ (card.querySelector('.question-card__feedback'));
  const accEl = /** @type {HTMLElement} */ (card.querySelector('.accordion'));
  const accTrigger = /** @type {HTMLButtonElement} */ (card.querySelector('.accordion__trigger'));

  // 1) data-state trên card (đổi màu viền trái trong components.css)
  if (!revealed) {
    card.dataset.state = grade.isFullyAnswered ? 'answered' : 'unanswered';
  } else if (!grade.answered) {
    card.dataset.state = 'skipped';
  } else {
    card.dataset.state = grade.isCorrect ? 'correct' : 'wrong';
  }

  // 2) Các nút đáp án (MCQ / TrueFalse 4 ý / Trả lời ngắn)
  if (question.type === 'mcq') {
    const buttons = card.querySelectorAll('.option');
    buttons.forEach((btn) => {
      const optIndex = Number(btn.dataset.index);
      const isSelected = grade.answered && Number(userAnswer) === optIndex;
      const isCorrectOpt = optIndex === Number(question.answer);

      btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
      btn.classList.toggle('is-correct', revealed && isCorrectOpt);
      btn.classList.toggle('is-wrong', revealed && isSelected && !isCorrectOpt);
      btn.disabled = Boolean(locked);
    });
  } else if (question.type === 'truefalse') {
    const ansObj = userAnswer && typeof userAnswer === 'object' ? userAnswer : {};
    card._tfAnswers = { ...ansObj };
    const statements = Array.isArray(question.statements) ? question.statements : [];
    const stmtMap = new Map(statements.map((s) => [s.id, s]));

    card.querySelectorAll('.tf-row').forEach((row) => {
      const stmtId = /** @type {HTMLElement} */ (row).dataset.stmtId;
      const stmt = stmtMap.get(stmtId);
      if (!stmt) return;

      const picked = ansObj[stmtId];
      const hasPicked = typeof picked === 'boolean';
      const isStmtCorrect = hasPicked && picked === stmt.answer;

      row.classList.toggle('is-answered', !revealed && hasPicked);
      row.classList.toggle('is-correct', revealed && isStmtCorrect);
      row.classList.toggle('is-wrong', revealed && !isStmtCorrect);

      row.querySelectorAll('.tf-btn').forEach((btn) => {
        const b = /** @type {HTMLButtonElement} */ (btn);
        const btnVal = b.dataset.val === 'true';
        const isSelected = hasPicked && picked === btnVal;
        const isTarget = stmt.answer === btnVal;

        b.setAttribute('aria-checked', isSelected ? 'true' : 'false');
        b.classList.toggle('is-selected', isSelected);
        b.classList.toggle('is-correct', revealed && isTarget);
        b.classList.toggle('is-wrong', revealed && isSelected && !isTarget);
        b.disabled = Boolean(locked);
      });
    });
  } else {
    // 3) Ô nhập câu trả lời ngắn
    const shortInput = /** @type {HTMLInputElement} */ (card.querySelector('.short-input'));
    const submitBtn = /** @type {HTMLButtonElement} */ (card.querySelector('.question-card__short button'));
    if (shortInput && typeof userAnswer === 'string' && shortInput.value !== userAnswer) {
      shortInput.value = userAnswer;
    }
    if (shortInput) shortInput.readOnly = Boolean(locked);
    if (submitBtn) submitBtn.hidden = Boolean(locked);
  }

  // 4) Dòng phản hồi Đúng/Sai
  if (revealed) {
    feedbackEl.hidden = false;
    feedbackEl.classList.toggle('is-correct', grade.isCorrect);
    feedbackEl.classList.toggle('is-wrong', !grade.isCorrect);

    if (question.type === 'truefalse') {
      if (grade.isCorrect) {
        feedbackEl.textContent = `✓ Chính xác hoàn toàn (${grade.correctCount}/${grade.totalStatements} ý đúng — +${grade.points} điểm)`;
      } else if (!grade.answered) {
        feedbackEl.textContent = `✕ Chưa trả lời (+0 điểm) — Đáp án: ${grade.correctDisplay}`;
      } else {
        feedbackEl.textContent = `Đúng ${grade.correctCount}/${grade.totalStatements} ý (+${grade.points} điểm) — Đáp án: ${grade.correctDisplay}`;
      }
    } else if (grade.isCorrect) {
      feedbackEl.textContent = `✓ Chính xác! (+${grade.points} điểm)`;
    } else if (!grade.answered) {
      feedbackEl.textContent = `✕ Chưa trả lời — Đáp án đúng: ${grade.correctDisplay}`;
    } else {
      feedbackEl.textContent = `✕ Chưa đúng — Đáp án đúng: ${grade.correctDisplay}`;
    }
    delete feedbackEl.dataset.mathRendered;
    renderMathNow(feedbackEl);
  } else {
    feedbackEl.hidden = true;
    feedbackEl.textContent = '';
  }

  // 5) Khung lời giải Accordion
  if (showExplanation) {
    accEl.hidden = false;
    if (openExplanation) {
      accTrigger.setAttribute('aria-expanded', 'true');
    }
    const accTextEl = /** @type {HTMLElement|null} */ (accEl.querySelector('.accordion__text') || accEl.querySelector('.accordion__inner'));
    if (accTextEl && /\$|\\\(|\\\[/.test(accTextEl.textContent || '') && !accTextEl.querySelector('.katex')) {
      renderMathNow(accTextEl, { force: true });
    }
  } else {
    accEl.hidden = true;
    accTrigger.setAttribute('aria-expanded', 'false');
  }
}

/* --------------------------------------------------------------------------
   Bảng câu hỏi (Palette)
   -------------------------------------------------------------------------- */

/**
 * Render lưới số câu hỏi trong `#quiz-palette`.
 * @param {HTMLElement} paletteEl
 * @param {Array<import('../services/data.service.js').Question>} questions
 * @param {(index: number) => void} onSelect
 */
export function renderPalette(paletteEl, questions, onSelect) {
  if (!paletteEl) return;
  paletteEl.innerHTML = '';

  const frag = document.createDocumentFragment();
  questions.forEach((q, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette__item';
    btn.dataset.qid = q.key;
    btn.dataset.index = String(idx);
    btn.textContent = String(idx + 1);
    btn.setAttribute('aria-label', `Đến câu ${idx + 1}`);
    btn.addEventListener('click', () => onSelect?.(idx));
    frag.appendChild(btn);
  });

  paletteEl.appendChild(frag);
}

/**
 * Cập nhật trạng thái màu của các ô trong bảng câu hỏi.
 * @param {HTMLElement} paletteEl
 * @param {Array<import('../services/data.service.js').Question>} questions
 * @param {Object<string, any>} answers
 * @param {Object<string, boolean>} checked
 * @param {number} currentIndex
 * @param {string} viewMode  'scroll' | 'single'
 */
export function updatePaletteState(paletteEl, questions, answers, checked, currentIndex, viewMode, subjectId = null, flagged = null, filter = 'all') {
  if (!paletteEl) return { total: 0, unanswered: 0, flaggedCount: 0, visibleCount: 0 };
  const items = paletteEl.querySelectorAll('.palette__item');
  let unanswered = 0;
  let flaggedCount = 0;
  let visibleCount = 0;

  items.forEach((btn, idx) => {
    const q = questions[idx];
    if (!q) return;

    const ans = answers[q.key];
    const hasAns = isAnswered(ans, q);
    const isChecked = Boolean(checked?.[q.key]);
    const isFlagged = Boolean(flagged?.[q.key]);

    if (!hasAns) unanswered += 1;
    if (isFlagged) flaggedCount += 1;

    btn.classList.remove('is-answered', 'is-correct', 'is-wrong', 'is-current', 'is-flagged');

    if (isChecked) {
      const g = gradeQuestion(q, ans, { subjectId: subjectId || q.subjectId });
      btn.classList.add(g.isCorrect ? 'is-correct' : 'is-wrong');
    } else if (hasAns) {
      btn.classList.add('is-answered');
    }

    if (isFlagged) {
      btn.classList.add('is-flagged');
    }

    if (viewMode === 'single' && idx === currentIndex) {
      btn.classList.add('is-current');
    }

    const shouldHide =
      (filter === 'unanswered' && hasAns) ||
      (filter === 'flagged' && !isFlagged);
    /** @type {HTMLElement} */ (btn).hidden = shouldHide;
    if (!shouldHide) visibleCount += 1;
  });

  return { total: questions.length, unanswered, flaggedCount, visibleCount };
}
