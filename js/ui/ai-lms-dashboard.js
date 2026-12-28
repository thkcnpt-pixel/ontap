/* ==========================================================================
   js/ui/ai-lms-dashboard.js — Vỏ Điều Phối Siêu Nhẹ (Student Home & Role Shell)
   - Chỉ chứa phần Trang chủ Học sinh (~9 KB): chuyển vai trò, Xin quyền GV 1 chạm,
     thanh tóm tắt AI, nhập mã đề & khung lớp học.
   - Toàn bộ Màn hình AI chuyên sâu + Không gian Giáo viên + Soạn đề + Admin
     được tách sang `js/ui/ai-lms-heavy.js` (~110 KB) và CHỈ `import()` lười
     khi người dùng thật sự mở `#screen-ai` hoặc `#screen-teacher`!
   Dev by Thkc
   ========================================================================== */

import { getState } from '../core/state.js';
import { navigate } from '../core/router.js';
import { escapeHtml } from '../core/dom.js';
import { ADMIN_EMAIL } from '../core/firebase.js';
import {
  switchUserRoleMode,
  loadUserProfile,
  getCachedTeacherRequestStatus,
  fetchMyTeacherRequest,
  submitTeacherRequest,
  cancelMyTeacherRequest,
} from '../services/profile.service.js';
import {
  ERROR_ARCHETYPES,
  hydrateAiModel,
  getOverallAiSummary,
  formatPredictedScore,
  generateAdaptiveRemedialQuiz,
} from '../services/ai-diagnostic.service.js';
import { getSrsSummary, buildDailySrsQuiz } from '../services/spaced-review.service.js';
let classroomModPromise = null;
function ensureClassroomService() {
  if (!classroomModPromise) {
    classroomModPromise = import('../services/classroom.service.js').catch((err) => {
      classroomModPromise = null;
      throw err;
    });
  }
  return classroomModPromise;
}
import { startQuiz } from '../quiz/controller.js';

let toastFn = () => {};
let confirmFn = async ({ message }) => window.confirm(message || 'Xác nhận thao tác?');
let studentAiPromise = null;
let teacherLmsPromise = null;
let classroomWidgetRenderSeq = 0;
let teacherReqSyncUid = null;

/**
 * Hiển thị Thẻ xác nhận thông tin đề & chọn tên `HS01..HS30` từ `rosterMap` trước khi vào thi.
 * @param {Object} exam
 * @param {Array<Object>} questions
 */
async function openExamEntryConfirmation(exam, questions, matchedClass = null) {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('exam-entry-dialog'));
  const titleEl = document.getElementById('exam-entry-title');
  const metaEl = document.getElementById('exam-entry-meta');
  const rosterWrap = document.getElementById('exam-entry-roster-wrap');
  const rosterSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('exam-entry-roster-select'));

  let chosenStudentCode = '';
  let rosterEntries = [];
  let classDoc = null;

  const targetClassId = matchedClass?.id || exam.classId || (Array.isArray(exam.classIds) && exam.classIds.length === 1 ? exam.classIds[0] : null);
  if (targetClassId) {
    try {
      const { fetchClassByIdForStudent } = await ensureClassroomService();
      classDoc = await fetchClassByIdForStudent(targetClassId);
      const rosterMap = classDoc?.rosterMap && typeof classDoc.rosterMap === 'object' ? classDoc.rosterMap : {};
      rosterEntries = Object.entries(rosterMap).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
    } catch { /* ignore */ }
  }

  const uid = getState('user')?.uid || '';
  const existingCode = classDoc?.membersMap?.[uid]?.studentCode || '';

  if (dialog && typeof dialog.showModal === 'function') {
    if (dialog.open) {
      dialog.returnValue = 'cancel';
      dialog.close();
    }
    if (titleEl) titleEl.textContent = exam.title || 'Xác nhận vào phòng thi';
    if (metaEl) {
      const poolCount = questions.length;
      const cfg = exam?.randomDrawConfig;
      const drawCount = (cfg?.enabled && (Number(cfg.part1) || 0) + (Number(cfg.part2) || 0) + (Number(cfg.part3) || 0) > 0)
        ? Math.min(poolCount, (Number(cfg.part1) || 0) + (Number(cfg.part2) || 0) + (Number(cfg.part3) || 0))
        : poolCount;
      const qCountNote = cfg?.enabled && drawCount < poolCount
        ? `${drawCount} câu (rút ngẫu nhiên từ kho ${poolCount} câu)`
        : `${poolCount} câu`;
      const notes = [
        `⏱️ Thời gian: ${Number(exam.durationMin) === 0 ? 'Không giới hạn' : `${exam.durationMin || 45} phút`}`,
        `📝 Số câu: ${qCountNote}`,
        exam.allowRetake === false ? '🔒 Chỉ được làm 1 lần' : '🔄 Cho phép làm lại',
      ];
      if (exam.answerVisibility === 'instant') {
        notes.push('⚡ Hiện đáp án ngay khi chọn');
      }
      if (exam.scoreVisibility === 'after_release' && !exam.resultsReleased) {
        notes.push('🙈 Điểm & đáp án sẽ công bố sau khi kết thúc');
      }
      metaEl.textContent = notes.join(' · ');
    }

    if (rosterWrap && rosterSel) {
      if (rosterEntries.length > 0) {
        rosterSel.innerHTML = '<option value="">-- Chọn tên của bạn --</option>';
        rosterEntries.forEach(([code, fullName]) => {
          const opt = document.createElement('option');
          opt.value = code;
          opt.textContent = `${code} — ${fullName}`;
          if (existingCode && existingCode === code) opt.selected = true;
          rosterSel.appendChild(opt);
        });
        rosterWrap.hidden = false;
      } else {
        rosterWrap.hidden = true;
        rosterSel.innerHTML = '';
      }
    }

    const confirmed = await new Promise((resolve) => {
      const onClose = () => {
        dialog.removeEventListener('close', onClose);
        resolve(dialog.returnValue === 'ok');
      };
      dialog.addEventListener('close', onClose);
      dialog.showModal();
    });
    if (!confirmed) return;

    if (rosterEntries.length > 0 && rosterSel) {
      chosenStudentCode = rosterSel.value.trim().toUpperCase();
      if (!chosenStudentCode) {
        toastFn('Vui lòng chọn tên của bạn trong danh sách lớp trước khi bắt đầu.', 'warning');
        return;
      }
      try {
        const { claimClassRosterStudent } = await ensureClassroomService();
        await claimClassRosterStudent(targetClassId, {
          studentCode: chosenStudentCode,
          studentName: classDoc?.rosterMap?.[chosenStudentCode] || '',
        });
      } catch { /* ignore */ }
    }
  }

  toastFn(`🚀 Bắt đầu đề thi: ${exam.title} (${Number(exam.durationMin) === 0 ? 'Không giới hạn' : `${exam.durationMin || 45} phút`})`, 'success');
  await startQuiz({
    subjectId: exam.subjectId,
    subjectName: `📋 ${String(exam.title || '').trim()}`.slice(0, 100),
    assignmentId: exam.id,
    allowSelectiveHarvest: exam.allowSelectiveHarvest !== false,
    analyticsTier: (exam.isCustomTeacherExam && exam.allowSelectiveHarvest === false)
      ? 'basic'
      : (exam.analyticsTier || 'deep'),
    customDurationMin: exam.durationMin,
    scoreVisibility: exam.scoreVisibility || 'immediate',
    answerVisibility: exam.answerVisibility || 'immediate',
    resultsReleased: Boolean(exam.resultsReleased),
    forceShuffleQuestions: Boolean(exam.forceShuffleQuestions),
    forceShuffleOptions: Boolean(exam.forceShuffleOptions),
    allowRetake: exam.allowRetake !== false,
    studentCode: chosenStudentCode || existingCode || '',
    assignedClassId: classDoc?.id || matchedClass?.id || targetClassId || null,
    assignedClassName: classDoc?.name || matchedClass?.name || '',
    randomDrawConfig: exam.randomDrawConfig || null,
    questions,
  });
}

function ensureTeacherCssLoaded() {
  if (document.querySelector('link[data-teacher-css="1"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'css/teacher.css';
  link.dataset.teacherCss = '1';
  document.head.appendChild(link);
}

async function ensureStudentAiLoaded() {
  if (!studentAiPromise) {
    studentAiPromise = import('./student-ai-view.js')
      .then((mod) => {
        mod.initStudentAiOnce({ toast: toastFn });
        return mod;
      })
      .catch((err) => {
        studentAiPromise = null;
        throw err;
      });
  }
  return studentAiPromise;
}

async function ensureTeacherLmsLoaded() {
  ensureTeacherCssLoaded();
  if (!teacherLmsPromise) {
    teacherLmsPromise = import('./teacher-lms-view.js')
      .then((mod) => {
        mod.initHeavyLmsOnce({ toast: toastFn, confirm: confirmFn });
        return mod;
      })
      .catch((err) => {
        teacherLmsPromise = null;
        throw err;
      });
  }
  return teacherLmsPromise;
}

async function triggerQuickRemedial(subjectId = null) {
  try {
    toastFn('🧠 AI đang chọn 12 câu tối ưu nhất để lấp lỗ hổng kiến thức...', 'info');
    const remedial = await generateAdaptiveRemedialQuiz(subjectId, 12);
    const questions = Array.isArray(remedial?.questions) ? remedial.questions : [];
    if (!questions.length) {
      toastFn('Chưa tìm thấy câu hỏi phù hợp cho môn này.', 'warning');
      return;
    }
    await startQuiz({
      subjectId: remedial.subjectId || subjectId,
      subjectName: `${remedial.subjectName || 'Ôn tập'} · Đề AI Lấp Lỗ Hổng`,
      questions,
      isRemedial: true,
    });
  } catch (err) {
    toastFn(err.message || 'Không thể sinh Đề AI Lấp Lỗ Hổng lúc này.', 'error');
  }
}

/**
 * Khởi tạo các sự kiện Trang chủ Học sinh & Phân quyền (nhẹ, không tải bundle Giáo viên).
 * @param {{toast?: Function, confirm?: Function}} helpers
 */
export function initAiLmsDashboard({ toast, confirm } = {}) {
  if (typeof toast === 'function') toastFn = toast;
  if (typeof confirm === 'function') confirmFn = confirm;

  const switchToRole = async (nextView) => {
    try {
      await switchUserRoleMode(nextView);
      syncRoleModeUI();
      await navigate(nextView === 'teacher' ? 'teacher' : 'home', { replace: true });
      toastFn(
        nextView === 'teacher'
          ? '👨‍🏫 Đã chuyển sang Không gian Giáo viên.'
          : '🎓 Đã chuyển sang Không gian Học sinh.',
        'info'
      );
    } catch (err) {
      toastFn(err.message || 'Bạn chưa có quyền Giáo viên.', 'error');
    }
  };

  document.getElementById('btn-switch-role')?.addEventListener('click', () => {
    switchToRole('teacher');
  });

  document.getElementById('btn-teacher-switch-student')?.addEventListener('click', () => {
    switchToRole('student');
  });

  // Nút 1 chạm dành cho Học sinh xin cấp quyền Giáo viên (Admin duyệt)
  const reqTeacherBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-request-teacher'));
  reqTeacherBtn?.addEventListener('click', async () => {
    const user = getState('user');
    if (!user?.uid) return;
    reqTeacherBtn.disabled = true;
    try {
      const latestProfile = await loadUserProfile(user);
      if (latestProfile.role === 'teacher' || latestProfile.role === 'admin') {
        syncRoleModeUI();
        toastFn('🎉 Tài khoản của bạn đã được Admin duyệt quyền Giáo viên!', 'success');
        await switchToRole('teacher');
        return;
      }

      const existing = await fetchMyTeacherRequest();
      if (existing?.status === 'pending') {
        const cancelOk = await confirmFn({
          title: 'Đang chờ Admin duyệt',
          message: `Yêu cầu cấp quyền Giáo viên cho "${user.email || user.displayName}" đang chờ Admin phê duyệt. Bạn có muốn hủy yêu cầu này không?`,
          okText: 'Hủy yêu cầu',
        });
        if (cancelOk) {
          await cancelMyTeacherRequest();
          const reqLabel = document.getElementById('btn-request-teacher-label');
          if (reqLabel) reqLabel.textContent = 'Xin quyền GV';
          syncRoleModeUI();
          toastFn('Đã hủy yêu cầu xin quyền Giáo viên.', 'info');
        }
        return;
      }

      const extraNote = existing?.status === 'rejected'
        ? `\n(Yêu cầu trước bị từ chối${existing.rejectReason ? `: ${existing.rejectReason}` : ''}. Bạn có thể gửi lại.)`
        : existing?.status === 'revoked'
          ? '\n(Quyền Giáo viên trước đó đã bị thu hồi. Bạn có thể gửi yêu cầu lại.)'
          : '';

      const ok = await confirmFn({
        title: 'Xin cấp quyền Giáo viên',
        message: `Gửi yêu cầu cấp quyền Giáo viên cho tài khoản "${user.displayName || user.email}" (${user.email || ''})? Admin sẽ xem xét và phê duyệt trực tiếp.${extraNote}`,
        okText: 'Gửi yêu cầu',
      });
      if (!ok) return;

      await submitTeacherRequest();
      syncRoleModeUI();
      toastFn('✓ Đã gửi yêu cầu xin quyền Giáo viên. Vui lòng chờ Admin phê duyệt!', 'success');
    } catch (err) {
      toastFn(err.message || 'Không thể xử lý yêu cầu quyền Giáo viên lúc này.', 'error');
    } finally {
      reqTeacherBtn.disabled = false;
    }
  });

  // Điều hướng màn AI & Đề AI nhanh
  document.getElementById('btn-open-ai-screen')?.addEventListener('click', () => navigate('ai'));
  document.getElementById('btn-ai-back-home')?.addEventListener('click', () => navigate('home'));
  document.getElementById('btn-home-quick-remedial')?.addEventListener('click', () => {
    triggerQuickRemedial(null);
  });

  document.getElementById('btn-home-srs-review')?.addEventListener('click', async () => {
    const uid = getState('user')?.uid || 'anon';
    try {
      const srs = await buildDailySrsQuiz(uid, { limit: 15, includeAhead: true });
      if (!srs.questions?.length) {
        toastFn('Sổ lỗi hiện chưa có câu nào cần ôn.', 'info');
        return;
      }
      await startQuiz({
        subjectId: srs.subjectId,
        subjectName: `${srs.subjectName} · Ôn Sổ lỗi`,
        questions: srs.questions,
        isRemedial: true,
        isSrsReview: true,
      });
    } catch (err) {
      toastFn(err?.message || 'Không thể mở Sổ lỗi lúc này.', 'error');
    }
  });

  window.addEventListener('srs-updated', () => refreshHomeSrsBar());

  // Học sinh: Nhập Mã Đề 6 số vào thi ngay
  document.getElementById('form-enter-exam-code')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = /** @type {HTMLInputElement} */ (document.getElementById('input-exam-code'));
    const code = input?.value?.trim() || '';
    if (!code) {
      toastFn('Vui lòng nhập Mã Đề 6 số do giáo viên cung cấp.', 'warning');
      return;
    }
    const btn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-submit-exam-code'));
    if (btn) btn.disabled = true;
    try {
      const { findAssignmentByCode } = await ensureClassroomService();
      const { exam, questions, matchedClass } = await findAssignmentByCode(code);
      if (!questions.length) {
        toastFn('Không tải được câu hỏi của đề thi này.', 'error');
        return;
      }
      await openExamEntryConfirmation(exam, questions, matchedClass);
    } catch (err) {
      toastFn(err.message || 'Không tìm thấy mã đề thi.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // Học sinh: Gửi yêu cầu tham gia Lớp học bằng Mã Lớp 6 ký tự
  document.getElementById('form-join-class')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const codeInput = /** @type {HTMLInputElement} */ (document.getElementById('input-class-code'));
    const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('input-student-fullname'));
    const btn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-submit-join-class'));
    if (btn) btn.disabled = true;
    try {
      const { requestJoinClassByCode } = await ensureClassroomService();
      const { classDoc, member } = await requestJoinClassByCode({
        classCode: codeInput?.value || '',
        studentName: nameInput?.value || '',
      });
      if (codeInput) codeInput.value = '';
      toastFn(
        member.status === 'approved'
          ? `✓ Bạn đã vào lớp "${classDoc.name}" thành công!`
          : `⏳ Đã gửi yêu cầu vào lớp "${classDoc.name}". Vui lòng chờ giáo viên duyệt!`,
        'success'
      );
      await refreshStudentClassroomWidget();
    } catch (err) {
      toastFn(err.message || 'Không thể gửi yêu cầu vào lớp.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

/** Đồng bộ hiển thị nút vai trò trên Topbar (Student / Teacher / Admin). */
export function syncRoleModeUI() {
  const user = getState('user');
  const isTeacherOrAdmin = user?.role === 'teacher' || user?.role === 'admin';
  const isAdmin = user?.role === 'admin' || user?.email === ADMIN_EMAIL;

  const teacherEmailEl = document.getElementById('teacher-user-email');
  if (teacherEmailEl && user?.email) teacherEmailEl.textContent = user.email;

  const switchRoleBtn = document.getElementById('btn-switch-role');
  if (switchRoleBtn) switchRoleBtn.hidden = !isTeacherOrAdmin;

  const reqTeacherBtn = document.getElementById('btn-request-teacher');
  const reqTeacherLabel = document.getElementById('btn-request-teacher-label');
  if (reqTeacherBtn) {
    reqTeacherBtn.hidden = !user || isTeacherOrAdmin;
    if (!user) teacherReqSyncUid = null;
    if (!reqTeacherBtn.hidden && reqTeacherLabel) {
      const cached = getCachedTeacherRequestStatus(user.uid);
      reqTeacherLabel.textContent = cached?.status === 'pending' ? '⏳ Chờ duyệt GV' : 'Xin quyền GV';
      if (!cached && teacherReqSyncUid !== user.uid) {
        teacherReqSyncUid = user.uid;
        fetchMyTeacherRequest(user.uid)
          .then((req) => {
            if (getState('user')?.uid !== user.uid) return;
            const liveLabel = document.getElementById('btn-request-teacher-label');
            if (liveLabel) {
              liveLabel.textContent = req?.status === 'pending' ? '⏳ Chờ duyệt GV' : 'Xin quyền GV';
            }
          })
          .catch(() => {});
      }
    }
  }

  const adminTabBtn = document.getElementById('tab-admin-teachers');
  if (adminTabBtn) adminTabBtn.hidden = !isAdmin;

  const exportOverlayBtn = document.getElementById('btn-export-overlay-json');
  if (exportOverlayBtn) exportOverlayBtn.hidden = !isAdmin;

  refreshHomeAiSummaryBar();
  refreshStudentClassroomWidget();
}

const FALLBACK_SUBJECT_NAMES = Object.freeze({
  toan: 'Toán',
  vatly: 'Vật lí',
  hoahoc: 'Hóa học',
  sinhhoc: 'Sinh học',
  tinhoc: 'Tin học',
  tienganh: 'Tiếng Anh',
  lichsu: 'Lịch sử',
  dialy: 'Địa lí',
});

/** Cập nhật thanh tóm tắt Năng lực AI trên Trang chủ (Home Step 1). */
export function refreshHomeAiSummaryBar() {
  const model = getState('aiModel') || hydrateAiModel();
  const predEl = document.getElementById('home-ai-predicted-score');
  const confEl = document.getElementById('home-ai-confidence');
  const countEl = document.getElementById('home-ai-total-q');
  const gapEl = document.getElementById('home-ai-primary-gap');
  const overall = getOverallAiSummary(model);
  const hasData = overall.score10 != null;
  const names = {
    ...FALLBACK_SUBJECT_NAMES,
    ...Object.fromEntries((getState('subjects') || []).map((s) => [s.id, s.name || s.label || s.id])),
  };
  const breakdown = overall.subjects
    .map((s) => `${names[s.id] || s.id}: ${formatPredictedScore(s.score10, s.margin, '')}`)
    .join(' · ');

  if (predEl) {
    predEl.textContent = formatPredictedScore(overall.score10, overall.margin, 'đ');
    predEl.title = hasData ? `Trung bình ${overall.subjects.length} môn đã luyện — ${breakdown}` : '';
  }
  if (confEl) confEl.textContent = hasData ? `${Math.round(overall.confidence * 100)}%` : 'Chưa có dữ liệu';
  if (countEl) countEl.textContent = hasData ? `${overall.totalQuestions} câu · ${overall.subjects.length} môn` : '0 câu';

  if (gapEl) {
    const mergedArchetypes = {};
    const subs = model?.subjects && typeof model.subjects === 'object' ? model.subjects : {};
    const activeBranches = Object.values(subs).filter((b) => (Number(b?.totalQuestionsAnswered) || 0) > 0);
    if (activeBranches.length > 0) {
      activeBranches.forEach((b) => {
        Object.entries(b.archetypeCounts || {}).forEach(([k, c]) => {
          const cnt = Number(c) || 0;
          if (cnt > 0) mergedArchetypes[k] = (mergedArchetypes[k] || 0) + cnt;
        });
      });
    } else if (Object.keys(subs).length === 0) {
      Object.entries(model?.archetypeCounts || {}).forEach(([k, c]) => {
        const cnt = Number(c) || 0;
        if (cnt > 0) mergedArchetypes[k] = (mergedArchetypes[k] || 0) + cnt;
      });
    }
    const entries = Object.entries(mergedArchetypes).filter(([, c]) => c > 0);
    if (!hasData || entries.length === 0) {
      gapEl.textContent = 'Làm 1 bài kiểm tra để hệ thống bắt đầu ghi nhận hành vi học tập và gợi ý bài ôn bù.';
    } else {
      entries.sort((a, b) => b[1] - a[1]);
      const topId = entries[0][0];
      const arch = ERROR_ARCHETYPES[topId] || ERROR_ARCHETYPES.CONCEPT_GAP;
      gapEl.textContent = `${arch.icon} Hành vi cần lưu ý: ${arch.name} (${entries[0][1]} lần)`;
    }
  }

  refreshHomeSrsBar();
}

/** Cập nhật thanh Sổ lỗi ôn ngắt quãng (SM-2) trên Trang chủ. */
export function refreshHomeSrsBar() {
  const bar = document.getElementById('home-srs-bar');
  if (!bar) return;
  const uid = getState('user')?.uid || 'anon';
  const summary = getSrsSummary(uid);
  if (!summary || summary.totalTracked === 0) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const dueEl = document.getElementById('home-srs-due-text');
  const pillsEl = document.getElementById('home-srs-stage-summary');
  const btnEl = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-home-srs-review'));

  if (dueEl) {
    dueEl.textContent = summary.dueCount > 0
      ? `📒 Sổ lỗi hôm nay: ${summary.dueCount} câu cần ôn lại`
      : `📒 Sổ lỗi: Đã ôn xong hôm nay (${summary.totalTracked} câu đang theo dõi)`;
  }
  if (pillsEl) {
    pillsEl.innerHTML = [
      `<span class="srs-stage-pill ${summary.dueCount > 0 ? 'is-due' : ''}">Tới hạn: ${summary.dueCount}</span>`,
      `<span class="srs-stage-pill">Đang học: ${summary.learningCount}</span>`,
      `<span class="srs-stage-pill">Đang nhớ: ${summary.reviewingCount}</span>`,
      `<span class="srs-stage-pill is-mastered">Đã thuộc: ${summary.masteredCount}</span>`,
    ].join('');
  }
  if (btnEl) {
    btnEl.disabled = summary.activeCount === 0 && summary.dueCount === 0;
    btnEl.textContent = summary.dueCount > 0
      ? `Ôn ${Math.min(15, summary.dueCount)} câu ngay ›`
      : 'Ôn trước Sổ lỗi ›';
  }
}

/** Cập nhật khung Lớp học của tôi & Bài tập Giáo viên giao trên Trang chủ Học sinh. */
export async function refreshStudentClassroomWidget() {
  const user = getState('user');
  if (!user?.uid) return;
  const mySeq = ++classroomWidgetRenderSeq;

  const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('input-student-fullname'));
  if (nameInput && !nameInput.value && user.displayName) {
    const emailPrefix = user.email ? user.email.split('@')[0] : '';
    if (user.displayName !== emailPrefix) {
      nameInput.value = user.displayName;
    }
  }

  const classesWrap = document.getElementById('student-my-classes-list');
  const examsWrap = document.getElementById('student-assigned-exams-list');
  if (!classesWrap || !examsWrap) return;

  const {
    fetchStudentClasses,
    fetchApprovedClassAssignmentsForStudent,
    fetchFreeOpenAssignmentsForStudent,
    fetchLiveAssignmentForStudentAttempt,
    getEffectiveAssignmentQuestionCount,
    loadQuestionsForAssignment,
    hasStudentSubmittedAssignment,
  } = await ensureClassroomService();
  if (mySeq !== classroomWidgetRenderSeq) return;

  const myClasses = await fetchStudentClasses();
  if (mySeq !== classroomWidgetRenderSeq) return;

  if (myClasses.length === 0) {
    classesWrap.innerHTML = '<span class="muted small">Bạn chưa tham gia lớp học nào. Nhập Mã Lớp 6 ký tự ở trên để gửi yêu cầu duyệt.</span>';
  } else {
    classesWrap.innerHTML = myClasses
      .map((c) => {
        const isApproved = c.myStatus === 'approved';
        return `
          <div class="lms-class-chip ${isApproved ? 'is-approved' : 'is-pending'}">
            <div>
              <strong>🏫 ${escapeHtml(c.name)}</strong>
              <small class="muted"> · Mã: ${escapeHtml(c.code)} · GV: ${escapeHtml(c.teacherName || 'Giáo viên')}</small>
            </div>
            <span class="status-badge ${isApproved ? 'status-badge--good' : 'status-badge--mid'}">
              ${isApproved ? '✓ Đã được GV duyệt' : '⏳ Chờ GV duyệt'}
            </span>
          </div>
        `;
      })
      .join('');
  }

  const rawAssignedExams = await fetchApprovedClassAssignmentsForStudent(myClasses);
  if (mySeq !== classroomWidgetRenderSeq) return;
  const seenExamIds = new Set();
  const assignedExams = rawAssignedExams.filter((ex) => {
    const key = ex?.id || ex?.code;
    if (!key || seenExamIds.has(key)) return false;
    seenExamIds.add(key);
    return true;
  });

  const renderStudentExamRow = (ex, { alreadySubmitted, myClasses: classesList, isFreeSection = false }) => {
    const lockedByNoRetake = ex.allowRetake === false && alreadySubmitted;
    const effCount = getEffectiveAssignmentQuestionCount(ex);
    const poolCount = Number(ex.questionCount) || effCount;
    const countTxt = (ex.randomDrawConfig?.enabled && effCount < poolCount)
      ? `${effCount}/${poolCount} câu ngẫu nhiên`
      : `${effCount} câu`;
    const row = document.createElement('div');
    row.className = 'lms-exam-item';
    row.innerHTML = `
      <div class="lms-exam-item__info">
        <strong>${isFreeSection ? '🌐' : '📋'} ${escapeHtml(ex.title)}</strong>
        <small class="muted">Mã đề: <code>${escapeHtml(ex.code)}</code> · ${countTxt} · ${Number(ex.durationMin) === 0 ? 'Không giới hạn' : `${ex.durationMin || 45} phút`}</small>
      </div>
      <button type="button" class="btn ${lockedByNoRetake ? 'btn--ghost' : 'btn--primary'} btn--sm" ${lockedByNoRetake ? 'disabled' : ''}>
        ${lockedByNoRetake ? '✓ Đã nộp bài' : 'Làm đề ngay ›'}
      </button>
    `;
    const actionBtn = /** @type {HTMLButtonElement|null} */ (row.querySelector('button'));
    actionBtn?.addEventListener('click', async () => {
      if (lockedByNoRetake || actionBtn.disabled) return;
      const origLabel = actionBtn.textContent;
      actionBtn.disabled = true;
      actionBtn.textContent = 'Đang tải đề...';
      try {
        const { exam: liveExam, matchedClass } = await fetchLiveAssignmentForStudentAttempt(ex, classesList);
        const questions = await loadQuestionsForAssignment(liveExam, { stripAnswersForExam: true });
        if (!questions.length) {
          toastFn('Không tải được câu hỏi của đề này.', 'error');
          return;
        }
        await openExamEntryConfirmation(liveExam, questions, matchedClass);
      } catch (err) {
        toastFn(err?.message || 'Lỗi tải đề thi. Vui lòng thử lại.', 'error');
        refreshStudentClassroomWidget().catch(() => {});
      } finally {
        if (!lockedByNoRetake) {
          actionBtn.disabled = false;
          actionBtn.textContent = origLabel;
        }
      }
    });
    return row;
  };

  if (assignedExams.length === 0) {
    examsWrap.innerHTML = '<p class="muted small">Chưa có đề thi nào được giao cho lớp đã duyệt của bạn (hoặc bạn có thể nhập trực tiếp Mã Đề 6 số).</p>';
  } else {
    const subChecks = await Promise.all(
      assignedExams.map((ex) => hasStudentSubmittedAssignment(ex.id).catch(() => ({ submitted: false })))
    );
    if (mySeq !== classroomWidgetRenderSeq) return;
    examsWrap.innerHTML = '';
    assignedExams.forEach((ex, idx) => {
      const alreadySubmitted = Boolean(subChecks[idx]?.submitted);
      examsWrap.appendChild(renderStudentExamRow(ex, { alreadySubmitted, myClasses, isFreeSection: false }));
    });
  }

  const freeWrap = document.getElementById('student-free-exams-wrap');
  const freeListEl = document.getElementById('student-free-exams-list');
  if (freeWrap && freeListEl) {
    const rawFreeExams = await fetchFreeOpenAssignmentsForStudent();
    if (mySeq !== classroomWidgetRenderSeq) return;
    const freeExams = rawFreeExams.filter((ex) => {
      const key = ex?.id || ex?.code;
      return key && !seenExamIds.has(key);
    });
    if (freeExams.length === 0) {
      freeWrap.hidden = true;
      freeListEl.innerHTML = '';
    } else {
      freeWrap.hidden = false;
      const freeSubChecks = await Promise.all(
        freeExams.map((ex) => hasStudentSubmittedAssignment(ex.id).catch(() => ({ submitted: false })))
      );
      if (mySeq !== classroomWidgetRenderSeq) return;
      freeListEl.innerHTML = '';
      freeExams.forEach((ex, idx) => {
        const alreadySubmitted = Boolean(freeSubChecks[idx]?.submitted);
        freeListEl.appendChild(renderStudentExamRow(ex, { alreadySubmitted, myClasses, isFreeSection: true }));
      });
    }
  }
}

/** Lazy-load & dựng Màn hình AI Chẩn đoán Học sinh. */
export async function renderStudentAiDashboard() {
  try {
    const mod = await ensureStudentAiLoaded();
    return await mod.renderStudentAiDashboard();
  } catch (err) {
    console.error('[ai-lms] Không thể tải module AI Dashboard:', err);
    toastFn('Không tải được dữ liệu AI (kiểm tra kết nối mạng rồi thử lại).', 'error');
  }
}

/** Lazy-load & dựng Không gian Giáo viên / Admin (chỉ nạp khi role hợp lệ vào #screen-teacher). */
export async function renderTeacherLmsScreen(opts) {
  try {
    const mod = await ensureTeacherLmsLoaded();
    return await mod.renderTeacherLmsScreen(opts);
  } catch (err) {
    console.error('[ai-lms] Không thể tải Không gian Giáo viên:', err);
    toastFn('Không tải được mô-đun Giáo viên (kiểm tra kết nối mạng / tải lại trang).', 'error');
  }
}
