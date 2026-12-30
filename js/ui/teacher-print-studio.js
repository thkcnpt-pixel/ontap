/* ==========================================================================
   js/ui/teacher-print-studio.js — Kho Câu Hỏi & Xuất Đề In PDF / Word A4
   - Tích hợp trực tiếp vào #screen-teacher (thay thế teacher_studio.html).
   - Duyệt ngân hàng câu hỏi, chọn lẻ vào Giỏ câu hỏi thống nhất (hoặc nhận từ
     Ma trận / Đề riêng GV), hỗ trợ 2 chiều: Giao Đề Online 6 số & Xuất PDF/Word A4.
   Dev by Thkc
   ========================================================================== */

import { escapeHtml, renderMathNow } from '../core/dom.js';
import { loadSubjects, loadTopics, loadQuestions, getLevels, getBlueprintInventory } from '../services/data.service.js';
import { createOnlineAssignment, fetchTeacherClasses, buildExamDraftFromBlueprint } from '../services/classroom.service.js';
import { printExamToPdf, downloadExamWord, TEACHER_PRINT_TEMPLATES } from '../services/exam-print.service.js';

let toastFn = () => {};
let sendToTeachingFn = null;
let inited = false;
let currentPool = [];
let currentTopics = [];
let cartQuestions = [];
let cartMap = new Map();

export function initTeacherPrintStudio({ toast, onSendToTeaching } = {}) {
  if (typeof toast === 'function') toastFn = toast;
  if (typeof onSendToTeaching === 'function') sendToTeachingFn = onSendToTeaching;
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
    syncBlueprintRowsTopicsAndInventory();
    await refreshPool();
  });
  topicSel?.addEventListener('change', refreshPool);
  levelSel?.addEventListener('change', refreshPool);
  partSel?.addEventListener('change', refreshPool);
  searchEl?.addEventListener('input', () => renderStudioPoolList());

  const answerModeSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-answer-mode'));
  const omrScopeSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-omr-scope'));
  const syncAnswerModeUI = () => {
    if (omrScopeSel) {
      omrScopeSel.hidden = (answerModeSel?.value || 'direct') !== 'omr_sheet';
    }
  };
  answerModeSel?.addEventListener('change', syncAnswerModeUI);
  syncAnswerModeUI();

  document.getElementById('btn-studio-add-bp-row')?.addEventListener('click', () => {
    addBlueprintRow();
  });

  document.getElementById('btn-studio-draw-bp')?.addEventListener('click', () => {
    drawBlueprintToCart();
  });

  document.getElementById('studio-cart-drawer')?.addEventListener('toggle', (ev) => {
    const detailsEl = /** @type {HTMLDetailsElement|null} */ (ev.currentTarget);
    if (detailsEl?.open) {
      const drawerList = document.getElementById('studio-cart-drawer-list');
      if (drawerList) renderMathNow(drawerList);
    }
  });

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

  document.getElementById('btn-studio-send-teaching')?.addEventListener('click', async () => {
    if (!cartQuestions.length) {
      toastFn('Giỏ câu hỏi đang trống. Hãy chọn ít nhất 1 câu hỏi trước khi bấm Giảng bài.', 'warning');
      return;
    }
    const titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-exam-title'));
    if (typeof sendToTeachingFn === 'function') {
      await sendToTeachingFn({
        title: titleEl?.value?.trim() || 'Bài giảng từ Kho câu hỏi',
        subjectId: subjSel?.value || cartQuestions[0]?.subjectId || 'toan',
        questions: cartQuestions,
      });
    }
  });

  const buildPrintMeta = () => {
    const answerMode = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-answer-mode'))?.value || 'direct';
    const omrScopeVal = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-omr-scope'))?.value || 'full';
    const exportScope = (answerMode === 'omr_sheet' && omrScopeVal === 'omr_only') ? 'omr_only' : 'full';
    return {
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
      answerMode,
      exportScope,
      variantCount: Math.max(1, Math.min(8, Number(/** @type {HTMLInputElement|null} */ (document.getElementById('studio-inline-variants'))?.value) || 1)),
    };
  };

  document.getElementById('btn-studio-print-pdf')?.addEventListener('click', () => {
    const meta = buildPrintMeta();
    if (meta.exportScope !== 'omr_only' && !cartQuestions.length) {
      toastFn('Vui lòng chọn ít nhất 1 câu hỏi vào Giỏ trước khi in.', 'warning');
      return;
    }
    const printAreaEl = document.getElementById('student-print-area');
    printExamToPdf({
      printAreaEl,
      questions: cartQuestions,
      roleMode: 'teacher',
      meta,
    });
  });

  const exportWordBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-studio-export-word'));
  exportWordBtn?.addEventListener('click', async () => {
    if (exportWordBtn.disabled) return;
    const meta = buildPrintMeta();
    if (meta.exportScope !== 'omr_only' && !cartQuestions.length) {
      toastFn('Vui lòng chọn ít nhất 1 câu hỏi vào Giỏ trước khi xuất Word.', 'warning');
      return;
    }
    const prevHtml = exportWordBtn.innerHTML;
    exportWordBtn.disabled = true;
    exportWordBtn.innerHTML = '⏳ Đang xuất Word...';
    try {
      await downloadExamWord({
        questions: cartQuestions,
        roleMode: 'teacher',
        meta,
      });
      toastFn(
        meta.exportScope === 'omr_only'
          ? '📄 Đã tải xuống Tờ Phiếu Trả Lời OMR (.doc) chuẩn A4!'
          : '📄 Đã tải xuống file Word (.doc) chuẩn A4!',
        'success'
      );
    } catch (err) {
      toastFn(err?.message || 'Không xuất được file Word.', 'error');
    } finally {
      exportWordBtn.disabled = false;
      exportWordBtn.innerHTML = prevHtml;
    }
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
  const bpWrap = document.getElementById('studio-blueprint-rows');
  if (bpWrap && !bpWrap.children.length) {
    addBlueprintRow();
  }
  currentPool = await loadQuestions(activeSubj, { parts: [1, 2, 3] }).catch(() => []);
  renderStudioPoolList();
  syncCartUI();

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
    currentTopics = topics;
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
  const drawerCountEl = document.getElementById('studio-cart-drawer-count');
  const p1 = cartQuestions.filter((q) => (Number(q.part) || 1) === 1).length;
  const p2 = cartQuestions.filter((q) => Number(q.part) === 2).length;
  const p3 = cartQuestions.filter((q) => Number(q.part) === 3).length;
  if (countEl) countEl.textContent = `${cartQuestions.length} câu trong Giỏ`;
  if (breakdownEl) breakdownEl.textContent = `Phần I: ${p1} · Phần II: ${p2} · Phần III: ${p3}`;
  if (drawerCountEl) drawerCountEl.textContent = String(cartQuestions.length);
  renderCartDrawer();
}

function renderCartDrawer() {
  const listEl = document.getElementById('studio-cart-drawer-list');
  if (!listEl) return;
  if (!cartQuestions.length) {
    listEl.innerHTML = '<p class="muted small">Giỏ đề đang trống.</p>';
    return;
  }
  listEl.innerHTML = '';
  const frag = document.createDocumentFragment();
  cartQuestions.forEach((q, idx) => {
    const qKey = q.key || q.id || `q_${idx}`;
    const row = document.createElement('div');
    row.className = 'blueprint-draft-item';
    row.innerHTML = `
      <div class="blueprint-draft-item__head">
        <div>
          <strong>#${idx + 1}</strong>
          <code>${escapeHtml(qKey)}</code>
          <span class="badge">Phần ${Number(q.part) || 1} · ${escapeHtml(q.levelId || 'TH')}</span>
        </div>
        <button type="button" class="btn btn--ghost btn--sm">✕ Xóa</button>
      </div>
      <div class="blueprint-draft-item__text"></div>
    `;
    const textEl = row.querySelector('.blueprint-draft-item__text');
    if (textEl) textEl.textContent = String(q.question || '').slice(0, 180);
    row.querySelector('button')?.addEventListener('click', () => {
      cartMap.delete(qKey);
      cartQuestions = cartQuestions.filter((item) => (item.key || item.id) !== qKey);
      syncCartUI();
      renderStudioPoolList();
    });
    frag.appendChild(row);
  });
  listEl.appendChild(frag);
  const drawer = /** @type {HTMLDetailsElement|null} */ (document.getElementById('studio-cart-drawer'));
  if (drawer?.open) renderMathNow(listEl);
}

function buildTopicOptionsHtml(selectedVal = '') {
  const opts = ['<option value="">Tất cả chuyên đề</option>'];
  currentTopics.forEach((t) => {
    const sel = String(t.id) === String(selectedVal) ? ' selected' : '';
    opts.push(`<option value="${escapeHtml(t.id)}"${sel}>${escapeHtml(t.name)}</option>`);
  });
  return opts.join('');
}

function addBlueprintRow() {
  const wrap = document.getElementById('studio-blueprint-rows');
  if (!wrap) return;
  const row = document.createElement('div');
  row.className = 'studio-bp-row';
  row.innerHTML = `
    <select class="input studio-bp-topic" title="Chương / Chuyên đề">${buildTopicOptionsHtml()}</select>
    <select class="input studio-bp-part" title="Thể loại câu">
      <option value="1">Phần I (MCQ)</option>
      <option value="2">Phần II (Đ/S)</option>
      <option value="3">Phần III (TLN)</option>
    </select>
    <label class="small studio-bp-lv-wrap"><span class="studio-bp-lv-label">NB</span><input type="number" min="0" max="50" value="0" class="input studio-bp-lv" data-lv="NB" /><span class="muted studio-bp-inv" data-lv="NB">/0</span></label>
    <label class="small studio-bp-lv-wrap"><span class="studio-bp-lv-label">TH</span><input type="number" min="0" max="50" value="0" class="input studio-bp-lv" data-lv="TH" /><span class="muted studio-bp-inv" data-lv="TH">/0</span></label>
    <label class="small studio-bp-lv-wrap"><span class="studio-bp-lv-label">VD</span><input type="number" min="0" max="50" value="0" class="input studio-bp-lv" data-lv="VD" /><span class="muted studio-bp-inv" data-lv="VD">/0</span></label>
    <label class="small studio-bp-lv-wrap"><span class="studio-bp-lv-label">VDC</span><input type="number" min="0" max="50" value="0" class="input studio-bp-lv" data-lv="VDC" /><span class="muted studio-bp-inv" data-lv="VDC">/0</span></label>
    <button type="button" class="btn btn--ghost btn--sm studio-bp-del" title="Xóa dòng">✕</button>
  `;
  row.querySelector('.studio-bp-topic')?.addEventListener('change', () => refreshBlueprintRowInventory(row));
  row.querySelector('.studio-bp-part')?.addEventListener('change', () => refreshBlueprintRowInventory(row));
  row.querySelector('.studio-bp-del')?.addEventListener('click', () => {
    row.remove();
    if (!wrap.children.length) addBlueprintRow();
  });
  wrap.appendChild(row);
  refreshBlueprintRowInventory(row);
}

async function refreshBlueprintRowInventory(rowEl) {
  const subjectId = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-subject'))?.value || 'toan';
  const topicId = /** @type {HTMLSelectElement|null} */ (rowEl.querySelector('.studio-bp-topic'))?.value || null;
  const part = Number(/** @type {HTMLSelectElement|null} */ (rowEl.querySelector('.studio-bp-part'))?.value) || 1;
  const levels = ['NB', 'TH', 'VD', 'VDC'];
  const counts = await Promise.all(
    levels.map((lv) => getBlueprintInventory(subjectId, { topicId, levelId: lv, part }).catch(() => 0))
  );
  levels.forEach((lv, i) => {
    const invEl = rowEl.querySelector(`.studio-bp-inv[data-lv="${lv}"]`);
    if (invEl) invEl.textContent = `/${counts[i]}`;
  });
}

function syncBlueprintRowsTopicsAndInventory() {
  const wrap = document.getElementById('studio-blueprint-rows');
  if (!wrap) return;
  Array.from(wrap.querySelectorAll('.studio-bp-row')).forEach((row) => {
    const topicSel = /** @type {HTMLSelectElement|null} */ (row.querySelector('.studio-bp-topic'));
    if (topicSel) topicSel.innerHTML = buildTopicOptionsHtml('');
    refreshBlueprintRowInventory(row);
  });
}

async function drawBlueprintToCart() {
  const wrap = document.getElementById('studio-blueprint-rows');
  if (!wrap) return;
  const subjectId = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-inline-subject'))?.value || 'toan';
  const mode = /** @type {HTMLSelectElement|null} */ (document.getElementById('studio-bp-mode'))?.value || 'replace';

  const rows = Array.from(wrap.querySelectorAll('.studio-bp-row')).map((row) => {
    const topicId = /** @type {HTMLSelectElement|null} */ (row.querySelector('.studio-bp-topic'))?.value || null;
    const part = Number(/** @type {HTMLSelectElement|null} */ (row.querySelector('.studio-bp-part'))?.value) || 1;
    const getLv = (lv) => Math.max(0, Number(/** @type {HTMLInputElement|null} */ (row.querySelector(`.studio-bp-lv[data-lv="${lv}"]`))?.value) || 0);
    return {
      topicId,
      part,
      NB: getLv('NB'),
      TH: getLv('TH'),
      VD: getLv('VD'),
      VDC: getLv('VDC'),
    };
  }).filter((r) => (r.NB + r.TH + r.VD + r.VDC) > 0);

  if (!rows.length) {
    toastFn('Vui lòng nhập số câu (> 0) ở ít nhất 1 dòng cấu trúc.', 'warning');
    return;
  }

  try {
    const result = await buildExamDraftFromBlueprint({
      subjectId,
      rows,
      allowAdjacentFallback: true,
    });
    const drafted = Array.isArray(result?.items) ? result.items : (Array.isArray(result) ? result : []);
    if (!drafted.length) {
      toastFn('Kho không đủ câu hỏi khớp cấu trúc đã chọn.', 'warning');
      return;
    }

    if (mode === 'replace') {
      cartMap.clear();
      cartQuestions = [];
    }
    let added = 0;
    drafted.forEach((item) => {
      const q = item?.question || item;
      if (!q || typeof q.question !== 'string') return;
      const k = q.key || q.id || `bp_${cartQuestions.length}`;
      if (!cartMap.has(k)) {
        cartMap.set(k, q);
        cartQuestions.push(q);
        added += 1;
      }
    });
    syncCartUI();
    renderStudioPoolList();
    const warnNote = Array.isArray(result?.warnings) && result.warnings.length
      ? ` (${result.warnings.length} lưu ý bù mức độ/thiếu câu)`
      : '';
    toastFn(
      mode === 'replace'
        ? `✅ Đã bốc mới ${added} câu vào Giỏ đề${warnNote}.`
        : `✅ Đã cộng thêm ${added} câu mới vào Giỏ đề${warnNote}.`,
      'success'
    );
  } catch (err) {
    toastFn(err?.message || 'Không thể bốc đề theo cấu trúc.', 'error');
  }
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
