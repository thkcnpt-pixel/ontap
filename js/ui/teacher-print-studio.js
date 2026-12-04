/* ==========================================================================
   js/ui/teacher-print-studio.js — Kho Câu Hỏi & Xuất Đề In PDF / Word A4
   - Tích hợp trực tiếp vào #screen-teacher (thay thế teacher_studio.html).
   - Duyệt ngân hàng câu hỏi, chọn lẻ vào Giỏ câu hỏi thống nhất (hoặc nhận từ
     Ma trận / Đề riêng GV), hỗ trợ 2 chiều: Giao Đề Online 6 số & Xuất PDF/Word A4.
   Dev by Thkc
   ========================================================================== */

import { escapeHtml, renderMathNow } from '../core/dom.js';
import { loadSubjects, loadTopics, loadQuestions, getLevels } from '../services/data.service.js';
import { createOnlineAssignment, fetchTeacherClasses } from '../services/classroom.service.js';
import { printExamToPdf, downloadExamWord, TEACHER_PRINT_TEMPLATES } from '../services/exam-print.service.js';

let toastFn = () => {};
let inited = false;
let currentPool = [];
let cartQuestions = [];
let cartMap = new Map();

export function initTeacherPrintStudio({ toast } = {}) {
  if (typeof toast === 'function') toastFn = toast;
  if (inited) return;
  inited = true;

  const subjSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-subject'));
  const topicSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-topic'));
  const levelSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-level'));
  const partSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-part'));
  const searchEl = /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-search'));
  const tplSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-template'));

  if (tplSel && !tplSel.options.length) {
    (TEACHER_PRINT_TEMPLATES || []).forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.name;
      tplSel.appendChild(opt);
    });
  }

  const refreshPool = async () => {
    const subjectId = subjSel?.value || 'toan';
    const topicId = topicSel?.value || null;
    const levelId = levelSel?.value || null;
    const partVal = partSel?.value ? [Number(partSel.value)] : [1, 2, 3];
    currentPool = await loadQuestions(subjectId, { topicId, levelId, parts: partVal });
    renderStudioPoolList();
  };

  subjSel?.addEventListener('change', async () => {
    await populateStudioFilters(subjSel.value);
    await refreshPool();
  });
  topicSel?.addEventListener('change', refreshPool);
  levelSel?.addEventListener('change', refreshPool);
  partSel?.addEventListener('change', refreshPool);
  searchEl?.addEventListener('input', () => renderStudioPoolList());

  document.getElementById('btn-studio-clear-cart')?.addEventListener('click', () => {
    cartMap.clear();
    cartQuestions = [];
    syncCartUI();
    renderStudioPoolList();
    toastFn('Đã xóa toàn bộ Giỏ câu hỏi.', 'info');
  });

  document.getElementById('btn-studio-shuffle-cart')?.addEventListener('click', () => {
    for (let i = cartQuestions.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [cartQuestions[i], cartQuestions[j]] = [cartQuestions[j], cartQuestions[i]];
    }
    syncCartUI();
    toastFn('Đã trộn lại thứ tự câu hỏi trong Giỏ.', 'success');
  });

  document.getElementById('btn-studio-publish-online')?.addEventListener('click', async () => {
    if (!cartQuestions.length) {
      toastFn('Giỏ câu hỏi đang trống.', 'warning');
      return;
    }
    const titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-exam-title'));
    const durEl = /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-duration'));
    const clsEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-class'));
    const keys = cartQuestions.map((q) => q.key || q.id).filter(Boolean);
    try {
      const exam = await createOnlineAssignment({
        title: titleEl?.value?.trim() || 'Đề chọn lọc từ Kho',
        subjectId: subjSel?.value || cartQuestions[0]?.subjectId || 'toan',
        classId: clsEl?.value || null,
        durationMin: Number(durEl?.value) || 45,
        customQuestionKeys: keys,
      });
      toastFn(`🚀 Đã phát hành đề online "${exam.title}" — Mã Đề: ${exam.code}`, 'success');
    } catch (err) {
      toastFn(err.message || 'Không phát hành được đề online.', 'error');
    }
  });

  const buildPrintMeta = () => ({
    templateId: tplSel?.value || 'bo_gddt_2025',
    department: /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-dept'))?.value || 'SỞ GD&ĐT',
    school: /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-school'))?.value || 'TRƯỜNG THPT',
    examTitle: /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-exam-title'))?.value || 'ĐỀ KIỂM TRA ĐỊNH KỲ',
    subject: subjSel?.selectedOptions?.[0]?.textContent || 'Môn học',
    duration: /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-duration'))?.value || '45',
    examCodeStart: /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-code'))?.value || '101',
    includeAnswerKey: /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-inc-ans'))?.checked !== false,
    includeSolutions: Boolean(/** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-inc-sol'))?.checked),
    includeScoreScale: true,
    variantCount: Math.max(1, Math.min(8, Number(/** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-variants'))?.value) || 1)),
  });

  document.getElementById('btn-studio-print-pdf')?.addEventListener('click', () => {
    if (!cartQuestions.length) {
      toastFn('Vui lòng chọn ít nhất 1 câu hỏi vào Giỏ trước khi in.', 'warning');
      return;
    }
    const printAreaEl = document.getElementById('student-print-area');
    printExamToPdf({
      printAreaEl,
      questions: cartQuestions,
      roleMode: 'teacher',
      meta: buildPrintMeta(),
    });
  });

  document.getElementById('btn-studio-export-word')?.addEventListener('click', () => {
    if (!cartQuestions.length) {
      toastFn('Vui lòng chọn ít nhất 1 câu hỏi vào Giỏ trước khi xuất Word.', 'warning');
      return;
    }
    downloadExamWord({
      questions: cartQuestions,
      roleMode: 'teacher',
      meta: buildPrintMeta(),
    });
    toastFn('📄 Đã tải xuống file Word (.doc) chuẩn A4!', 'success');
  });

  loadStudioInitialData();
}

async function loadStudioInitialData() {
  const subjSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-subject'));
  const clsEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-class'));
  const subjects = await loadSubjects().catch(() => []);
  if (subjSel && !subjSel.options.length) {
    subjects.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = `${s.icon || ''} ${s.name}`.trim();
      subjSel.appendChild(opt);
    });
  }
  const activeSubj = subjSel?.value || subjects[0]?.id || 'toan';
  await populateStudioFilters(activeSubj);
  currentPool = await loadQuestions(activeSubj, { parts: [1, 2, 3] }).catch(() => []);
  renderStudioPoolList();

  if (clsEl) {
    const classes = await fetchTeacherClasses().catch(() => []);
    clsEl.innerHTML = '<option value="">-- Tự do (Ai có mã đều thi được) --</option>';
    classes.forEach((c) => {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = `${c.name} (${c.code})`;
      clsEl.appendChild(opt);
    });
  }
}

async function populateStudioFilters(subjectId) {
  const topicSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-topic'));
  const levelSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-level'));
  if (topicSel) {
    const topics = await loadTopics(subjectId).catch(() => []);
    topicSel.innerHTML = '<option value="">Tất cả chuyên đề</option>';
    topics.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.name;
      topicSel.appendChild(opt);
    });
  }
  if (levelSel && !levelSel.options.length) {
    levelSel.innerHTML = '<option value="">Mọi mức độ</option>';
    getLevels().forEach((lv) => {
      const opt = document.createElement('option');
      opt.value = lv.id;
      opt.textContent = lv.name;
      levelSel.appendChild(opt);
    });
  }
}

function renderStudioPoolList() {
  const listEl = document.getElementById('studio-inline-pool-list');
  if (!listEl) return;
  const kw = (/** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-search'))?.value || '').trim().toLowerCase();
  const filtered = kw
    ? currentPool.filter((q) => String(q.question || '').toLowerCase().includes(kw) || String(q.key || q.id || '').toLowerCase().includes(kw))
    : currentPool;

  const shown = filtered.slice(0, 40);
  if (!shown.length) {
    listEl.innerHTML = '<p class="muted small">Không có câu hỏi nào khớp bộ lọc.</p>';
    return;
  }

  listEl.innerHTML = '';
  const frag = document.createDocumentFragment();
  shown.forEach((q) => {
    const qKey = q.key || q.id;
    const inCart = cartMap.has(qKey);
    const row = document.createElement('div');
    row.className = 'blueprint-draft-item';
    row.innerHTML = `
      <div class="blueprint-draft-item__head">
        <div>
          <code>${escapeHtml(qKey)}</code>
          <span class="badge">Phần ${Number(q.part) || 1} · ${escapeHtml(q.levelId || 'TH')}</span>
        </div>
        <button type="button" class="btn btn--sm ${inCart ? 'btn--primary' : 'btn--ghost'}">${inCart ? '✓ Đã chọn' : '+ Chọn'}</button>
      </div>
      <div class="blueprint-draft-item__text"></div>
    `;
    const textEl = row.querySelector('.blueprint-draft-item__text');
    if (textEl) textEl.textContent = String(q.question || '').slice(0, 220);
    const btn = row.querySelector('button');
    btn?.addEventListener('click', () => {
      if (cartMap.has(qKey)) {
        cartMap.delete(qKey);
        cartQuestions = cartQuestions.filter((item) => (item.key || item.id) !== qKey);
      } else {
        cartMap.set(qKey, q);
        cartQuestions.push(q);
      }
      syncCartUI();
      btn.className = `btn btn--sm ${cartMap.has(qKey) ? 'btn--primary' : 'btn--ghost'}`;
      btn.textContent = cartMap.has(qKey) ? '✓ Đã chọn' : '+ Chọn';
    });
    frag.appendChild(row);
  });
  listEl.appendChild(frag);
  renderMathNow(listEl);
}

function syncCartUI() {
  const countEl = document.getElementById('studio-inline-cart-count');
  const breakdownEl = document.getElementById('studio-inline-cart-breakdown');
  const p1 = cartQuestions.filter((q) => (Number(q.part) || 1) === 1).length;
  const p2 = cartQuestions.filter((q) => Number(q.part) === 2).length;
  const p3 = cartQuestions.filter((q) => Number(q.part) === 3).length;
  if (countEl) countEl.textContent = `${cartQuestions.length} câu trong Giỏ`;
  if (breakdownEl) breakdownEl.textContent = `Phần I: ${p1} · Phần II: ${p2} · Phần III: ${p3}`;
}

/**
 * Nhận bộ câu hỏi đẩy sang từ tab Tạo đề Ma trận hoặc Đề riêng Giáo viên.
 */
export function addQuestionsToPrintCart(questions = [], title = '', subjectId = '') {
  if (!Array.isArray(questions) || !questions.length) return;
  cartMap.clear();
  cartQuestions = [];
  questions.forEach((q) => {
    const k = q.key || q.id || `q_${cartQuestions.length}`;
    if (!cartMap.has(k)) {
      cartMap.set(k, q);
      cartQuestions.push(q);
    }
  });
  const titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-exam-title'));
  if (titleEl && title) titleEl.value = title;
  const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-subject'));
  if (subjEl && subjectId) subjEl.value = subjectId;
  syncCartUI();
  renderStudioPoolList();
}
