import { axes as evidenceAxes, targets, retention } from '../services/learning-evidence.js';
/* ==========================================================================
   js/ui/student-ai-view.js — Màn hình Trung tâm Chẩn đoán Năng lực AI Học sinh
   - Tách riêng khỏi module Giáo viên để Học sinh chỉ tải phần AI cần thiết.
   - Hỗ trợ Biểu đồ Radar 6 trục, 5 trục EMA, Watchlist, Bản đồ Tri thức đa môn
     (Toán, Vật lý, Tin học, Tiếng Anh) và Gia sư AI Socratic (Gemini 3.5 Flash-Lite).
   Dev by Thkc
   ========================================================================== */

import { getState } from '../core/state.js';
import { escapeHtml } from '../core/dom.js';
import { readViewState, patchViewState } from '../core/storage.js';
import {
  getSavedAiProxyUrl,
  saveAiProxyUrl,
  getSavedGeminiKey,
  saveGeminiKey,
} from '../core/ai-config.js';
import {
  BKT_PRIORS,
  ERROR_ARCHETYPES,
  SUBJECT_SKILL_AXES,
  hydrateAiModel,
  getSubjectAiProfile,
  getSubjectPredictionDetail,
  formatPredictedScore,
  generateAdaptiveRemedialQuiz,
} from '../services/ai-diagnostic.service.js';
import {
  MISTAKE_CAUSES,
  getSrsSummary,
  buildDailySrsQuiz,
} from '../services/spaced-review.service.js';
import { startQuiz } from '../quiz/controller.js';

let toastFn = () => {};
let selectedRadarSubject = 'toan';
let hydratedAiUid = null;

export const DEEP_AI_MIN_FIRST_EXAMS = 5;
export const DEEP_AI_NEXT_EXAMS_STEP = 3;
const DEEP_AI_GATE_STORAGE_PREFIX = 'thkc_deep_ai_gate_v1_';

/**
 * Tính điều kiện mở khóa nút Chạy Phân Tích AI Chuyên Sâu theo mốc bài làm thực tế:
 * - Lần đầu: cần tối thiểu 5 bài kiểm tra thực tế.
 * - Các lần sau: cần làm thêm +3 bài kiểm tra mới so với lần phân tích AI thành công gần nhất.
 * @param {number} completedExams
 * @param {number|null|undefined} lastAnalyzedCount
 */
export function evaluateDeepAiGate(completedExams, lastAnalyzedCount = null) {
  const completed = Math.max(0, Math.floor(Number(completedExams) || 0));
  const hasPrev = lastAnalyzedCount !== null && lastAnalyzedCount !== undefined && Number.isFinite(Number(lastAnalyzedCount));
  const requiredExams = hasPrev
    ? Math.max(DEEP_AI_MIN_FIRST_EXAMS, Math.max(0, Math.floor(Number(lastAnalyzedCount))) + DEEP_AI_NEXT_EXAMS_STEP)
    : DEEP_AI_MIN_FIRST_EXAMS;
  const remaining = Math.max(0, requiredExams - completed);
  return {
    unlocked: remaining === 0,
    completed,
    requiredExams,
    remaining,
    isFirstRun: !hasPrev,
  };
}

function getDeepAiGateStorageKey(subjectId = 'toan') {
  const uid = getState('user')?.uid || 'guest';
  const subj = String(subjectId || 'toan').trim().toLowerCase();
  return `${DEEP_AI_GATE_STORAGE_PREFIX}${uid}_${subj}`;
}

function readLastDeepAiExamCount(subjectId = 'toan') {
  try {
    const raw = localStorage.getItem(getDeepAiGateStorageKey(subjectId));
    if (raw === null || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  } catch {
    return null;
  }
}

function writeLastDeepAiExamCount(subjectId = 'toan', count = 0) {
  try {
    localStorage.setItem(getDeepAiGateStorageKey(subjectId), String(Math.max(0, Math.floor(Number(count) || 0))));
  } catch { /* ignore */ }
}

function getCompletedExamsForSubject(model, subjectId = 'toan') {
  const profile = getSubjectAiProfile(model, subjectId, { createIfMissing: false });
  return Math.max(
    Number(profile?.totalQuizzes) || 0,
    Number(profile?.longitudinal?.testsCompleted) || 0
  );
}

function syncDeepAiButtonState(model, subjectId = selectedRadarSubject) {
  const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-run-deep-ai'));
  if (!btn) return null;
  const completed = getCompletedExamsForSubject(model, subjectId);
  const lastCount = readLastDeepAiExamCount(subjectId);
  const gate = evaluateDeepAiGate(completed, lastCount);

  btn.disabled = !gate.unlocked;
  if (!gate.unlocked) {
    btn.textContent = gate.isFirstRun
      ? `🔒 Chạy Phân Tích AI (${gate.completed}/${gate.requiredExams} bài — thiếu ${gate.remaining})`
      : `🔒 Phân Tích AI lại (+${gate.remaining} bài mới · ${gate.completed}/${gate.requiredExams})`;
    btn.title = gate.isFirstRun
      ? `Hoàn thành đủ ${DEEP_AI_MIN_FIRST_EXAMS} bài kiểm tra thực tế để mở khóa Phân tích AI lần đầu (Radar/IRT cục bộ vẫn hoạt động 0 token).`
      : `Cần hoàn thành thêm ${gate.remaining} bài kiểm tra mới (+${DEEP_AI_NEXT_EXAMS_STEP} bài/lần) để chạy lại Phân tích AI.`;
  } else {
    btn.textContent = gate.isFirstRun
      ? '✨ Chạy Phân Tích AI Chuyên Sâu'
      : `✨ Phân Tích AI Lại (Đã đủ +${DEEP_AI_NEXT_EXAMS_STEP} bài mới)`;
    btn.title = 'Đã đủ dữ liệu bài làm — bấm để chạy phân tích chuyên sâu bằng Gemini AI.';
  }
  return gate;
}
let studentAiInited = false;

export function initStudentAiOnce({ toast } = {}) {
  if (typeof toast === 'function') toastFn = toast;
  if (studentAiInited) return;
  studentAiInited = true;

  window.addEventListener('thkc:account-changed', () => {
    hydratedAiUid = null;
    selectedRadarSubject = 'toan';
  });

  document.querySelectorAll('[data-ai-radar-subj]').forEach((btn) => {
    btn.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('thkc:capture-view-scroll'));
      selectedRadarSubject = /** @type {HTMLElement} */ (btn).dataset.aiRadarSubj || 'toan';
      const uid = getState('user')?.uid;
      if (uid) {
        patchViewState(uid, (vs) => {
          vs.ai.radarSubject = selectedRadarSubject;
          return vs;
        });
      }
      document.querySelectorAll('[data-ai-radar-subj]').forEach((b) => {
        b.classList.toggle('is-active', /** @type {HTMLElement} */ (b).dataset.aiRadarSubj === selectedRadarSubject);
      });
      renderStudentAiDashboard();
      window.dispatchEvent(new CustomEvent('thkc:restore-view-scroll', {
        detail: { viewKey: `ai:${selectedRadarSubject}`, fallbackTop: true },
      }));
    });
  });

  document.getElementById('btn-start-ai-remedial')?.addEventListener('click', async () => {
    await triggerAdaptiveRemedialQuiz(selectedRadarSubject);
  });

  document.getElementById('btn-ai-srs-review')?.addEventListener('click', async () => {
    const uid = getState('user')?.uid || 'anon';
    try {
      let srs = await buildDailySrsQuiz(uid, { subjectId: selectedRadarSubject, limit: 15, includeAhead: true });
      if (!srs.questions?.length) {
        srs = await buildDailySrsQuiz(uid, { limit: 15, includeAhead: true });
      }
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

  window.addEventListener('srs-updated', () => {
    if (document.body.dataset.screen === 'ai') {
      renderStudentAiDashboard();
    }
  });

  document.getElementById('btn-run-deep-ai')?.addEventListener('click', async () => {
    const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-run-deep-ai'));
    const model = getState('aiModel') || hydrateAiModel();
    const gate = syncDeepAiButtonState(model, selectedRadarSubject);
    if (!gate?.unlocked || btn?.disabled) {
      if (gate && !gate.unlocked) {
        toastFn(
          gate.isFirstRun
            ? `Cần hoàn thành đủ ${gate.requiredExams} bài kiểm tra thực tế (hiện có ${gate.completed}/${gate.requiredExams}) để mở khóa Phân tích AI.`
            : `Cần làm thêm ${gate.remaining} bài kiểm tra mới (${gate.completed}/${gate.requiredExams}) để đánh giá lại bằng AI.`,
          'info'
        );
      }
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.textContent = '⏳ Đang chạy Phân tích AI...';
    }
    try {
      const okLlm = await renderNeuroSymbolicTreeAndReasoning({ forceLlm: true });
      if (okLlm) {
        writeLastDeepAiExamCount(selectedRadarSubject, gate.completed);
      }
    } finally {
      if (btn) {
        btn.removeAttribute('aria-busy');
      }
      syncDeepAiButtonState(getState('aiModel') || hydrateAiModel(), selectedRadarSubject);
    }
  });

  document.getElementById('form-gemini-key')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const proxyInput = /** @type {HTMLInputElement} */ (document.getElementById('input-ai-proxy-url'));
    const keyInput = /** @type {HTMLInputElement} */ (document.getElementById('input-gemini-key'));
    saveAiProxyUrl(proxyInput?.value || '');
    saveGeminiKey(keyInput?.value || '');
    toastFn(
      proxyInput?.value?.trim() || keyInput?.value?.trim()
        ? '✓ Đã lưu cấu hình Trợ lý phân tích học tập.'
        : 'Đã xóa cấu hình khóa ngoài (Chạy bằng bộ phân tích hành vi học tập nội bộ).',
      'success'
    );
  });
}

async function triggerAdaptiveRemedialQuiz(subjectId = 'toan') {
  toastFn('🧠 Đang phân tích lỗ hổng kiến thức và rút trích đề ôn bù 12 câu...', 'info');
  try {
    const remedial = await generateAdaptiveRemedialQuiz(subjectId, 12);
    if (!remedial?.questions?.length) {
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
    console.error('[student-ai] Lỗi tạo đề khắc phục:', err);
    toastFn('Không thể khởi tạo đề khắc phục lúc này.', 'error');
  }
}

export function renderStudentAiDashboard() {
  const model = getState('aiModel') || hydrateAiModel();
  const user = getState('user');
  if (user?.uid && hydratedAiUid !== user.uid) {
    hydratedAiUid = user.uid;
    const savedSubj = readViewState(user.uid)?.ai?.radarSubject;
    if (savedSubj) selectedRadarSubject = savedSubj;
  }
  const isTeacherOrAdmin = user?.role === 'teacher' || user?.role === 'admin';

  // Chỉ hiện khung Cấu hình Proxy/API Key nâng cao cho Giáo viên & Admin
  const advPanel = document.getElementById('ai-advanced-config-panel');
  if (advPanel) advPanel.hidden = !isTeacherOrAdmin;

  // Đồng bộ dải nút chọn môn Radar theo các môn thực tế có câu hỏi hoặc đã luyện
  const loadedSubjects = getState('subjects') || [];
  const availableIds = new Set(loadedSubjects.map((s) => s.id));
  Object.entries(model.subjects || {}).forEach(([sId, b]) => {
    if (sId && (Number(b?.totalQuestionsAnswered) || 0) > 0) availableIds.add(sId);
  });
  Object.keys(model.skills || {}).forEach((k) => {
    const subjPart = k.split(':')[0];
    if (subjPart && (model.skills[k]?.attempts || 0) > 0) availableIds.add(subjPart);
  });
  if (Object.keys(model.subjects || {}).length === 0 && (Number(model.totalQuestionsAnswered) || 0) > 0) {
    availableIds.add('toan');
  }
  const chipBtns = Array.from(document.querySelectorAll('[data-ai-radar-subj]'));
  const visibleIds = [];
  chipBtns.forEach((btn) => {
    const sId = /** @type {HTMLElement} */ (btn).dataset.aiRadarSubj || '';
    const show = availableIds.size === 0 || availableIds.has(sId);
    /** @type {HTMLElement} */ (btn).hidden = !show;
    if (show) visibleIds.push(sId);
  });
  if (visibleIds.length && !visibleIds.includes(selectedRadarSubject)) {
    const curSel = getState('selection')?.subjectId;
    selectedRadarSubject = (curSel && visibleIds.includes(curSel)) ? curSel : visibleIds[0];
  }
  chipBtns.forEach((btn) => {
    btn.classList.toggle('is-active', /** @type {HTMLElement} */ (btn).dataset.aiRadarSubj === selectedRadarSubject);
  });

  const subjProfile = getSubjectAiProfile(model, selectedRadarSubject, { createIfMissing: false });
  const predDetail = getSubjectPredictionDetail(subjProfile);
  const modern = Object.hasOwn(targets,selectedRadarSubject);
  const evidence = subjProfile.evidence;
  const hasSubjectData = predDetail !== null;

  const setTxt = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setTxt('ai-dash-predicted', predDetail ? formatPredictedScore(predDetail.score10, predDetail.margin, '/ 10') :
    evidence ? 'Chưa đủ dữ liệu dự báo' : 'Chưa có dữ liệu');
  setTxt('ai-dash-confidence', predDetail ? `${Math.round(((subjProfile.confidence && subjProfile.confidence !== 0.25 ? subjProfile.confidence : predDetail.confidence) || 0.25) * 100)}%` : 'Chưa có dữ liệu');
  const masteryPctOverall = Math.round((1 / (1 + Math.exp(-0.95 * (Number(subjProfile.theta) || 0)))) * 100);
  setTxt('ai-dash-theta', hasSubjectData ? `${masteryPctOverall}%` : 'Chưa có dữ liệu');
  setTxt('ai-dash-total-q', `${subjProfile.totalQuestionsAnswered || 0} câu (${subjProfile.totalQuizzes || 0} đề)`);

  // Cập nhật khối Sổ lỗi SM-2 & 4 nguyên nhân sai
  const srsUid = user?.uid || 'anon';
  let srsSummary = getSrsSummary(srsUid, { subjectId: selectedRadarSubject });
  if (srsSummary.totalTracked === 0) {
    srsSummary = getSrsSummary(srsUid);
  }
  setTxt('ai-srs-due', `${srsSummary.dueCount} câu`);
  setTxt('ai-srs-learning', `${srsSummary.learningCount} câu`);
  setTxt('ai-srs-reviewing', `${srsSummary.reviewingCount} câu`);
  setTxt('ai-srs-mastered', `${srsSummary.masteredCount} câu`);
  const srsCausesWrap = document.getElementById('ai-srs-causes');
  if (srsCausesWrap) {
    srsCausesWrap.innerHTML = MISTAKE_CAUSES.map((c) => {
      const cnt = Number(srsSummary.causeCounts?.[c.id]) || 0;
      return `<div class="srs-cause-stat"><small class="muted">${escapeHtml(c.icon)} ${escapeHtml(c.shortLabel)}</small><strong>${cnt} câu</strong></div>`;
    }).join('');
  }
  const srsBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-ai-srs-review'));
  if (srsBtn) {
    srsBtn.disabled = srsSummary.totalTracked === 0;
  }

  const proxyInput = /** @type {HTMLInputElement} */ (document.getElementById('input-ai-proxy-url'));
  if (proxyInput) proxyInput.value = getSavedAiProxyUrl();
  const keyInput = /** @type {HTMLInputElement} */ (document.getElementById('input-gemini-key'));
  if (keyInput) keyInput.value = getSavedGeminiKey();

  syncDeepAiButtonState(model, selectedRadarSubject);
  renderNeuroSymbolicTreeAndReasoning({ forceLlm: false });

  const axes = SUBJECT_SKILL_AXES[selectedRadarSubject] || SUBJECT_SKILL_AXES.toan;
  const axesData = axes.map((ax) => {
    const st = subjProfile.skills?.[`${selectedRadarSubject}:${ax.id}`];
    const pKnow = st && (Number(st.attempts) || 0) > 0 && Number.isFinite(Number(st.mastery)) ? Number(st.mastery) : 0;
    return {
      ...ax,
      percent: Math.round(pKnow * 100),
      attempts: Number(st?.attempts) || 0,
      correct: Number(st?.correct) || 0,
    };
  });

  const radarWrap = document.getElementById('ai-radar-svg-wrap');
  document.getElementById('ai-evidence-map')?.remove();
  if (radarWrap) {
    radarWrap.hidden = false;
    if (modern && (evidence || !subjProfile.totalQuestionsAnswered)) renderEvidenceMap(radarWrap, selectedRadarSubject, subjProfile);
    else radarWrap.innerHTML = buildRadarChartSvg(axesData);
  }
  if (evidence) {
    setTxt('ai-dash-confidence', Math.round(subjProfile.confidence*100)+'%');
    if (!predDetail) setTxt('ai-dash-predicted','Cần 6 câu khác nhau');
  }

  const cogLevels = [
    { id: 'NB', name: 'Nhận biết', desc: 'Tái hiện công thức, khái niệm cơ bản' },
    { id: 'TH', name: 'Thông hiểu', desc: 'Biến đổi, giải thích, đọc đồ thị/bảng số liệu' },
    { id: 'VD', name: 'Vận dụng', desc: 'Phối hợp nhiều bước, bài toán liên môn' },
    { id: 'VDC', name: 'Vận dụng cao', desc: 'Tối ưu hóa, tổng hợp tham số, phân hóa 9–10đ' },
  ];
  const cogWrap = document.getElementById('ai-cognitive-bars');
  if (cogWrap) {
    cogWrap.innerHTML = cogLevels
      .map((lv) => {
        const st = subjProfile.cognitiveLevels?.[lv.id] || { mastery: BKT_PRIORS[lv.id].pInit, attempts: 0, correct: 0 };
        const hasLvData = (Number(st.attempts) || 0) > 0;
        const mastery = hasLvData && Number.isFinite(Number(st.mastery)) ? Number(st.mastery) : 0;
        const pct = hasLvData ? Math.round(mastery * 100) : 0;
        const barColor = !hasLvData
          ? 'var(--c-border-strong)'
          : pct >= 75
            ? 'var(--c-success)'
            : pct >= 50
              ? 'var(--c-primary)'
              : 'var(--c-danger)';
        const statText = hasLvData
          ? `${pct}% · ${st.correct}/${st.attempts} đúng`
          : 'Chưa có dữ liệu';
        return `
          <div class="ai-bar-row">
            <div class="ai-bar-row__head">
              <span><strong>${lv.id} · ${lv.name}</strong> <small class="muted">(${lv.desc})</small></span>
              <strong>${statText}</strong>
            </div>
            <div class="ai-bar-track">
              <div class="ai-bar-fill" style="width:${pct}%;background:${barColor}"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  const stmtMeta = [
    { id: 'a', tag: 'NB' },
    { id: 'b', tag: 'TH' },
    { id: 'c', tag: 'VD' },
    { id: 'd', tag: 'VDC' },
  ];
  const stmtWrap = document.getElementById('ai-statement-funnel');
  if (stmtWrap) {
    const breakdown = subjProfile.statementBreakdown || {};
    stmtWrap.innerHTML = stmtMeta
      .map((m) => {
        const st = breakdown[m.id] || { attempts: 0, correct: 0 };
        const att = Number(st.attempts) || 0;
        const cor = Number(st.correct) || 0;
        const rateText = att > 0 ? `${Math.round((cor / att) * 100)}%` : 'Chưa có dữ liệu';
        return `
          <div class="ai-stmt-card">
            <span class="ai-stmt-card__id">Ý ${m.id}${modern ? '' : ' ('+m.tag+')'}</span>
            <strong class="ai-stmt-card__rate">${rateText}</strong>
            <small class="muted">${att > 0 ? `${cor}/${att} lượt` : 'Chưa có dữ liệu'}</small>
          </div>
        `;
      })
      .join('');
  }

  const archWrap = document.getElementById('ai-archetypes-grid');
  if (archWrap) {
    const counts = subjProfile.archetypeCounts || {};
    const sorted = Object.values(ERROR_ARCHETYPES)
      .filter(a=>!modern || a.id !== 'RUSH_GUESSING')
      .map((a) => ({ ...a, count: Number(counts[a.id]) || 0 }))
      .sort((a, b) => b.count - a.count);
    archWrap.innerHTML = sorted
      .map((a) => `
        <div class="ai-archetype-card ${a.count > 0 ? 'is-detected' : ''}" style="--arch-color:${a.color}">
          <div class="ai-archetype-card__head">
            <span class="ai-archetype-card__icon" aria-hidden="true">${a.icon}</span>
            <div class="ai-archetype-card__title-wrap">
              <h4>${escapeHtml(a.name)}</h4>
              <small class="muted">${a.count > 0 ? `Phát hiện ${a.count} lần` : 'Chưa phát hiện lỗi này'}</small>
            </div>
          </div>
          <p class="small muted" style="margin:0">${escapeHtml(a.description || '')}</p>
          <p class="small ai-archetype-card__remedy">💡 ${escapeHtml(a.remedy || '')}</p>
        </div>
      `)
      .join('');
  }
}

function renderEvidenceMap(wrap,subject,profile) {
  const state = profile.evidence;
  const data = evidenceAxes[subject].map(([label],i)=>{
    const op = state?.operations[i];
    const unique = state?.recent.filter(row=>row.matched.includes(i)).length || 0;
    return {label,short:String(i+1),percent:unique>=3 ? Math.round(100*op.right/op.n) : null};
  });
  const ready = data.every(row=>row.percent != null);
  wrap.hidden = !ready;
  wrap.innerHTML = ready ? buildRadarChartSvg(data) : '';
  const panel = document.createElement('div');
  panel.id = 'ai-evidence-map';
  const topics = Object.values(profile.longitudinal?.knowledgeNodes || {}).filter(node=>node.halfLife)
    .map(node=>({...node, recall:retention((Date.now()-node.lastPracticedAt)/86400000,node.halfLife)}))
    .sort((a,b)=>a.recall-b.recall);
  const due = topics.filter((node,i)=>topics.findIndex(other=>other.bankTopic===node.bankTopic)===i);
  const parts = targets[subject].map(([n])=>n).join(' / ');
  panel.innerHTML = `
    <strong>Tỉ lệ đúng theo năng lực</strong>
    <ol>${data.map(row=>`<li>${row.label} · <strong>${row.percent == null ? 'Chưa đo' : row.percent+'%'}</strong></li>`).join('')}</ol>
    <p class="small muted">Ước tính theo nội dung câu hỏi. Mỗi trục cần ít nhất 3 câu khác nhau.</p>
    <strong>Chủ đề và lịch ôn</strong>
    ${due.length ? '<ul>'+due.map(node=>{
      const days = Math.ceil(node.halfLife*Math.log2(node.recall/.7));
      const mastery = Math.round(100/(1+Math.exp(-.95*node.theta)));
      return `<li>${escapeHtml(node.topicName)} · ${state?.recent.filter(row=>row.topic===node.bankTopic).length>=3 ? mastery+'% thành thạo' : 'Chưa đo'} · ${days<=0 ? 'Nên ôn hôm nay' : 'Ôn sau '+days+' ngày'}</li>`;
    }).join('')+'</ul>' : '<p>Chưa có lượt luyện mới.</p>'}
    <p class="small muted">Đề tham chiếu I / II / III gồm ${parts} câu. Dự báo tham khảo dựa trên độ khó trong kho và năng lực từng chủ đề. Chủ đề chưa đo dùng mức trung bình.
      Mô hình và mỗi đề đủ điều kiện có trọng số ngang nhau. Đã dùng ${state?.exams?.length || 0}/5 đề gần nhất đủ cấu trúc, làm hết, không lặp câu và phủ ít nhất nửa số chủ đề.</p>
    <small class="muted">Độ tin cậy phản ánh số câu khác nhau (35%), độ phủ chủ đề (30%), mức độ khó (20%) và sự ổn định qua nhiều buổi (15%).</small>`;
  wrap.after(panel);
}

function buildRadarChartSvg(axesData) {
  const size = axesData[0]?.short === '1' ? 350 : 290;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 94;
  const n = Math.max(3, axesData.length);
  const angleStep = (Math.PI * 2) / n;

  const rings = [25, 50, 75, 100].map((pct) => {
    const r = (maxR * pct) / 100;
    const pts = Array.from({ length: n }, (_, i) => {
      const ang = -Math.PI / 2 + i * angleStep;
      return `${(cx + r * Math.cos(ang)).toFixed(1)},${(cy + r * Math.sin(ang)).toFixed(1)}`;
    }).join(' ');
    return `<polygon points="${pts}" fill="none" stroke="var(--c-border)" stroke-width="1" />`;
  });

  const spokes = axesData.map((_, i) => {
    const ang = -Math.PI / 2 + i * angleStep;
    const x2 = (cx + maxR * Math.cos(ang)).toFixed(1);
    const y2 = (cy + maxR * Math.sin(ang)).toFixed(1);
    return `<line x1="${cx}" y1="${cy}" x2="${x2}" y2="${y2}" stroke="var(--c-border)" stroke-width="1" />`;
  });

  const dataCoords = axesData.map((ax, i) => {
    const r = (maxR * Math.max(size === 350 ? 0 : 12, ax.percent)) / 100;
    const ang = -Math.PI / 2 + i * angleStep;
    return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)];
  });
  const dataPoly = dataCoords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

  const dots = dataCoords
    .map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="var(--c-primary)" stroke="#ffffff" stroke-width="1.5" />`)
    .join('');

  const labels = axesData
    .map((ax, i) => {
      const ang = -Math.PI / 2 + i * angleStep;
      const lr = maxR + 24;
      const lx = cx + lr * Math.cos(ang);
      const ly = cy + lr * Math.sin(ang);
      const anchor = Math.abs(Math.cos(ang)) < 0.25 ? 'middle' : Math.cos(ang) > 0 ? 'start' : 'end';
      const shortLbl = ax.short || (ax.label.length > 14 ? `${ax.label.slice(0, 13)}…` : ax.label);
      return `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="middle" fill="var(--c-text-muted)" font-size="10.5" font-weight="600">${escapeHtml(shortLbl)} (${ax.percent}%)</text>`;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${size} ${size}" class="radar-svg" role="img" aria-label="Biểu đồ năng lực AI">
      ${rings.join('')}
      ${spokes.join('')}
      <polygon points="${dataPoly}" fill="var(--c-primary-soft)" stroke="var(--c-primary)" stroke-width="2.2" />
      ${dots}
      ${labels}
    </svg>
  `;
}

async function renderNeuroSymbolicTreeAndReasoning({ forceLlm = false } = {}) {
  const reasoningBox = document.getElementById('ai-neuro-reasoning-box');
  const treeWrap = document.getElementById('ai-knowledge-tree-wrap');
  if (!reasoningBox || !treeWrap) return;

  const model = getState('aiModel') || hydrateAiModel();
  if (forceLlm) {
    reasoningBox.innerHTML = '<div class="ai-result-card"><p class="small">⏳ Trợ lý AI đang phân tích sâu tiến trình học tập và lỗ hổng kiến thức của bạn...</p></div>';
  }

  const { runDeepCognitiveEvaluation } = await import('../services/knowledge-graph.service.js');
  const evalOut = await runDeepCognitiveEvaluation(model, { forceLlm, subjectId: selectedRadarSubject });
  const { tree, longProfile, sessionDiff, report, engineSource, hasCachedLlm } = evalOut;
  const llmSucceeded = Boolean(forceLlm && (hasCachedLlm || /gemini|llm|ai/i.test(String(engineSource || ''))));

  const axes = longProfile?.axesEma || {
    accuracy: 0.60,
    carefulness: 0.75,
    consistency: 0.75,
    pacing: 0.75,
    resilience: 0.45,
  };
  const deltas = sessionDiff?.current_test_diff?.fiveAxesDelta || {};
  const isFirst = (longProfile?.testsCompleted || 0) <= 1;
  const hasLongData = (longProfile?.testsCompleted || 0) > 0;

  const axesMeta = [
    { key: 'accuracy', label: '🎯 Mức độ vững kiến thức', val: Math.round((axes.accuracy || 0.6) * 100), delta: deltas.accuracy || '+0%' },
    { key: 'carefulness', label: '🛡️ Độ cẩn thận câu cơ bản', val: Math.round((axes.carefulness || 0.75) * 100), delta: deltas.carefulness || '+0%' },
    { key: 'consistency', label: '⚖️ Sự ổn định tư duy', val: Math.round((axes.consistency || 0.75) * 100), delta: deltas.consistency || '+0%' },
    { key: 'pacing', label: '⏱️ Nhịp độ phân bổ thời gian', val: Math.round((axes.pacing || 0.75) * 100), delta: deltas.pacing || '+0%' },
    { key: 'resilience', label: '🔥 Khả năng giải câu vận dụng', val: Math.round((axes.resilience || 0.45) * 100), delta: deltas.resilience || '+0%' },
  ];

  const axesHtml = axesMeta
    .map((ax) => {
      const valText = hasLongData ? `${ax.val}%` : 'Chưa có dữ liệu';
      const deltaBadge = !hasLongData ? '' : (isFirst ? '<small class="muted">Mức nền ban đầu</small>' : `<small class="muted">(${escapeHtml(ax.delta)})</small>`);
      return `
        <div class="ai-mini-stat" style="flex:1;min-width:110px">
          <small>${ax.label}</small>
          <strong>${valText} ${deltaBadge}</strong>
        </div>
      `;
    })
    .join('');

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
        ? '✅ Đã khắc phục lỗi bất cẩn'
        : isEscalated
          ? `🚨 Lỗi bất cẩn tái diễn (${s.count} đề)`
          : '⚠️ Lỗi bất cẩn câu cơ bản';
      items.push(`<span class="ai-archetype-chip" style="--arch-color:${color}">${tag}: <strong>${escapeHtml(s.topicName)}</strong></span>`);
    });
    guessesList.forEach((g) => {
      const isVerified = g.status === 'VERIFIED';
      const isExposed = g.status === 'EXPOSED_GAP';
      const color = isVerified ? '#9ece6a' : isExposed ? '#f7768e' : '#bb9af7';
      const tag = isVerified
        ? '✓ Đã kiểm chứng năng lực thực'
        : isExposed
          ? '🧱 Cần củng cố lại kiến thức nền'
          : '🔍 Câu đúng cần kiểm chứng lại';
      items.push(`<span class="ai-archetype-chip" style="--arch-color:${color}">${tag}: <strong>${escapeHtml(g.topicName)}</strong></span>`);
    });
    prereqsList.forEach((p) => {
      const isResolved = p.status === 'RESOLVED';
      const color = isResolved ? '#9ece6a' : '#7dcfff';
      const tag = isResolved ? '✅ Đã bù lỗ hổng nền tảng' : `🔗 Lỗ hổng kiến thức nền tảng (${p.count} đề)`;
      items.push(`<span class="ai-archetype-chip" style="--arch-color:${color}">${tag}: <strong>${escapeHtml(p.prereqName)}</strong> → ${escapeHtml(p.topicName)}</span>`);
    });
    if (items.length === 0) {
      return '<p class="small muted" style="margin:6px 0 0">Chưa có ghi nhận nào trong Sổ theo dõi hành vi học tập. Hãy hoàn thành 1 bài kiểm tra để bắt đầu theo dõi.</p>';
    }
    return `<div class="ai-tag-list" style="margin-top:8px">${items.join('')}</div>`;
  };

  reasoningBox.innerHTML = `
    <div class="ai-result-card">
      <div class="ai-result-card__head">
        <span class="badge badge--info">🧠 ${escapeHtml(engineSource)}</span>
        <span class="small muted">Đã theo dõi xuyên suốt: <strong>${longProfile?.testsCompleted || 0} đề</strong> · Điểm TB tích lũy: <strong>${hasLongData ? `${longProfile?.avgScore10 || 0}đ` : 'Chưa có dữ liệu'}</strong></span>
      </div>
      <div class="ai-hero-stats" style="margin:12px 0;padding-bottom:10px;border-bottom:1px dashed var(--c-border)">
        ${axesHtml}
      </div>
      <h3 class="ai-result-card__title">1️⃣ Tiến trình &amp; Thói quen làm bài: ${escapeHtml(report.cognitivePersona)}</h3>
      <p class="ai-result-card__desc"><strong>2️⃣ Đối chiếu Sổ theo dõi hành vi:</strong> ${escapeHtml(report.contrastiveReasoning)}</p>
      <p class="ai-result-card__desc"><strong>3️⃣ Truy vết Kiến thức Nền tảng (Lớp 10–11 → 12):</strong> ${escapeHtml(report.bottleneckOperation)}</p>
      <p class="ai-result-card__desc"><strong>4️⃣ Mục tiêu Ôn tập Cụ thể:</strong> ${escapeHtml(report.actionPlan)}</p>
      <div style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--c-border)">
        <strong class="small">📓 Sổ Theo Dõi Hành Vi Học Tập Xuyên Suốt Các Đề:</strong>
        ${renderWatchItems()}
      </div>
      ${!hasCachedLlm ? '<p class="small muted" style="margin-top:8px">💡 <em>Bấm nút <strong>"Chạy Phân Tích AI"</strong> ở góc trên để nhận lời khuyên sư phạm chi tiết cho bài làm mới nhất.</em></p>' : ''}
    </div>
  `;

  const badgeForStatus = (st, pct, theta, retention) => {
    if (st === 'untested' || pct === null) return '<span class="status-badge status-badge--none">Chưa có dữ liệu</span>';
    const decayNote = retention < 0.92 ? ` · Độ ghi nhớ ${Math.round(retention * 100)}%` : '';
    if (st === 'strong') return `<span class="status-badge status-badge--good">${pct}%${decayNote} · Vững</span>`;
    if (st === 'mid') return `<span class="status-badge status-badge--mid">${pct}%${decayNote} · Khá</span>`;
    return `<span class="status-badge status-badge--low">${pct}%${decayNote} · Cần củng cố</span>`;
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
  return llmSucceeded;
}
