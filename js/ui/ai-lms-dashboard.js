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

import { getState } from '../core/state.js';
import { navigate } from '../core/router.js';
import {
  switchUserRoleMode,
  loadUserProfile,
  getCachedTeacherRequestStatus,
  fetchMyTeacherRequest,
  submitTeacherRequest,
  cancelMyTeacherRequest,
  fetchAllTeacherRequestsForAdmin,
  approveTeacherRequest,
  rejectTeacherRequest,
  revokeTeacherRole,
} from '../services/profile.service.js';
import {
  BKT_PRIORS,
  ERROR_ARCHETYPES,
  SUBJECT_SKILL_AXES,
  hydrateAiModel,
  generateAdaptiveRemedialQuiz,
  getSavedGeminiKey,
  saveGeminiKey,
} from '../services/ai-diagnostic.service.js';
import {
  runDeepCognitiveEvaluation,
  getSavedAiProxyUrl,
  saveAiProxyUrl,
} from '../services/knowledge-graph.service.js';
import {
  MAX_CLASSES_PER_TEACHER,
  createClassroom,
  deleteClassroom,
  fetchTeacherClasses,
  requestJoinClassByCode,
  reviewClassMember,
  approveAllPendingStudents,
  fetchStudentClasses,
  createOnlineAssignment,
  buildExamDraftFromBlueprint,
  swapDraftQuestion,
  fetchTeacherAssignments,
  deleteAssignment,
  findAssignmentByCode,
  loadQuestionsForAssignment,
  fetchApprovedClassAssignmentsForStudent,
  fetchSubmissionsAndAnalyzeClass,
} from '../services/classroom.service.js';
import { ADMIN_EMAIL } from '../core/firebase.js';
import {
  loadQuestionsByKeys,
  loadTopics,
  getLevels,
  getBlueprintInventory,
  exportAllOverlaysSnapshot,
} from '../services/data.service.js';
import {
  EXAM_TEMPLATE_SAMPLE,
  GEMINI_EXAM_PROMPT,
  compressImageFileToDataUrl,
  parseWordTextToQuestions,
  parseExamTextWithGemini,
  extractStructuredDocxFile,
  reattachDocxImagesToQuestions,
  saveTeacherCustomExam,
} from '../services/exam-ingest.service.js';
import {
  stageCandidateQuestionsFromTeacherExam,
  publishContributedQuestionsToSystem,
  fetchCandidateQuestions,
  manuallyPromoteOrRejectCandidate,
  fetchQuestionErrataReports,
  applyHotfixFromErrataReport,
} from '../services/question-harvester.service.js';
import { startQuiz } from '../quiz/controller.js';

let toastFn = () => {};
let confirmFn = async ({ message }) => window.confirm(message || 'Xác nhận thao tác?');
let selectedRadarSubject = 'toan';
let activeTeacherExamId = null;

function activateTeacherTab(tabKey) {
  const key = tabKey || 'classes';
  document.querySelectorAll('[data-teacher-tab]').forEach((btn) => {
    const isMatch = /** @type {HTMLElement} */ (btn).dataset.teacherTab === key;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  });
  document.querySelectorAll('[data-teacher-pane]').forEach((pane) => {
    const isMatch = /** @type {HTMLElement} */ (pane).dataset.teacherPane === key;
    /** @type {HTMLElement} */ (pane).hidden = !isMatch;
  });
}

/**
 * Khởi tạo toàn bộ sự kiện cho AI Dashboard & Classroom LMS.
 * @param {{toast?: Function, confirm?: Function}} helpers
 */
export function initAiLmsDashboard({ toast, confirm } = {}) {
  if (typeof toast === 'function') toastFn = toast;
  if (typeof confirm === 'function') confirmFn = confirm;

  // 1) Chuyển đổi độc lập giữa Không gian Học Sinh <-> Không gian Giáo Viên (chỉ dành cho role teacher/admin)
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

  // 1a) Nút 1 chạm dành cho Học sinh xin cấp quyền Giáo viên (Admin duyệt)
  const reqTeacherBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-request-teacher'));
  reqTeacherBtn?.addEventListener('click', async () => {
    const user = getState('user');
    if (!user?.uid) return;
    reqTeacherBtn.disabled = true;
    try {
      // Kiểm tra lại hồ sơ thật trên Firestore đề phòng Admin vừa duyệt xong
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

  document.getElementById('btn-refresh-teacher-requests')?.addEventListener('click', () => {
    renderAdminTeacherRequestsPane();
  });

  // 1b) Chuyển Tab chuyên biệt trong Không gian Giáo viên
  document.querySelectorAll('[data-teacher-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activateTeacherTab(/** @type {HTMLElement} */ (btn).dataset.teacherTab || 'classes');
    });
  });

  // 2) Các nút điều hướng màn hình AI Học Sinh
  document.getElementById('btn-open-ai-screen')?.addEventListener('click', () => {
    navigate('ai');
  });
  document.getElementById('btn-ai-back-home')?.addEventListener('click', () => {
    navigate('home');
  });

  // 3) Chọn môn trên Biểu đồ Radar AI
  document.querySelectorAll('[data-ai-radar-subj]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedRadarSubject = /** @type {HTMLElement} */ (btn).dataset.aiRadarSubj || 'toan';
      document.querySelectorAll('[data-ai-radar-subj]').forEach((b) => {
        b.classList.toggle('is-active', /** @type {HTMLElement} */ (b).dataset.aiRadarSubj === selectedRadarSubject);
      });
      renderStudentAiDashboard();
    });
  });

  // 4) Nút Sinh Đề AI Lấp Lỗ Hổng trên màn hình AI & Nút Chạy AI Suy Luận Sâu
  document.getElementById('btn-start-ai-remedial')?.addEventListener('click', async () => {
    await triggerAdaptiveRemedialQuiz(selectedRadarSubject);
  });
  document.getElementById('btn-home-quick-remedial')?.addEventListener('click', async () => {
    await triggerAdaptiveRemedialQuiz('toan');
  });
  document.getElementById('btn-run-deep-ai')?.addEventListener('click', async () => {
    const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-run-deep-ai'));
    if (btn?.disabled) return;
    if (btn) {
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
    }
    try {
      await renderNeuroSymbolicTreeAndReasoning({ forceLlm: true });
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
      }
    }
  });

  // 5) Lưu Cloudflare Worker Proxy URL & Gemini API Key (LLM Suy luận)
  document.getElementById('form-gemini-key')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const proxyInput = /** @type {HTMLInputElement} */ (document.getElementById('input-ai-proxy-url'));
    const keyInput = /** @type {HTMLInputElement} */ (document.getElementById('input-gemini-key'));
    saveAiProxyUrl(proxyInput?.value || '');
    saveGeminiKey(keyInput?.value || '');
    toastFn(
      proxyInput?.value?.trim() || keyInput?.value?.trim()
        ? '✓ Đã lưu cấu hình Lõi AI Suy luận (Gemini 2.5 Flash + Mạng Nơ-ron MLP).'
        : 'Đã xóa cấu hình LLM ngoài (Chạy bằng Mạng Nơ-ron MLP + Symbolic Reasoner nội bộ).',
      'success'
    );
  });

  // 6) Học sinh: Nhập Mã Đề 6 số vào thi ngay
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

  // 7) Học sinh: Gửi yêu cầu tham gia Lớp học bằng Mã Lớp 6 ký tự (Chờ giáo viên duyệt)
  document.getElementById('form-join-class')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const codeInput = /** @type {HTMLInputElement} */ (document.getElementById('input-class-code'));
    const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('input-student-fullname'));
    const btn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-submit-join-class'));
    if (btn) btn.disabled = true;
    try {
      const { classDoc, member } = await requestJoinClassByCode({
        classCode: codeInput?.value || '',
        studentName: nameInput?.value || '',
      });
      if (codeInput) codeInput.value = '';
      toastFn(
        member.status === 'approved'
          ? `🎉 Đã tham gia lớp "${classDoc.name}" thành công!`
          : `⏳ Đã gửi yêu cầu vào lớp "${classDoc.name}". Vui lòng chờ Giáo viên kiểm duyệt!`,
        'success'
      );
      await refreshStudentClassroomWidget();
    } catch (err) {
      toastFn(err.message || 'Không thể tham gia lớp học.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  // 8) Giáo viên: Tạo lớp học mới
  document.getElementById('form-create-class')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nameInput = /** @type {HTMLInputElement} */ (document.getElementById('teacher-class-name'));
    const subjSelect = /** @type {HTMLSelectElement} */ (document.getElementById('teacher-class-subject'));
    const approvalChk = /** @type {HTMLInputElement} */ (document.getElementById('teacher-class-approval'));
    const btn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-create-class'));
    if (btn) btn.disabled = true;
    try {
      const cls = await createClassroom({
        name: nameInput?.value || '',
        subjectId: subjSelect?.value || 'toan',
        requireApproval: approvalChk ? approvalChk.checked : true,
      });
      if (nameInput) nameInput.value = '';
      toastFn(`✅ Đã tạo lớp "${cls.name}" — Mã lớp: ${cls.code}`, 'success');
      await renderTeacherLmsScreen();
    } catch (err) {
      toastFn(err.message || 'Lỗi tạo lớp học.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.getElementById('exam-subject-select')?.addEventListener('change', () => {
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
      let finalKeys = blueprintDraftItems.map((it) => it.question.key);
      if (!finalKeys.length) {
        const draft = await buildExamDraftFromBlueprint({
          subjectId: subjEl?.value || 'toan',
          rows: blueprintRows,
          allowAdjacentFallback: fallbackEl ? fallbackEl.checked : true,
        });
        finalKeys = draft.items.map((it) => it.question.key);
      }

      const exam = await createOnlineAssignment({
        title: titleEl?.value || '',
        subjectId: subjEl?.value || 'toan',
        classId: classEl?.value || null,
        durationMin: Number(durEl?.value) || 90,
        requireApproval: approvalEl ? approvalEl.checked : true,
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

  // 10) Giáo viên: Xuất dữ liệu thực nghiệm KHKT ra file CSV
  document.getElementById('btn-export-khkt-csv')?.addEventListener('click', () => {
    exportClassReportCsv();
  });

  // 11) Giáo viên: Bóc tách đề riêng từ văn bản Word / .docx (Offline 0 token hoặc AI chữ siêu nhẹ)
  document.getElementById('btn-parse-word-offline')?.addEventListener('click', () => {
    const rawEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('custom-exam-raw-text'));
    const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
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
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result || '[]'));
        const list = Array.isArray(data) ? data : (Array.isArray(data.questions) ? data.questions : []);
        if (!list.length) throw new Error('File JSON không chứa mảng câu hỏi hợp lệ.');
        customIngestQuestions = list;
        renderCustomIngestPreview();
        toastFn(`📤 Đã nạp ${list.length} câu hỏi từ file ${file.name}.`, 'success');
      } catch (err) {
        toastFn(err.message || 'File JSON không hợp lệ.', 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
    input.value = '';
  });

  document.getElementById('btn-save-publish-custom-exam')?.addEventListener('click', async () => {
    await handleSaveAndPublishCustomExam();
  });

  // 11b) Khối gợi ý mẫu đề 3 dạng & Prompt Gemini sao chép nhanh
  const samplePre = document.getElementById('ingest-template-preview');
  if (samplePre) samplePre.textContent = EXAM_TEMPLATE_SAMPLE;

  const copyTextSafe = async (txt, msg) => {
    try {
      await navigator.clipboard.writeText(txt);
      toastFn(msg, 'success');
    } catch {
      toastFn('Trình duyệt chặn copy tự động — hãy bôi đen sao chép thủ công.', 'warning');
    }
  };

  document.getElementById('btn-copy-exam-template')?.addEventListener('click', () => {
    copyTextSafe(EXAM_TEMPLATE_SAMPLE, '📋 Đã sao chép mẫu đề 3 dạng chuẩn!');
  });
  document.getElementById('btn-fill-exam-template')?.addEventListener('click', () => {
    const rawEl = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('custom-exam-raw-text'));
    if (rawEl) {
      rawEl.value = EXAM_TEMPLATE_SAMPLE;
      rawEl.focus();
      toastFn('⚡ Đã điền mẫu đề vào ô nhập — bấm "Bóc Tách Nhanh" để xem thử.', 'info');
    }
  });
  document.getElementById('btn-copy-gemini-prompt')?.addEventListener('click', () => {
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

  // 11d) Trình soạn/sửa trực quan từng câu hỏi (Visual Question Editor)
  document.getElementById('btn-add-manual-question')?.addEventListener('click', () => {
    openQuestionEditor(-1);
  });
  initQuestionEditorEvents();

  // 11e) Thanh chọn đề, tìm kiếm, lọc & sắp xếp trên Tab Thống kê
  document.getElementById('analytics-exam-select')?.addEventListener('change', async (e) => {
    const sel = /** @type {HTMLSelectElement} */ (e.target);
    activeTeacherExamId = sel.value || null;
    const exam = cachedTeacherAssignments.find((a) => a.id === activeTeacherExamId) || null;
    await renderTeacherExamAnalytics(exam);
  });
  ['analytics-search-input', 'analytics-filter-select', 'analytics-sort-select'].forEach((id) => {
    const el = document.getElementById(id);
    el?.addEventListener(id === 'analytics-search-input' ? 'input' : 'change', () => {
      rerenderAnalyticsTableOnly();
    });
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
}

async function triggerAdaptiveRemedialQuiz(subjectId = 'toan') {
  toastFn('🧠 AI đang tính toán xác suất BKT và rút trích bộ câu hỏi lấp lỗ hổng...', 'info');
  try {
    const remedial = await generateAdaptiveRemedialQuiz(subjectId, 12);
    if (!remedial.questions.length) {
      toastFn('Chưa có câu hỏi nào trong môn này.', 'warning');
      return;
    }
    toastFn(`🎯 ${remedial.focusSummary}`, 'success');
    await startQuiz({
      subjectId: remedial.subjectId,
      subjectName: remedial.subjectName,
      questions: remedial.questions,
      isRetry: false,
      isRemedial: true,
    });
  } catch (err) {
    console.error('[ai-ui] Lỗi tạo đề khắc phục:', err);
    toastFn('Không thể khởi tạo đề khắc phục lúc này.', 'error');
  }
}

/* --------------------------------------------------------------------------
   ĐỒNG BỘ CHẾ ĐỘ HỌC SINH <-> GIÁO VIÊN TRÊN TOPBAR & TRANG CHỦ
   -------------------------------------------------------------------------- */

export function syncRoleModeUI() {
  const user = getState('user');
  const isTeacherOrAdmin = user?.role === 'teacher' || user?.role === 'admin';
  const isAdmin = user?.role === 'admin' || user?.email === ADMIN_EMAIL;

  const teacherEmailEl = document.getElementById('teacher-user-email');
  if (teacherEmailEl && user?.email) {
    teacherEmailEl.textContent = user.email;
  }

  // Nút chuyển sang Không gian Giáo viên: CHỈ hiện với teacher / admin
  const switchRoleBtn = document.getElementById('btn-switch-role');
  if (switchRoleBtn) {
    switchRoleBtn.hidden = !isTeacherOrAdmin;
  }

  // Nút 1 chạm Xin quyền Giáo viên: CHỈ hiện với student
  const reqTeacherBtn = document.getElementById('btn-request-teacher');
  const reqTeacherLabel = document.getElementById('btn-request-teacher-label');
  if (reqTeacherBtn) {
    reqTeacherBtn.hidden = !user || isTeacherOrAdmin;
    if (!reqTeacherBtn.hidden && reqTeacherLabel) {
      const cached = getCachedTeacherRequestStatus(user.uid);
      reqTeacherLabel.textContent = cached?.status === 'pending' ? '⏳ Chờ duyệt GV' : 'Xin quyền GV';
    }
  }

  // Tab Duyệt Giáo viên & nút xuất gói cập nhật Git: CHỈ dành cho Admin
  const adminTabBtn = document.getElementById('tab-admin-teachers');
  if (adminTabBtn) {
    adminTabBtn.hidden = !isAdmin;
  }

  const exportOverlayBtn = document.getElementById('btn-export-overlay-json');
  if (exportOverlayBtn) {
    exportOverlayBtn.hidden = !isAdmin;
  }

  refreshHomeAiSummaryBar();
  refreshStudentClassroomWidget();
}

/**
 * Cập nhật thanh tóm tắt Năng lực AI trên Trang chủ (Home Step 1).
 */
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

/**
 * Cập nhật khung Lớp học của tôi & Bài tập Giáo viên giao trên Trang chủ Học sinh.
 */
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

  const assignedExams = await fetchApprovedClassAssignmentsForStudent();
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

/* --------------------------------------------------------------------------
   MÀN HÌNH 5: TRUNG TÂM CHẨN ĐOÁN NĂNG LỰC AI (BKT + IRT + RADAR SVG)
   -------------------------------------------------------------------------- */

export function renderStudentAiDashboard() {
  const model = getState('aiModel') || hydrateAiModel();

  // 1) Chỉ số tổng quan
  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setTxt('ai-dash-predicted', `${model.predictedScore10 || 5.5} / 10`);
  setTxt('ai-dash-confidence', `${Math.round((model.confidence || 0.25) * 100)}%`);
  setTxt('ai-dash-theta', (model.theta >= 0 ? `+${model.theta}` : String(model.theta || 0)));
  setTxt('ai-dash-total-q', `${model.totalQuestionsAnswered || 0} câu (${model.totalQuizzes || 0} đề)`);

  // Điền sẵn Proxy URL & Gemini key nếu có
  const proxyInput = /** @type {HTMLInputElement} */ (document.getElementById('input-ai-proxy-url'));
  if (proxyInput) proxyInput.value = getSavedAiProxyUrl();
  const keyInput = /** @type {HTMLInputElement} */ (document.getElementById('input-gemini-key'));
  if (keyInput) keyInput.value = getSavedGeminiKey();

  // Kích hoạt vẽ Cây Tri Thức Đa Tầng & Suy Luận Neuro-Symbolic
  renderNeuroSymbolicTreeAndReasoning({ forceLlm: false });

  // 2) Vẽ Biểu đồ Radar 6 trục bằng SVG & render KaTeX trên mô tả BKT (#screen-ai)
  const radarContainer = document.getElementById('ai-radar-svg-wrap');
  if (radarContainer) {
    const axes = SUBJECT_SKILL_AXES[selectedRadarSubject] || SUBJECT_SKILL_AXES.toan;
    const values = axes.map((ax) => {
      const sk = model.skills?.[`${selectedRadarSubject}:${ax.id}`];
      return {
        label: ax.short,
        fullLabel: ax.label,
        mastery: sk ? Math.round(sk.mastery * 100) : 50,
        attempts: sk ? sk.attempts : 0,
      };
    });
    radarContainer.innerHTML = buildRadarChartSvg(values);
  }
  renderKaTeXSafe(document.getElementById('screen-ai'));

  // 3) Vẽ Phễu Nhận Thức 4 Mức Độ (NB, TH, VD, VDC) & Phân tích Đứt gãy 4 mệnh đề a, b, c, d
  const cogContainer = document.getElementById('ai-cognitive-bars');
  if (cogContainer) {
    const levels = ['NB', 'TH', 'VD', 'VDC'];
    cogContainer.innerHTML = levels
      .map((lv) => {
        const item = model.cognitiveLevels?.[lv] || { mastery: BKT_PRIORS[lv].pInit, attempts: 0, correct: 0 };
        const pct = Math.round((item.mastery || 0) * 100);
        const color = pct >= 75 ? '#9ece6a' : pct >= 50 ? '#7aa2f7' : '#f7768e';
        return `
          <div class="ai-bar-row">
            <div class="ai-bar-row__head">
              <strong>${BKT_PRIORS[lv].label} (${lv})</strong>
              <span>Xác suất BKT: <strong style="color:${color}">${pct}%</strong> <small class="muted">(${item.correct}/${item.attempts} lượt)</small></span>
            </div>
            <div class="ai-bar-track">
              <div class="ai-bar-fill" style="width:${pct}%;background:${color}"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  const stmtContainer = document.getElementById('ai-statement-funnel');
  if (stmtContainer) {
    const stmts = ['a', 'b', 'c', 'd'];
    stmtContainer.innerHTML = stmts
      .map((sId) => {
        const st = model.statementBreakdown?.[sId] || { attempts: 0, correct: 0, label: `Mệnh đề ${sId}` };
        const rate = st.attempts > 0 ? Math.round((st.correct / st.attempts) * 100) : 50;
        const color = rate >= 75 ? '#9ece6a' : rate >= 50 ? '#e0af68' : '#f7768e';
        return `
          <div class="ai-stmt-card">
            <span class="ai-stmt-card__id">Ý ${sId})</span>
            <strong class="ai-stmt-card__rate" style="color:${color}">${rate}%</strong>
            <small class="muted">${st.correct}/${st.attempts} đúng</small>
          </div>
        `;
      })
      .join('');
  }

  // 4) Danh sách 6 Khuôn Mẫu Thiếu Sót Đã Huấn Luyện (Pre-trained Error Archetypes)
  const archContainer = document.getElementById('ai-archetypes-grid');
  if (archContainer) {
    const counts = model.archetypeCounts || {};
    archContainer.innerHTML = Object.values(ERROR_ARCHETYPES)
      .map((arch) => {
        const count = Number(counts[arch.id]) || 0;
        const activeClass = count > 0 ? 'is-detected' : '';
        return `
          <article class="ai-archetype-card ${activeClass}" style="--arch-color:${arch.color}">
            <div class="ai-archetype-card__head">
              <span class="ai-archetype-card__icon">${arch.icon}</span>
              <div class="ai-archetype-card__title-wrap">
                <h4>${arch.name}</h4>
                <span class="badge">${count > 0 ? `Phát hiện ${count} lần` : 'Chưa mắc phải'}</span>
              </div>
            </div>
            <p class="small muted">${arch.description}</p>
            <p class="small ai-archetype-card__remedy">💡 <strong>Phác đồ AI:</strong> ${arch.remedy}</p>
          </article>
        `;
      })
      .join('');
  }
}

/**
 * Vẽ biểu đồ Radar 6 trục chuẩn SVG (không cần thư viện ngoài, siêu nhẹ cho PWA).
 * @param {Array<{label: string, fullLabel: string, mastery: number, attempts: number}>} axesData
 */
function buildRadarChartSvg(axesData) {
  const size = 290;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 98;
  const n = axesData.length || 6;

  const getPoint = (idx, ratio) => {
    const angle = (Math.PI * 2 * idx) / n - Math.PI / 2;
    return {
      x: Math.round((cx + radius * ratio * Math.cos(angle)) * 10) / 10,
      y: Math.round((cy + radius * ratio * Math.sin(angle)) * 10) / 10,
    };
  };

  // Các vòng lưới đồng tâm (25%, 50%, 75%, 100%)
  const gridPolygons = [0.25, 0.5, 0.75, 1.0]
    .map((level) => {
      const pts = axesData.map((_, i) => {
        const p = getPoint(i, level);
        return `${p.x},${p.y}`;
      }).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="rgba(169,177,214,0.18)" stroke-width="1" />`;
    })
    .join('');

  // Các đường trục từ tâm
  const axisLines = axesData
    .map((_, i) => {
      const p = getPoint(i, 1.0);
      return `<line x1="${cx}" y1="${cy}" x2="${p.x}" y2="${p.y}" stroke="rgba(169,177,214,0.22)" stroke-width="1" />`;
    })
    .join('');

  // Đa giác năng lực của học sinh
  const dataPoints = axesData.map((d, i) => {
    const ratio = Math.min(Math.max((d.mastery || 10) / 100, 0.1), 1.0);
    return getPoint(i, ratio);
  });
  const polygonPointsStr = dataPoints.map((p) => `${p.x},${p.y}`).join(' ');

  // Các nút đỉnh & Nhãn trục
  const dotsAndLabels = axesData
    .map((d, i) => {
      const pt = dataPoints[i];
      const labelPt = getPoint(i, 1.27);
      const anchor = labelPt.x < cx - 10 ? 'end' : labelPt.x > cx + 10 ? 'start' : 'middle';
      return `
        <circle cx="${pt.x}" cy="${pt.y}" r="4.5" fill="var(--c-primary, #6ea0ff)" stroke="var(--c-bg-elevated, #192030)" stroke-width="1.5" />
        <text x="${labelPt.x}" y="${labelPt.y}" text-anchor="${anchor}" dominant-baseline="middle" fill="var(--c-text, #eef2f9)" font-size="11" font-weight="600">
          ${escapeHtml(d.label)} (${d.mastery}%)
        </text>
      `;
    })
    .join('');

  return `
    <svg viewBox="-115 -14 520 318" width="100%" height="270" role="img" aria-label="Biểu đồ Radar năng lực 6 trục">
      ${gridPolygons}
      ${axisLines}
      <polygon points="${polygonPointsStr}" fill="rgba(110, 160, 255, 0.25)" stroke="var(--c-primary, #6ea0ff)" stroke-width="2.2" />
      ${dotsAndLabels}
    </svg>
  `;
}

/**
 * Render KaTeX an toàn trên một phần tử DOM (không lỗi khi offline/chưa nạp KaTeX).
 * @param {HTMLElement|null} el
 */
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

  if (presetKey === 'thpt_khtn') {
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
        <select data-bp-field="part" aria-label="Phần thi dòng ${idx + 1}">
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
    toastFn(`🎲 Đã rút trích ${items.length} câu theo Ma trận. Bạn có thể bấm Đổi câu lẻ hoặc Ghim câu ưng ý!`, 'success');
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
    const payload = {
      title: titleEl?.value?.trim() || 'Đề kiểm tra theo Ma trận',
      subjectId: subjEl?.value || 'toan',
      durationMin: Number(durEl?.value) || 90,
      createdAt: Date.now(),
      questions: blueprintDraftItems.map((it) => it.question),
    };
    localStorage.setItem(STUDIO_HANDOFF_STORAGE_KEY, JSON.stringify(payload));
    window.location.href = 'teacher_studio.html?from=blueprint';
  } catch (err) {
    console.error('[ai-ui] Lỗi chuyển sang Teacher Studio:', err);
    toastFn('Không lưu được bộ đề tạm để mở Teacher Studio.', 'error');
  }
}

export async function renderTeacherLmsScreen() {
  await populateTeacherScopeSelects();
  const classes = await fetchTeacherClasses();
  const assignments = await fetchTeacherAssignments();
  cachedTeacherAssignments = assignments;

  // Nếu là Admin -> nạp danh sách yêu cầu xin quyền Giáo viên & cập nhật badge đếm
  const currentUser = getState('user');
  if (currentUser?.role === 'admin' || currentUser?.email === ADMIN_EMAIL) {
    renderAdminTeacherRequestsPane().catch(() => {});
  }

  // Cập nhật dropdown chọn đề trên Tab Thống kê
  const analyticsExamSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-exam-select'));
  if (analyticsExamSel) {
    if (!assignments.length) {
      analyticsExamSel.innerHTML = '<option value="">Chưa có đề thi nào</option>';
    } else {
      if (!activeTeacherExamId || !assignments.some((a) => a.id === activeTeacherExamId)) {
        activeTeacherExamId = assignments[0].id;
      }
      analyticsExamSel.innerHTML = assignments
        .map((a) => `<option value="${escapeHtml(a.id)}">📋 ${escapeHtml(a.title)} (Mã: ${escapeHtml(a.code)})</option>`)
        .join('');
      analyticsExamSel.value = activeTeacherExamId;
    }
  }

  // 1) Cập nhật dropdown chọn Lớp khi giao đề (cho cả Ma trận & Đề riêng Giáo viên)
  const classOptionsHtml = '<option value="">🌐 Mở tự do theo Mã Đề 6 số (Mọi học sinh có mã)</option>' +
    classes.map((c) => `<option value="${escapeHtml(c.id)}">🏫 Lớp ${escapeHtml(c.name)} (Mã: ${escapeHtml(c.code)} — Chỉ HS đã duyệt)</option>`).join('');
  const classSelect = /** @type {HTMLSelectElement} */ (document.getElementById('exam-class-select'));
  const customClassSelect = /** @type {HTMLSelectElement} */ (document.getElementById('custom-exam-class'));
  if (classSelect) classSelect.innerHTML = classOptionsHtml;
  if (customClassSelect) customClassSelect.innerHTML = classOptionsHtml;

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

  // 2) Render danh sách Lớp học & Danh sách Học sinh chờ duyệt (`pending` -> `approved`)
  const classesContainer = document.getElementById('teacher-classes-list');
  if (classesContainer) {
    if (classes.length === 0) {
      classesContainer.innerHTML = '<p class="muted small">Chưa có lớp học nào. Hãy tạo lớp mới phía trên để nhận Mã Lớp 6 ký tự.</p>';
    } else {
      classesContainer.innerHTML = '';
      classes.forEach((cls) => {
        const members = Object.values(cls.membersMap || {});
        const pendingList = members.filter((m) => m.status === 'pending');
        const approvedList = members.filter((m) => m.status === 'approved');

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
              ${pendingList.length > 0 ? `<button type="button" class="btn btn--primary btn--sm btn-approve-all-class" title="Duyệt toàn bộ học sinh chờ trong 1 lượt ghi">✓ Duyệt tất cả (${pendingList.length})</button>` : ''}
              <button type="button" class="btn btn--ghost btn--sm btn-delete-class" title="Xóa lớp học này">🗑️ Xóa lớp</button>
            </div>
          </div>
          <div class="lms-member-section"></div>
        `;

        const approveAllBtn = card.querySelector('.btn-approve-all-class');
        approveAllBtn?.addEventListener('click', async () => {
          approveAllBtn.disabled = true;
          approveAllBtn.textContent = 'Đang duyệt...';
          try {
            const { approvedCount } = await approveAllPendingStudents(cls.id);
            toastFn(`✓ Đã duyệt nhanh toàn bộ ${approvedCount} học sinh vào lớp ${cls.name}.`, 'success');
            await renderTeacherLmsScreen();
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
            await renderTeacherLmsScreen();
          } catch (err) {
            toastFn(err.message || 'Không thể xóa lớp học.', 'error');
          }
        });

        const memberSec = card.querySelector('.lms-member-section');
        if (members.length === 0) {
          memberSec.innerHTML = `<p class="small muted">Chưa có học sinh nào gửi yêu cầu. Hãy gửi mã <strong>${escapeHtml(cls.code)}</strong> cho học sinh nhập trên trang chủ.</p>`;
        } else {
          members.forEach((m) => {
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
                await reviewClassMember(cls.id, m.uid, 'approved');
                toastFn(`✓ Đã duyệt học sinh "${m.name}" vào lớp ${cls.name}.`, 'success');
                await renderTeacherLmsScreen();
              });
              actWrap.appendChild(approveBtn);
            }
            const rejectBtn = document.createElement('button');
            rejectBtn.type = 'button';
            rejectBtn.className = 'btn btn--ghost btn--sm';
            rejectBtn.textContent = isPending ? '✕ Từ chối' : 'Xóa';
            rejectBtn.addEventListener('click', async () => {
              await reviewClassMember(cls.id, m.uid, 'rejected');
              toastFn(`Đã xóa "${m.name}" khỏi lớp.`, 'info');
              await renderTeacherLmsScreen();
            });
            actWrap.appendChild(rejectBtn);
            memberSec.appendChild(row);
          });
        }
        classesContainer.appendChild(card);
      });
    }
  }

  // 3) Render danh sách Đề Thi Online đã phát hành & Xem Báo cáo AI Toàn Lớp
  const examsContainer = document.getElementById('teacher-assignments-list');
  if (examsContainer) {
    if (assignments.length === 0) {
      examsContainer.innerHTML = '<p class="muted small">Chưa có đề thi online nào. Hãy tạo đề ở khung phía trên để nhận Mã Đề 6 số.</p>';
    } else {
      examsContainer.innerHTML = '';
      if (!activeTeacherExamId) activeTeacherExamId = assignments[0].id;

      assignments.forEach((ex) => {
        const isSelected = ex.id === activeTeacherExamId;
        const customBadge = ex.isCustomTeacherExam ? ' <span class="badge badge--warn">Đề riêng GV</span>' : '';
        const item = document.createElement('div');
        item.className = `lms-exam-item ${isSelected ? 'is-selected' : ''}`;
        item.innerHTML = `
          <div class="lms-exam-item__info">
            <strong>📋 ${escapeHtml(ex.title)}${customBadge}</strong>
            <small class="muted">Mã Đề: <strong style="color:#7aa2f7">${escapeHtml(ex.code)}</strong> · ${ex.questionCount} câu · ${ex.durationMin} phút</small>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            <button type="button" class="btn btn--ghost btn--sm btn-view-analytics">Xem thống kê AI</button>
            <button type="button" class="btn btn--ghost btn--sm btn--danger btn-delete-assignment" aria-label="Xóa đề thi ${escapeHtml(ex.title)}" title="Xóa đề thi này">
              <svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>
              <span>Xóa</span>
            </button>
          </div>
        `;
        item.querySelector('.btn-view-analytics')?.addEventListener('click', async () => {
          activeTeacherExamId = ex.id;
          await renderTeacherLmsScreen();
          activateTeacherTab('analytics');
        });
        item.querySelector('.btn-delete-assignment')?.addEventListener('click', async () => {
          if (!window.confirm(`Xóa đề thi "${ex.title}" (Mã ${ex.code})? Hành động này không thể hoàn tác.`)) return;
          try {
            await deleteAssignment(ex.id);
            if (activeTeacherExamId === ex.id) activeTeacherExamId = null;
            toastFn(`Đã xóa đề thi "${ex.title}".`, 'success');
            await renderTeacherLmsScreen();
          } catch (err) {
            toastFn(err.message || 'Không thể xóa đề thi.', 'error');
          }
        });
        examsContainer.appendChild(item);
      });
    }
  }

  // 4) Nếu đang chọn 1 đề thi -> Hiển thị Bảng điểm & Báo cáo AI Sư phạm toàn lớp (kèm kích hoạt Harvester nếu >=10 bài)
  const activeExam = assignments.find((a) => a.id === activeTeacherExamId) || assignments[0] || null;
  await renderTeacherExamAnalytics(activeExam);

  // 5) Render Kho ứng viên thu nhận chọn lọc & Bảng xử lý báo lỗi câu hỏi
  await renderHarvesterAndErrataConsole();
}

let customIngestQuestions = [];

async function renderCustomIngestPreview() {
  const box = document.getElementById('custom-exam-parsed-preview');
  if (!box) return;
  if (!customIngestQuestions.length) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }

  const subjEl = /** @type {HTMLSelectElement|null} */ (document.getElementById('custom-exam-subject'));
  const topics = await loadTopics(subjEl?.value || 'toan');
  const levels = getLevels();

  box.hidden = false;
  box.innerHTML = '';

  customIngestQuestions.forEach((q, idx) => {
    const item = document.createElement('div');
    item.className = 'blueprint-draft-item';

    const head = document.createElement('div');
    head.className = 'blueprint-draft-item__head';

    const label = document.createElement('strong');
    label.textContent = `Câu ${idx + 1} · Phần ${q.part || 1} (${q.type || 'mcq'})`;

    const tagControls = document.createElement('div');
    tagControls.style.display = 'inline-flex';
    tagControls.style.gap = '6px';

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
      renderCustomIngestPreview();
    });

    tagControls.append(tSel, lSel, editBtn, delBtn);
    head.append(label, tagControls);

    const textEl = document.createElement('div');
    textEl.className = 'blueprint-draft-item__text';
    textEl.textContent = q.question;

    item.append(head, textEl);
    box.appendChild(item);
  });
  renderKaTeXSafe(box);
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
    customIngestQuestions = parseWordTextToQuestions(rawEl.value, subjEl?.value || 'toan');
  }
  if (!customIngestQuestions.length) {
    toastFn('Vui lòng dán nội dung đề hoặc tải file JSON và bấm Bóc tách trước khi lưu.', 'warning');
    return;
  }

  if (btn) btn.disabled = true;
  try {
    const { teacherExamDoc, preparedQuestions } = await saveTeacherCustomExam({
      title: titleEl?.value || 'Đề riêng của Giáo viên',
      subjectId: subjEl?.value || 'toan',
      durationMin: Number(durEl?.value) || 45,
      classId: clsEl?.value || null,
      allowSelectiveHarvest: harvestEl ? harvestEl.checked : true,
      questions: customIngestQuestions,
    });

    let harvestMsg = '';
    if (teacherExamDoc.allowSelectiveHarvest) {
      const pubRes = await publishContributedQuestionsToSystem(teacherExamDoc, preparedQuestions);
      await stageCandidateQuestionsFromTeacherExam(teacherExamDoc, preparedQuestions);
      harvestMsg = ` · Đã phân loại & đưa ${pubRes.published} câu mới lên ngân hàng chung (${pubRes.duplicates} câu trùng đã bỏ qua)`;
    }

    if (titleEl) titleEl.value = '';
    if (rawEl) rawEl.value = '';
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

async function renderHarvesterAndErrataConsole() {
  const candWrap = document.getElementById('teacher-candidates-list');
  const errWrap = document.getElementById('teacher-errata-list');

  if (candWrap) {
    const candidates = await fetchCandidateQuestions({});
    if (!candidates.length) {
      candWrap.innerHTML = '<p class="muted small">Chưa có câu ứng viên nào. Khi giáo viên đăng Đề riêng và bật cho phép chọn lọc, câu hỏi sẽ xuất hiện tại đây.</p>';
    } else {
      candWrap.innerHTML = '';
      candidates.slice(0, 20).forEach((c) => {
        const row = document.createElement('div');
        row.className = 'blueprint-draft-item';
        const statusMap = {
          candidate: '⏳ Chờ đủ ≥10 bài nộp',
          promoted: '🌟 Đã thăng hạng vào Kho chung',
          review_needed: '🔍 Chờ duyệt tay',
          rejected_duplicate: '♻️ Đã lọc (Trùng >80%)',
          rejected_low_rpb: '⚠️ Loại (r_pb < 0.15)',
          rejected_manual: '✕ Đã từ chối',
        };
        const m = c.metrics || {};
        const metricStr = m.sampleSize > 0
          ? `N=${m.sampleSize} · p=${m.p} · r_pb=${m.rPb}`
          : `SimHash=${c.simHash || '-'}`;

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
        if (act && (c.status === 'review_needed' || c.status === 'candidate')) {
          const okBtn = document.createElement('button');
          okBtn.type = 'button';
          okBtn.className = 'btn btn--primary btn--sm';
          okBtn.textContent = '✓ Duyệt vào kho';
          okBtn.addEventListener('click', async () => {
            await manuallyPromoteOrRejectCandidate(c.id, 'promote');
            toastFn(`🌟 Đã đưa câu ${c.id} lên Lớp phủ Ngân hàng chung!`, 'success');
            await renderTeacherLmsScreen();
          });
          act.appendChild(okBtn);
        }
        candWrap.appendChild(row);
      });
    }
  }

  if (errWrap) {
    const reports = await fetchQuestionErrataReports();
    const openReports = reports.filter((r) => r.status !== 'resolved');
    if (!openReports.length) {
      errWrap.innerHTML = '<p class="muted small">Không có báo lỗi câu hỏi nào đang chờ xử lý.</p>';
    } else {
      errWrap.innerHTML = '';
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
          <div class="lms-inline-form" style="margin-top:4px">
            <input type="text" class="input rep-topic" value="${escapeHtml(rep.currentTopicId || '')}" placeholder="Mã CĐ (VD: HHKG)" style="max-width:110px" />
            <select class="input rep-level" style="max-width:85px">
              <option value="NB">NB</option>
              <option value="TH">TH</option>
              <option value="VD">VD</option>
              <option value="VDC">VDC</option>
            </select>
            <button type="button" class="btn btn--primary btn--sm btn-apply-hotfix">⚡ Cập nhật nóng</button>
          </div>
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

function getFilteredSortedSubmissions() {
  const search = (/** @type {HTMLInputElement|null} */ (document.getElementById('analytics-search-input'))?.value || '').trim().toLowerCase();
  const filter = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-filter-select'))?.value || 'all';
  const sort = /** @type {HTMLSelectElement|null} */ (document.getElementById('analytics-sort-select'))?.value || 'score_desc';

  let list = [...(lastAnalyzedSubmissions || [])];
  if (search) {
    list = list.filter((s) =>
      String(s.studentName || '').toLowerCase().includes(search) ||
      String(s.studentEmail || '').toLowerCase().includes(search)
    );
  }
  if (filter === 'good') list = list.filter((s) => (Number(s.score) || 0) >= 8);
  else if (filter === 'mid') list = list.filter((s) => (Number(s.score) || 0) >= 5 && (Number(s.score) || 0) < 8);
  else if (filter === 'low') list = list.filter((s) => (Number(s.score) || 0) < 5);
  else if (filter === 'warn') list = list.filter((s) => (Number(s.tabSwitches) || 0) > 0);

  if (sort === 'score_asc') list.sort((a, b) => (a.score || 0) - (b.score || 0));
  else if (sort === 'time_asc') list.sort((a, b) => (a.durationSec || 0) - (b.durationSec || 0));
  else if (sort === 'name_asc') list.sort((a, b) => String(a.studentName || '').localeCompare(String(b.studentName || ''), 'vi'));
  else list.sort((a, b) => (b.score || 0) - (a.score || 0));

  return list;
}

function openStudentSubmissionDetail(sub) {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('student-detail-dialog'));
  const titleEl = document.getElementById('student-detail-title');
  const subEl = document.getElementById('student-detail-sub');
  const bodyEl = document.getElementById('student-detail-body');
  if (!dialog || !bodyEl) return;

  if (titleEl) titleEl.textContent = sub.studentName || 'Học sinh';
  if (subEl) subEl.textContent = `${sub.studentEmail || ''} · Đề: ${lastAnalyzedExam?.title || ''}`;

  const durStr = `${Math.floor((sub.durationSec || 0) / 60)} phút ${(sub.durationSec || 0) % 60} giây`;
  const wrongIds = Array.isArray(sub.wrongIds) ? sub.wrongIds : [];
  const wrongListHtml = wrongIds.length
    ? `<div class="chip-list" style="margin-top:6px">${wrongIds.map((id) => `<span class="badge badge--bad">${escapeHtml(String(id).split('-').pop() || id)}</span>`).join('')}</div>`
    : '<p class="small text-ok" style="margin-top:6px">✓ Không có câu sai!</p>';

  const isBasicExam = lastAnalyzedExam?.analyticsTier === 'basic'
    || (lastAnalyzedExam?.isCustomTeacherExam && lastAnalyzedExam?.allowSelectiveHarvest === false);

  const aiInsightBoxHtml = isBasicExam
    ? ''
    : `
    <div class="lms-box">
      <strong class="small">🧠 Nhận xét AI</strong>
      <p class="small muted">${escapeHtml(sub.aiHeadline || 'Học sinh đã hoàn thành bài kiểm tra.')}</p>
    </div>`;

  bodyEl.innerHTML = `
    <div class="analytics-kpi-grid">
      <div class="analytics-kpi-card"><small>Điểm số</small><strong>${sub.score} đ</strong></div>
      <div class="analytics-kpi-card"><small>Đúng / Tổng</small><strong>${sub.correct}/${sub.total}</strong></div>
      <div class="analytics-kpi-card"><small>Thời gian làm</small><strong>${durStr}</strong></div>
      <div class="analytics-kpi-card"><small>Rời màn hình</small><strong>${sub.tabSwitches || 0} lần</strong></div>
    </div>
    ${aiInsightBoxHtml}
    <div class="lms-box">
      <strong class="small">❌ Các câu làm sai (${wrongIds.length} câu)</strong>
      ${wrongListHtml}
    </div>
  `;

  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  document.body.classList.add('is-locked');
}

function rerenderAnalyticsTableOnly() {
  const tbody = document.getElementById('teacher-analytics-tbody');
  if (!tbody) return;
  const list = getFilteredSortedSubmissions();

  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="7" class="muted small" style="text-align:center;padding:14px">Không có học sinh nào khớp bộ lọc.</td></tr>';
    return;
  }

  tbody.innerHTML = '';
  list.forEach((s, idx) => {
    const badgeCls = s.score >= 8 ? 'status-badge--good' : s.score >= 5 ? 'status-badge--mid' : 'status-badge--low';
    const cheatWarn = s.tabSwitches > 0
      ? `<span class="badge badge--warn">⚠️ ${s.tabSwitches} lần</span>`
      : '<span class="small muted">Ổn định</span>';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td><strong>${escapeHtml(s.studentName)}</strong><br><small class="muted">${escapeHtml(s.studentEmail)}</small></td>
      <td><span class="status-badge ${badgeCls}">${s.score} đ</span></td>
      <td>${s.correct}/${s.total}</td>
      <td>${Math.floor((s.durationSec || 0) / 60)}p ${(s.durationSec || 0) % 60}s</td>
      <td>${cheatWarn}</td>
      <td><button type="button" class="btn btn--ghost btn--sm btn-student-detail">👁️ Chi tiết</button></td>
    `;
    tr.querySelector('.btn-student-detail')?.addEventListener('click', () => openStudentSubmissionDetail(s));
    tbody.appendChild(tr);
  });
}

async function renderTeacherExamAnalytics(exam) {
  const wrap = document.getElementById('teacher-ai-analytics-panel');
  if (!wrap) return;

  if (!exam) {
    wrap.innerHTML = '<p class="muted small">Chưa có đề thi nào để thống kê. Hãy tạo đề ở tab Ma trận hoặc Đưa đề riêng.</p>';
    return;
  }

  const { submissions, report } = await fetchSubmissionsAndAnalyzeClass(exam.id, exam);
  lastAnalyzedExam = exam;
  lastAnalyzedReport = report;
  lastAnalyzedSubmissions = submissions;

  const scores = submissions.map((s) => Number(s.score) || 0);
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

  wrap.innerHTML = `
    <div class="analytics-kpi-grid">
      <div class="analytics-kpi-card"><small>Số học sinh nộp bài</small><strong>${report.count} HS</strong></div>
      <div class="analytics-kpi-card"><small>Điểm trung bình</small><strong>${report.avgScore} đ</strong></div>
      <div class="analytics-kpi-card"><small>Cao nhất / Thấp nhất</small><strong>${maxScore} / ${minScore}</strong></div>
      <div class="analytics-kpi-card"><small>Tỷ lệ đạt (≥ 5.0đ)</small><strong>${passRate}%</strong></div>
    </div>

    <div class="analytics-charts-grid">
      <div class="analytics-chart-card">
        <strong class="small">📊 Phổ điểm lớp học</strong>
        ${buildScoreDistributionSvg(submissions)}
      </div>
      <div class="analytics-chart-card">
        <strong class="small" style="display:block;margin-bottom:8px">🔥 Top câu học sinh sai nhiều nhất</strong>
        ${topWrongBarsHtml}
      </div>
    </div>

    ${deepAnalyticsBlockHtml}

    <div class="lms-table-wrap">
      <table class="lms-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Học sinh</th>
            <th>Điểm</th>
            <th>Đúng</th>
            <th>Thời gian</th>
            <th>Giám sát</th>
            <th>Xem nhanh</th>
          </tr>
        </thead>
        <tbody id="teacher-analytics-tbody"></tbody>
      </table>
    </div>
  `;

  rerenderAnalyticsTableOnly();
}

/**
 * Xuất bảng số liệu thực nghiệm sư phạm KHKT ra file CSV (mở trực tiếp bằng Excel).
 */
function exportClassReportCsv() {
  if (!lastAnalyzedSubmissions || lastAnalyzedSubmissions.length === 0) {
    toastFn('Chưa có dữ liệu bài nộp nào để xuất CSV.', 'warning');
    return;
  }

  const headers = ['STT', 'HoTen', 'Email', 'DiemSo', 'SoCauDung', 'TongSoCau', 'ThoiGianGiay', 'SoLanChuyenTab', 'DuDoanDiemAI', 'ChanDoanAI'];
  const rows = lastAnalyzedSubmissions.map((s, idx) => [
    idx + 1,
    `"${String(s.studentName || '').replace(/"/g, '""')}"`,
    `"${String(s.studentEmail || '').replace(/"/g, '""')}"`,
    s.score,
    s.correct,
    s.total,
    s.durationSec,
    s.tabSwitches || 0,
    s.predictedScore10 || s.score,
    `"${String(s.aiHeadline || '').replace(/"/g, '""')}"`,
  ]);

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `KHKT_ThucNghiem_KetQuaLop_${Date.now()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  toastFn('📊 Đã xuất file CSV số liệu thực nghiệm KHKT thành công!', 'success');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Dựng Cây Tri Thức Đa Tầng 5 Miền (Lớp 10-11-12), 5 Trục Phẩm Chất ĐGNL (EMA + Delta),
 * Sổ Theo Dõi Nhận Thức (Cognitive Watchlist) và Phiếu Nhận Xét Tiến Trình (Lazy-load Gemini).
 */
async function renderNeuroSymbolicTreeAndReasoning({ forceLlm = false } = {}) {
  const reasoningBox = document.getElementById('ai-neuro-reasoning-box');
  const treeWrap = document.getElementById('ai-knowledge-tree-wrap');
  if (!reasoningBox || !treeWrap) return;

  const model = getState('aiModel') || hydrateAiModel();
  if (forceLlm) {
    reasoningBox.innerHTML = '<div class="ai-result-card"><p class="small">⏳ Đang gửi `previous_summary` &amp; `current_test_diff` lên Gia sư Gemini 2.5 Flash (1 Free Key + Simple Retry)...</p></div>';
  }

  const evalOut = await runDeepCognitiveEvaluation(model, { forceLlm });
  const { tree, longProfile, sessionDiff, report, engineSource, hasCachedLlm } = evalOut;

  const axes = longProfile?.axesEma || {
    accuracy: 0.60,
    carefulness: 0.75,
    consistency: 0.75,
    pacing: 0.75,
    resilience: 0.45,
  };
  const deltas = sessionDiff?.current_test_diff?.fiveAxesDelta || {};
  const isFirst = (longProfile?.testsCompleted || 0) <= 1;

  const axesMeta = [
    { key: 'accuracy', label: '🎯 Thực lực IRT', val: Math.round((axes.accuracy || 0.6) * 100), delta: deltas.accuracy || '+0%' },
    { key: 'carefulness', label: '🛡️ Độ cẩn thận', val: Math.round((axes.carefulness || 0.75) * 100), delta: deltas.carefulness || '+0%' },
    { key: 'consistency', label: '⚖️ Độ nhất quán', val: Math.round((axes.consistency || 0.75) * 100), delta: deltas.consistency || '+0%' },
    { key: 'pacing', label: '⏱️ Tốc độ (Trần 300s)', val: Math.round((axes.pacing || 0.75) * 100), delta: deltas.pacing || '+0%' },
    { key: 'resilience', label: '🔥 Vượt câu khó', val: Math.round((axes.resilience || 0.45) * 100), delta: deltas.resilience || '+0%' },
  ];

  const axesHtml = axesMeta
    .map((ax) => {
      const deltaBadge = isFirst ? '<small class="muted">Baseline</small>' : `<small class="muted">(${escapeHtml(ax.delta)})</small>`;
      return `
        <div class="ai-mini-stat" style="flex:1;min-width:110px">
          <small>${ax.label}</small>
          <strong>${ax.val}% ${deltaBadge}</strong>
        </div>
      `;
    })
    .join('');

  // Dựng Sổ Theo Dõi Nhận Thức (Cognitive Watchlist) nối giữa các bài thi
  const wl = longProfile?.watchlist || { slips: {}, luckyGuesses: {}, prerequisites: {} };
  const slipsList = Object.values(wl.slips || {});
  const guessesList = Object.values(wl.luckyGuesses || {});
  const prereqsList = Object.values(wl.prerequisites || {});

  const renderWatchItems = () => {
    const items = [];
    slipsList.forEach((s) => {
      const isResolved = s.status === 'RESOLVED';
      const isEscalated = s.status === 'ESCALATED';
      const color = isResolved ? '#9ece6a' : isEscalated ? '#f7768e' : '#e0af68';
      const tag = isResolved
        ? '✅ Đã sửa lỗi ẩu'
        : isEscalated
          ? `🚨 Lỗi ẩu tái diễn (${s.count} đề)`
          : '⚠️ Biết làm nhưng ẩu (CARELESS_SLIP)';
      items.push(`<span class="ai-archetype-chip" style="--arch-color:${color}">${tag}: <strong>${escapeHtml(s.topicName)}</strong></span>`);
    });
    guessesList.forEach((g) => {
      const isVerified = g.status === 'VERIFIED';
      const isExposed = g.status === 'EXPOSED_GAP';
      const color = isVerified ? '#9ece6a' : isExposed ? '#f7768e' : '#bb9af7';
      const tag = isVerified
        ? '✓ Đã kiểm chứng thực lực'
        : isExposed
          ? '🧱 Đã lộ lỗ hổng sau khoanh lụi'
          : '🎲 Nghi vấn khoanh lụi (Cần kiểm chứng Phần III)';
      items.push(`<span class="ai-archetype-chip" style="--arch-color:${color}">${tag}: <strong>${escapeHtml(g.topicName)}</strong></span>`);
    });
    prereqsList.forEach((p) => {
      const isResolved = p.status === 'RESOLVED';
      const color = isResolved ? '#9ece6a' : '#7dcfff';
      const tag = isResolved ? '✅ Đã bù gốc 10–11' : `🔗 Hổng tiên quyết (${p.count} đề)`;
      items.push(`<span class="ai-archetype-chip" style="--arch-color:${color}">${tag}: <strong>${escapeHtml(p.prereqName)}</strong> → ${escapeHtml(p.topicName)}</span>`);
    });

    if (items.length === 0) {
      return '<p class="small muted" style="margin:6px 0 0">Chưa có mục cảnh báo nào trong Sổ theo dõi nhận thức. Hãy làm các bài kiểm tra để hệ thống theo dõi xuyên suốt.</p>';
    }
    return `<div class="ai-tag-list" style="margin-top:8px">${items.join('')}</div>`;
  };

  reasoningBox.innerHTML = `
    <div class="ai-result-card">
      <div class="ai-result-card__head">
        <span class="badge badge--info">🧠 ${escapeHtml(engineSource)}</span>
        <span class="small muted">Đã theo dõi xuyên suốt: <strong>${longProfile?.testsCompleted || 0} đề</strong> · Điểm TB tích lũy: <strong>${longProfile?.avgScore10 || 0}đ</strong></span>
      </div>

      <div class="ai-hero-stats" style="margin:12px 0;padding-bottom:10px;border-bottom:1px dashed var(--c-border)">
        ${axesHtml}
      </div>

      <h3 class="ai-result-card__title">1️⃣ Tiến trình &amp; Phẩm chất ĐGNL: ${escapeHtml(report.cognitivePersona)}</h3>
      <p class="ai-result-card__desc"><strong>2️⃣ Đối chiếu Sổ theo dõi (Watchlist):</strong> ${escapeHtml(report.contrastiveReasoning)}</p>
      <p class="ai-result-card__desc"><strong>3️⃣ Truy vết Kiến thức Tiên quyết (Lớp 10–11 → 12):</strong> ${escapeHtml(report.bottleneckOperation)}</p>
      <p class="ai-result-card__desc"><strong>4️⃣ Mục tiêu Cụ thể cho Đề tiếp theo:</strong> ${escapeHtml(report.actionPlan)}</p>

      <div style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--c-border)">
        <strong class="small">📓 Sổ Theo Dõi Nhận Thức Xuyên Suốt Các Đề (Cognitive Watchlist):</strong>
        ${renderWatchItems()}
      </div>
      ${!hasCachedLlm ? '<p class="small muted" style="margin-top:8px">💡 <em>Chế độ Lazy Loading: Bấm nút <strong>"🧠 Chạy AI Suy Luận Sâu"</strong> ở góc trên nếu bạn muốn gọi Gemini 2.5 Flash phân tích bản tiến trình này (kết quả sẽ được lưu riêng theo AttemptId, F5 không gọi lại API).</em></p>' : ''}
    </div>
  `;

  const badgeForStatus = (st, pct, theta, retention) => {
    if (st === 'untested' || pct === null) return '<span class="status-badge status-badge--none">Chưa khảo sát</span>';
    const thetaStr = theta >= 0 ? `+${theta}` : String(theta);
    const decayNote = retention < 0.92 ? ` · Nhớ ${Math.round(retention * 100)}%` : '';
    if (st === 'strong') return `<span class="status-badge status-badge--good">${pct}% (θ=${thetaStr}${decayNote}) · Vững</span>`;
    if (st === 'mid') return `<span class="status-badge status-badge--mid">${pct}% (θ=${thetaStr}${decayNote}) · Khá</span>`;
    return `<span class="status-badge status-badge--low">${pct}% (θ=${thetaStr}${decayNote}) · Yếu</span>`;
  };

  treeWrap.innerHTML = tree
    .map((dom) => `
      <details class="kg-domain" open>
        <summary class="kg-domain__head">
          <span><strong>${dom.icon} ${escapeHtml(dom.name)}</strong> <small class="muted">(${dom.attempts} lượt)</small></span>
          ${badgeForStatus(dom.status, dom.masteryPercent, dom.theta, 1.0)}
        </summary>
        <div class="kg-domain__body">
          ${dom.chapters
            .map((ch) => `
              <details class="kg-chapter" open>
                <summary class="kg-chapter__head">
                  <span>📂 ${escapeHtml(ch.name)} <small class="muted">(${ch.attempts} lượt)</small></span>
                  ${badgeForStatus(ch.status, ch.masteryPercent, ch.theta, 1.0)}
                </summary>
                <div class="kg-topic-list">
                  ${ch.topics
                    .map((tp) => `
                      <div class="kg-topic-row" style="flex-direction:column;align-items:stretch;gap:4px">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                          <span class="small">↳ <strong>${escapeHtml(tp.name)}</strong> <small class="muted">(${tp.correct}/${tp.attempts})</small></span>
                          ${badgeForStatus(tp.status, tp.masteryPercent, tp.theta, tp.retentionFactor)}
                        </div>
                        <small class="muted" style="font-size:11px;padding-left:14px">🔗 Tiên quyết gốc: ${escapeHtml(tp.prereqName || 'Kiến thức nền tảng THPT')}</small>
                      </div>
                    `)
                    .join('')}
                </div>
              </details>
            `)
            .join('')}
        </div>
      </details>
    `)
    .join('');
}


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

  qEl?.addEventListener('focus', () => { qeActiveInput = qEl; });
  qEl?.addEventListener('input', () => renderQuestionEditorLiveMath());
  qEl?.addEventListener('paste', async (ev) => {
    const items = ev.clipboardData?.items;
    if (!items) return;
    for (const it of items) {
      if (it.type.startsWith('image/')) {
        ev.preventDefault();
        const blob = it.getAsFile();
        if (blob) {
          try {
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
      nextQ.options = qeOptionsState.map((o) => ({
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
      nextQ.answer = ansList.length ? ansList : ['0'];
      delete nextQ.options;
      delete nextQ.statements;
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

async function renderAdminTeacherRequestsPane() {
  const container = document.getElementById('admin-teacher-requests-list');
  const badge = document.getElementById('admin-teacher-req-badge');
  const user = getState('user');
  if (!user || (user.role !== 'admin' && user.email !== ADMIN_EMAIL)) return;

  if (container) {
    container.innerHTML = '<p class="small muted">Đang tải danh sách yêu cầu...</p>';
  }

  const list = await fetchAllTeacherRequestsForAdmin();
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
        <span class="status-badge ${meta.cls}">${meta.label}</span>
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
