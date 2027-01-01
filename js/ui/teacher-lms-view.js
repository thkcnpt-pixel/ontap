/* ==========================================================================
   js/ui/ai-lms-dashboard.js — Giao Diện AI Chẩn Đoán Năng Lực & Quản Lý Lớp Học
   - Chuyển đổi tức thì giữa 2 chế độ: "🎓 Học Sinh" <-> "👨‍🏫 Giáo Viên" (hoặc theo tài khoản).
   - Màn hình AI Học Sinh:
     + Biểu đồ Radar 6 trục SVG (Đạo hàm, Tích phân, Xác suất, Đồ thị/Tài chính, Oxyz, Hình KG...).
     + Phễu Nhận Thức 4 mức độ (NB, TH, VD, VDC) & Phân tích đứt gãy 4 mệnh đề a, b, c, d.
     + 6 Khuôn mẫu lỗi sai đã huấn luyện (Bayesian Knowledge Tracing + IRT).
     + Nút "🎯 Sinh Đề AI Lấp Lỗ Hổng (12 câu)" & Ô nhập Gemini API Key (Gia sư Socratic).
   - Khung Lớp Học & Thi Online của Học Sinh:
     + Nhập Mã Đề 6 số vào thi ngay (có kiểm tra quyền duyệt).
     + Nhập Mã Lớp 6 ký tự + Họ tên để gửi yêu cầu vào lớp (chờ giáo viên duyệt).
     + Danh sách bài tập lớp đã được giáo viên duyệt.
   - Trung tâm Quản lý Lớp & Đánh giá Học sinh cho Giáo Viên:
     + Tạo Lớp học & Kiểm duyệt học sinh (`Chờ duyệt` -> `Đã duyệt` / `Từ chối`).
     + Ra đề online tự động theo Ma trận chuẩn Bộ GD&ĐT (Phần 1, 2, 3) hoặc liên kết Teacher Studio.
     + Bảng điểm trực tuyến, cảnh báo chuyển tab, AI Phân nhóm học sinh (Giỏi / Khá / Nguy cơ)
       & Xuất CSV thực nghiệm Khoa học Kỹ thuật.
   Dev by Thkc
   ========================================================================== */

import { getState, subscribe } from '../core/state.js';
import { escapeHtml, isSafeResourceUrl } from '../core/dom.js';
import { readViewState, patchViewState } from '../core/storage.js';
import {
  fetchMyTeacherRequest,
  submitTeacherRequest,
  cancelMyTeacherRequest,
  fetchAllTeacherRequestsForAdmin,
  approveTeacherRequest,
  rejectTeacherRequest,
  revokeTeacherRole,
} from '../services/profile.service.js';
import {
  MAX_CLASSES_PER_TEACHER,
  createClassroom,
  deleteClassroom,
  fetchTeacherClasses,
  reviewClassMember,
  approveAllPendingStudents,
  createOnlineAssignment,
  buildExamDraftFromBlueprint,
  swapDraftQuestion,
  fetchTeacherAssignments,
  deleteAssignment,
  toggleAssignmentStatus,
  setSubmissionApprovalStatus,
  fetchSubmissionsAndAnalyzeClass,
  releaseAssignmentResults,
  regradeAssignmentSubmissions,
  fetchClassByIdForStudent,
  parseRosterTextToMap,
  updateClassroomRoster,
  reassignStudentRosterCode,
  generateQrSvg,
  getAssignmentClassIds,
  isAssignmentFreeOpen,
  getEffectiveAssignmentQuestionCount,
  updateAssignmentDistribution,
  invalidateTeacherExamCaches,
  syncUpdatedAssignmentToLocalCache,
  loadAssignmentQuestionsWithAnswersForTeacher,
  resetStudentSubmission,
} from '../services/classroom.service.js';
import { countQuestionsByPart, normalizeRandomDrawConfig } from '../quiz/shuffle.js';
import {
  analyzeRosterSubmissionStatus,
  buildMultiExamClassGradebook,
  formatGradebookCsv,
  formatSingleExamCsv,
  formatQuestionMatrixCsv,
  formatStudentPersonalReportCsv,
  csvTextToRows,
  exportWorkbookXlsx,
  renderExamRosterAndControlsHtml,
  renderMultiExamGradebookHtml,
} from './teacher-gradebook.js';
import {
  resolveSubmissionScore,
  resolveSubmissionClass,
  formatExamTimestamp,
  formatAssignmentScopeInfo,
  filterTeacherAssignments,
  renderExamPreviewContentHtml,
} from './teacher-assignments.js';
import { ADMIN_EMAIL } from '../core/firebase.js';
import {
  loadQuestionsByKeys,
  loadTopics,
  getLevels,
  getBlueprintInventory,
  exportAllOverlaysSnapshot,
} from '../services/data.service.js';
import { initTeacherPrintStudio, addQuestionsToPrintCart } from './teacher-print-studio.js';

// Nạp nền sau khi danh sách hiện, dùng chung với thao tác mở thống kê sớm.
let analytics;
async function loadAnalytics() {
  analytics ??= await import('./teacher-analytics-azota.js');
}

const loadExamIngest = () => import('../services/exam-ingest.service.js');
const loadHarvester = () => import('../services/question-harvester.service.js');
let teachingUiPromise = null;
function ensureTeachingCssLoaded() {
  if (document.querySelector('link[data-teaching-css="1"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'css/teaching.css';
  link.dataset.teachingCss = '1';
  document.head.appendChild(link);
}
function loadTeachingUi() {
  ensureTeachingCssLoaded();
  teachingUiPromise ??= import('../teaching/teaching-ui.js').catch((err) => {
    teachingUiPromise = null;
    throw err;
  });
  return teachingUiPromise;
}
function getTeachingDeps() {
  return {
    getTeacherAssignments: () => cachedTeacherAssignments,
    getTeacherClasses: () => cachedTeacherClasses,
    loadExamQuestions: (ex) => loadAssignmentQuestionsWithAnswersForTeacher(ex),
    activateTeachingTab: () => activateTeacherTab('teaching'),
    toast: toastFn,
    confirm: confirmFn,
  };
}
async function openTeachingSpaceFromExam(ex) {
  if (!ex) return;
  try {
    toastFn('Đang chuẩn bị bài giảng slide...', 'info');
    const [mod, questions] = await Promise.all([
      loadTeachingUi(),
      loadAssignmentQuestionsWithAnswersForTeacher(ex),
    ]);
    await mod.initTeachingWorkspace(getTeachingDeps());
    await mod.openTeachingWithQuestions({
      title: ex.title || `Đề ${ex.code || ''}`,
      subjectId: ex.subjectId || 'toan',
      questions,
      sourceExamId: ex.id || '',
      autoPresent: false,
    });
  } catch (err) {
    console.error('[teacher-ui] Lỗi mở Không gian giảng dạy:', err);
    toastFn('Không mở được Không gian giảng dạy cho đề này.', 'error');
  }
}
async function openTeachingSpaceFromQuestions({ title, subjectId, questions }) {
  try {
    const mod = await loadTeachingUi();
    await mod.initTeachingWorkspace(getTeachingDeps());
    await mod.openTeachingWithQuestions({
      title,
      subjectId,
      questions,
      autoPresent: false,
    });
  } catch (err) {
    console.error('[teacher-ui] Lỗi chuyển câu hỏi sang Giảng bài:', err);
    toastFn('Không chuyển được bộ câu hỏi sang Không gian giảng dạy.', 'error');
  }
}

let toastFn = () => {};
let confirmFn = async ({ message }) => window.confirm(message || 'Xác nhận thao tác?');
let activeTeacherExamId = null;
let csvPrivacyMode = 'anonymous';
let lastMultiGradebook = null;
let cachedTeacherClasses = [];
let cachedTeacherClassesMap = new Map();
let matrixScopeMode = 'free';
let customScopeMode = 'free';
let editingPublishedExam = null;
let activeScopeModalExam = null;
let analyticsViewMode = 'exam';
let analyticsSubTab = 'students';
let analyticsClassFilter = 'all';
let analyticsScoreMode = 'latest';
let analyticsClassScoreMode = 'first';
let activeGradebookClassId = null;
let selectedGradebookExamIds = [];
let lastClassGradebookData = null;
let lastExamRosterAnalysis = null;
let lastExamClassDocs = [];
let lastQuestionMatrixSort = 'wrong_desc';
let activeClassWorkspaceTab = 'exams';
let activeClassStudentFilter = 'all';
let lastOpenedStudent360Profile = null;
let selectedExportTemplate = 'exam_scores';
let assignedExamsClassFilter = 'all';
let assignedExamsSearch = '';
let examPreviewReqSeq = 0;
let hydratedTeacherUid = null;
let activeTeacherTabKey = 'classes';
const knownSubmissionCountByExamId = new Map();

function persistTeacherViewPatch(updater) {
  const uid = getState('user')?.uid;
  if (!uid) return;
  patchViewState(uid, (vs) => {
    updater(vs.teacher);
    return vs;
  });
}

function resetTeacherViewStateForAccount() {
  hydratedTeacherUid = null;
  activeTeacherTabKey = 'classes';
  assignedExamsClassFilter = 'all';
  assignedExamsSearch = '';
  analyticsViewMode = 'exam';
  analyticsClassFilter = 'all';
  analyticsScoreMode = 'latest';
  analyticsClassScoreMode = 'first';
  activeTeacherExamId = null;
  activeGradebookClassId = null;

  const setVal = (id, v) => {
    const el = /** @type {HTMLInputElement|HTMLSelectElement|null} */ (document.getElementById(id));
    if (el) el.value = v;
  };
  setVal('assigned-exams-class-filter', 'all');
  setVal('assigned-exams-search', '');
  setVal('analytics-search-input', '');
  setVal('analytics-filter-select', 'all');
  setVal('analytics-sort-select', 'score_desc');
  setVal('analytics-score-mode-select', 'latest');
  setVal('analytics-class-score-mode-select', 'first');
  switchAnalyticsViewMode('exam');
  activateTeacherTab('classes', { persist: false, skipReload: true, restoreScroll: false });
}

function hydrateTeacherViewStateForUser(uid) {
  if (!uid || hydratedTeacherUid === uid) return;
  hydratedTeacherUid = uid;
  const tv = readViewState(uid)?.teacher;
  if (!tv) return;

  assignedExamsClassFilter = tv.assignedClassFilter || 'all';
  assignedExamsSearch = tv.assignedSearch || '';
  analyticsViewMode = tv.analyticsViewMode === 'class' ? 'class' : 'exam';
  activeTeacherExamId = tv.analyticsExamId || null;
  analyticsClassFilter = tv.analyticsClassFilter || 'all';
  analyticsScoreMode = tv.analyticsScoreMode || 'latest';
  activeGradebookClassId = tv.analyticsGradebookClassId || null;
  analyticsClassScoreMode = tv.analyticsClassScoreMode || 'first';

  const setVal = (id, v) => {
    const el = /** @type {HTMLInputElement|HTMLSelectElement|null} */ (document.getElementById(id));
    if (el && typeof v === 'string') el.value = v;
  };
  setVal('assigned-exams-search', assignedExamsSearch);
  setVal('analytics-search-input', tv.analyticsSearch || '');
  setVal('analytics-filter-select', tv.analyticsFilter || 'all');
  setVal('analytics-sort-select', tv.analyticsSort || 'score_desc');
  setVal('analytics-score-mode-select', analyticsScoreMode);
  setVal('analytics-class-score-mode-select', analyticsClassScoreMode);
  switchAnalyticsViewMode(analyticsViewMode);
  activateTeacherTab(tv.tab || 'classes', { persist: false, skipReload: true, restoreScroll: false });
}

function canManageAssignment(ex, user = getState('user')) {
  return Boolean(user?.uid && ex && (ex.teacherId === user.uid || isCurrentUserAdmin(user)));
}

function getSubjectDisplayName(subjectId) {
  const subjects = getState('subjects') || [];
  const found = Array.isArray(subjects) ? subjects.find((s) => s.id === subjectId) : null;
  return found?.name || subjectId || 'Tổng hợp';
}

function syncAnalyticsExamSelect(assignments = cachedTeacherAssignments) {
  const analyticsExamSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-exam-select'));
  if (!analyticsExamSel) return;
  if (!assignments.length) {
    analyticsExamSel.innerHTML = '<option value="">Chưa có đề thi nào</option>';
    activeTeacherExamId = null;
    return;
  }
  if (!activeTeacherExamId || !assignments.some((a) => a.id === activeTeacherExamId)) {
    activeTeacherExamId = assignments[0].id;
  }
  analyticsExamSel.innerHTML = assignments
    .map((a) => {
      const cids = getAssignmentClassIds(a);
      const scopeTag = cids.length === 0 ? '🌐' : cids.length === 1 ? '🏫' : `🏫×${cids.length}`;
      return `<option value="${escapeHtml(a.id)}">${scopeTag} ${escapeHtml(a.title)} (Mã: ${escapeHtml(a.code)})</option>`;
    })
    .join('');
  analyticsExamSel.value = activeTeacherExamId;
}

function syncAssignedExamsClassFilterOptions(classes = cachedTeacherClasses) {
  const sel = /** @type {HTMLSelectElement|null} */ (document.getElementById('assigned-exams-class-filter'));
  if (!sel) return;
  const list = Array.isArray(classes) ? classes : [];
  const options = [
    '<option value="all">Tất cả lớp &amp; đề tự do</option>',
    '<option value="free">🌐 Mở tự do (Mã 6 số)</option>',
    ...list.map((c) => `<option value="${escapeHtml(c.id)}">🏫 Lớp ${escapeHtml(c.name)} (${escapeHtml(c.code)})</option>`),
  ];
  sel.innerHTML = options.join('');
  const validValues = new Set(['all', 'free', ...list.map((c) => c.id)]);
  if (!validValues.has(assignedExamsClassFilter)) {
    assignedExamsClassFilter = 'all';
  }
  sel.value = assignedExamsClassFilter;
}

async function openAssignmentPreviewModal(ex) {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('teacher-exam-preview-dialog'));
  const titleEl = document.getElementById('exam-preview-title');
  const subEl = document.getElementById('exam-preview-sub');
  const bodyEl = document.getElementById('exam-preview-body');
  if (!dialog || !bodyEl || !ex) return;

  const reqSeq = ++examPreviewReqSeq;
  const scopeInfo = formatAssignmentScopeInfo(ex, cachedTeacherClassesMap);
  if (titleEl) titleEl.textContent = ex.title || `Đề thi ${ex.code || ''}`;
  if (subEl) subEl.textContent = `Mã Đề: ${ex.code || '—'} · ${getSubjectDisplayName(ex.subjectId)} · ${scopeInfo.label}`;
  bodyEl.innerHTML = '<p class="muted small" style="padding:12px">⏳ Đang tải nội dung câu hỏi của đề thi...</p>';

  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  document.body.classList.add('is-locked');

  let questions = [];
  try {
    questions = await loadAssignmentQuestionsWithAnswersForTeacher(ex);
  } catch (err) {
    console.warn('[teacher-ui] Lỗi tải chi tiết đề thi:', err);
  }
  if (reqSeq !== examPreviewReqSeq) return;

  bodyEl.innerHTML = renderExamPreviewContentHtml({
    exam: ex,
    questions,
    classesMap: cachedTeacherClassesMap,
    subjectLabel: getSubjectDisplayName(ex.subjectId),
  });
  renderKaTeXSafe(bodyEl);
}

async function handleDeleteAssignmentClick(ex, delBtn) {
  if (!ex?.id) return;
  if (!canManageAssignment(ex)) {
    toastFn('Chỉ giáo viên tạo đề hoặc quản trị viên mới có quyền xóa đề thi này.', 'error');
    return;
  }
  if (delBtn?.disabled) return;

  const ok = await confirmFn({
    title: 'Xác nhận xóa đề đã giao',
    message: `Bạn có chắc muốn xóa đề "${ex.title || ex.code}" (Mã đề: ${ex.code || '—'})? Toàn bộ bài nộp của học sinh thuộc đề này cũng sẽ bị xóa. Hành động này không thể hoàn tác.`,
    okText: 'Xác nhận xóa',
    cancelText: 'Hủy',
    emphasizeCancel: true,
  });
  if (!ok) return;

  const origHtml = delBtn ? delBtn.innerHTML : '';
  if (delBtn) {
    delBtn.disabled = true;
    delBtn.textContent = 'Đang xóa...';
  }
  try {
    await deleteAssignment(ex.id);
    cachedTeacherAssignments = cachedTeacherAssignments.filter((a) => a.id !== ex.id);
    knownSubmissionCountByExamId.delete(ex.id);
    if (activeTeacherExamId === ex.id) activeTeacherExamId = null;

    syncAnalyticsExamSelect(cachedTeacherAssignments);
    renderAssignedExamsViews();

    toastFn(`Đã xóa đề "${ex.title || ex.code}" thành công.`, 'success');
    await renderTeacherLmsScreen({ scope: 'assignments' });
  } catch (err) {
    toastFn(err?.message || 'Không thể xóa đề thi lúc này.', 'error');
  } finally {
    if (delBtn && delBtn.isConnected) {
      delBtn.disabled = false;
      delBtn.innerHTML = origHtml;
    }
  }
}

function createAssignmentCardElement(ex, { highlightSelected = false } = {}) {
  const currentUser = getState('user');
  const canManage = canManageAssignment(ex, currentUser);
  const isSelected = highlightSelected && ex.id === activeTeacherExamId;
  const isClosed = ex.status === 'closed';
  const customBadge = ex.isCustomTeacherExam ? ' <span class="badge badge--warn">Đề riêng GV</span>' : '';
  const statusBadge = isClosed
    ? ' <span class="badge badge--bad">Đã đóng</span>'
    : ' <span class="badge badge--ok">Đang mở</span>';
  const hiddenScoreBadge = ex.scoreVisibility === 'after_release' && !ex.resultsReleased
    ? ' <span class="badge badge--info">🔒 Đang ẩn điểm</span>'
    : '';

  const scopeInfo = formatAssignmentScopeInfo(ex, cachedTeacherClassesMap);
  const createdStr = formatExamTimestamp(ex.createdAt);
  const deadlineStr = formatExamTimestamp(ex.deadlineAt);
  const qCount = Number(ex.questionCount) || (Array.isArray(ex.questionKeys) ? ex.questionKeys.length : 0);
  const effCount = getEffectiveAssignmentQuestionCount(ex);
  const qCountLabel = (ex.randomDrawConfig?.enabled && effCount < qCount)
    ? `Rút ${effCount}/${qCount} câu`
    : `${qCount} câu`;
  const subjLabel = getSubjectDisplayName(ex.subjectId);

  const rawSubCount = ex.submissionCount ?? ex.submittedCount;
  const knownCount = Number.isFinite(Number(rawSubCount))
    ? Number(rawSubCount)
    : (knownSubmissionCountByExamId.has(ex.id) ? knownSubmissionCountByExamId.get(ex.id) : null);

  const metaLine2Parts = [];
  if (createdStr) metaLine2Parts.push(`Tạo: ${escapeHtml(createdStr)}`);
  if (deadlineStr) metaLine2Parts.push(`Hạn nộp: ${escapeHtml(deadlineStr)}`);
  if (Number.isFinite(knownCount)) metaLine2Parts.push(`${knownCount} lượt nộp`);

  const item = document.createElement('div');
  item.className = `lms-exam-item ${isSelected ? 'is-selected' : ''}`;
  item.dataset.assignmentId = ex.id;
  item.innerHTML = `
    <div class="lms-exam-item__info">
      <strong>${escapeHtml(ex.title || ex.code)}${customBadge}${statusBadge}${hiddenScoreBadge}</strong>
      <small class="muted lms-exam-item__meta">
        Mã Đề: <strong class="lms-exam-code">${escapeHtml(ex.code || '—')}</strong>
        · ${escapeHtml(subjLabel)}
        · ${escapeHtml(qCountLabel)}
        · ${Number(ex.durationMin) === 0 ? 'Không giới hạn' : `${Number(ex.durationMin) || 45} phút`}
        · ${escapeHtml(scopeInfo.label)}
      </small>
      ${metaLine2Parts.length ? `<small class="muted lms-exam-item__meta">${metaLine2Parts.join(' · ')}</small>` : ''}
    </div>
    <div class="lms-exam-item__actions">
      <button type="button" class="btn btn--primary btn--sm btn-teach-assignment" title="Chuyển đề này thành slide trình chiếu trong Không gian giảng dạy">
        <svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>
        <span>Giảng bài</span>
      </button>
      <button type="button" class="btn btn--ghost btn--sm btn-preview-assignment" title="Xem thông tin và nội dung câu hỏi của đề">
        <svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><use href="#ic-2"/></svg>
        <span>Xem đề</span>
      </button>
      ${canManage ? `
        <button type="button" class="btn btn--ghost btn--sm btn-edit-published-exam" title="Chỉnh sửa câu hỏi, đáp án, thông số &amp; rút câu ngẫu nhiên của đề này">✏️ Sửa đề</button>
        <button type="button" class="btn btn--ghost btn--sm btn-manage-exam-scope" title="Giao thêm lớp, thu hồi khỏi lớp hoặc bật/tắt đề tự do">🏫 Giao lớp / Tự do</button>
      ` : ''}
      <button type="button" class="btn btn--ghost btn--sm btn-qr-exam" title="Chiếu mã QR &amp; link vào phòng thi">📷 QR &amp; Link</button>
      ${canManage ? `<button type="button" class="btn btn--ghost btn--sm btn-toggle-exam-status">${isClosed ? 'Mở lại đề' : 'Đóng nhận bài'}</button>` : ''}
      <button type="button" class="btn btn--ghost btn--sm btn-view-analytics">Thống kê AI</button>
      ${canManage ? `
        <button type="button" class="btn btn--ghost btn--sm btn--danger btn-delete-assignment" aria-label="Xóa đề ${escapeHtml(ex.title || ex.code)}" title="Xóa đề đã giao này">
          <svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
          <span>Xóa đề</span>
        </button>
      ` : ''}
    </div>
  `;

  item.querySelector('.btn-teach-assignment')?.addEventListener('click', () => {
    openTeachingSpaceFromExam(ex);
  });

  item.querySelector('.btn-preview-assignment')?.addEventListener('click', () => {
    openAssignmentPreviewModal(ex);
  });

  item.querySelector('.btn-edit-published-exam')?.addEventListener('click', () => {
    startEditingPublishedExam(ex);
  });

  item.querySelector('.btn-manage-exam-scope')?.addEventListener('click', () => {
    openExamScopeModal(ex);
  });

  item.querySelector('.btn-qr-exam')?.addEventListener('click', () => {
    const examUrl = `${window.location.origin}${window.location.pathname}?exam=${encodeURIComponent(ex.code)}`;
    openQrShareModal({
      title: `Mã QR vào thi: ${ex.title}`,
      code: ex.code,
      url: examUrl,
      hint: `Mã Đề 6 số: ${ex.code} · ${qCountLabel} · ${Number(ex.durationMin) === 0 ? 'Không giới hạn' : `${Number(ex.durationMin) || 45} phút`}`,
    });
  });

  const toggleBtn = /** @type {HTMLButtonElement|null} */ (item.querySelector('.btn-toggle-exam-status'));
  toggleBtn?.addEventListener('click', async () => {
    if (toggleBtn.disabled) return;
    toggleBtn.disabled = true;
    try {
      const nextStatus = isClosed ? 'open' : 'closed';
      await toggleAssignmentStatus(ex.id, nextStatus);
      toastFn(nextStatus === 'closed' ? `Đã đóng nhận bài đề "${ex.title}".` : `Đã mở lại đề "${ex.title}".`, 'info');
      await renderTeacherLmsScreen({ scope: 'assignments' });
    } catch (err) {
      toastFn(err.message || 'Không đổi được trạng thái đề.', 'error');
    } finally {
      if (toggleBtn.isConnected) toggleBtn.disabled = false;
    }
  });

  item.querySelector('.btn-view-analytics')?.addEventListener('click', () => {
    activeTeacherExamId = ex.id;
    switchAnalyticsViewMode('exam');
    activateTeacherTab('analytics');

    document.querySelector('[data-teacher-pane="analytics"]')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  });

  const delBtn = /** @type {HTMLButtonElement|null} */ (item.querySelector('.btn-delete-assignment'));
  delBtn?.addEventListener('click', () => {
    handleDeleteAssignmentClick(ex, delBtn);
  });

  return item;
}

function renderAssignedExamsViews() {
  const assignments = Array.isArray(cachedTeacherAssignments) ? cachedTeacherAssignments : [];

  const countBadge = document.getElementById('teacher-assigned-count-badge');
  if (countBadge) {
    countBadge.textContent = String(assignments.length);
    countBadge.hidden = assignments.length === 0;
  }

  // 1) Tab Đề đã giao tập trung (có lọc lớp & tìm nhanh)
  const centralContainer = document.getElementById('teacher-assigned-exams-list');
  const statusEl = document.getElementById('assigned-exams-filter-status');
  if (centralContainer) {
    const filtered = filterTeacherAssignments(assignments, {
      classFilter: assignedExamsClassFilter,
      searchQuery: assignedExamsSearch,
      classesMap: cachedTeacherClassesMap,
    });
    if (statusEl) {
      statusEl.textContent = assignments.length === 0
        ? 'Chưa có đề nào được giao.'
        : `Đang hiển thị ${filtered.length} / ${assignments.length} đề đã giao`;
    }

    if (assignments.length === 0) {
      centralContainer.innerHTML = `
        <div class="assigned-exams-empty">
          <strong>Chưa có đề thi nào được giao</strong>
          <p class="small muted">Hãy tạo đề từ bảng Ma trận hoặc đưa đề riêng lên web để quản lý tập trung tại đây.</p>
          <div class="assigned-exams-empty__actions">
            <button type="button" class="btn btn--primary btn--sm" data-jump-teacher-tab="blueprint">Tạo đề Ma trận</button>
            <button type="button" class="btn btn--ghost btn--sm" data-jump-teacher-tab="ingest">Đưa đề riêng</button>
          </div>
        </div>
      `;
      centralContainer.querySelectorAll('[data-jump-teacher-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          activateTeacherTab(/** @type {HTMLElement} */ (btn).dataset.jumpTeacherTab || 'blueprint');
        });
      });
    } else if (filtered.length === 0) {
      centralContainer.innerHTML = `
        <div class="assigned-exams-empty">
          <strong>Không có đề nào khớp bộ lọc</strong>
          <p class="small muted">Thử xóa từ khóa tìm kiếm hoặc chọn "Tất cả lớp &amp; đề tự do".</p>
          <div class="assigned-exams-empty__actions">
            <button type="button" class="btn btn--ghost btn--sm" id="btn-reset-assigned-filter">Xóa bộ lọc</button>
          </div>
        </div>
      `;
      document.getElementById('btn-reset-assigned-filter')?.addEventListener('click', () => {
        assignedExamsClassFilter = 'all';
        assignedExamsSearch = '';
        const clsEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('assigned-exams-class-filter'));
        const searchEl = /** @type {HTMLInputElement|null} */ (document.getElementById('assigned-exams-search'));
        if (clsEl) clsEl.value = 'all';
        if (searchEl) searchEl.value = '';
        persistTeacherViewPatch((t) => {
          t.assignedClassFilter = 'all';
          t.assignedSearch = '';
        });
        renderAssignedExamsViews();
      });
    } else {
      centralContainer.innerHTML = '';
      filtered.forEach((ex) => {
        centralContainer.appendChild(createAssignmentCardElement(ex, { highlightSelected: false }));
      });
    }
  }

  // 2) Danh sách nhanh dưới Tab Tạo đề Ma trận (đồng bộ cùng card chuẩn)
  const examsContainer = document.getElementById('teacher-assignments-list');
  if (examsContainer) {
    if (assignments.length === 0) {
      examsContainer.innerHTML = '<p class="muted small">Chưa có đề thi online nào. Hãy tạo đề ở khung phía trên để nhận Mã Đề 6 số.</p>';
    } else {
      examsContainer.innerHTML = '';
      if (!activeTeacherExamId) activeTeacherExamId = assignments[0].id;
      assignments.forEach((ex) => {
        examsContainer.appendChild(createAssignmentCardElement(ex, { highlightSelected: true }));
      });
    }
  }
}

async function copyTextWithToast(text, successMsg) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    toastFn(successMsg || '📋 Đã copy vào bộ nhớ tạm!', 'success');
  } catch {
    toastFn('Không copy được tự động, vui lòng thử lại.', 'warning');
  }
}

function switchAnalyticsViewMode(nextView) {
  analyticsViewMode = nextView === 'class' ? 'class' : 'exam';
  document.querySelectorAll('[data-analytics-view]').forEach((b) => {
    const active = /** @type {HTMLElement} */ (b).dataset.analyticsView === analyticsViewMode;
    b.classList.toggle('btn--primary', active);
    b.classList.toggle('btn--ghost', !active);
    b.setAttribute('aria-selected', String(active));
  });
  const examTb = document.getElementById('analytics-exam-toolbar');
  const classTb = document.getElementById('analytics-class-toolbar');
  if (examTb) examTb.hidden = analyticsViewMode !== 'exam';
  if (classTb) classTb.hidden = analyticsViewMode !== 'class';
}

function getSelectedClassIdsForForm(kind) {
  const isCustom = kind === 'custom';
  const mode = isCustom ? customScopeMode : matrixScopeMode;
  if (mode === 'free' || mode === 'private') return [];
  if (mode === 'single') {
    const sel = /** @type {HTMLSelectElement|null} */ (document.getElementById(isCustom ? 'custom-exam-class' : 'exam-class-select'));
    return sel?.value ? [sel.value] : [];
  }
  const wrap = document.getElementById(isCustom ? 'custom-exam-multi-class-wrap' : 'exam-multi-class-wrap');
  if (!wrap) return [];
  return [...wrap.querySelectorAll('input[type="checkbox"]:checked')]
    .map((el) => /** @type {HTMLInputElement} */ (el).value)
    .filter(Boolean);
}

function setScopePickerMode(kind, nextMode) {
  const isCustom = kind === 'custom';
  const mode = ['free', 'single', 'multi', 'private'].includes(nextMode) ? nextMode : 'free';
  if (isCustom) customScopeMode = mode;
  else matrixScopeMode = mode;
  const picker = document.querySelector(`[data-scope-picker="${kind}"]`);
  picker?.querySelectorAll('[data-scope-val]').forEach((btn) => {
    const active = /** @type {HTMLElement} */ (btn).dataset.scopeVal === mode;
    btn.classList.toggle('btn--primary', active);
    btn.classList.toggle('btn--ghost', !active);
  });
  const sel = document.getElementById(isCustom ? 'custom-exam-class' : 'exam-class-select');
  const multiWrap = document.getElementById(isCustom ? 'custom-exam-multi-class-wrap' : 'exam-multi-class-wrap');
  const alsoWrap = document.getElementById(isCustom ? 'custom-exam-allow-free-also-wrap' : 'exam-allow-free-also-wrap');
  const alsoChk = /** @type {HTMLInputElement|null} */ (document.getElementById(isCustom ? 'custom-exam-allow-free-also' : 'exam-allow-free-also'));
  if (sel) sel.hidden = mode !== 'single';
  if (multiWrap) multiWrap.hidden = mode !== 'multi';
  if (alsoWrap) alsoWrap.hidden = mode === 'free';
  if ((mode === 'free' || mode === 'private') && alsoChk) alsoChk.checked = false;
}

function syncPrivacyModeControls(nextMode) {
  csvPrivacyMode = nextMode === 'named' ? 'named' : 'anonymous';
  const topSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('csv-privacy-mode-select'));
  if (topSel && topSel.value !== csvPrivacyMode) topSel.value = csvPrivacyMode;
  const inlineSel = /** @type {HTMLSelectElement|null} */ (document.querySelector('[data-gb-privacy-mode]'));
  if (inlineSel && inlineSel.value !== csvPrivacyMode) inlineSel.value = csvPrivacyMode;
  const multiBtn = document.querySelector('[data-gb-action="export-khkt-multi"]');
  if (multiBtn) {
    multiBtn.textContent = `📊 Xuất CSV Đa Đề (${csvPrivacyMode === 'named' ? 'Có tên HS' : 'Ẩn danh HS01..'})`;
  }
  const gbWrap = document.getElementById('teacher-multi-exam-gradebook');
  if (gbWrap && lastMultiGradebook) {
    gbWrap.innerHTML = renderMultiExamGradebookHtml(lastMultiGradebook, { includeNames: csvPrivacyMode === 'named' });
  }
  if (analyticsViewMode === 'class' && lastClassGradebookData) {
    paintClassGradebookPanel();
  }
}

function openQrShareModal({ title, code, url, hint }) {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('qr-share-dialog'));
  const titleEl = document.getElementById('qr-share-title');
  const subEl = document.getElementById('qr-share-subtitle');
  const svgWrap = document.getElementById('qr-share-svg-wrap');
  const linkInput = /** @type {HTMLInputElement|null} */ (document.getElementById('qr-share-link-input'));
  const copyBtn = document.getElementById('btn-qr-copy-link');
  if (!dialog || !svgWrap || !linkInput) return;

  if (titleEl) titleEl.textContent = title || 'Mã QR Chia Sẻ';
  if (subEl) subEl.textContent = hint || (code ? `Mã 6 ký tự: ${code}` : '');
  svgWrap.innerHTML = generateQrSvg(url, { size: 260, margin: 3 });
  linkInput.value = url;

  if (copyBtn) {
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(url);
        toastFn('📋 Đã sao chép liên kết chia sẻ.', 'success');
      } catch {
        linkInput.select();
        document.execCommand?.('copy');
        toastFn('Đã chọn liên kết, hãy bấm Sao chép.', 'info');
      }
    };
  }
  if (!dialog.open) dialog.showModal();
}

function isCurrentUserAdmin(user = getState('user')) {
  return Boolean(
    user && (user.role === 'admin' || String(user.email || '').trim().toLowerCase() === ADMIN_EMAIL)
  );
}

function activateTeacherTab(tabKey, { persist = true, skipReload = false, restoreScroll = true } = {}) {
  let key = tabKey || 'classes';
  if (key === 'admin-teachers' && !isCurrentUserAdmin()) {
    key = 'classes';
  }
  if (persist && document.body.dataset.screen === 'teacher' && activeTeacherTabKey !== key) {
    window.dispatchEvent(new CustomEvent('thkc:capture-view-scroll'));
  }
  activeTeacherTabKey = key;
  document.querySelectorAll('[data-teacher-tab]').forEach((btn) => {
    const isMatch = /** @type {HTMLElement} */ (btn).dataset.teacherTab === key;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  });
  document.querySelectorAll('[data-teacher-pane]').forEach((pane) => {
    const isMatch = /** @type {HTMLElement} */ (pane).dataset.teacherPane === key;
    /** @type {HTMLElement} */ (pane).hidden = !isMatch;
  });
  if (persist) {
    persistTeacherViewPatch((t) => { t.tab = key; });
  }
  if (key === 'ingest') {
    const samplePre = document.getElementById('ingest-template-preview');
    if (samplePre && !samplePre.textContent?.trim()) {
      loadExamIngest().then(({ EXAM_TEMPLATE_SAMPLE }) => {
        samplePre.textContent = EXAM_TEMPLATE_SAMPLE;
      }).catch(() => {});
    }
  } else if (key === 'analytics') {
    if (!skipReload) renderTeacherLmsScreen({ scope: 'analytics' }).catch(console.warn);
  } else if (key === 'assignments') {
    renderAssignedExamsViews();
    if (!skipReload) renderTeacherLmsScreen({ scope: 'assignments' }).catch(console.warn);
  } else if (key === 'admin-teachers') {
    if (!skipReload) {
      renderAdminTeacherRequestsPane().catch(() => {});
      renderAdminAiHealthCard().catch(() => {});
      renderHarvesterAndErrataConsole().catch(() => {});
    }
  } else if (key === 'print-studio') {
    initTeacherPrintStudio({ toast: toastFn, onSendToTeaching: openTeachingSpaceFromQuestions });
  } else if (key === 'teaching') {
    loadTeachingUi()
      .then((mod) => mod.initTeachingWorkspace(getTeachingDeps()))
      .catch((err) => console.warn('[teacher-ui] Không nạp được Không gian giảng dạy:', err));
  }
  if (restoreScroll && document.body.dataset.screen === 'teacher') {
    window.dispatchEvent(new CustomEvent('thkc:restore-view-scroll', {
      detail: { viewKey: `teacher:${key}`, fallbackTop: true },
    }));
  }
}

let heavyInited = false;

/**
 * Khởi tạo 1 lần duy nhất các sự kiện chuyên sâu (Màn AI + Không gian Giáo viên + Admin).
 * @param {{toast?: Function, confirm?: Function}} helpers
 */
export function initHeavyLmsOnce({ toast, confirm } = {}) {
  if (typeof toast === 'function') toastFn = toast;
  if (typeof confirm === 'function') confirmFn = confirm;
  if (heavyInited) return;
  heavyInited = true;
  window.addEventListener('thkc:account-changed', () => {
    resetTeacherViewStateForAccount();
  });
  subscribe('subjects', (subjects, previous) => {
    if (subjects.length && !previous?.length && !document.getElementById('screen-teacher')?.hidden) {
      populateTeacherScopeSelects().catch(console.warn);
      renderAssignedExamsViews();
    }
  });

  document.getElementById('btn-refresh-teacher-requests')?.addEventListener('click', () => {
    renderAdminTeacherRequestsPane();
  });

  document.getElementById('btn-refresh-ai-health')?.addEventListener('click', () => {
    renderAdminAiHealthCard();
  });

  // 1b) Chuyển Tab chuyên biệt trong Không gian Giáo viên
  document.querySelectorAll('[data-teacher-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activateTeacherTab(/** @type {HTMLElement} */ (btn).dataset.teacherTab || 'classes');
    });
  });

  // 1c) Bộ lọc & tìm kiếm danh sách Đề đã giao tập trung
  document.getElementById('assigned-exams-class-filter')?.addEventListener('change', (e) => {
    assignedExamsClassFilter = /** @type {HTMLSelectElement} */ (e.target).value || 'all';
    persistTeacherViewPatch((t) => { t.assignedClassFilter = assignedExamsClassFilter; });
    renderAssignedExamsViews();
  });
  document.getElementById('assigned-exams-search')?.addEventListener('input', (e) => {
    assignedExamsSearch = /** @type {HTMLInputElement} */ (e.target).value || '';
    persistTeacherViewPatch((t) => { t.assignedSearch = assignedExamsSearch.slice(0, 80); });
    renderAssignedExamsViews();
  });
  document.getElementById('btn-refresh-assigned-exams')?.addEventListener('click', async (e) => {
    const btn = /** @type {HTMLButtonElement} */ (e.currentTarget);
    if (btn.disabled) return;
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = 'Đang tải...';
    try {
      await renderTeacherLmsScreen({ scope: 'assignments' });
    } catch (err) {
      toastFn(err?.message || 'Không làm mới được danh sách đề.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig || 'Làm mới';
    }
  });

  // 8) Giáo viên: Tạo lớp học mới
  document.getElementById('form-create-class')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('teacher-class-name'));
    const subjSelect = /** @type {HTMLSelectElement} */ (document.getElementById('teacher-class-subject'));
    const approvalChk = /** @type {HTMLInputElement} */ (document.getElementById('teacher-class-approval'));
    const rosterEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('teacher-class-roster-input'));
    const btn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-create-class'));
    if (btn) btn.disabled = true;
    try {
      const rosterText = rosterEl?.value?.trim() || '';
      const cls = await createClassroom({
        name: nameInput?.value || '',
        subjectId: subjSelect?.value || 'toan',
        requireApproval: approvalChk ? approvalChk.checked : false,
        rosterMap: rosterText ? parseRosterTextToMap(rosterText) : {},
      });
      if (nameInput) nameInput.value = '';
      if (rosterEl) rosterEl.value = '';
      toastFn(`✅ Đã tạo lớp "${cls.name}" — Mã lớp: ${cls.code}`, 'success');
      await renderTeacherLmsScreen();
    } catch (err) {
      toastFn(err.message || 'Lỗi tạo lớp học.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('exam-subject-select')?.addEventListener('change', () => {
    if (blueprintRows.some(r => r.track)) blueprintRows = [];
    blueprintDraftItems = [];
    renderBlueprintDraftPreview();
    populateTeacherScopeSelects().catch((err) => console.warn('[ai-ui] Lỗi nạp chuyên đề:', err));
  });

  // 8b) Mẫu nhanh Ma trận đề thi (1-Click Presets)
  document.querySelectorAll('[data-blueprint-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const presetKey = /** @type {HTMLElement} */ (btn).dataset.blueprintPreset || 'thpt_toan';
      applyBlueprintPreset(presetKey);
    });
  });

  // 8c) Thêm dòng chuyên đề mới vào bảng Ma trận
  document.getElementById('btn-add-blueprint-row')?.addEventListener('click', () => {
    blueprintRows.push(createBlueprintRow({ topicId: '', part: 1, NB: 2, TH: 2, VD: 0, VDC: 0 }));
    renderBlueprintRowsTable();
  });

  // 8d) Bấm "Sinh & Xem Trước Bộ Câu Hỏi" từ Ma trận
  document.getElementById('btn-generate-draft')?.addEventListener('click', async () => {
    await generateAndRenderBlueprintDraft();
  });

  // 8e) Đẩy bộ câu hỏi sang Teacher Studio để trộn 4 mã đề & in giấy PDF / Word A4
  document.getElementById('btn-send-draft-studio')?.addEventListener('click', async () => {
    await pushBlueprintDraftToStudio();
  });

  document.getElementById('btn-send-draft-teaching')?.addEventListener('click', async () => {
    const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('exam-subject-select'));
    const titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('exam-title-input'));
    const fallbackEl = /** @type {HTMLInputElement|null} */ (document.getElementById('blueprint-allow-fallback'));
    if (!blueprintDraftItems.length) {
      const { items } = await buildExamDraftFromBlueprint({
        subjectId: subjEl?.value || 'toan',
        rows: blueprintRows,
        allowFallback: fallbackEl ? fallbackEl.checked : true,
      });
      blueprintDraftItems = items;
      renderBlueprintDraftPreview();
      updateBlueprintSummaryUI();
    }
    if (!blueprintDraftItems.length) {
      toastFn('Chưa có câu hỏi nào trong Ma trận để chuyển sang Giảng bài.', 'warning');
      return;
    }
    await openTeachingSpaceFromQuestions({
      title: titleEl?.value?.trim() || 'Bài giảng theo Ma trận',
      subjectId: subjEl?.value || 'toan',
      questions: blueprintDraftItems.map((it) => it.question),
    });
  });

  // 9) Giáo viên: Phát hành Đề Thi Online theo Ma trận tùy chỉnh (hoặc bộ câu hỏi đã chốt)
  document.getElementById('form-create-assignment')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const titleEl = /** @type {HTMLInputElement} */ (document.getElementById('exam-title-input'));
    const subjEl = /** @type {HTMLSelectElement} */ (document.getElementById('exam-subject-select'));
    const classEl = /** @type {HTMLSelectElement} */ (document.getElementById('exam-class-select'));
    const durEl = /** @type {HTMLInputElement} */ (document.getElementById('exam-duration-input'));
    const fallbackEl = /** @type {HTMLInputElement} */ (document.getElementById('blueprint-allow-fallback'));
    const approvalEl = /** @type {HTMLInputElement} */ (document.getElementById('exam-require-approval'));
    const btn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-publish-exam'));

    const totalRequested = blueprintRows.reduce(
      (sum, r) => sum + (Number(r.NB) || 0) + (Number(r.TH) || 0) + (Number(r.VD) || 0) + (Number(r.VDC) || 0),
      0
    );
    if (totalRequested <= 0 && blueprintDraftItems.length === 0) {
      toastFn('Vui lòng nhập ít nhất 1 câu hỏi trong bảng Ma trận.', 'warning');
      return;
    }

    if (btn) btn.disabled = true;
    try {
      let finalItems = blueprintDraftItems;
      if (!finalItems.length) {
        const draft = await buildExamDraftFromBlueprint({
          subjectId: subjEl?.value || 'toan',
          rows: blueprintRows,
          allowAdjacentFallback: fallbackEl ? fallbackEl.checked : true,
        });
        finalItems = draft.items;
      }
      if (blueprintRows.some(row => row.track)) {
        const { trackOf } = await import('../roadmap/core.js');
        const items = finalItems.map(it => it.question);
        if (subjEl.value !== 'tinhoc' || items.length !== 28 || items.filter(q => q.part === 1).length !== 24 ||
            ['common','THUD'].some(track => items.filter(q => trackOf(q) === track).length !== 2)) {
          toastFn('Mẫu Tin cần đủ 24 câu trắc nghiệm, 2 câu chung và 2 câu THƯD. Hãy tạo lại bản nháp.', 'warning');
          return;
        }
      }
      const finalKeys = finalItems.map(it => it.question.key);

      const scoreVisEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('exam-score-visibility'));
      const answerVisEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('exam-answer-visibility'));
      const shuffleQEl = /** @type {HTMLInputElement|null} */ (document.getElementById('exam-force-shuffle-q'));
      const shuffleOptEl = /** @type {HTMLInputElement|null} */ (document.getElementById('exam-force-shuffle-opt'));
      const allowRetakeEl = /** @type {HTMLInputElement|null} */ (document.getElementById('exam-allow-retake'));

      const chosenClassIds = getSelectedClassIdsForForm('matrix');
      if (matrixScopeMode === 'multi' && chosenClassIds.length === 0) {
        toastFn('Vui lòng chọn ít nhất 1 lớp học ở chế độ giao nhiều lớp.', 'warning');
        return;
      }
      if (matrixScopeMode === 'single' && chosenClassIds.length === 0) {
        toastFn('Vui lòng chọn 1 lớp học hoặc chuyển sang chế độ Tự do.', 'warning');
        return;
      }

      const exam = await createOnlineAssignment({
        title: titleEl?.value || '',
        subjectId: subjEl?.value || 'toan',
        classId: chosenClassIds.length === 1 ? chosenClassIds[0] : null,
        classIds: chosenClassIds,
        allowFreeAccess: matrixScopeMode === 'free' ? true : Boolean(/** @type {HTMLInputElement|null} */ (document.getElementById('exam-allow-free-also'))?.checked),
        durationMin: (() => {
          const raw = String(durEl?.value ?? '').trim();
          const n = Number(raw);
          return raw !== '' && Number.isFinite(n) && n >= 0 ? Math.min(300, Math.floor(n)) : 90;
        })(),
        requireApproval: approvalEl ? approvalEl.checked : false,
        scoreVisibility: scoreVisEl?.value || 'immediate',
        answerVisibility: answerVisEl?.value || 'after_release',
        forceShuffleQuestions: shuffleQEl ? shuffleQEl.checked : true,
        forceShuffleOptions: shuffleOptEl ? shuffleOptEl.checked : true,
        allowRetake: allowRetakeEl ? allowRetakeEl.checked : false,
        customQuestionKeys: finalKeys,
        blueprintRows: structuredClone(blueprintRows),
      });
      if (titleEl) titleEl.value = '';
      blueprintDraftItems = [];
      renderBlueprintDraftPreview();
      toastFn(`🚀 Đã phát hành đề "${exam.title}" (${exam.questionCount} câu) — Mã Đề 6 số: ${exam.code}`, 'success');
      activeTeacherExamId = exam.id;
      await renderTeacherLmsScreen();
    } catch (err) {
      toastFn(err.message || 'Không thể phát hành đề thi.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // 9b) Bộ chọn phạm vi giao đề 3 chế độ (Tự do / 1 lớp / Nhiều lớp)
  ['matrix', 'custom'].forEach((kind) => {
    const picker = document.querySelector(`[data-scope-picker="${kind}"]`);
    picker?.addEventListener('click', (e) => {
      const btn = /** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-scope-val]');
      if (!btn) return;
      setScopePickerMode(kind, btn.dataset.scopeVal || 'free');
    });
  });

  // 10) Giáo viên: Trung tâm Xuất Dữ Liệu 4 Mẫu chuẩn Azota (CSV / Excel .xlsx)
  document.getElementById('csv-privacy-mode-select')?.addEventListener('change', (e) => {
    syncPrivacyModeControls(/** @type {HTMLSelectElement} */ (e.target).value);
  });
  const exportBtn = document.getElementById('btn-export-khkt-csv');
  const exportDialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('export-center-dialog'));
  exportBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    openExportCenterModal();
  });
  document.getElementById('export-template-picker')?.addEventListener('click', (e) => {
    const card = /** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-export-tpl]');
    if (!card) return;
    selectedExportTemplate = card.dataset.exportTpl || 'exam_scores';
    syncExportCenterModalUI();
  });
  document.getElementById('btn-confirm-export-center')?.addEventListener('click', async () => {
    await executeExportCenterAction();
  });
  document.addEventListener('click', (e) => {
    if (/** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-action="close-export-center"]')) {
      if (exportDialog?.open && typeof exportDialog.close === 'function') exportDialog.close();
      else exportDialog?.removeAttribute('open');
      document.body.classList.remove('is-locked');
    }
  });
  exportDialog?.addEventListener('click', (e) => {
    if (e.target === exportDialog) {
      if (exportDialog.open && typeof exportDialog.close === 'function') exportDialog.close();
      document.body.classList.remove('is-locked');
    }
  });
  exportDialog?.addEventListener('close', () => document.body.classList.remove('is-locked'));

  // 10b) Thanh Tra cứu nhanh 1 Học sinh toàn cục -> mở Hồ sơ 360°
  const globalStuInput = /** @type {HTMLInputElement|null} */ (document.getElementById('global-student-search-input'));
  const globalStuResults = document.getElementById('global-student-search-results');
  let globalStuTimer = null;
  globalStuInput?.addEventListener('input', () => {
    clearTimeout(globalStuTimer);
    globalStuTimer = setTimeout(() => {
      renderGlobalStudentSearchSuggestions(globalStuInput.value);
    }, 150);
  });
  globalStuInput?.addEventListener('focus', () => {
    if (globalStuInput.value.trim()) renderGlobalStudentSearchSuggestions(globalStuInput.value);
  });
  document.addEventListener('click', (e) => {
    if (!globalStuResults || globalStuResults.hidden) return;
    const t = /** @type {HTMLElement|null} */ (e.target);
    if (!t?.closest?.('.global-student-search')) {
      globalStuResults.hidden = true;
    }
  });

  // 11) Giáo viên: Bóc tách đề riêng từ văn bản Word / .docx (Offline 0 token hoặc AI chữ siêu nhẹ)
  document.getElementById('btn-parse-word-offline')?.addEventListener('click', async () => {
    const rawEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('custom-exam-raw-text'));
    const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
    const { reattachDocxImagesToQuestions, parseWordTextToQuestions } = await loadExamIngest();
    const parsed = reattachDocxImagesToQuestions(
      parseWordTextToQuestions(rawEl?.value || '', subjEl?.value || 'toan'),
      lastDocxImageMap
    );
    if (!parsed.length) {
      toastFn('Chưa nhận diện được câu hỏi. Hãy bắt đầu mỗi câu bằng "Câu 1: ..." kèm phương án A. B. C. D. hoặc Đáp án.', 'warning');
      return;
    }
    customIngestQuestions = parsed;
    renderCustomIngestPreview();
    toastFn(`⚡ Đã bóc tách nhanh ${parsed.length} câu hỏi!`, 'success');
  });

  document.getElementById('btn-append-word-offline')?.addEventListener('click', async () => {
    const rawEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('custom-exam-raw-text'));
    const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
    const { reattachDocxImagesToQuestions, parseWordTextToQuestions } = await loadExamIngest();
    const parsed = reattachDocxImagesToQuestions(
      parseWordTextToQuestions(rawEl?.value || '', subjEl?.value || 'toan'),
      lastDocxImageMap
    );
    if (!parsed.length) {
      toastFn('Chưa nhận diện được câu hỏi để nối thêm. Hãy bắt đầu mỗi câu bằng "Câu 1: ...".', 'warning');
      return;
    }
    customIngestQuestions = [...customIngestQuestions, ...parsed];
    if (rawEl) rawEl.value = '';
    await renderCustomIngestPreview();
    toastFn(`➕ Đã nối thêm ${parsed.length} câu hỏi (Tổng: ${customIngestQuestions.length} câu)!`, 'success');
  });

  document.getElementById('btn-cancel-edit-published-exam')?.addEventListener('click', () => {
    cancelEditingPublishedExam();
  });

  document.getElementById('custom-exam-random-draw-enabled')?.addEventListener('change', () => {
    syncCustomExamRandomDrawUI({ toggled: true });
  });
  ['custom-exam-draw-p1', 'custom-exam-draw-p2', 'custom-exam-draw-p3'].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener('input', () => syncCustomExamRandomDrawUI());
    el?.addEventListener('change', () => syncCustomExamRandomDrawUI());
  });

  document.getElementById('btn-parse-word-gemini')?.addEventListener('click', async () => {
    const rawEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('custom-exam-raw-text'));
    const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
    const harvestEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-allow-harvest'));
    const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-parse-word-gemini'));
    if (!rawEl?.value?.trim()) {
      toastFn('Vui lòng tải file .docx hoặc dán văn bản đề thi vào ô bên trên trước.', 'warning');
      return;
    }
    const allowClassify = harvestEl ? harvestEl.checked : true;
    if (btn) btn.disabled = true;
    toastFn('✨ AI đang bóc tách cấu trúc văn bản đề thi...', 'info');
    try {
      const { reattachDocxImagesToQuestions, parseExamTextWithGemini } = await loadExamIngest();
      const parsed = reattachDocxImagesToQuestions(
        await parseExamTextWithGemini(rawEl.value, subjEl?.value || 'toan', { classify: allowClassify }),
        lastDocxImageMap
      );
      if (!parsed.length) {
        toastFn('AI không trích xuất được câu hỏi nào từ văn bản này.', 'warning');
        return;
      }
      customIngestQuestions = parsed;
      renderCustomIngestPreview();
      toastFn(`✨ AI đã bóc tách ${parsed.length} câu hỏi chuẩn KaTeX!`, 'success');
    } catch (err) {
      toastFn(err.message || 'Lỗi gọi AI Parser.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('custom-exam-json-file')?.addEventListener('change', (e) => {
    const input = /** @type {HTMLInputElement} */ (e.target);
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(String(reader.result || '[]'));
        const { importExamJsonPayload } = await loadExamIngest();
        const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
        const titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-title'));
        const imported = importExamJsonPayload(data, { subjectId: subjEl?.value || 'toan' });
        customIngestQuestions = imported.questions;
        customIngestSelectedIndices.clear();
        if (titleEl && !titleEl.value.trim() && imported.title) titleEl.value = imported.title;
        if (subjEl && imported.subjectId && [...subjEl.options].some((o) => o.value === imported.subjectId)) {
          subjEl.value = imported.subjectId;
        }
        await renderCustomIngestPreview();
        const grpNote = imported.detectedGroups > 0 ? ` · ${imported.detectedGroups} nhóm dữ kiện chung` : '';
        toastFn(`📤 Đã nạp ${imported.questions.length} câu hỏi${grpNote} từ ${file.name}.`, 'success');
      } catch (err) {
        toastFn(err.message || 'File JSON không hợp lệ.', 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
    input.value = '';
  });

  document.getElementById('btn-export-custom-exam-json')?.addEventListener('click', async () => {
    if (!customIngestQuestions.length) {
      toastFn('Chưa có câu hỏi nào để xuất JSON. Hãy bóc tách hoặc nhập đề trước.', 'warning');
      return;
    }
    try {
      const { buildExamJsonExportPayload } = await loadExamIngest();
      const titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-title'));
      const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
      const payload = buildExamJsonExportPayload({
        title: titleEl?.value?.trim() || 'De-thi-ONTAP',
        subjectId: subjEl?.value || 'toan',
        questions: customIngestQuestions,
      });
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = (payload.title || 'de-thi').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'de-thi';
      a.href = url;
      a.download = `${safeName}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      const grpCount = Object.keys(payload.stimuli || {}).length;
      toastFn(`📥 Đã xuất JSON (${payload.questions.length} câu${grpCount ? ` · ${grpCount} nhóm dữ kiện chung` : ''})!`, 'success');
    } catch (err) {
      toastFn(err?.message || 'Không thể xuất tệp JSON.', 'error');
    }
  });

  document.getElementById('btn-audit-custom-exam-rubric')?.addEventListener('click', async () => {
    await handleAuditCustomExamWithRubric();
  });

  document.getElementById('btn-custom-exam-teaching')?.addEventListener('click', async () => {
    const titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-title'));
    const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
    if (!customIngestQuestions.length) {
      toastFn('Vui lòng bóc tách hoặc tải đề riêng có câu hỏi trước khi bấm Giảng bài.', 'warning');
      return;
    }
    await openTeachingSpaceFromQuestions({
      title: titleEl?.value?.trim() || 'Bài giảng từ Đề riêng GV',
      subjectId: subjEl?.value || 'toan',
      questions: customIngestQuestions,
    });
  });

  document.getElementById('btn-save-publish-custom-exam')?.addEventListener('click', async () => {
    await handleSaveAndPublishCustomExam();
  });

  // 11b) Khối gợi ý mẫu đề 3 dạng & Prompt Gemini sao chép nhanh (lazy-load exam-ingest)
  const copyTextSafe = async (txt, msg) => {
    try {
      await navigator.clipboard.writeText(txt);
      toastFn(msg, 'success');
    } catch {
      toastFn('Trình duyệt chặn copy tự động — hãy bôi đen sao chép thủ công.', 'warning');
    }
  };

  document.getElementById('btn-copy-exam-template')?.addEventListener('click', async () => {
    const { EXAM_TEMPLATE_SAMPLE } = await loadExamIngest();
    copyTextSafe(EXAM_TEMPLATE_SAMPLE, '📋 Đã sao chép mẫu đề 3 dạng chuẩn!');
  });
  document.getElementById('btn-fill-exam-template')?.addEventListener('click', async () => {
    const rawEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('custom-exam-raw-text'));
    if (rawEl) {
      const { EXAM_TEMPLATE_SAMPLE } = await loadExamIngest();
      rawEl.value = EXAM_TEMPLATE_SAMPLE;
      rawEl.focus();
      toastFn('⚡ Đã điền mẫu đề vào ô nhập — bấm "Bóc Tách Nhanh" để xem thử.', 'info');
    }
  });
  document.getElementById('btn-copy-gemini-prompt')?.addEventListener('click', async () => {
    const { GEMINI_EXAM_PROMPT } = await loadExamIngest();
    copyTextSafe(GEMINI_EXAM_PROMPT, '✨ Đã sao chép Prompt gợi ý Gemini! Dán vào Gemini kèm ảnh/file đề thi của bạn.');
  });

  // 11c) Đọc trực tiếp file Word (.docx) bằng giải mã XML trên trình duyệt (0 token ảnh, tự chuyển OMML->LaTeX & rút ảnh)
  document.getElementById('custom-exam-docx-file')?.addEventListener('change', async (e) => {
    const input = /** @type {HTMLInputElement} */ (e.target);
    const file = input.files?.[0];
    if (!file) return;
    const rawEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('custom-exam-raw-text'));
    const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
    toastFn(`📄 Đang giải mã công thức & ảnh từ ${file.name} (0 token)...`, 'info');
    try {
      const { extractStructuredDocxFile, reattachDocxImagesToQuestions, parseWordTextToQuestions } = await loadExamIngest();
      const { text, imageMap, imageCount, mathCount, hasMathType } = await extractStructuredDocxFile(file);
      if (!text) throw new Error('Không tìm thấy văn bản trong file .docx này.');
      lastDocxImageMap = imageMap || {};
      if (rawEl) rawEl.value = text;

      if (hasMathType) {
        toastFn('⚠️ File có công thức MathType cũ: trong Word hãy bấm MathType → Toggle TeX rồi lưu và tải lại để giữ 100% công thức!', 'warning');
      }

      const parsed = reattachDocxImagesToQuestions(
        parseWordTextToQuestions(text, subjEl?.value || 'toan'),
        lastDocxImageMap
      );
      if (parsed.length) {
        customIngestQuestions = parsed;
        renderCustomIngestPreview();
        toastFn(`📄 Đã đọc ${file.name}: ${parsed.length} câu · ${mathCount} công thức · ${imageCount} ảnh!`, 'success');
      } else {
        toastFn(`📄 Đã rút văn bản (${mathCount} công thức, ${imageCount} ảnh). Hãy bấm "Bóc Tách Bằng AI" nếu đề có bố cục phức tạp.`, 'info');
      }
    } catch (err) {
      toastFn(err.message || 'Không đọc được file Word (.docx).', 'error');
    } finally {
      input.value = '';
    }
  });

  // 11d) Trình soạn/sửa trực quan từng câu hỏi (Visual Question Editor) + Sửa dữ kiện chung
  document.getElementById('btn-add-manual-question')?.addEventListener('click', () => {
    openQuestionEditor(-1);
  });
  initQuestionEditorEvents();
  initStimulusEditorEvents();

  // 11e) Thanh chuyển 2 góc nhìn (Theo Đề thi / Theo Lớp học), chọn đề, lọc & sắp xếp trên Tab Thống kê
  document.querySelectorAll('[data-analytics-view]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextView = /** @type {HTMLElement} */ (btn).dataset.analyticsView === 'class' ? 'class' : 'exam';
      if (analyticsViewMode === nextView) return;
      analyticsViewMode = nextView;
      persistTeacherViewPatch((t) => { t.analyticsViewMode = analyticsViewMode; });
      document.querySelectorAll('[data-analytics-view]').forEach((b) => {
        const active = /** @type {HTMLElement} */ (b).dataset.analyticsView === analyticsViewMode;
        b.classList.toggle('btn--primary', active);
        b.classList.toggle('btn--ghost', !active);
        b.setAttribute('aria-selected', String(active));
      });
      const examTb = document.getElementById('analytics-exam-toolbar');
      const classTb = document.getElementById('analytics-class-toolbar');
      if (examTb) examTb.hidden = analyticsViewMode !== 'exam';
      if (classTb) classTb.hidden = analyticsViewMode !== 'class';
      if (analyticsViewMode === 'class') {
        await renderTeacherClassGradebookView();
      } else {
        const exam = cachedTeacherAssignments.find((a) => a.id === activeTeacherExamId) || cachedTeacherAssignments[0] || null;
        await renderTeacherExamAnalytics(exam);
      }
    });
  });

  document.getElementById('analytics-exam-select')?.addEventListener('change', async (e) => {
    const sel = /** @type {HTMLSelectElement} */ (e.target);
    activeTeacherExamId = sel.value || null;
    analyticsClassFilter = 'all';
    persistTeacherViewPatch((t) => {
      t.analyticsExamId = activeTeacherExamId;
      t.analyticsClassFilter = 'all';
    });
    const exam = cachedTeacherAssignments.find((a) => a.id === activeTeacherExamId) || null;
    await renderTeacherExamAnalytics(exam);
  });
  document.getElementById('analytics-class-filter-select')?.addEventListener('change', (e) => {
    analyticsClassFilter = /** @type {HTMLSelectElement} */ (e.target).value || 'all';
    persistTeacherViewPatch((t) => { t.analyticsClassFilter = analyticsClassFilter; });
    rerenderAnalyticsExamCurrentView();
  });
  document.getElementById('analytics-score-mode-select')?.addEventListener('change', (e) => {
    analyticsScoreMode = /** @type {HTMLSelectElement} */ (e.target).value || 'latest';
    persistTeacherViewPatch((t) => { t.analyticsScoreMode = analyticsScoreMode; });
    rerenderAnalyticsExamCurrentView();
  });
  document.getElementById('analytics-gradebook-class-select')?.addEventListener('change', async (e) => {
    activeGradebookClassId = /** @type {HTMLSelectElement} */ (e.target).value || null;
    selectedGradebookExamIds = [];
    persistTeacherViewPatch((t) => { t.analyticsGradebookClassId = activeGradebookClassId; });
    await renderTeacherClassGradebookView();
  });
  document.getElementById('analytics-class-score-mode-select')?.addEventListener('change', async (e) => {
    analyticsClassScoreMode = /** @type {HTMLSelectElement} */ (e.target).value || 'first';
    persistTeacherViewPatch((t) => { t.analyticsClassScoreMode = analyticsClassScoreMode; });
    await renderTeacherClassGradebookView();
  });
  let analyticsSearchTimer = null;
  ['analytics-search-input', 'analytics-filter-select', 'analytics-sort-select'].forEach((id) => {
    const el = document.getElementById(id);
    if (id === 'analytics-search-input') {
      el?.addEventListener('input', () => {
        clearTimeout(analyticsSearchTimer);
        analyticsSearchTimer = setTimeout(() => {
          persistTeacherViewPatch((t) => {
            t.analyticsSearch = (/** @type {HTMLInputElement} */ (el).value || '').slice(0, 80);
          });
          rerenderAnalyticsTableOnly();
        }, 200);
      });
    } else {
      el?.addEventListener('change', () => {
        persistTeacherViewPatch((t) => {
          const val = /** @type {HTMLSelectElement} */ (el).value || '';
          if (id === 'analytics-filter-select') t.analyticsFilter = val || 'all';
          if (id === 'analytics-sort-select') t.analyticsSort = val || 'score_desc';
        });
        rerenderAnalyticsTableOnly();
      });
    }
  });

  // Đóng popup chi tiết học sinh
  const detailDialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('student-detail-dialog'));
  document.addEventListener('click', (e) => {
    if (/** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-action="close-student-detail"]')) {
      if (detailDialog?.open && typeof detailDialog.close === 'function') detailDialog.close();
      else detailDialog?.removeAttribute('open');
      document.body.classList.remove('is-locked');
    }
  });
  detailDialog?.addEventListener('click', (e) => {
    if (e.target === detailDialog) {
      if (detailDialog.open && typeof detailDialog.close === 'function') detailDialog.close();
      document.body.classList.remove('is-locked');
    }
  });
  detailDialog?.addEventListener('close', () => document.body.classList.remove('is-locked'));

  // Đóng popup xem nội dung đề đã giao
  const examPreviewDialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('teacher-exam-preview-dialog'));
  document.addEventListener('click', (e) => {
    if (/** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-action="close-exam-preview"]')) {
      if (examPreviewDialog?.open && typeof examPreviewDialog.close === 'function') examPreviewDialog.close();
      else examPreviewDialog?.removeAttribute('open');
      document.body.classList.remove('is-locked');
    }
  });
  examPreviewDialog?.addEventListener('click', (e) => {
    if (e.target === examPreviewDialog) {
      if (examPreviewDialog.open && typeof examPreviewDialog.close === 'function') examPreviewDialog.close();
      document.body.classList.remove('is-locked');
    }
  });
  examPreviewDialog?.addEventListener('close', () => document.body.classList.remove('is-locked'));

  // Đóng & thao tác popup Giao lớp / Thu hồi / Đề tự do
  const scopeDialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('exam-scope-dialog'));
  const closeExamScopeDialog = () => {
    if (scopeDialog?.open && typeof scopeDialog.close === 'function') scopeDialog.close();
    else scopeDialog?.removeAttribute('open');
    document.body.classList.remove('is-locked');
    activeScopeModalExam = null;
  };
  document.addEventListener('click', (e) => {
    if (/** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-action="close-exam-scope"]')) {
      closeExamScopeDialog();
    }
  });
  scopeDialog?.addEventListener('click', (e) => {
    if (e.target === scopeDialog) closeExamScopeDialog();
  });
  scopeDialog?.addEventListener('close', () => {
    document.body.classList.remove('is-locked');
    activeScopeModalExam = null;
  });
  document.getElementById('btn-exam-scope-select-all')?.addEventListener('click', () => {
    document.querySelectorAll('#exam-scope-classes-list input[type="checkbox"]').forEach((cb) => {
      /** @type {HTMLInputElement} */ (cb).checked = true;
    });
    updateExamScopeLiveHint();
  });
  document.getElementById('btn-exam-scope-clear-all')?.addEventListener('click', () => {
    document.querySelectorAll('#exam-scope-classes-list input[type="checkbox"]').forEach((cb) => {
      /** @type {HTMLInputElement} */ (cb).checked = false;
    });
    updateExamScopeLiveHint();
  });
  document.getElementById('exam-scope-allow-free')?.addEventListener('change', () => {
    updateExamScopeLiveHint();
  });
  document.getElementById('exam-scope-classes-list')?.addEventListener('change', () => {
    updateExamScopeLiveHint();
  });
  document.getElementById('btn-save-exam-scope')?.addEventListener('click', async () => {
    if (!activeScopeModalExam) return;
    const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-save-exam-scope'));
    const checkedIds = [...document.querySelectorAll('#exam-scope-classes-list input[type="checkbox"]:checked')]
      .map((el) => /** @type {HTMLInputElement} */ (el).value)
      .filter(Boolean);
    const allowFreeAccess = Boolean(/** @type {HTMLInputElement|null} */ (document.getElementById('exam-scope-allow-free'))?.checked);
    if (btn) btn.disabled = true;
    try {
      const updated = await updateAssignmentDistribution(activeScopeModalExam.id, {
        classIds: checkedIds,
        allowFreeAccess,
      });
      const idx = cachedTeacherAssignments.findIndex((a) => a.id === updated.id);
      if (idx >= 0) cachedTeacherAssignments[idx] = { ...cachedTeacherAssignments[idx], ...updated };
      closeExamScopeDialog();
      renderAssignedExamsViews();
      toastFn(`✅ Đã cập nhật chế độ giao đề "${updated.title || updated.code}"!`, 'success');
      await renderTeacherLmsScreen({ scope: 'assignments' });
    } catch (err) {
      toastFn(err?.message || 'Không thể cập nhật chế độ giao đề.', 'error');
    } finally {
      if (btn && btn.isConnected) btn.disabled = false;
    }
  });

  // 12) Xuất gói Lớp phủ Delta-Sync (`export-overlay.json`) về máy để gộp vào Git định kỳ
  document.getElementById('btn-export-overlay-json')?.addEventListener('click', async () => {
    try {
      const snapshot = await exportAllOverlaysSnapshot();
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `export-overlay-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toastFn('📥 Đã xuất file export-overlay.json thành công!', 'success');
    } catch (err) {
      toastFn(err.message || 'Không xuất được gói đồng bộ.', 'error');
    }
  });

  // 13) Chuyển tab con trong panel Duyệt Admin (Ứng viên / Báo lỗi / Hàng đợi GeoGebra)
  const modTabsWrap = document.getElementById('admin-mod-tabs');
  modTabsWrap?.addEventListener('click', (e) => {
    const btn = /** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-mod-tab]');
    if (!btn) return;
    const activeTab = btn.getAttribute('data-mod-tab') || 'candidates';
    modTabsWrap.querySelectorAll('[data-mod-tab]').forEach((el) => {
      const isAct = el.getAttribute('data-mod-tab') === activeTab;
      el.classList.toggle('btn--primary', isAct);
      el.classList.toggle('btn--ghost', !isAct);
      el.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
    document.querySelectorAll('#admin-moderation-panel [data-mod-pane]').forEach((pane) => {
      /** @type {HTMLElement} */ (pane).hidden = pane.getAttribute('data-mod-pane') !== activeTab;
    });
  });

  document.getElementById('btn-copy-ggb-prompt')?.addEventListener('click', async () => {
    if (!latestGeoGebraQueueItems.length) {
      toastFn('Hàng đợi GeoGebra đang trống.', 'info');
      return;
    }
    const promptText = buildGeoGebraPromptFromQueue(latestGeoGebraQueueItems);
    try {
      await navigator.clipboard.writeText(promptText);
      toastFn(`📋 Đã copy Prompt cho ${latestGeoGebraQueueItems.length} câu! Dán vào Antigravity hoặc Gemini Web để dựng .ggb.`, 'success');
    } catch {
      toastFn('Trình duyệt chặn copy tự động — hãy dùng nút Xuất JSON hàng đợi.', 'warning');
    }
  });

  document.getElementById('btn-export-ggb-queue')?.addEventListener('click', () => {
    if (!latestGeoGebraQueueItems.length) {
      toastFn('Hàng đợi GeoGebra đang trống.', 'info');
      return;
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      total: latestGeoGebraQueueItems.length,
      items: latestGeoGebraQueueItems.map((c) => ({
        candidateId: c.id,
        examId: c.examId || '',
        examTitle: c.examTitle || '',
        topicId: c.topicId || '',
        levelId: c.levelId || '',
        mode: c.questionData?.geogebraMode === '3d' ? '3d' : '2d',
        question: c.questionData?.question || '',
        explanation: c.questionData?.explanation || '',
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `geogebra-queue-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toastFn(`⬇ Đã xuất ${latestGeoGebraQueueItems.length} câu trong hàng đợi GeoGebra!`, 'success');
  });
}
function renderKaTeXSafe(el) {
  if (!el || typeof window.renderMathInElement !== 'function') return;
  try {
    window.renderMathInElement(el, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
      ],
      throwOnError: false,
      strict: false,
    });
  } catch { /* ignore */ }
}

/* --------------------------------------------------------------------------
   MÀN HÌNH 6: TRUNG TÂM QUẢN LÝ LỚP, KIỂM DUYỆT & RA ĐỀ ONLINE CHO GIÁO VIÊN
   -------------------------------------------------------------------------- */

let lastAnalyzedReport = null;
let lastAnalyzedSubmissions = [];
let lastAnalyzedExam = null;
let lastDocxImageMap = {};
let cachedTeacherAssignments = [];
let cachedTeacherTopics = [];
let blueprintRowSeq = 1;
let blueprintRows = [];
let blueprintDraftItems = [];

const STUDIO_HANDOFF_STORAGE_KEY = 'thkc_studio_blueprint_handoff';

function createBlueprintRow({ topicId = '', part = 1, NB = 0, TH = 0, VD = 0, VDC = 0 } = {}) {
  blueprintRowSeq += 1;
  return {
    rowId: `bpr_${blueprintRowSeq}`,
    topicId: String(topicId || ''),
    part: Number(part) === 2 ? 2 : Number(part) === 3 ? 3 : 1,
    NB: Math.max(0, Number(NB) || 0),
    TH: Math.max(0, Number(TH) || 0),
    VD: Math.max(0, Number(VD) || 0),
    VDC: Math.max(0, Number(VDC) || 0),
  };
}

function ensureDefaultBlueprintRows() {
  if (blueprintRows.length > 0) return;
  blueprintRows = [
    createBlueprintRow({ topicId: '', part: 1, NB: 5, TH: 4, VD: 3, VDC: 0 }),
    createBlueprintRow({ topicId: '', part: 2, NB: 0, TH: 2, VD: 2, VDC: 0 }),
    createBlueprintRow({ topicId: '', part: 3, NB: 0, TH: 1, VD: 3, VDC: 2 }),
  ];
}

function applyBlueprintPreset(presetKey) {
  const durEl = /** @type {HTMLInputElement|null} */ (document.getElementById('exam-duration-input'));
  const t0 = cachedTeacherTopics[0]?.id || '';
  const t1 = cachedTeacherTopics[1]?.id || t0;
  const t2 = cachedTeacherTopics[2]?.id || '';

  if (presetKey === 'thpt_tin') {
    const select = document.getElementById('exam-subject-select');
    if (select.value !== 'tinhoc') {
      select.value = 'tinhoc';
      select.dispatchEvent(new Event('change'));
    }
    blueprintDraftItems = [];
    if (durEl) durEl.value = '50';
    blueprintRows = [
      createBlueprintRow({ topicId: '', part: 1, NB: 10, TH: 8, VD: 6, VDC: 0 }),
      ...['common', 'THUD'].map(track => ({
        ...createBlueprintRow({ topicId: '', part: 2, NB: 0, TH: 1, VD: 1, VDC: 0 }), track,
      })),
    ];
  } else if (presetKey === 'thpt_khtn') {
    if (durEl) durEl.value = '50';
    blueprintRows = [
      createBlueprintRow({ topicId: t0, part: 1, NB: 4, TH: 3, VD: 2, VDC: 0 }),
      createBlueprintRow({ topicId: t1, part: 1, NB: 4, TH: 3, VD: 2, VDC: 0 }),
      createBlueprintRow({ topicId: '', part: 2, NB: 0, TH: 2, VD: 2, VDC: 0 }),
      createBlueprintRow({ topicId: '', part: 3, NB: 0, TH: 2, VD: 2, VDC: 2 }),
    ];
  } else if (presetKey === 'kt_45p') {
    if (durEl) durEl.value = '45';
    blueprintRows = [
      createBlueprintRow({ topicId: t0, part: 1, NB: 5, TH: 4, VD: 3, VDC: 0 }),
      createBlueprintRow({ topicId: t0, part: 2, NB: 0, TH: 1, VD: 1, VDC: 0 }),
      createBlueprintRow({ topicId: t1, part: 3, NB: 0, TH: 1, VD: 2, VDC: 1 }),
    ];
  } else if (presetKey === 'kt_15p') {
    if (durEl) durEl.value = '15';
    blueprintRows = [
      createBlueprintRow({ topicId: t0, part: 1, NB: 4, TH: 3, VD: 1, VDC: 0 }),
      createBlueprintRow({ topicId: t0, part: 2, NB: 0, TH: 1, VD: 0, VDC: 0 }),
      createBlueprintRow({ topicId: t0, part: 3, NB: 0, TH: 0, VD: 1, VDC: 0 }),
    ];
  } else {
    // Mặc định: Chuẩn THPT Toán 2025 (12 câu Phần I - 4 câu Phần II - 6 câu Phần III · 90 phút)
    if (durEl) durEl.value = '90';
    blueprintRows = [
      createBlueprintRow({ topicId: t0, part: 1, NB: 3, TH: 2, VD: 1, VDC: 0 }),
      createBlueprintRow({ topicId: t1, part: 1, NB: 3, TH: 2, VD: 1, VDC: 0 }),
      createBlueprintRow({ topicId: t2, part: 2, NB: 0, TH: 2, VD: 2, VDC: 0 }),
      createBlueprintRow({ topicId: '', part: 3, NB: 0, TH: 1, VD: 3, VDC: 2 }),
    ];
  }

  blueprintDraftItems = blueprintDraftItems.filter((it) => it.pinned);
  renderBlueprintRowsTable();
  renderBlueprintDraftPreview();
  toastFn('✓ Đã nạp mẫu Ma trận đề thi. Bạn có thể chỉnh lại chuyên đề hoặc số câu từng ô.', 'info');
}

/**
 * Dựng danh sách Môn học & Chuyên đề cho Trình dựng Ma trận đề thi.
 */
async function populateTeacherScopeSelects() {
  const subjects = getState('subjects') || [];
  const subjOptions = subjects
    .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.icon)} ${escapeHtml(s.name)}</option>`)
    .join('');

  const classSubj = /** @type {HTMLSelectElement|null} */ (document.getElementById('teacher-class-subject'));
  const examSubj = /** @type {HTMLSelectElement|null} */ (document.getElementById('exam-subject-select'));
  const customSubj = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
  [classSubj, examSubj, customSubj].forEach((el) => {
    if (!el) return;
    const prev = el.value;
    el.innerHTML = subjOptions;
    if (prev && subjects.some((s) => s.id === prev)) el.value = prev;
  });

  const activeSubjId = examSubj?.value || 'toan';
  cachedTeacherTopics = await loadTopics(activeSubjId);

  // Nếu đổi môn mà các dòng cũ đang trỏ tới mã chuyên đề của môn trước -> chuyển về "Tất cả chuyên đề"
  const validTopicIds = new Set(cachedTeacherTopics.map((t) => t.id));
  blueprintRows.forEach((r) => {
    if (r.topicId && !validTopicIds.has(r.topicId)) r.topicId = '';
  });

  ensureDefaultBlueprintRows();
  await renderBlueprintRowsTable();
}

async function renderBlueprintRowsTable() {
  const tbody = document.getElementById('blueprint-rows-body');
  if (!tbody) return;

  const examSubj = /** @type {HTMLSelectElement|null} */ (document.getElementById('exam-subject-select'));
  const subjId = examSubj?.value || 'toan';

  const topicOptsHtml = '<option value="">Tất cả chuyên đề</option>' +
    cachedTeacherTopics
      .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)} (${t.total})</option>`)
      .join('');

  tbody.innerHTML = '';

  for (let idx = 0; idx < blueprintRows.length; idx += 1) {
    const row = blueprintRows[idx];
    const tr = document.createElement('tr');
    tr.dataset.rowId = row.rowId;
    tr.innerHTML = `
      <td>
        <select data-bp-field="topicId" aria-label="Chuyên đề dòng ${idx + 1}">
          ${topicOptsHtml}
        </select>
      </td>
      <td>
        ${row.track === 'common' ? 'Phần chung' : row.track === 'THUD' ? 'THƯD' : ''}
        <select ${row.track ? 'disabled' : ''} data-bp-field="part" aria-label="Phần thi dòng ${idx + 1}">
          <option value="1">Phần I · MCQ</option>
          <option value="2">Phần II · Đ/S</option>
          <option value="3">Phần III · Ngắn</option>
        </select>
      </td>
      <td><input type="number" min="0" max="40" data-bp-field="NB" value="${row.NB}" /></td>
      <td><input type="number" min="0" max="40" data-bp-field="TH" value="${row.TH}" /></td>
      <td><input type="number" min="0" max="40" data-bp-field="VD" value="${row.VD}" /></td>
      <td><input type="number" min="0" max="40" data-bp-field="VDC" value="${row.VDC}" /></td>
      <td class="blueprint-inv-cell" data-bp-inv>...</td>
      <td>
        <button type="button" class="btn btn--ghost btn--sm" data-bp-remove title="Xóa dòng này" ${blueprintRows.length <= 1 ? 'disabled' : ''}>✕</button>
      </td>
    `;

    const topicSelect = /** @type {HTMLSelectElement} */ (tr.querySelector('[data-bp-field="topicId"]'));
    const partSelect = /** @type {HTMLSelectElement} */ (tr.querySelector('[data-bp-field="part"]'));
    topicSelect.value = row.topicId || '';
    partSelect.value = String(row.part || 1);

    tr.querySelectorAll('[data-bp-field]').forEach((inputEl) => {
      inputEl.addEventListener('change', () => {
        const field = /** @type {HTMLElement} */ (inputEl).dataset.bpField;
        if (field === 'topicId') {
          row.topicId = /** @type {HTMLSelectElement} */ (inputEl).value;
        } else if (field === 'part') {
          row.part = Number(/** @type {HTMLSelectElement} */ (inputEl).value) || 1;
        } else if (field) {
          row[field] = Math.max(0, Math.floor(Number(/** @type {HTMLInputElement} */ (inputEl).value) || 0));
          /** @type {HTMLInputElement} */ (inputEl).value = String(row[field]);
        }
        updateSingleRowInventoryUI(subjId, row, tr);
        updateBlueprintSummaryUI();
      });
    });

    tr.querySelector('[data-bp-remove]')?.addEventListener('click', () => {
      if (blueprintRows.length <= 1) return;
      blueprintRows = blueprintRows.filter((r) => r.rowId !== row.rowId);
      renderBlueprintRowsTable();
    });

    tbody.appendChild(tr);
    updateSingleRowInventoryUI(subjId, row, tr);
  }

  updateBlueprintSummaryUI();
}

async function updateSingleRowInventoryUI(subjId, row, tr) {
  const invCell = tr.querySelector('[data-bp-inv]');
  if (!invCell) return;

  const levels = ['NB', 'TH', 'VD', 'VDC'];
  const counts = await Promise.all(
    levels.map((lv) => getBlueprintInventory(subjId, { topicId: row.topicId || null, levelId: lv, part: row.part }))
  );

  let shortage = 0;
  levels.forEach((lv, idx) => {
    const req = Number(row[lv]) || 0;
    const avail = counts[idx] || 0;
    const inp = tr.querySelector(`[data-bp-field="${lv}"]`);
    if (inp) {
      inp.classList.toggle('is-shortage', req > avail);
      inp.title = `Tồn kho ${lv}: ${avail} câu`;
    }
    if (req > avail) shortage += (req - avail);
  });

  const totalAvail = counts.reduce((a, b) => a + b, 0);
  if (shortage > 0) {
    invCell.className = 'blueprint-inv-cell is-warn';
    invCell.textContent = `Thiếu ${shortage} (kho ${counts.join('/')})`;
  } else {
    invCell.className = 'blueprint-inv-cell is-ok';
    invCell.textContent = `Đủ (${totalAvail} câu)`;
  }
}

function updateBlueprintSummaryUI() {
  const bar = document.getElementById('blueprint-summary-bar');
  if (!bar) return;

  const byPart = { 1: 0, 2: 0, 3: 0 };
  const byLv = { NB: 0, TH: 0, VD: 0, VDC: 0 };

  blueprintRows.forEach((r) => {
    const rowSum = (Number(r.NB) || 0) + (Number(r.TH) || 0) + (Number(r.VD) || 0) + (Number(r.VDC) || 0);
    byPart[r.part] = (byPart[r.part] || 0) + rowSum;
    byLv.NB += Number(r.NB) || 0;
    byLv.TH += Number(r.TH) || 0;
    byLv.VD += Number(r.VD) || 0;
    byLv.VDC += Number(r.VDC) || 0;
  });

  const total = byPart[1] + byPart[2] + byPart[3];
  // Điểm tham chiếu chuẩn cấu trúc mới Bộ GD&ĐT (P1 = 0.25đ/câu, P2 = 1.0đ/câu 4 ý, P3 = 0.5đ/câu cho Toán)
  const estPoints = Math.round((byPart[1] * 0.25 + byPart[2] * 1.0 + byPart[3] * 0.5) * 100) / 100;
  const pct = (n) => (total > 0 ? Math.round((n / total) * 100) : 0);

  const lockedNote = blueprintDraftItems.length > 0
    ? ` · <strong>Đã chốt bản nháp ${blueprintDraftItems.length} câu</strong> (${blueprintDraftItems.filter((i) => i.pinned).length} câu ghim)`
    : '';

  bar.innerHTML = `
    <strong>Tổng cấu trúc: ${total} câu</strong> (Phần I: ${byPart[1]} · Phần II: ${byPart[2]} · Phần III: ${byPart[3]} · Thang chuẩn tham chiếu ~${estPoints}đ)${lockedNote}<br/>
    <span class="muted">Tỉ lệ nhận thức: NB ${byLv.NB} (${pct(byLv.NB)}%) · TH ${byLv.TH} (${pct(byLv.TH)}%) · VD ${byLv.VD} (${pct(byLv.VD)}%) · VDC ${byLv.VDC} (${pct(byLv.VDC)}%)</span>
  `;
}

async function generateAndRenderBlueprintDraft() {
  const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('exam-subject-select'));
  const fallbackEl = /** @type {HTMLInputElement|null} */ (document.getElementById('blueprint-allow-fallback'));
  const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-generate-draft'));

  const pinnedOnly = blueprintDraftItems.filter((it) => it.pinned);
  if (btn) btn.disabled = true;
  try {
    const { items, warnings } = await buildExamDraftFromBlueprint({
      subjectId: subjEl?.value || 'toan',
      rows: blueprintRows,
      allowAdjacentFallback: fallbackEl ? fallbackEl.checked : true,
      pinnedItems: pinnedOnly,
    });
    blueprintDraftItems = items;
    renderBlueprintDraftPreview(warnings);
    updateBlueprintSummaryUI();
    if (!items.length) {
      toastFn(warnings[0] || 'Kho hiện chưa có câu hỏi phù hợp cho cấu trúc này (0 câu).', 'warning');
    } else {
      toastFn(`🎲 Đã rút trích ${items.length} câu theo Ma trận. Bạn có thể bấm Đổi câu lẻ hoặc Ghim câu ưng ý!`, 'success');
    }
  } catch (err) {
    toastFn(err.message || 'Không thể sinh bản nháp đề thi.', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function renderBlueprintDraftPreview(warnings = []) {
  const box = document.getElementById('blueprint-draft-preview');
  if (!box) return;

  if (!blueprintDraftItems.length) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }

  box.hidden = false;
  box.innerHTML = '';

  if (warnings.length > 0) {
    const warnEl = document.createElement('div');
    warnEl.className = 'small';
    warnEl.style.color = 'var(--c-warning, #f59e0b)';
    warnEl.textContent = `⚠️ ${warnings.join(' ')}`;
    box.appendChild(warnEl);
  }

  const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('exam-subject-select'));
  const fallbackEl = /** @type {HTMLInputElement|null} */ (document.getElementById('blueprint-allow-fallback'));
  const subjId = subjEl?.value || 'toan';

  blueprintDraftItems.forEach((item, idx) => {
    const q = item.question;
    const card = document.createElement('div');
    card.className = `blueprint-draft-item${item.pinned ? ' is-pinned' : ''}`;

    const head = document.createElement('div');
    head.className = 'blueprint-draft-item__head';

    const meta = document.createElement('div');
    const badgeText = `Câu ${idx + 1} · P${q.part} · ${q.topicId || 'CHUNG'}-${q.levelId || 'TH'}`;
    meta.innerHTML = `<strong>${escapeHtml(badgeText)}</strong> <code class="small">${escapeHtml(q.id)}</code>${item.fallbackUsed ? ' <span class="badge badge--warn">Bù lân cận</span>' : ''}`;

    const actions = document.createElement('div');
    actions.style.display = 'inline-flex';
    actions.style.gap = '6px';

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'btn btn--ghost btn--sm';
    pinBtn.textContent = item.pinned ? '📌 Đã ghim' : '📍 Ghim';
    pinBtn.addEventListener('click', () => {
      item.pinned = !item.pinned;
      renderBlueprintDraftPreview();
      updateBlueprintSummaryUI();
    });

    const swapBtn = document.createElement('button');
    swapBtn.type = 'button';
    swapBtn.className = 'btn btn--ghost btn--sm';
    swapBtn.textContent = '🔄 Đổi câu';
    swapBtn.addEventListener('click', async () => {
      const excludeIds = blueprintDraftItems.map((x) => x.question.id);
      const swapped = await swapDraftQuestion({
        subjectId: subjId,
        slot: item.slot,
        excludeIds,
        allowAdjacentFallback: fallbackEl ? fallbackEl.checked : true,
      });
      if (!swapped) {
        toastFn('Không còn câu hỏi khác trong ô chuyên đề này để đổi.', 'warning');
        return;
      }
      item.question = swapped.question;
      item.fallbackUsed = swapped.fallbackUsed;
      renderBlueprintDraftPreview();
      toastFn(`✓ Đã đổi sang câu ${swapped.question.id}`, 'info');
    });

    actions.append(pinBtn, swapBtn);
    head.append(meta, actions);

    const textDiv = document.createElement('div');
    textDiv.className = 'blueprint-draft-item__text';
    textDiv.textContent = q.question;

    card.append(head, textDiv);
    box.appendChild(card);
  });
  renderKaTeXSafe(box);
}

async function pushBlueprintDraftToStudio() {
  const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('exam-subject-select'));
  const titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('exam-title-input'));
  const durEl = /** @type {HTMLInputElement|null} */ (document.getElementById('exam-duration-input'));
  const fallbackEl = /** @type {HTMLInputElement|null} */ (document.getElementById('blueprint-allow-fallback'));

  if (!blueprintDraftItems.length) {
    const { items } = await buildExamDraftFromBlueprint({
      subjectId: subjEl?.value || 'toan',
      rows: blueprintRows,
      allowAdjacentFallback: fallbackEl ? fallbackEl.checked : true,
    });
    blueprintDraftItems = items;
    renderBlueprintDraftPreview();
    updateBlueprintSummaryUI();
  }

  if (!blueprintDraftItems.length) {
    toastFn('Chưa có câu hỏi nào để chuyển sang Teacher Studio.', 'warning');
    return;
  }

  try {
    initTeacherPrintStudio({ toast: toastFn, onSendToTeaching: openTeachingSpaceFromQuestions });
    addQuestionsToPrintCart(
      blueprintDraftItems.map((it) => it.question),
      titleEl?.value?.trim() || 'Đề kiểm tra theo Ma trận',
      subjEl?.value || 'toan'
    );
    activateTeacherTab('print-studio');
    toastFn('Đã chuyển bộ câu hỏi sang Kho & Xuất Đề In A4.', 'success');
  } catch (err) {
    console.error('[ai-ui] Lỗi chuyển sang Kho In A4:', err);
    toastFn('Không chuyển được bộ đề sang Kho In A4.', 'error');
  }
}

export async function renderTeacherLmsScreen({ scope = 'all' } = {}) {
  const activeUid = getState('user')?.uid || null;
  if (activeUid) hydrateTeacherViewStateForUser(activeUid);
  // Nếu là Admin và đang nạp toàn màn -> nạp độc lập danh sách xin quyền Giáo viên & cập nhật badge đếm
  if (scope === 'all') {
    const currentUser = getState('user');
    const isAdmin = currentUser && (
      currentUser.role === 'admin' ||
      String(currentUser.email || '').trim().toLowerCase() === ADMIN_EMAIL
    );
    if (isAdmin) {
      renderAdminTeacherRequestsPane().catch(() => {});
    }
    if (getState('subjects').length) await populateTeacherScopeSelects();
  }
  const needClasses = scope === 'all' || scope === 'classes' || scope === 'analytics';
  const needAssignments = scope === 'all' || scope === 'assignments' || scope === 'analytics';

  const [classes, assignments] = await Promise.all([
    needClasses ? fetchTeacherClasses() : Promise.resolve(null),
    needAssignments ? fetchTeacherAssignments() : Promise.resolve(cachedTeacherAssignments),
  ]);
  if (needAssignments) {
    cachedTeacherAssignments = assignments;
  }
  if (classes) {
    cachedTeacherClasses = classes;
    cachedTeacherClassesMap = new Map(classes.map((c) => [c.id, c]));
  }

  // Cập nhật dropdown chọn đề trên Tab Thống kê
  syncAnalyticsExamSelect(assignments);

  // 1) Cập nhật dropdown & checkbox chọn Lớp khi giao đề + chọn lớp ở Sổ điểm
  if (classes) {
    syncAssignedExamsClassFilterOptions(classes);
    const classOptionsHtml = '<option value="">-- Chọn 1 lớp học --</option>' +
      classes.map((c) => `<option value="${escapeHtml(c.id)}">🏫 Lớp ${escapeHtml(c.name)} (Mã: ${escapeHtml(c.code)})</option>`).join('');
    const classSelect = /** @type {HTMLSelectElement} */ (document.getElementById('exam-class-select'));
    const customClassSelect = /** @type {HTMLSelectElement} */ (document.getElementById('custom-exam-class'));
    if (classSelect) classSelect.innerHTML = classOptionsHtml;
    if (customClassSelect) customClassSelect.innerHTML = classOptionsHtml;

    const multiCheckboxHtml = classes.length > 0
      ? classes.map((c) => `
          <label class="multi-class-item">
            <input type="checkbox" value="${escapeHtml(c.id)}" />
            <span><strong>${escapeHtml(c.name)}</strong> <small class="muted">(${escapeHtml(c.code)})</small></span>
          </label>
        `).join('')
      : '<span class="muted small">Chưa có lớp học nào. Hãy tạo lớp ở tab Lớp học trước.</span>';
    const matrixMultiWrap = document.getElementById('exam-multi-class-wrap');
    const customMultiWrap = document.getElementById('custom-exam-multi-class-wrap');
    if (matrixMultiWrap) matrixMultiWrap.innerHTML = multiCheckboxHtml;
    if (customMultiWrap) customMultiWrap.innerHTML = multiCheckboxHtml;

    const gbClassSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-gradebook-class-select'));
    if (gbClassSel) {
      if (!classes.length) {
        gbClassSel.innerHTML = '<option value="">Chưa có lớp học nào</option>';
      } else {
        if (!activeGradebookClassId || !classes.some((c) => c.id === activeGradebookClassId)) {
          activeGradebookClassId = classes[0].id;
        }
        gbClassSel.innerHTML = classes
          .map((c) => `<option value="${escapeHtml(c.id)}">🏫 Lớp ${escapeHtml(c.name)} (Mã: ${escapeHtml(c.code)})</option>`)
          .join('');
        gbClassSel.value = activeGradebookClassId;
      }
    }

    // 1b) Cập nhật bộ đếm giới hạn tối đa 5 lớp học / giáo viên
    const isAtClassLimit = classes.length >= MAX_CLASSES_PER_TEACHER;
    const quotaBadge = document.getElementById('teacher-class-quota-badge');
    if (quotaBadge) {
      quotaBadge.textContent = `${classes.length} / ${MAX_CLASSES_PER_TEACHER} lớp`;
      quotaBadge.className = `badge ${isAtClassLimit ? 'badge--warn' : 'badge--info'}`;
    }
    const limitNotice = document.getElementById('teacher-class-limit-notice');
    if (limitNotice) limitNotice.hidden = !isAtClassLimit;
    const createClassBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-create-class'));
    if (createClassBtn) createClassBtn.disabled = isAtClassLimit;
  }

  // 2) Render danh sách Lớp học & Danh sách Học sinh chờ duyệt (`pending` -> `approved`)
  const classesContainer = document.getElementById('teacher-classes-list');
  if (classesContainer && classes) {
    if (classes.length === 0) {
      classesContainer.innerHTML = '<p class="muted small">Chưa có lớp học nào. Hãy tạo lớp mới phía trên để nhận Mã Lớp 6 ký tự.</p>';
    } else {
      classesContainer.innerHTML = '';
      classes.forEach((cls) => {
        const members = Object.values(cls.membersMap || {});
        const pendingList = members.filter((m) => m.status === 'pending');
        const approvedList = members.filter((m) => m.status === 'approved');

        const rosterEntries = Object.entries(cls.rosterMap || {});
        const rosterTextVal = rosterEntries.map(([code, name]) => `${code} - ${name}`).join('\n');

        const card = document.createElement('div');
        card.className = 'lms-teacher-class-card';
        card.innerHTML = `
          <div class="lms-teacher-class-card__head">
            <div>
              <strong>🏫 ${escapeHtml(cls.name)}</strong>
              <span class="badge badge--info">Mã lớp: ${escapeHtml(cls.code)}</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span class="small muted">✓ ${approvedList.length} chính thức · ⏳ ${pendingList.length} chờ duyệt</span>
              <button type="button" class="btn btn--primary btn--sm btn-open-class-workspace" title="Xem danh sách đề đã giao, sổ điểm và hồ sơ học sinh của lớp này">📊 Điểm &amp; Đề lớp</button>
              <button type="button" class="btn btn--ghost btn--sm btn-qr-class" title="Chiếu mã QR cho học sinh quét vào lớp">📷 Mã QR lớp</button>
              ${pendingList.length > 0 ? `<button type="button" class="btn btn--primary btn--sm btn-approve-all-class" title="Duyệt toàn bộ học sinh chờ trong 1 lượt ghi">✓ Duyệt tất cả (${pendingList.length})</button>` : ''}
              <button type="button" class="btn btn--ghost btn--sm btn-delete-class" title="Xóa lớp học này">🗑️ Xóa lớp</button>
            </div>
          </div>
          <div class="lms-member-section"></div>
          <details class="lms-roster-editor">
            <summary class="small" style="cursor:pointer;font-weight:600">📋 Danh sách mã số lớp (${rosterEntries.length} HS)</summary>
            <textarea class="input lms-roster-textarea" rows="3" placeholder="Mỗi dòng 1 học sinh (VD: Nguyễn Văn A hoặc HS01 - Nguyễn Văn A)">${escapeHtml(rosterTextVal)}</textarea>
            <div style="display:flex;justify-content:flex-end;margin-top:6px">
              <button type="button" class="btn btn--primary btn--sm btn-save-roster">💾 Lưu danh sách lớp</button>
            </div>
          </details>
        `;

        card.querySelector('.btn-open-class-workspace')?.addEventListener('click', async () => {
          activeGradebookClassId = cls.id;
          selectedGradebookExamIds = [];
          activeClassWorkspaceTab = 'exams';
          const gbSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-gradebook-class-select'));
          if (gbSel) gbSel.value = cls.id;
          switchAnalyticsViewMode('class');
          const analyticsTabBtn = /** @type {HTMLElement|null} */ (document.querySelector('[data-teacher-tab="analytics"]'));
          analyticsTabBtn?.click();
        });

        card.querySelector('.btn-qr-class')?.addEventListener('click', () => {
          const joinUrl = `${window.location.origin}${window.location.pathname}?join=${encodeURIComponent(cls.code)}`;
          openQrShareModal({
            title: `Mã QR vào lớp: ${cls.name}`,
            code: cls.code,
            url: joinUrl,
            hint: `Học sinh quét QR hoặc nhập Mã Lớp: ${cls.code}`,
          });
        });

        const saveRosterBtn = /** @type {HTMLButtonElement|null} */ (card.querySelector('.btn-save-roster'));
        const rosterTextarea = /** @type {HTMLTextAreaElement|null} */ (card.querySelector('.lms-roster-textarea'));
        saveRosterBtn?.addEventListener('click', async () => {
          if (!rosterTextarea) return;
          saveRosterBtn.disabled = true;
          try {
            const updated = await updateClassroomRoster(cls.id, rosterTextarea.value);
            toastFn(`✓ Đã lưu danh sách ${Object.keys(updated).length} học sinh cho lớp ${cls.name}.`, 'success');
            await renderTeacherLmsScreen({ scope: 'classes' });
          } catch (err) {
            toastFn(err?.message || 'Không thể lưu danh sách lớp.', 'error');
            saveRosterBtn.disabled = false;
          }
        });

        const approveAllBtn = card.querySelector('.btn-approve-all-class');
        approveAllBtn?.addEventListener('click', async () => {
          approveAllBtn.disabled = true;
          approveAllBtn.textContent = 'Đang duyệt...';
          try {
            const { approvedCount } = await approveAllPendingStudents(cls.id);
            toastFn(`✓ Đã duyệt nhanh toàn bộ ${approvedCount} học sinh vào lớp ${cls.name}.`, 'success');
            await renderTeacherLmsScreen({ scope: 'classes' });
          } catch (err) {
            toastFn(err.message || 'Không thể duyệt hàng loạt lúc này.', 'error');
            approveAllBtn.disabled = false;
            approveAllBtn.textContent = `✓ Duyệt tất cả (${pendingList.length})`;
          }
        });

        card.querySelector('.btn-delete-class')?.addEventListener('click', async () => {
          const ok = await confirmFn({
            title: 'Xóa lớp học',
            message: `Bạn có chắc chắn muốn xóa lớp "${cls.name}" (Mã: ${cls.code})? Hành động này không thể hoàn tác.`,
            okText: 'Xóa lớp',
          });
          if (!ok) return;
          try {
            await deleteClassroom(cls.id);
            toastFn(`🗑️ Đã xóa lớp "${cls.name}".`, 'info');
            await renderTeacherLmsScreen({ scope: 'classes' });
          } catch (err) {
            toastFn(err.message || 'Không thể xóa lớp học.', 'error');
          }
        });

        const memberSec = card.querySelector('.lms-member-section');
        if (members.length === 0) {
          memberSec.innerHTML = `<p class="small muted">Chưa có học sinh nào gửi yêu cầu. Hãy gửi mã <strong>${escapeHtml(cls.code)}</strong> cho học sinh nhập trên trang chủ.</p>`;
        } else {
          members.filter((m) => m.status !== 'rejected').forEach((m) => {
            const row = document.createElement('div');
            row.className = 'lms-member-row';
            const isPending = m.status === 'pending';
            row.innerHTML = `
              <div>
                <strong>${escapeHtml(m.name || m.email)}</strong>
                <small class="muted"> (${escapeHtml(m.email || 'Học sinh')})</small>
                <span class="status-badge ${isPending ? 'status-badge--mid' : 'status-badge--good'}">
                  ${isPending ? '⏳ Chờ duyệt' : '✓ Đã duyệt'}
                </span>
              </div>
              <div class="lms-member-actions"></div>
            `;
            const actWrap = row.querySelector('.lms-member-actions');
            if (isPending) {
              const approveBtn = document.createElement('button');
              approveBtn.type = 'button';
              approveBtn.className = 'btn btn--primary btn--sm';
              approveBtn.textContent = '✓ Duyệt vào lớp';
              approveBtn.addEventListener('click', async () => {
                approveBtn.disabled = true;
                try {
                  await reviewClassMember(cls.id, m.uid, 'approved');
                  toastFn(`✓ Đã duyệt học sinh "${m.name}" vào lớp ${cls.name}.`, 'success');
                  await renderTeacherLmsScreen({ scope: 'classes' });
                } catch (err) {
                  toastFn(err?.message || 'Không duyệt được học sinh.', 'error');
                } finally {
                  approveBtn.disabled = false;
                }
              });
              actWrap.appendChild(approveBtn);
            }
            const rejectBtn = document.createElement('button');
            rejectBtn.type = 'button';
            rejectBtn.className = 'btn btn--ghost btn--sm';
            rejectBtn.textContent = isPending ? '✕ Từ chối' : 'Xóa';
            rejectBtn.addEventListener('click', async () => {
              rejectBtn.disabled = true;
              try {
                await reviewClassMember(cls.id, m.uid, 'rejected');
                toastFn(`Đã xóa "${m.name}" khỏi lớp.`, 'info');
                await renderTeacherLmsScreen({ scope: 'classes' });
              } catch (err) {
                toastFn(err?.message || 'Không xóa được học sinh.', 'error');
              } finally {
                rejectBtn.disabled = false;
              }
            });
            actWrap.appendChild(rejectBtn);
            memberSec.appendChild(row);
          });
        }
        classesContainer.appendChild(card);
      });
    }
  }

  // 3) Render danh sách Đề Thi Online đã phát hành (cả tab Đề đã giao tập trung & tab Ma trận)
  renderAssignedExamsViews();

  if (scope !== 'analytics' && document.querySelector('[data-teacher-pane="analytics"]')?.hidden) {
    requestAnimationFrame(() => setTimeout(() => loadAnalytics().catch(console.warn), 0));
  } else {
    await renderActiveAnalytics(assignments);
  }

  if ((scope === 'all' || scope === 'analytics') && isCurrentUserAdmin()) {
    await renderHarvesterAndErrataConsole();
  }
  if (document.body.dataset.screen === 'teacher') {
    window.dispatchEvent(new CustomEvent('thkc:restore-view-scroll', {
      detail: { viewKey: `teacher:${activeTeacherTabKey}`, fallbackTop: false },
    }));
  }
}

async function renderActiveAnalytics(assignments) {
  if (analyticsViewMode === 'class') {
    await renderTeacherClassGradebookView();
  } else {
    const activeExam = assignments.find((a) => a.id === activeTeacherExamId) || assignments[0] || null;
    await renderTeacherExamAnalytics(activeExam);
  }
}

let customIngestQuestions = [];
const customIngestSelectedIndices = new Set();
let seEditorState = { mode: 'edit', groupId: '', indices: [], image: '' };

function syncStimulusEditorImageUI() {
  const prev = /** @type {HTMLImageElement|null} */ (document.getElementById('se-image-preview'));
  const clr = document.getElementById('se-image-clear');
  if (prev) {
    if (seEditorState.image) {
      prev.src = seEditorState.image;
      prev.hidden = false;
    } else {
      prev.src = '';
      prev.hidden = true;
    }
  }
  if (clr) clr.hidden = !seEditorState.image;
}

function openStimulusEditorModal({ mode = 'edit', groupId = '', indices = [] } = {}) {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('stimulus-editor-dialog'));
  const titleEl = document.getElementById('stimulus-editor-title');
  const subEl = document.getElementById('stimulus-editor-sub');
  const instrEl = /** @type {HTMLInputElement|null} */ (document.getElementById('se-instruction'));
  const stTitleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('se-title'));
  const contentEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('se-content'));
  if (!dialog) return;

  seEditorState = { mode, groupId, indices: [...indices], image: '' };

  if (mode === 'edit' && groupId) {
    const members = customIngestQuestions.filter((q) => q?.groupId === groupId);
    const st = members[0]?.stimulus || {};
    if (titleEl) titleEl.textContent = '✏️ Sửa dữ kiện chung của nhóm';
    if (subEl) subEl.textContent = `Áp dụng cho ${members.length} câu thuộc nhóm ${groupId}`;
    if (instrEl) instrEl.value = st.instruction || '';
    if (stTitleEl) stTitleEl.value = st.title || '';
    if (contentEl) contentEl.value = st.content || '';
    seEditorState.image = st.image || '';
  } else {
    const nums = indices.map((i) => i + 1).join(', ');
    if (titleEl) titleEl.textContent = '🔗 Gộp thành nhóm dữ kiện chung';
    if (subEl) subEl.textContent = `Gộp ${indices.length} câu đã chọn (Câu ${nums}) dùng chung 1 ngữ liệu`;
    if (instrEl) instrEl.value = '';
    if (stTitleEl) stTitleEl.value = '';
    if (contentEl) contentEl.value = '';
    seEditorState.image = '';
  }

  syncStimulusEditorImageUI();
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  document.body.classList.add('is-locked');
}

function initStimulusEditorEvents() {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('stimulus-editor-dialog'));
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('stimulus-editor-form'));
  const contentEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('se-content'));
  if (!dialog || !form) return;

  const close = () => {
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
    document.body.classList.remove('is-locked');
  };

  document.addEventListener('click', (e) => {
    if (/** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-action="close-stimulus-editor"]')) {
      close();
    }
  });
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  dialog.addEventListener('close', () => document.body.classList.remove('is-locked'));

  document.getElementById('se-image-input')?.addEventListener('change', async (e) => {
    const inp = /** @type {HTMLInputElement} */ (e.target);
    const f = inp.files?.[0];
    if (!f) return;
    try {
      const { compressImageFileToDataUrl } = await loadExamIngest();
      seEditorState.image = await compressImageFileToDataUrl(f, { maxDim: 960, quality: 0.78 });
      syncStimulusEditorImageUI();
    } catch (err) {
      toastFn(err.message || 'Không đọc được ảnh.', 'error');
    }
    inp.value = '';
  });

  document.getElementById('se-image-clear')?.addEventListener('click', () => {
    seEditorState.image = '';
    syncStimulusEditorImageUI();
  });

  contentEl?.addEventListener('paste', async (ev) => {
    const items = ev.clipboardData?.items;
    if (!items) return;
    for (const it of items) {
      if (it.type.startsWith('image/')) {
        ev.preventDefault();
        const blob = it.getAsFile();
        if (blob) {
          try {
            const { compressImageFileToDataUrl } = await loadExamIngest();
            seEditorState.image = await compressImageFileToDataUrl(blob, { maxDim: 960, quality: 0.78 });
            syncStimulusEditorImageUI();
            toastFn('🖼️ Đã dán ảnh chung cho nhóm!', 'success');
          } catch (err) {
            toastFn(err.message || 'Không nén được ảnh.', 'error');
          }
        }
        break;
      }
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const instruction = (/** @type {HTMLInputElement|null} */ (document.getElementById('se-instruction'))?.value || '').trim();
    const title = (/** @type {HTMLInputElement|null} */ (document.getElementById('se-title'))?.value || '').trim();
    const content = (contentEl?.value || '').trim();
    const image = seEditorState.image || null;
    if (!content && !instruction && !title && !image) {
      toastFn('Vui lòng nhập nội dung hoặc chọn ảnh dữ kiện chung.', 'warning');
      return;
    }
    try {
      const { updateGroupStimulus, mergeQuestionsIntoGroup } = await loadExamIngest();
      if (seEditorState.mode === 'edit' && seEditorState.groupId) {
        customIngestQuestions = updateGroupStimulus(customIngestQuestions, seEditorState.groupId, {
          title,
          instruction,
          content,
          image,
          confirm: true,
        });
        toastFn('💾 Đã cập nhật dữ kiện chung cho cả nhóm!', 'success');
      } else {
        customIngestQuestions = mergeQuestionsIntoGroup(customIngestQuestions, seEditorState.indices, {
          title,
          instruction,
          content,
          image,
        });
        customIngestSelectedIndices.clear();
        toastFn(`🔗 Đã gộp ${seEditorState.indices.length} câu thành 1 nhóm dữ kiện chung!`, 'success');
      }
      close();
      await renderCustomIngestPreview();
    } catch (err) {
      toastFn(err?.message || 'Không thể lưu dữ kiện chung.', 'error');
    }
  });
}

async function renderCustomIngestPreview() {
  const box = document.getElementById('custom-exam-parsed-preview');
  if (!box) return;
  if (!customIngestQuestions.length) {
    customIngestSelectedIndices.clear();
    box.hidden = true;
    box.innerHTML = '';
    const summaryEl = document.getElementById('custom-exam-audit-summary');
    if (summaryEl) {
      summaryEl.hidden = true;
      summaryEl.textContent = '';
    }
    syncCustomExamRandomDrawUI();
    return;
  }

  // Làm sạch chỉ số chọn vượt biên
  [...customIngestSelectedIndices].forEach((i) => {
    if (i < 0 || i >= customIngestQuestions.length) customIngestSelectedIndices.delete(i);
  });

  const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
  const topics = await loadTopics(subjEl?.value || 'toan', { includeEmpty: true });
  const levels = getLevels();
  const {
    detectAndGroupSharedStimuli,
    getQuestionGroupsSummary,
    confirmQuestionGroup,
    splitGroupToStandalone,
    detachQuestionFromGroup,
    mergeQuestionsIntoGroup,
  } = await loadExamIngest();

  const grpSummary = getQuestionGroupsSummary(customIngestQuestions);

  box.hidden = false;
  box.innerHTML = '';

  // Thanh tóm tắt nhóm & thao tác gộp nhanh
  const summaryBar = document.createElement('div');
  summaryBar.className = 'stimulus-draft-summary';
  const summaryText = document.createElement('div');
  summaryText.className = 'stimulus-draft-summary__info';
  summaryText.innerHTML = `
    <span class="badge badge--info">Tổng: ${grpSummary.totalQuestions} câu</span>
    ${grpSummary.groupCount > 0 ? `<span class="badge badge--ok">📚 ${grpSummary.groupCount} nhóm dữ kiện chung (${grpSummary.groupedQuestionCount} câu)</span>` : ''}
    <span class="badge">Câu đơn: ${grpSummary.standaloneCount}</span>
    ${grpSummary.needsConfirmCount > 0 ? `<span class="badge badge--warn">⚠️ ${grpSummary.needsConfirmCount} nhóm mơ hồ cần GV xác nhận</span>` : ''}
  `;
  const bulkActions = document.createElement('div');
  bulkActions.className = 'stimulus-draft-summary__actions';

  const autoGroupBtn = document.createElement('button');
  autoGroupBtn.type = 'button';
  autoGroupBtn.className = 'btn btn--ghost btn--sm';
  autoGroupBtn.textContent = '🪄 Tự gom nhóm';
  autoGroupBtn.title = 'Tự động nhận diện và gom nhóm dữ kiện chung trên các câu chưa thuộc nhóm';
  autoGroupBtn.addEventListener('click', () => {
    const beforeCount = getQuestionGroupsSummary(customIngestQuestions).groupCount;
    const nextQuestions = detectAndGroupSharedStimuli(structuredClone(customIngestQuestions), {
      subjectId: subjEl?.value || 'toan',
    });
    const afterSummary = getQuestionGroupsSummary(nextQuestions);
    const addedGroups = afterSummary.groupCount - beforeCount;
    if (addedGroups > 0) {
      customIngestQuestions = nextQuestions;
      customIngestSelectedIndices.clear();
      renderCustomIngestPreview();
      toastFn(`🪄 Đã tự gom thêm ${addedGroups} nhóm dữ kiện chung (tổng ${afterSummary.groupCount} nhóm).`, 'success');
    } else {
      toastFn('Không phát hiện thêm nhóm dữ kiện chung mới trong các câu chưa thuộc nhóm.', 'info');
    }
  });
  bulkActions.appendChild(autoGroupBtn);

  const mergeBtn = document.createElement('button');
  mergeBtn.type = 'button';
  mergeBtn.className = 'btn btn--primary btn--sm';
  mergeBtn.disabled = customIngestSelectedIndices.size < 2;
  mergeBtn.textContent = customIngestSelectedIndices.size >= 2
    ? `🔗 Gộp ${customIngestSelectedIndices.size} câu đã chọn thành nhóm`
    : '🔗 Chọn ≥2 câu để gộp nhóm';
  mergeBtn.addEventListener('click', () => {
    const sel = [...customIngestSelectedIndices].sort((a, b) => a - b);
    if (sel.length < 2) return;
    openStimulusEditorModal({ mode: 'merge', indices: sel });
  });
  bulkActions.appendChild(mergeBtn);

  if (customIngestSelectedIndices.size > 0) {
    const clearSelBtn = document.createElement('button');
    clearSelBtn.type = 'button';
    clearSelBtn.className = 'btn btn--ghost btn--sm';
    clearSelBtn.textContent = 'Bỏ chọn';
    clearSelBtn.addEventListener('click', () => {
      customIngestSelectedIndices.clear();
      renderCustomIngestPreview();
    });
    bulkActions.appendChild(clearSelBtn);
  }
  summaryBar.append(summaryText, bulkActions);
  box.appendChild(summaryBar);

  const isMathSubj = (subjEl?.value || 'toan') === 'toan';

  const buildQuestionRow = (q, idx, { inGroup = false, prevGroupId = null } = {}) => {
    const item = document.createElement('div');
    item.className = `blueprint-draft-item${inGroup ? ' blueprint-draft-item--grouped' : ''}`;

    const head = document.createElement('div');
    head.className = 'blueprint-draft-item__head';

    const leftWrap = document.createElement('div');
    leftWrap.style.display = 'inline-flex';
    leftWrap.style.alignItems = 'center';
    leftWrap.style.gap = '6px';
    leftWrap.style.flexWrap = 'wrap';

    const selChk = document.createElement('input');
    selChk.type = 'checkbox';
    selChk.checked = customIngestSelectedIndices.has(idx);
    selChk.setAttribute('aria-label', `Chọn câu ${idx + 1} để gộp nhóm`);
    selChk.addEventListener('change', () => {
      if (selChk.checked) customIngestSelectedIndices.add(idx);
      else customIngestSelectedIndices.delete(idx);
      renderCustomIngestPreview();
    });

    const label = document.createElement('strong');
    const ggbTag = isMathSubj && q.needsGeoGebra
      ? ` · 📐 Chờ GeoGebra (${q.geogebraMode === '3d' ? '3D' : '2D'})`
      : '';
    const refTag = inGroup && Number.isInteger(q.groupRefNum) && q.groupRefNum !== idx + 1
      ? ` · Tham chiếu #${q.groupRefNum}`
      : '';
    label.textContent = `Câu ${idx + 1} · Phần ${q.part || 1} (${q.type || 'mcq'})${refTag}${ggbTag}`;
    leftWrap.append(selChk, label);

    const tagControls = document.createElement('div');
    tagControls.style.display = 'inline-flex';
    tagControls.style.gap = '6px';
    tagControls.style.flexWrap = 'wrap';

    const tSel = document.createElement('select');
    tSel.className = 'input';
    tSel.style.maxWidth = '195px';
    tSel.style.minHeight = '32px';
    tSel.style.whiteSpace = 'nowrap';
    topics.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = `${t.id} · ${t.name}`;
      tSel.appendChild(opt);
    });
    if (q.topicId) tSel.value = q.topicId;
    tSel.addEventListener('change', () => { q.topicId = tSel.value; });

    const lSel = document.createElement('select');
    lSel.className = 'input';
    lSel.style.maxWidth = '86px';
    lSel.style.minHeight = '28px';
    levels.forEach((lv) => {
      const opt = document.createElement('option');
      opt.value = lv.id;
      opt.textContent = lv.id;
      lSel.appendChild(opt);
    });
    lSel.value = q.levelId || 'TH';
    lSel.addEventListener('change', () => { q.levelId = lSel.value; });

    if (inGroup) {
      const detachBtn = document.createElement('button');
      detachBtn.type = 'button';
      detachBtn.className = 'btn btn--ghost btn--sm';
      detachBtn.textContent = '↗ Tách câu';
      detachBtn.title = 'Tách riêng câu này ra thành câu đơn';
      detachBtn.addEventListener('click', () => {
        customIngestQuestions = detachQuestionFromGroup(customIngestQuestions, idx);
        customIngestSelectedIndices.clear();
        renderCustomIngestPreview();
        toastFn(`↗ Đã tách Câu ${idx + 1} khỏi nhóm dữ kiện chung.`, 'info');
      });
      tagControls.appendChild(detachBtn);
    } else if (prevGroupId) {
      const joinPrevBtn = document.createElement('button');
      joinPrevBtn.type = 'button';
      joinPrevBtn.className = 'btn btn--ghost btn--sm';
      joinPrevBtn.textContent = '⬆ Gộp nhóm trên';
      joinPrevBtn.title = 'Thêm câu này vào nhóm dữ kiện chung liền trước';
      joinPrevBtn.addEventListener('click', () => {
        const prevIndices = [];
        let prevStim = null;
        customIngestQuestions.forEach((itemQ, i) => {
          if (itemQ?.groupId === prevGroupId) {
            prevIndices.push(i);
            if (!prevStim && itemQ.stimulus) prevStim = itemQ.stimulus;
          }
        });
        if (prevIndices.length && prevStim) {
          customIngestQuestions = mergeQuestionsIntoGroup(
            customIngestQuestions,
            [...prevIndices, idx],
            prevStim
          );
          customIngestSelectedIndices.clear();
          renderCustomIngestPreview();
          toastFn(`⬆ Đã gộp Câu ${idx + 1} vào nhóm dữ kiện chung liền trước.`, 'success');
        }
      });
      tagControls.appendChild(joinPrevBtn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn btn--ghost btn--sm';
    const hasImg = Boolean(q.image || (Array.isArray(q.options) && q.options.some((o) => o?.image)));
    editBtn.textContent = hasImg ? '✏️ Sửa · 🖼️' : '✏️ Sửa / Ảnh';
    editBtn.addEventListener('click', () => {
      openQuestionEditor(idx);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn--ghost btn--sm';
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', () => {
      customIngestQuestions.splice(idx, 1);
      customIngestSelectedIndices.clear();
      renderCustomIngestPreview();
    });

    tagControls.append(tSel, lSel, editBtn, delBtn);
    head.append(leftWrap, tagControls);

    const textEl = document.createElement('div');
    textEl.className = 'blueprint-draft-item__text';
    textEl.textContent = q.question;

    item.append(head, textEl);

    if (q.missingAnswer) {
      const warnEl = document.createElement('div');
      warnEl.className = 'xsmall';
      warnEl.style.color = 'var(--c-danger)';
      warnEl.style.marginTop = '4px';
      warnEl.textContent = `⚠️ ${q.answerWarning || 'Thiếu đáp án — bấm Sửa để bổ sung.'}`;
      item.appendChild(warnEl);
    }

    if (q.qualityFlag) {
      const auditWrap = document.createElement('div');
      auditWrap.className = 'rubric-audit-row';

      const badge = document.createElement('span');
      if (q.qualityFlag === 'verified') {
        badge.className = 'rubric-badge rubric-badge--verified';
        badge.textContent = `✓ AI xác nhận khớp đáp án (${q.rubricLevel || q.levelId || 'TH'})`;
      } else if (q.qualityFlag === 'key_mismatch') {
        badge.className = 'rubric-badge rubric-badge--mismatch';
        const aiAnsDisplay = formatRubricAnswerDisplay(q, q.aiSuggestedAnswer);
        badge.textContent = aiAnsDisplay
          ? `⚠️ AI nghi lệch đáp án (AI giải: ${aiAnsDisplay})`
          : '⚠️ AI nghi lệch đáp án — hãy kiểm tra lại';
      } else {
        badge.className = 'rubric-badge rubric-badge--unverified';
        badge.textContent = 'ℹ️ Chưa đủ độ tin cậy để khẳng định';
      }
      auditWrap.appendChild(badge);

      if (q.qualityFlag === 'key_mismatch' && q.microTrace) {
        const traceEl = document.createElement('div');
        traceEl.className = 'rubric-trace';
        traceEl.textContent = `Nháp AI: ${q.microTrace} — Bấm "✏️ Sửa / Ảnh" để kiểm tra lại đáp án.`;
        auditWrap.appendChild(traceEl);
      }

      item.appendChild(auditWrap);
    }

    return item;
  };

  // Dựng các nhóm liền kề và câu đơn theo đúng thứ tự
  let cursor = 0;
  let displayGroupNo = 0;
  let lastGroupId = null;
  while (cursor < customIngestQuestions.length) {
    const q = customIngestQuestions[cursor];
    const hasStim = Boolean(q?.groupId && q?.stimulus && (q.stimulus.content || q.stimulus.instruction || q.stimulus.title || q.stimulus.image));

    if (!hasStim) {
      box.appendChild(buildQuestionRow(q, cursor, { inGroup: false, prevGroupId: lastGroupId }));
      lastGroupId = null;
      cursor += 1;
      continue;
    }

    const gid = q.groupId;
    const memberIndices = [];
    while (cursor < customIngestQuestions.length && customIngestQuestions[cursor]?.groupId === gid) {
      memberIndices.push(cursor);
      cursor += 1;
    }

    displayGroupNo += 1;
    const firstQ = customIngestQuestions[memberIndices[0]];
    const stim = firstQ.stimulus;
    const isAmbiguous = memberIndices.some((i) => Boolean(customIngestQuestions[i]?.groupNeedsConfirm));
    const confirmReason = memberIndices.map((i) => customIngestQuestions[i]?.groupConfirmReason).find(Boolean) || '';
    const refRangeLabel = firstQ.groupRefStart && firstQ.groupRefEnd
      ? ` · Tham chiếu ${firstQ.groupRefStart}–${firstQ.groupRefEnd}`
      : '';

    const groupCard = document.createElement('section');
    groupCard.className = `stimulus-draft-group${isAmbiguous ? ' is-ambiguous' : ''}`;
    groupCard.dataset.groupId = gid;

    const gHead = document.createElement('div');
    gHead.className = 'stimulus-draft-group__head';

    const gTitleWrap = document.createElement('div');
    gTitleWrap.className = 'stimulus-draft-group__title';
    const gBadge = document.createElement('strong');
    gBadge.textContent = `📚 Nhóm dữ kiện #${displayGroupNo} · ${memberIndices.length} câu (Câu ${memberIndices[0] + 1}–${memberIndices[memberIndices.length - 1] + 1}${refRangeLabel})`;
    gTitleWrap.appendChild(gBadge);
    if (stim.title) {
      const tSpan = document.createElement('span');
      tSpan.className = 'badge badge--info';
      tSpan.textContent = stim.title;
      gTitleWrap.appendChild(tSpan);
    }

    const gActions = document.createElement('div');
    gActions.className = 'stimulus-draft-group__actions';

    if (isAmbiguous) {
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn btn--primary btn--sm';
      okBtn.textContent = '✓ Xác nhận nhóm';
      okBtn.addEventListener('click', () => {
        customIngestQuestions = confirmQuestionGroup(customIngestQuestions, gid);
        renderCustomIngestPreview();
        toastFn(`✓ Đã xác nhận Nhóm dữ kiện #${displayGroupNo}.`, 'success');
      });
      gActions.appendChild(okBtn);
    }

    const editStimBtn = document.createElement('button');
    editStimBtn.type = 'button';
    editStimBtn.className = 'btn btn--ghost btn--sm';
    editStimBtn.textContent = '✏️ Sửa dữ kiện chung';
    editStimBtn.addEventListener('click', () => {
      openStimulusEditorModal({ mode: 'edit', groupId: gid });
    });

    const splitBtn = document.createElement('button');
    splitBtn.type = 'button';
    splitBtn.className = 'btn btn--ghost btn--sm';
    splitBtn.textContent = '✂️ Tách cả nhóm';
    splitBtn.title = 'Tách toàn bộ nhóm này thành các câu đơn độc lập';
    splitBtn.addEventListener('click', () => {
      customIngestQuestions = splitGroupToStandalone(customIngestQuestions, gid, { keepStimulusInStem: false });
      customIngestSelectedIndices.clear();
      renderCustomIngestPreview();
      toastFn(`✂️ Đã tách Nhóm dữ kiện #${displayGroupNo} thành ${memberIndices.length} câu đơn.`, 'info');
    });

    gActions.append(editStimBtn, splitBtn);
    gHead.append(gTitleWrap, gActions);
    groupCard.appendChild(gHead);

    if (isAmbiguous) {
      const ambBanner = document.createElement('div');
      ambBanner.className = 'stimulus-draft-ambiguous-alert';
      ambBanner.textContent = `⚠️ Nghi ngờ mơ hồ cần GV xác nhận: ${confirmReason || 'Vui lòng kiểm tra số lượng câu và nội dung dữ kiện chung.'}`;
      groupCard.appendChild(ambBanner);
    }

    const previewDetails = document.createElement('details');
    previewDetails.className = 'stimulus-draft-preview';
    if (isAmbiguous) previewDetails.open = true;
    const summaryEl = document.createElement('summary');
    summaryEl.className = 'small';
    const previewSnippet = (stim.title || stim.content || stim.instruction || '').replace(/\s+/g, ' ').slice(0, 120);
    summaryEl.textContent = `Xem nội dung dữ kiện chung: ${previewSnippet}${previewSnippet.length >= 120 ? '…' : ''}`;
    const stimBody = document.createElement('div');
    stimBody.className = 'stimulus-draft-preview__body math-content';
    if (stim.instruction) {
      const pInstr = document.createElement('p');
      pInstr.className = 'stimulus-draft-preview__instr';
      pInstr.textContent = stim.instruction;
      stimBody.appendChild(pInstr);
    }
    if (stim.title) {
      const pTitle = document.createElement('p');
      pTitle.className = 'stimulus-draft-preview__title';
      pTitle.textContent = stim.title;
      stimBody.appendChild(pTitle);
    }
    if (stim.content) {
      const pContent = document.createElement('div');
      pContent.className = 'stimulus-draft-preview__content';
      pContent.textContent = stim.content;
      stimBody.appendChild(pContent);
    }
    if (stim.image && isSafeResourceUrl(stim.image)) {
      const img = document.createElement('img');
      img.className = 'exam-preview-opt-img';
      img.src = stim.image;
      img.alt = 'Ảnh dữ kiện chung';
      stimBody.appendChild(img);
    }
    previewDetails.append(summaryEl, stimBody);
    groupCard.appendChild(previewDetails);

    const membersWrap = document.createElement('div');
    membersWrap.className = 'stimulus-draft-group__members';
    memberIndices.forEach((mi) => {
      membersWrap.appendChild(buildQuestionRow(customIngestQuestions[mi], mi, { inGroup: true }));
    });
    groupCard.appendChild(membersWrap);

    box.appendChild(groupCard);
    lastGroupId = gid;
  }

  renderKaTeXSafe(box);
  syncCustomExamRandomDrawUI();
}

function syncCustomExamRandomDrawUI({ initFromConfig = null, toggled = false } = {}) {
  const counts = countQuestionsByPart(customIngestQuestions);
  const poolP1 = document.getElementById('custom-exam-pool-p1');
  const poolP2 = document.getElementById('custom-exam-pool-p2');
  const poolP3 = document.getElementById('custom-exam-pool-p3');
  if (poolP1) poolP1.textContent = String(counts.part1);
  if (poolP2) poolP2.textContent = String(counts.part2);
  if (poolP3) poolP3.textContent = String(counts.part3);

  const chk = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-random-draw-enabled'));
  const fields = document.getElementById('custom-exam-random-draw-fields');
  const p1El = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-draw-p1'));
  const p2El = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-draw-p2'));
  const p3El = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-draw-p3'));
  const summaryEl = document.getElementById('custom-exam-draw-summary');

  if (initFromConfig && typeof initFromConfig === 'object') {
    if (chk) chk.checked = Boolean(initFromConfig.enabled);
    if (p1El) p1El.value = String(initFromConfig.enabled ? (Number(initFromConfig.part1) || 0) : counts.part1);
    if (p2El) p2El.value = String(initFromConfig.enabled ? (Number(initFromConfig.part2) || 0) : counts.part2);
    if (p3El) p3El.value = String(initFromConfig.enabled ? (Number(initFromConfig.part3) || 0) : counts.part3);
  }

  if (p1El) {
    p1El.max = String(counts.part1);
    p1El.disabled = counts.part1 === 0;
  }
  if (p2El) {
    p2El.max = String(counts.part2);
    p2El.disabled = counts.part2 === 0;
  }
  if (p3El) {
    p3El.max = String(counts.part3);
    p3El.disabled = counts.part3 === 0;
  }

  const enabled = Boolean(chk?.checked);
  if (fields) fields.hidden = !enabled;
  if (!enabled) {
    if (summaryEl) summaryEl.textContent = '';
    return { enabled: false, part1: 0, part2: 0, part3: 0 };
  }

  if (toggled && counts.total > 0) {
    const curSum = (Number(p1El?.value) || 0) + (Number(p2El?.value) || 0) + (Number(p3El?.value) || 0);
    if (curSum <= 0) {
      if (p1El) p1El.value = String(counts.part1);
      if (p2El) p2El.value = String(counts.part2);
      if (p3El) p3El.value = String(counts.part3);
    }
  }

  const norm = normalizeRandomDrawConfig(
    {
      enabled: true,
      part1: p1El?.value,
      part2: p2El?.value,
      part3: p3El?.value,
    },
    counts
  );
  if (p1El) p1El.value = String(norm.part1);
  if (p2El) p2El.value = String(norm.part2);
  if (p3El) p3El.value = String(norm.part3);
  if (summaryEl) {
    summaryEl.textContent = counts.total > 0
      ? `Mỗi lượt làm bài rút ngẫu nhiên ${norm.drawTotal}/${counts.total} câu (${norm.part1} P.I · ${norm.part2} P.II · ${norm.part3} P.III) — chấm điểm thang 10 trên đúng ${norm.drawTotal} câu.`
      : 'Chưa có câu hỏi nào trong đề. Hãy nhập hoặc thêm câu hỏi trước khi bật rút ngẫu nhiên.';
  }
  return counts.total > 0
    ? { enabled: true, part1: norm.part1, part2: norm.part2, part3: norm.part3 }
    : { enabled: false, part1: 0, part2: 0, part3: 0 };
}

async function startEditingPublishedExam(ex) {
  const currentUser = getState('user');
  if (!canManageAssignment(ex, currentUser)) {
    toastFn('Bạn không có quyền chỉnh sửa đề thi này.', 'warning');
    return;
  }
  toastFn(`⏳ Đang tải toàn bộ câu hỏi & đáp án đề "${ex.title || ex.code}"...`, 'info');
  try {
    invalidateTeacherExamCaches(ex.id);
    if (ex.customExamRef) invalidateTeacherExamCaches(ex.customExamRef);
    const qs = await loadAssignmentQuestionsWithAnswersForTeacher(ex);
    if (!Array.isArray(qs) || qs.length === 0) {
      toastFn('Không tải được danh sách câu hỏi kèm đáp án của đề này (kiểm tra kết nối mạng).', 'error');
      return;
    }

    editingPublishedExam = ex;
    const isCustomTeacherExam = Boolean(ex.isCustomTeacherExam || String(ex.id || '').startsWith('texam_'));
    let autoGroupedCount = 0;
    if (!isCustomTeacherExam && !qs.some((q) => q?.groupId && q?.stimulus)) {
      const { detectAndGroupSharedStimuli, getQuestionGroupsSummary } = await loadExamIngest();
      customIngestQuestions = detectAndGroupSharedStimuli(structuredClone(qs), {
        subjectId: ex.subjectId || 'toan',
      });
      autoGroupedCount = getQuestionGroupsSummary(customIngestQuestions).groupCount;
    } else {
      customIngestQuestions = structuredClone(qs);
    }
    activateTeacherTab('ingest');

    const titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-title'));
    const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
    const durEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-duration'));
    const harvestEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-allow-harvest'));
    const scoreVisEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-score-visibility'));
    const answerVisEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-answer-visibility'));
    const shuffleQEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-force-shuffle-q'));
    const shuffleOptEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-force-shuffle-opt'));
    const allowRetakeEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-allow-retake'));

    if (titleEl) titleEl.value = ex.title || '';
    if (subjEl && ex.subjectId) subjEl.value = ex.subjectId;
    if (durEl) durEl.value = String(Number.isFinite(Number(ex.durationMin)) ? Number(ex.durationMin) : 45);
    if (harvestEl) harvestEl.checked = Boolean(ex.allowSelectiveHarvest);
    if (scoreVisEl) scoreVisEl.value = ex.scoreVisibility || 'immediate';
    if (answerVisEl) answerVisEl.value = ex.answerVisibility || 'after_release';
    if (shuffleQEl) shuffleQEl.checked = ex.forceShuffleQuestions !== false;
    if (shuffleOptEl) shuffleOptEl.checked = ex.forceShuffleOptions !== false;
    if (allowRetakeEl) allowRetakeEl.checked = Boolean(ex.allowRetake);

    const exClassIds = getAssignmentClassIds(ex);
    const isFree = isAssignmentFreeOpen(ex);
    const clsEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-class'));
    const alsoChk = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-allow-free-also'));
    if (exClassIds.length === 0) {
      setScopePickerMode('custom', isFree ? 'free' : 'private');
    } else if (exClassIds.length === 1) {
      setScopePickerMode('custom', 'single');
      if (clsEl) clsEl.value = exClassIds[0];
      if (alsoChk) alsoChk.checked = isFree;
    } else {
      setScopePickerMode('custom', 'multi');
      document.querySelectorAll('#custom-exam-multi-class-wrap input[type="checkbox"]').forEach((cb) => {
        const input = /** @type {HTMLInputElement} */ (cb);
        input.checked = exClassIds.includes(input.value);
      });
      if (alsoChk) alsoChk.checked = isFree;
    }

    const banner = document.getElementById('custom-exam-editing-banner');
    const bannerLabel = document.getElementById('custom-exam-editing-label');
    const saveBtn = document.getElementById('btn-save-publish-custom-exam');
    if (banner) banner.hidden = false;
    if (bannerLabel) {
      bannerLabel.textContent = `✏️ Đang chỉnh sửa đề: "${ex.title || ex.code}" (Mã đề: ${ex.code})${exClassIds.length === 0 && !isFree ? ' — 🔒 Đang tạm khóa (chưa giao lớp & tắt tự do)' : ''}`;
    }
    if (saveBtn) saveBtn.textContent = `💾 Cập Nhật Đề Đã Đăng (Giữ Mã ${ex.code})`;

    await renderCustomIngestPreview();
    syncCustomExamRandomDrawUI({ initFromConfig: ex.randomDrawConfig || { enabled: false } });
    document.querySelector('[data-teacher-pane="ingest"]')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    const autoGroupNote = autoGroupedCount > 0 ? `, tự gom ${autoGroupedCount} nhóm dữ kiện chung` : '';
    toastFn(`✏️ Đã mở đề "${ex.title || ex.code}" (${qs.length} câu${autoGroupNote}) để chỉnh sửa.`, 'success');
  } catch (err) {
    toastFn(err?.message || 'Không mở được đề để chỉnh sửa.', 'error');
  }
}

function cancelEditingPublishedExam() {
  editingPublishedExam = null;
  customIngestQuestions = [];
  const banner = document.getElementById('custom-exam-editing-banner');
  const saveBtn = document.getElementById('btn-save-publish-custom-exam');
  const drawChk = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-random-draw-enabled'));
  if (banner) banner.hidden = true;
  if (saveBtn) saveBtn.textContent = 'Lưu Đề & Phát Hành Mã Đề 6 Số';
  if (drawChk) drawChk.checked = false;
  if (customScopeMode === 'private') setScopePickerMode('custom', 'free');
  renderCustomIngestPreview();
}

function updateExamScopeLiveHint() {
  const hintEl = document.getElementById('exam-scope-live-hint');
  if (!hintEl) return;
  const checkedCount = document.querySelectorAll('#exam-scope-classes-list input[type="checkbox"]:checked').length;
  const allowFree = Boolean(/** @type {HTMLInputElement|null} */ (document.getElementById('exam-scope-allow-free'))?.checked);
  if (checkedCount > 0 && !allowFree) {
    hintEl.textContent = `🏫 Chỉ giao cho ${checkedCount} lớp đã chọn (HS ngoài lớp không vào làm được).`;
  } else if (checkedCount > 0 && allowFree) {
    hintEl.textContent = `🏫 + 🌐 Vừa giao cho ${checkedCount} lớp vừa mở ở khu vực Đề tự do & Mã 6 số cho HS ngoài lớp.`;
  } else if (allowFree) {
    hintEl.textContent = '🌐 Chỉ mở ở khu vực Đề tự do & Mã đề 6 số (không gắn riêng lớp nào).';
  } else {
    hintEl.textContent = '🔒 Đã thu hồi khỏi tất cả các lớp & tắt Đề tự do (tạm khóa nhận bài mới; điểm cũ của HS vẫn giữ nguyên).';
  }
}

function openExamScopeModal(ex) {
  const currentUser = getState('user');
  if (!canManageAssignment(ex, currentUser)) {
    toastFn('Bạn không có quyền đổi phạm vi giao đề này.', 'warning');
    return;
  }
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('exam-scope-dialog'));
  const subEl = document.getElementById('exam-scope-dialog-sub');
  const listEl = document.getElementById('exam-scope-classes-list');
  const freeChk = /** @type {HTMLInputElement|null} */ (document.getElementById('exam-scope-allow-free'));
  if (!dialog || !listEl) return;

  activeScopeModalExam = ex;
  if (subEl) subEl.textContent = `${ex.title || ex.code} · Mã đề: ${ex.code || '—'}`;
  if (freeChk) freeChk.checked = isAssignmentFreeOpen(ex);

  const assignedSet = new Set(getAssignmentClassIds(ex));
  if (!cachedTeacherClasses.length) {
    listEl.innerHTML = '<p class="muted xsmall" style="margin:0">Bạn chưa tạo lớp học nào.</p>';
  } else {
    listEl.innerHTML = cachedTeacherClasses
      .map((c) => `
        <label class="multi-class-chip">
          <input type="checkbox" value="${escapeHtml(c.id)}" ${assignedSet.has(c.id) ? 'checked' : ''} />
          <span>${escapeHtml(c.name || c.code || c.id)}</span>
        </label>
      `)
      .join('');
  }
  updateExamScopeLiveHint();

  document.body.classList.add('is-locked');
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

function formatRubricAnswerDisplay(q, aiAns) {
  if (aiAns === null || aiAns === undefined) return '';
  if (q?.type === 'mcq' || q?.part === 1) {
    const idx = Number(aiAns);
    if (Number.isInteger(idx) && idx >= 0 && idx <= 3) return String.fromCharCode(65 + idx);
    return String(aiAns);
  }
  if (q?.type === 'truefalse' || q?.part === 2) {
    if (Array.isArray(aiAns)) return aiAns.map((v) => (v ? 'Đ' : 'S')).join('-');
    return String(aiAns);
  }
  return Array.isArray(aiAns) ? aiAns.join(' / ') : String(aiAns);
}

async function handleAuditCustomExamWithRubric() {
  const rawEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('custom-exam-raw-text'));
  const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
  const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-audit-custom-exam-rubric'));
  const summaryEl = document.getElementById('custom-exam-audit-summary');

  if (!customIngestQuestions.length && rawEl?.value?.trim()) {
    const { parseWordTextToQuestions, reattachDocxImagesToQuestions } = await loadExamIngest();
    customIngestQuestions = reattachDocxImagesToQuestions(
      parseWordTextToQuestions(rawEl.value, subjEl?.value || 'toan'),
      lastDocxImagesMap
    );
  }

  if (!customIngestQuestions.length) {
    toastFn('Hãy dán đề hoặc tải file Word/JSON rồi bóc tách trước khi kiểm tra AI.', 'warning');
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = `⏳ AI đang giải kiểm chứng ${customIngestQuestions.length} câu...`;
  }
  try {
    const { evaluateQuestionsWithRubric } = await import('../services/difficulty-rubric.service.js');
    const subjectId = subjEl?.value || 'toan';
    const { results } = await evaluateQuestionsWithRubric(customIngestQuestions, subjectId);

    let verifiedCount = 0;
    let mismatchCount = 0;
    let unverifiedCount = 0;

    customIngestQuestions.forEach((q, idx) => {
      const r = results[idx];
      if (!r) {
        q.qualityFlag = 'unverified';
        unverifiedCount += 1;
        return;
      }
      q.rubricLevel = r.rubricLevel;
      q.levelId = r.rubricLevel;
      q.aiSuggestedAnswer = r.aiSuggestedAnswer;
      q.qualityFlag = r.qualityFlag;
      q.microTrace = r.microTrace;
      if (r.qualityFlag === 'verified') verifiedCount += 1;
      else if (r.qualityFlag === 'key_mismatch') mismatchCount += 1;
      else unverifiedCount += 1;
    });

    await renderCustomIngestPreview();

    if (summaryEl) {
      summaryEl.hidden = false;
      summaryEl.className = `rubric-audit-summary${mismatchCount > 0 ? ' is-warning' : ' is-ok'}`;
      summaryEl.textContent = `Kết quả kiểm tra AI: ✓ ${verifiedCount} khớp đáp án · ⚠️ ${mismatchCount} nghi lệch đáp án · ℹ️ ${unverifiedCount} chưa rõ`;
    }

    toastFn(
      mismatchCount > 0
        ? `⚠️ Phát hiện ${mismatchCount} câu nghi lệch đáp án — xem thẻ màu đỏ để kiểm tra lại!`
        : `✓ Đã kiểm tra xong ${customIngestQuestions.length} câu, khớp đáp án & đã cập nhật mức độ NB–VDC.`,
      mismatchCount > 0 ? 'warning' : 'success'
    );
  } catch (err) {
    toastFn(`Không thể chạy AI kiểm tra đáp án: ${err?.message || err}`, 'error');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '🔍 AI Kiểm tra Đáp án & Phân loại';
    }
  }
}

async function handleSaveAndPublishCustomExam() {
  const titleEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-title'));
  const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
  const durEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-duration'));
  const clsEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-class'));
  const rawEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('custom-exam-raw-text'));
  const harvestEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-allow-harvest'));
  const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-save-publish-custom-exam'));

  if (!customIngestQuestions.length && rawEl?.value?.trim()) {
    const { parseWordTextToQuestions, reattachDocxImagesToQuestions } = await loadExamIngest();
    customIngestQuestions = reattachDocxImagesToQuestions(
      parseWordTextToQuestions(rawEl.value, subjEl?.value || 'toan'),
      lastDocxImageMap
    );
  }
  if (!customIngestQuestions.length) {
    toastFn('Vui lòng dán nội dung đề hoặc tải file JSON và bấm Bóc tách trước khi lưu.', 'warning');
    return;
  }

  if (btn) btn.disabled = true;
  try {
    const scoreVisEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-score-visibility'));
    const answerVisEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-answer-visibility'));
    const shuffleQEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-force-shuffle-q'));
    const shuffleOptEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-force-shuffle-opt'));
    const allowRetakeEl = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-allow-retake'));

    const chosenCustomClassIds = getSelectedClassIdsForForm('custom');
    if (customScopeMode === 'multi' && chosenCustomClassIds.length === 0) {
      toastFn('Vui lòng chọn ít nhất 1 lớp học ở chế độ giao nhiều lớp.', 'warning');
      return;
    }
    if (customScopeMode === 'single' && chosenCustomClassIds.length === 0) {
      toastFn('Vui lòng chọn 1 lớp học hoặc chuyển sang chế độ Tự do.', 'warning');
      return;
    }

    const allowFreeAccess = customScopeMode === 'free'
      ? true
      : Boolean(/** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-allow-free-also'))?.checked);
    const randomDrawConfig = syncCustomExamRandomDrawUI();
    const payload = {
      title: titleEl?.value || 'Đề riêng của Giáo viên',
      subjectId: subjEl?.value || 'toan',
      durationMin: (() => {
        const raw = String(durEl?.value ?? '').trim();
        const n = Number(raw);
        return raw !== '' && Number.isFinite(n) && n >= 0 ? Math.min(300, Math.floor(n)) : 45;
      })(),
      classId: chosenCustomClassIds.length === 1 ? chosenCustomClassIds[0] : null,
      classIds: chosenCustomClassIds,
      allowFreeAccess,
      requireApproval: editingPublishedExam ? Boolean(editingPublishedExam.requireApproval) : false,
      allowSelectiveHarvest: harvestEl ? harvestEl.checked : true,
      scoreVisibility: scoreVisEl?.value || 'immediate',
      answerVisibility: answerVisEl?.value || (scoreVisEl?.value === 'after_release' ? 'after_release' : 'immediate'),
      forceShuffleQuestions: shuffleQEl ? shuffleQEl.checked : true,
      forceShuffleOptions: shuffleOptEl ? shuffleOptEl.checked : true,
      allowRetake: allowRetakeEl ? allowRetakeEl.checked : false,
      randomDrawConfig,
      questions: customIngestQuestions,
    };

    if (editingPublishedExam) {
      const { updatePublishedTeacherExam } = await loadExamIngest();
      const res = await updatePublishedTeacherExam(editingPublishedExam.id, {
        ...payload,
        existingAssignment: editingPublishedExam,
      });
      syncUpdatedAssignmentToLocalCache(res.assignmentDoc, res.addedClassIds, res.removedClassIds);
      const updatedDoc = res.assignmentDoc;
      if (titleEl) titleEl.value = '';
      if (rawEl) rawEl.value = '';
      lastDocxImageMap = {};
      cancelEditingPublishedExam();
      activeTeacherExamId = updatedDoc.id;
      toastFn(`✅ Đã cập nhật đề "${updatedDoc.title}" (Mã đề giữ nguyên: ${updatedDoc.code})!`, 'success');
      activateTeacherTab('assignments');
      await renderTeacherLmsScreen({ scope: 'assignments' });
      return;
    }

    const { saveTeacherCustomExam } = await loadExamIngest();
    const { teacherExamDoc, preparedQuestions } = await saveTeacherCustomExam(payload);

    let harvestMsg = '';
    if (teacherExamDoc.allowSelectiveHarvest) {
      const { publishContributedQuestionsToSystem } = await loadHarvester();
      const pubRes = await publishContributedQuestionsToSystem(teacherExamDoc, preparedQuestions);
      const varNote = pubRes.variantsInherited > 0 ? `, kế thừa 0-token ${pubRes.variantsInherited} câu đổi số` : '';
      harvestMsg = ` · Đưa ${pubRes.published} câu vào kho ứng viên (${pubRes.duplicates} câu trùng bỏ qua${varNote})`;
    }

    if (titleEl) titleEl.value = '';
    if (rawEl) rawEl.value = '';
    const drawChk = /** @type {HTMLInputElement|null} */ (document.getElementById('custom-exam-random-draw-enabled'));
    if (drawChk) drawChk.checked = false;
    customIngestQuestions = [];
    lastDocxImageMap = {};
    await renderCustomIngestPreview();
    activeTeacherExamId = teacherExamDoc.id;
    toastFn(`🎉 Đã lưu Đề riêng — Mã Đề 6 số: ${teacherExamDoc.code}${harvestMsg}`, 'success');
    await renderTeacherLmsScreen();
  } catch (err) {
    toastFn(err.message || 'Không lưu được đề riêng.', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

let latestGeoGebraQueueItems = [];

function buildGeoGebraPromptFromQueue(items) {
  const header = [
    'Hãy dựng file GeoGebra (.ggb) chuẩn bài giảng (tỉ lệ gốc 1:1 cho 3D; đúng hàm gốc & chỉnh tỉ lệ trục Ox:Oy cho 2D, KHÔNG nhân hệ số scale vào công thức, mở sẵn khung Algebra và thanh trượt tương tác) cho các câu Toán sau:',
    '',
  ];
  items.forEach((c, i) => {
    const mode = c.questionData?.geogebraMode === '3d' ? '3D' : '2D';
    header.push(`### ${i + 1}. [${c.id}] (${mode} · ${c.topicId || 'TOAN'} · ${c.levelId || ''})`);
    header.push(`- Đề bài: ${c.questionData?.question || ''}`);
    if (c.questionData?.explanation) {
      header.push(`- Lời giải: ${c.questionData.explanation}`);
    }
    header.push('');
  });
  return header.join('\n');
}

async function renderHarvesterAndErrataConsole() {
  const candWrap = document.getElementById('teacher-candidates-list');
  const errWrap = document.getElementById('teacher-errata-list');
  const ggbWrap = document.getElementById('admin-geogebra-queue-list');
  const badgeCand = document.getElementById('mod-badge-candidates');
  const badgeErr = document.getElementById('mod-badge-errata');
  const badgeGgb = document.getElementById('mod-badge-geogebra');
  const isAdminMod = isCurrentUserAdmin();
  if (!isAdminMod) {
    if (candWrap) candWrap.innerHTML = '';
    if (errWrap) errWrap.innerHTML = '';
    if (ggbWrap) ggbWrap.innerHTML = '';
    latestGeoGebraQueueItems = [];
    return;
  }

  const {
    fetchCandidateQuestions,
    manuallyPromoteOrRejectCandidate,
    updateCandidateGeoGebraQueue,
    deleteCandidateQuestion,
    purgeCandidateQuestions,
    fetchQuestionErrataReports,
    applyHotfixFromErrataReport,
    deleteQuestionErrataReport,
    purgeQuestionErrataReports,
  } = await loadHarvester();

  const candidates = (candWrap || ggbWrap) ? await fetchCandidateQuestions({}) : [];
  if (badgeCand) badgeCand.textContent = String(candidates.length);

  if (candWrap) {
    if (!candidates.length) {
      candWrap.innerHTML = '<p class="muted small">Chưa có câu ứng viên nào. Khi giáo viên đăng Đề riêng và bật cho phép chọn lọc, câu hỏi sẽ xuất hiện tại đây.</p>';
    } else {
      candWrap.innerHTML = '';
      if (isAdminMod) {
        const rejectedCount = candidates.filter((c) => String(c.status || '').startsWith('rejected_')).length;
        if (rejectedCount > 0) {
          const bar = document.createElement('div');
          bar.className = 'lms-inline-form';
          bar.style.marginBottom = '8px';
          const purgeBtn = document.createElement('button');
          purgeBtn.type = 'button';
          purgeBtn.className = 'btn btn--ghost btn--sm';
          purgeBtn.textContent = `🧹 Dọn ${rejectedCount} câu ứng viên đã loại`;
          purgeBtn.addEventListener('click', async () => {
            const ok = await confirmFn({
              title: 'Dọn kho ứng viên',
              message: `Xóa vĩnh viễn ${rejectedCount} câu ứng viên bị loại khỏi hệ thống?`,
            });
            if (!ok) return;
            try {
              const res = await purgeCandidateQuestions();
              toastFn(`🧹 Đã dọn ${res.deleted} câu ứng viên bị loại.`, 'success');
              await renderTeacherLmsScreen();
            } catch (err) {
              toastFn(err.message || 'Không thể dọn kho ứng viên.', 'error');
            }
          });
          bar.appendChild(purgeBtn);
          candWrap.appendChild(bar);
        }
      }
      candidates.slice(0, 20).forEach((c) => {
        const row = document.createElement('div');
        row.className = 'blueprint-draft-item';
        const statusMap = {
          candidate: '⏳ Chờ đủ ≥15 bài nộp',
          promoted: '🌟 Đã thăng hạng vào Kho chung',
          review_needed: '🔍 Chờ duyệt tay',
          rejected_duplicate: '♻️ Đã lọc (Trùng >80%)',
          rejected_low_rpb: '⚠️ Loại (r_pb < 0.15)',
          rejected_manual: '✕ Đã từ chối',
        };
        const m = c.metrics || {};
        const evalBadge = m.qualityFlag === 'key_mismatch'
          ? ' · ⚠️ Nghi lệch đáp án gốc'
          : (m.evalSource === 'ai_rubric'
            ? ` · 🤖 AI: ${c.levelId}`
            : (m.evalSource === 'inherited_variant' ? ` · 🧬 Kế thừa: ${c.levelId}` : ''));
        const metricStr = m.sampleSize > 0
          ? `N=${m.sampleSize} · p=${m.p} · r_pb=${m.rPb}${evalBadge}`
          : `SimHash=${c.simHash || '-'}${evalBadge}`;

        row.innerHTML = `
          <div class="blueprint-draft-item__head">
            <div>
              <strong><code>${escapeHtml(c.id)}</code></strong>
              <span class="badge">${escapeHtml(statusMap[c.status] || c.status)}</span>
              <small class="muted"> · ${escapeHtml(metricStr)}</small>
            </div>
            <div class="cand-actions" style="display:inline-flex;gap:4px"></div>
          </div>
          <div class="blueprint-draft-item__text"></div>
        `;
        const textDiv = row.querySelector('.blueprint-draft-item__text');
        if (textDiv) textDiv.textContent = c.questionData?.question || c.decisionNote || '';

        const act = row.querySelector('.cand-actions');
        if (act && isAdminMod && (c.status === 'review_needed' || c.status === 'candidate')) {
          const okBtn = document.createElement('button');
          okBtn.type = 'button';
          okBtn.className = 'btn btn--primary btn--sm';
          okBtn.textContent = '✓ Duyệt vào kho';
          okBtn.addEventListener('click', async () => {
            try {
              await manuallyPromoteOrRejectCandidate(c.id, 'promote');
              toastFn(`🌟 Đã đưa câu ${c.id} lên Lớp phủ Ngân hàng chung!`, 'success');
              await renderTeacherLmsScreen();
            } catch (err) {
              toastFn(err.message || 'Không duyệt được câu hỏi.', 'error');
            }
          });
          act.appendChild(okBtn);
        }
        if (act && isAdminMod && c.subjectId === 'toan') {
          const inQueue = Boolean(c.questionData?.needsGeoGebra);
          const hasGgb = Boolean(c.questionData?.geogebra?.file);
          const ggbBtn = document.createElement('button');
          ggbBtn.type = 'button';
          ggbBtn.className = 'btn btn--ghost btn--sm';
          ggbBtn.textContent = hasGgb ? '📐 Đã có GGB' : (inQueue ? '✓ Trong hàng đợi GGB' : '📐 Cần GeoGebra');
          ggbBtn.title = inQueue ? 'Gỡ khỏi hàng đợi GeoGebra' : 'Đưa câu Toán này vào hàng đợi dựng hình GeoGebra';
          ggbBtn.addEventListener('click', async () => {
            try {
              await updateCandidateGeoGebraQueue(c.id, { needsGeoGebra: !inQueue, mode: c.questionData?.geogebraMode || '2d' });
              toastFn(!inQueue ? `📐 Đã đưa ${c.id} vào hàng đợi GeoGebra.` : `Đã gỡ ${c.id} khỏi hàng đợi GeoGebra.`, 'success');
              await renderHarvesterAndErrataConsole();
            } catch (err) {
              toastFn(err.message || 'Không cập nhật được hàng đợi GeoGebra.', 'error');
            }
          });
          act.appendChild(ggbBtn);
        }
        if (act && isAdminMod) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn btn--ghost btn--sm';
          delBtn.textContent = '🗑️ Xóa';
          delBtn.title = 'Xóa vĩnh viễn câu ứng viên này (Chỉ Admin)';
          delBtn.addEventListener('click', async () => {
            const ok = await confirmFn({
              title: 'Xóa câu ứng viên',
              message: `Xóa vĩnh viễn câu ứng viên ${c.id}?`,
            });
            if (!ok) return;
            try {
              await deleteCandidateQuestion(c.id);
              toastFn(`🗑️ Đã xóa câu ứng viên ${c.id}.`, 'success');
              await renderTeacherLmsScreen();
            } catch (err) {
              toastFn(err.message || 'Không thể xóa câu ứng viên.', 'error');
            }
          });
          act.appendChild(delBtn);
        }
        candWrap.appendChild(row);
      });
    }
  }

  if (ggbWrap) {
    latestGeoGebraQueueItems = candidates.filter((c) => c.subjectId === 'toan' && c.questionData?.needsGeoGebra);
    if (badgeGgb) badgeGgb.textContent = String(latestGeoGebraQueueItems.length);
    if (!latestGeoGebraQueueItems.length) {
      ggbWrap.innerHTML = '<p class="muted small">Chưa có câu Toán nào trong hàng đợi GeoGebra. Giáo viên có thể tích "Cần hình minh họa GeoGebra" khi soạn câu môn Toán, hoặc Admin bấm "📐 Cần GeoGebra" ngay ở tab Ứng viên.</p>';
    } else {
      ggbWrap.innerHTML = '';
      latestGeoGebraQueueItems.forEach((c) => {
        const card = document.createElement('div');
        card.className = 'blueprint-draft-item';
        const curMode = c.questionData?.geogebraMode === '3d' ? '3d' : '2d';
        card.innerHTML = `
          <div class="blueprint-draft-item__head">
            <div>
              <strong>📐 <code>${escapeHtml(c.id)}</code></strong>
              <span class="badge">${escapeHtml(curMode.toUpperCase())}</span>
              <small class="muted"> · ${escapeHtml(c.topicId || 'TOAN')} · ${escapeHtml(c.levelId || '')}${c.examTitle ? ` · ${escapeHtml(c.examTitle)}` : ''}</small>
            </div>
            <div style="display:inline-flex;gap:4px">
              <button type="button" class="btn btn--ghost btn--sm btn-ggb-remove" title="Gỡ khỏi hàng đợi">✕ Gỡ</button>
            </div>
          </div>
          <div class="blueprint-draft-item__text ggb-q-text"></div>
          <div class="lms-inline-form" style="margin-top:6px;gap:6px;flex-wrap:wrap">
            <select class="input ggb-mode-sel" style="width:auto;min-width:95px" aria-label="Loại hình">
              <option value="2d">2D</option>
              <option value="3d">3D</option>
            </select>
            <input type="text" class="input ggb-file-inp" value="${escapeHtml(c.questionData?.geogebra?.file || '')}" placeholder="assets/geogebra/toan/.../cau.ggb" style="flex:1;min-width:210px" />
            <button type="button" class="btn btn--primary btn--sm btn-ggb-attach">🔗 Gắn .ggb &amp; Xong</button>
          </div>
        `;
        const qTextEl = card.querySelector('.ggb-q-text');
        if (qTextEl) qTextEl.textContent = c.questionData?.question || '';
        const modeSel = /** @type {HTMLSelectElement|null} */ (card.querySelector('.ggb-mode-sel'));
        if (modeSel) {
          modeSel.value = curMode;
          modeSel.addEventListener('change', async () => {
            try {
              await updateCandidateGeoGebraQueue(c.id, { mode: /** @type {'2d'|'3d'} */ (modeSel.value) });
              await renderHarvesterAndErrataConsole();
            } catch (err) {
              toastFn(err.message || 'Không đổi được loại hình.', 'error');
            }
          });
        }
        card.querySelector('.btn-ggb-attach')?.addEventListener('click', async () => {
          const fileVal = /** @type {HTMLInputElement|null} */ (card.querySelector('.ggb-file-inp'))?.value.trim() || '';
          if (!fileVal) {
            toastFn('Vui lòng nhập đường dẫn file dạng assets/geogebra/.../*.ggb', 'warning');
            return;
          }
          try {
            await updateCandidateGeoGebraQueue(c.id, {
              file: fileVal,
              mode: /** @type {'2d'|'3d'} */ (modeSel?.value || curMode),
            });
            toastFn(`🔗 Đã gắn ${fileVal} cho câu ${c.id} và hoàn tất hàng đợi!`, 'success');
            await renderHarvesterAndErrataConsole();
          } catch (err) {
            toastFn(err.message || 'Không gắn được file GeoGebra.', 'error');
          }
        });
        card.querySelector('.btn-ggb-remove')?.addEventListener('click', async () => {
          try {
            await updateCandidateGeoGebraQueue(c.id, { needsGeoGebra: false });
            toastFn(`Đã gỡ ${c.id} khỏi hàng đợi GeoGebra.`, 'info');
            await renderHarvesterAndErrataConsole();
          } catch (err) {
            toastFn(err.message || 'Không gỡ được khỏi hàng đợi.', 'error');
          }
        });
        ggbWrap.appendChild(card);
      });
    }
  }

  if (errWrap) {
    const reports = await fetchQuestionErrataReports();
    const openReports = reports.filter((r) => r.status !== 'resolved');
    if (badgeErr) badgeErr.textContent = String(openReports.length);
    const resolvedCount = reports.length - openReports.length;
    errWrap.innerHTML = '';

    if (isAdminMod && resolvedCount > 0) {
      const bar = document.createElement('div');
      bar.className = 'lms-inline-form';
      bar.style.marginBottom = '8px';
      const purgeRepBtn = document.createElement('button');
      purgeRepBtn.type = 'button';
      purgeRepBtn.className = 'btn btn--ghost btn--sm';
      purgeRepBtn.textContent = `🧹 Dọn ${resolvedCount} báo lỗi đã xử lý`;
      purgeRepBtn.addEventListener('click', async () => {
        const ok = await confirmFn({
          title: 'Dọn báo lỗi đã xử lý',
          message: `Xóa vĩnh viễn ${resolvedCount} báo lỗi đã xử lý khỏi hệ thống?`,
        });
        if (!ok) return;
        try {
          const res = await purgeQuestionErrataReports({ includeOpen: false });
          toastFn(`🧹 Đã dọn ${res.deleted} báo lỗi đã xử lý.`, 'success');
          await renderTeacherLmsScreen();
        } catch (err) {
          toastFn(err.message || 'Không thể dọn báo lỗi.', 'error');
        }
      });
      bar.appendChild(purgeRepBtn);
      errWrap.appendChild(bar);
    }

    if (!openReports.length) {
      const emptyP = document.createElement('p');
      emptyP.className = 'muted small';
      emptyP.textContent = 'Không có báo lỗi câu hỏi nào đang chờ xử lý.';
      errWrap.appendChild(emptyP);
    } else {
      openReports.slice(0, 15).forEach((rep) => {
        const card = document.createElement('div');
        card.className = 'blueprint-draft-item';
        card.innerHTML = `
          <div class="blueprint-draft-item__head">
            <div>
              <strong>🚩 <code>${escapeHtml(rep.questionId)}</code></strong>
              <span class="badge badge--warn">${escapeHtml(rep.issueType)}</span>
            </div>
          </div>
          <div class="small muted rep-note"></div>
          ${isAdminMod ? `<div class="lms-inline-form" style="margin-top:4px">
            <input type="text" class="input rep-topic" value="${escapeHtml(rep.currentTopicId || '')}" placeholder="Mã CĐ (VD: HHKG)" style="max-width:110px" />
            <select class="input rep-level" style="max-width:85px">
              <option value="NB">NB</option>
              <option value="TH">TH</option>
              <option value="VD">VD</option>
              <option value="VDC">VDC</option>
            </select>
            <button type="button" class="btn btn--primary btn--sm btn-apply-hotfix">⚡ Cập nhật nóng</button>
            <button type="button" class="btn btn--ghost btn--sm btn-delete-report" title="Xóa vĩnh viễn báo lỗi này">🗑️ Xóa</button>
          </div>` : '<p class="small muted" style="margin:4px 0 0">Đang chờ Admin kiểm duyệt &amp; cập nhật kho chung.</p>'}
        `;
        const noteEl = card.querySelector('.rep-note');
        if (noteEl) noteEl.textContent = rep.note || rep.questionSnapshot?.question || '';
        const lvSel = /** @type {HTMLSelectElement|null} */ (card.querySelector('.rep-level'));
        if (lvSel) lvSel.value = rep.currentLevelId || 'TH';

        card.querySelector('.btn-apply-hotfix')?.addEventListener('click', async () => {
          const newTopic = /** @type {HTMLInputElement} */ (card.querySelector('.rep-topic')).value.trim().toUpperCase();
          const newLevel = /** @type {HTMLSelectElement} */ (card.querySelector('.rep-level')).value;
          try {
            const res = await applyHotfixFromErrataReport(rep, { topicId: newTopic, levelId: newLevel });
            toastFn(`⚡ Đã cập nhật nóng câu ${rep.questionId} sang pack ${res.newPackId}!`, 'success');
            await renderTeacherLmsScreen();
          } catch (err) {
            toastFn(err.message || 'Lỗi cập nhật nóng.', 'error');
          }
        });

        card.querySelector('.btn-delete-report')?.addEventListener('click', async () => {
          const ok = await confirmFn({
            title: 'Xóa báo lỗi câu hỏi',
            message: `Xóa vĩnh viễn báo lỗi cho câu ${rep.questionId}?`,
          });
          if (!ok) return;
          try {
            await deleteQuestionErrataReport(rep.id);
            toastFn(`🗑️ Đã xóa báo lỗi câu ${rep.questionId}.`, 'success');
            await renderTeacherLmsScreen();
          } catch (err) {
            toastFn(err.message || 'Không thể xóa báo lỗi.', 'error');
          }
        });

        errWrap.appendChild(card);
      });
    }
  }
}

function buildScoreDistributionSvg(submissions) {
  const buckets = [
    { label: '< 3.5', count: 0, color: '#fb7185' },
    { label: '3.5–5', count: 0, color: '#f97316' },
    { label: '5–6.5', count: 0, color: '#fbbf24' },
    { label: '6.5–8', count: 0, color: '#6ea0ff' },
    { label: '8–10', count: 0, color: '#4ade80' },
  ];
  submissions.forEach((s) => {
    const sc = Number(s.score) || 0;
    if (sc < 3.5) buckets[0].count += 1;
    else if (sc < 5) buckets[1].count += 1;
    else if (sc < 6.5) buckets[2].count += 1;
    else if (sc < 8) buckets[3].count += 1;
    else buckets[4].count += 1;
  });

  const maxCount = Math.max(1, ...buckets.map((b) => b.count));
  const w = 360;
  const h = 156;
  const barW = 44;
  const gap = 22;
  const startX = 24;
  const baseY = 126;
  const maxBarH = 92;

  const barsSvg = buckets
    .map((b, i) => {
      const x = startX + i * (barW + gap);
      const bh = Math.max(b.count > 0 ? 8 : 2, Math.round((b.count / maxCount) * maxBarH));
      const y = baseY - bh;
      const pct = submissions.length ? Math.round((b.count / submissions.length) * 100) : 0;
      return `
        <g>
          <rect x="${x}" y="${y}" width="${barW}" height="${bh}" rx="6" fill="${b.color}" opacity="${b.count > 0 ? '0.92' : '0.22'}" />
          <text x="${x + barW / 2}" y="${y - 6}" text-anchor="middle" fill="currentColor" font-size="11" font-weight="700">${b.count} (${pct}%)</text>
          <text x="${x + barW / 2}" y="${baseY + 18}" text-anchor="middle" fill="currentColor" opacity="0.7" font-size="11">${b.label}</text>
        </g>
      `;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" width="100%" height="156" role="img" aria-label="Biểu đồ phổ điểm học sinh">
      <line x1="16" y1="${baseY}" x2="${w - 16}" y2="${baseY}" stroke="currentColor" opacity="0.18" />
      ${barsSvg}
    </svg>
  `;
}

function getFilteredSubmissionsByClass() {
  const all = [...(lastAnalyzedSubmissions || [])];
  if (analyticsClassFilter === 'all') return all;
  return all.filter((s) => resolveSubmissionClass(s, lastAnalyzedExam, cachedTeacherClassesMap).classId === analyticsClassFilter);
}

function getMissingRosterForCurrentFilter() {
  const targetDocs = analyticsClassFilter !== 'all'
    ? [cachedTeacherClassesMap.get(analyticsClassFilter)].filter(Boolean)
    : lastExamClassDocs;
  if (!targetDocs.length) return [];
  const subsByClass = getFilteredSubmissionsByClass();
  const missing = [];
  targetDocs.forEach((clsDoc) => {
    const clsSubs = subsByClass.filter((s) => resolveSubmissionClass(s, lastAnalyzedExam, cachedTeacherClassesMap).classId === clsDoc.id);
    const analysis = analyzeRosterSubmissionStatus(clsDoc, clsSubs);
    analysis.missingRoster.forEach((m) => {
      missing.push({
        isMissing: true,
        studentCode: m.studentCode,
        studentName: m.studentName,
        studentEmail: '',
        classId: clsDoc.id,
        className: clsDoc.name || '',
      });
    });
  });
  return missing;
}

function getFilteredSortedSubmissions() {
  const search = (/** @type {HTMLInputElement|null} */ (document.getElementById('analytics-search-input'))?.value || '').trim().toLowerCase();
  const filter = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-filter-select'))?.value || 'all';
  const sort = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-sort-select'))?.value || 'score_desc';

  if (filter === 'missing') {
    let miss = getMissingRosterForCurrentFilter();
    if (search) {
      miss = miss.filter((m) =>
        String(m.studentName || '').toLowerCase().includes(search) ||
        String(m.studentCode || '').toLowerCase().includes(search)
      );
    }
    return miss;
  }

  let list = getFilteredSubmissionsByClass();
  if (search) {
    list = list.filter((s) =>
      String(s.studentName || '').toLowerCase().includes(search) ||
      String(s.studentEmail || '').toLowerCase().includes(search) ||
      String(s.studentCode || '').toLowerCase().includes(search)
    );
  }
  if (filter === 'good') list = list.filter((s) => resolveSubmissionScore(s, analyticsScoreMode) >= 8);
  else if (filter === 'mid') list = list.filter((s) => { const sc = resolveSubmissionScore(s, analyticsScoreMode); return sc >= 5 && sc < 8; });
  else if (filter === 'low') list = list.filter((s) => resolveSubmissionScore(s, analyticsScoreMode) < 5);
  else if (filter === 'warn') list = list.filter((s) => (Number(s.tabSwitches) || 0) > 0);

  if (sort === 'score_asc') list.sort((a, b) => resolveSubmissionScore(a, analyticsScoreMode) - resolveSubmissionScore(b, analyticsScoreMode));
  else if (sort === 'time_asc') list.sort((a, b) => (a.durationSec || 0) - (b.durationSec || 0));
  else if (sort === 'name_asc') list.sort((a, b) => String(a.studentName || '').localeCompare(String(b.studentName || ''), 'vi'));
  else list.sort((a, b) => resolveSubmissionScore(b, analyticsScoreMode) - resolveSubmissionScore(a, analyticsScoreMode));

  if (filter === 'with_missing') {
    let miss = getMissingRosterForCurrentFilter();
    if (search) {
      miss = miss.filter((m) =>
        String(m.studentName || '').toLowerCase().includes(search) ||
        String(m.studentCode || '').toLowerCase().includes(search)
      );
    }
    return [...list, ...miss];
  }

  return list;
}

async function openStudentSubmissionDetail(sub, overrideExam = null) {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('student-detail-dialog'));
  const titleEl = document.getElementById('student-detail-title');
  const subEl = document.getElementById('student-detail-sub');
  const bodyEl = document.getElementById('student-detail-body');
  if (!dialog || !bodyEl) return;

  const targetExam = overrideExam || lastAnalyzedExam;
  const clsInfo = resolveSubmissionClass(sub, targetExam, cachedTeacherClassesMap);
  if (titleEl) titleEl.textContent = `📝 Bài làm: ${sub.studentName || 'Học sinh'}`;
  if (subEl) subEl.textContent = `${sub.studentEmail || ''}${clsInfo.className ? ` · Lớp: ${clsInfo.className}` : ''} · Đề: ${targetExam?.title || ''}`;

  bodyEl.innerHTML = '<p class="muted small" style="padding:12px">⏳ Đang tải chi tiết từng câu hỏi của bài làm...</p>';
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  document.body.classList.add('is-locked');

  let questions = [];
  if (targetExam) {
    try {
      questions = await loadAssignmentQuestionsWithAnswersForTeacher(targetExam);
    } catch { /* ignore */ }
  }

  let currentFilter = 'all';
  const paintSheet = () => {
    bodyEl.innerHTML = analytics.renderStudentAttemptSheetHtml({
      sub,
      exam: targetExam,
      questions,
      filterMode: currentFilter,
      scoreMode: analyticsViewMode === 'class' ? analyticsClassScoreMode : analyticsScoreMode,
    });
    renderKaTeXSafe(bodyEl);
    bodyEl.querySelectorAll('[data-azota-sheet-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentFilter = /** @type {HTMLElement} */ (btn).dataset.azotaSheetFilter || 'all';
        paintSheet();
      });
    });
  };
  paintSheet();
}

function rerenderAnalyticsTableOnly() {
  const tbody = document.getElementById('teacher-analytics-tbody');
  if (!tbody) return;
  const list = getFilteredSortedSubmissions();

  if (!list.length) {
    const emptyMsg = lastAnalyzedSubmissions.length === 0
      ? 'Chưa có học sinh nào nộp bài cho đề thi này.'
      : 'Không có học sinh nào khớp bộ lọc.';
    tbody.innerHTML = `<tr><td colspan="8" class="muted small" style="text-align:center;padding:14px">${emptyMsg}</td></tr>`;
    return;
  }

  tbody.innerHTML = '';
  list.forEach((s, idx) => {
    const tr = document.createElement('tr');
    if (s.isMissing) {
      tr.innerHTML = `
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(s.studentCode)} · ${escapeHtml(s.studentName || 'Học sinh')}</strong><br><small class="muted">Trong danh sách lớp</small></td>
        <td><span class="badge">${escapeHtml(s.className || '—')}</span></td>
        <td><span class="badge badge--warn">⏳ Chưa nộp</span></td>
        <td>—</td>
        <td>—</td>
        <td>—</td>
        <td>—</td>
      `;
      tbody.appendChild(tr);
      return;
    }
    const sc = resolveSubmissionScore(s, analyticsScoreMode);
    const tabs = Number(s.tabSwitches) || 0;
    const focusLoss = Number(s.focusLossCount) || 0;
    const totalAlerts = tabs + focusLoss;
    const isRejected = s.approvalStatus === 'rejected';
    const clsInfo = resolveSubmissionClass(s, lastAnalyzedExam, cachedTeacherClassesMap);
    const badgeCls = isRejected ? 'status-badge--low' : (sc >= 8 ? 'status-badge--good' : sc >= 5 ? 'status-badge--mid' : 'status-badge--low');
    const cheatWarn = isRejected
      ? '<span class="badge badge--bad">Đã hủy bài</span>'
      : totalAlerts > 0
        ? `<span class="badge badge--warn" title="Chuyển tab: ${tabs} lần · Mất tiêu điểm cửa sổ: ${focusLoss} lần">⚠️ ${tabs} tab${focusLoss > 0 ? ` · ${focusLoss} blur` : ''}</span>`
        : '<span class="small muted">Ổn định</span>';
    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td><button type="button" class="azota-link-btn btn-student-360">${s.studentCode ? `${escapeHtml(s.studentCode)} · ` : ''}${escapeHtml(s.studentName)}</button><br><small class="muted">${escapeHtml(s.studentEmail)}</small></td>
      <td><span class="badge">${escapeHtml(clsInfo.className)}</span></td>
      <td><span class="status-badge ${badgeCls}">${isRejected ? '0 đ (Hủy)' : `${sc} đ`}</span></td>
      <td>${Number(s.correct) || 0}/${Number(s.total) || 0}</td>
      <td>${Math.floor((Number(s.durationSec) || 0) / 60)}p ${(Number(s.durationSec) || 0) % 60}s</td>
      <td>${cheatWarn}</td>
      <td style="display:flex;gap:4px;flex-wrap:wrap">
        <button type="button" class="btn btn--ghost btn--sm btn-student-detail">👁️ Xem bài</button>
        <button type="button" class="btn btn--ghost btn--sm btn-student-reset" title="Xóa bài nộp cũ để cho riêng học sinh này làm lại">🔄 Cho làm lại</button>
        ${(tabs >= 3 || isRejected) ? `<button type="button" class="btn btn--ghost btn--sm btn-toggle-sub-approval">${isRejected ? 'Khôi phục' : 'Hủy bài'}</button>` : ''}
      </td>
    `;
    tr.querySelector('.btn-student-360')?.addEventListener('click', () => {
      openStudent360Profile({
        studentCode: s.studentCode || '',
        studentUid: s.studentUid || s.id || '',
        studentName: s.studentName || 'Học sinh',
        studentEmail: s.studentEmail || '',
        classId: clsInfo.classId !== '__free__' ? clsInfo.classId : null,
      });
    });
    tr.querySelector('.btn-student-detail')?.addEventListener('click', () => openStudentSubmissionDetail(s));
    tr.querySelector('.btn-student-reset')?.addEventListener('click', async () => {
      const ok = await confirmFn({
        title: 'Cho học sinh làm lại bài?',
        message: `Xóa kết quả đã nộp của "${s.studentName}" ở đề "${lastAnalyzedExam?.title || ''}" để học sinh có thể vào làm lại từ đầu?`,
        okText: 'Cho làm lại',
      });
      if (!ok) return;
      try {
        await resetStudentSubmission(lastAnalyzedExam?.id, s.studentUid || s.id);
        toastFn(`🔄 Đã mở lại lượt thi cho ${s.studentName}.`, 'success');
        await renderTeacherExamAnalytics(lastAnalyzedExam);
      } catch (err) {
        toastFn(err?.message || 'Không thể mở lại lượt làm bài.', 'error');
      }
    });
    tr.querySelector('.btn-toggle-sub-approval')?.addEventListener('click', async () => {
      try {
        const nextStatus = isRejected ? 'approved' : 'rejected';
        await setSubmissionApprovalStatus(lastAnalyzedExam?.id, s.studentUid || s.id, nextStatus);
        s.approvalStatus = nextStatus;
        rerenderAnalyticsTableOnly();
        toastFn(nextStatus === 'rejected' ? `Đã hủy kết quả của ${s.studentName}.` : `Đã khôi phục kết quả của ${s.studentName}.`, 'info');
      } catch (err) {
        toastFn(err.message || 'Không cập nhật được trạng thái bài nộp.', 'error');
      }
    });
    tbody.appendChild(tr);
  });
}

function rerenderAnalyticsExamCurrentView() {
  if (!lastAnalyzedExam) return;
  if (analyticsSubTab === 'students') {
    rerenderAnalyticsTableOnly();
  } else {
    renderTeacherExamAnalytics(lastAnalyzedExam);
  }
}

let analyticsReqSeq = 0;

async function prepareAnalytics(wrap, reqId) {
  try {
    await loadAnalytics();
    return reqId === analyticsReqSeq;
  } catch {
    if (reqId === analyticsReqSeq) wrap.textContent = 'Không tải được thống kê. Chọn lại tab để thử lại.';
    return false;
  }
}

async function renderTeacherExamAnalytics(exam) {
  const wrap = document.getElementById('teacher-ai-analytics-panel');
  if (!wrap) return;

  if (!exam) {
    wrap.innerHTML = '<p class="muted small">Chưa có đề thi nào để thống kê. Hãy tạo đề ở tab Ma trận hoặc Đưa đề riêng.</p>';
    return;
  }

  // Tự động chạy bù chấm mức độ AI ngầm nếu đề công khai của GV còn câu chưa qua Bộ sườn (VD: GV tắt tab sớm lúc vừa đăng)
  if (exam.isCustomTeacherExam && exam.allowSelectiveHarvest !== false) {
    loadHarvester()
      .then(({ ensurePublicExamRubricEvaluated }) => ensurePublicExamRubricEvaluated(exam.id))
      .catch(() => {});
  }

  const reqId = ++analyticsReqSeq;
  if (!await prepareAnalytics(wrap, reqId)) return;
  const examClassIds = getAssignmentClassIds(exam);
  let [{ submissions, report }, fetchedClassDocs] = await Promise.all([
    fetchSubmissionsAndAnalyzeClass(exam.id, exam),
    Promise.all(
      examClassIds.map((cid) =>
        cachedTeacherClassesMap.has(cid)
          ? Promise.resolve(cachedTeacherClassesMap.get(cid))
          : fetchClassByIdForStudent(cid).catch(() => null)
      )
    ),
  ]);
  if (reqId !== analyticsReqSeq) return;

  // Tự động chấm ngầm các bài làm đang chờ chấm (`gradingStatus === 'submitted'`) ngay khi Giáo viên mở Bảng điểm
  if (Array.isArray(submissions) && submissions.some((s) => s.gradingStatus === 'submitted')) {
    try {
      await regradeAssignmentSubmissions(exam.id, exam);
      if (reqId !== analyticsReqSeq) return;
      const refreshed = await fetchSubmissionsAndAnalyzeClass(exam.id, exam);
      submissions = refreshed.submissions;
      report = refreshed.report;
    } catch (err) {
      console.warn('[teacher-ui] Tự động chấm bù bài chờ chấm lỗi:', err);
    }
  }
  const validClassDocs = fetchedClassDocs.filter(Boolean);
  validClassDocs.forEach((c) => cachedTeacherClassesMap.set(c.id, c));
  lastExamClassDocs = validClassDocs;
  const classDoc = analyticsClassFilter !== 'all'
    ? (cachedTeacherClassesMap.get(analyticsClassFilter) || validClassDocs[0] || null)
    : (validClassDocs.length === 1 ? validClassDocs[0] : null);

  lastAnalyzedExam = exam;
  lastAnalyzedReport = report;
  lastAnalyzedSubmissions = submissions;
  if (exam?.id && Array.isArray(submissions)) {
    knownSubmissionCountByExamId.set(exam.id, submissions.length);
  }

  // Xây dựng so sánh liên lớp & cập nhật dropdown lọc lớp
  const classCompareStats = analytics.buildClassComparisonStats(exam, submissions, cachedTeacherClassesMap, analyticsScoreMode);
  const clsFilterEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-class-filter-select'));
  if (clsFilterEl) {
    if (classCompareStats.length >= 2) {
      clsFilterEl.hidden = false;
      clsFilterEl.innerHTML = '<option value="all">🏫 Tất cả các lớp</option>' +
        classCompareStats.map((st) => `<option value="${escapeHtml(st.classId)}">${escapeHtml(st.className)} (${st.submittedCount})</option>`).join('');
      if (analyticsClassFilter !== 'all' && !classCompareStats.some((st) => st.classId === analyticsClassFilter)) {
        analyticsClassFilter = 'all';
      }
      clsFilterEl.value = analyticsClassFilter;
    } else {
      clsFilterEl.hidden = true;
      analyticsClassFilter = 'all';
    }
  }

  const scopedSubs = getFilteredSubmissionsByClass();
  const rosterAnalysis = analyzeRosterSubmissionStatus(classDoc, scopedSubs);
  lastExamRosterAnalysis = rosterAnalysis;

  const scores = scopedSubs.map((s) => resolveSubmissionScore(s, analyticsScoreMode));
  const avgScore = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2) : '0.00';
  const maxScore = scores.length ? Math.max(...scores).toFixed(2) : '—';
  const minScore = scores.length ? Math.min(...scores).toFixed(2) : '—';
  const passCount = scores.filter((sc) => sc >= 5).length;
  const passRate = scores.length ? Math.round((passCount / scores.length) * 100) : 0;

  const topWrongBarsHtml = report.topWrongQuestions.length > 0
    ? report.topWrongQuestions
        .slice(0, 6)
        .map((q) => `
          <div class="wrong-bar-row">
            <div style="display:flex;justify-content:space-between;font-size:12px">
              <span><strong>Câu ${escapeHtml(q.shortId)}</strong></span>
              <span class="text-bad"><strong>${q.wrongRatePercent}% sai</strong> (${q.wrongCount} HS)</span>
            </div>
            <div class="wrong-bar-track"><div class="wrong-bar-fill" style="width:${Math.min(100, q.wrongRatePercent)}%"></div></div>
          </div>
        `)
        .join('')
    : '<p class="muted small">Chưa có câu sai nổi bật.</p>';

  const isBasicExam = exam.analyticsTier === 'basic'
    || (exam.isCustomTeacherExam && exam.allowSelectiveHarvest === false);

  const deepAnalyticsBlockHtml = isBasicExam
    ? `
    <div class="lms-box" style="margin-bottom:12px">
      <span class="small muted">ℹ️ Đề thi này đang ở <strong>chế độ Cơ bản</strong> (không đóng góp câu hỏi vào ngân hàng chung) nên chỉ hiển thị điểm số, phổ điểm và thống kê câu sai cơ bản.</span>
    </div>`
    : `
    <div class="ai-result-card" style="margin-bottom:12px">
      <p class="ai-result-card__desc" style="margin:0 0 8px">${escapeHtml(report.pedagogicalAdvice)}</p>
      <div class="lms-cluster-grid">
        <div class="lms-cluster-box is-good">
          <strong>🌟 Giỏi (≥ 8.0đ): ${report.clusters.good.length} HS</strong>
          <small>${report.clusters.good.map((s) => escapeHtml(s.studentName)).join(', ') || 'Chưa có'}</small>
        </div>
        <div class="lms-cluster-box is-mid">
          <strong>📘 Khá / TB (5.0–7.9đ): ${report.clusters.mid.length} HS</strong>
          <small>${report.clusters.mid.map((s) => escapeHtml(s.studentName)).join(', ') || 'Chưa có'}</small>
        </div>
        <div class="lms-cluster-box is-risk">
          <strong>🚨 Cần hỗ trợ (&lt; 5.0đ): ${report.clusters.risk.length} HS</strong>
          <small>${report.clusters.risk.map((s) => escapeHtml(s.studentName)).join(', ') || 'Không có'}</small>
        </div>
      </div>
    </div>`;

  const subTabNavHtml = `
    <div class="analytics-subtabs" role="tablist" aria-label="Chi tiết thống kê đề thi">
      <button type="button" class="btn btn--sm ${analyticsSubTab === 'students' ? 'btn--primary' : 'btn--ghost'}" data-azota-subtab="students">👥 Bảng kết quả HS (${scopedSubs.length})</button>
      <button type="button" class="btn btn--sm ${analyticsSubTab === 'questions' ? 'btn--primary' : 'btn--ghost'}" data-azota-subtab="questions">🧩 Ma trận câu hỏi &amp; % Đáp án</button>
      <button type="button" class="btn btn--sm ${analyticsSubTab === 'distribution' ? 'btn--primary' : 'btn--ghost'}" data-azota-subtab="distribution">📊 Phổ điểm &amp; Phân loại</button>
    </div>
  `;

  let subTabBodyHtml = '';
  if (analyticsSubTab === 'students') {
    const missingNow = getMissingRosterForCurrentFilter();
    const warnNow = scopedSubs.filter((s) => (Number(s.tabSwitches) || 0) > 0).length;
    const totalExpectedNow = scopedSubs.length + missingNow.length;
    const curFilterVal = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-filter-select'))?.value || 'all';
    subTabBodyHtml = `
      ${renderExamRosterAndControlsHtml({ exam, rosterAnalysis, classDoc, privacyMode: csvPrivacyMode })}
      ${deepAnalyticsBlockHtml}
      <div class="azota-status-tabs">
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          <button type="button" class="btn btn--sm ${curFilterVal === 'with_missing' ? 'btn--primary' : 'btn--ghost'}" data-azota-quick-filter="with_missing">Tất cả (${totalExpectedNow})</button>
          <button type="button" class="btn btn--sm ${curFilterVal === 'all' ? 'btn--primary' : 'btn--ghost'}" data-azota-quick-filter="all">✅ Đã nộp (${scopedSubs.length})</button>
          <button type="button" class="btn btn--sm ${curFilterVal === 'missing' ? 'btn--primary' : 'btn--ghost'}" data-azota-quick-filter="missing">⏳ Chưa nộp (${missingNow.length})</button>
          <button type="button" class="btn btn--sm ${curFilterVal === 'warn' ? 'btn--primary' : 'btn--ghost'}" data-azota-quick-filter="warn">⚠️ Rời tab (${warnNow})</button>
        </div>
        ${missingNow.length > 0 ? '<button type="button" class="btn btn--ghost btn--sm" data-azota-copy-missing="1">📋 Copy HS chưa nộp (Zalo)</button>' : ''}
      </div>
      <div class="lms-table-wrap">
        <table class="lms-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Học sinh (bấm xem Hồ sơ 360°)</th>
              <th>Lớp</th>
              <th>Điểm</th>
              <th>Đúng</th>
              <th>Thời gian</th>
              <th>Giám sát</th>
              <th>Thao tác</th>
            </tr>
          </thead>
          <tbody id="teacher-analytics-tbody"></tbody>
        </table>
      </div>
      <div id="teacher-multi-exam-gradebook"></div>
    `;
  } else if (analyticsSubTab === 'questions') {
    subTabBodyHtml = '<div id="azota-question-matrix-host"><p class="muted small" style="padding:12px">⏳ Đang tải ma trận câu hỏi &amp; tỷ lệ chọn đáp án...</p></div>';
  } else {
    subTabBodyHtml = `
      <div class="analytics-charts-grid">
        <div class="analytics-chart-card">
          <strong class="small">📊 Phổ điểm lớp học</strong>
          ${buildScoreDistributionSvg(scopedSubs)}
        </div>
        <div class="analytics-chart-card">
          <strong class="small" style="display:block;margin-bottom:8px">🔥 Top câu học sinh sai nhiều nhất</strong>
          ${topWrongBarsHtml}
        </div>
      </div>
      ${analytics.renderGradeDistributionSummaryHtml(scopedSubs, analyticsScoreMode)}
    `;
  }

  wrap.innerHTML = `
    <div class="analytics-kpi-grid">
      <div class="analytics-kpi-card"><small>Số học sinh nộp bài</small><strong>${scopedSubs.length} HS</strong></div>
      <div class="analytics-kpi-card"><small>Điểm trung bình</small><strong>${avgScore} đ</strong></div>
      <div class="analytics-kpi-card"><small>Cao nhất / Thấp nhất</small><strong>${maxScore} / ${minScore}</strong></div>
      <div class="analytics-kpi-card"><small>Tỷ lệ đạt (≥ 5.0đ)</small><strong>${passRate}%</strong></div>
    </div>

    ${analytics.renderClassComparisonHtml(classCompareStats, analyticsClassFilter)}
    ${subTabNavHtml}
    ${subTabBodyHtml}
  `;

  wrap.querySelectorAll('[data-azota-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTab = /** @type {HTMLElement} */ (btn).dataset.azotaSubtab || 'students';
      if (analyticsSubTab === nextTab) return;
      analyticsSubTab = nextTab;
      renderTeacherExamAnalytics(exam);
    });
  });

  wrap.querySelectorAll('[data-azota-filter-class]').forEach((rowEl) => {
    rowEl.addEventListener('click', () => {
      const cid = /** @type {HTMLElement} */ (rowEl).dataset.azotaFilterClass || 'all';
      analyticsClassFilter = analyticsClassFilter === cid ? 'all' : cid;
      if (clsFilterEl) clsFilterEl.value = analyticsClassFilter;
      renderTeacherExamAnalytics(exam);
    });
  });

  if (analyticsSubTab === 'students') {
    rerenderAnalyticsTableOnly();
    wrap.querySelectorAll('[data-azota-quick-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = /** @type {HTMLElement} */ (btn).dataset.azotaQuickFilter || 'all';
        const filterSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-filter-select'));
        if (filterSel) filterSel.value = val;
        wrap.querySelectorAll('[data-azota-quick-filter]').forEach((b) => {
          const active = /** @type {HTMLElement} */ (b).dataset.azotaQuickFilter === val;
          b.classList.toggle('btn--primary', active);
          b.classList.toggle('btn--ghost', !active);
        });
        rerenderAnalyticsTableOnly();
      });
    });
    wrap.querySelector('[data-azota-copy-missing]')?.addEventListener('click', () => {
      const miss = getMissingRosterForCurrentFilter();
      const clsName = analyticsClassFilter !== 'all'
        ? (cachedTeacherClassesMap.get(analyticsClassFilter)?.name || '')
        : (classDoc?.name || '');
      const text = analytics.buildZaloMissingListText({
        examTitle: exam.title || exam.code,
        className: clsName,
        missingList: miss,
      });
      copyTextWithToast(text, `📋 Đã copy danh sách ${miss.length} học sinh chưa nộp để dán vào Zalo!`);
    });
  } else if (analyticsSubTab === 'questions') {
    const host = document.getElementById('azota-question-matrix-host');
    loadAssignmentQuestionsWithAnswersForTeacher(exam)
      .then((qs) => {
        if (reqId !== analyticsReqSeq || !host) return;
        const matrix = analytics.analyzeQuestionMatrix(qs, scopedSubs, exam.subjectId);
        const paintMatrix = () => {
          host.innerHTML = analytics.renderQuestionMatrixHtml(matrix, { sortMode: lastQuestionMatrixSort });
          renderKaTeXSafe(host);
          host.querySelector('[data-azota-q-sort]')?.addEventListener('change', (ev) => {
            lastQuestionMatrixSort = /** @type {HTMLSelectElement} */ (ev.target).value || 'wrong_desc';
            paintMatrix();
          });
        };
        paintMatrix();
      })
      .catch(() => {
        if (host) host.innerHTML = '<p class="muted small" style="padding:12px">Không tải được chi tiết câu hỏi của đề này.</p>';
      });
  }

  const triggerDownloadCsv = (csvContent, filePrefix) => {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filePrefix}_${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const buildClassMultiGradebook = async () => {
    const allExams = await fetchTeacherAssignments();
    const targetClsId = classDoc?.id || exam.classId || null;
    const classExams = targetClsId
      ? allExams.filter((e) => getAssignmentClassIds(e).includes(targetClsId))
      : [exam];
    const targetExams = classExams.length > 0 ? classExams : [exam];
    const submissionsByExam = {};
    await Promise.all(
      targetExams.map(async (ex) => {
        if (ex.id === exam.id) {
          submissionsByExam[ex.id] = targetClsId
            ? submissions.filter((s) => resolveSubmissionClass(s, ex, cachedTeacherClassesMap).classId === targetClsId)
            : submissions;
        } else {
          const res = await fetchSubmissionsAndAnalyzeClass(ex.id, ex).catch(() => ({ submissions: [] }));
          const rawSubs = res.submissions || [];
          submissionsByExam[ex.id] = targetClsId
            ? rawSubs.filter((s) => resolveSubmissionClass(s, ex, cachedTeacherClassesMap).classId === targetClsId)
            : rawSubs;
        }
      })
    );
    return buildMultiExamClassGradebook({ classDoc, assignments: targetExams, submissionsByExam, scoreMode: analyticsScoreMode });
  };

  wrap.querySelector('[data-gb-action="toggle-release"]')?.addEventListener('click', async () => {
    try {
      const nextReleased = !exam.resultsReleased;
      await releaseAssignmentResults(exam.id, nextReleased);
      exam.resultsReleased = nextReleased;
      toastFn(nextReleased ? '🔓 Đã công bố điểm & đáp án cho học sinh!' : '🔒 Đã khóa lại kết quả đề thi.', 'success');
      await renderTeacherExamAnalytics(exam);
    } catch (err) {
      toastFn(err.message || 'Không cập nhật được trạng thái công bố.', 'error');
    }
  });

  wrap.querySelector('[data-gb-action="regrade"]')?.addEventListener('click', async () => {
    const ok = await confirmFn({
      title: 'Chấm lại bảng điểm toàn lớp?',
      message: 'Hệ thống sẽ lấy đáp án mới nhất của đề thi và chấm lại toàn bộ bài làm đã nộp của học sinh.',
      okText: 'Chấm lại ngay',
    });
    if (!ok) return;
    try {
      const out = await regradeAssignmentSubmissions(exam.id, exam);
      toastFn(`🔄 Đã chấm lại xong ${out.updatedCount} bài làm!`, 'success');
      await renderTeacherExamAnalytics(exam);
    } catch (err) {
      toastFn(err.message || 'Không thể chấm lại bảng điểm.', 'error');
    }
  });

  wrap.querySelector('[data-gb-privacy-mode]')?.addEventListener('change', (e) => {
    syncPrivacyModeControls(/** @type {HTMLSelectElement} */ (e.target).value);
  });

  wrap.querySelectorAll('[data-gb-action="reassign-code"]').forEach((btnEl) => {
    btnEl.addEventListener('click', async () => {
      const btn = /** @type {HTMLButtonElement} */ (btnEl);
      const uid = btn.dataset.uid || '';
      const sel = /** @type {HTMLSelectElement|null} */ (wrap.querySelector(`[data-reassign-select="${CSS.escape(uid)}"]`));
      const nextCode = sel?.value || '';
      if (!uid || !nextCode) return;
      btn.disabled = true;
      try {
        const resolvedClassId =
          (analyticsClassFilter !== 'all' ? analyticsClassFilter : null) ||
          classDoc?.id ||
          exam.classId ||
          null;
        await reassignStudentRosterCode({
          classId: resolvedClassId,
          assignmentId: exam.id,
          studentUid: uid,
          newStudentCode: nextCode,
        });
        toastFn(`✓ Đã chuyển tài khoản sang mã ${nextCode}.`, 'success');
        await renderTeacherExamAnalytics(exam);
      } catch (err) {
        toastFn(err?.message || 'Không thể đổi mã học sinh.', 'error');
        btn.disabled = false;
      }
    });
  });

  wrap.querySelector('[data-gb-action="export-khkt-multi"]')?.addEventListener('click', async () => {
    try {
      const gradebook = await buildClassMultiGradebook();
      const includeNames = csvPrivacyMode === 'named';
      const csv = formatGradebookCsv(gradebook, { includeNames });
      triggerDownloadCsv(csv, includeNames ? 'GV_SoDiemDaDe_CoTen' : 'KHKT_SoDiemDaDe_AnDanh');
      toastFn(
        includeNames
          ? '📊 Đã xuất CSV Sổ Điểm Đa Đề (kèm Họ tên học sinh)!'
          : '📊 Đã xuất CSV Thực Nghiệm KHKT (ẩn danh HS01..)!',
        'success'
      );
    } catch (err) {
      toastFn(err.message || 'Không xuất được CSV đa đề.', 'error');
    }
  });

  if (classDoc) {
    const gbWrap = document.getElementById('teacher-multi-exam-gradebook');
    if (gbWrap) {
      buildClassMultiGradebook()
        .then((gb) => {
          lastMultiGradebook = gb;
          if (reqId === analyticsReqSeq) {
            gbWrap.innerHTML = renderMultiExamGradebookHtml(gb, { includeNames: csvPrivacyMode === 'named' });
          }
        })
        .catch(() => {});
    }
  } else {
    lastMultiGradebook = null;
  }
}

/**
 * Chế độ xem 2: Sổ Điểm Trực Tuyến Theo Lớp Học (kiểu Azota) + Hồ sơ học tập cá nhân HS.
 */
async function renderTeacherClassGradebookView() {
  const wrap = document.getElementById('teacher-ai-analytics-panel');
  if (!wrap) return;

  if (!cachedTeacherClasses.length) {
    cachedTeacherClasses = await fetchTeacherClasses().catch(() => []);
    cachedTeacherClassesMap = new Map(cachedTeacherClasses.map((c) => [c.id, c]));
  }
  const classDoc = cachedTeacherClasses.find((c) => c.id === activeGradebookClassId) || cachedTeacherClasses[0] || null;
  if (!classDoc) {
    wrap.innerHTML = '<p class="muted small" style="padding:12px">Bạn chưa tạo lớp học nào. Hãy tạo lớp ở tab Lớp học để xem Sổ điểm theo lớp.</p>';
    lastClassGradebookData = null;
    return;
  }
  activeGradebookClassId = classDoc.id;

  wrap.innerHTML = `<p class="muted small" style="padding:12px">⏳ Đang tổng hợp sổ điểm trực tuyến cho lớp ${escapeHtml(classDoc.name)}...</p>`;
  const reqId = ++analyticsReqSeq;
  if (!await prepareAnalytics(wrap, reqId)) return;
  const allExams = cachedTeacherAssignments.length ? cachedTeacherAssignments : await fetchTeacherAssignments();
  const candidateClassExams = allExams
    .filter((e) => getAssignmentClassIds(e).includes(classDoc.id) || (Array.isArray(e.historicalClassIds) && e.historicalClassIds.includes(classDoc.id)))
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));

  const submissionsByExam = {};
  await Promise.all(
    candidateClassExams.map(async (ex) => {
      const res = await fetchSubmissionsAndAnalyzeClass(ex.id, ex).catch(() => ({ submissions: [] }));
      submissionsByExam[ex.id] = (res.submissions || []).filter((s) => {
        const cls = resolveSubmissionClass(s, ex, cachedTeacherClassesMap);
        return cls.classId === classDoc.id || (getAssignmentClassIds(ex).length === 1 && getAssignmentClassIds(ex)[0] === classDoc.id);
      });
    })
  );
  if (reqId !== analyticsReqSeq) return;

  const allClassExams = candidateClassExams.filter(
    (ex) => getAssignmentClassIds(ex).includes(classDoc.id) || (submissionsByExam[ex.id] && submissionsByExam[ex.id].length > 0)
  );

  if (!selectedGradebookExamIds.length) {
    selectedGradebookExamIds = allClassExams.map((e) => e.id);
  } else {
    selectedGradebookExamIds = selectedGradebookExamIds.filter((id) => allClassExams.some((e) => e.id === id));
    if (!selectedGradebookExamIds.length && allClassExams.length) {
      selectedGradebookExamIds = allClassExams.map((e) => e.id);
    }
  }

  const chosenExams = allClassExams.filter((e) => selectedGradebookExamIds.includes(e.id));

  const gradebook = buildMultiExamClassGradebook({
    classDoc,
    assignments: chosenExams,
    submissionsByExam,
    scoreMode: analyticsClassScoreMode,
  });

  lastClassGradebookData = {
    classDoc,
    allClassExams,
    selectedExamIds: [...selectedGradebookExamIds],
    gradebook,
    submissionsByExam,
  };
  paintClassGradebookPanel();
}

function paintClassGradebookPanel() {
  const wrap = document.getElementById('teacher-ai-analytics-panel');
  if (!wrap || !lastClassGradebookData) return;
  const { classDoc, allClassExams, selectedExamIds, gradebook, submissionsByExam } = lastClassGradebookData;

  wrap.innerHTML = analytics.renderClassWorkspaceHtml({
    classDoc,
    activeTab: activeClassWorkspaceTab,
    allClassExams,
    selectedExamIds,
    gradebook,
    submissionsByExam,
    scoreMode: analyticsClassScoreMode,
    includeNames: csvPrivacyMode === 'named',
    studentFilter: activeClassStudentFilter,
  });

  // Chuyển 3 tab con trong Không gian Lớp học
  wrap.querySelectorAll('[data-cls-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeClassWorkspaceTab = /** @type {HTMLElement} */ (btn).dataset.clsTab || 'exams';
      paintClassGradebookPanel();
    });
  });

  // Lọc học sinh trong Tab Học sinh lớp
  wrap.querySelectorAll('[data-cls-stu-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeClassStudentFilter = /** @type {HTMLElement} */ (btn).dataset.clsStuFilter || 'all';
      paintClassGradebookPanel();
    });
  });

  // Tab Đề của lớp: Xem kết quả đề đã lọc sẵn lớp này
  wrap.querySelectorAll('[data-cls-open-exam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const examId = /** @type {HTMLElement} */ (btn).dataset.clsOpenExam || '';
      const exam = allClassExams.find((e) => e.id === examId);
      if (!exam) return;
      activeTeacherExamId = exam.id;
      analyticsClassFilter = classDoc.id;
      analyticsSubTab = 'students';
      const examSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-exam-select'));
      if (examSel) examSel.value = exam.id;
      switchAnalyticsViewMode('exam');
      await renderTeacherExamAnalytics(exam);
    });
  });

  // Tab Đề của lớp: Xuất bảng điểm riêng lớp này cho 1 đề cụ thể
  wrap.querySelectorAll('[data-cls-export-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const examId = /** @type {HTMLElement} */ (btn).dataset.clsExportExam || '';
      const exam = allClassExams.find((e) => e.id === examId);
      if (!exam) return;
      const subs = submissionsByExam[examId] || [];
      const includeNames = csvPrivacyMode === 'named';
      const csv = formatSingleExamCsv({
        exam,
        submissions: subs,
        classDocsMap: cachedTeacherClassesMap,
        includeNames,
        includeMissingRoster: true,
        scoreMode: analyticsClassScoreMode,
        filterClassId: classDoc.id,
      });
      downloadCsvBlob(csv, `${includeNames ? 'GV' : 'KHKT'}_${String(classDoc.name || 'Lop').replace(/\s+/g, '')}_${exam.code}`);
      toastFn(`📥 Đã xuất bảng điểm lớp ${classDoc.name} cho đề "${exam.title}"!`, 'success');
    });
  });

  // Tab Đề của lớp: Copy danh sách HS chưa nộp gửi Zalo
  wrap.querySelectorAll('[data-cls-copy-missing]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const examId = /** @type {HTMLElement} */ (btn).dataset.clsCopyMissing || '';
      const exam = allClassExams.find((e) => e.id === examId);
      if (!exam) return;
      const subs = submissionsByExam[examId] || [];
      const { missingRoster } = analyzeRosterSubmissionStatus(classDoc, subs);
      const text = analytics.buildZaloMissingListText({
        examTitle: exam.title || exam.code,
        className: classDoc.name || '',
        missingList: missingRoster,
      });
      copyTextWithToast(text, `📋 Đã copy danh sách ${missingRoster.length} HS chưa nộp đề "${exam.title}"!`);
    });
  });

  wrap.querySelectorAll('[data-azota-gb-exam]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const checkedIds = [...wrap.querySelectorAll('[data-azota-gb-exam]:checked')]
        .map((el) => /** @type {HTMLInputElement} */ (el).dataset.azotaGbExam)
        .filter(Boolean);
      selectedGradebookExamIds = checkedIds;
      await renderTeacherClassGradebookView();
    });
  });

  wrap.querySelectorAll('[data-azota-gb-select]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const mode = /** @type {HTMLElement} */ (btn).dataset.azotaGbSelect;
      if (mode === 'latest5') {
        selectedGradebookExamIds = allClassExams.slice(-5).map((e) => e.id);
      } else {
        selectedGradebookExamIds = allClassExams.map((e) => e.id);
      }
      await renderTeacherClassGradebookView();
    });
  });

  wrap.querySelectorAll('[data-azota-open-profile]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = /** @type {HTMLElement} */ (btn).dataset.azotaOpenProfile || '';
      const row = gradebook.rows.find((r) => r.studentCode === code);
      openStudent360Profile({
        studentCode: code,
        studentUid: row?.studentUid || '',
        studentName: row?.studentName || code,
        studentEmail: '',
        classId: classDoc.id,
      });
    });
  });

  wrap.querySelectorAll('[data-azota-open-attempt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const el = /** @type {HTMLElement} */ (btn);
      const examId = el.dataset.azotaOpenAttempt || '';
      const uid = el.dataset.azotaStudentUid || '';
      const code = el.dataset.azotaStudentCode || '';
      const ex = gradebook.exams.find((e) => e.id === examId);
      const subs = submissionsByExam[examId] || [];
      const sub = subs.find((s) => (uid && (s.studentUid === uid || s.id === uid)) || (code && String(s.studentCode || '').toUpperCase() === code));
      if (sub && ex) openStudentSubmissionDetail(sub, ex);
    });
  });
}

function downloadCsvBlob(csvContent, prefix) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${prefix}_${Date.now()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Xây dựng danh bạ Học sinh toàn cục từ tất cả các lớp của Giáo viên + bài nộp hiện có.
 */
function buildGlobalStudentDirectory() {
  const entries = new Map();
  cachedTeacherClasses.forEach((cls) => {
    const roster = cls.rosterMap && typeof cls.rosterMap === 'object' ? cls.rosterMap : {};
    const members = cls.membersMap && typeof cls.membersMap === 'object' ? cls.membersMap : {};
    const codeToMember = new Map();
    Object.entries(members).forEach(([uid, m]) => {
      const code = String(m?.studentCode || '').trim().toUpperCase();
      if (code) codeToMember.set(code, { uid, ...m });
    });

    Object.entries(roster).forEach(([rawCode, fullName]) => {
      const code = String(rawCode || '').trim().toUpperCase();
      const mem = codeToMember.get(code);
      const key = `${cls.id}::${code}`;
      entries.set(key, {
        studentCode: code,
        studentUid: mem?.uid || '',
        studentName: String(fullName || mem?.name || code).trim(),
        studentEmail: mem?.email || '',
        classId: cls.id,
        className: cls.name || '',
      });
    });

    Object.entries(members).forEach(([uid, m]) => {
      if (m?.status === 'rejected') return;
      const code = String(m?.studentCode || '').trim().toUpperCase();
      const key = code ? `${cls.id}::${code}` : `${cls.id}::uid_${uid}`;
      if (!entries.has(key)) {
        entries.set(key, {
          studentCode: code,
          studentUid: uid,
          studentName: String(m?.name || 'Học sinh').trim(),
          studentEmail: m?.email || '',
          classId: cls.id,
          className: cls.name || '',
        });
      }
    });
  });

  (lastAnalyzedSubmissions || []).forEach((s) => {
    const uid = s.studentUid || s.id || '';
    if (!uid) return;
    const exists = [...entries.values()].some((e) => e.studentUid === uid);
    if (!exists) {
      const cls = resolveSubmissionClass(s, lastAnalyzedExam, cachedTeacherClassesMap);
      entries.set(`sub::${uid}`, {
        studentCode: String(s.studentCode || '').trim().toUpperCase(),
        studentUid: uid,
        studentName: String(s.studentName || 'Học sinh').trim(),
        studentEmail: s.studentEmail || '',
        classId: cls.classId !== '__free__' ? cls.classId : null,
        className: cls.className || 'Tự do',
      });
    }
  });

  return [...entries.values()];
}

function renderGlobalStudentSearchSuggestions(rawQuery) {
  const box = document.getElementById('global-student-search-results');
  if (!box) return;
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const dir = buildGlobalStudentDirectory();
  const hits = dir
    .filter((st) =>
      st.studentName.toLowerCase().includes(q) ||
      st.studentCode.toLowerCase().includes(q) ||
      st.studentEmail.toLowerCase().includes(q) ||
      st.className.toLowerCase().includes(q)
    )
    .slice(0, 12);

  if (!hits.length) {
    box.innerHTML = '<div class="small muted" style="padding:8px 10px">Không tìm thấy học sinh nào khớp từ khóa.</div>';
    box.hidden = false;
    return;
  }

  box.innerHTML = hits.map((st, idx) => `
    <button type="button" class="global-student-item" data-gstu-idx="${idx}">
      <div>
        <strong>${st.studentCode ? `${escapeHtml(st.studentCode)} · ` : ''}${escapeHtml(st.studentName)}</strong>
        ${st.studentEmail ? `<small class="muted"> (${escapeHtml(st.studentEmail)})</small>` : ''}
      </div>
      <span class="badge badge--info">${escapeHtml(st.className || 'Tự do')}</span>
    </button>
  `).join('');
  box.hidden = false;

  box.querySelectorAll('[data-gstu-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(/** @type {HTMLElement} */ (btn).dataset.gstuIdx);
      const chosen = hits[idx];
      box.hidden = true;
      if (chosen) openStudent360Profile(chosen);
    });
  });
}

/**
 * Mở Hồ sơ Học sinh 360° riêng biệt (xuyên suốt tất cả đề của lớp + đề tự do em đó làm).
 */
async function openStudent360Profile({ studentCode = '', studentUid = '', studentName = '', studentEmail = '', classId = null }) {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('student-detail-dialog'));
  const titleEl = document.getElementById('student-detail-title');
  const subEl = document.getElementById('student-detail-sub');
  const bodyEl = document.getElementById('student-detail-body');
  if (!dialog || !bodyEl) return;

  const classDoc = classId ? cachedTeacherClassesMap.get(classId) || null : null;
  if (titleEl) titleEl.textContent = `👤 Hồ sơ 360°: ${studentName || studentCode || 'Học sinh'}`;
  if (subEl) subEl.textContent = `${studentCode ? `Mã HS: ${studentCode} · ` : ''}Lớp: ${classDoc?.name || 'Tự do'}${studentEmail ? ` · ${studentEmail}` : ''}`;
  bodyEl.innerHTML = '<p class="muted small" style="padding:12px">⏳ Đang tổng hợp toàn bộ lịch sử bài kiểm tra &amp; tiến độ của học sinh...</p>';

  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  document.body.classList.add('is-locked');

  const allExams = cachedTeacherAssignments.length ? cachedTeacherAssignments : await fetchTeacherAssignments();
  const normCode = String(studentCode || '').trim().toUpperCase();
  const normName = String(studentName || '').trim().toLowerCase();

  // Lấy các đề thuộc lớp của HS + các đề tự do gần nhất (tối đa 30 đề để tải nhanh)
  const relevantExams = allExams
    .filter((ex) => {
      const cids = getAssignmentClassIds(ex);
      const histIds = Array.isArray(ex.historicalClassIds) ? ex.historicalClassIds : [];
      if (classDoc && (cids.includes(classDoc.id) || histIds.includes(classDoc.id))) return true;
      if (cids.length === 0) return true; // đề tự do
      return false;
    })
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0))
    .slice(-30);

  const subEntries = await Promise.all(
    relevantExams.map(async (ex) => {
      const res = await fetchSubmissionsAndAnalyzeClass(ex.id, ex).catch(() => ({ submissions: [] }));
      return { ex, subs: res.submissions || [] };
    })
  );

  const items = [];
  const wrongFreq = new Map();
  let totalTabSwitches = 0;
  const matchedSubmissions = new Map();

  subEntries.forEach(({ ex, subs }) => {
    const cids = getAssignmentClassIds(ex);
    const isFreeExam = cids.length === 0;
    const match = subs.find((s) =>
      (studentUid && (s.studentUid === studentUid || s.id === studentUid)) ||
      (normCode && String(s.studentCode || '').trim().toUpperCase() === normCode) ||
      (normName && String(s.studentName || '').trim().toLowerCase() === normName)
    );
    if (!match && !(classDoc && cids.includes(classDoc.id))) return;

    const scopedClassSubs = classDoc
      ? subs.filter((s) => resolveSubmissionClass(s, ex, cachedTeacherClassesMap).classId === classDoc.id || (cids.length === 1 && cids[0] === classDoc.id))
      : subs;
    const classScores = scopedClassSubs.map((s) => resolveSubmissionScore(s, 'latest'));
    const classAvg = classScores.length
      ? Math.round((classScores.reduce((a, b) => a + b, 0) / classScores.length) * 100) / 100
      : null;

    if (match) {
      matchedSubmissions.set(ex.id, { ex, sub: match });
      totalTabSwitches += Number(match.tabSwitches) || 0;
      (Array.isArray(match.wrongIds) ? match.wrongIds : []).forEach((wid) => {
        const parts = String(wid).split('-');
        const label = parts.length >= 3 ? `${parts[1] || ''}-${parts[2] || ''}` : String(wid).slice(-12);
        wrongFreq.set(label, (wrongFreq.get(label) || 0) + 1);
      });
    }

    items.push({
      examId: ex.id,
      title: ex.title || ex.code,
      isFreeExam,
      scopeLabel: isFreeExam ? 'Đề tự do' : (cids.length > 1 ? `Chung ${cids.length} lớp` : 'Đề lớp'),
      submitted: Boolean(match),
      firstScore: match ? resolveSubmissionScore(match, 'first') : null,
      bestScore: match ? resolveSubmissionScore(match, 'best') : null,
      latestScore: match ? resolveSubmissionScore(match, 'latest') : null,
      attemptCount: Array.isArray(match?.attemptHistory) ? match.attemptHistory.length : (match ? 1 : 0),
      durationSec: match ? (Number(match.durationSec) || 0) : 0,
      tabSwitches: match ? (Number(match.tabSwitches) || 0) : 0,
      classAvg,
    });
  });

  const validScores = items.filter((i) => i.submitted && Number.isFinite(i.latestScore)).map((i) => i.latestScore);
  const avgScore = validScores.length
    ? Math.round((validScores.reduce((a, b) => a + b, 0) / validScores.length) * 100) / 100
    : null;
  const weakTopics = [...wrongFreq.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);

  // Tra xếp hạng nếu đang có sổ điểm của lớp đó
  let rank = null;
  let classSize = classDoc?.rosterMap ? Object.keys(classDoc.rosterMap).length : null;
  if (lastClassGradebookData?.classDoc?.id === classDoc?.id && lastClassGradebookData?.gradebook?.rows) {
    const foundRow = lastClassGradebookData.gradebook.rows.find((r) => r.studentCode === normCode);
    if (foundRow?.rank) rank = foundRow.rank;
    classSize = lastClassGradebookData.gradebook.rows.length;
  }

  const profile = {
    studentCode: normCode,
    studentUid,
    studentName: studentName || normCode || 'Học sinh',
    studentEmail,
    classId: classDoc?.id || null,
    className: classDoc?.name || 'Tự do',
    avgScore,
    rank,
    classSize,
    totalTabSwitches,
    weakTopics,
    items,
  };
  lastOpenedStudent360Profile = profile;

  let curFilter = 'all';
  const paint360 = () => {
    bodyEl.innerHTML = analytics.renderStudent360ModalHtml({ profile, filterMode: curFilter });
    bodyEl.querySelectorAll('[data-s360-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        curFilter = /** @type {HTMLElement} */ (btn).dataset.s360Filter || 'all';
        paint360();
      });
    });
    bodyEl.querySelector('[data-s360-action="copy-zalo"]')?.addEventListener('click', () => {
      const msg = analytics.buildZaloParentReportText(profile);
      copyTextWithToast(msg, `📋 Đã copy báo cáo của em ${profile.studentName} để gửi Zalo Phụ huynh!`);
    });
    bodyEl.querySelector('[data-s360-action="export-csv"]')?.addEventListener('click', () => {
      const csv = formatStudentPersonalReportCsv(profile);
      downloadCsvBlob(csv, `PhieuDiem_${String(profile.studentCode || profile.studentName).replace(/\s+/g, '')}`);
      toastFn(`📥 Đã xuất phiếu điểm cá nhân của ${profile.studentName}!`, 'success');
    });
    bodyEl.querySelectorAll('[data-s360-open-attempt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const eid = /** @type {HTMLElement} */ (btn).dataset.s360OpenAttempt || '';
        const pair = matchedSubmissions.get(eid);
        if (pair) openStudentSubmissionDetail(pair.sub, pair.ex);
      });
    });
  };
  paint360();
}

function syncExportCenterModalUI() {
  document.querySelectorAll('#export-template-picker [data-export-tpl]').forEach((card) => {
    const active = /** @type {HTMLElement} */ (card).dataset.exportTpl === selectedExportTemplate;
    card.classList.toggle('is-active', active);
  });
  const examOpts = document.getElementById('export-opts-exam');
  const matOpts = document.getElementById('export-opts-matrix');
  if (examOpts) examOpts.hidden = selectedExportTemplate !== 'exam_scores';
  if (matOpts) matOpts.hidden = selectedExportTemplate !== 'exam_question_matrix';
}

function openExportCenterModal() {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('export-center-dialog'));
  if (!dialog) {
    exportClassReportCsv('exam_all');
    return;
  }
  selectedExportTemplate = analyticsViewMode === 'class' ? 'class_gradebook' : 'exam_scores';
  const privSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('export-privacy-select'));
  if (privSel) privSel.value = csvPrivacyMode;
  syncExportCenterModalUI();
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  document.body.classList.add('is-locked');
}

async function executeExportCenterAction() {
  const format = /** @type {HTMLSelectElement|null} */ (document.getElementById('export-format-select'))?.value || 'csv';
  const privacy = /** @type {HTMLSelectElement|null} */ (document.getElementById('export-privacy-select'))?.value || csvPrivacyMode;
  const includeNames = privacy === 'named';
  syncPrivacyModeControls(privacy);

  const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-confirm-export-center'));
  if (btn) btn.disabled = true;
  try {
    if (selectedExportTemplate === 'student_report') {
      if (!lastOpenedStudent360Profile) {
        toastFn('Hãy gõ tên 1 học sinh vào thanh "Tra cứu nhanh học sinh" ở trên để mở Hồ sơ 360° trước khi xuất.', 'warning');
        return;
      }
      const csv = formatStudentPersonalReportCsv(lastOpenedStudent360Profile);
      const prefix = `PhieuDiem_${String(lastOpenedStudent360Profile.studentCode || lastOpenedStudent360Profile.studentName).replace(/\s+/g, '')}`;
      if (format === 'xlsx') {
        await exportWorkbookXlsx({
          sheets: [{ name: lastOpenedStudent360Profile.studentName || 'PhieuDiem', rows: csvTextToRows(csv) }],
          filename: `${prefix}_${Date.now()}.xlsx`,
        });
      } else {
        downloadCsvBlob(csv, prefix);
      }
      toastFn(`📥 Đã xuất phiếu điểm riêng của ${lastOpenedStudent360Profile.studentName}!`, 'success');
      return;
    }

    if (selectedExportTemplate === 'class_gradebook') {
      let gbData = lastClassGradebookData;
      if (!gbData?.gradebook?.rows?.length && activeGradebookClassId) {
        await renderTeacherClassGradebookView();
        gbData = lastClassGradebookData;
      }
      const gb = gbData?.gradebook || lastMultiGradebook;
      if (!gb || !gb.rows?.length) {
        toastFn('Chưa có dữ liệu sổ điểm lớp. Hãy chọn tab "Sổ điểm theo Lớp học" và chọn lớp trước.', 'warning');
        return;
      }
      const csv = formatGradebookCsv(gb, { includeNames });
      const prefix = `${includeNames ? 'GV_SoDiemLop' : 'KHKT_SoDiemLop'}_${String(gbData?.classDoc?.name || 'Lop').replace(/\s+/g, '')}`;
      if (format === 'xlsx') {
        await exportWorkbookXlsx({
          sheets: [{ name: `SoDiem_${gbData?.classDoc?.name || 'Lop'}`, rows: csvTextToRows(csv) }],
          filename: `${prefix}_${Date.now()}.xlsx`,
        });
      } else {
        downloadCsvBlob(csv, prefix);
      }
      toastFn('📒 Đã xuất Sổ điểm lớp theo tập đề đã chọn!', 'success');
      return;
    }

    if (!lastAnalyzedExam) {
      toastFn('Chưa có đề thi nào đang được chọn để xuất dữ liệu.', 'warning');
      return;
    }

    if (selectedExportTemplate === 'exam_question_matrix') {
      const qs = await loadAssignmentQuestionsWithAnswersForTeacher(lastAnalyzedExam);
      if (!qs.length) {
        toastFn('Không tải được danh sách câu hỏi của đề này.', 'warning');
        return;
      }
      const binaryMode = Boolean(/** @type {HTMLInputElement|null} */ (document.getElementById('export-opt-binary-matrix'))?.checked);
      const csv = formatQuestionMatrixCsv({
        exam: lastAnalyzedExam,
        questions: qs,
        submissions: lastAnalyzedSubmissions,
        classDocsMap: cachedTeacherClassesMap,
        includeNames,
        binaryMode,
        filterClassId: analyticsClassFilter,
      });
      const prefix = `${includeNames ? 'GV' : 'KHKT'}_MaTranCauHoi_${lastAnalyzedExam.code}`;
      if (format === 'xlsx') {
        await exportWorkbookXlsx({
          sheets: [{ name: `MaTran_${lastAnalyzedExam.code}`, rows: csvTextToRows(csv) }],
          filename: `${prefix}_${Date.now()}.xlsx`,
        });
      } else {
        downloadCsvBlob(csv, prefix);
      }
      toastFn('🧩 Đã xuất Ma trận chi tiết từng câu (HS × Câu 1..N)!', 'success');
      return;
    }

    // Mẫu 1: Bảng điểm theo 1 Đề thi
    const includeMissing = Boolean(/** @type {HTMLInputElement|null} */ (document.getElementById('export-opt-include-missing'))?.checked);
    const splitSheets = Boolean(/** @type {HTMLInputElement|null} */ (document.getElementById('export-opt-split-sheets'))?.checked);
    const onlyFiltered = Boolean(/** @type {HTMLInputElement|null} */ (document.getElementById('export-opt-only-filtered-class'))?.checked);
    const targetFilter = onlyFiltered ? analyticsClassFilter : 'all';

    const mainCsv = formatSingleExamCsv({
      exam: lastAnalyzedExam,
      submissions: lastAnalyzedSubmissions,
      classDocsMap: cachedTeacherClassesMap,
      includeNames,
      includeMissingRoster: includeMissing,
      scoreMode: analyticsScoreMode,
      filterClassId: targetFilter,
    });
    const prefix = `${includeNames ? 'GV_BangDiem' : 'KHKT_BangDiem'}_${lastAnalyzedExam.code}`;

    if (format === 'xlsx') {
      const sheets = [{ name: 'TongHop', rows: csvTextToRows(mainCsv) }];
      if (splitSheets && targetFilter === 'all') {
        const stats = analytics.buildClassComparisonStats(lastAnalyzedExam, lastAnalyzedSubmissions, cachedTeacherClassesMap, analyticsScoreMode);
        if (stats.length >= 2) {
          stats.forEach((st) => {
            const clsCsv = formatSingleExamCsv({
              exam: lastAnalyzedExam,
              submissions: lastAnalyzedSubmissions,
              classDocsMap: cachedTeacherClassesMap,
              includeNames,
              includeMissingRoster: includeMissing,
              scoreMode: analyticsScoreMode,
              filterClassId: st.classId,
            });
            sheets.push({ name: st.className || st.classId, rows: csvTextToRows(clsCsv) });
          });
        }
      }
      await exportWorkbookXlsx({ sheets, filename: `${prefix}_${Date.now()}.xlsx` });
      toastFn(`📥 Đã xuất Excel (${sheets.length} sheet) cho đề "${lastAnalyzedExam.title}"!`, 'success');
    } else {
      downloadCsvBlob(mainCsv, prefix);
      toastFn(`📥 Đã xuất CSV bảng điểm đề "${lastAnalyzedExam.title}"!`, 'success');
    }
  } catch (err) {
    toastFn(err?.message || 'Không thể xuất dữ liệu lúc này.', 'error');
  } finally {
    if (btn) btn.disabled = false;
    const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('export-center-dialog'));
    if (dialog?.open && typeof dialog.close === 'function') dialog.close();
    document.body.classList.remove('is-locked');
  }
}

/**
 * Fallback giữ tương thích nếu có chỗ nào gọi trực tiếp exportClassReportCsv.
 */
async function exportClassReportCsv(action = 'exam_all') {
  selectedExportTemplate = action === 'class_gradebook' ? 'class_gradebook' : 'exam_scores';
  await executeExportCenterAction();
}

/**
 * Dựng Cây Tri Thức Đa Tầng 5 Miền (Lớp 10-11-12), 5 Trục Phẩm Chất ĐGNL (EMA + Delta),
 * Sổ Theo Dõi Nhận Thức (Cognitive Watchlist) và Phiếu Nhận Xét Tiến Trình (Lazy-load Gemini).
 */
/* --------------------------------------------------------------------------
   TRÌNH SOẠN / SỬA TRỰC QUAN CÂU HỎI (VISUAL QUESTION EDITOR + ẢNH + KATEX)
   -------------------------------------------------------------------------- */

let qeEditingIndex = -1;
let qeQuestionImage = '';
let qeOptionsState = [
  { text: '', image: '' },
  { text: '', image: '' },
  { text: '', image: '' },
  { text: '', image: '' },
];
let qeCorrectOptIndex = 0;
let qeStatementsState = [
  { id: 'a', text: '', answer: true },
  { id: 'b', text: '', answer: false },
  { id: 'c', text: '', answer: true },
  { id: 'd', text: '', answer: false },
];
let qeActiveInput = null;

function renderQuestionEditorLiveMath() {
  const preview = document.getElementById('qe-math-preview');
  const qEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('qe-question'));
  if (!preview) return;
  preview.textContent = qEl?.value || '(Nhập nội dung câu hỏi để xem trước công thức...)';
  if (typeof window.renderMathInElement === 'function') {
    try {
      window.renderMathInElement(preview, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
        ],
        throwOnError: false,
      });
    } catch { /* ignore */ }
  }
}

function syncQuestionEditorImageUI() {
  const imgEl = /** @type {HTMLImageElement|null} */ (document.getElementById('qe-question-img-preview'));
  const clearBtn = document.getElementById('qe-question-img-clear');
  if (imgEl) {
    if (qeQuestionImage) {
      imgEl.src = qeQuestionImage;
      imgEl.hidden = false;
    } else {
      imgEl.removeAttribute('src');
      imgEl.hidden = true;
    }
  }
  if (clearBtn) clearBtn.hidden = !qeQuestionImage;
}

function renderQuestionEditorOptions() {
  const wrap = document.getElementById('qe-options-list');
  if (!wrap) return;
  wrap.innerHTML = '';

  qeOptionsState.forEach((opt, i) => {
    const letter = String.fromCharCode(65 + i);
    const row = document.createElement('div');
    row.className = 'qe-opt-row';

    const main = document.createElement('div');
    main.className = 'qe-opt-row__main';

    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'qe-correct-opt';
    radio.checked = qeCorrectOptIndex === i;
    radio.title = `Chọn ${letter} là đáp án đúng`;
    radio.addEventListener('change', () => { qeCorrectOptIndex = i; });

    const lbl = document.createElement('strong');
    lbl.textContent = `${letter}.`;

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'input';
    inp.placeholder = `Nội dung phương án ${letter} (dán ảnh Ctrl+V hoặc dùng $...$)`;
    inp.value = opt.text || '';
    inp.addEventListener('focus', () => { qeActiveInput = inp; });
    inp.addEventListener('input', () => { qeOptionsState[i].text = inp.value; });
    inp.addEventListener('paste', async (ev) => {
      const items = ev.clipboardData?.items;
      if (!items) return;
      for (const it of items) {
        if (it.type.startsWith('image/')) {
          ev.preventDefault();
          const blob = it.getAsFile();
          if (blob) {
            try {
              const { compressImageFileToDataUrl } = await loadExamIngest();
              qeOptionsState[i].image = await compressImageFileToDataUrl(blob, { maxDim: 640, quality: 0.78 });
              renderQuestionEditorOptions();
              toastFn(`🖼️ Đã dán ảnh cho đáp án ${letter}.`, 'success');
            } catch (err) {
              toastFn(err.message || 'Không nén được ảnh.', 'error');
            }
          }
          break;
        }
      }
    });

    const imgLbl = document.createElement('label');
    imgLbl.className = 'btn btn--ghost btn--sm';
    imgLbl.style.cursor = 'pointer';
    imgLbl.textContent = '🖼️';
    imgLbl.title = `Gắn ảnh cho đáp án ${letter}`;
    const fileInp = document.createElement('input');
    fileInp.type = 'file';
    fileInp.accept = 'image/*';
    fileInp.hidden = true;
    fileInp.addEventListener('change', async () => {
      const f = fileInp.files?.[0];
      if (!f) return;
      try {
        const { compressImageFileToDataUrl } = await loadExamIngest();
        qeOptionsState[i].image = await compressImageFileToDataUrl(f, { maxDim: 640, quality: 0.78 });
        renderQuestionEditorOptions();
      } catch (err) {
        toastFn(err.message || 'Không đọc được ảnh.', 'error');
      }
      fileInp.value = '';
    });
    imgLbl.appendChild(fileInp);

    main.append(radio, lbl, inp, imgLbl);
    row.appendChild(main);

    if (opt.image) {
      const previewRow = document.createElement('div');
      previewRow.className = 'qe-img-row';
      const img = document.createElement('img');
      img.className = 'qe-img-preview';
      img.src = opt.image;
      img.alt = `Ảnh phương án ${letter}`;
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn--ghost btn--sm';
      rmBtn.textContent = '✕ Xóa ảnh';
      rmBtn.addEventListener('click', () => {
        qeOptionsState[i].image = '';
        renderQuestionEditorOptions();
      });
      previewRow.append(img, rmBtn);
      row.appendChild(previewRow);
    }

    wrap.appendChild(row);
  });
}

function renderQuestionEditorStatements() {
  const wrap = document.getElementById('qe-statements-list');
  if (!wrap) return;
  wrap.innerHTML = '';

  qeStatementsState.forEach((st, i) => {
    const row = document.createElement('div');
    row.className = 'qe-opt-row';
    const main = document.createElement('div');
    main.className = 'qe-opt-row__main';

    const lbl = document.createElement('strong');
    lbl.textContent = `${st.id})`;

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'input';
    inp.placeholder = `Mệnh đề ${st.id}...`;
    inp.value = st.text || '';
    inp.addEventListener('focus', () => { qeActiveInput = inp; });
    inp.addEventListener('input', () => { qeStatementsState[i].text = inp.value; });

    const sel = document.createElement('select');
    sel.className = 'input';
    sel.style.maxWidth = '92px';
    sel.innerHTML = '<option value="true">Đúng</option><option value="false">Sai</option>';
    sel.value = st.answer ? 'true' : 'false';
    sel.addEventListener('change', () => { qeStatementsState[i].answer = sel.value === 'true'; });

    main.append(lbl, inp, sel);
    row.appendChild(main);
    wrap.appendChild(row);
  });
}

function syncQuestionEditorPartVisibility(partNum) {
  const p = Number(partNum) === 2 ? 2 : Number(partNum) === 3 ? 3 : 1;
  const p1 = document.getElementById('qe-part1-wrap');
  const p2 = document.getElementById('qe-part2-wrap');
  const p3 = document.getElementById('qe-part3-wrap');
  if (p1) p1.hidden = p !== 1;
  if (p2) p2.hidden = p !== 2;
  if (p3) p3.hidden = p !== 3;
}

function openQuestionEditor(idx) {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('qeditor-dialog'));
  const titleEl = document.getElementById('qeditor-title');
  const partEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('qe-part'));
  const levelEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('qe-level'));
  const qEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('qe-question'));
  const shortEl = /** @type {HTMLInputElement|null} */ (document.getElementById('qe-short-answer'));
  const expEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('qe-explanation'));
  if (!dialog) return;

  qeEditingIndex = idx;
  const existing = idx >= 0 ? customIngestQuestions[idx] : null;
  if (titleEl) titleEl.textContent = existing ? `Chỉnh sửa Câu ${idx + 1}` : 'Thêm câu hỏi mới';

  const part = existing ? (existing.part || (existing.type === 'truefalse' ? 2 : existing.type === 'short' ? 3 : 1)) : 1;
  if (partEl) partEl.value = String(part);
  if (levelEl) levelEl.value = existing?.levelId || 'TH';
  if (qEl) qEl.value = existing?.question || '';
  if (expEl) expEl.value = existing?.explanation || '';
  qeQuestionImage = existing?.image || '';

  // Ô tích Cần hình GeoGebra: CHỈ hiện khi đang chọn môn Toán
  const customSubjVal = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'))?.value || 'toan';
  const isMathSubject = (existing?.subjectId || customSubjVal) === 'toan';
  const ggbWrapEl = document.getElementById('qe-geogebra-wrap');
  const ggbCheckEl = /** @type {HTMLInputElement|null} */ (document.getElementById('qe-needs-geogebra'));
  const ggbModeEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('qe-geogebra-mode'));
  if (ggbWrapEl) ggbWrapEl.hidden = !isMathSubject;
  if (ggbCheckEl) ggbCheckEl.checked = Boolean(isMathSubject && existing?.needsGeoGebra);
  if (ggbModeEl) {
    ggbModeEl.value = existing?.geogebraMode === '3d' ? '3d' : '2d';
    ggbModeEl.hidden = !(ggbCheckEl && ggbCheckEl.checked);
  }

  qeOptionsState = [0, 1, 2, 3].map((i) => {
    const src = existing?.options?.[i];
    return {
      text: typeof src === 'string' ? src : (src?.text || ''),
      image: typeof src === 'object' && src?.image ? src.image : '',
    };
  });
  qeCorrectOptIndex = typeof existing?.answer === 'number' ? existing.answer : 0;

  qeStatementsState = ['a', 'b', 'c', 'd'].map((id, i) => {
    const src = existing?.statements?.[i];
    return { id, text: src?.text || '', answer: src ? Boolean(src.answer) : i % 2 === 0 };
  });

  if (shortEl) {
    shortEl.value = Array.isArray(existing?.answer)
      ? existing.answer.join(' ; ')
      : (part === 3 && existing?.answer ? String(existing.answer) : '');
  }

  syncQuestionEditorPartVisibility(part);
  syncQuestionEditorImageUI();
  renderQuestionEditorOptions();
  renderQuestionEditorStatements();
  renderQuestionEditorLiveMath();

  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  document.body.classList.add('is-locked');
}

function initQuestionEditorEvents() {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('qeditor-dialog'));
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('qeditor-form'));
  const partEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('qe-part'));
  const qEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('qe-question'));
  if (!dialog || !form) return;

  const close = () => {
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
    document.body.classList.remove('is-locked');
  };

  document.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement|null} */ (e.target);
    if (target?.closest?.('[data-action="close-qeditor"]')) {
      close();
      return;
    }
    const snippetBtn = target?.closest?.('[data-math-snippet]');
    if (snippetBtn && dialog.open) {
      const snippet = /** @type {HTMLElement} */ (snippetBtn).dataset.mathSnippet || '';
      const active = /** @type {HTMLInputElement|HTMLTextAreaElement|null} */ (qeActiveInput || qEl);
      if (active) {
        const start = active.selectionStart ?? active.value.length;
        const end = active.selectionEnd ?? active.value.length;
        active.value = active.value.slice(0, start) + snippet + active.value.slice(end);
        active.dispatchEvent(new Event('input', { bubbles: true }));
        active.focus();
      }
    }
  });

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  dialog.addEventListener('close', () => document.body.classList.remove('is-locked'));

  partEl?.addEventListener('change', () => syncQuestionEditorPartVisibility(Number(partEl.value)));

  const ggbCheckEl = /** @type {HTMLInputElement|null} */ (document.getElementById('qe-needs-geogebra'));
  const ggbModeEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('qe-geogebra-mode'));
  ggbCheckEl?.addEventListener('change', () => {
    if (ggbModeEl) ggbModeEl.hidden = !ggbCheckEl.checked;
  });

  let liveMathTimer = null;
  qEl?.addEventListener('focus', () => { qeActiveInput = qEl; });
  qEl?.addEventListener('input', () => {
    clearTimeout(liveMathTimer);
    liveMathTimer = setTimeout(() => renderQuestionEditorLiveMath(), 200);
  });
  qEl?.addEventListener('paste', async (ev) => {
    const items = ev.clipboardData?.items;
    if (!items) return;
    for (const it of items) {
      if (it.type.startsWith('image/')) {
        ev.preventDefault();
        const blob = it.getAsFile();
        if (blob) {
          try {
            const { compressImageFileToDataUrl } = await loadExamIngest();
            qeQuestionImage = await compressImageFileToDataUrl(blob, { maxDim: 960, quality: 0.78 });
            syncQuestionEditorImageUI();
            toastFn('🖼️ Đã dán ảnh minh họa cho câu hỏi!', 'success');
          } catch (err) {
            toastFn(err.message || 'Không nén được ảnh.', 'error');
          }
        }
        break;
      }
    }
  });

  document.getElementById('qe-question-img-input')?.addEventListener('change', async (e) => {
    const inp = /** @type {HTMLInputElement} */ (e.target);
    const f = inp.files?.[0];
    if (!f) return;
    try {
      const { compressImageFileToDataUrl } = await loadExamIngest();
      qeQuestionImage = await compressImageFileToDataUrl(f, { maxDim: 960, quality: 0.78 });
      syncQuestionEditorImageUI();
    } catch (err) {
      toastFn(err.message || 'Không đọc được ảnh.', 'error');
    }
    inp.value = '';
  });

  document.getElementById('qe-question-img-clear')?.addEventListener('click', () => {
    qeQuestionImage = '';
    syncQuestionEditorImageUI();
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const part = Number(partEl?.value) === 2 ? 2 : Number(partEl?.value) === 3 ? 3 : 1;
    const levelId = /** @type {HTMLSelectElement|null} */ (document.getElementById('qe-level'))?.value || 'TH';
    const question = (qEl?.value || '').trim();
    const explanation = (/** @type {HTMLTextAreaElement|null} */ (document.getElementById('qe-explanation'))?.value || '').trim();
    if (!question) {
      toastFn('Vui lòng nhập nội dung câu hỏi.', 'warning');
      return;
    }

    const base = qeEditingIndex >= 0 ? { ...customIngestQuestions[qeEditingIndex] } : {};
    const nextQ = {
      ...base,
      part,
      type: part === 2 ? 'truefalse' : part === 3 ? 'short' : 'mcq',
      levelId,
      question,
      explanation,
      ...(qeQuestionImage ? { image: qeQuestionImage } : {}),
    };
    if (!qeQuestionImage) delete nextQ.image;

    if (part === 1) {
      nextQ.options = qeOptionsState.map((o, idx) => ({
        index: idx,
        text: (o.text || '').trim(),
        shuffle: true,
        ...(o.image ? { image: o.image } : {}),
      }));
      nextQ.answer = qeCorrectOptIndex;
      delete nextQ.statements;
    } else if (part === 2) {
      nextQ.statements = qeStatementsState.map((s) => ({
        id: s.id,
        text: (s.text || '').trim(),
        answer: Boolean(s.answer),
      }));
      nextQ.answer = nextQ.statements.map((s) => s.answer);
      delete nextQ.options;
    } else {
      const rawShort = (/** @type {HTMLInputElement|null} */ (document.getElementById('qe-short-answer'))?.value || '').trim();
      const ansList = rawShort.split(/\s*;\s*/).map((s) => s.trim()).filter(Boolean);
      if (!ansList.length) {
        toastFn('Vui lòng nhập ít nhất 1 đáp án cho câu Trả lời ngắn.', 'warning');
        return;
      }
      nextQ.answer = ansList;
      delete nextQ.options;
      delete nextQ.statements;
    }
    delete nextQ.missingAnswer;
    delete nextQ.answerWarning;
    delete nextQ.qualityFlag;
    delete nextQ.aiSuggestedAnswer;
    delete nextQ.microTrace;
    delete nextQ.rubricLevel;

    const curSubj = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'))?.value || 'toan';
    const isMathSubj = (nextQ.subjectId || curSubj) === 'toan';
    if (isMathSubj && ggbCheckEl?.checked) {
      nextQ.needsGeoGebra = true;
      nextQ.geogebraMode = ggbModeEl?.value === '3d' ? '3d' : '2d';
    } else {
      delete nextQ.needsGeoGebra;
      delete nextQ.geogebraMode;
    }

    if (qeEditingIndex >= 0) {
      customIngestQuestions[qeEditingIndex] = nextQ;
    } else {
      customIngestQuestions.push(nextQ);
    }

    renderCustomIngestPreview();
    close();
    toastFn('💾 Đã lưu câu hỏi vào danh sách đề!', 'success');
  });
}

/* --------------------------------------------------------------------------
   ADMIN: PHÊ DUYỆT & QUẢN LÝ YÊU CẦU CẤP QUYỀN GIÁO VIÊN
   -------------------------------------------------------------------------- */

async function renderAdminAiHealthCard() {
  const card = document.getElementById('admin-ai-health-card');
  const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-refresh-ai-health'));
  const user = getState('user');
  if (!card || !isAdminEmail(user?.email)) return;

  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Đang kiểm tra...';
  }
  try {
    const { fetchWorkerHealth } = await import('../core/ai-config.js');
    const res = await fetchWorkerHealth();
    card.replaceChildren();

    if (!res.reachable || !res.data) {
      const pill = document.createElement('div');
      pill.className = 'ai-health-pill is-red';
      pill.textContent = `🔴 Không kết nối được Worker (/health): ${res.error || 'Lỗi không xác định'}`;
      card.appendChild(pill);
      return;
    }

    const d = res.data;
    const kp = d.keyPool || {};
    const configured = Number(kp.configuredSlots) || 0;
    const healthy = Number(kp.healthySlots) || 0;
    const cooling = Number(kp.coolingSlots) || 0;

    let stateCls = 'is-red';
    let stateLabel = '🔴 Cụm AI đang lỗi / chưa có API Key khỏe';
    if (d.ok && healthy >= 2 && cooling === 0) {
      stateCls = 'is-green';
      stateLabel = '🟢 Cụm AI 2-Key hoạt động tối ưu';
    } else if (d.ok && healthy >= 1) {
      stateCls = 'is-yellow';
      stateLabel = cooling > 0
        ? `🟡 Hoạt động dự phòng (${cooling} khe đang cooldown)`
        : '🟡 Chỉ có 1 khe API Key đang cấu hình';
    }

    const pill = document.createElement('div');
    pill.className = `ai-health-pill ${stateCls}`;
    pill.textContent = `${stateLabel} · ${res.latencyMs}ms${res.colo ? ` (${res.colo})` : ''}`;

    const grid = document.createElement('div');
    grid.className = 'ai-health-grid';

    const stats = [
      { k: 'Khe API Key khỏe', v: `${healthy} / ${configured} (cooldown: ${cooling})` },
      { k: 'KV Cache (AI_CACHE_KV)', v: d.kvBound ? '✓ Đã gắn kết' : '✕ Chưa gắn' },
      { k: 'Model chính', v: String(d.defaultModel || '—') },
      { k: 'Phiên bản Worker', v: String(d.version || '—') },
    ];
    stats.forEach(({ k, v }) => {
      const box = document.createElement('div');
      box.className = 'ai-health-stat';
      const label = document.createElement('span');
      label.className = 'ai-health-stat__label';
      label.textContent = k;
      const val = document.createElement('strong');
      val.className = 'ai-health-stat__value';
      val.textContent = v;
      box.append(label, val);
      grid.appendChild(box);
    });

    card.append(pill, grid);
  } catch (err) {
    card.textContent = `Không thể đọc trạng thái Worker: ${err?.message || err}`;
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '↻ Kiểm tra ngay';
    }
  }
}

async function renderAdminTeacherRequestsPane() {
  const container = document.getElementById('admin-teacher-requests-list');
  const badge = document.getElementById('admin-teacher-req-badge');
  const user = getState('user');
  const isAdmin = user && (
    user.role === 'admin' ||
    String(user.email || '').trim().toLowerCase() === ADMIN_EMAIL
  );
  if (!isAdmin) return;

  if (container) {
    container.innerHTML = '<p class="small muted">Đang tải danh sách yêu cầu...</p>';
  }

  let list = [];
  try {
    list = await fetchAllTeacherRequestsForAdmin();
  } catch (err) {
    const msg = err?.message || 'Không tải được danh sách yêu cầu cấp quyền Giáo viên.';
    if (container) {
      container.innerHTML = `<p class="small" style="color:var(--c-danger)">⚠️ ${escapeHtml(msg)}</p>`;
    }
    toastFn(msg, 'error');
    return;
  }

  const pendingCount = list.filter((r) => r.status === 'pending').length;

  if (badge) {
    badge.textContent = String(pendingCount);
    badge.hidden = pendingCount === 0;
  }

  if (!container) return;
  if (list.length === 0) {
    container.innerHTML = '<p class="small muted">Chưa có yêu cầu xin cấp quyền Giáo viên nào.</p>';
    return;
  }

  const statusMeta = {
    pending: { label: '⏳ Chờ duyệt', cls: 'status-badge--mid' },
    approved: { label: '✓ Đã là Giáo viên', cls: 'status-badge--good' },
    rejected: { label: '✕ Đã từ chối', cls: 'status-badge--risk' },
    revoked: { label: '⊘ Đã thu hồi', cls: 'status-badge--risk' },
  };

  container.innerHTML = '';
  list.forEach((req) => {
    const meta = statusMeta[req.status] || { label: req.status, cls: '' };
    const row = document.createElement('div');
    row.className = 'lms-member-row';
    const createdText = req.createdAt ? new Date(req.createdAt).toLocaleString('vi-VN') : '';
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(req.displayName || req.email || req.uid)}</strong>
        <small class="muted"> (${escapeHtml(req.email || req.uid)})</small>
        <span class="status-badge ${meta.cls}">${escapeHtml(meta.label)}</span>
        ${createdText ? `<div class="small muted">Gửi lúc: ${escapeHtml(createdText)}${req.rejectReason ? ` · Lý do: ${escapeHtml(req.rejectReason)}` : ''}</div>` : ''}
      </div>
      <div class="lms-member-actions"></div>
    `;

    const actions = row.querySelector('.lms-member-actions');
    if (req.status === 'pending' || req.status === 'rejected' || req.status === 'revoked') {
      const approveBtn = document.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = 'btn btn--primary btn--sm';
      approveBtn.textContent = '✓ Chấp nhận';
      approveBtn.addEventListener('click', async () => {
        approveBtn.disabled = true;
        try {
          await approveTeacherRequest(req.uid);
          toastFn(`✓ Đã cấp quyền Giáo viên cho "${req.displayName || req.email}".`, 'success');
          await renderAdminTeacherRequestsPane();
        } catch (err) {
          toastFn(err.message || 'Không thể phê duyệt lúc này.', 'error');
          approveBtn.disabled = false;
        }
      });
      actions.appendChild(approveBtn);
    }

    if (req.status === 'pending') {
      const rejectBtn = document.createElement('button');
      rejectBtn.type = 'button';
      rejectBtn.className = 'btn btn--ghost btn--sm';
      rejectBtn.textContent = '✕ Từ chối';
      rejectBtn.addEventListener('click', async () => {
        const ok = await confirmFn({
          title: 'Từ chối yêu cầu Giáo viên',
          message: `Từ chối yêu cầu cấp quyền Giáo viên của "${req.displayName || req.email}"?`,
          okText: 'Từ chối',
        });
        if (!ok) return;
        rejectBtn.disabled = true;
        try {
          await rejectTeacherRequest(req.uid, '');
          toastFn(`Đã từ chối yêu cầu của "${req.displayName || req.email}".`, 'info');
          await renderAdminTeacherRequestsPane();
        } catch (err) {
          toastFn(err.message || 'Không thể từ chối lúc này.', 'error');
          rejectBtn.disabled = false;
        }
      });
      actions.appendChild(rejectBtn);
    }

    if (req.status === 'approved') {
      const revokeBtn = document.createElement('button');
      revokeBtn.type = 'button';
      revokeBtn.className = 'btn btn--ghost btn--sm';
      revokeBtn.textContent = 'Thu hồi quyền';
      revokeBtn.addEventListener('click', async () => {
        const ok = await confirmFn({
          title: 'Thu hồi quyền Giáo viên',
          message: `Hạ quyền tài khoản "${req.displayName || req.email}" về Học sinh?`,
          okText: 'Thu hồi',
        });
        if (!ok) return;
        revokeBtn.disabled = true;
        try {
          await revokeTeacherRole(req.uid);
          toastFn(`Đã thu hồi quyền Giáo viên của "${req.displayName || req.email}".`, 'info');
          await renderAdminTeacherRequestsPane();
        } catch (err) {
          toastFn(err.message || 'Không thể thu hồi quyền lúc này.', 'error');
          revokeBtn.disabled = false;
        }
      });
      actions.appendChild(revokeBtn);
    }

    container.appendChild(row);
  });
}
