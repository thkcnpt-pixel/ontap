/* ==========================================================================
   js/app.js — Điểm khởi chạy ứng dụng (Entry Point)
   - Đăng ký Service Worker (PWA Offline-first).
   - Khởi tạo Router, UI modules (Smart Header, Swipe, Accordion, Settings,
     Confirm Dialog, Toast, Thanh trạng thái mạng).
   - Theo dõi trạng thái đăng nhập Firebase:
     + Khi đăng nhập qua Form -> gọi Audit Log (`ipify` -> `login_logs`).
     + Khi có phiên đăng nhập -> tải song song cài đặt (`users/{uid}`),
       đẩy hàng đợi offline (`localStorage` -> Firestore), lên lịch `autoClean`
       (> 365 ngày) và dựng Trang chủ theo luồng **Wizard 3 bước**:
       * Màn 1 (`1`): Chọn môn (môn nào có câu hỏi trong ngân hàng: Toán, Lý, Tin, Anh).
       * Màn 2 (`2`): Chọn Chuyên đề -> Mức độ (Nhận biết / Thông hiểu / Vận dụng / Vận dụng cao)
         hoặc "Ôn toàn môn". Số câu lấy từ `data/catalog.json` nên hiện ngay, không phải tải câu hỏi.
       * Màn 3 (`3`): Chọn phần ôn (Phần 1, 2, 3) + Tùy chỉnh thời gian/cách cuộn + Nút "Bắt đầu làm bài".
   Dev by Thkc
   ========================================================================== */

import {
  getState,
  setState,
  patchState,
  subscribe,
  resetSession,
} from './core/state.js';
import {
  clearSessionCachesOnLogout,
  readViewState,
  patchViewState,
  saveScreenScroll,
  getScreenScroll,
  ALLOWED_PERSIST_SCREENS,
} from './core/storage.js';

import {
  initRouter,
  onScreen,
  navigate,
  setAccessControl,
  setSameScreenPopHandler,
  setBeforeLeaveScreenHandler,
  currentScreen,
} from './core/router.js';

import { login, registerWithEmail, resetPassword, loginWithGoogle, completeRedirectLogin, logout, watchAuth } from './services/auth.service.js';
import { logLogin } from './services/audit.service.js';
import { loadUserProfile, touchLastLogin, saveDisplayName } from './services/profile.service.js';
import {
  fetchRecentHistory,
  scheduleAutoClean,
  getAttemptStatus,
  syncUserProgress,
  loadLocalAttemptSnapshot,
  updateLocalAttemptSnapshotVisibility,
} from './services/history.service.js';
import {
  initOfflineSync,
  flushQueue,
  getQueue,
  refreshPendingCount,
} from './services/offline.service.js';
import {
  loadSubjects,
  loadQuestions,
  loadQuestionsByKeys,
  loadTopics,
  getQuestionBreakdown,
  getSubjectById,
  syncBankOverlayManifest,
} from './services/data.service.js';
import { hydrateAiModel } from './services/ai-diagnostic.service.js';
import { prepareQuizQuestions } from './quiz/shuffle.js';

import {
  initQuizController,
  startQuiz,
  cleanupQuizScreen,
  nextQuestion,
  prevQuestion,
  getQuizViewMode,
  updateResultSyncBadge,
  viewSavedResultSnapshot,
} from './quiz/controller.js';

import { initSmartHeader, resetSmartHeader } from './ui/smart-header.js';
import { initSwipeGesture } from './ui/swipe.js';
import { initAccordion } from './ui/accordion.js';
import { initSettingsModal, syncStep3InlineSettingsUI } from './ui/settings-modal.js';
import { initGeoGebraModal } from './ui/geogebra-modal.js';
import { initThemeToggle } from './ui/theme.js';
import { initGuideModal } from './ui/guide-modal.js';
import { initStreakUI, hydrateStreak, resetStreakUI } from './ui/streak.js';
import {
  initAiLmsDashboard,
  syncRoleModeUI,
  refreshHomeAiSummaryBar,
  refreshStudentClassroomWidget,
  renderStudentAiDashboard,
  renderTeacherLmsScreen,
} from './ui/ai-lms-dashboard.js';

/** Đánh dấu người dùng vừa bấm nút Đăng nhập (để chỉ ghi Audit Log đúng thời điểm này) */
let explicitLoginPending = false;
/** Chống race condition khi đổi tài khoản nhanh trong `handleAuthStateChange` */
let authEpoch = 0;
let roadmap;
globalThis.LT9_API ??= /^(?:(?:www\.)?onluyendevbythkc\.click|[a-z0-9-]+\.thkc-ontap\.workers\.dev)$/i.test(globalThis.location?.hostname || '')
  ? 'https://ontap-lt9.thkc-ontap.workers.dev'
  : '';
globalThis.LT9_VAPID ??= '';
let historyRenderSeq = 0;
/** Hoãn reload bản cập nhật SW nếu người dùng đang làm bài hoặc soạn đề */
let pendingSwReload = false;
let pendingSwRegistration = null;
/** Làm sạch & chặn trình duyệt tự điền nền trên form đăng nhập khi quay về #screen-login */
let resetLoginFormState = () => {};

/* ==========================================================================
   KHỞI ĐỘNG ỨNG DỤNG
   ========================================================================== */

function captureDeepLinkParams() {
  try {
    const url = new URL(window.location.href);
    const exam = url.searchParams.get('exam')?.trim();
    const join = url.searchParams.get('join')?.trim();
    if (exam) sessionStorage.setItem('thkc_deeplink_exam', exam);
    if (join) sessionStorage.setItem('thkc_deeplink_join', join);
    // Giữ nguyên ?exam= / ?join= trên thanh địa chỉ cho tới sau khi đăng nhập xong
  } catch { /* ignore */ }
}

let currentStudentHomeTab = 'classroom';
/** UID hiện tại được phép đọc/ghi trạng thái giao diện cục bộ (CH-05) */
let activeViewUid = null;
/** Lưu tạm bước Wizard cần khôi phục sau khi `loadSubjects()` hoàn tất trên F5 */
let pendingWizardRestore = null;
/** Hủy chu kỳ khôi phục cuộn đang chạy nếu người dùng tự cuộn hoặc đổi màn */
let cancelScrollRestore = () => {};

function getCurrentScrollViewKey(screen = currentScreen()) {
  if (screen === 'home') {
    const sel = getState('selection') || {};
    const step = Number(sel.wizardStep) || 1;
    if (step === 1) return `home:1:${currentStudentHomeTab}`;
    return `home:${step}:${sel.subjectId || 'none'}`;
  }
  if (screen === 'ai') {
    const activeChip = /** @type {HTMLElement|null} */ (document.querySelector('[data-ai-radar-subj].is-active'));
    return `ai:${activeChip?.dataset.aiRadarSubj || 'default'}`;
  }
  if (screen === 'teacher') {
    const activeTab = /** @type {HTMLElement|null} */ (document.querySelector('[data-teacher-tab].is-active'));
    return `teacher:${activeTab?.dataset.teacherTab || 'classes'}`;
  }
  return null;
}

function captureCurrentScroll(screen = currentScreen()) {
  if (!activeViewUid) return;
  if (!ALLOWED_PERSIST_SCREENS.includes(screen)) return;
  if (document.body.dataset.screen === 'quiz') return;
  if (document.querySelector('dialog[open]')) return;
  const viewKey = getCurrentScrollViewKey(screen);
  if (!viewKey) return;
  saveScreenScroll(activeViewUid, viewKey, window.scrollY || 0);
}

function scheduleScrollRestore(viewKey, { fallbackTop = true } = {}) {
  cancelScrollRestore();
  if (!activeViewUid || !viewKey) return;
  if (currentScreen() === 'quiz' || document.body.dataset.screen === 'quiz') return;

  const targetY = getScreenScroll(activeViewUid, viewKey);
  if (targetY <= 0) {
    if (fallbackTop) window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    return;
  }

  let cancelled = false;
  let rafId = 0;
  const timers = [];
  const abortOnUserScroll = (e) => {
    if (e.type === 'keydown' && !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) {
      return;
    }
    cleanup();
  };
  const cleanup = () => {
    if (cancelled) return;
    cancelled = true;
    if (rafId) cancelAnimationFrame(rafId);
    timers.forEach((id) => clearTimeout(id));
    timers.length = 0;
    window.removeEventListener('wheel', abortOnUserScroll);
    window.removeEventListener('touchstart', abortOnUserScroll);
    window.removeEventListener('pointerdown', abortOnUserScroll);
    window.removeEventListener('keydown', abortOnUserScroll);
  };
  cancelScrollRestore = cleanup;

  window.addEventListener('wheel', abortOnUserScroll, { passive: true });
  window.addEventListener('touchstart', abortOnUserScroll, { passive: true });
  window.addEventListener('pointerdown', abortOnUserScroll, { passive: true });
  window.addEventListener('keydown', abortOnUserScroll, { passive: true });

  const applyOnce = () => {
    if (cancelled) return;
    if (currentScreen() === 'quiz' || document.body.dataset.screen === 'quiz') {
      cleanup();
      return;
    }
    if (getCurrentScrollViewKey() !== viewKey || document.querySelector('dialog[open]')) {
      cleanup();
      return;
    }
    window.scrollTo({ top: targetY, left: 0, behavior: 'instant' });
    if (Math.abs((window.scrollY || 0) - targetY) <= 4) {
      cleanup();
    }
  };

  rafId = requestAnimationFrame(() => {
    applyOnce();
    if (!cancelled) {
      timers.push(setTimeout(applyOnce, 120));
      timers.push(setTimeout(() => {
        applyOnce();
        cleanup();
      }, 380));
    }
  });
}

function initViewStateScrollPersistence() {
  let scrollSaveTimer = null;
  window.addEventListener(
    'scroll',
    () => {
      if (!activeViewUid) return;
      const scr = currentScreen();
      if (!ALLOWED_PERSIST_SCREENS.includes(scr) || document.body.dataset.screen === 'quiz') return;
      clearTimeout(scrollSaveTimer);
      scrollSaveTimer = setTimeout(() => captureCurrentScroll(scr), 150);
    },
    { passive: true }
  );
  window.addEventListener('pagehide', () => captureCurrentScroll());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') captureCurrentScroll();
  });
  window.addEventListener('thkc:capture-view-scroll', () => captureCurrentScroll());
  window.addEventListener('thkc:restore-view-scroll', (e) => {
    const scr = currentScreen();
    if (!ALLOWED_PERSIST_SCREENS.includes(scr) || document.body.dataset.screen === 'quiz') return;
    const explicitKey = /** @type {CustomEvent} */ (e).detail?.viewKey;
    scheduleScrollRestore(explicitKey || getCurrentScrollViewKey(scr), { fallbackTop: Boolean(/** @type {CustomEvent} */ (e).detail?.fallbackTop) });
  });
}

function syncHomeWizardNavVisibility(step = Number(getState('selection')?.wizardStep) || 1, tabName = currentStudentHomeTab) {
  const nav = document.getElementById('home-wizard-nav');
  if (!nav) return;
  nav.hidden = !(step > 1 || (step === 1 && tabName === 'practice'));
}

export function setStudentHomeTab(tabName = 'classroom', { persist = true, restoreScroll = true } = {}) {
  const target = ['classroom', 'practice', 'progress'].includes(tabName) ? tabName : 'classroom';
  const step = Number(getState('selection')?.wizardStep) || 1;
  if (persist && currentScreen() === 'home' && step === 1 && currentStudentHomeTab !== target) {
    captureCurrentScroll('home');
    pendingWizardRestore = null;
  }
  currentStudentHomeTab = target;
  const tabsWrap = document.getElementById('student-home-tabs');
  if (tabsWrap) {
    tabsWrap.querySelectorAll('[data-home-tab]').forEach((btn) => {
      const isAct = /** @type {HTMLElement} */ (btn).dataset.homeTab === target;
      btn.classList.toggle('is-active', isAct);
      btn.classList.toggle('btn--primary', isAct);
      btn.classList.toggle('btn--ghost', !isAct);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
      btn.setAttribute('tabindex', isAct ? '0' : '-1');
    });
  }
  const step1 = document.getElementById('wizard-step-1');
  if (step1) {
    step1.querySelectorAll('[data-home-panel]').forEach((panel) => {
      const pName = /** @type {HTMLElement} */ (panel).dataset.homePanel;
      /** @type {HTMLElement} */ (panel).hidden = pName !== target;
    });
  }
  syncHomeWizardNavVisibility(step, target);
  if (persist && activeViewUid) {
    patchViewState(activeViewUid, (vs) => {
      vs.home.tab = target;
      return vs;
    });
  }
  if (restoreScroll && currentScreen() === 'home' && step === 1) {
    scheduleScrollRestore(`home:1:${target}`, { fallbackTop: true });
  }
}

function initStudentHomeTabs() {
  const tabsWrap = document.getElementById('student-home-tabs');
  if (!tabsWrap) return;
  tabsWrap.addEventListener('click', (e) => {
    const btn = /** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-home-tab]');
    if (!btn) return;
    setStudentHomeTab(btn.dataset.homeTab || 'classroom');
  });
  tabsWrap.addEventListener('keydown', (e) => {
    const tabs = Array.from(tabsWrap.querySelectorAll('[role="tab"][data-home-tab]'));
    if (!tabs.length) return;
    const currentIdx = tabs.indexOf(/** @type {Element} */ (document.activeElement));
    if (currentIdx === -1) return;
    let nextIdx = currentIdx;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    else return;
    e.preventDefault();
    const nextTab = /** @type {HTMLElement} */ (tabs[nextIdx]);
    setStudentHomeTab(nextTab.dataset.homeTab || 'classroom');
    nextTab.focus();
  });
  setStudentHomeTab('classroom', { persist: false, restoreScroll: false });
}

function initInAppBrowserBanner() {
  const ua = navigator.userAgent || '';
  const isInApp = /Zalo|FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\//i.test(ua);
  const banner = document.getElementById('inapp-browser-banner');
  if (!banner) return;
  banner.hidden = !isInApp;
  const copyBtn = document.getElementById('btn-copy-full-link');
  copyBtn?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast('Đã sao chép liên kết đầy đủ! Hãy dán vào Safari hoặc Chrome để mở.', 'success');
    } catch {
      window.prompt('Sao chép liên kết dưới đây và mở bằng Safari / Chrome:', window.location.href);
    }
  });
}

function applyPendingDeepLinkIfAny() {
  if (currentScreen() !== 'home') return;
  try {
    const exam = sessionStorage.getItem('thkc_deeplink_exam');
    const join = sessionStorage.getItem('thkc_deeplink_join');
    if (!exam && !join) return;

    // Dọn query params sau khi người dùng đã đăng nhập & vào màn hình chính
    const url = new URL(window.location.href);
    if (url.searchParams.has('exam') || url.searchParams.has('join')) {
      url.searchParams.delete('exam');
      url.searchParams.delete('join');
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    }

    setStudentHomeTab('classroom');
    if (exam) {
      sessionStorage.removeItem('thkc_deeplink_exam');
      const examInput = /** @type {HTMLInputElement|null} */ (document.getElementById('input-exam-code'));
      if (examInput) {
        examInput.value = exam;
        examInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        examInput.focus();
      }
      showToast(`Đã điền sẵn Mã đề ${exam}. Bấm "Vào thi" để bắt đầu!`, 'info');
    } else if (join) {
      sessionStorage.removeItem('thkc_deeplink_join');
      const classInput = /** @type {HTMLInputElement|null} */ (document.getElementById('input-class-code'));
      if (classInput) {
        classInput.value = join;
        classInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        classInput.focus();
      }
      showToast(`Đã điền sẵn Mã lớp ${join}. Nhập họ tên rồi bấm "Xin vào lớp"!`, 'info');
    }
  } catch { /* ignore */ }
}

function bootstrap() {
  captureDeepLinkParams();
  initInAppBrowserBanner();
  initStudentHomeTabs();
  initStreakUI({
    showToast,
    onPractice: () => {
      goToWizardStep(1, { pushHistory: false });
      setStudentHomeTab('practice');
    },
    onOpenLT9: () => {
      const lt9Btn = document.getElementById('lt9-open');
      if (lt9Btn && !lt9Btn.hidden) lt9Btn.click();
    },
  });
  registerServiceWorker();

  // 1) Khởi tạo Router & quyền truy cập màn hình
  initRouter();
  initViewStateScrollPersistence();
  setBeforeLeaveScreenHandler((prevScreen) => {
    cancelScrollRestore();
    if (ALLOWED_PERSIST_SCREENS.includes(prevScreen)) {
      captureCurrentScroll(prevScreen);
    }
  });
  setAccessControl((target) => {
    const user = getState('user');
    if (!user && target !== 'login') return 'login';
    if (user && target === 'login') return 'home';
    if (user && target === 'teacher' && user.role !== 'teacher' && user.role !== 'admin') {
      return 'home';
    }
    return true;
  });

  onScreen('home', {
    enter: () => {
      if (pendingSwReload) {
        pendingSwReload = false;
        if (pendingSwRegistration?.waiting) {
          pendingSwRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
        } else {
          window.location.reload();
        }
        return;
      }
      if (activeViewUid) {
        patchViewState(activeViewUid, (vs) => {
          vs.lastScreen = 'home';
          return vs;
        });
      }
      refreshHomeHistory();
      refreshHomeAiSummaryBar();
      refreshStudentClassroomWidget();
      const subjects = getState('subjects');
      if (subjects && subjects.length) renderSubjectCards(subjects);
      const step = getState('selection').wizardStep || 1;
      goToWizardStep(step, { pushHistory: false, persist: !pendingWizardRestore, restoreScroll: true });
      applyPendingDeepLinkIfAny();
    },
  });

  setSameScreenPopHandler((histState) => {
    if (currentScreen() !== 'home') return false;
    const step = Number(histState?.wizardStep) || 1;
    goToWizardStep(step, { pushHistory: false, persist: true, restoreScroll: true });
    return true;
  });

  onScreen('quiz', {
    enter: () => {
      cancelScrollRestore();
      pendingWizardRestore = null;
      resetSmartHeader();
    },
    leave: () => cleanupQuizScreen(),
  });

  onScreen('ai', {
    enter: () => {
      if (activeViewUid) {
        patchViewState(activeViewUid, (vs) => {
          vs.lastScreen = 'ai';
          return vs;
        });
      }
      renderStudentAiDashboard();
      scheduleScrollRestore(getCurrentScrollViewKey('ai'), { fallbackTop: true });
    },
  });

  onScreen('teacher', {
    enter: () => {
      if (activeViewUid) {
        patchViewState(activeViewUid, (vs) => {
          vs.lastScreen = 'teacher';
          return vs;
        });
      }
      renderTeacherLmsScreen();
      scheduleScrollRestore(getCurrentScrollViewKey('teacher'), { fallbackTop: true });
    },
  });

  // 2) Khởi tạo các module UI & Offline
  initThemeToggle();
  initFullscreenToggle();
  initGuideModal();
  initOfflineSync();
  document.getElementById('a00-panel')?.addEventListener('toggle',async event=>{
    const panel = event.currentTarget;
    if (!panel.open) return;
    try {
      const { mountArchive } = await import('./ui/a00-panel.js');
      mountArchive(panel);
    } catch {
      panel.querySelector('output').textContent = 'Không mở được hồ sơ. Hãy tải lại trang.';
    }
  });
  initSmartHeader();
  initAccordion();
  initGeoGebraModal();
  initSettingsModal({ toast: showToast });
  initQuizController({ confirm: showConfirm, toast: showToast });
  initAiLmsDashboard({ toast: showToast, confirm: showConfirm });
  initSwipeGesture(document.getElementById('quiz-container'), {
    onSwipeLeft: () => { if (getQuizViewMode() === 'single') nextQuestion(); },
    onSwipeRight: () => { if (getQuizViewMode() === 'single') prevQuestion(); },
  });

  bindAuthEvents();
  bindRenameModalEvents();
  bindHomeWizardEvents();
  bindNetworkIndicators();

  // Tự động đồng bộ tên & email trên Topbar khi hồ sơ user thay đổi
  subscribe('user', () => syncUserIdentityUI());

  watchAuth(handleAuthStateChange);
}

let fullscreenInitialized = false;

function initFullscreenToggle() {
  if (fullscreenInitialized) return;
  fullscreenInitialized = true;

  const buttons = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-action="toggle-fullscreen"]')
  );
  if (!buttons.length) return;

  const supported = Boolean(
    document.fullscreenEnabled &&
    typeof document.documentElement?.requestFullscreen === 'function'
  );
  if (!supported) {
    buttons.forEach((btn) => { btn.hidden = true; });
    return;
  }

  const syncFullscreenUI = () => {
    const isFs = Boolean(document.fullscreenElement);
    document.body.classList.toggle('is-fullscreen', isFs);
    const label = isFs ? 'Thoát toàn màn hình' : 'Toàn màn hình';
    buttons.forEach((btn) => {
      btn.setAttribute('aria-pressed', isFs ? 'true' : 'false');
      btn.setAttribute('aria-label', label);
      btn.title = label;
      const enterIcon = btn.querySelector('.btn-fullscreen__icon-enter');
      const exitIcon = btn.querySelector('.btn-fullscreen__icon-exit');
      const textEl = btn.querySelector('.btn-fullscreen__label');
      if (enterIcon) enterIcon.hidden = isFs;
      if (exitIcon) exitIcon.hidden = !isFs;
      if (textEl) textEl.textContent = label;
    });
  };

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      try {
        if (!document.fullscreenElement) {
          const p = document.documentElement.requestFullscreen();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } else if (typeof document.exitFullscreen === 'function') {
          const p = document.exitFullscreen();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch (_) {
        // Trình duyệt từ chối fullscreen trong ngữ cảnh hiện tại
      }
    });
  });

  document.addEventListener('fullscreenchange', syncFullscreenUI);
  syncFullscreenUI();
}

/* ==========================================================================
   SERVICE WORKER (PWA)
   ========================================================================== */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  const isBusyScreen = () => {
    const loader = document.getElementById('app-loader');
    if (loader && !loader.classList.contains('is-done')) return false;
    if (document.querySelector('dialog[open], .modal:not(dialog):not([hidden]), .ggb-modal:not([hidden])')) {
      return true;
    }
    const scr = currentScreen();
    if (scr === 'quiz') return true;
    if (scr === 'teacher') {
      const rawText = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('custom-exam-raw-text'));
      if (rawText && rawText.value.trim().length > 0) return true;
      const parsedPreview = document.getElementById('custom-exam-parsed-preview');
      if (parsedPreview && !parsedPreview.hidden) return true;
      const editingBanner = document.getElementById('custom-exam-editing-banner');
      if (editingBanner && !editingBanner.hidden) return true;
      const presOverlay = document.getElementById('teach-presenter-overlay');
      if (presOverlay && !presOverlay.hidden) return true;
      const ggbStudio = document.getElementById('teach-ggb-studio-overlay');
      if (ggbStudio && !ggbStudio.hidden) return true;
      const teachPane = document.querySelector('[data-teacher-pane="teaching"]');
      if (teachPane && !/** @type {HTMLElement} */ (teachPane).hidden && teachPane.querySelector('.teach-slide-thumb')) {
        return true;
      }
      return false;
    }
    return false;
  };

  let refreshing = false;
  let hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Lần cài đầu clients.claim() nhận trang hiện tại, chưa có bản cũ cần thay.
    if (!hadController && navigator.serviceWorker.controller) {
      hadController = true;
      return;
    }
    if (refreshing) return;
    if (isBusyScreen()) {
      pendingSwReload = true;
      showToast('Đã có bản cập nhật mới — sẽ tự làm mới sau khi bạn hoàn thành phiên hiện tại.', 'info');
      return;
    }
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./service-worker.js', { updateViaCache: 'none' })
      .then((reg) => {
        pendingSwRegistration = reg;
        const promptOrActivate = (sw) => {
          if (!sw) return;
          if (isBusyScreen()) {
            pendingSwReload = true;
            showToast('Đã tải sẵn bản cập nhật mới — sẽ áp dụng khi bạn về Trang chủ.', 'info');
          } else {
            sw.postMessage({ type: 'SKIP_WAITING' });
          }
        };
        if (reg.waiting) promptOrActivate(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          nw?.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              promptOrActivate(nw);
            }
          });
        });
        reg.update().catch(() => {});
      })
      .catch((err) => console.warn('[pwa] Không đăng ký được Service Worker:', err));
  });
}

/* ==========================================================================
   XÁC THỰC & ĐỒNG BỘ KHI ĐĂNG NHẬP
   ========================================================================== */

function resetAccountLocalUiState(nextUid = null) {
  cancelScrollRestore();
  pendingWizardRestore = null;
  activeViewUid = null;
  setStudentHomeTab('classroom', { persist: false, restoreScroll: false });
  const topicSearchInput = /** @type {HTMLInputElement|null} */ (document.getElementById('step2-topic-search'));
  if (topicSearchInput) topicSearchInput.value = '';
  const catList = document.getElementById('category-accordion-list');
  if (catList) catList.innerHTML = '';
  document.querySelectorAll('input[name="quizPart"]').forEach((el) => {
    /** @type {HTMLInputElement} */ (el).checked = true;
  });
  window.dispatchEvent(new CustomEvent('thkc:account-changed', { detail: { uid: nextUid } }));
}

async function handleAuthStateChange(fbUser) {
  const loader = document.getElementById('app-loader');
  const myEpoch = ++authEpoch;
  const prevUid = activeViewUid;
  if (prevUid && prevUid !== (fbUser?.uid || null)) {
    resetAccountLocalUiState(fbUser?.uid || null);
  }
  // Do not leave lock-screen notifications linked to a different signed-in user.
  if (navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type:'LT9_ACCOUNT', uid:fbUser?.uid || null });
  }
  const archivePanel = document.getElementById('a00-panel');
  if (archivePanel) {
    archivePanel.open = false;
    archivePanel.onchange = null;
    const subjSel = /** @type {HTMLSelectElement|null} */ (archivePanel.querySelector('[name=subject]'));
    const daysSel = /** @type {HTMLSelectElement|null} */ (archivePanel.querySelector('[name=days]'));
    const dateFrom = /** @type {HTMLInputElement|null} */ (archivePanel.querySelector('[name=dateFrom]'));
    const dateTo = /** @type {HTMLInputElement|null} */ (archivePanel.querySelector('[name=dateTo]'));
    const dateWrap = /** @type {HTMLElement|null} */ (archivePanel.querySelector('[data-date-range]'));
    if (subjSel) subjSel.value = '';
    if (daysSel) daysSel.value = '0';
    if (dateFrom) dateFrom.value = '';
    if (dateTo) dateTo.value = '';
    if (dateWrap) dateWrap.hidden = true;
    const archiveOut = archivePanel.querySelector('output');
    if (archiveOut) archiveOut.textContent = '';
    archivePanel.querySelectorAll('button').forEach(button => { button.onclick = null; });
  }
  roadmap?.dispose();
  roadmap = null;

  if (!fbUser) {
    explicitLoginPending = false;
    resetStreakUI();
    clearSessionCachesOnLogout();
    resetSession();
    const joinNameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('input-student-fullname'));
    if (joinNameInput) joinNameInput.value = '';
    const examCodeInput = /** @type {HTMLInputElement|null} */ (document.getElementById('input-exam-code'));
    if (examCodeInput) examCodeInput.value = '';
    const classCodeInput = /** @type {HTMLInputElement|null} */ (document.getElementById('input-class-code'));
    if (classCodeInput) classCodeInput.value = '';
    resetAccountLocalUiState(null);
    await navigate('login', { replace: true, force: true });
    resetLoginFormState();
    hideLoader(loader);
    return;
  }

  const user = {
    uid: fbUser.uid,
    email: fbUser.email || '',
    displayName: fbUser.displayName || '',
  };
  setState('user', user);

  const emailEl = document.getElementById('user-email');
  if (emailEl) emailEl.textContent = user.email || 'Học sinh';
  const teacherEmailEl = document.getElementById('teacher-user-email');
  if (teacherEmailEl) teacherEmailEl.textContent = user.email || 'Giáo viên';

  // Nếu vừa đăng nhập qua form hoặc Google Redirect -> đẩy Audit Log
  const isRedirectLogin = (() => {
    try {
      const flag = sessionStorage.getItem('thkc_redirect_login') === '1';
      if (flag) sessionStorage.removeItem('thkc_redirect_login');
      return flag;
    } catch { return false; }
  })();
  if (explicitLoginPending || isRedirectLogin) {
    explicitLoginPending = false;
    logLogin(user);
  }

  refreshPendingCount();
  const withTimeout = (p, ms, fb) => Promise.race([p, new Promise((r) => setTimeout(() => r(fb), ms))]);
  const profileData = await withTimeout(loadUserProfile(user), 3500, null);
  if (myEpoch !== authEpoch) return;

  // Throttle touchLastLogin sau khi loadUserProfile xong để tránh race condition tạo hồ sơ user mới
  const touchKey = `thkc_last_touch_${user.uid}`;
  let shouldTouch = true;
  try {
    const lastTs = Number(localStorage.getItem(touchKey) || 0);
    if (lastTs && Date.now() - lastTs < 12 * 60 * 60 * 1000) shouldTouch = false;
    if (shouldTouch) localStorage.setItem(touchKey, String(Date.now()));
  } catch { /* ignore */ }
  if (shouldTouch) touchLastLogin(user);

  hydrateAiModel(profileData?.aiModel || null);
  hydrateStreak(user.uid, { progressSummary: profileData?.progressSummary || null });
  syncUserIdentityUI();
  syncRoleModeUI();
  syncStep3InlineSettingsUI();

  // Khôi phục trạng thái màn / tab / chuyên đề cục bộ theo tài khoản (không bao giờ khôi phục màn thi `quiz`)
  activeViewUid = user.uid;
  const savedView = readViewState(user.uid);
  let hasPendingDeepLink = false;
  try {
    hasPendingDeepLink = Boolean(
      sessionStorage.getItem('thkc_deeplink_exam') || sessionStorage.getItem('thkc_deeplink_join')
    );
  } catch { /* ignore */ }

  patchState('selection', {
    wizardStep: 1,
    parts: Array.isArray(savedView?.home?.parts) && savedView.home.parts.length ? savedView.home.parts : [1, 2, 3],
  });
  setStudentHomeTab(hasPendingDeepLink ? 'classroom' : (savedView?.home?.tab || 'classroom'), {
    persist: false,
    restoreScroll: false,
  });

  const hashTarget = window.location.hash;
  const canTeacher = user.role === 'teacher' || user.role === 'admin' || getState('user')?.role === 'teacher' || getState('user')?.role === 'admin';
  let initialScreen = getState('user')?.viewRole === 'teacher' ? 'teacher' : 'home';
  if (hashTarget === '#teacher' && canTeacher) {
    initialScreen = 'teacher';
  } else if (hasPendingDeepLink) {
    initialScreen = 'home';
  } else if (savedView?.lastScreen === 'teacher' && canTeacher) {
    initialScreen = 'teacher';
  } else if (savedView?.lastScreen === 'ai') {
    initialScreen = 'ai';
  } else if (savedView?.lastScreen === 'home') {
    initialScreen = 'home';
  }

  if (
    initialScreen === 'home' &&
    !hasPendingDeepLink &&
    savedView?.home?.wizardStep > 1 &&
    savedView?.home?.subjectId
  ) {
    pendingWizardRestore = {
      uid: user.uid,
      wizardStep: savedView.home.wizardStep,
      subjectId: savedView.home.subjectId,
      topicId: savedView.home.topicId || null,
      topicName: savedView.home.topicName || null,
      levelId: savedView.home.levelId || null,
      levelName: savedView.home.levelName || null,
      parts: savedView.home.parts || [1, 2, 3],
    };
  } else {
    pendingWizardRestore = null;
  }

  if (!currentScreen() || currentScreen() === 'login' || (prevUid && prevUid !== user.uid)) {
    await navigate(initialScreen, { replace: true, force: true });
  }
  if (myEpoch !== authEpoch) return;
  hideLoader(loader);
  if (initialScreen === 'home') applyPendingDeepLinkIfAny();
  if (globalThis.LT9_ENABLED !== false) {
    import('./roadmap/ui.js').then(({ mount }) => {
      if (myEpoch === authEpoch) roadmap = mount(fbUser, loadQuestions, startQuiz);
    }).catch(() => console.warn('Chưa tải được Lộ trình 9+'));
  }

  // Chạy ngầm: đồng bộ trạng thái bài đã làm từ progressSummary, đồng bộ 1-read Overlay Manifest, đẩy hàng đợi offline & dọn lịch sử > 365 ngày
  refreshSubjects(myEpoch);
  syncUserProgress(profileData?.progressSummary || null).then(() => {
    if (myEpoch !== authEpoch) return;
    const subjects = getState('subjects');
    if (subjects && subjects.length) renderSubjectCards(subjects);
    if (currentScreen() === 'home') {
      const step = getState('selection').wizardStep || 1;
      const subj = getSubjectById(getState('selection').subjectId);
      if (step === 2 && subj) populateStep2Topics(subj);
      else if (step === 3 && subj) populateStep3Config(subj);
    }
  });
  (async () => {
    try {
      if (getQueue(user.uid, 'assignment_submission').length > 0) {
        await import('./services/classroom.service.js');
      }
      const { synced } = await flushQueue();
      if (myEpoch === authEpoch && synced > 0) refreshHomeHistory();
    } catch { /* ignore */ }
  })();
  scheduleAutoClean();
}

async function refreshSubjects(epoch) {
  const hosts = document.querySelectorAll('#subject-list, #teacher-subject-status');
  const status = document.getElementById('teacher-subject-status');
  if (!getState('subjects').length) {
    hosts.forEach(host => { host.textContent = 'Đang tải môn học…'; });
    if (status) status.hidden = false;
  }
  let overlayReady = false;
  const overlay = syncBankOverlayManifest(false).then(() => { overlayReady = true; }).catch(() => {});
  try {
    const subjects = await loadSubjects();
    if (epoch !== authEpoch) return;
    if (status) status.hidden = true;
    renderSubjectCards(subjects);
    if (
      pendingWizardRestore &&
      pendingWizardRestore.uid === activeViewUid &&
      currentScreen() === 'home'
    ) {
      const restore = pendingWizardRestore;
      pendingWizardRestore = null;
      if (getSubjectById(restore.subjectId)) {
        patchState('selection', {
          subjectId: restore.subjectId,
          topicId: restore.topicId,
          topicName: restore.topicName,
          levelId: restore.levelId,
          levelName: restore.levelName,
          parts: restore.parts,
        });
        document.querySelectorAll('input[name="quizPart"]').forEach((el) => {
          const inp = /** @type {HTMLInputElement} */ (el);
          inp.checked = restore.parts.includes(Number(inp.value));
        });
        goToWizardStep(restore.wizardStep, { pushHistory: false, persist: false, restoreScroll: true });
      }
    } else if (currentScreen() === 'home' && Number(getState('selection')?.wizardStep || 1) === 1) {
      scheduleScrollRestore(getCurrentScrollViewKey('home'), { fallbackTop: false });
    }
    // Cập nhật số câu khi manifest về sau danh mục cục bộ.
    if (overlayReady) return;
    await overlay;
    if (epoch !== authEpoch) return;
    const updated = await loadSubjects();
    if (epoch === authEpoch && updated.some((s, i) => s.total !== subjects[i]?.total)) {
      renderSubjectCards(updated);
    }
  } catch (err) {
    if (epoch !== authEpoch || getState('subjects').length) return;
    console.warn('[app] Không tải được môn học:', err);
    hosts.forEach(host => {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn--ghost';
      retry.textContent = 'Tải lại danh sách môn';
      retry.onclick = () => refreshSubjects(epoch);
      host.replaceChildren(retry);
    });
  }
}

function hideLoader(loader) {
  if (!loader || loader.classList.contains('is-done')) return;
  loader.classList.add('is-done');
  loader.setAttribute('aria-hidden', 'true');
  if ('serviceWorker' in navigator) {
    requestAnimationFrame(() => setTimeout(() => {
      navigator.serviceWorker.ready.then(reg => reg.active?.postMessage({ type: 'SCREEN_READY' }));
    }, 0));
  }
}

function bindAuthEvents() {
  const form = /** @type {HTMLFormElement} */ (document.getElementById('login-form'));
  const emailInput = /** @type {HTMLInputElement} */ (document.getElementById('login-email'));
  const passInput = /** @type {HTMLInputElement} */ (document.getElementById('login-password'));
  const togglePassBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-toggle-password'));
  const errorEl = /** @type {HTMLElement} */ (document.getElementById('login-error'));
  const loginBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-login'));
  const googleBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-login-google'));
  const logoutBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-logout'));

  // Kiểm tra trường hợp vừa quay lại từ luồng Google Redirect (trên điện thoại/PWA chặn popup)
  completeRedirectLogin().then((redirectUser) => {
    if (redirectUser) {
      explicitLoginPending = true;
    }
  });

  // Ẩn/hiện mật khẩu
  togglePassBtn?.addEventListener('click', () => {
    const isPassword = passInput.type === 'password';
    passInput.type = isPassword ? 'text' : 'password';
    togglePassBtn.setAttribute('aria-pressed', isPassword ? 'true' : 'false');
    togglePassBtn.setAttribute('aria-label', isPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
  });

  // Đăng nhập bằng tài khoản Google
  googleBtn?.addEventListener('click', async () => {
    if (errorEl) errorEl.hidden = true;
    googleBtn.disabled = true;
    googleBtn.classList.add('is-loading');
    explicitLoginPending = true;

    try {
      await loginWithGoogle();
    } catch (err) {
      explicitLoginPending = false;
      if (errorEl) {
        errorEl.textContent = err.message || 'Đăng nhập Google thất bại.';
        errorEl.hidden = false;
      }
    } finally {
      googleBtn.disabled = false;
      googleBtn.classList.remove('is-loading');
    }
  });

  // Đăng nhập / Tự đăng ký bằng Email & Mật khẩu + Quên mật khẩu
  let isRegisterMode = false;
  let userTouchedLoginForm = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let loginReadOnlyTimer = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let loginAutofillSweepTimer = null;
  let loginAutofillGuardUntil = 0;

  const toggleRegBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-toggle-register-mode'));
  const forgotBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-forgot-password'));
  const loginBtnText = loginBtn?.querySelector('.btn__text');

  const clearLoginAutofillTimers = () => {
    if (loginReadOnlyTimer !== null) {
      clearTimeout(loginReadOnlyTimer);
      loginReadOnlyTimer = null;
    }
    if (loginAutofillSweepTimer !== null) {
      clearInterval(loginAutofillSweepTimer);
      loginAutofillSweepTimer = null;
    }
  };

  const unlockLoginInputs = () => {
    userTouchedLoginForm = true;
    clearLoginAutofillTimers();
    if (emailInput && emailInput.readOnly) emailInput.readOnly = false;
    if (passInput && passInput.readOnly) passInput.readOnly = false;
  };

  const scrubSilentLoginAutofill = () => {
    if (userTouchedLoginForm) return;
    if (Date.now() > loginAutofillGuardUntil) {
      if (loginAutofillSweepTimer !== null) {
        clearInterval(loginAutofillSweepTimer);
        loginAutofillSweepTimer = null;
      }
      return;
    }
    if (document.activeElement === emailInput || document.activeElement === passInput) {
      unlockLoginInputs();
      return;
    }
    if (emailInput && emailInput.value !== '') emailInput.value = '';
    if (passInput && passInput.value !== '') passInput.value = '';
  };

  resetLoginFormState = () => {
    clearLoginAutofillTimers();
    userTouchedLoginForm = false;
    loginAutofillGuardUntil = Date.now() + 1000;

    form?.reset();
    if (emailInput) {
      emailInput.defaultValue = '';
      emailInput.value = '';
      emailInput.removeAttribute('aria-invalid');
    }
    if (passInput) {
      passInput.defaultValue = '';
      passInput.value = '';
      passInput.type = 'password';
      passInput.removeAttribute('aria-invalid');
    }
    if (togglePassBtn) {
      togglePassBtn.setAttribute('aria-pressed', 'false');
      togglePassBtn.setAttribute('aria-label', 'Hiện mật khẩu');
    }
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = '';
    }
    isRegisterMode = false;
    if (loginBtnText) loginBtnText.textContent = 'Đăng nhập';
    if (toggleRegBtn) toggleRegBtn.textContent = 'Chưa có tài khoản? Đăng ký';

    const loginScreenEl = document.getElementById('screen-login');
    const isLoginVisible = Boolean(loginScreenEl && !loginScreenEl.hidden);
    if (isLoginVisible && document.activeElement !== emailInput && document.activeElement !== passInput) {
      if (emailInput) emailInput.readOnly = true;
      if (passInput) passInput.readOnly = true;
      loginReadOnlyTimer = setTimeout(() => {
        loginReadOnlyTimer = null;
        if (emailInput) emailInput.readOnly = false;
        if (passInput) passInput.readOnly = false;
        scrubSilentLoginAutofill();
      }, 100);
    } else {
      if (emailInput) emailInput.readOnly = false;
      if (passInput) passInput.readOnly = false;
    }

    if (isLoginVisible) {
      loginAutofillSweepTimer = setInterval(scrubSilentLoginAutofill, 80);
    }
  };

  [emailInput, passInput].forEach((inputEl) => {
    if (!inputEl) return;
    ['pointerdown', 'mousedown', 'touchstart', 'keydown', 'focusin'].forEach((evtName) => {
      inputEl.addEventListener(evtName, unlockLoginInputs);
    });
    ['input', 'change'].forEach((evtName) => {
      inputEl.addEventListener(evtName, scrubSilentLoginAutofill);
    });
  });

  onScreen('login', {
    enter: () => resetLoginFormState(),
    leave: () => {
      clearLoginAutofillTimers();
      if (emailInput) {
        emailInput.readOnly = false;
        emailInput.value = '';
      }
      if (passInput) {
        passInput.readOnly = false;
        passInput.value = '';
        passInput.type = 'password';
      }
    },
  });

  toggleRegBtn?.addEventListener('click', () => {
    isRegisterMode = !isRegisterMode;
    if (errorEl) errorEl.hidden = true;
    if (loginBtnText) loginBtnText.textContent = isRegisterMode ? 'Đăng ký tài khoản' : 'Đăng nhập';
    toggleRegBtn.textContent = isRegisterMode ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Đăng ký';
  });

  forgotBtn?.addEventListener('click', async () => {
    if (errorEl) errorEl.hidden = true;
    passInput?.removeAttribute('aria-invalid');
    if (isRegisterMode) {
      isRegisterMode = false;
      if (loginBtnText) loginBtnText.textContent = 'Đăng nhập';
      if (toggleRegBtn) toggleRegBtn.textContent = 'Chưa có tài khoản? Đăng ký';
    }
    try {
      await resetPassword(emailInput?.value || '');
      showToast('Đã gửi liên kết đặt lại mật khẩu vào Email của bạn (kiểm tra cả hộp thư Spam).', 'success');
    } catch (err) {
      if (errorEl) {
        errorEl.textContent = err.message || 'Không gửi được email khôi phục mật khẩu.';
        errorEl.hidden = false;
      }
      emailInput?.setAttribute('aria-invalid', 'true');
      emailInput?.focus();
    }
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (errorEl) errorEl.hidden = true;
    emailInput?.removeAttribute('aria-invalid');
    passInput?.removeAttribute('aria-invalid');

    loginBtn?.classList.add('is-loading');
    explicitLoginPending = true;

    try {
      if (isRegisterMode) {
        await registerWithEmail(emailInput.value, passInput.value);
        showToast('Đăng ký tài khoản thành công!', 'success');
      } else {
        await login(emailInput.value, passInput.value);
      }
      resetLoginFormState();
    } catch (err) {
      explicitLoginPending = false;
      if (errorEl) {
        errorEl.textContent = err.message || 'Đăng nhập thất bại.';
        errorEl.hidden = false;
      }
      if (err.code === 'auth/invalid-email') {
        emailInput?.setAttribute('aria-invalid', 'true');
        emailInput?.focus();
      } else {
        passInput?.setAttribute('aria-invalid', 'true');
        passInput?.focus();
      }
    } finally {
      loginBtn?.classList.remove('is-loading');
    }
  });

  // Đăng xuất (dùng chung cho cả Không gian Học sinh & Không gian Giáo viên)
  const handleLogoutClick = async () => {
    const pending = getState('pendingCount');
    const msg = pending > 0
      ? `Bạn đang có ${pending} mục chờ đồng bộ. Dữ liệu vẫn được giữ an toàn trên máy và sẽ đồng bộ khi bạn đăng nhập lại. Bạn muốn đăng xuất?`
      : 'Bạn có chắc chắn muốn đăng xuất khỏi tài khoản?';

    const ok = await showConfirm({
      title: 'Đăng xuất',
      message: msg,
      okText: 'Đăng xuất',
    });
    if (!ok) return;

    try {
      await roadmap?.unlink().catch(() => {});
      await logout();
      if (!userTouchedLoginForm) resetLoginFormState();
      clearSessionCachesOnLogout();
      showToast('Đã đăng xuất và dọn bộ nhớ phiên.', 'info');
    } catch (err) {
      showToast('Không thể đăng xuất. Vui lòng thử lại.', 'error');
    }
  };
  logoutBtn?.addEventListener('click', handleLogoutClick);
  document.getElementById('btn-teacher-logout')?.addEventListener('click', handleLogoutClick);
}

function syncUserIdentityUI() {
  const user = getState('user');
  if (!user) return;
  const email = user.email || '';
  const displayName = (user.displayName || '').trim() || (email ? email.split('@')[0] : 'Người dùng');

  const nameEl = document.getElementById('user-display-name');
  if (nameEl) nameEl.textContent = displayName;
  const teacherNameEl = document.getElementById('teacher-display-name');
  if (teacherNameEl) teacherNameEl.textContent = displayName;

  const emailEl = document.getElementById('user-email');
  if (emailEl) emailEl.textContent = email;
  const teacherEmailEl = document.getElementById('teacher-user-email');
  if (teacherEmailEl) teacherEmailEl.textContent = email;

  // Điền sẵn họ tên khi học sinh xin vào lớp nếu chưa nhập
  const joinNameInput = /** @type {HTMLInputElement|null} */ (document.getElementById('input-student-fullname'));
  if (joinNameInput && !joinNameInput.value.trim() && user.displayName) {
    joinNameInput.value = user.displayName;
  }
}

function bindRenameModalEvents() {
  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('rename-dialog'));
  const form = /** @type {HTMLFormElement|null} */ (document.getElementById('rename-form'));
  const input = /** @type {HTMLInputElement|null} */ (document.getElementById('rename-input'));
  if (!dialog || !form || !input) return;

  const close = () => {
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
    document.body.classList.remove('is-locked');
  };

  document.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement|null} */ (e.target);
    if (target?.closest?.('[data-action="edit-display-name"]')) {
      const user = getState('user');
      input.value = user?.displayName || (user?.email ? user.email.split('@')[0] : '');
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
      document.body.classList.add('is-locked');
      setTimeout(() => input.select(), 40);
    } else if (target?.closest?.('[data-action="close-rename"]')) {
      close();
    }
  });

  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) close();
  });
  dialog.addEventListener('close', () => document.body.classList.remove('is-locked'));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const saved = await saveDisplayName(input.value);
      syncUserIdentityUI();
      close();
      showToast(`✓ Đã cập nhật tên hiển thị: ${saved}`, 'success');
    } catch (err) {
      showToast(err.message || 'Không lưu được tên hiển thị.', 'error');
    }
  });
}

/* ==========================================================================
   TRANG CHỦ: LUỒNG WIZARD (1 -> 2 -> 3) & CHỌN PHẦN ÔN
   ========================================================================== */

function bindHomeWizardEvents() {
  // Nút Quay lại ở Màn hình 2 -> lùi về Màn hình 1 (chọn môn)
  document.getElementById('btn-back-step-2')?.addEventListener('click', () => {
    goToWizardStep(1);
  });

  // Nút Quay lại ở Màn hình 3 -> lùi về Màn hình 2 (chọn chuyên đề & mức độ)
  document.getElementById('btn-back-step-3')?.addEventListener('click', () => {
    goToWizardStep(2);
  });

  // Màn hình 2: đóng/mở chuyên đề & chọn mức độ (delegation trên #category-accordion-list)
  const catListEl = document.getElementById('category-accordion-list');
  catListEl?.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement|null} */ (e.target);
    if (!target) return;

    // 1) Bấm nút mức độ (hoặc "Tất cả") -> lưu lựa chọn và qua Màn hình 3
    const scopeBtn = target.closest('.lesson-btn');
    if (scopeBtn) {
      const topicId = scopeBtn.getAttribute('data-topic-id') || null;
      const topicName = scopeBtn.getAttribute('data-topic-name') || null;
      const levelId = scopeBtn.getAttribute('data-level-id') || null;
      const levelName = scopeBtn.getAttribute('data-level-name') || null;
      patchState('selection', { topicId, topicName, levelId, levelName });
      goToWizardStep(3);
      return;
    }

    // 2) Bấm tiêu đề chuyên đề -> xổ / thu danh sách mức độ & lưu trạng thái mở theo môn + tài khoản
    const headerBtn = target.closest('.category-item__header');
    if (headerBtn) {
      const itemEl = headerBtn.closest('.category-item');
      if (!itemEl) return;
      const isOpen = itemEl.classList.toggle('is-open');
      headerBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      const subjectId = getState('selection')?.subjectId;
      if (activeViewUid && subjectId) {
        const openTopics = [...catListEl.querySelectorAll('.category-item.is-open')]
          .map((el) => /** @type {HTMLElement} */ (el).dataset.topicId)
          .filter(Boolean);
        patchViewState(activeViewUid, (vs) => {
          const prev = vs.home.step2BySubject[subjectId] || { search: '' };
          vs.home.step2BySubject[subjectId] = { ...prev, openTopics };
          return vs;
        });
      }
    }
  });

  // Màn hình 3: Checkbox chọn Phần ôn (Phần 1, Phần 2, Phần 3)
  document.querySelectorAll('input[name="quizPart"]').forEach((chk) => {
    chk.addEventListener('change', () => {
      syncSelectedPartsFromDOM();
      updateStep3BreakdownAndPreview();
    });
  });

  // Nút "Chọn tất cả" các phần ôn ở Màn hình 3
  document.getElementById('btn-select-all-parts')?.addEventListener('click', () => {
    document.querySelectorAll('input[name="quizPart"]').forEach((chk) => {
      /** @type {HTMLInputElement} */ (chk).checked = true;
    });
    syncSelectedPartsFromDOM();
    updateStep3BreakdownAndPreview();
  });

  // Tìm nhanh chuyên đề ở Bước 2 (debounce 150ms) + lưu theo môn & tài khoản
  const topicSearchInput = /** @type {HTMLInputElement|null} */ (document.getElementById('step2-topic-search'));
  let topicSearchTimer = null;
  topicSearchInput?.addEventListener('input', () => {
    clearTimeout(topicSearchTimer);
    topicSearchTimer = setTimeout(() => {
      const rawQuery = topicSearchInput.value;
      applyStep2TopicSearchFilter(rawQuery);
      const subjectId = getState('selection')?.subjectId;
      if (activeViewUid && subjectId) {
        patchViewState(activeViewUid, (vs) => {
          const prev = vs.home.step2BySubject[subjectId] || {};
          vs.home.step2BySubject[subjectId] = { ...prev, search: rawQuery.slice(0, 80) };
          return vs;
        });
      }
    }, 150);
  });

  // Đồng bộ trạng thái khóa thanh trượt thời gian khi chọn "Đề chuẩn THPT 2025" & Chế độ Phòng thi CBT
  let cbtUserTouched = false;
  const cbtSwitch = /** @type {HTMLInputElement|null} */ (document.getElementById('step3-cbt-mode'));
  const syncCbtExplainLock = () => {
    const isCbt = Boolean(cbtSwitch?.checked);
    document.querySelectorAll('input[name="step3ExplainMode"]').forEach((r) => {
      const inp = /** @type {HTMLInputElement} */ (r);
      if (inp.value === 'instant') {
        inp.disabled = isCbt;
        if (isCbt && inp.checked) {
          const afterInp = /** @type {HTMLInputElement|null} */ (document.querySelector('input[name="step3ExplainMode"][value="after"]'));
          if (afterInp) afterInp.checked = true;
        }
      }
    });
  };
  cbtSwitch?.addEventListener('change', () => {
    cbtUserTouched = true;
    syncCbtExplainLock();
  });

  document.querySelectorAll('input[name="step3QuestionLimit"]').forEach((r) => {
    r.addEventListener('change', () => {
      const checkedVal = /** @type {HTMLInputElement} */ (r).value;
      if (cbtSwitch && !cbtUserTouched) {
        cbtSwitch.checked = checkedVal === 'thpt2025';
      }
      syncStep3LimitHintAndTimeLock();
      syncCbtExplainLock();
    });
  });

  // Nút CTA "Bắt đầu làm bài ngay" ở cuối Màn hình 3
  const startBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-start'));
  startBtn?.addEventListener('click', async () => {
    const { subjectId, topicId, topicName, levelId, levelName, parts } = getState('selection');
    const subject = getSubjectById(subjectId);
    if (!subject) {
      showToast('Vui lòng chọn một môn học.', 'warning');
      goToWizardStep(1);
      return;
    }

    const limitRadio = /** @type {HTMLInputElement|null} */ (document.querySelector('input[name="step3QuestionLimit"]:checked'));
    const limitMode = limitRadio?.value || 'all';
    const cbtMode = Boolean(cbtSwitch?.checked);

    if (limitMode !== 'thpt2025' && (!parts || parts.length === 0)) {
      showToast('Vui lòng chọn ít nhất 1 phần ôn tập.', 'warning');
      return;
    }

    startBtn.disabled = true;
    try {
      const picked = await pickStep3Questions(subject, { parts, topicId, levelId, limitMode });
      if (!picked.questions.length) {
        showToast('Không có câu hỏi nào khớp với phần ôn bạn đã chọn.', 'warning');
        return;
      }

      const displaySubjectName = [subject.name, topicName, levelName].filter(Boolean).join(' · ') + picked.labelSuffix;
      if (cbtMode && document.fullscreenEnabled && !document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      }

      await startQuiz({
        subjectId: subject.id,
        subjectName: displaySubjectName,
        topicId,
        levelId,
        parts,
        customDurationMin: picked.customDurationMin,
        questions: picked.questions,
        isRetry: false,
        cbtMode,
      });
    } catch (err) {
      console.error('[app] Lỗi tải đề:', err);
      showToast('Không tải được bộ câu hỏi. Vui lòng kiểm tra kết nối.', 'error');
    } finally {
      updateStep3BreakdownAndPreview();
    }
  });

  initStudentPrintFlow();
}

function getThpt2025Spec(subjectId) {
  if (subjectId === 'toan') return { p1: 12, p2: 4, p3: 6, min: 90 };
  if (subjectId === 'tienganh' || subjectId === 'anh') return { p1: 40, p2: 0, p3: 0, min: 50 };
  if (subjectId === 'lichsu') return { p1: 24, p2: 4, p3: 0, min: 50 };
  return { p1: 18, p2: 4, p3: 6, min: 50 };
}

function syncStep3LimitHintAndTimeLock() {
  const limitRadio = /** @type {HTMLInputElement|null} */ (document.querySelector('input[name="step3QuestionLimit"]:checked'));
  const limitMode = limitRadio?.value || 'all';
  const timeRange = /** @type {HTMLInputElement|null} */ (document.getElementById('step3-time'));
  const hintEl = document.getElementById('step3-limit-hint');
  const subjectId = getState('selection')?.subjectId || 'toan';
  const isThpt = limitMode === 'thpt2025';
  if (timeRange) timeRange.disabled = isThpt;
  if (hintEl) {
    if (isThpt) {
      const spec = getThpt2025Spec(subjectId);
      hintEl.textContent = `Chế độ Đề chuẩn THPT 2025 tự áp dụng thời gian chuẩn ${spec.min} phút (Phần I: ${spec.p1}, Phần II: ${spec.p2}, Phần III: ${spec.p3}).`;
    } else {
      hintEl.textContent = 'Chọn "Đề chuẩn THPT 2025" để tự động rút ngẫu nhiên đúng cấu trúc đề thi tốt nghiệp và thời gian chuẩn.';
    }
  }
}

async function pickStep3Questions(subject, { parts, topicId, levelId, limitMode }) {
  let questions = await loadQuestions(
    subject.id,
    limitMode === 'thpt2025' ? { parts: [1, 2, 3], topicId: null, levelId: null } : { parts, topicId, levelId }
  );
  if (!questions.length) {
    return { questions: [], customDurationMin: null, labelSuffix: '' };
  }

  const pickRandom = (arr, n) => {
    const c = [...arr];
    for (let i = c.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [c[i], c[j]] = [c[j], c[i]];
    }
    return c.slice(0, n);
  };

  let customDurationMin = null;
  let labelSuffix = '';
  if (limitMode === 'thpt2025') {
    const spec = getThpt2025Spec(subject.id);
    const p1 = pickRandom(questions.filter((q) => (Number(q.part) || 1) === 1), spec.p1);
    const p2 = pickRandom(questions.filter((q) => Number(q.part) === 2), spec.p2);
    const p3 = pickRandom(questions.filter((q) => Number(q.part) === 3), spec.p3);
    questions = [...p1, ...p2, ...p3];
    customDurationMin = spec.min;
    labelSuffix = ' · Đề chuẩn THPT 2025';
  } else if (/^\d+$/.test(limitMode)) {
    const n = Number(limitMode);
    if (questions.length > n) {
      questions = pickRandom(questions, n);
    }
    labelSuffix = ` · ${questions.length} câu`;
  }

  return { questions, customDurationMin, labelSuffix };
}

/**
 * Gán class và nội dung cho 1 nhãn trạng thái làm bài (`.status-badge`).
 * @param {HTMLElement|null} el
 * @param {{attempted: boolean, score: number|null, level: 'none'|'low'|'mid'|'good', text: string}} status
 */
function applyStatusBadge(el, status) {
  if (!el || !status) return;
  el.className = `status-badge status-badge--${status.level}`;
  el.textContent = status.text;
}

function syncSelectedPartsFromDOM() {
  const selected = [];
  document.querySelectorAll('input[name="quizPart"]').forEach((el) => {
    const input = /** @type {HTMLInputElement} */ (el);
    if (input.checked) selected.push(Number(input.value));
  });
  patchState('selection', { parts: selected });
  if (activeViewUid && selected.length > 0) {
    patchViewState(activeViewUid, (vs) => {
      vs.home.parts = [...selected];
      return vs;
    });
  }
}

function applyStep2TopicSearchFilter(rawQuery = '') {
  const q = String(rawQuery || '').trim().toLowerCase();
  document.querySelectorAll('#category-accordion-list .category-item').forEach((item) => {
    const title = item.querySelector('.category-item__title')?.textContent?.toLowerCase() || '';
    /** @type {HTMLElement} */ (item).hidden = Boolean(q) && !title.includes(q);
  });
}

/**
 * Render danh sách môn học ở Màn hình 1 của Wizard.
 * @param {Array<{id: string, name: string, icon: string, total: number}>} subjects
 */
function renderSubjectCards(subjects) {
  const wrap = document.getElementById('subject-list');
  const tpl = /** @type {HTMLTemplateElement} */ (document.getElementById('tpl-subject'));
  if (!wrap || !tpl) return;

  wrap.innerHTML = '';
  const frag = document.createDocumentFragment();

  subjects.forEach((subj) => {
    const card = /** @type {HTMLButtonElement} */ (tpl.content.firstElementChild.cloneNode(true));
    const iconEl = card.querySelector('.subject-card__icon');
    const nameEl = card.querySelector('.subject-card__name');
    const metaEl = card.querySelector('.subject-card__meta');

    card.dataset.subjectId = subj.id;
    iconEl.textContent = subj.icon;
    nameEl.textContent = subj.name;
    if (metaEl) metaEl.textContent = `${subj.total.toLocaleString('vi-VN')} câu hỏi`;

    card.addEventListener('click', () => {
      handleSubjectPick(subj);
    });

    frag.appendChild(card);
  });

  wrap.appendChild(frag);
}

/**
 * Học sinh bấm chọn 1 môn ở Màn hình 1 -> sang Màn hình 2 (chuyên đề & mức độ).
 * @param {{id: string, name: string, icon: string}} subj
 */
function handleSubjectPick(subj) {
  document.querySelectorAll('.subject-card').forEach((el) => {
    el.classList.toggle('is-selected', /** @type {HTMLElement} */ (el).dataset.subjectId === subj.id);
  });

  patchState('selection', {
    subjectId: subj.id,
    topicId: null,
    topicName: null,
    levelId: null,
    levelName: null,
  });
  goToWizardStep(2);
}

/**
 * Chuyển đổi giữa các màn hình con trong Wizard Trang chủ (`1`, `2`, `3`).
 * @param {1|2|3} step
 */
export function goToWizardStep(step, { pushHistory = true, persist = true, restoreScroll = true } = {}) {
  const selection = getState('selection');
  const subject = getSubjectById(selection.subjectId);

  if (persist && currentScreen() === 'home') {
    captureCurrentScroll('home');
    pendingWizardRestore = null;
  }

  // Nếu chưa chọn môn mà đòi vào bước sau -> đưa về bước 1
  const targetStep = Number(!subject && step !== 1 ? 1 : step) || 1;
  patchState('selection', { wizardStep: targetStep });

  if (persist && activeViewUid) {
    const nextSel = getState('selection');
    patchViewState(activeViewUid, (vs) => {
      vs.home.wizardStep = targetStep;
      vs.home.subjectId = nextSel.subjectId || null;
      vs.home.topicId = nextSel.topicId || null;
      vs.home.topicName = nextSel.topicName || null;
      vs.home.levelId = nextSel.levelId || null;
      vs.home.levelName = nextSel.levelName || null;
      if (Array.isArray(nextSel.parts) && nextSel.parts.length) vs.home.parts = [...nextSel.parts];
      return vs;
    });
  }

  if (pushHistory && currentScreen() === 'home') {
    try {
      const curStep = Number(history.state?.wizardStep) || 1;
      if (history.state?.screen === 'home' && curStep !== targetStep) {
        history.pushState({ screen: 'home', wizardStep: targetStep }, '');
      }
    } catch { /* ignore */ }
  }

  [1, 2, 3].forEach((key) => {
    const el = document.getElementById(`wizard-step-${key}`);
    if (el) el.hidden = key !== targetStep;
  });

  // Cập nhật thanh chỉ báo tiến trình Wizard
  syncHomeWizardNavVisibility(targetStep);
  document.querySelectorAll('[data-step-indicator]').forEach((el) => {
    const s = Number(/** @type {HTMLElement} */ (el).dataset.stepIndicator);
    el.classList.toggle('is-active', s === targetStep);
    el.classList.toggle('is-done', s < targetStep);
  });

  if (targetStep === 2 && subject) {
    populateStep2Topics(subject);
  } else if (targetStep === 3 && subject) {
    populateStep3Config(subject);
  }

  if (restoreScroll) {
    scheduleScrollRestore(getCurrentScrollViewKey('home'), { fallbackTop: true });
  }
}

/**
 * Màn hình 2: dựng danh sách Chuyên đề -> Mức độ từ catalog (không tải câu hỏi).
 * @param {{id: string, name: string, icon: string, total: number}} subject
 */
async function populateStep2Topics(subject) {
  const badgeEl = document.getElementById('step2-subject-badge');
  if (badgeEl) badgeEl.textContent = `${subject.icon} ${subject.name}`;

  const topics = await loadTopics(subject.id);
  if (getState('selection').subjectId !== subject.id) return;
  renderTopicAccordion(subject, topics);
}

/**
 * Nút chọn phạm vi (`.lesson-btn`): 1 mức độ của chuyên đề, hoặc "Tất cả" kèm nhãn Đã làm / Chưa làm.
 * @param {{id: string, name: string}} subject
 * @param {{id: string|null, name: string}} topic   id = null -> toàn môn
 * @param {{id: string|null, name: string, count: number}} level   id = null -> mọi mức độ
 */
function createScopeButton(subject, topic, level) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'lesson-btn';
  btn.setAttribute('data-topic-id', topic.id || '');
  btn.setAttribute('data-topic-name', topic.id ? topic.name : '');
  btn.setAttribute('data-level-id', level.id || '');
  btn.setAttribute('data-level-name', level.id ? level.name : '');

  const nameSpan = document.createElement('span');
  nameSpan.className = 'lesson-btn__name';
  nameSpan.textContent = level.name;

  const metaSpan = document.createElement('span');
  metaSpan.className = 'lesson-btn__meta';

  // Nhãn trạng thái làm bài (đỏ < 5, xanh dương 5–8, xanh lá ≥ 8)
  const statusSpan = document.createElement('span');
  applyStatusBadge(statusSpan, getAttemptStatus({
    subjectId: subject.id,
    topicId: topic.id,
    levelId: level.id,
  }));

  const badge = document.createElement('span');
  badge.className = 'badge badge--info';
  badge.textContent = `${level.count} câu`;

  const arrow = document.createElement('span');
  arrow.className = 'muted';
  arrow.textContent = '›';

  metaSpan.append(statusSpan, badge, arrow);
  btn.append(nameSpan, metaSpan);
  return btn;
}

/**
 * Dựng accordion Chuyên đề -> nút Mức độ bên trong `#category-accordion-list`.
 * @param {{id: string, name: string}} subject
 * @param {Array<import('./services/data.service.js').TopicInfo>} topics
 */
function renderTopicAccordion(subject, topics) {
  const listEl = document.getElementById('category-accordion-list');
  if (!listEl) return;

  listEl.innerHTML = '';
  if (!topics.length) {
    const empty = document.createElement('p');
    empty.className = 'muted small';
    empty.textContent = 'Môn này chưa có câu hỏi.';
    listEl.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();

  // Lối tắt: ôn toàn môn (trộn mọi chuyên đề & mức độ)
  const allTotal = topics.reduce((sum, t) => sum + t.total, 0);
  const allWrap = document.createElement('div');
  allWrap.className = 'category-item__lessons';
  allWrap.style.marginBottom = '10px';
  allWrap.appendChild(createScopeButton(
    subject,
    { id: null, name: '' },
    { id: null, name: 'Ôn toàn môn · trộn mọi chuyên đề', count: allTotal }
  ));
  frag.appendChild(allWrap);

  const savedStep2 = activeViewUid ? readViewState(activeViewUid)?.home?.step2BySubject?.[subject.id] : null;
  const savedOpenTopics = Array.isArray(savedStep2?.openTopics) ? new Set(savedStep2.openTopics) : null;

  topics.forEach((topic, idx) => {
    const isOpen = savedOpenTopics ? savedOpenTopics.has(topic.id) : idx === 0;
    const item = document.createElement('div');
    item.className = `category-item${isOpen ? ' is-open' : ''}`;
    item.dataset.topicId = topic.id;

    const headerBtn = document.createElement('button');
    headerBtn.type = 'button';
    headerBtn.className = 'category-item__header';
    headerBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');

    const iconSpan = document.createElement('span');
    iconSpan.className = 'category-item__icon';
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.textContent = topic.icon;

    const infoSpan = document.createElement('span');
    infoSpan.className = 'category-item__info';
    const titleStrong = document.createElement('strong');
    titleStrong.className = 'category-item__title';
    titleStrong.textContent = topic.name;
    const descSmall = document.createElement('small');
    descSmall.className = 'category-item__desc muted';
    descSmall.textContent = `${topic.total} câu hỏi${topic.desc ? ` · ${topic.desc}` : ''}`;
    infoSpan.append(titleStrong, descSmall);

    const chevronSpan = document.createElement('span');
    chevronSpan.className = 'category-item__chevron';
    chevronSpan.setAttribute('aria-hidden', 'true');
    chevronSpan.textContent = '▾';

    headerBtn.append(iconSpan, infoSpan, chevronSpan);

    const levelsWrap = document.createElement('div');
    levelsWrap.className = 'category-item__lessons';
    levelsWrap.appendChild(createScopeButton(subject, topic, { id: null, name: 'Tất cả mức độ', count: topic.total }));
    topic.levels.forEach((lv) => {
      levelsWrap.appendChild(createScopeButton(subject, topic, lv));
    });

    item.append(headerBtn, levelsWrap);
    frag.appendChild(item);
  });

  listEl.appendChild(frag);

  const topicSearchInput = /** @type {HTMLInputElement|null} */ (document.getElementById('step2-topic-search'));
  const restoredSearch = savedStep2?.search || '';
  if (topicSearchInput) topicSearchInput.value = restoredSearch;
  applyStep2TopicSearchFilter(restoredSearch);

  if (currentScreen() === 'home' && Number(getState('selection')?.wizardStep) === 2) {
    scheduleScrollRestore(`home:2:${subject.id}`, { fallbackTop: false });
  }
}

/**
 * Cập nhật giao diện Màn hình 3 (Chọn phần ôn + Tùy chỉnh + Nút Bắt đầu làm bài).
 * @param {{id: string, name: string, icon: string, total: number}} subject
 */
async function populateStep3Config(subject) {
  const { topicId, topicName, levelId, levelName, parts } = getState('selection');
  if (Array.isArray(parts) && parts.length > 0) {
    document.querySelectorAll('input[name="quizPart"]').forEach((el) => {
      const inp = /** @type {HTMLInputElement} */ (el);
      inp.checked = parts.includes(Number(inp.value));
    });
  }
  const subjBadge = document.getElementById('step3-subject-badge');
  const scopeBadge = document.getElementById('step3-scope-badge');
  const statusBadge = document.getElementById('step3-status-badge');
  const backBtn = document.getElementById('btn-back-step-3');

  if (subjBadge) subjBadge.textContent = `${subject.icon} ${subject.name}`;
  if (scopeBadge) {
    scopeBadge.textContent = [topicName || 'Toàn môn', levelName].filter(Boolean).join(' · ');
    scopeBadge.hidden = false;
  }

  if (statusBadge) {
    const status = getAttemptStatus({ subjectId: subject.id, topicId, levelId });
    applyStatusBadge(statusBadge, status);
  }

  if (backBtn) backBtn.textContent = '← Quay lại chọn chuyên đề';

  // Mặc định thu gọn khung Tùy chỉnh làm bài để tiết kiệm diện tích
  const settingsBody = document.getElementById('step3-settings-body');
  const toggleSettingsBtn = document.getElementById('btn-toggle-step3-settings');
  if (settingsBody) settingsBody.hidden = true;
  if (toggleSettingsBtn) {
    toggleSettingsBtn.setAttribute('aria-expanded', 'false');
    const lbl = toggleSettingsBtn.querySelector('.btn-label');
    if (lbl) lbl.textContent = 'Mở rộng';
  }

  syncStep3InlineSettingsUI();
  syncStep3LimitHintAndTimeLock();
  await updateStep3BreakdownAndPreview();
}

/**
 * Tính toán số câu hỏi của từng Phần (Phần 1, Phần 2, Phần 3) và tổng số câu
 * sẽ có trong đề dựa trên các Checkbox phần ôn đang được tích chọn.
 */
async function updateStep3BreakdownAndPreview() {
  const infoEl = document.getElementById('question-count-info');
  const startBtn = /** @type {HTMLButtonElement} */ (document.getElementById('btn-start'));
  const { subjectId, topicId, topicName, levelId, levelName, parts } = getState('selection');
  const subject = getSubjectById(subjectId);

  if (!subject) {
    if (infoEl) infoEl.textContent = 'Hãy chọn một môn học.';
    if (startBtn) startBtn.disabled = true;
    const printStep3Btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-student-print-step3'));
    if (printStep3Btn) printStep3Btn.disabled = true;
    return;
  }

  const breakdown = await getQuestionBreakdown(subjectId, { topicId, levelId });
  if (getState('selection').subjectId !== subjectId) return;
  const srcLabel = [topicName || 'Toàn môn', levelName].filter(Boolean).join(' · ');

  if (!breakdown) {
    if (infoEl) infoEl.textContent = `Không đọc được dữ liệu ${subject.name} (${srcLabel}).`;
    if (startBtn) startBtn.disabled = true;
    const printStep3Btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-student-print-step3'));
    if (printStep3Btn) printStep3Btn.disabled = true;
    return;
  }

  // Cập nhật badge số câu trên từng dòng Phần 1, Phần 2, Phần 3
  for (const p of [1, 2, 3]) {
    const badge = document.getElementById(`part-count-${p}`);
    if (badge) badge.textContent = `${breakdown.byPart[p] || 0} câu`;
  }

  if (breakdown.total === 0) {
    if (infoEl) {
      infoEl.textContent = `${subject.name} · ${srcLabel}: Phạm vi này hiện chưa có câu hỏi nào (0 câu). Bạn có thể quay lại chọn chuyên đề khác.`;
    }
    if (startBtn) startBtn.disabled = true;
    const printStep3Btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-student-print-step3'));
    if (printStep3Btn) printStep3Btn.disabled = true;
    return;
  }

  // Đếm tổng số câu thuộc các phần được chọn
  const selectedParts = Array.isArray(parts) ? parts : [];
  if (selectedParts.length === 0) {
    if (infoEl) infoEl.textContent = 'Vui lòng tích chọn ít nhất 1 phần ôn tập ở trên.';
    if (startBtn) startBtn.disabled = true;
    const printStep3Btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-student-print-step3'));
    if (printStep3Btn) printStep3Btn.disabled = true;
    return;
  }

  const matchedCount = selectedParts.reduce((sum, p) => sum + (breakdown.byPart[p] || 0), 0);

  if (matchedCount === 0) {
    if (infoEl) infoEl.textContent = 'Các phần bạn chọn hiện chưa có câu hỏi nào.';
    if (startBtn) startBtn.disabled = true;
    const printStep3Btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-student-print-step3'));
    if (printStep3Btn) printStep3Btn.disabled = true;
  } else {
    if (infoEl) {
      infoEl.textContent = `Sẵn sàng: ${matchedCount} câu hỏi (${subject.name} · ${srcLabel} · Phần ${selectedParts.join(', ')}).`;
    }
    if (startBtn) startBtn.disabled = false;
    const printStep3Btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-student-print-step3'));
    if (printStep3Btn) printStep3Btn.disabled = false;
  }
}

async function refreshHomeHistory() {
  const listEl = document.getElementById('history-list');
  const tpl = /** @type {HTMLTemplateElement} */ (document.getElementById('tpl-history-item'));
  if (!listEl || !tpl || !getState('user')) return;
  const mySeq = ++historyRenderSeq;

  const rawRecords = await fetchRecentHistory(5);
  if (mySeq !== historyRenderSeq) return;
  const seenRecIds = new Set();
  const records = rawRecords.filter((rec) => {
    const key = rec?.id || `${rec?.assignmentId || rec?.subjectId}_${rec?.createdAt}`;
    if (seenRecIds.has(key)) return false;
    seenRecIds.add(key);
    return true;
  });

  if (!records.length) {
    listEl.innerHTML = '';
    const empty = document.createElement('li');
    empty.className = 'muted small';
    empty.textContent = 'Chưa có lịch sử làm bài.';
    listEl.appendChild(empty);
    return;
  }

  const assignmentIds = records.map((r) => r.assignmentId).filter(Boolean);
  const visMap = assignmentIds.length
    ? await import('./services/classroom.service.js')
      .then((m) => m.fetchAssignmentVisibilityMap(assignmentIds))
      .catch(() => ({}))
    : {};
  if (mySeq !== historyRenderSeq) return;
  listEl.innerHTML = '';

  const frag = document.createDocumentFragment();
  records.forEach((rec) => {
    const li = /** @type {HTMLElement} */ (tpl.content.firstElementChild.cloneNode(true));
    const subjEl = li.querySelector('.history-item__subject');
    const dateEl = li.querySelector('.history-item__date');
    const scoreEl = li.querySelector('.history-item__score');

    const snapshot = loadLocalAttemptSnapshot(rec.id);
    const liveVis = rec.assignmentId ? visMap[rec.assignmentId] : null;
    const effScoreVis = liveVis?.scoreVisibility || snapshot?.scoreVisibility || 'immediate';
    const effAnsVis = liveVis?.answerVisibility || snapshot?.answerVisibility || 'immediate';
    const effReleased = liveVis ? Boolean(liveVis.resultsReleased) : Boolean(snapshot?.resultsReleased);
    const effRetake = liveVis ? liveVis.allowRetake !== false : (snapshot?.allowRetake !== false);
    const canShowScore = !rec.assignmentId || effReleased || effScoreVis === 'immediate';

    subjEl.textContent = rec.subjectName || rec.subjectId;
    dateEl.textContent = formatDateTime(rec.createdAt);
    scoreEl.textContent = canShowScore
      ? `${rec.score} đ (${rec.correct}/${rec.total})`
      : '🔒 Chờ GV công bố';

    if (snapshot && Array.isArray(snapshot.questionKeys) && snapshot.questionKeys.length) {
      if (liveVis) {
        updateLocalAttemptSnapshotVisibility(rec.id, {
          assignmentId: rec.assignmentId,
          scoreVisibility: effScoreVis,
          answerVisibility: effAnsVis,
          resultsReleased: effReleased,
          allowRetake: effRetake,
        });
      }
      li.style.cursor = 'pointer';
      li.title = canShowScore ? 'Bấm để xem lại chi tiết bài làm' : 'Đề thi đang khóa điểm — chờ giáo viên công bố';
      li.addEventListener('click', async () => {
        try {
          const effAssignId = rec.assignmentId || snapshot.assignmentId || null;
          let qs = Array.isArray(snapshot.questionsSnapshot) && snapshot.questionsSnapshot.length
            ? structuredClone(snapshot.questionsSnapshot)
            : await loadQuestionsByKeys(snapshot.questionKeys);
          if (!qs.length && effAssignId) {
            const { loadQuestionsForAssignment } = await import('./services/classroom.service.js');
            const allPool = await loadQuestionsForAssignment({ id: effAssignId, isCustomTeacherExam: String(effAssignId).startsWith('texam_') }, { stripAnswersForExam: false });
            const byKey = new Map(allPool.map((q) => [String(q.key || q.id), q]));
            qs = snapshot.questionKeys.map((k) => byKey.get(String(k))).filter(Boolean);
          }
          const canRevealNow = !effAssignId || effAnsVis === 'immediate' || effAnsVis === 'instant' || (effAnsVis === 'after_release' && effReleased);
          const missingInlineAns = qs.some((q) => q.answer === undefined && !(Array.isArray(q.statements) && q.statements.some((s) => typeof s.answer === 'boolean')));
          if (effAssignId && canRevealNow && missingInlineAns) {
            try {
              const { loadCustomTeacherExamAnswerKey, mergeExamAnswerKey } = await import('./services/exam-ingest.service.js');
              const keyDoc = await loadCustomTeacherExamAnswerKey(effAssignId);
              if (keyDoc) qs = mergeExamAnswerKey(qs, keyDoc);
            } catch { /* ignore */ }
          }
          if (!qs.length) {
            showToast('Không tìm thấy câu hỏi của bài làm này.', 'warning');
            return;
          }
          await viewSavedResultSnapshot({
            ...snapshot,
            assignmentId: rec.assignmentId || snapshot.assignmentId || null,
            scoreVisibility: effScoreVis,
            answerVisibility: effAnsVis,
            resultsReleased: effReleased,
            allowRetake: effRetake,
            questions: qs,
          });
        } catch {
          showToast('Không mở được chi tiết bài làm.', 'error');
        }
      });
    }

    if (rec.pending) {
      li.classList.add('is-pending');
      li.title = 'Đang chờ đồng bộ lên đám mây';
    }
    frag.appendChild(li);
  });

  listEl.appendChild(frag);
}

function formatDateTime(epochMs) {
  if (!epochMs) return '';
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toLocaleString('vi-VN');
  }
}

/* ==========================================================================
   THANH TRẠNG THÁI MẠNG & ĐỒNG BỘ OFFLINE
   ========================================================================== */

function bindNetworkIndicators() {
  const netBar = document.getElementById('net-status');
  const netText = document.getElementById('net-status-text');
  const pendingBadge = document.getElementById('pending-badge');
  let hideTimer = null;

  subscribe('online', (online) => {
    if (!netBar || !netText) return;
    clearTimeout(hideTimer);

    if (!online) {
      netBar.classList.remove('is-online');
      netText.textContent = 'Bạn đang offline — bài làm sẽ được lưu vào máy';
      netBar.hidden = false;
    } else {
      netBar.classList.add('is-online');
      netText.textContent = 'Đã kết nối mạng trở lại';
      netBar.hidden = false;
      hideTimer = setTimeout(() => { netBar.hidden = true; }, 2800);
    }
  });

  subscribe('pendingCount', (count) => {
    if (!pendingBadge) return;
    if (count > 0) {
      pendingBadge.textContent = `${count} chờ đồng bộ`;
      pendingBadge.hidden = false;
    } else {
      pendingBadge.hidden = true;
    }
  });

  // Khi offline.service đẩy xong dữ liệu lên Firebase
  window.addEventListener('thkc:synced', (e) => {
    const synced = e.detail?.synced || 0;
    showToast(`Đã đồng bộ ${synced} mục lên đám mây.`, 'success');
    if (currentScreen() === 'home') refreshHomeHistory();
    if (currentScreen() === 'result') updateResultSyncBadge('synced');
  });

  window.addEventListener('thkc:sync-dead-letter', (e) => {
    const isExam = e.detail?.type === 'assignment_submission';
    showToast(
      isExam
        ? '⚠️ Bài nộp đề thi chưa thể ghi lên máy chủ (đề đã đóng hoặc hết quyền). Đã lưu bản dự phòng trên máy.'
        : '⚠️ Một mục dữ liệu không thể đồng bộ lên đám mây (đã lưu bản dự phòng trên máy).',
      'warning'
    );
    if (currentScreen() === 'result') updateResultSyncBadge('error');
  });
}

/* ==========================================================================
   HỘP THOẠI XÁC NHẬN & TOAST THÔNG BÁO
   ========================================================================== */

/**
 * Hiển thị hộp thoại `<dialog id="confirm-dialog">`.
 * @param {{title?: string, message: string, okText?: string}} opts
 * @returns {Promise<boolean>}
 */
export function showConfirm({
  title = 'Xác nhận',
  message = '',
  okText = 'Đồng ý',
  cancelText = 'Hủy',
  emphasizeCancel = false,
} = {}) {
  const dialog = /** @type {HTMLDialogElement} */ (document.getElementById('confirm-dialog'));
  const titleEl = document.getElementById('confirm-title');
  const msgEl = document.getElementById('confirm-message');
  const okBtn = document.getElementById('confirm-ok');
  const cancelBtn = document.getElementById('confirm-cancel');

  if (!dialog || typeof dialog.showModal !== 'function') {
    return Promise.resolve(window.confirm(message));
  }

  if (dialog.open) {
    dialog.returnValue = 'cancel';
    dialog.close();
  }

  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = message;
  if (okBtn) okBtn.textContent = okText;
  if (cancelBtn) cancelBtn.textContent = cancelText;

  if (emphasizeCancel && cancelBtn && okBtn) {
    cancelBtn.classList.remove('btn--ghost');
    cancelBtn.classList.add('btn--primary');
    okBtn.classList.remove('btn--primary');
    okBtn.classList.add('btn--ghost');
  }

  return new Promise((resolve) => {
    const handleClose = () => {
      dialog.removeEventListener('close', handleClose);
      if (cancelBtn && okBtn) {
        cancelBtn.classList.remove('btn--primary');
        cancelBtn.classList.add('btn--ghost');
        okBtn.classList.remove('btn--ghost');
        okBtn.classList.add('btn--primary');
        cancelBtn.textContent = 'Hủy';
      }
      resolve(dialog.returnValue === 'ok');
    };
    dialog.addEventListener('close', handleClose);
    dialog.showModal();
  });
}

/**
 * Hiển thị thông báo nhỏ (toast) tự đóng sau 3.2 giây.
 * @param {string} message
 * @param {'info'|'success'|'warning'|'error'} [type='info']
 */
export function showToast(message, type = 'info') {
  if (document.body.dataset.screen === 'quiz' && document.documentElement.hasAttribute('data-dnd') &&
      (type === 'info' || type === 'success')) return;
  const container = document.getElementById('toast-container');
  if (!container || !message) return;

  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('is-leaving');
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
    setTimeout(() => toast.remove(), 400);
  }, 3200);
}


/* --------------------------------------------------------------------------
   Luồng In Đề Ôn Luyện (PDF A4) dành cho Học sinh
   - Mặc định gắn tiêu đề "Tài liệu ôn luyện thuộc web onluyendevbythkc.click"
   - Hỗ trợ in từ Bước 3 (trước khi làm) hoặc Màn hình Kết quả (sau khi làm).
   -------------------------------------------------------------------------- */
function initStudentPrintFlow() {
  if (initStudentPrintFlow._bound) return;
  initStudentPrintFlow._bound = true;

  let pendingStudentPrint = {
    questions: [],
    subjectName: '',
    duration: '45',
  };

  const dialog = /** @type {HTMLDialogElement|null} */ (document.getElementById('modal-student-print'));
  const summaryEl = document.getElementById('student-print-summary');
  const teacherHintEl = document.getElementById('student-print-teacher-hint');
  const btnStep3 = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-student-print-step3'));
  const btnResult = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-student-print-result'));
  const btnClose = document.getElementById('btn-close-student-print');
  const btnCancel = document.getElementById('btn-cancel-student-print');
  const btnConfirm = document.getElementById('btn-confirm-student-print');

  const closeDialog = () => {
    if (dialog && dialog.open) dialog.close();
    if (!document.querySelector('dialog[open]')) {
      document.body.classList.remove('is-locked');
    }
  };
  dialog?.addEventListener('close', () => {
    if (!document.querySelector('dialog[open]')) {
      document.body.classList.remove('is-locked');
    }
  });

  const openDialogWithPayload = ({ questions, subjectName, duration, defaultScope }) => {
    if (!dialog || !questions || !questions.length) {
      showToast('Chưa có câu hỏi nào để in.', 'warning');
      return;
    }
    pendingStudentPrint = { questions, subjectName, duration: String(duration || 45) };

    const p1 = questions.filter((q) => (Number(q.part) || 1) === 1).length;
    const p2 = questions.filter((q) => Number(q.part) === 2).length;
    const p3 = questions.filter((q) => Number(q.part) === 3).length;
    if (summaryEl) {
      summaryEl.textContent = `${subjectName} · Tổng ${questions.length} câu (Phần I: ${p1}, Phần II: ${p2}, Phần III: ${p3}).`;
    }

    const userRole = getState('user')?.role;
    if (teacherHintEl) {
      teacherHintEl.hidden = !(userRole === 'teacher' || userRole === 'admin');
    }

    const targetRadio = /** @type {HTMLInputElement|null} */ (
      dialog.querySelector(`input[name="studentPrintScope"][value="${defaultScope || 'exam_only'}"]`)
    );
    if (targetRadio) targetRadio.checked = true;

    document.body.classList.add('is-locked');
    dialog.showModal();
  };

  btnStep3?.addEventListener('click', async () => {
    const { subjectId, topicId, topicName, levelId, levelName, parts } = getState('selection');
    const subject = getSubjectById(subjectId);
    const limitRadio = /** @type {HTMLInputElement|null} */ (document.querySelector('input[name="step3QuestionLimit"]:checked'));
    const limitMode = limitRadio?.value || 'all';
    if (!subject || (limitMode !== 'thpt2025' && (!parts || !parts.length))) {
      showToast('Vui lòng chọn môn học và ít nhất 1 phần ôn tập.', 'warning');
      return;
    }
    btnStep3.disabled = true;
    try {
      const picked = await pickStep3Questions(subject, { parts, topicId, levelId, limitMode });
      if (!picked.questions.length) {
        showToast('Không có câu hỏi nào khớp với phần đã chọn.', 'warning');
        return;
      }
      const questions = prepareQuizQuestions(picked.questions, getState('settings'));
      const displaySubjectName = [subject.name, topicName, levelName].filter(Boolean).join(' · ') + picked.labelSuffix;
      const duration = picked.customDurationMin ?? (getState('settings')?.timeLimit || 45);
      openDialogWithPayload({
        questions,
        subjectName: displaySubjectName,
        duration,
        defaultScope: 'exam_only',
      });
    } catch (err) {
      console.error('[student-print] Lỗi tải câu hỏi:', err);
      showToast('Không tải được câu hỏi để in.', 'error');
    } finally {
      btnStep3.disabled = false;
    }
  });

  btnResult?.addEventListener('click', () => {
    const last = getState('lastResult');
    const quiz = getState('quiz');
    const questions = Array.isArray(last?.questions) && last.questions.length
      ? last.questions
      : (Array.isArray(quiz?.questions) ? quiz.questions : []);
    if (!questions.length) {
      showToast('Không tìm thấy dữ liệu đề vừa làm để in.', 'warning');
      return;
    }
    const subjectName = last?.subjectName || quiz?.subjectName || 'Đề ôn luyện';
    const duration = getState('settings')?.timeLimit || 45;
    openDialogWithPayload({
      questions,
      subjectName,
      duration,
      defaultScope: 'with_answer',
    });
  });

  btnClose?.addEventListener('click', closeDialog);
  btnCancel?.addEventListener('click', closeDialog);
  dialog?.addEventListener('click', (e) => {
    if (e.target === dialog) closeDialog();
  });

  btnConfirm?.addEventListener('click', async () => {
    const scopeRadio = /** @type {HTMLInputElement|null} */ (
      dialog?.querySelector('input[name="studentPrintScope"]:checked')
    );
    const scopeVal = scopeRadio ? scopeRadio.value : 'exam_only';
    const printAreaEl = document.getElementById('student-print-area');
    closeDialog();

    const { printExamToPdf } = await import('./services/exam-print.service.js');
    printExamToPdf({
      printAreaEl,
      questions: pendingStudentPrint.questions,
      roleMode: 'student',
      meta: {
        examTitle: 'ĐỀ ÔN LUYỆN TỰ HỌC',
        subject: pendingStudentPrint.subjectName,
        duration: pendingStudentPrint.duration,
        exportScope: scopeVal === 'exam_only' ? 'exam_only' : 'full',
        includeAnswerKey: scopeVal !== 'exam_only',
        includeSolutions: scopeVal === 'with_solutions',
        includeScoreScale: false,
        note: 'Chúc bạn ôn tập hiệu quả cùng onluyendevbythkc.click!',
      },
    });
  });
}

/* Khởi chạy */
bootstrap();
