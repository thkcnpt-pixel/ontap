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
  generateAdaptiveRemedialQuiz,
} from '../services/ai-diagnostic.service.js';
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
      const { exam, questions } = await findAssignmentByCode(code);
      if (!questions.length) {
        toastFn('Không tải được câu hỏi của đề thi này.', 'error');
        return;
      }
      toastFn(`🚀 Bắt đầu đề thi: ${exam.title} (${exam.durationMin} phút)`, 'success');
      await startQuiz({
        subjectId: exam.subjectId,
        subjectName: `📋 ${exam.title}`,
        assignmentId: exam.id,
        analyticsTier: exam.analyticsTier || (exam.isCustomTeacherExam && exam.allowSelectiveHarvest === false ? 'basic' : 'deep'),
        customDurationMin: exam.durationMin,
        questions,
      });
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
    if (!reqTeacherBtn.hidden && reqTeacherLabel) {
      const cached = getCachedTeacherRequestStatus(user.uid);
      reqTeacherLabel.textContent = cached?.status === 'pending' ? '⏳ Chờ duyệt GV' : 'Xin quyền GV';
    }
  }

  const adminTabBtn = document.getElementById('tab-admin-teachers');
  if (adminTabBtn) adminTabBtn.hidden = !isAdmin;

  const exportOverlayBtn = document.getElementById('btn-export-overlay-json');
  if (exportOverlayBtn) exportOverlayBtn.hidden = !isAdmin;

  refreshHomeAiSummaryBar();
  refreshStudentClassroomWidget();
}

/** Cập nhật thanh tóm tắt Năng lực AI trên Trang chủ (Home Step 1). */
export function refreshHomeAiSummaryBar() {
  const model = getState('aiModel') || hydrateAiModel();
  const predEl = document.getElementById('home-ai-predicted-score');
  const confEl = document.getElementById('home-ai-confidence');
  const countEl = document.getElementById('home-ai-total-q');
  const gapEl = document.getElementById('home-ai-primary-gap');

  if (predEl) predEl.textContent = `${model.predictedScore10 || 5.5} đ`;
  if (confEl) confEl.textContent = `${Math.round((model.confidence || 0.25) * 100)}%`;
  if (countEl) countEl.textContent = `${model.totalQuestionsAnswered || 0} câu`;

  if (gapEl) {
    const entries = Object.entries(model.archetypeCounts || {}).filter(([, c]) => c > 0);
    if (entries.length === 0) {
      gapEl.textContent = 'Hãy làm 1 bài kiểm tra để AI bắt đầu huấn luyện hồ sơ năng lực của bạn.';
    } else {
      entries.sort((a, b) => b[1] - a[1]);
      const topId = entries[0][0];
      const arch = ERROR_ARCHETYPES[topId] || ERROR_ARCHETYPES.CONCEPT_GAP;
      gapEl.textContent = `${arch.icon} Khuôn mẫu cần lưu ý: ${arch.name} (${entries[0][1]} lần)`;
    }
  }
}

/** Cập nhật khung Lớp học của tôi & Bài tập Giáo viên giao trên Trang chủ Học sinh. */
export async function refreshStudentClassroomWidget() {
  const user = getState('user');
  if (!user?.uid) return;

  const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('input-student-fullname'));
  if (nameInput && !nameInput.value && user.displayName) {
    nameInput.value = user.displayName;
  }

  const classesWrap = document.getElementById('student-my-classes-list');
  const examsWrap = document.getElementById('student-assigned-exams-list');
  if (!classesWrap || !examsWrap) return;

  const { fetchStudentClasses, fetchApprovedClassAssignmentsForStudent, loadQuestionsForAssignment } = await ensureClassroomService();
  const myClasses = await fetchStudentClasses();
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

  const assignedExams = await fetchApprovedClassAssignmentsForStudent(myClasses);
  if (assignedExams.length === 0) {
    examsWrap.innerHTML = '<p class="muted small">Chưa có đề thi nào được giao cho lớp đã duyệt của bạn (hoặc bạn có thể nhập trực tiếp Mã Đề 6 số).</p>';
  } else {
    examsWrap.innerHTML = '';
    assignedExams.forEach((ex) => {
      const row = document.createElement('div');
      row.className = 'lms-exam-item';
      row.innerHTML = `
        <div class="lms-exam-item__info">
          <strong>📋 ${escapeHtml(ex.title)}</strong>
          <small class="muted">Mã đề: <code>${escapeHtml(ex.code)}</code> · ${ex.questionCount || 0} câu · ${ex.durationMin || 45} phút</small>
        </div>
        <button type="button" class="btn btn--primary btn--sm">Làm đề ngay ›</button>
      `;
      row.querySelector('button')?.addEventListener('click', async () => {
        const questions = await loadQuestionsForAssignment(ex);
        if (!questions.length) {
          toastFn('Không tải được câu hỏi của đề này.', 'error');
          return;
        }
        await startQuiz({
          subjectId: ex.subjectId,
          subjectName: `📋 ${ex.title}`,
          assignmentId: ex.id,
          analyticsTier: ex.analyticsTier || (ex.isCustomTeacherExam && ex.allowSelectiveHarvest === false ? 'basic' : 'deep'),
          customDurationMin: ex.durationMin,
          questions,
        });
      });
      examsWrap.appendChild(row);
    });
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
