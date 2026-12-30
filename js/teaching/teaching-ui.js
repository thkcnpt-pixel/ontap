/* ==========================================================================
   js/teaching/teaching-ui.js — Không Gian Giảng Dạy cho Giáo Viên (CH-03)
   - Soạn, lưu, mở lại bài giảng cục bộ theo từng GV (IndexedDB).
   - Chuyển đề có sẵn thành slide, chọn ghép câu từ nhiều đề & ngân hàng.
   - Thêm/sắp xếp/nhân bản trang lý thuyết (văn bản, công thức KaTeX, ảnh,
     video, GeoGebra).
   - Trình chiếu toàn màn hình: Chế độ 1 màn hình an toàn + Chế độ 2 cửa sổ
     (màn GV riêng có ghi chú/đáp án, cửa sổ HS chỉ nhận nội dung công khai).
   - Thanh công cụ nổi thu gọn: bút, màu, cỡ, dạ quang, tẩy, undo/redo,
     hình học, bảng nháp, zoom/pan, che/mở màn, đồng hồ, gọi ngẫu nhiên.
   Dev by Thkc
   ========================================================================== */

import { getState } from '../core/state.js';
import { escapeHtml, renderMathNow, renderSafeRichText } from '../core/dom.js';
import { loadSubjects, loadTopics, loadQuestions, getLevels } from '../services/data.service.js';
import { openGeoGebraModal, closeGeoGebraModal } from '../ui/geogebra-modal.js';
import {
  STAGE_WIDTH,
  STAGE_HEIGHT,
  BOARD_BACKGROUNDS,
  makeLocalId,
  createDeck,
  createTheorySlide,
  questionToSlide,
  duplicateSlide,
  reorderSlides,
  mergeQuestionEntriesIntoSlides,
  parseSafeGeoGebraConfig,
  normalizeGeoGebraFigure,
  normalizeBoardCamera,
  buildGeoGebraEmbedUrl,
  parseSafeVideoSource,
  formatAnswerSummaryForTeacher,
} from './teaching-model.js';
import {
  listTeacherDecks,
  getTeacherDeck,
  saveTeacherDeck,
  deleteTeacherDeck,
  saveLocalMediaBlob,
  resolveLocalMediaUrl,
  getLastOpenedDeckId,
  savePresenterRecoveryState,
  getPresenterRecoveryState,
  clearPresenterRecoveryState,
  saveTeachingClassSession,
  listTeachingClassSessions,
  deleteTeachingClassSession,
} from './teaching-store.js';
import {
  buildStudentPayload,
  createTeacherSyncChannel,
} from './teaching-sync.js';
import {
  PEN_COLORS,
  PEN_SIZES,
  createDefaultInstruments,
  createTeachingBoard,
} from './teaching-board.js';
import {
  fitStageFrame,
  renderPublicSlideContent,
  syncStageOverlays,
  formatTimerClock,
  attachGeoGebraBase64Bridge,
} from './teaching-stage.js';
import {
  analyzeDeckOfflineRequirements,
  downloadDeckForOffline,
  verifyDeckOfflineReadiness,
  clearDeckOfflinePackage,
  inspectGeoGebraToolkitCache,
  downloadSharedGeoGebraToolkit,
  formatBytesCompact,
} from './teaching-offline.js';
import {
  GGB_MODEL_CATEGORIES,
  getGeoGebraPresetById,
  listGeoGebraPresets,
} from './teaching-ggb-library.js';
import { exportDeckToPdf } from './teaching-pdf.js';
import {
  createRemoteHostController,
  renderOfflineQrBadgeSvg,
  getDefaultRemoteRelayUrl,
} from './teaching-remote.js';

const MATH_SNIPPETS = [
  { label: 'Phân số', insert: '$\\dfrac{a}{b}$' },
  { label: 'Căn', insert: '$\\sqrt{x}$' },
  { label: 'Lũy thừa', insert: '$x^{2}$' },
  { label: 'Tích phân', insert: '$\\int_{a}^{b} f(x)\\,dx$' },
  { label: 'Giới hạn', insert: '$\\lim_{x \\to 0} f(x)$' },
  { label: 'Vectơ', insert: '$\\overrightarrow{AB}$' },
  { label: 'Hệ PT', insert: '$$\\begin{cases} x + y = 1 \\\\ x - y = 0 \\end{cases}$$' },
  { label: 'Khối $$', insert: '$$\n\n$$' },
];

const SHAPE_OPTIONS = [
  { id: 'line', label: 'Đoạn thẳng' },
  { id: 'arrow', label: 'Mũi tên' },
  { id: 'rect', label: 'Chữ nhật' },
  { id: 'circle', label: 'Hình tròn' },
  { id: 'dashed', label: 'Nét đứt' },
  { id: 'axes', label: 'Trục Oxy' },
];

const SCRATCHPAD_BGS = [
  { id: 'grid', label: 'Ô lưới' },
  { id: 'blank', label: 'Trống' },
  { id: 'lined', label: 'Dòng kẻ' },
  { id: 'chalkboard', label: 'Bảng đen' },
];

let deps = {
  getTeacherAssignments: () => [],
  getTeacherClasses: () => [],
  loadExamQuestions: async () => [],
  activateTeachingTab: () => {},
  toast: () => {},
  confirm: async ({ message }) => window.confirm(message || 'Xác nhận?'),
};

let initialized = false;
let currentUid = '';
let decksList = [];
let activeDeck = null;
let activeOfflineReport = null;
let activeToolkitReport = null;
let offlineDownloadBusy = false;
let ggbKitDownloadBusy = false;
let selectedSlideIndex = 0;
let autosaveTimer = null;
let dragFromIndex = -1;

// Trạng thái trình chiếu
let presenterOpen = false;
let safeSingleScreen = true;
let studentWindowRef = null;
let studentConnected = false;
let syncChannel = null;
let board = null;
let infBoard = null;
let ggbAnnotBoard = null;
let stageResizeObserver = null;
let panDragging = false;
let panStart = null;
let panMode = false;
let toolbarCollapsed = false;
let toolbarAutoHide = false;
let toolbarIdleTimer = null;
let activePopover = ''; // '' | 'pen' | 'shape' | 'instruments' | 'boardbg' | 'scratchpad' | 'curtain' | 'timer' | 'picker' | 'geogebra' | 'remote' | 'pdf'
let activeClassId = 'general';
let activeClassName = 'Lớp chung';
let activeHistorySessionId = '';
let activeHistoryStartedAt = 0;
let pendingRecoveryRecord = null;
let remoteHost = null;
let remoteHostInfo = null;
let ggbLibCategory = 'all';

const session = {
  slideIndex: 0,
  revealHint: false,
  revealedSteps: 0,
  revealAnswer: false,
  fontScale: 1,
  zoom: 1,
  panX: 0,
  panY: 0,
  layoutMode: 'slide', // 'slide' | 'split' | 'board'
  splitRatio: 0.48,
  rightPaneMode: 'board', // 'board' | 'geogebra'
  boardBg: 'grid', // 'dark' | 'green' | 'white' | 'grid'
  boardCamera: { x: 0, y: 0, zoom: 1 },
  instruments: createDefaultInstruments(),
  ggbMaximized: false,
  ggbAnnotating: false,
  ggbAnnotations: [],
  scratchpad: { active: false, bg: 'grid' },
  curtain: { mode: 'off', ratio: 0.45 },
  timer: { visible: false, remainingSec: 60, totalSec: 60, running: false, finished: false },
  picker: { visible: false, spinning: false, selectedLabel: '', poolName: '' },
  liveStroke: null,
  liveGeoGebra: { active: false, sessionId: '', kind: '', app: 'classic', title: '', file: '', base64: '', commands: [], xml: '', viewerUrl: '', updatedAt: 0 },
  resolvedImageUrl: '',
  resolvedVideoUrl: '',
};

// Trạng thái khung GeoGebra tương tác ngay cạnh đề (không tải lại iframe khi phóng/thu/kéo)
const dockGgbState = {
  loadedFigureId: '',
  loadedSlideId: '',
  instanceId: '',
  sessionId: '',
  app: 'classic',
  ready: false,
  iframeLoadCount: 0,
  cleanupBridge: null,
  cleanupLiveSync: null,
  xmlSnapshotTimer: 0,
  pendingCommands: [],
};

// Trạng thái trình dựng hình GeoGebra nhúng (dùng chung cho Soạn slide & Thanh giảng bài)
const ggbStudioState = {
  open: false,
  source: 'editor', // 'editor' | 'presenter'
  slideIndex: 0,
  mode: 'blank', // 'blank' | 'base64' | 'file'
  app: 'classic', // 'classic' | '3d'
  title: 'Mô hình GeoGebra',
  file: '',
  instanceId: '',
  sessionId: '',
  cleanupBridge: null,
  cleanupLiveSync: null,
  xmlSnapshotTimer: 0,
};

let timerIntervalId = null;
let pickerSpinTimer = null;
const calledPickerSet = new Set();

// Trạng thái hộp thoại ghép câu từ nhiều đề
const composerState = {
  mode: 'exams', // 'exams' | 'bank'
  activeExamId: '',
  examQuestionsCache: new Map(),
  bankPool: [],
  selectedEntries: new Map(), // key -> { question, sourceExamId, sourceExamTitle }
};

function getCurrentTeacherUid() {
  return String(getState('user')?.uid || '').trim() || 'local_teacher';
}

function getActiveSlide() {
  if (!activeDeck || !Array.isArray(activeDeck.slides) || !activeDeck.slides.length) return null;
  const idx = Math.max(0, Math.min(activeDeck.slides.length - 1, selectedSlideIndex));
  selectedSlideIndex = idx;
  return activeDeck.slides[idx] || null;
}

function getPresentingSlide() {
  if (!activeDeck || !Array.isArray(activeDeck.slides) || !activeDeck.slides.length) return null;
  const idx = Math.max(0, Math.min(activeDeck.slides.length - 1, session.slideIndex));
  session.slideIndex = idx;
  return activeDeck.slides[idx] || null;
}

function fmtTimeShort(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function playGentleChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(784, ctx.currentTime);
    osc.frequency.setValueAtTime(1046.5, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.56);
    osc.onended = () => ctx.close().catch(() => {});
  } catch { /* ignore */ }
}

/**
 * Khởi tạo Không gian giảng dạy trong `[data-teacher-pane="teaching"]`.
 * @param {Partial<typeof deps>} [customDeps]
 */
export async function initTeachingWorkspace(customDeps = {}) {
  deps = { ...deps, ...customDeps };
  const root = document.getElementById('teacher-teaching-root');
  if (!root) return;

  const uid = getCurrentTeacherUid();
  if (!initialized) {
    initialized = true;
    root.innerHTML = buildWorkspaceShellHtml();
    ensurePresenterOverlayDom();
    ensureGeoGebraStudioDom();
    ensureComposerDialogDom();
    bindWorkspaceEvents();
    bindPresenterEvents();
    bindGeoGebraStudioEvents();
    bindComposerEvents();
    window.addEventListener('keydown', handlePresenterKeydown);
  }

  if (currentUid !== uid || !activeDeck) {
    currentUid = uid;
    await loadTeacherDecksIntoWorkspace();
  } else {
    renderDeckSelector();
  }
}

/**
 * Chuyển trực tiếp một bộ câu hỏi (từ Đề đã giao / Ma trận / Đề riêng / Kho In A4)
 * thành bài giảng slide, lưu cục bộ cho GV hiện tại và mở Không gian giảng dạy.
 * @param {{ title?: string, subjectId?: string, questions?: Array<Object>, sourceExamId?: string, autoPresent?: boolean }} opts
 */
export async function openTeachingWithQuestions({
  title = 'Bài giảng từ đề thi',
  subjectId = 'toan',
  questions = [],
  sourceExamId = '',
  autoPresent = false,
} = {}) {
  deps.activateTeachingTab?.();
  await initTeachingWorkspace(deps);

  const validQs = Array.isArray(questions) ? questions.filter(Boolean) : [];
  if (!validQs.length) {
    deps.toast('Đề chưa có câu hỏi nào để chuyển sang slide giảng dạy.', 'warning');
    return null;
  }

  const uid = getCurrentTeacherUid();
  const slides = validQs.map((q, idx) =>
    questionToSlide(q, {
      sourceExamId,
      sourceExamTitle: title,
      orderIndex: idx,
    })
  );

  const deck = createDeck({
    title: String(title || 'Bài giảng từ đề thi').trim(),
    subjectId: subjectId || validQs[0]?.subjectId || 'toan',
    teacherUid: uid,
    slides,
  });

  activeDeck = await saveTeacherDeck(uid, deck);
  decksList = await listTeacherDecks(uid);
  selectedSlideIndex = 0;
  renderAllWorkspace();
  deps.toast(`Đã chuyển "${activeDeck.title}" (${slides.length} slide) vào Không gian giảng dạy.`, 'success');

  if (autoPresent) {
    await openPresenter(0);
  }
  return activeDeck;
}

async function loadTeacherDecksIntoWorkspace() {
  const uid = getCurrentTeacherUid();
  decksList = await listTeacherDecks(uid);
  const lastId = getLastOpenedDeckId(uid);
  const preferred = decksList.find((d) => d.id === lastId) || decksList[0] || null;

  if (preferred) {
    activeDeck = await getTeacherDeck(uid, preferred.id) || preferred;
  } else {
    const starter = createDeck({
      title: 'Bài giảng mẫu',
      subjectId: 'toan',
      teacherUid: uid,
      slides: [
        createTheorySlide({
          title: 'Giới thiệu bài học',
          body: 'Dùng nút **+ Ghép câu từ nhiều đề** hoặc nút **Giảng bài** ở các đề có sẵn để tạo slide giảng dạy nhanh.\nHỗ trợ công thức toán $a^2 + b^2 = c^2$, ảnh, video và mô hình GeoGebra.',
          formula: '$$\\Delta = b^2 - 4ac$$',
          teacherNote: 'Ghi chú riêng của GV: Chỉ hiển thị ở chế độ 2 màn hình.',
        }),
      ],
    });
    activeDeck = await saveTeacherDeck(uid, starter);
    decksList = await listTeacherDecks(uid);
  }

  selectedSlideIndex = 0;
  renderAllWorkspace();
}

function scheduleDeckSave(immediate = false) {
  if (!activeDeck) return;
  const uid = getCurrentTeacherUid();
  activeDeck.teacherUid = uid;
  activeDeck.updatedAt = Date.now();
  setSaveStatus('Đang lưu cục bộ...');

  const doSave = async () => {
    autosaveTimer = null;
    try {
      activeDeck = await saveTeacherDeck(uid, activeDeck);
      decksList = await listTeacherDecks(uid);
      renderDeckSelector();
      setSaveStatus(`Đã lưu cục bộ ${fmtTimeShort(activeDeck.updatedAt)}`);
    } catch (err) {
      console.error('[teaching] Lỗi lưu cục bộ:', err);
      setSaveStatus('Chưa lưu được (kiểm tra bộ nhớ thiết bị)');
    }
  };

  if (autosaveTimer) clearTimeout(autosaveTimer);
  if (immediate) {
    doSave();
  } else {
    autosaveTimer = setTimeout(doSave, 360);
  }
}

function setSaveStatus(text) {
  const el = document.getElementById('teach-save-status');
  if (el) el.textContent = text;
}

/* --------------------------------------------------------------------------
   HTML Shell: Không gian Soạn Bài Giảng
   -------------------------------------------------------------------------- */

function buildWorkspaceShellHtml() {
  return `
    <section class="panel teach-workspace-panel">
      <div class="panel__head teach-workspace-head">
        <div>
          <h2 class="panel__title">
            <svg class="ui-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/></svg>
            <span>Không Gian Giảng Dạy &amp; Trình Chiếu</span>
          </h2>
          <p class="small muted" style="margin:2px 0 0">Lưu cục bộ riêng theo tài khoản GV trên thiết bị · Không tốn phí · Tách màn hình chống lộ đáp án.</p>
        </div>
        <div class="teach-head-actions">
          <span id="teach-save-status" class="badge badge--info">Lưu cục bộ</span>
          <span id="teach-offline-badge" class="badge">Chưa tải ngoại tuyến</span>
          <button type="button" id="btn-teach-download-offline" class="btn btn--ghost btn--sm" title="Tải và kiểm định toàn bộ nội dung, ảnh, công thức, tệp .ggb và runtime GeoGebra tương tác để dạy không cần mạng">
            <svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/></svg>
            <span>Tải bài ngoại tuyến</span>
          </button>
          <button type="button" id="btn-teach-export-pdf" class="btn btn--ghost btn--sm" title="Xuất PDF thực gồm đề bài, lời giải và nét viết bảng">
            <span>Xuất PDF</span>
          </button>
          <button type="button" id="btn-teach-present-now" class="btn btn--primary btn--sm">
            <svg class="ui-icon ui-icon--sm" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3"/></svg>
            <span>Trình chiếu</span>
          </button>
        </div>
      </div>

      <div id="teach-recovery-banner" class="teach-recovery-banner" hidden>
        <div>
          <strong id="teach-recovery-text" class="small">Phát hiện phiên giảng trước đó</strong>
          <div id="teach-recovery-sub" class="xsmall muted"></div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" id="btn-teach-restore-session" class="btn btn--primary btn--sm">Khôi phục đúng trang</button>
          <button type="button" id="btn-teach-dismiss-recovery" class="btn btn--ghost btn--sm">Bỏ qua</button>
        </div>
      </div>

      <div id="teach-offline-panel" class="teach-offline-panel" aria-live="polite">
        <div class="teach-offline-panel__top">
          <div class="teach-offline-panel__summary">
            <strong id="teach-offline-headline" class="small">Dạy học ngoại tuyến: Chưa tải bài này</strong>
            <span id="teach-offline-quota" class="xsmall muted"></span>
          </div>
          <div class="teach-offline-panel__actions">
            <span id="teach-ggb-kit-badge" class="badge">Bộ GeoGebra: Chưa kiểm</span>
            <button type="button" id="btn-teach-download-ggb-kit" class="btn btn--primary btn--sm" title="Tải một lần bộ công cụ GeoGebra chính thức (2D/Đồ thị/Slider + 3D) để dựng mới hình ngay cả khi ngoại tuyến">Tải bộ GeoGebra (2D + 3D)</button>
            <button type="button" id="btn-teach-verify-offline" class="btn btn--ghost btn--sm">Kiểm tra bộ đệm</button>
            <button type="button" id="btn-teach-clear-offline" class="btn btn--ghost btn--sm">Xóa gói ngoại tuyến</button>
          </div>
        </div>
        <div id="teach-offline-progress-wrap" class="teach-offline-progress" hidden>
          <div class="teach-offline-progress__bar"><div id="teach-offline-progress-fill" class="teach-offline-progress__fill" style="width:0%"></div></div>
          <span id="teach-offline-progress-text" class="xsmall muted">Đang chuẩn bị...</span>
        </div>
        <div id="teach-offline-details" class="teach-offline-details"></div>
      </div>

      <div class="teach-deck-bar">
        <div class="teach-deck-bar__group">
          <label class="form__label xsmall" for="teach-deck-select">Bài giảng đã lưu cục bộ</label>
          <select id="teach-deck-select" class="input" aria-label="Chọn bài giảng đã lưu"></select>
        </div>
        <div class="teach-deck-bar__group teach-deck-bar__title">
          <label class="form__label xsmall" for="teach-deck-title-input">Tên bài giảng đang mở</label>
          <input id="teach-deck-title-input" type="text" class="input" maxlength="140" placeholder="VD: Ôn tập Tích phân & Đề kiểm tra 15p" />
        </div>
        <div class="teach-deck-bar__btns">
          <button type="button" id="btn-teach-new-deck" class="btn btn--ghost btn--sm">Bài mới</button>
          <button type="button" id="btn-teach-save-deck" class="btn btn--ghost btn--sm">Lưu ngay</button>
          <button type="button" id="btn-teach-dup-deck" class="btn btn--ghost btn--sm">Nhân bản bài</button>
          <button type="button" id="btn-teach-del-deck" class="btn btn--ghost btn--sm btn--danger">Xóa bài</button>
        </div>
      </div>

      <div class="teach-workspace-grid">
        <aside class="teach-slides-col" aria-label="Danh sách trang bài giảng">
          <div class="teach-slides-col__toolbar">
            <button type="button" id="btn-teach-add-theory" class="btn btn--primary btn--sm">+ Trang lý thuyết</button>
            <button type="button" id="btn-teach-open-composer" class="btn btn--ghost btn--sm">+ Ghép câu từ nhiều đề</button>
          </div>
          <div id="teach-slides-count" class="xsmall muted" style="margin-bottom:6px"></div>
          <div id="teach-slides-list" class="teach-slides-list"></div>
        </aside>

        <div class="teach-editor-col">
          <div class="teach-editor-preview-wrap">
            <div class="teach-editor-preview-head">
              <span class="small" style="font-weight:600">Xem trước trang đang chọn (Nội dung công khai)</span>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" id="btn-teach-present-current" class="btn btn--primary btn--sm">Chiếu từ trang này</button>
              </div>
            </div>
            <div id="teach-mini-preview-viewport" class="teach-mini-preview-viewport">
              <div id="teach-mini-preview-frame" class="teach-stage-frame teach-stage-frame--mini">
                <div id="teach-mini-preview-content" class="teach-stage-content"></div>
              </div>
            </div>
          </div>

          <div id="teach-slide-editor-form" class="teach-slide-editor-form"></div>
        </div>
      </div>

      <section id="teach-history-panel" class="teach-history-panel" aria-label="Lịch sử giảng dạy theo lớp">
        <div class="teach-offline-panel__top">
          <div>
            <strong class="small">Lịch sử buổi giảng theo lớp GV (cục bộ)</strong>
            <span class="xsmall muted"> · Chọn lớp trước khi trình chiếu để tự lưu tiến độ từng buổi học.</span>
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <label class="xsmall muted" for="teach-class-select">Lớp đang dạy:</label>
            <select id="teach-class-select" class="input" style="width:auto;min-height:34px;padding:4px 8px"></select>
            <select id="teach-history-class-filter" class="input" style="width:auto;min-height:34px;padding:4px 8px" aria-label="Lọc lịch sử theo lớp"></select>
          </div>
        </div>
        <div id="teach-history-list" class="teach-history-list"></div>
      </section>
    </section>
  `;
}

function renderClassSelectorsAndHistory() {
  const classes = deps.getTeacherClasses() || [];
  const classSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('teach-class-select'));
  const filterSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('teach-history-class-filter'));
  if (classSel) {
    const opts = [{ id: 'general', name: 'Lớp chung' }, ...classes.map((c) => ({ id: c.id, name: `Lớp ${c.name}` }))];
    classSel.innerHTML = opts.map((o) => `<option value="${escapeHtml(o.id)}" ${o.id === activeClassId ? 'selected' : ''}>${escapeHtml(o.name)}</option>`).join('');
    const matched = opts.find((o) => o.id === activeClassId) || opts[0];
    if (matched) {
      activeClassId = matched.id;
      activeClassName = matched.name;
    }
  }
  if (filterSel) {
    const prev = filterSel.value || '';
    const opts = [{ id: '', name: 'Tất cả lớp' }, { id: 'general', name: 'Lớp chung' }, ...classes.map((c) => ({ id: c.id, name: `Lớp ${c.name}` }))];
    filterSel.innerHTML = opts.map((o) => `<option value="${escapeHtml(o.id)}" ${o.id === prev ? 'selected' : ''}>${escapeHtml(o.name)}</option>`).join('');
  }
  refreshTeachingHistoryList().catch(() => {});
  refreshRecoveryBanner().catch(() => {});
}

async function refreshRecoveryBanner() {
  const banner = document.getElementById('teach-recovery-banner');
  const textEl = document.getElementById('teach-recovery-text');
  const subEl = document.getElementById('teach-recovery-sub');
  if (!banner) return;
  const uid = getCurrentTeacherUid();
  const rec = await getPresenterRecoveryState(uid);
  pendingRecoveryRecord = rec;
  if (!rec || !rec.deckId) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  if (textEl) {
    textEl.textContent = `Khôi phục phiên giảng: "${rec.deckTitle || 'Bài giảng'}" — đang ở Trang ${(rec.slideIndex || 0) + 1}/${rec.totalSlides || 1}`;
  }
  if (subEl) {
    subEl.textContent = `${rec.className || 'Lớp chung'} · Lưu lúc ${fmtTimeShort(rec.updatedAt)} · Bố cục: ${rec.layoutMode === 'split' ? 'Chia đôi Đề/Bảng' : (rec.layoutMode === 'board' ? 'Bảng vô hạn' : 'Slide')}`;
  }
}

async function restoreSavedPresenterSession(recInput = null) {
  const uid = getCurrentTeacherUid();
  const rec = recInput || pendingRecoveryRecord || await getPresenterRecoveryState(uid);
  if (!rec || !rec.deckId) {
    deps.toast('Không có phiên giảng nào cần khôi phục.', 'info');
    return false;
  }
  const loaded = await getTeacherDeck(uid, rec.deckId);
  if (!loaded) {
    deps.toast('Bài giảng của phiên trước không còn trên thiết bị.', 'warning');
    return false;
  }
  activeDeck = loaded;
  activeClassId = rec.classId || activeClassId || 'general';
  activeClassName = rec.className || activeClassName || 'Lớp chung';
  selectedSlideIndex = Math.max(0, Math.min(loaded.slides.length - 1, rec.slideIndex || 0));
  renderAllWorkspace();
  await openPresenter(selectedSlideIndex, {
    restoreState: {
      layoutMode: rec.layoutMode || 'slide',
      splitRatio: rec.splitRatio || 0.48,
      rightPaneMode: rec.rightPaneMode || 'board',
      boardBg: rec.boardBg || 'grid',
      revealHint: Boolean(rec.revealHint),
      revealedSteps: Number(rec.revealedSteps) || 0,
      revealAnswer: Boolean(rec.revealAnswer),
    },
  });
  deps.toast(`Đã khôi phục đúng Trang ${selectedSlideIndex + 1}/${loaded.slides.length}.`, 'success');
  return true;
}

async function refreshTeachingHistoryList() {
  const listEl = document.getElementById('teach-history-list');
  const filterSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('teach-history-class-filter'));
  if (!listEl) return;
  const uid = getCurrentTeacherUid();
  const filterClass = filterSel?.value || '';
  const items = await listTeachingClassSessions(uid, filterClass);
  if (!items.length) {
    listEl.innerHTML = '<p class="xsmall muted" style="margin:4px 0">Chưa có buổi giảng nào được ghi nhận cho lớp này.</p>';
    return;
  }
  listEl.innerHTML = '';
  items.slice(0, 20).forEach((item) => {
    const row = document.createElement('div');
    row.className = 'teach-history-row';
    const dt = new Date(item.updatedAt || item.startedAt || Date.now());
    const dateStr = `${dt.toLocaleDateString('vi-VN')} ${fmtTimeShort(dt.getTime())}`;
    row.innerHTML = `
      <div>
        <strong class="small">${escapeHtml(item.deckTitle)}</strong>
        <span class="badge badge--info" style="margin-left:6px">${escapeHtml(item.className || 'Lớp chung')}</span>
        <div class="xsmall muted">Trang ${(item.lastSlideIndex || 0) + 1}/${item.totalSlides || 1} · ${item.strokesCount || 0} nét viết · ${escapeHtml(dateStr)}</div>
      </div>
      <div style="display:flex;gap:6px">
        <button type="button" class="btn btn--primary btn--sm" data-hist-open>Mở lại câu ${(item.lastSlideIndex || 0) + 1}</button>
        <button type="button" class="btn btn--ghost btn--sm btn--danger" data-hist-del>Xóa</button>
      </div>
    `;
    row.querySelector('[data-hist-open]')?.addEventListener('click', async () => {
      const loaded = await getTeacherDeck(uid, item.deckId);
      if (!loaded) {
        deps.toast('Bài giảng này đã bị xóa khỏi thiết bị.', 'warning');
        return;
      }
      activeDeck = loaded;
      activeClassId = item.classId || 'general';
      activeClassName = item.className || 'Lớp chung';
      selectedSlideIndex = Math.max(0, Math.min(loaded.slides.length - 1, item.lastSlideIndex || 0));
      renderAllWorkspace();
      await openPresenter(selectedSlideIndex);
    });
    row.querySelector('[data-hist-del]')?.addEventListener('click', async () => {
      await deleteTeachingClassSession(uid, item.id);
      await refreshTeachingHistoryList();
    });
    listEl.appendChild(row);
  });
}

function renderAllWorkspace() {
  renderDeckSelector();
  const titleInput = /** @type {HTMLInputElement|null} */ (document.getElementById('teach-deck-title-input'));
  if (titleInput && activeDeck) titleInput.value = activeDeck.title || '';
  renderSlidesList();
  renderSlideEditorAndPreview();
  renderClassSelectorsAndHistory();
  refreshOfflineStatusUI().catch(() => {});
}

async function refreshOfflineStatusUI() {
  if (!activeDeck) return;
  const uid = getCurrentTeacherUid();
  const [report, kit] = await Promise.all([
    verifyDeckOfflineReadiness(uid, activeDeck),
    inspectGeoGebraToolkitCache(),
  ]);
  activeOfflineReport = report;
  activeToolkitReport = kit;
  renderOfflinePanel(report);
  renderGgbToolkitBadge(kit);
}

function renderGgbToolkitBadge(kit) {
  const badge = document.getElementById('teach-ggb-kit-badge');
  const studioBadge = document.getElementById('ggb-studio-kit-badge');
  const text = kit?.ready
    ? `GeoGebra 2D+3D: Sẵn sàng${kit.ggbVersion ? ` (v${kit.ggbVersion})` : ''}`
    : (kit?.ready2d
      ? 'GeoGebra: Có 2D (thiếu 3D)'
      : 'GeoGebra chung: Chưa tải');
  const cls = `badge ${kit?.ready ? 'badge--ok' : (kit?.ready2d ? 'badge--warn' : '')}`;
  if (badge) {
    badge.textContent = text;
    badge.className = cls;
    badge.title = kit?.missingReasons?.length ? `Thiếu: ${kit.missingReasons.join('; ')}` : 'Sẵn sàng dựng mới 2D & 3D ngoại tuyến';
  }
  if (studioBadge) {
    studioBadge.textContent = text;
    studioBadge.className = cls;
  }
}

async function handleDownloadSharedGeoGebraToolkit() {
  if (ggbKitDownloadBusy) return null;
  ggbKitDownloadBusy = true;
  const btn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-teach-download-ggb-kit'));
  const progWrap = document.getElementById('teach-offline-progress-wrap');
  const progFill = document.getElementById('teach-offline-progress-fill');
  const progText = document.getElementById('teach-offline-progress-text');
  if (btn) btn.disabled = true;
  if (progWrap) progWrap.hidden = false;

  try {
    const kit = await downloadSharedGeoGebraToolkit({
      onProgress: ({ percent, label }) => {
        if (progFill) progFill.style.width = `${percent}%`;
        if (progText) progText.textContent = `${percent}% · ${label}`;
      },
    });
    activeToolkitReport = kit;
    renderGgbToolkitBadge(kit);
    await refreshOfflineStatusUI();
    if (kit.ready) {
      deps.toast(`Đã tải xong bộ công cụ GeoGebra 2D + 3D (v${kit.ggbVersion || 'chính thức'}) để dựng mới ngoại tuyến.`, 'success');
    } else {
      deps.toast(`Bộ công cụ GeoGebra chưa đủ: ${kit.missingReasons.join('; ')}`, 'warning');
    }
    return kit;
  } catch (err) {
    deps.toast(err?.message || 'Không tải được bộ công cụ GeoGebra chung.', 'error');
    await refreshOfflineStatusUI().catch(() => {});
    return null;
  } finally {
    ggbKitDownloadBusy = false;
    if (btn) btn.disabled = false;
    setTimeout(() => {
      if (progWrap && !offlineDownloadBusy && !ggbKitDownloadBusy) progWrap.hidden = true;
    }, 1800);
  }
}

function renderOfflinePanel(report) {
  const badgeEl = document.getElementById('teach-offline-badge');
  const presBadgeEl = document.getElementById('pres-offline-badge');
  const headlineEl = document.getElementById('teach-offline-headline');
  const quotaEl = document.getElementById('teach-offline-quota');
  const detailsEl = document.getElementById('teach-offline-details');
  const dlBtn = document.getElementById('btn-teach-download-offline');

  if (!report) return;
  const req = analyzeDeckOfflineRequirements(activeDeck);

  let badgeText = 'Chưa tải ngoại tuyến';
  let badgeClass = 'badge';
  let headlineText = 'Dạy học ngoại tuyến: Chưa tải gói cho bài giảng này.';
  if (report.status === 'ready') {
    badgeText = 'Sẵn sàng ngoại tuyến';
    badgeClass = 'badge badge--ok';
    headlineText = 'Sẵn sàng dạy ngoại tuyến (đã kiểm đủ nội dung, công thức, bảng vẽ và GeoGebra tương tác).';
  } else if (report.status === 'partial') {
    badgeText = 'Sẵn sàng cục bộ · Có link ngoài';
    badgeClass = 'badge badge--warn';
    headlineText = 'Đã lưu đủ tài nguyên cục bộ, nhưng bài có liên kết ngoài cần kết nối mạng.';
  } else if (report.status === 'incomplete') {
    badgeText = `Thiếu ${report.missingAssets?.length || 0} tài nguyên`;
    badgeClass = 'badge badge--bad';
    headlineText = `Chưa sẵn sàng ngoại tuyến: còn thiếu ${report.missingAssets?.length || 0} tài nguyên bắt buộc.`;
  }

  if (badgeEl) {
    badgeEl.textContent = badgeText;
    badgeEl.className = badgeClass;
  }
  if (presBadgeEl) {
    presBadgeEl.textContent = `Ngoại tuyến: ${badgeText}`;
    presBadgeEl.className = badgeClass;
  }
  if (headlineEl) headlineEl.textContent = headlineText;
  if (dlBtn && !offlineDownloadBusy) {
    const labelSpan = dlBtn.querySelector('span');
    if (labelSpan) {
      labelSpan.textContent = report.status === 'ready' || report.status === 'partial'
        ? 'Cập nhật gói ngoại tuyến'
        : 'Tải bài ngoại tuyến';
    }
  }

  if (quotaEl) {
    const q = report.quota;
    if (q?.supported && q.quotaBytes > 0) {
      quotaEl.textContent = `Bộ nhớ thiết bị: ${formatBytesCompact(q.usageBytes)} / ${formatBytesCompact(q.quotaBytes)} (${q.percent}%)${q.lowSpace ? ' · Cảnh báo dung lượng thấp!' : ''}${q.persisted ? ' · Đã bật lưu bền' : ''}`;
    } else {
      quotaEl.textContent = 'Lưu cục bộ trên thiết bị theo tài khoản GV.';
    }
  }

  if (!detailsEl) return;
  const chips = [
    `Trang: ${activeDeck?.slides?.length || 0}`,
    `Khung chiếu: ${report.shellCount || 0}/${report.shellTotal || 0}`,
    `Mô hình .ggb: ${req.ggbFiles.length}`,
  ];
  if (req.inlineGgbCount > 0) {
    chips.push(`Hình dựng GeoGebra: ${req.inlineGgbCount}`);
  }
  if (req.ggbFiles.length > 0 || req.inlineGgbCount > 0) {
    const rt = report.ggbRuntime || {};
    chips.push(
      rt.ok
        ? `Runtime GeoGebra tương tác: Đủ (${rt.totalCached} tệp, ${rt.deferredCount} chunk)`
        : 'Runtime GeoGebra tương tác: Chưa đủ'
    );
  }
  if (req.imageUrls.length + req.localBlobKeys.length > 0) {
    chips.push(`Ảnh/Video cục bộ: ${req.imageUrls.length + req.localBlobKeys.length}`);
  }

  const missingHtml = Array.isArray(report.missingAssets) && report.missingAssets.length > 0
    ? `<div class="teach-offline-alert teach-offline-alert--bad">
        <strong>Tài nguyên còn thiếu (${report.missingAssets.length}):</strong>
        <ul>${report.missingAssets.slice(0, 8).map((m) => `<li>${m.slideIndex >= 0 ? `Trang ${m.slideIndex + 1} (${escapeHtml(m.slideTitle)})` : escapeHtml(m.slideTitle)}: ${escapeHtml(m.reason)} <code>${escapeHtml(String(m.url || '').slice(0, 80))}</code></li>`).join('')}${report.missingAssets.length > 8 ? `<li>... và ${report.missingAssets.length - 8} mục khác.</li>` : ''}</ul>
      </div>`
    : '';

  const extHtml = Array.isArray(report.unsupportedExternal) && report.unsupportedExternal.length > 0
    ? `<div class="teach-offline-alert teach-offline-alert--warn">
        <strong>Cảnh báo liên kết ngoài không hỗ trợ ngoại tuyến (${report.unsupportedExternal.length}):</strong>
        <ul>${report.unsupportedExternal.map((x) => `<li>Trang ${x.slideIndex + 1} (${escapeHtml(x.slideTitle)}): ${escapeHtml(x.reason)} <code>${escapeHtml(String(x.url || '').slice(0, 90))}</code></li>`).join('')}</ul>
      </div>`
    : '';

  detailsEl.innerHTML = `
    <div class="teach-offline-chips">${chips.map((c) => `<span class="badge">${escapeHtml(c)}</span>`).join('')}</div>
    ${missingHtml}
    ${extHtml}
  `;
}

async function handleDownloadActiveDeckOffline() {
  if (!activeDeck || offlineDownloadBusy) return null;
  offlineDownloadBusy = true;
  const dlBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-teach-download-offline'));
  const progWrap = document.getElementById('teach-offline-progress-wrap');
  const progFill = document.getElementById('teach-offline-progress-fill');
  const progText = document.getElementById('teach-offline-progress-text');
  if (dlBtn) dlBtn.disabled = true;
  if (progWrap) progWrap.hidden = false;

  try {
    const uid = getCurrentTeacherUid();
    const report = await downloadDeckForOffline({
      teacherUid: uid,
      deck: activeDeck,
      onProgress: ({ percent, label }) => {
        if (progFill) progFill.style.width = `${percent}%`;
        if (progText) progText.textContent = `${percent}% · ${label}`;
      },
    });
    activeOfflineReport = report;
    renderOfflinePanel(report);
    if (report.status === 'ready') {
      deps.toast('Đã tải & kiểm định xong: Bài giảng sẵn sàng dạy ngoại tuyến!', 'success');
    } else if (report.status === 'partial') {
      deps.toast('Đã lưu phần cục bộ, nhưng bài có liên kết ngoài cần mạng.', 'warning');
    } else {
      deps.toast(`Chưa sẵn sàng ngoại tuyến: còn thiếu ${report.missingAssets.length} tài nguyên.`, 'error');
    }
    return report;
  } catch (err) {
    deps.toast(err?.message || 'Không tải được gói ngoại tuyến.', 'error');
    await refreshOfflineStatusUI().catch(() => {});
    return null;
  } finally {
    offlineDownloadBusy = false;
    if (dlBtn) dlBtn.disabled = false;
    setTimeout(() => {
      if (progWrap && !offlineDownloadBusy) progWrap.hidden = true;
    }, 1800);
  }
}

function renderDeckSelector() {
  const sel = /** @type {HTMLSelectElement|null} */ (document.getElementById('teach-deck-select'));
  if (!sel) return;
  sel.innerHTML = '';
  decksList.forEach((d) => {
    const opt = document.createElement('option');
    opt.value = d.id;
    opt.textContent = `${d.title} (${d.slides?.length || 0} trang · ${fmtTimeShort(d.updatedAt)})`;
    if (activeDeck && d.id === activeDeck.id) opt.selected = true;
    sel.appendChild(opt);
  });
}

function renderSlidesList() {
  const listEl = document.getElementById('teach-slides-list');
  const countEl = document.getElementById('teach-slides-count');
  if (!listEl || !activeDeck) return;
  const slides = activeDeck.slides || [];
  if (countEl) {
    const qCount = slides.filter((s) => s.kind === 'question').length;
    const tCount = slides.length - qCount;
    countEl.textContent = `${slides.length} trang (${qCount} câu hỏi · ${tCount} lý thuyết) · Kéo thả hoặc bấm ↑↓ để sắp xếp`;
  }

  if (!slides.length) {
    listEl.innerHTML = '<p class="small muted" style="padding:10px">Bài giảng chưa có trang nào. Hãy thêm trang lý thuyết hoặc ghép câu từ nhiều đề.</p>';
    return;
  }

  listEl.innerHTML = '';
  slides.forEach((slide, idx) => {
    const isActive = idx === selectedSlideIndex;
    const card = document.createElement('div');
    card.className = `teach-slide-thumb${isActive ? ' is-active' : ''}`;
    card.draggable = true;
    card.dataset.slideIdx = String(idx);

    const snippet = slide.kind === 'theory'
      ? (slide.body || slide.formula || 'Trang lý thuyết').slice(0, 72)
      : (slide.stem || 'Câu hỏi').slice(0, 72);
    const inkCount = (slide.strokes?.length || 0) + (slide.scratchpadStrokes?.length || 0);

    card.innerHTML = `
      <div class="teach-slide-thumb__main" role="button" tabindex="0">
        <div class="teach-slide-thumb__top">
          <span class="teach-slide-thumb__num">${idx + 1}</span>
          <span class="badge ${slide.kind === 'theory' ? 'badge--info' : 'badge--ok'}">${slide.kind === 'theory' ? 'Lý thuyết' : `Phần ${slide.part || 1}`}</span>
          ${inkCount > 0 ? `<span class="badge badge--warn" title="Có nét viết đã lưu">${inkCount} nét</span>` : ''}
        </div>
        <strong class="teach-slide-thumb__title">${escapeHtml(slide.title || `Trang ${idx + 1}`)}</strong>
        <p class="teach-slide-thumb__snippet xsmall muted">${escapeHtml(snippet)}</p>
      </div>
      <div class="teach-slide-thumb__actions">
        <button type="button" class="btn btn--ghost btn--sm" data-slide-act="up" title="Chuyển lên" ${idx === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" class="btn btn--ghost btn--sm" data-slide-act="down" title="Chuyển xuống" ${idx === slides.length - 1 ? 'disabled' : ''}>↓</button>
        <button type="button" class="btn btn--ghost btn--sm" data-slide-act="dup" title="Nhân bản trang">Nhân bản</button>
        <button type="button" class="btn btn--ghost btn--sm btn--danger" data-slide-act="del" title="Xóa trang">Xóa</button>
      </div>
    `;

    const selectThis = () => {
      selectedSlideIndex = idx;
      renderSlidesList();
      renderSlideEditorAndPreview();
    };
    const mainEl = card.querySelector('.teach-slide-thumb__main');
    mainEl?.addEventListener('click', selectThis);
    mainEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectThis();
      }
    });

    card.addEventListener('dragstart', () => {
      dragFromIndex = idx;
      card.classList.add('is-dragging');
    });
    card.addEventListener('dragend', () => {
      dragFromIndex = -1;
      card.classList.remove('is-dragging');
    });
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      card.classList.add('is-drag-over');
    });
    card.addEventListener('dragleave', () => card.classList.remove('is-drag-over'));
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('is-drag-over');
      if (dragFromIndex < 0 || dragFromIndex === idx) return;
      activeDeck.slides = reorderSlides(activeDeck.slides, dragFromIndex, idx);
      selectedSlideIndex = idx;
      dragFromIndex = -1;
      renderSlidesList();
      renderSlideEditorAndPreview();
      scheduleDeckSave();
    });

    card.querySelector('[data-slide-act="up"]')?.addEventListener('click', () => {
      activeDeck.slides = reorderSlides(activeDeck.slides, idx, idx - 1);
      selectedSlideIndex = Math.max(0, idx - 1);
      renderSlidesList();
      renderSlideEditorAndPreview();
      scheduleDeckSave();
    });
    card.querySelector('[data-slide-act="down"]')?.addEventListener('click', () => {
      activeDeck.slides = reorderSlides(activeDeck.slides, idx, idx + 1);
      selectedSlideIndex = Math.min(activeDeck.slides.length - 1, idx + 1);
      renderSlidesList();
      renderSlideEditorAndPreview();
      scheduleDeckSave();
    });
    card.querySelector('[data-slide-act="dup"]')?.addEventListener('click', () => {
      const copy = duplicateSlide(slide);
      activeDeck.slides.splice(idx + 1, 0, copy);
      selectedSlideIndex = idx + 1;
      renderSlidesList();
      renderSlideEditorAndPreview();
      scheduleDeckSave();
      deps.toast('Đã nhân bản trang slide.', 'success');
    });
    card.querySelector('[data-slide-act="del"]')?.addEventListener('click', () => {
      activeDeck.slides.splice(idx, 1);
      selectedSlideIndex = Math.max(0, Math.min(selectedSlideIndex, activeDeck.slides.length - 1));
      renderSlidesList();
      renderSlideEditorAndPreview();
      scheduleDeckSave();
    });

    listEl.appendChild(card);
  });
}

async function renderSlideEditorAndPreview() {
  const formWrap = document.getElementById('teach-slide-editor-form');
  const previewVp = document.getElementById('teach-mini-preview-viewport');
  const previewFrame = document.getElementById('teach-mini-preview-frame');
  const previewContent = document.getElementById('teach-mini-preview-content');
  const slide = getActiveSlide();

  if (!formWrap) return;
  if (!slide) {
    if (previewContent) renderPublicSlideContent(previewContent, null, { deckTitle: activeDeck?.title });
    formWrap.innerHTML = '<p class="small muted">Hãy thêm trang lý thuyết hoặc ghép câu hỏi để bắt đầu soạn.</p>';
    return;
  }

  // Nạp media cục bộ nếu có
  const uid = getCurrentTeacherUid();
  const resolvedImageUrl = slide.imageBlobKey
    ? (await resolveLocalMediaUrl(uid, slide.imageBlobKey)) || slide.image
    : (slide.image || '');
  const resolvedVideoUrl = slide.videoBlobKey
    ? (await resolveLocalMediaUrl(uid, slide.videoBlobKey)) || slide.videoUrl
    : (slide.videoUrl || '');

  const previewPayload = buildStudentPayload(activeDeck, {
    slideIndex: selectedSlideIndex,
    revealHint: false,
    revealedSteps: 0,
    revealAnswer: false,
    resolvedImageUrl,
    resolvedVideoUrl,
  });

  if (previewContent && previewVp && previewFrame) {
    renderPublicSlideContent(previewContent, previewPayload.slide, {
      deckTitle: activeDeck.title,
      slideIndex: selectedSlideIndex,
      totalSlides: activeDeck.slides.length,
      onOpenGeoGebra: (ggbOrUrl) => openSlideGeoGebraFromTarget('editor', selectedSlideIndex, ggbOrUrl),
    });
    fitStageFrame(previewVp, previewFrame, { zoom: 1, panX: 0, panY: 0 });
  }

  const stepsText = (slide.steps || []).join('\n');
  const ggbFile = slide.geogebra?.file || '';
  const ggbApp = slide.geogebra?.app || 'classic';
  const ggbTitle = slide.geogebra?.title || '';

  const theoryFieldsHtml = slide.kind === 'theory'
    ? `
      <div class="form__group">
        <label class="form__label small" for="teach-ed-body">Nội dung văn bản (hỗ trợ **in đậm** và KaTeX $...$)</label>
        <div class="teach-math-bar" id="teach-math-snippet-bar">
          ${MATH_SNIPPETS.map((s, i) => `<button type="button" class="btn btn--ghost btn--sm" data-math-idx="${i}">${escapeHtml(s.label)}</button>`).join('')}
        </div>
        <textarea id="teach-ed-body" class="input" rows="4" placeholder="Nhập định nghĩa, định lý, ví dụ minh họa...">${escapeHtml(slide.body || '')}</textarea>
      </div>
      <div class="form__group">
        <label class="form__label small" for="teach-ed-formula">Khung công thức nổi bật (LaTeX / KaTeX)</label>
        <input id="teach-ed-formula" type="text" class="input" value="${escapeHtml(slide.formula || '')}" placeholder="VD: \\int_a^b f(x)dx = F(b) - F(a)" />
      </div>
      <div class="teach-editor-2col">
        <div class="form__group">
          <label class="form__label small" for="teach-ed-img-url">Ảnh minh họa (URL hoặc tải ảnh cục bộ)</label>
          <div style="display:flex;gap:6px">
            <input id="teach-ed-img-url" type="text" class="input" value="${escapeHtml(slide.image || '')}" placeholder="assets/... hoặc https://..." />
            <label class="btn btn--ghost btn--sm" style="cursor:pointer;white-space:nowrap">
              Tải ảnh
              <input id="teach-ed-img-file" type="file" accept="image/*" hidden />
            </label>
          </div>
          <input id="teach-ed-img-cap" type="text" class="input" style="margin-top:6px" value="${escapeHtml(slide.imageCaption || '')}" placeholder="Chú thích ảnh (tùy chọn)" />
        </div>
        <div class="form__group">
          <label class="form__label small" for="teach-ed-video-url">Video (YouTube / Vimeo / MP4 hoặc tải cục bộ)</label>
          <div style="display:flex;gap:6px">
            <input id="teach-ed-video-url" type="text" class="input" value="${escapeHtml(slide.videoUrl || '')}" placeholder="https://youtu.be/... hoặc https://.../clip.mp4" />
            <label class="btn btn--ghost btn--sm" style="cursor:pointer;white-space:nowrap">
              Tải video
              <input id="teach-ed-video-file" type="file" accept="video/mp4,video/webm,video/ogg" hidden />
            </label>
          </div>
          <small class="xsmall muted">${slide.videoBlobKey ? 'Đã gắn tệp video cục bộ trong bộ nhớ thiết bị.' : 'Hỗ trợ video cục bộ offline (<= 40MB) hoặc link trực tiếp.'}</small>
        </div>
      </div>
    `
    : `
      <div class="teach-teacher-key-preview">
        <span class="badge badge--warn">Chỉ hiển thị với GV</span>
        <strong>${escapeHtml(formatAnswerSummaryForTeacher(slide))}</strong>
        ${slide.sourceExamTitle ? `<span class="xsmall muted">Nguồn: ${escapeHtml(slide.sourceExamTitle)}</span>` : ''}
      </div>
    `;

  formWrap.innerHTML = `
    <div class="teach-editor-card">
      <div class="form__group">
        <label class="form__label small" for="teach-ed-title">Tiêu đề trang</label>
        <input id="teach-ed-title" type="text" class="input" maxlength="120" value="${escapeHtml(slide.title || '')}" />
      </div>

      ${theoryFieldsHtml}

      <div class="teach-ggb-editor-box">
        <div class="teach-ggb-editor-box__head">
          <div>
            <strong class="small">Công cụ GeoGebra nhúng (2D / Đồ thị / Slider / 3D)</strong>
            <div class="xsmall muted">
              ${slide.geogebra?.base64
                ? `Đã lưu hình dựng trực tiếp (${slide.geogebra.app === '3d' ? '3D' : '2D/Classic'} · ${(slide.geogebra.base64.length / 1024).toFixed(1)} KB) cục bộ theo GV.`
                : (slide.geogebra?.file
                  ? `Đang gắn nguồn: ${escapeHtml(slide.geogebra.file)}`
                  : 'Dựng hình mới trực tiếp không cần tệp .ggb, hoặc gắn tệp .ggb có sẵn.')}
            </div>
          </div>
          <div class="teach-ggb-editor-box__actions">
            <button type="button" id="btn-ed-ggb-new-2d" class="btn btn--primary btn--sm">+ Dựng mới 2D / Đồ thị</button>
            <button type="button" id="btn-ed-ggb-new-3d" class="btn btn--primary btn--sm">+ Dựng mới 3D</button>
            <button type="button" id="btn-ed-ggb-edit" class="btn btn--ghost btn--sm" ${slide.geogebra ? '' : 'disabled'}>Sửa hình đang gắn</button>
            <button type="button" id="btn-ed-ggb-clear" class="btn btn--ghost btn--sm btn--danger" ${slide.geogebra ? '' : 'hidden'}>Gỡ hình</button>
          </div>
        </div>
        <div class="teach-editor-2col">
          <div class="form__group" style="margin:0">
            <label class="form__label small" for="teach-ed-ggb-file">Hoặc nhập tệp .ggb nội bộ / link geogebra.org</label>
            <input id="teach-ed-ggb-file" type="text" class="input" value="${escapeHtml(ggbFile)}" placeholder="VD: assets/geogebra/hinh.ggb hoặc để trống khi dựng trực tiếp" />
          </div>
          <div class="form__group" style="margin:0">
            <label class="form__label small" for="teach-ed-ggb-app">Chế độ &amp; Tiêu đề GeoGebra</label>
            <div style="display:flex;gap:6px">
              <select id="teach-ed-ggb-app" class="input" style="max-width:130px">
                <option value="classic" ${ggbApp === 'classic' ? 'selected' : ''}>2D Classic</option>
                <option value="3d" ${ggbApp === '3d' ? 'selected' : ''}>3D</option>
              </select>
              <input id="teach-ed-ggb-title" type="text" class="input" value="${escapeHtml(ggbTitle)}" placeholder="Tên mô hình" />
            </div>
          </div>
        </div>
      </div>

      <div class="teach-editor-2col">
        <div class="form__group">
          <label class="form__label small" for="teach-ed-hint">Gợi ý mở dần (chỉ hiện khi GV bấm Mở gợi ý)</label>
          <textarea id="teach-ed-hint" class="input" rows="2" placeholder="Nhập hướng gợi ý không lộ đáp án...">${escapeHtml(slide.hint || '')}</textarea>
        </div>
        <div class="form__group">
          <label class="form__label small" for="teach-ed-note">Ghi chú riêng của GV (KHÔNG BAO GIỜ gửi sang HS)</label>
          <textarea id="teach-ed-note" class="input" rows="2" placeholder="Nhắc lỗi hay gặp, điểm nhấn sư phạm, câu hỏi phụ...">${escapeHtml(slide.teacherNote || '')}</textarea>
        </div>
      </div>

      <div class="form__group">
        <label class="form__label small" for="teach-ed-steps">Các bước giải mở dần (mỗi dòng là 1 bước, bấm Mở bước sẽ hiện từng dòng)</label>
        <textarea id="teach-ed-steps" class="input" rows="4" placeholder="Bước 1: ...&#10;Bước 2: ...">${escapeHtml(stepsText)}</textarea>
      </div>
    </div>
  `;

  // Gắn sự kiện biên tập trực tiếp
  const updatePreviewOnly = async () => {
    const imgUrl = slide.imageBlobKey
      ? (await resolveLocalMediaUrl(uid, slide.imageBlobKey)) || slide.image
      : (slide.image || '');
    const vidUrl = slide.videoBlobKey
      ? (await resolveLocalMediaUrl(uid, slide.videoBlobKey)) || slide.videoUrl
      : (slide.videoUrl || '');
    const p = buildStudentPayload(activeDeck, {
      slideIndex: selectedSlideIndex,
      revealHint: false,
      revealedSteps: 0,
      revealAnswer: false,
      resolvedImageUrl: imgUrl,
      resolvedVideoUrl: vidUrl,
    });
    if (previewContent && previewVp && previewFrame) {
      renderPublicSlideContent(previewContent, p.slide, {
        deckTitle: activeDeck.title,
        slideIndex: selectedSlideIndex,
        totalSlides: activeDeck.slides.length,
        onOpenGeoGebra: (ggbOrUrl) => openSlideGeoGebraFromTarget('editor', selectedSlideIndex, ggbOrUrl),
      });
      fitStageFrame(previewVp, previewFrame, { zoom: 1, panX: 0, panY: 0 });
    }
    scheduleDeckSave();
  };

  document.getElementById('teach-ed-title')?.addEventListener('input', (e) => {
    slide.title = /** @type {HTMLInputElement} */ (e.target).value;
    renderSlidesList();
    updatePreviewOnly();
  });

  if (slide.kind === 'theory') {
    const bodyTa = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('teach-ed-body'));
    bodyTa?.addEventListener('input', () => {
      slide.body = bodyTa.value;
      updatePreviewOnly();
    });
    document.getElementById('teach-math-snippet-bar')?.addEventListener('click', (e) => {
      const btn = /** @type {HTMLElement|null} */ (e.target)?.closest?.('[data-math-idx]');
      if (!btn || !bodyTa) return;
      const sn = MATH_SNIPPETS[Number(btn.dataset.mathIdx)];
      if (!sn) return;
      const start = bodyTa.selectionStart ?? bodyTa.value.length;
      const end = bodyTa.selectionEnd ?? start;
      bodyTa.value = bodyTa.value.slice(0, start) + sn.insert + bodyTa.value.slice(end);
      slide.body = bodyTa.value;
      bodyTa.focus();
      bodyTa.selectionStart = bodyTa.selectionEnd = start + sn.insert.length;
      updatePreviewOnly();
    });

    document.getElementById('teach-ed-formula')?.addEventListener('input', (e) => {
      slide.formula = /** @type {HTMLInputElement} */ (e.target).value;
      updatePreviewOnly();
    });

    document.getElementById('teach-ed-img-url')?.addEventListener('input', (e) => {
      slide.image = /** @type {HTMLInputElement} */ (e.target).value.trim();
      slide.imageBlobKey = '';
      updatePreviewOnly();
      refreshOfflineStatusUI().catch(() => {});
    });
    document.getElementById('teach-ed-img-cap')?.addEventListener('input', (e) => {
      slide.imageCaption = /** @type {HTMLInputElement} */ (e.target).value;
      updatePreviewOnly();
    });
    document.getElementById('teach-ed-img-file')?.addEventListener('change', async (e) => {
      const file = /** @type {HTMLInputElement} */ (e.target).files?.[0];
      if (!file) return;
      try {
        const saved = await saveLocalMediaBlob(uid, file, 'image');
        slide.imageBlobKey = saved.key;
        slide.image = '';
        const urlInput = /** @type {HTMLInputElement|null} */ (document.getElementById('teach-ed-img-url'));
        if (urlInput) urlInput.value = '';
        await updatePreviewOnly();
        deps.toast('Đã lưu ảnh cục bộ vào bài giảng.', 'success');
      } catch (err) {
        deps.toast(err?.message || 'Không tải được ảnh cục bộ.', 'error');
      }
    });

    document.getElementById('teach-ed-video-url')?.addEventListener('input', (e) => {
      const val = /** @type {HTMLInputElement} */ (e.target).value.trim();
      slide.videoUrl = val;
      slide.videoBlobKey = '';
      const info = parseSafeVideoSource(val);
      if (val && info.kind === 'invalid') {
        deps.toast(info.label, 'warning');
      }
      updatePreviewOnly();
      refreshOfflineStatusUI().catch(() => {});
    });
    document.getElementById('teach-ed-video-file')?.addEventListener('change', async (e) => {
      const file = /** @type {HTMLInputElement} */ (e.target).files?.[0];
      if (!file) return;
      try {
        const saved = await saveLocalMediaBlob(uid, file, 'video');
        slide.videoBlobKey = saved.key;
        slide.videoUrl = '';
        const vInput = /** @type {HTMLInputElement|null} */ (document.getElementById('teach-ed-video-url'));
        if (vInput) vInput.value = '';
        await updatePreviewOnly();
        deps.toast('Đã lưu video cục bộ vào bài giảng.', 'success');
      } catch (err) {
        deps.toast(err?.message || 'Không tải được video cục bộ.', 'error');
      }
    });
  }

  const syncGgb = () => {
    const f = /** @type {HTMLInputElement|null} */ (document.getElementById('teach-ed-ggb-file'))?.value.trim() || '';
    const app = /** @type {HTMLSelectElement|null} */ (document.getElementById('teach-ed-ggb-app'))?.value || 'classic';
    const title = /** @type {HTMLInputElement|null} */ (document.getElementById('teach-ed-ggb-title'))?.value.trim() || 'Mô hình GeoGebra';
    if (f) {
      slide.geogebra = parseSafeGeoGebraConfig(f, app, title);
    } else if (slide.geogebra?.base64) {
      slide.geogebra = parseSafeGeoGebraConfig({ ...slide.geogebra, app, title }, app, title);
    } else {
      slide.geogebra = null;
    }
    updatePreviewOnly();
    refreshOfflineStatusUI().catch(() => {});
  };
  document.getElementById('teach-ed-ggb-file')?.addEventListener('change', syncGgb);
  document.getElementById('teach-ed-ggb-app')?.addEventListener('change', syncGgb);
  document.getElementById('teach-ed-ggb-title')?.addEventListener('change', syncGgb);

  document.getElementById('btn-ed-ggb-new-2d')?.addEventListener('click', () => {
    openGeoGebraStudio({ source: 'editor', slideIndex: selectedSlideIndex, mode: 'blank', app: 'classic', title: slide.title ? `Hình 2D · ${slide.title}` : 'Hình dựng 2D / Đồ thị' });
  });
  document.getElementById('btn-ed-ggb-new-3d')?.addEventListener('click', () => {
    openGeoGebraStudio({ source: 'editor', slideIndex: selectedSlideIndex, mode: 'blank', app: '3d', title: slide.title ? `Hình 3D · ${slide.title}` : 'Hình dựng 3D' });
  });
  document.getElementById('btn-ed-ggb-edit')?.addEventListener('click', () => {
    openSlideGeoGebraFromTarget('editor', selectedSlideIndex, slide.geogebra);
  });
  document.getElementById('btn-ed-ggb-clear')?.addEventListener('click', () => {
    slide.geogebra = null;
    renderSlideEditorAndPreview();
    scheduleDeckSave(true);
    refreshOfflineStatusUI().catch(() => {});
    deps.toast('Đã gỡ mô hình GeoGebra khỏi trang này.', 'info');
  });

  document.getElementById('teach-ed-hint')?.addEventListener('input', (e) => {
    slide.hint = /** @type {HTMLTextAreaElement} */ (e.target).value;
    scheduleDeckSave();
  });
  document.getElementById('teach-ed-note')?.addEventListener('input', (e) => {
    slide.teacherNote = /** @type {HTMLTextAreaElement} */ (e.target).value;
    scheduleDeckSave();
  });
  document.getElementById('teach-ed-steps')?.addEventListener('input', (e) => {
    const raw = /** @type {HTMLTextAreaElement} */ (e.target).value;
    slide.steps = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    scheduleDeckSave();
  });
}

function bindWorkspaceEvents() {
  document.getElementById('teach-deck-select')?.addEventListener('change', async (e) => {
    const id = /** @type {HTMLSelectElement} */ (e.target).value;
    const loaded = await getTeacherDeck(getCurrentTeacherUid(), id);
    if (loaded) {
      activeDeck = loaded;
      selectedSlideIndex = 0;
      renderAllWorkspace();
    }
  });

  document.getElementById('teach-deck-title-input')?.addEventListener('input', (e) => {
    if (!activeDeck) return;
    activeDeck.title = /** @type {HTMLInputElement} */ (e.target).value.trim() || 'Bài giảng chưa đặt tên';
    scheduleDeckSave();
  });

  document.getElementById('btn-teach-new-deck')?.addEventListener('click', async () => {
    const uid = getCurrentTeacherUid();
    const fresh = createDeck({
      title: `Bài giảng mới (${decksList.length + 1})`,
      subjectId: 'toan',
      teacherUid: uid,
      slides: [createTheorySlide({ title: 'Trang mở đầu', body: 'Nhập nội dung mở đầu bài giảng...' })],
    });
    activeDeck = await saveTeacherDeck(uid, fresh);
    decksList = await listTeacherDecks(uid);
    selectedSlideIndex = 0;
    renderAllWorkspace();
    deps.toast('Đã tạo bài giảng mới cục bộ.', 'success');
  });

  document.getElementById('btn-teach-save-deck')?.addEventListener('click', () => {
    scheduleDeckSave(true);
    deps.toast('Đã lưu bài giảng cục bộ.', 'success');
  });

  document.getElementById('btn-teach-dup-deck')?.addEventListener('click', async () => {
    if (!activeDeck) return;
    const uid = getCurrentTeacherUid();
    const cloned = JSON.parse(JSON.stringify(activeDeck));
    cloned.id = makeLocalId('deck');
    cloned.title = `${activeDeck.title} (bản sao)`.slice(0, 140);
    cloned.createdAt = Date.now();
    cloned.updatedAt = Date.now();
    activeDeck = await saveTeacherDeck(uid, cloned);
    decksList = await listTeacherDecks(uid);
    selectedSlideIndex = 0;
    renderAllWorkspace();
    deps.toast('Đã nhân bản bài giảng.', 'success');
  });

  document.getElementById('btn-teach-del-deck')?.addEventListener('click', async () => {
    if (!activeDeck) return;
    const ok = await deps.confirm({
      title: 'Xóa bài giảng cục bộ',
      message: `Bạn có chắc muốn xóa bài giảng "${activeDeck.title}" khỏi thiết bị này?`,
      okText: 'Xóa bài',
      cancelText: 'Hủy',
      emphasizeCancel: true,
    });
    if (!ok) return;
    const uid = getCurrentTeacherUid();
    await deleteTeacherDeck(uid, activeDeck.id);
    activeDeck = null;
    await loadTeacherDecksIntoWorkspace();
    deps.toast('Đã xóa bài giảng cục bộ.', 'info');
  });

  document.getElementById('btn-teach-add-theory')?.addEventListener('click', () => {
    if (!activeDeck) return;
    const slide = createTheorySlide({
      title: `Lý thuyết ${activeDeck.slides.length + 1}`,
      body: '',
    });
    const insertPos = activeDeck.slides.length ? selectedSlideIndex + 1 : 0;
    activeDeck.slides.splice(insertPos, 0, slide);
    selectedSlideIndex = insertPos;
    renderSlidesList();
    renderSlideEditorAndPreview();
    scheduleDeckSave();
  });

  document.getElementById('btn-teach-open-composer')?.addEventListener('click', () => {
    openComposerDialog();
  });

  document.getElementById('btn-teach-download-ggb-kit')?.addEventListener('click', () => {
    handleDownloadSharedGeoGebraToolkit();
  });

  document.getElementById('btn-teach-download-offline')?.addEventListener('click', () => {
    handleDownloadActiveDeckOffline();
  });

  document.getElementById('btn-teach-verify-offline')?.addEventListener('click', async () => {
    await refreshOfflineStatusUI();
    deps.toast('Đã kiểm tra lại bộ đệm ngoại tuyến thực tế trên thiết bị.', 'info');
  });

  document.getElementById('btn-teach-clear-offline')?.addEventListener('click', async () => {
    if (!activeDeck) return;
    await clearDeckOfflinePackage(getCurrentTeacherUid(), activeDeck);
    await refreshOfflineStatusUI();
    deps.toast('Đã xóa gói bộ đệm ngoại tuyến của bài giảng này.', 'info');
  });

  document.getElementById('btn-teach-present-now')?.addEventListener('click', () => {
    openPresenter(0);
  });

  document.getElementById('btn-teach-present-current')?.addEventListener('click', () => {
    openPresenter(selectedSlideIndex);
  });

  document.getElementById('btn-teach-export-pdf')?.addEventListener('click', async () => {
    await triggerDeckPdfExport({ includeQuestion: true, includeSolution: true, includeInk: true });
  });

  document.getElementById('btn-teach-restore-session')?.addEventListener('click', () => {
    restoreSavedPresenterSession();
  });

  document.getElementById('btn-teach-dismiss-recovery')?.addEventListener('click', async () => {
    await clearPresenterRecoveryState(getCurrentTeacherUid());
    pendingRecoveryRecord = null;
    const banner = document.getElementById('teach-recovery-banner');
    if (banner) banner.hidden = true;
  });

  document.getElementById('teach-class-select')?.addEventListener('change', (e) => {
    const sel = /** @type {HTMLSelectElement} */ (e.target);
    activeClassId = sel.value || 'general';
    activeClassName = sel.options[sel.selectedIndex]?.text || 'Lớp chung';
  });

  document.getElementById('teach-history-class-filter')?.addEventListener('change', () => {
    refreshTeachingHistoryList().catch(() => {});
  });
}

async function triggerDeckPdfExport(opts = {}) {
  if (!activeDeck || !activeDeck.slides?.length) {
    deps.toast('Bài giảng chưa có trang để xuất PDF.', 'warning');
    return null;
  }
  try {
    const res = await exportDeckToPdf(activeDeck, {
      includeQuestion: opts.includeQuestion !== false,
      includeSolution: opts.includeSolution !== false,
      includeInk: opts.includeInk !== false,
      className: activeClassName,
      download: opts.download !== false,
    });
    deps.toast(`Đã xuất tệp PDF thực (${res.pageCount} trang · ${(res.bytes.length / 1024).toFixed(0)} KB).`, 'success');
    return res;
  } catch (err) {
    deps.toast(err?.message || 'Không xuất được tệp PDF.', 'error');
    return null;
  }
}

/* --------------------------------------------------------------------------
   Hộp thoại Chọn ghép câu từ nhiều đề & Ngân hàng câu hỏi
   -------------------------------------------------------------------------- */

function ensureComposerDialogDom() {
  if (document.getElementById('teach-composer-dialog')) return;
  const dlg = document.createElement('dialog');
  dlg.id = 'teach-composer-dialog';
  dlg.className = 'modal';
  dlg.setAttribute('aria-labelledby', 'teach-composer-title');
  dlg.innerHTML = `
    <div class="modal__content modal__content--wide modal__content--xl">
      <header class="modal__header">
        <div>
          <h2 id="teach-composer-title">Chọn ghép câu từ nhiều đề</h2>
          <p class="muted xsmall" style="margin:2px 0 0">Chọn lẻ hoặc chọn cả đề từ nhiều Đề đã giao / Ngân hàng câu hỏi, sau đó thêm vào bài giảng.</p>
        </div>
        <button type="button" class="icon-btn" data-composer-close aria-label="Đóng">
          <svg class="ui-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" x2="6" y1="6" y2="18"/><line x1="6" x2="18" y1="6" y2="18"/></svg>
        </button>
      </header>
      <div class="modal__body teach-composer-body">
        <div class="teach-composer-tabs" role="tablist">
          <button type="button" class="btn btn--primary btn--sm" data-composer-tab="exams" role="tab" aria-selected="true">Đề đã giao &amp; Đề riêng của GV</button>
          <button type="button" class="btn btn--ghost btn--sm" data-composer-tab="bank" role="tab" aria-selected="false">Ngân hàng câu hỏi ONTAP</button>
          <span id="teach-composer-basket-badge" class="badge badge--ok" style="margin-left:auto">Đã chọn: 0 câu</span>
        </div>

        <div id="teach-composer-exams-pane" class="teach-composer-pane">
          <div class="teach-composer-split">
            <div class="teach-composer-sources">
              <div class="xsmall muted" style="margin-bottom:6px">Chọn từng đề bên dưới để lấy câu (có thể mở nhiều đề liên tiếp):</div>
              <div id="teach-composer-exams-list" class="teach-composer-exams-list"></div>
            </div>
            <div class="teach-composer-questions">
              <div class="teach-composer-q-bar">
                <strong id="teach-composer-active-exam-name" class="small">Chọn 1 đề bên trái</strong>
                <div style="display:flex;gap:6px">
                  <button type="button" id="btn-composer-select-all-exam" class="btn btn--ghost btn--sm">Chọn cả đề</button>
                  <button type="button" id="btn-composer-clear-exam" class="btn btn--ghost btn--sm">Bỏ chọn đề này</button>
                </div>
              </div>
              <div id="teach-composer-exam-questions" class="teach-composer-q-list"></div>
            </div>
          </div>
        </div>

        <div id="teach-composer-bank-pane" class="teach-composer-pane" hidden>
          <div class="teach-composer-bank-filters">
            <select id="teach-bank-subject" class="input" aria-label="Môn học"></select>
            <select id="teach-bank-topic" class="input" aria-label="Chuyên đề"></select>
            <select id="teach-bank-level" class="input" aria-label="Mức độ"></select>
            <select id="teach-bank-part" class="input" aria-label="Phần">
              <option value="">Tất cả Phần</option>
              <option value="1">Phần I (MCQ)</option>
              <option value="2">Phần II (Đúng/Sai)</option>
              <option value="3">Phần III (Trả lời ngắn)</option>
            </select>
            <input id="teach-bank-search" type="search" class="input" placeholder="Tìm nhanh nội dung câu..." />
          </div>
          <div id="teach-composer-bank-questions" class="teach-composer-q-list"></div>
        </div>
      </div>
      <footer class="modal__footer" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
        <button type="button" id="btn-composer-clear-basket" class="btn btn--ghost btn--sm">Xóa toàn bộ câu đã chọn</button>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn--ghost btn--sm" data-composer-close>Hủy</button>
          <button type="button" id="btn-composer-new-deck" class="btn btn--ghost btn--sm">Tạo bài giảng mới từ câu chọn</button>
          <button type="button" id="btn-composer-append-deck" class="btn btn--primary btn--sm">Thêm vào bài giảng hiện tại</button>
        </div>
      </footer>
    </div>
  `;
  document.body.appendChild(dlg);
}

async function openComposerDialog() {
  const dlg = /** @type {HTMLDialogElement|null} */ (document.getElementById('teach-composer-dialog'));
  if (!dlg) return;
  composerState.selectedEntries.clear();
  updateComposerBasketBadge();
  renderComposerExamsList();
  await initComposerBankFilters();
  if (typeof dlg.showModal === 'function') {
    if (!dlg.open) dlg.showModal();
  } else {
    dlg.setAttribute('open', '');
  }
}

function closeComposerDialog() {
  const dlg = /** @type {HTMLDialogElement|null} */ (document.getElementById('teach-composer-dialog'));
  if (!dlg) return;
  if (typeof dlg.close === 'function') dlg.close();
  else dlg.removeAttribute('open');
}

function updateComposerBasketBadge() {
  const el = document.getElementById('teach-composer-basket-badge');
  if (!el) return;
  const sources = new Set([...composerState.selectedEntries.values()].map((e) => e.sourceExamTitle || 'Ngân hàng'));
  el.textContent = `Đã chọn: ${composerState.selectedEntries.size} câu (${sources.size} nguồn)`;
}

function renderComposerExamsList() {
  const listEl = document.getElementById('teach-composer-exams-list');
  if (!listEl) return;
  const exams = deps.getTeacherAssignments() || [];
  if (!exams.length) {
    listEl.innerHTML = '<p class="small muted" style="padding:8px">Chưa có đề đã giao nào. Bạn có thể chuyển sang tab Ngân hàng câu hỏi ONTAP.</p>';
    return;
  }

  listEl.innerHTML = '';
  exams.forEach((ex) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `teach-composer-exam-btn${composerState.activeExamId === ex.id ? ' is-active' : ''}`;
    btn.innerHTML = `
      <strong>${escapeHtml(ex.title || ex.code || 'Đề thi')}</strong>
      <span class="xsmall muted">Mã ${escapeHtml(ex.code || '—')} · ${Number(ex.questionCount) || ex.questionKeys?.length || '?'} câu</span>
    `;
    btn.addEventListener('click', () => loadComposerExamQuestions(ex));
    listEl.appendChild(btn);
  });

  if (!composerState.activeExamId && exams[0]) {
    loadComposerExamQuestions(exams[0]);
  }
}

async function loadComposerExamQuestions(ex) {
  composerState.activeExamId = ex.id;
  renderComposerExamsList();
  const titleEl = document.getElementById('teach-composer-active-exam-name');
  const qListEl = document.getElementById('teach-composer-exam-questions');
  if (titleEl) titleEl.textContent = ex.title || ex.code || 'Đề thi';
  if (!qListEl) return;

  qListEl.innerHTML = '<p class="small muted" style="padding:10px">Đang tải câu hỏi của đề...</p>';
  let qs = composerState.examQuestionsCache.get(ex.id);
  if (!qs) {
    try {
      qs = await deps.loadExamQuestions(ex);
      composerState.examQuestionsCache.set(ex.id, qs || []);
    } catch {
      qs = [];
    }
  }
  renderComposerQuestionRows(qListEl, qs || [], {
    sourceExamId: ex.id,
    sourceExamTitle: ex.title || ex.code || 'Đề thi',
  });
}

function renderComposerQuestionRows(container, questions, sourceMeta) {
  if (!questions.length) {
    container.innerHTML = '<p class="small muted" style="padding:10px">Không tìm thấy câu hỏi nào.</p>';
    return;
  }
  container.innerHTML = '';
  questions.forEach((q, idx) => {
    const qKey = String(q.key || q.id || `${sourceMeta.sourceExamId}_${idx}`);
    const checked = composerState.selectedEntries.has(qKey);
    const row = document.createElement('label');
    row.className = `teach-composer-q-row${checked ? ' is-checked' : ''}`;
    const stem = String(q.question || q.prompt || q.text || '').slice(0, 180);
    const part = q.part || (q.type === 'truefalse' ? 2 : (q.type === 'short' ? 3 : 1));
    row.innerHTML = `
      <input type="checkbox" ${checked ? 'checked' : ''} />
      <div class="teach-composer-q-row__body">
        <div class="xsmall muted"><strong>Câu ${idx + 1}</strong> · Phần ${part} · <code>${escapeHtml(qKey)}</code></div>
        <div class="small math-content">${escapeHtml(stem)}</div>
      </div>
    `;
    const cb = row.querySelector('input');
    cb?.addEventListener('change', () => {
      if (cb.checked) {
        composerState.selectedEntries.set(qKey, {
          question: q,
          sourceExamId: sourceMeta.sourceExamId,
          sourceExamTitle: sourceMeta.sourceExamTitle,
        });
      } else {
        composerState.selectedEntries.delete(qKey);
      }
      row.classList.toggle('is-checked', cb.checked);
      updateComposerBasketBadge();
    });
    container.appendChild(row);
  });
  renderMathNow(container);
}

let bankFiltersInited = false;
async function initComposerBankFilters() {
  const subjSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('teach-bank-subject'));
  const topicSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('teach-bank-topic'));
  const levelSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('teach-bank-level'));
  if (!subjSel || !topicSel || !levelSel) return;

  if (!bankFiltersInited) {
    bankFiltersInited = true;
    const subjects = getState('subjects')?.length ? getState('subjects') : await loadSubjects();
    subjSel.innerHTML = subjects.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');
    const levels = getLevels();
    levelSel.innerHTML = '<option value="">Tất cả mức độ</option>' +
      levels.map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.name)}</option>`).join('');

    const refreshTopics = async () => {
      const topics = await loadTopics(subjSel.value || 'toan');
      topicSel.innerHTML = '<option value="">Tất cả chuyên đề</option>' +
        topics.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)} (${t.total})</option>`).join('');
    };

    const refreshBankPool = async () => {
      const partVal = /** @type {HTMLSelectElement|null} */ (document.getElementById('teach-bank-part'))?.value || '';
      const qEl = /** @type {HTMLInputElement|null} */ (document.getElementById('teach-bank-search'));
      const query = (qEl?.value || '').trim().toLowerCase();
      const qs = await loadQuestions(subjSel.value || 'toan', {
        topicId: topicSel.value || null,
        levelId: levelSel.value || null,
        parts: partVal ? [Number(partVal)] : [1, 2, 3],
      });
      composerState.bankPool = query
        ? qs.filter((q) => String(q.question || '').toLowerCase().includes(query))
        : qs;
      const listEl = document.getElementById('teach-composer-bank-questions');
      if (listEl) {
        renderComposerQuestionRows(listEl, composerState.bankPool.slice(0, 80), {
          sourceExamId: `bank_${subjSel.value}`,
          sourceExamTitle: `Ngân hàng ${subjSel.options[subjSel.selectedIndex]?.text || subjSel.value}`,
        });
      }
    };

    subjSel.addEventListener('change', async () => {
      await refreshTopics();
      await refreshBankPool();
    });
    topicSel.addEventListener('change', refreshBankPool);
    levelSel.addEventListener('change', refreshBankPool);
    document.getElementById('teach-bank-part')?.addEventListener('change', refreshBankPool);
    document.getElementById('teach-bank-search')?.addEventListener('input', refreshBankPool);

    await refreshTopics();
    await refreshBankPool();
  }
}

function bindComposerEvents() {
  document.querySelectorAll('[data-composer-close]').forEach((btn) => {
    btn.addEventListener('click', closeComposerDialog);
  });

  document.querySelectorAll('[data-composer-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = /** @type {HTMLElement} */ (btn).dataset.composerTab || 'exams';
      composerState.mode = mode;
      document.querySelectorAll('[data-composer-tab]').forEach((b) => {
        const active = /** @type {HTMLElement} */ (b).dataset.composerTab === mode;
        b.classList.toggle('btn--primary', active);
        b.classList.toggle('btn--ghost', !active);
        b.setAttribute('aria-selected', String(active));
      });
      const exPane = document.getElementById('teach-composer-exams-pane');
      const bkPane = document.getElementById('teach-composer-bank-pane');
      if (exPane) exPane.hidden = mode !== 'exams';
      if (bkPane) bkPane.hidden = mode !== 'bank';
    });
  });

  document.getElementById('btn-composer-select-all-exam')?.addEventListener('click', () => {
    const ex = (deps.getTeacherAssignments() || []).find((a) => a.id === composerState.activeExamId);
    const qs = composerState.examQuestionsCache.get(composerState.activeExamId) || [];
    qs.forEach((q, idx) => {
      const qKey = String(q.key || q.id || `${composerState.activeExamId}_${idx}`);
      composerState.selectedEntries.set(qKey, {
        question: q,
        sourceExamId: composerState.activeExamId,
        sourceExamTitle: ex?.title || ex?.code || 'Đề thi',
      });
    });
    updateComposerBasketBadge();
    const listEl = document.getElementById('teach-composer-exam-questions');
    if (listEl) {
      renderComposerQuestionRows(listEl, qs, {
        sourceExamId: composerState.activeExamId,
        sourceExamTitle: ex?.title || ex?.code || 'Đề thi',
      });
    }
  });

  document.getElementById('btn-composer-clear-exam')?.addEventListener('click', () => {
    const ex = (deps.getTeacherAssignments() || []).find((a) => a.id === composerState.activeExamId);
    const qs = composerState.examQuestionsCache.get(composerState.activeExamId) || [];
    qs.forEach((q, idx) => {
      const qKey = String(q.key || q.id || `${composerState.activeExamId}_${idx}`);
      composerState.selectedEntries.delete(qKey);
    });
    updateComposerBasketBadge();
    const listEl = document.getElementById('teach-composer-exam-questions');
    if (listEl) {
      renderComposerQuestionRows(listEl, qs, {
        sourceExamId: composerState.activeExamId,
        sourceExamTitle: ex?.title || ex?.code || 'Đề thi',
      });
    }
  });

  document.getElementById('btn-composer-clear-basket')?.addEventListener('click', () => {
    composerState.selectedEntries.clear();
    updateComposerBasketBadge();
    const qs = composerState.examQuestionsCache.get(composerState.activeExamId) || [];
    const ex = (deps.getTeacherAssignments() || []).find((a) => a.id === composerState.activeExamId);
    const listEl = document.getElementById('teach-composer-exam-questions');
    if (listEl && qs.length) {
      renderComposerQuestionRows(listEl, qs, {
        sourceExamId: composerState.activeExamId,
        sourceExamTitle: ex?.title || ex?.code || 'Đề thi',
      });
    }
  });

  document.getElementById('btn-composer-append-deck')?.addEventListener('click', () => {
    if (!activeDeck) return;
    const entries = [...composerState.selectedEntries.values()];
    if (!entries.length) {
      deps.toast('Hãy tích chọn ít nhất 1 câu hỏi.', 'warning');
      return;
    }
    const { slides, addedCount, skippedCount } = mergeQuestionEntriesIntoSlides(activeDeck.slides, entries, { dedupeByKey: true });
    activeDeck.slides = slides;
    if (addedCount > 0) selectedSlideIndex = activeDeck.slides.length - addedCount;
    renderSlidesList();
    renderSlideEditorAndPreview();
    scheduleDeckSave(true);
    closeComposerDialog();
    deps.toast(`Đã ghép thêm ${addedCount} câu vào bài giảng${skippedCount ? ` (bỏ qua ${skippedCount} câu trùng)` : ''}.`, 'success');
  });

  document.getElementById('btn-composer-new-deck')?.addEventListener('click', async () => {
    const entries = [...composerState.selectedEntries.values()];
    if (!entries.length) {
      deps.toast('Hãy tích chọn ít nhất 1 câu hỏi.', 'warning');
      return;
    }
    const { slides } = mergeQuestionEntriesIntoSlides([], entries, { dedupeByKey: true });
    const sources = [...new Set(entries.map((e) => e.sourceExamTitle).filter(Boolean))];
    const title = sources.length === 1
      ? `Bài giảng: ${sources[0]}`
      : `Bài giảng ghép (${entries.length} câu từ ${sources.length} nguồn)`;
    const uid = getCurrentTeacherUid();
    activeDeck = await saveTeacherDeck(uid, createDeck({ title, teacherUid: uid, slides }));
    decksList = await listTeacherDecks(uid);
    selectedSlideIndex = 0;
    renderAllWorkspace();
    closeComposerDialog();
    deps.toast(`Đã tạo bài giảng mới gồm ${slides.length} slide.`, 'success');
  });
}

/* --------------------------------------------------------------------------
   Màn hình Trình chiếu Toàn màn hình + Chế độ 1 màn hình an toàn / 2 cửa sổ
   -------------------------------------------------------------------------- */

function ensurePresenterOverlayDom() {
  if (document.getElementById('teach-presenter-overlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'teach-presenter-overlay';
  overlay.className = 'teach-presenter';
  overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Không gian trình chiếu giảng dạy');

  overlay.innerHTML = `
    <header class="teach-presenter__topbar">
      <div class="teach-presenter__nav">
        <button type="button" id="btn-pres-prev" class="btn btn--ghost btn--sm" title="Trang trước (←)" aria-label="Trang trước">◀</button>
        <select id="pres-slide-jump" class="input teach-slide-jump" aria-label="Chọn nhanh trang trình chiếu"></select>
        <button type="button" id="btn-pres-next" class="btn btn--ghost btn--sm" title="Trang sau (→)" aria-label="Trang sau">▶</button>
        <button type="button" id="btn-pres-layout-slide" class="btn btn--primary btn--sm" data-pres-layout="slide" title="Chỉ hiển thị Slide">Slide</button>
        <button type="button" id="btn-pres-layout-split" class="btn btn--ghost btn--sm" data-pres-layout="split" title="Chia đôi Đề bên trái / Bảng vô hạn hoặc GeoGebra bên phải">Chia đôi</button>
        <button type="button" id="btn-pres-layout-board" class="btn btn--ghost btn--sm" data-pres-layout="board" title="Mở rộng Bảng viết vô hạn toàn màn hình">Bảng vô hạn</button>
      </div>

      <div class="teach-presenter__reveals">
        <button type="button" id="btn-pres-hint" class="btn btn--ghost btn--sm" title="Mở / Ẩn gợi ý (Phím H)">Gợi ý</button>
        <button type="button" id="btn-pres-step-next" class="btn btn--ghost btn--sm" title="Mở từng bước giải (Phím S)">Bước (+1)</button>
        <button type="button" id="btn-pres-answer" class="btn btn--ghost btn--sm" title="Mở / Ẩn đáp án (Phím A)">Đáp án</button>
        <button type="button" id="btn-pres-reveal-reset" class="btn btn--ghost btn--sm" title="Ẩn toàn bộ gợi ý, bước giải và đáp án">Ẩn hết</button>
      </div>

      <div class="teach-presenter__screens">
        <button type="button" id="btn-pres-safe-mode" class="btn btn--primary btn--sm" aria-pressed="true" title="Ẩn hoàn toàn ghi chú và đáp án riêng của GV để chiếu an toàn trên 1 màn hình">1 màn hình an toàn</button>
        <button type="button" id="btn-pres-open-student" class="btn btn--ghost btn--sm" title="Mở màn hình trình chiếu riêng chỉ hiện nội dung công khai">Mở màn hình trình chiếu</button>
        <button type="button" id="btn-pres-remote" class="btn btn--ghost btn--sm" title="Ghép nối điện thoại điều khiển từ xa an toàn có thu hồi">Điện thoại</button>
        <button type="button" id="btn-pres-pdf" class="btn btn--ghost btn--sm" title="Xuất PDF đề, lời giải và nét viết">PDF</button>
        <span id="pres-offline-badge" class="badge">Ngoại tuyến: Chưa kiểm</span>
        <span id="pres-student-status" class="badge">Chưa mở màn chiếu</span>
        <button type="button" id="btn-pres-font-dec" class="btn btn--ghost btn--sm" aria-label="Giảm cỡ chữ">A-</button>
        <button type="button" id="btn-pres-font-inc" class="btn btn--ghost btn--sm" aria-label="Tăng cỡ chữ">A+</button>
        <button type="button" id="btn-pres-fullscreen" class="btn btn--ghost btn--sm" title="Toàn màn hình">Toàn màn hình</button>
        <button type="button" id="btn-pres-exit" class="btn btn--ghost btn--sm btn--danger">Thoát</button>
      </div>
    </header>

    <div class="teach-presenter__main">
      <div id="pres-split-shell" class="teach-split-shell" data-layout="slide">
        <section id="pres-left-pane" class="teach-left-pane">
          <div id="pres-stage-viewport" class="teach-stage-viewport">
            <div id="pres-stage-frame" class="teach-stage-frame">
              <div id="pres-stage-content" class="teach-stage-content"></div>
              <div class="teach-scratchpad-layer" data-bg="grid" hidden></div>
              <canvas id="pres-ink-canvas" class="teach-ink-canvas" aria-label="Bảng vẽ giảng bài"></canvas>
              <div id="pres-curtain" class="teach-curtain" data-mode="off" hidden>
                <div class="teach-curtain__label">Màn che giảng dạy · Kéo thanh viền để mở dần</div>
                <div id="pres-curtain-handle" class="teach-curtain__handle" role="slider" aria-label="Kéo để che hoặc mở màn" tabindex="0"></div>
              </div>
              <div class="teach-timer-badge" hidden aria-live="polite">
                <span class="teach-timer-badge__clock">00:00</span>
              </div>
              <div class="teach-picker-overlay" hidden aria-live="polite">
                <div class="teach-picker-card">
                  <div class="teach-picker-card__sub">Học sinh được chọn</div>
                  <div class="teach-picker-card__name">...</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <div id="pres-split-divider" class="teach-split-divider" role="separator" aria-orientation="vertical" aria-label="Kéo chỉnh tỉ lệ đề và bảng" tabindex="0" hidden></div>

        <section id="pres-right-pane" class="teach-right-pane" hidden>
          <div class="teach-right-pane__head">
            <div class="teach-right-pane__tabs">
              <button type="button" id="btn-right-tab-board" class="btn btn--primary btn--sm">Bảng viết vô hạn</button>
              <button type="button" id="btn-right-tab-ggb" class="btn btn--ghost btn--sm">GeoGebra cạnh đề</button>
              <button type="button" id="btn-right-ggb-lib" class="btn btn--ghost btn--sm">+ Kho mô hình thật</button>
            </div>
            <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap">
              <button type="button" id="btn-board-cam-reset" class="btn btn--ghost btn--sm" title="Đưa bảng vô hạn về tâm 100%">Về tâm bảng</button>
              <span id="pres-board-cam-badge" class="badge">100%</span>
            </div>
          </div>

          <div id="pres-inf-board-wrap" class="teach-inf-board-wrap">
            <div class="teach-board-hud" aria-label="Nhanh nền bảng và dụng cụ">
              <button type="button" class="teach-tool-btn" data-quick-bg="dark" title="Nền đen">Đen</button>
              <button type="button" class="teach-tool-btn" data-quick-bg="green" title="Bảng xanh">Xanh</button>
              <button type="button" class="teach-tool-btn" data-quick-bg="white" title="Nền trắng">Trắng</button>
              <button type="button" class="teach-tool-btn is-active" data-quick-bg="grid" title="Nền ô ly">Ô ly</button>
              <button type="button" class="teach-tool-btn" data-quick-inst="ruler" title="Bật/tắt Thước kẻ">Thước</button>
              <button type="button" class="teach-tool-btn" data-quick-inst="compass" title="Bật/tắt Compa">Compa</button>
              <button type="button" class="teach-tool-btn" data-quick-inst="protractor" title="Bật/tắt Thước đo góc">Đo góc</button>
            </div>
            <canvas id="pres-inf-canvas" class="teach-inf-canvas" aria-label="Bảng viết vô hạn theo câu"></canvas>
          </div>

          <div id="pres-ggb-dock" class="teach-ggb-dock" hidden>
            <div class="teach-ggb-dock__bar">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0">
                <span id="dock-ggb-mode-badge" class="badge badge--info">GeoGebra 2D</span>
                <strong id="dock-ggb-title" class="small" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:220px">Mô hình GeoGebra</strong>
                <span id="dock-ggb-sync-badge" class="badge badge--ok">Tự đồng bộ</span>
              </div>
              <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">
                <button type="button" id="btn-dock-ggb-annot" class="btn btn--ghost btn--sm" aria-pressed="false" title="Bật/tắt lớp viết chú thích ngay trên hình GeoGebra">Viết chú thích</button>
                <button type="button" id="btn-dock-ggb-annot-clear" class="btn btn--ghost btn--sm" title="Xóa nét chú thích trên hình này">Xóa chú thích</button>
                <button type="button" id="btn-dock-ggb-maximize" class="btn btn--ghost btn--sm" aria-pressed="false" title="Phóng to toàn màn hình / Thu về cạnh đề mà KHÔNG tải lại hay mất hình">Phóng to</button>
                <button type="button" id="btn-dock-ggb-save" class="btn btn--primary btn--sm" title="Lưu trạng thái hình dựng vào trang hiện tại">Lưu hình</button>
                <button type="button" id="btn-dock-ggb-close" class="btn btn--ghost btn--sm btn--danger" title="Đóng hình GeoGebra đang mở">Đóng</button>
              </div>
            </div>
            <div id="pres-ggb-fig-tabs" class="teach-ggb-dock__figtabs"></div>
            <div id="pres-ggb-step-bar" class="teach-ggb-dock__stepbar"></div>
            <div id="pres-ggb-dock-stage" class="teach-ggb-dock__stage">
              <iframe id="pres-ggb-dock-iframe" class="teach-ggb-dock__iframe" title="GeoGebra tương tác cạnh đề" allowfullscreen></iframe>
              <canvas id="pres-ggb-annot-canvas" class="teach-ggb-annot-canvas" aria-label="Lớp viết chú thích trên GeoGebra"></canvas>
            </div>
          </div>
        </section>
      </div>

      <!-- Bảng điều khiển riêng của GV: TỰ ĐỘNG ẨN & XÓA NỘI DUNG khi bật chế độ 1 màn hình an toàn -->
      <aside id="teach-presenter-console" class="teach-console" hidden aria-label="Ghi chú và đáp án riêng của Giáo viên">
        <div class="teach-console__head">
          <strong>Màn GV riêng (Không gửi sang HS)</strong>
          <span class="badge badge--warn">Riêng tư</span>
        </div>
        <div id="teach-console-body" class="teach-console__body"></div>
      </aside>
    </div>

    <!-- Thanh công cụ nổi thông minh: kéo di chuyển, thu gọn, tự ẩn -->
    <div id="teach-float-bar" class="teach-float-bar" role="toolbar" aria-label="Công cụ giảng dạy thông minh">
      <div class="teach-float-bar__head">
        <button type="button" id="btn-float-drag" class="teach-float-bar__grip" title="Kéo di chuyển thanh công cụ" aria-label="Kéo thanh công cụ">⋮⋮</button>
        <button type="button" id="btn-float-autohide" class="btn btn--ghost btn--sm" aria-pressed="false" title="Tự ẩn thanh công cụ khi không thao tác hoặc đang viết">Tự ẩn</button>
        <button type="button" id="btn-float-collapse" class="btn btn--ghost btn--sm teach-float-bar__toggle" aria-expanded="true" title="Thu gọn / Mở thanh công cụ">Thu gọn</button>
      </div>

      <div id="teach-float-tools" class="teach-float-bar__tools">
        <button type="button" class="teach-tool-btn is-active" data-teach-tool="pointer" title="Con trỏ / Tương tác">Con trỏ</button>
        <button type="button" class="teach-tool-btn" data-teach-tool="pan" title="Kéo di chuyển bảng vô hạn">Kéo bảng</button>
        <button type="button" class="teach-tool-btn" data-teach-tool="pen" title="Bút viết (hỗ trợ bắt mép thước kẻ)">Bút</button>
        <button type="button" class="teach-tool-btn" data-teach-tool="highlighter" title="Bút dạ quang">Highlight</button>
        <button type="button" class="teach-tool-btn" data-teach-tool="laser" title="Tia laser chỉ điểm (tự tắt, không lưu nét)">Laser</button>
        <button type="button" class="teach-tool-btn" data-teach-tool="eraser" title="Tẩy từng nét">Tẩy</button>
        <button type="button" class="teach-tool-btn" data-teach-tool="shape" title="Vẽ hình học">Hình học</button>
        <button type="button" id="btn-tool-instruments" class="teach-tool-btn" title="Thước kẻ, Compa, Thước đo góc">Dụng cụ</button>
        <button type="button" id="btn-tool-boardbg" class="teach-tool-btn" title="Đổi nền bảng Đen / Xanh / Trắng / Ô ly">Nền bảng</button>
        <button type="button" id="btn-tool-undo" class="teach-tool-btn" title="Hoàn tác (Ctrl+Z)">Undo</button>
        <button type="button" id="btn-tool-redo" class="teach-tool-btn" title="Làm lại (Ctrl+Y)">Redo</button>
        <button type="button" id="btn-tool-clear-ink" class="teach-tool-btn" title="Xóa toàn bộ nét trên bảng đang chọn">Xóa nét</button>
        <button type="button" id="btn-tool-scratchpad" class="teach-tool-btn" aria-pressed="false" title="Bật / Tắt bảng nháp nhanh trên slide">Bảng nháp</button>
        <button type="button" id="btn-tool-geogebra" class="teach-tool-btn" title="Mở GeoGebra cạnh đề, nhiều hình và Kho mô hình thật">GeoGebra</button>
        <button type="button" id="btn-tool-zoom-out" class="teach-tool-btn" title="Thu nhỏ">−</button>
        <button type="button" id="btn-tool-zoom-reset" class="teach-tool-btn" title="Đặt lại thu phóng 100%">100%</button>
        <button type="button" id="btn-tool-zoom-in" class="teach-tool-btn" title="Phóng to">+</button>
        <button type="button" id="btn-tool-pan" class="teach-tool-btn" aria-pressed="false" title="Kéo vùng slide khi phóng to">Kéo slide</button>
        <button type="button" id="btn-tool-curtain" class="teach-tool-btn" title="Che / Mở màn hình">Che/Mở</button>
        <button type="button" id="btn-tool-timer" class="teach-tool-btn" title="Đồng hồ đếm ngược">Timer</button>
        <button type="button" id="btn-tool-picker" class="teach-tool-btn" title="Gọi học sinh ngẫu nhiên">Gọi tên</button>
      </div>

      <!-- Khung tùy chọn bật mở theo từng công cụ -->
      <div id="teach-float-popover" class="teach-float-popover" hidden></div>
    </div>
  `;
  document.body.appendChild(overlay);
}

function getActiveInteractiveBoard() {
  if (session.ggbAnnotating && session.liveGeoGebra.active && ggbAnnotBoard) return ggbAnnotBoard;
  if (session.layoutMode !== 'slide' && session.rightPaneMode === 'board' && infBoard) return infBoard;
  return board;
}

function getActiveBoardTargetName() {
  if (session.ggbAnnotating && session.liveGeoGebra.active) return 'ggb';
  if (session.layoutMode !== 'slide' && session.rightPaneMode === 'board') return 'board';
  return 'slide';
}

function countTotalDeckStrokes(deck) {
  if (!deck || !Array.isArray(deck.slides)) return 0;
  return deck.slides.reduce((acc, s) => (
    acc + (s.strokes?.length || 0) + (s.boardStrokes?.length || 0) + (s.scratchpadStrokes?.length || 0)
  ), 0);
}

function persistActiveRecoveryAndHistory() {
  if (!activeDeck) return;
  const uid = getCurrentTeacherUid();
  savePresenterRecoveryState(uid, {
    deckId: activeDeck.id,
    deckTitle: activeDeck.title,
    slideIndex: session.slideIndex,
    totalSlides: activeDeck.slides.length,
    presenterOpen,
    layoutMode: session.layoutMode,
    splitRatio: session.splitRatio,
    rightPaneMode: session.rightPaneMode,
    boardBg: session.boardBg,
    revealHint: session.revealHint,
    revealedSteps: session.revealedSteps,
    revealAnswer: session.revealAnswer,
    activeGgbIndex: getPresentingSlide()?.activeGgbIndex || 0,
    classId: activeClassId,
    className: activeClassName,
  }).catch(() => {});

  if (activeHistorySessionId) {
    saveTeachingClassSession(uid, {
      id: activeHistorySessionId,
      classId: activeClassId,
      className: activeClassName,
      deckId: activeDeck.id,
      deckTitle: activeDeck.title,
      lastSlideIndex: session.slideIndex,
      totalSlides: activeDeck.slides.length,
      strokesCount: countTotalDeckStrokes(activeDeck),
      startedAt: activeHistoryStartedAt || Date.now(),
    }).catch(() => {});
  }
}

function resetToolbarIdleHide() {
  const bar = document.getElementById('teach-float-bar');
  if (!bar) return;
  bar.classList.remove('is-auto-hidden');
  if (toolbarIdleTimer) {
    clearTimeout(toolbarIdleTimer);
    toolbarIdleTimer = null;
  }
  if (toolbarAutoHide && presenterOpen && !activePopover) {
    toolbarIdleTimer = setTimeout(() => {
      if (toolbarAutoHide && presenterOpen && !activePopover) {
        bar.classList.add('is-auto-hidden');
      }
    }, 2600);
  }
}

function applyPresenterLayoutUI({ broadcast = true } = {}) {
  const shell = document.getElementById('pres-split-shell');
  const leftPane = document.getElementById('pres-left-pane');
  const divider = document.getElementById('pres-split-divider');
  const rightPane = document.getElementById('pres-right-pane');
  const infWrap = document.getElementById('pres-inf-board-wrap');
  const ggbDock = document.getElementById('pres-ggb-dock');
  const tabBoard = document.getElementById('btn-right-tab-board');
  const tabGgb = document.getElementById('btn-right-tab-ggb');
  const maxBtn = document.getElementById('btn-dock-ggb-maximize');
  if (!shell || !leftPane || !rightPane || !infWrap || !ggbDock) return;

  const mode = session.layoutMode;
  const ggbActive = Boolean(session.liveGeoGebra.active);
  const ggbMax = ggbActive && (session.ggbMaximized || mode === 'slide');
  const showGgbInRight = session.rightPaneMode === 'geogebra' && ggbActive;

  shell.dataset.layout = mode;
  shell.style.setProperty('--teach-split-pct', `${Math.round(session.splitRatio * 100)}%`);

  leftPane.hidden = mode === 'board';
  if (divider) divider.hidden = mode !== 'split';
  rightPane.hidden = mode === 'slide' && !ggbMax;
  infWrap.hidden = showGgbInRight || (mode === 'slide' && ggbMax);
  ggbDock.hidden = !ggbActive || (mode !== 'slide' && !showGgbInRight && !ggbMax);
  ggbDock.classList.toggle('is-maximized', ggbMax);

  document.querySelectorAll('[data-pres-layout]').forEach((b) => {
    const active = /** @type {HTMLElement} */ (b).dataset.presLayout === mode;
    b.classList.toggle('btn--primary', active);
    b.classList.toggle('btn--ghost', !active);
  });

  if (tabBoard) {
    tabBoard.classList.toggle('btn--primary', !showGgbInRight);
    tabBoard.classList.toggle('btn--ghost', showGgbInRight);
  }
  if (tabGgb) {
    tabGgb.classList.toggle('btn--primary', showGgbInRight);
    tabGgb.classList.toggle('btn--ghost', !showGgbInRight);
  }
  if (maxBtn) {
    maxBtn.textContent = ggbMax ? 'Thu về cạnh đề' : 'Phóng to';
    maxBtn.setAttribute('aria-pressed', String(ggbMax));
  }

  const vp = document.getElementById('pres-stage-viewport');
  const frame = document.getElementById('pres-stage-frame');
  if (vp && frame && !leftPane.hidden) {
    fitStageFrame(vp, frame, { zoom: session.zoom, panX: session.panX, panY: session.panY });
  }
  if (!infWrap.hidden) {
    requestAnimationFrame(() => infBoard?.resize());
  }
  if (!ggbDock.hidden) {
    requestAnimationFrame(() => ggbAnnotBoard?.resize());
  }
  syncQuickBoardHudUI();
  if (broadcast) broadcastToStudent(false);
  persistActiveRecoveryAndHistory();
}

function syncQuickBoardHudUI() {
  document.querySelectorAll('[data-quick-bg]').forEach((b) => {
    b.classList.toggle('is-active', /** @type {HTMLElement} */ (b).dataset.quickBg === session.boardBg);
  });
  document.querySelectorAll('[data-quick-inst]').forEach((b) => {
    const k = /** @type {HTMLElement} */ (b).dataset.quickInst || '';
    b.classList.toggle('is-active', Boolean(session.instruments?.[k]?.visible));
  });
  const camBadge = document.getElementById('pres-board-cam-badge');
  if (camBadge) {
    camBadge.textContent = `${Math.round((session.boardCamera?.zoom || 1) * 100)}%`;
  }
}

async function openPresenter(startIndex = 0, { restoreState = null } = {}) {
  if (!activeDeck || !activeDeck.slides.length) {
    deps.toast('Bài giảng chưa có trang nào để trình chiếu.', 'warning');
    return;
  }

  presenterOpen = true;
  safeSingleScreen = true;
  activeHistorySessionId = makeLocalId('tsess');
  activeHistoryStartedAt = Date.now();
  session.slideIndex = Math.max(0, Math.min(activeDeck.slides.length - 1, startIndex));
  resetSlideRevealState();
  session.zoom = 1;
  session.panX = 0;
  session.panY = 0;
  session.scratchpad.active = false;
  session.curtain.mode = 'off';
  session.layoutMode = restoreState?.layoutMode || 'slide';
  session.splitRatio = restoreState?.splitRatio || 0.48;
  session.rightPaneMode = restoreState?.rightPaneMode || 'board';
  session.ggbMaximized = false;
  session.ggbAnnotating = false;
  if (restoreState) {
    session.revealHint = Boolean(restoreState.revealHint);
    session.revealedSteps = Number(restoreState.revealedSteps) || 0;
    session.revealAnswer = Boolean(restoreState.revealAnswer);
  }
  activePopover = '';

  const overlay = document.getElementById('teach-presenter-overlay');
  if (overlay) overlay.hidden = false;
  document.body.classList.add('is-locked');

  const canvas = /** @type {HTMLCanvasElement|null} */ (document.getElementById('pres-ink-canvas'));
  const infCanvasEl = /** @type {HTMLCanvasElement|null} */ (document.getElementById('pres-inf-canvas'));
  const ggbAnnotCanvasEl = /** @type {HTMLCanvasElement|null} */ (document.getElementById('pres-ggb-annot-canvas'));
  const viewport = document.getElementById('pres-stage-viewport');
  const frame = document.getElementById('pres-stage-frame');

  if (canvas && !board) {
    board = createTeachingBoard(canvas, {
      infinite: false,
      onChange: (nextStrokes) => {
        const slide = getPresentingSlide();
        if (!slide) return;
        if (session.scratchpad.active) slide.scratchpadStrokes = nextStrokes;
        else slide.strokes = nextStrokes;
        syncUndoRedoButtons();
        scheduleDeckSave();
        persistActiveRecoveryAndHistory();
        broadcastToStudent();
      },
      onLiveStroke: (liveStroke) => {
        session.liveStroke = liveStroke;
        syncChannel?.sendLiveStroke(liveStroke, { scratchpadActive: session.scratchpad.active, target: 'slide' });
      },
      onLiveLaser: (pts) => {
        syncChannel?.sendLiveLaser(pts, 'slide');
      },
      onInstrumentsChange: (inst) => {
        session.instruments = inst;
        syncQuickBoardHudUI();
        syncChannel?.sendLiveInstruments(inst, 'slide');
      },
      onWritingActivity: (writing) => {
        if (writing && toolbarAutoHide) {
          document.getElementById('teach-float-bar')?.classList.add('is-auto-hidden');
        } else {
          resetToolbarIdleHide();
        }
      },
    });
  }

  if (infCanvasEl && !infBoard) {
    infBoard = createTeachingBoard(infCanvasEl, {
      infinite: true,
      bg: session.boardBg,
      onChange: (nextStrokes) => {
        const slide = getPresentingSlide();
        if (!slide) return;
        slide.boardStrokes = nextStrokes;
        syncUndoRedoButtons();
        scheduleDeckSave();
        persistActiveRecoveryAndHistory();
        broadcastToStudent();
      },
      onLiveStroke: (liveStroke) => {
        syncChannel?.sendLiveStroke(liveStroke, { target: 'board' });
      },
      onLiveLaser: (pts) => {
        syncChannel?.sendLiveLaser(pts, 'board');
      },
      onCameraChange: (cam) => {
        const slide = getPresentingSlide();
        session.boardCamera = cam;
        if (slide) slide.boardCamera = normalizeBoardCamera(cam);
        syncQuickBoardHudUI();
        syncChannel?.sendLiveBoardCamera(cam);
        scheduleDeckSave();
      },
      onInstrumentsChange: (inst) => {
        session.instruments = inst;
        syncQuickBoardHudUI();
        syncChannel?.sendLiveInstruments(inst, 'board');
      },
      onWritingActivity: (writing) => {
        if (writing && toolbarAutoHide) {
          document.getElementById('teach-float-bar')?.classList.add('is-auto-hidden');
        } else {
          resetToolbarIdleHide();
        }
      },
    });
  }

  if (ggbAnnotCanvasEl && !ggbAnnotBoard) {
    ggbAnnotBoard = createTeachingBoard(ggbAnnotCanvasEl, {
      infinite: false,
      onChange: (nextStrokes) => {
        const fig = getCurrentSlideActiveFigure();
        session.ggbAnnotations = nextStrokes;
        if (fig) fig.annotations = nextStrokes;
        syncUndoRedoButtons();
        scheduleDeckSave();
        broadcastToStudent();
      },
      onLiveStroke: (liveStroke) => {
        syncChannel?.sendLiveStroke(liveStroke, { target: 'ggb' });
      },
      onLiveLaser: (pts) => {
        syncChannel?.sendLiveLaser(pts, 'ggb');
      },
    });
    ggbAnnotBoard.setTool('pointer');
  }

  if (viewport && frame && !stageResizeObserver && typeof ResizeObserver !== 'undefined') {
    stageResizeObserver = new ResizeObserver(() => {
      if (!presenterOpen) return;
      fitStageFrame(viewport, frame, { zoom: session.zoom, panX: session.panX, panY: session.panY });
      board?.resize();
      infBoard?.resize();
      ggbAnnotBoard?.resize();
    });
    stageResizeObserver.observe(viewport);
    const infWrapEl = document.getElementById('pres-inf-board-wrap');
    if (infWrapEl) stageResizeObserver.observe(infWrapEl);
    const ggbStageEl = document.getElementById('pres-ggb-dock-stage');
    if (ggbStageEl) stageResizeObserver.observe(ggbStageEl);
  }

  if (!syncChannel) {
    const chId = `${activeDeck.id}_${Date.now().toString(36).slice(-4)}`;
    syncChannel = createTeacherSyncChannel(chId, (msg) => {
      if (msg.type === 'STUDENT_READY' || msg.type === 'STUDENT_PING') {
        studentConnected = true;
        updateStudentStatusBadge();
        broadcastToStudent(true);
      } else if (msg.type === 'STUDENT_CLOSED') {
        studentConnected = false;
        updateStudentStatusBadge();
      }
    });
  }

  syncSafeModeUI();
  renderOfflinePanel(activeOfflineReport);
  await renderPresentingSlide({ reloadBoard: true });
  applyPresenterLayoutUI({ broadcast: true });
  if (restoreState?.rightPaneMode === 'geogebra') {
    openDockGeoGebraForSlide(session.slideIndex, { maximize: false });
  }
}

async function closePresenter() {
  if (ggbStudioState.open) closeGeoGebraStudio({ silentBroadcast: true });
  closeDockGeoGebra({ silentBroadcast: true });
  closeGeoGebraModal();
  if (remoteHost) {
    await remoteHost.revokeAll().catch(() => {});
    remoteHost = null;
    remoteHostInfo = null;
  }
  clearLiveGeoGebraState();
  persistActiveRecoveryAndHistory();
  presenterOpen = false;
  if (toolbarIdleTimer) {
    clearTimeout(toolbarIdleTimer);
    toolbarIdleTimer = null;
  }
  stopTimerInterval();
  if (pickerSpinTimer) {
    clearInterval(pickerSpinTimer);
    pickerSpinTimer = null;
  }
  activePopover = '';
  renderToolPopover();

  if (document.fullscreenElement) {
    try { await document.exitFullscreen(); } catch { /* ignore */ }
  }

  const overlay = document.getElementById('teach-presenter-overlay');
  if (overlay) overlay.hidden = true;
  document.body.classList.remove('is-locked');

  if (studentWindowRef && !studentWindowRef.closed) {
    try { studentWindowRef.close(); } catch { /* ignore */ }
  }
  studentWindowRef = null;
  studentConnected = false;
  syncChannel?.destroy();
  syncChannel = null;

  scheduleDeckSave(true);
  renderSlidesList();
  renderSlideEditorAndPreview();
  refreshTeachingHistoryList().catch(() => {});
  refreshRecoveryBanner().catch(() => {});
}

function clearLiveGeoGebraState() {
  session.liveGeoGebra = {
    active: false,
    sessionId: '',
    kind: '',
    app: 'classic',
    title: '',
    file: '',
    base64: '',
    commands: [],
    xml: '',
    viewerUrl: '',
    updatedAt: 0,
  };
  session.ggbMaximized = false;
  session.ggbAnnotating = false;
  session.ggbAnnotations = [];
}

function resetSlideRevealState() {
  session.revealHint = false;
  session.revealedSteps = 0;
  session.revealAnswer = false;
  session.liveStroke = null;
  clearLiveGeoGebraState();
}

function syncSafeModeUI() {
  const safeBtn = document.getElementById('btn-pres-safe-mode');
  const consoleEl = document.getElementById('teach-presenter-console');
  const consoleBody = document.getElementById('teach-console-body');

  if (safeBtn) {
    safeBtn.setAttribute('aria-pressed', String(safeSingleScreen));
    safeBtn.classList.toggle('btn--primary', safeSingleScreen);
    safeBtn.classList.toggle('btn--ghost', !safeSingleScreen);
    safeBtn.textContent = safeSingleScreen ? '1 màn hình an toàn: BẬT' : 'Chế độ 2 màn hình (GV)';
  }

  if (consoleEl) {
    consoleEl.hidden = safeSingleScreen;
    if (safeSingleScreen && consoleBody) {
      // Xóa sạch DOM nhạy cảm khi ở chế độ 1 màn hình an toàn
      consoleBody.replaceChildren();
    }
  }
  updateStudentStatusBadge();
  const vp = document.getElementById('pres-stage-viewport');
  const frame = document.getElementById('pres-stage-frame');
  if (vp && frame) fitStageFrame(vp, frame, { zoom: session.zoom, panX: session.panX, panY: session.panY });
}

function updateStudentStatusBadge() {
  const badge = document.getElementById('pres-student-status');
  const alive = studentConnected && (!studentWindowRef || !studentWindowRef.closed);
  if (badge) {
    badge.textContent = alive ? 'Màn chiếu: Đã nối' : 'Chưa mở màn chiếu';
    badge.className = `badge ${alive ? 'badge--ok' : ''}`;
  }
  updateStudioLiveBadge();
}

function updateStudioLiveBadge() {
  const liveBadge = document.getElementById('ggb-studio-live-badge');
  if (!liveBadge) return;
  if (ggbStudioState.source !== 'presenter') {
    liveBadge.hidden = true;
    return;
  }
  const alive = studentConnected && (!studentWindowRef || !studentWindowRef.closed);
  liveBadge.hidden = false;
  liveBadge.textContent = alive ? 'Tự đồng bộ màn chiếu' : 'Chiếu 1 màn hình an toàn';
  liveBadge.className = `badge ${alive ? 'badge--ok' : 'badge--info'}`;
}

async function resolveCurrentSlideMedia() {
  const slide = getPresentingSlide();
  if (!slide) {
    session.resolvedImageUrl = '';
    session.resolvedVideoUrl = '';
    return;
  }
  const uid = getCurrentTeacherUid();
  session.resolvedImageUrl = slide.imageBlobKey
    ? (await resolveLocalMediaUrl(uid, slide.imageBlobKey)) || slide.image || ''
    : (slide.image || '');
  session.resolvedVideoUrl = slide.videoBlobKey
    ? (await resolveLocalMediaUrl(uid, slide.videoBlobKey)) || slide.videoUrl || ''
    : (slide.videoUrl || '');
}

function getCurrentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function buildCurrentPublicPayload() {
  return buildStudentPayload(activeDeck, {
    ...session,
    theme: getCurrentTheme(),
  });
}

function broadcastToStudent(immediatePersist = false) {
  if (!syncChannel || !activeDeck) return;
  const payload = buildCurrentPublicPayload();
  syncChannel.send(payload, { immediatePersist });
}

async function renderPresentingSlide({ reloadBoard = true } = {}) {
  if (!presenterOpen || !activeDeck) return;
  await resolveCurrentSlideMedia();

  const slide = getPresentingSlide();
  const payload = buildCurrentPublicPayload();

  const contentEl = document.getElementById('pres-stage-content');
  const vp = document.getElementById('pres-stage-viewport');
  const frame = document.getElementById('pres-stage-frame');

  renderPublicSlideContent(contentEl, payload.slide, {
    deckTitle: payload.deckTitle,
    slideIndex: payload.slideIndex,
    totalSlides: payload.totalSlides,
    fontScale: payload.fontScale,
    syncGeoGebra: true,
    onOpenGeoGebra: (ggbOrUrl) => openSlideGeoGebraFromTarget('presenter', session.slideIndex, ggbOrUrl),
    onInlineGeoGebraDelta: (delta) => {
      if (!presenterOpen || !syncChannel) return;
      syncChannel.sendLiveGeoGebraDelta({
        sessionId: '',
        target: 'inline',
        op: delta.op,
        updates: delta.updates,
        xml: delta.xml,
        sentAt: delta.ts || Date.now(),
      });
    },
  });

  syncStageOverlays(frame, payload);
  fitStageFrame(vp, frame, { zoom: session.zoom, panX: session.panX, panY: session.panY });

  if (board && reloadBoard) {
    const layerStrokes = session.scratchpad.active
      ? (slide?.scratchpadStrokes || [])
      : (slide?.strokes || []);
    board.loadStrokes(layerStrokes, { resetHistory: true });
    board.resize();
  }
  if (infBoard && reloadBoard && slide) {
    session.boardBg = slide.boardBg || 'grid';
    session.boardCamera = normalizeBoardCamera(slide.boardCamera);
    infBoard.setBackground(session.boardBg);
    infBoard.setCamera(session.boardCamera);
    infBoard.loadStrokes(slide.boardStrokes || [], { resetHistory: true });
    infBoard.resize();
    syncQuickBoardHudUI();
  }

  syncPresenterHeaderControls(slide);
  renderTeacherPrivateConsole(slide);
  syncUndoRedoButtons();
  broadcastToStudent();
  persistActiveRecoveryAndHistory();
  remoteHost?.pushStateNow();
}

function syncPresenterHeaderControls(slide) {
  const jumpSel = /** @type {HTMLSelectElement|null} */ (document.getElementById('pres-slide-jump'));
  if (jumpSel && activeDeck) {
    jumpSel.innerHTML = activeDeck.slides
      .map((s, i) => `<option value="${i}" ${i === session.slideIndex ? 'selected' : ''}>${i + 1}/${activeDeck.slides.length} · ${escapeHtml((s.title || `Trang ${i + 1}`).slice(0, 28))}</option>`)
      .join('');
  }

  const prevBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-pres-prev'));
  const nextBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-pres-next'));
  if (prevBtn) prevBtn.disabled = session.slideIndex <= 0;
  if (nextBtn) nextBtn.disabled = !activeDeck || session.slideIndex >= activeDeck.slides.length - 1;

  const hintBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-pres-hint'));
  if (hintBtn) {
    const hasHint = Boolean(slide?.hint);
    hintBtn.disabled = !hasHint;
    hintBtn.classList.toggle('btn--primary', session.revealHint);
    hintBtn.classList.toggle('btn--ghost', !session.revealHint);
    hintBtn.textContent = session.revealHint ? 'Gợi ý: Đang mở' : 'Gợi ý';
  }

  const stepBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-pres-step-next'));
  if (stepBtn) {
    const total = Array.isArray(slide?.steps) ? slide.steps.length : 0;
    stepBtn.disabled = total === 0;
    stepBtn.classList.toggle('btn--primary', session.revealedSteps > 0);
    stepBtn.classList.toggle('btn--ghost', session.revealedSteps === 0);
    stepBtn.textContent = total > 0 ? `Bước (${session.revealedSteps}/${total})` : 'Bước (0)';
  }

  const ansBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-pres-answer'));
  if (ansBtn) {
    const isQ = slide?.kind === 'question';
    ansBtn.disabled = !isQ;
    ansBtn.classList.toggle('btn--primary', session.revealAnswer);
    ansBtn.classList.toggle('btn--ghost', !session.revealAnswer);
    ansBtn.textContent = session.revealAnswer ? 'Đáp án: Đang mở' : 'Đáp án';
  }

  const zoomResetBtn = document.getElementById('btn-tool-zoom-reset');
  if (zoomResetBtn) zoomResetBtn.textContent = `${Math.round(session.zoom * 100)}%`;

  const scratchBtn = document.getElementById('btn-tool-scratchpad');
  if (scratchBtn) {
    scratchBtn.classList.toggle('is-active', session.scratchpad.active);
    scratchBtn.setAttribute('aria-pressed', String(session.scratchpad.active));
  }
}

function renderTeacherPrivateConsole(slide) {
  const consoleBody = document.getElementById('teach-console-body');
  if (!consoleBody || safeSingleScreen) return;
  if (!slide) {
    consoleBody.innerHTML = '';
    return;
  }

  const nextSlide = activeDeck?.slides?.[session.slideIndex + 1] || null;
  const allSteps = Array.isArray(slide.steps) ? slide.steps : [];

  consoleBody.innerHTML = `
    <div class="teach-console-card">
      <div class="xsmall muted">Đáp án chuẩn (chỉ GV thấy)</div>
      <div class="teach-console-answer">${escapeHtml(formatAnswerSummaryForTeacher(slide))}</div>
    </div>

    <div class="teach-console-card">
      <label class="xsmall muted" for="pres-live-teacher-note">Ghi chú riêng của GV</label>
      <textarea id="pres-live-teacher-note" class="input" rows="3" placeholder="Ghi chú nhắc ý giảng, lỗi học sinh hay mắc...">${escapeHtml(slide.teacherNote || '')}</textarea>
    </div>

    <div class="teach-console-card">
      <div class="xsmall muted">Các bước giải (${session.revealedSteps}/${allSteps.length} đã mở cho HS)</div>
      ${allSteps.length
        ? `<ol class="teach-console-steps">${allSteps.map((st, i) => `<li class="${i < session.revealedSteps ? 'is-shown' : 'is-hidden'} math-content">${escapeHtml(st)}</li>`).join('')}</ol>`
        : '<p class="xsmall muted" style="margin:4px 0 0">Trang này chưa có bước giải.</p>'
      }
    </div>

    ${nextSlide ? `
      <div class="teach-console-card">
        <div class="xsmall muted">Trang kế tiếp (${session.slideIndex + 2}/${activeDeck.slides.length})</div>
        <strong class="small">${escapeHtml(nextSlide.title || `Trang ${session.slideIndex + 2}`)}</strong>
        <p class="xsmall muted" style="margin:4px 0 0">${escapeHtml((nextSlide.stem || nextSlide.body || '').slice(0, 110))}</p>
      </div>
    ` : ''}
  `;

  renderMathNow(consoleBody);
  document.getElementById('pres-live-teacher-note')?.addEventListener('input', (e) => {
    slide.teacherNote = /** @type {HTMLTextAreaElement} */ (e.target).value;
    scheduleDeckSave();
  });
}

function syncUndoRedoButtons() {
  const active = getActiveInteractiveBoard();
  const undoBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-tool-undo'));
  const redoBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-tool-redo'));
  if (undoBtn) undoBtn.disabled = !active?.canUndo();
  if (redoBtn) redoBtn.disabled = !active?.canRedo();
}

function setActiveTool(toolName) {
  panMode = false;
  const panBtn = document.getElementById('btn-tool-pan');
  if (panBtn) {
    panBtn.classList.remove('is-active');
    panBtn.setAttribute('aria-pressed', 'false');
  }
  board?.setTool(toolName);
  infBoard?.setTool(toolName);
  if (session.ggbAnnotating) {
    ggbAnnotBoard?.setTool(toolName === 'pointer' ? 'pen' : toolName);
  }
  document.querySelectorAll('[data-teach-tool]').forEach((btn) => {
    btn.classList.toggle('is-active', /** @type {HTMLElement} */ (btn).dataset.teachTool === toolName);
  });
  if (toolName === 'pen' || toolName === 'highlighter') {
    activePopover = 'pen';
  } else if (toolName === 'shape') {
    activePopover = 'shape';
  } else {
    activePopover = '';
  }
  renderToolPopover();
  resetToolbarIdleHide();
}

function renderToolPopover() {
  const pop = document.getElementById('teach-float-popover');
  if (!pop) return;
  if (!activePopover || toolbarCollapsed) {
    pop.hidden = true;
    pop.innerHTML = '';
    return;
  }

  pop.hidden = false;

  if (activePopover === 'pen') {
    const curColor = board?.getColor() || '#ef4444';
    const curSize = board?.getSize() || 4.5;
    const penOnly = board?.getPenOnlyMode() || false;
    pop.innerHTML = `
      <div class="teach-pop-section">
        <span class="xsmall muted">Màu nét</span>
        <div class="teach-color-row">
          ${PEN_COLORS.map((c) => `<button type="button" class="teach-color-swatch${curColor === c.hex ? ' is-active' : ''}" data-pen-color="${c.hex}" style="background:${c.hex}" title="${escapeHtml(c.label)}" aria-label="${escapeHtml(c.label)}"></button>`).join('')}
        </div>
      </div>
      <div class="teach-pop-section">
        <span class="xsmall muted">Cỡ nét</span>
        <div class="teach-chip-row">
          ${PEN_SIZES.map((s) => `<button type="button" class="btn btn--sm ${curSize === s.px ? 'btn--primary' : 'btn--ghost'}" data-pen-size="${s.px}">${escapeHtml(s.label)}</button>`).join('')}
        </div>
      </div>
      <label class="checkbox xsmall" style="margin-top:6px">
        <input type="checkbox" id="chk-pen-only" ${penOnly ? 'checked' : ''} />
        <span>Chỉ nhận bút cảm ứng (chống tì tay iPad / bảng thông minh)</span>
      </label>
    `;
    pop.querySelectorAll('[data-pen-color]').forEach((b) => {
      b.addEventListener('click', () => {
        const hex = /** @type {HTMLElement} */ (b).dataset.penColor || '#ef4444';
        board?.setColor(hex);
        infBoard?.setColor(hex);
        ggbAnnotBoard?.setColor(hex);
        renderToolPopover();
      });
    });
    pop.querySelectorAll('[data-pen-size]').forEach((b) => {
      b.addEventListener('click', () => {
        const sz = Number(/** @type {HTMLElement} */ (b).dataset.penSize) || 4.5;
        board?.setSize(sz);
        infBoard?.setSize(sz);
        ggbAnnotBoard?.setSize(sz);
        renderToolPopover();
      });
    });
    pop.querySelector('#chk-pen-only')?.addEventListener('change', (e) => {
      const flag = /** @type {HTMLInputElement} */ (e.target).checked;
      board?.setPenOnlyMode(flag);
      infBoard?.setPenOnlyMode(flag);
      ggbAnnotBoard?.setPenOnlyMode(flag);
    });
    return;
  }

  if (activePopover === 'shape') {
    const curShape = board?.getShape() || 'line';
    pop.innerHTML = `
      <div class="teach-pop-section">
        <span class="xsmall muted">Chọn hình học (kéo trên bảng để vẽ)</span>
        <div class="teach-chip-row">
          ${SHAPE_OPTIONS.map((sh) => `<button type="button" class="btn btn--sm ${curShape === sh.id ? 'btn--primary' : 'btn--ghost'}" data-shape-id="${sh.id}">${escapeHtml(sh.label)}</button>`).join('')}
        </div>
      </div>
    `;
    pop.querySelectorAll('[data-shape-id]').forEach((b) => {
      b.addEventListener('click', () => {
        const sh = /** @type {HTMLElement} */ (b).dataset.shapeId || 'line';
        board?.setShape(sh);
        infBoard?.setShape(sh);
        ggbAnnotBoard?.setShape(sh);
        renderToolPopover();
      });
    });
    return;
  }

  if (activePopover === 'instruments') {
    const inst = session.instruments || createDefaultInstruments();
    pop.innerHTML = `
      <div class="teach-pop-section">
        <span class="xsmall muted">Dụng cụ hình học tương tác (bắt mép thước, quay compa, đo &amp; vẽ góc)</span>
        <div class="teach-chip-row">
          <button type="button" class="btn btn--sm ${inst.ruler?.visible ? 'btn--primary' : 'btn--ghost'}" data-inst-toggle="ruler">Thước kẻ</button>
          <button type="button" class="btn btn--sm ${inst.compass?.visible ? 'btn--primary' : 'btn--ghost'}" data-inst-toggle="compass">Compa</button>
          <button type="button" class="btn btn--sm ${inst.protractor?.visible ? 'btn--primary' : 'btn--ghost'}" data-inst-toggle="protractor">Thước đo góc</button>
        </div>
        <div class="teach-chip-row" style="margin-top:6px">
          ${inst.compass?.visible ? '<button type="button" id="btn-inst-stamp-circle" class="btn btn--ghost btn--sm">Vẽ kín đường tròn Compa</button>' : ''}
          ${inst.protractor?.visible ? `<button type="button" id="btn-inst-stamp-angle" class="btn btn--ghost btn--sm">Vẽ góc hiện tại (${Math.round(inst.protractor.measureDeg || 60)}°)</button>` : ''}
        </div>
      </div>
    `;
    pop.querySelectorAll('[data-inst-toggle]').forEach((b) => {
      b.addEventListener('click', () => {
        const k = /** @type {HTMLElement} */ (b).dataset.instToggle || '';
        toggleGeometryInstrument(k);
        renderToolPopover();
      });
    });
    pop.querySelector('#btn-inst-stamp-circle')?.addEventListener('click', () => {
      getActiveInteractiveBoard()?.stampCompassCircle?.();
    });
    pop.querySelector('#btn-inst-stamp-angle')?.addEventListener('click', () => {
      getActiveInteractiveBoard()?.stampProtractorAngle?.();
    });
    return;
  }

  if (activePopover === 'boardbg') {
    pop.innerHTML = `
      <div class="teach-pop-section">
        <span class="xsmall muted">Nền bảng viết vô hạn (đồng bộ màn chiếu &amp; lưu theo từng câu)</span>
        <div class="teach-chip-row">
          ${BOARD_BACKGROUNDS.map((bg) => `
            <button type="button" class="btn btn--sm teach-bg-swatch ${session.boardBg === bg.id ? 'btn--primary' : 'btn--ghost'}" data-board-bg="${bg.id}">
              <span class="teach-bg-swatch__dot" style="background:${bg.swatch}"></span>
              <span>${escapeHtml(bg.label)}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `;
    pop.querySelectorAll('[data-board-bg]').forEach((b) => {
      b.addEventListener('click', () => {
        setBoardBackground(/** @type {HTMLElement} */ (b).dataset.boardBg || 'grid');
        renderToolPopover();
      });
    });
    return;
  }

  if (activePopover === 'pdf') {
    pop.innerHTML = `
      <div class="teach-pop-section">
        <strong class="small">Xuất tệp PDF bài giảng (Đề · Lời giải · Nét viết)</strong>
        <label class="checkbox xsmall"><input type="checkbox" id="pdf-inc-q" checked /><span>Bao gồm đề bài / nội dung trang</span></label>
        <label class="checkbox xsmall"><input type="checkbox" id="pdf-inc-sol" checked /><span>Bao gồm đáp án &amp; các bước giải</span></label>
        <label class="checkbox xsmall"><input type="checkbox" id="pdf-inc-ink" checked /><span>Bao gồm nét viết trên slide &amp; bảng vô hạn</span></label>
        <div class="teach-chip-row" style="margin-top:6px">
          <button type="button" id="btn-pop-export-pdf-now" class="btn btn--primary btn--sm">Tải xuống PDF ngay</button>
        </div>
      </div>
    `;
    pop.querySelector('#btn-pop-export-pdf-now')?.addEventListener('click', async () => {
      const includeQuestion = Boolean(/** @type {HTMLInputElement|null} */ (pop.querySelector('#pdf-inc-q'))?.checked);
      const includeSolution = Boolean(/** @type {HTMLInputElement|null} */ (pop.querySelector('#pdf-inc-sol'))?.checked);
      const includeInk = Boolean(/** @type {HTMLInputElement|null} */ (pop.querySelector('#pdf-inc-ink'))?.checked);
      await triggerDeckPdfExport({ includeQuestion, includeSolution, includeInk });
    });
    return;
  }

  if (activePopover === 'remote') {
    const info = remoteHost?.getInfo?.() || remoteHostInfo;
    const defaultRelay = getDefaultRemoteRelayUrl();
    if (!info?.active) {
      pop.innerHTML = `
        <div class="teach-pop-section">
          <strong class="small">Điều khiển từ điện thoại (chéo thiết bị · có thu hồi · 0 phí)</strong>
          <span class="xsmall muted">Ghép nối bằng mã 6 ký tự dùng 1 lần + token bảo mật, không truyền ghi chú hay đáp án ẩn.</span>
          <input id="remote-relay-url-input" type="url" class="input" value="${escapeHtml(defaultRelay)}" placeholder="URL Relay miễn phí (mặc định tự nhận trên 127.0.0.1)" />
          <div class="teach-chip-row">
            <button type="button" id="btn-remote-start-session" class="btn btn--primary btn--sm">Tạo phiên ghép nối điện thoại</button>
          </div>
        </div>
      `;
      pop.querySelector('#btn-remote-start-session')?.addEventListener('click', async () => {
        const relayVal = /** @type {HTMLInputElement|null} */ (pop.querySelector('#remote-relay-url-input'))?.value?.trim() || defaultRelay;
        await startRemotePhoneSession(relayVal);
        renderToolPopover();
      });
      return;
    }

    const qrSvg = renderOfflineQrBadgeSvg(info.pairUrl);
    pop.innerHTML = `
      <div class="teach-pop-section">
        <strong class="small">Điều khiển điện thoại đang bật (${info.devices.length} thiết bị đã ghép)</strong>
        <div class="teach-remote-qr-box">
          <div class="teach-remote-qr-svg">${qrSvg}</div>
          <div style="flex:1;min-width:180px;display:flex;flex-direction:column;gap:6px">
            <div class="xsmall muted">Mã phiên: <code id="remote-host-sid">${escapeHtml(info.sessionId)}</code></div>
            <div class="xsmall muted">Mã ghép 1 lần:</div>
            <div><span id="remote-host-paircode" class="teach-remote-code-pill">${escapeHtml(info.pairCode)}</span> ${info.pairCodeUsed ? '<span class="badge badge--warn">Đã dùng</span>' : '<span class="badge badge--ok">Chưa dùng</span>'}</div>
            <input id="remote-pair-url-box" type="text" class="input xsmall" readonly value="${escapeHtml(info.pairUrl)}" />
            <div class="teach-chip-row">
              <button type="button" id="btn-remote-copy-link" class="btn btn--ghost btn--sm">Chép link</button>
              <button type="button" id="btn-remote-rotate-code" class="btn btn--ghost btn--sm">Tạo mã mới</button>
              <button type="button" id="btn-remote-revoke-all" class="btn btn--ghost btn--sm btn--danger">Thu hồi toàn bộ</button>
            </div>
          </div>
        </div>
        ${info.devices.length ? `
          <div style="margin-top:6px;display:flex;flex-direction:column;gap:4px">
            <span class="xsmall muted">Thiết bị đang điều khiển:</span>
            ${info.devices.map((d) => `
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border:1px solid var(--c-border);border-radius:6px">
                <span class="xsmall">${escapeHtml(d.label)} (<code>${escapeHtml(d.deviceId)}</code>)</span>
                <button type="button" class="btn btn--ghost btn--sm btn--danger" data-revoke-dev="${escapeHtml(d.deviceId)}">Thu hồi</button>
              </div>
            `).join('')}
          </div>
        ` : '<div class="xsmall muted">Chưa có thiết bị nào ghép nối. Mở link trên điện thoại hoặc trình duyệt khác để ghép.</div>'}
        ${info.lastError ? `<div class="xsmall" style="color:var(--c-danger)">${escapeHtml(info.lastError)}</div>` : ''}
      </div>
    `;
    pop.querySelector('#btn-remote-copy-link')?.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(info.pairUrl); deps.toast('Đã sao chép đường dẫn điều khiển.', 'success'); } catch { /* ignore */ }
    });
    pop.querySelector('#btn-remote-rotate-code')?.addEventListener('click', async () => {
      try { await remoteHost?.rotatePairCode(); renderToolPopover(); } catch (err) { deps.toast(err?.message || 'Lỗi tạo mã mới.', 'error'); }
    });
    pop.querySelector('#btn-remote-revoke-all')?.addEventListener('click', async () => {
      await remoteHost?.revokeAll();
      remoteHostInfo = remoteHost?.getInfo?.() || null;
      renderToolPopover();
      deps.toast('Đã thu hồi toàn bộ quyền điều khiển điện thoại.', 'info');
    });
    pop.querySelectorAll('[data-revoke-dev]').forEach((b) => {
      b.addEventListener('click', async () => {
        const devId = /** @type {HTMLElement} */ (b).dataset.revokeDev || '';
        await remoteHost?.revokeDevice(devId);
        renderToolPopover();
        deps.toast('Đã thu hồi thiết bị điều khiển.', 'info');
      });
    });
    return;
  }

  if (activePopover === 'scratchpad') {
    pop.innerHTML = `
      <div class="teach-pop-section">
        <span class="xsmall muted">Nền bảng nháp (lưu nét riêng từng trang)</span>
        <div class="teach-chip-row">
          ${SCRATCHPAD_BGS.map((bg) => `<button type="button" class="btn btn--sm ${session.scratchpad.bg === bg.id ? 'btn--primary' : 'btn--ghost'}" data-sp-bg="${bg.id}">${escapeHtml(bg.label)}</button>`).join('')}
        </div>
      </div>
    `;
    pop.querySelectorAll('[data-sp-bg]').forEach((b) => {
      b.addEventListener('click', () => {
        session.scratchpad.bg = /** @type {HTMLElement} */ (b).dataset.spBg || 'grid';
        session.scratchpad.active = true;
        applyScratchpadToggleNow();
        renderToolPopover();
      });
    });
    return;
  }

  if (activePopover === 'curtain') {
    const modes = [
      { id: 'off', label: 'Tắt màn che' },
      { id: 'top', label: 'Che từ trên' },
      { id: 'bottom', label: 'Che từ dưới' },
      { id: 'full', label: 'Che toàn màn' },
    ];
    pop.innerHTML = `
      <div class="teach-pop-section">
        <span class="xsmall muted">Chế độ che / mở dần (đồng bộ sang HS)</span>
        <div class="teach-chip-row">
          ${modes.map((m) => `<button type="button" class="btn btn--sm ${session.curtain.mode === m.id ? 'btn--primary' : 'btn--ghost'}" data-curtain-mode="${m.id}">${escapeHtml(m.label)}</button>`).join('')}
        </div>
        ${session.curtain.mode === 'top' || session.curtain.mode === 'bottom' ? `
          <label class="xsmall muted" style="display:block;margin-top:8px">
            Độ che: <strong>${Math.round(session.curtain.ratio * 100)}%</strong>
            <input type="range" id="curtain-ratio-range" min="10" max="95" value="${Math.round(session.curtain.ratio * 100)}" style="width:100%" />
          </label>
        ` : ''}
      </div>
    `;
    pop.querySelectorAll('[data-curtain-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        session.curtain.mode = /** @type {HTMLElement} */ (b).dataset.curtainMode || 'off';
        syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
        broadcastToStudent();
        renderToolPopover();
      });
    });
    pop.querySelector('#curtain-ratio-range')?.addEventListener('input', (e) => {
      session.curtain.ratio = Number(/** @type {HTMLInputElement} */ (e.target).value) / 100;
      syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
      broadcastToStudent();
    });
    return;
  }

  if (activePopover === 'timer') {
    const presets = [30, 60, 120, 180, 300];
    pop.innerHTML = `
      <div class="teach-pop-section">
        <span class="xsmall muted">Đồng hồ đếm ngược: <strong>${formatTimerClock(session.timer.remainingSec)}</strong></span>
        <div class="teach-chip-row">
          ${presets.map((sec) => `<button type="button" class="btn btn--ghost btn--sm" data-timer-preset="${sec}">${sec < 60 ? `${sec}s` : `${sec / 60}p`}</button>`).join('')}
        </div>
        <div class="teach-chip-row" style="margin-top:6px">
          <input id="timer-custom-sec" type="number" class="input" min="5" max="3600" value="${session.timer.totalSec}" style="width:92px" aria-label="Số giây" />
          <button type="button" id="btn-timer-start-pause" class="btn btn--primary btn--sm">${session.timer.running ? 'Tạm dừng' : 'Bắt đầu'}</button>
          <button type="button" id="btn-timer-reset" class="btn btn--ghost btn--sm">Đặt lại</button>
          <button type="button" id="btn-timer-hide" class="btn btn--ghost btn--sm">${session.timer.visible ? 'Ẩn đồng hồ' : 'Hiện đồng hồ'}</button>
        </div>
      </div>
    `;
    pop.querySelectorAll('[data-timer-preset]').forEach((b) => {
      b.addEventListener('click', () => {
        const sec = Number(/** @type {HTMLElement} */ (b).dataset.timerPreset) || 60;
        stopTimerInterval();
        session.timer = { visible: true, remainingSec: sec, totalSec: sec, running: false, finished: false };
        syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
        broadcastToStudent();
        renderToolPopover();
      });
    });
    pop.querySelector('#btn-timer-start-pause')?.addEventListener('click', () => {
      if (session.timer.running) {
        stopTimerInterval();
        session.timer.running = false;
      } else {
        const customVal = Number(/** @type {HTMLInputElement|null} */ (pop.querySelector('#timer-custom-sec'))?.value);
        if (session.timer.remainingSec <= 0 && Number.isFinite(customVal) && customVal >= 5) {
          session.timer.totalSec = Math.round(customVal);
          session.timer.remainingSec = Math.round(customVal);
        }
        session.timer.visible = true;
        session.timer.finished = false;
        session.timer.running = true;
        startTimerInterval();
      }
      syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
      broadcastToStudent();
      renderToolPopover();
    });
    pop.querySelector('#btn-timer-reset')?.addEventListener('click', () => {
      stopTimerInterval();
      const customVal = Number(/** @type {HTMLInputElement|null} */ (pop.querySelector('#timer-custom-sec'))?.value) || 60;
      const sec = Math.max(5, Math.min(3600, Math.round(customVal)));
      session.timer = { visible: true, remainingSec: sec, totalSec: sec, running: false, finished: false };
      syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
      broadcastToStudent();
      renderToolPopover();
    });
    pop.querySelector('#btn-timer-hide')?.addEventListener('click', () => {
      session.timer.visible = !session.timer.visible;
      syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
      broadcastToStudent();
      renderToolPopover();
    });
    return;
  }

  if (activePopover === 'picker') {
    const classes = deps.getTeacherClasses() || [];
    pop.innerHTML = `
      <div class="teach-pop-section">
        <span class="xsmall muted">Gọi ngẫu nhiên (chỉ hiện tên / STT, không lộ email)</span>
        <select id="picker-source-select" class="input" style="margin:6px 0">
          ${classes.map((c) => `<option value="class:${escapeHtml(c.id)}">Lớp ${escapeHtml(c.name)}</option>`).join('')}
          <option value="range" ${!classes.length ? 'selected' : ''}>Dải số thứ tự (1 → N)</option>
          <option value="custom">Tự nhập danh sách</option>
        </select>
        <div id="picker-range-wrap" ${classes.length ? 'hidden' : ''} style="margin-bottom:6px">
          <input id="picker-range-max" type="number" class="input" min="2" max="100" value="35" placeholder="Sĩ số lớp (VD: 35)" />
        </div>
        <div id="picker-custom-wrap" hidden style="margin-bottom:6px">
          <textarea id="picker-custom-list" class="input" rows="3" placeholder="Mỗi dòng 1 học sinh hoặc STT..."></textarea>
        </div>
        <label class="checkbox xsmall" style="margin-bottom:6px">
          <input type="checkbox" id="picker-no-repeat" checked />
          <span>Không gọi lặp lại (đã gọi: ${calledPickerSet.size})</span>
        </label>
        <div class="teach-chip-row">
          <button type="button" id="btn-picker-spin" class="btn btn--primary btn--sm">Quay gọi ngẫu nhiên</button>
          <button type="button" id="btn-picker-reset-called" class="btn btn--ghost btn--sm">Đặt lại đã gọi</button>
          <button type="button" id="btn-picker-hide" class="btn btn--ghost btn--sm">Ẩn thẻ</button>
        </div>
      </div>
    `;
    const srcSel = /** @type {HTMLSelectElement|null} */ (pop.querySelector('#picker-source-select'));
    const rangeWrap = pop.querySelector('#picker-range-wrap');
    const customWrap = pop.querySelector('#picker-custom-wrap');
    srcSel?.addEventListener('change', () => {
      if (rangeWrap) rangeWrap.hidden = srcSel.value !== 'range';
      if (customWrap) customWrap.hidden = srcSel.value !== 'custom';
    });
    pop.querySelector('#btn-picker-spin')?.addEventListener('click', () => runRandomStudentPick(pop));
    pop.querySelector('#btn-picker-reset-called')?.addEventListener('click', () => {
      calledPickerSet.clear();
      renderToolPopover();
      deps.toast('Đã đặt lại danh sách học sinh đã gọi.', 'info');
    });
    pop.querySelector('#btn-picker-hide')?.addEventListener('click', () => {
      session.picker.visible = false;
      syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
      broadcastToStudent();
    });
    return;
  }

  if (activePopover === 'geogebra') {
    const slide = getPresentingSlide();
    const figs = ensureSlideFigures(slide);
    const kit = activeToolkitReport;
    const kitLine = kit?.ready
      ? `Bộ công cụ ngoại tuyến: Sẵn sàng 2D + 3D${kit.ggbVersion ? ` (v${kit.ggbVersion})` : ''}`
      : (kit?.missingReasons?.length
        ? `Thiếu bộ đệm ngoại tuyến: ${kit.missingReasons.join(', ')}`
        : 'Chưa kiểm bộ công cụ ngoại tuyến');
    const presets = listGeoGebraPresets(ggbLibCategory);
    pop.innerHTML = `
      <div class="teach-pop-section">
        <strong class="small">GeoGebra tương tác ngay cạnh đề (${figs.length} hình trên câu này)</strong>
        <div class="teach-chip-row">
          ${figs.length ? '<button type="button" id="btn-pop-ggb-open" class="btn btn--primary btn--sm">Mở cạnh đề</button>' : ''}
          <button type="button" id="btn-pop-ggb-new-2d" class="btn btn--primary btn--sm">+ Thêm hình 2D</button>
          <button type="button" id="btn-pop-ggb-new-3d" class="btn btn--primary btn--sm">+ Thêm hình 3D</button>
          ${session.liveGeoGebra?.active ? '<button type="button" id="btn-pop-ggb-stop-hs" class="btn btn--ghost btn--sm btn--danger">Đóng GeoGebra</button>' : ''}
        </div>
        <div class="xsmall muted" style="margin-top:4px">${escapeHtml(kitLine)}</div>
      </div>
      <div class="teach-pop-section">
        <span class="xsmall muted">Kho mô hình GeoGebra thật (chạy lệnh dựng trực tiếp 2D/3D, dùng được cả offline):</span>
        <div class="teach-chip-row">
          ${GGB_MODEL_CATEGORIES.map((cat) => `<button type="button" class="btn btn--sm ${ggbLibCategory === cat.id ? 'btn--primary' : 'btn--ghost'}" data-ggb-cat="${cat.id}">${escapeHtml(cat.label)}</button>`).join('')}
        </div>
        <div class="teach-ggb-lib-grid" style="margin-top:6px">
          ${presets.map((m) => `
            <div class="teach-ggb-lib-card">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:4px">
                <strong class="xsmall">${escapeHtml(m.title)}</strong>
                <span class="badge ${m.app === '3d' ? 'badge--warn' : 'badge--info'}">${m.app === '3d' ? '3D' : '2D'}</span>
              </div>
              <p class="xsmall muted" style="margin:2px 0">${escapeHtml(m.description)}</p>
              <button type="button" class="btn btn--primary btn--sm" data-ggb-preset="${escapeHtml(m.id)}">Chèn cạnh đề</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;
    pop.querySelector('#btn-pop-ggb-open')?.addEventListener('click', () => {
      activePopover = '';
      renderToolPopover();
      openDockGeoGebraForSlide(session.slideIndex, { maximize: false });
    });
    pop.querySelector('#btn-pop-ggb-new-2d')?.addEventListener('click', () => {
      activePopover = '';
      renderToolPopover();
      addGeoGebraFigureToSlide(session.slideIndex, { kind: 'blank', app: 'classic', title: `Hình 2D #${figs.length + 1}` });
    });
    pop.querySelector('#btn-pop-ggb-new-3d')?.addEventListener('click', () => {
      activePopover = '';
      renderToolPopover();
      addGeoGebraFigureToSlide(session.slideIndex, { kind: 'blank', app: '3d', title: `Hình 3D #${figs.length + 1}` });
    });
    pop.querySelector('#btn-pop-ggb-stop-hs')?.addEventListener('click', () => {
      closeDockGeoGebra();
      renderToolPopover();
    });
    pop.querySelectorAll('[data-ggb-cat]').forEach((b) => {
      b.addEventListener('click', () => {
        ggbLibCategory = /** @type {HTMLElement} */ (b).dataset.ggbCat || 'all';
        renderToolPopover();
      });
    });
    pop.querySelectorAll('[data-ggb-preset]').forEach((b) => {
      b.addEventListener('click', () => {
        const pid = /** @type {HTMLElement} */ (b).dataset.ggbPreset || '';
        activePopover = '';
        renderToolPopover();
        insertGeoGebraPresetToSlide(session.slideIndex, pid);
      });
    });
  }
}

function getPickerPoolFromPopover(pop) {
  const srcVal = /** @type {HTMLSelectElement|null} */ (pop.querySelector('#picker-source-select'))?.value || 'range';
  if (srcVal.startsWith('class:')) {
    const classId = srcVal.slice(6);
    const cls = (deps.getTeacherClasses() || []).find((c) => c.id === classId);
    const roster = cls?.rosterMap && typeof cls.rosterMap === 'object'
      ? Object.entries(cls.rosterMap).map(([code, name]) => `${code} - ${name}`)
      : [];
    const approved = Object.values(cls?.membersMap || {})
      .filter((m) => m?.status === 'approved' && m?.displayName)
      .map((m) => m.studentCode ? `${m.studentCode} - ${m.displayName}` : m.displayName);
    const list = roster.length ? roster : approved;
    return {
      poolName: cls?.name ? `Lớp ${cls.name}` : 'Danh sách lớp',
      items: list.length ? list : Array.from({ length: 30 }, (_, i) => `Số ${i + 1}`),
    };
  }
  if (srcVal === 'custom') {
    const raw = /** @type {HTMLTextAreaElement|null} */ (pop.querySelector('#picker-custom-list'))?.value || '';
    const items = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    return { poolName: 'Danh sách tùy chọn', items };
  }
  const maxN = Math.max(2, Math.min(100, Number(/** @type {HTMLInputElement|null} */ (pop.querySelector('#picker-range-max'))?.value) || 35));
  return {
    poolName: `STT 1 – ${maxN}`,
    items: Array.from({ length: maxN }, (_, i) => `Số ${i + 1}`),
  };
}

function runRandomStudentPick(pop) {
  const { poolName, items } = getPickerPoolFromPopover(pop);
  if (!items.length) {
    deps.toast('Danh sách gọi ngẫu nhiên đang trống.', 'warning');
    return;
  }
  const noRepeat = Boolean(/** @type {HTMLInputElement|null} */ (pop.querySelector('#picker-no-repeat'))?.checked);
  let candidates = noRepeat ? items.filter((item) => !calledPickerSet.has(item)) : items;
  if (!candidates.length) {
    calledPickerSet.clear();
    candidates = items;
  }

  const finalPick = candidates[Math.floor(Math.random() * candidates.length)];
  if (noRepeat) calledPickerSet.add(finalPick);

  if (pickerSpinTimer) clearInterval(pickerSpinTimer);
  let ticks = 0;
  session.picker = { visible: true, spinning: true, selectedLabel: candidates[0], poolName };
  syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
  broadcastToStudent();

  pickerSpinTimer = setInterval(() => {
    ticks += 1;
    if (ticks < 10) {
      session.picker.selectedLabel = items[Math.floor(Math.random() * items.length)];
      syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
      broadcastToStudent();
    } else {
      clearInterval(pickerSpinTimer);
      pickerSpinTimer = null;
      session.picker = { visible: true, spinning: false, selectedLabel: finalPick, poolName };
      syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
      broadcastToStudent();
      playGentleChime();
      renderToolPopover();
    }
  }, 75);
}

function startTimerInterval() {
  stopTimerInterval();
  timerIntervalId = setInterval(() => {
    if (!session.timer.running) return;
    if (session.timer.remainingSec > 0) {
      session.timer.remainingSec -= 1;
      if (session.timer.remainingSec === 0) {
        session.timer.running = false;
        session.timer.finished = true;
        stopTimerInterval();
        playGentleChime();
      }
      syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
      broadcastToStudent();
      if (activePopover === 'timer') renderToolPopover();
    }
  }, 1000);
}

function stopTimerInterval() {
  if (timerIntervalId) {
    clearInterval(timerIntervalId);
    timerIntervalId = null;
  }
}

function applyScratchpadToggleNow() {
  const slide = getPresentingSlide();
  const payload = buildCurrentPublicPayload();
  syncStageOverlays(document.getElementById('pres-stage-frame'), payload);
  if (board) {
    const layerStrokes = session.scratchpad.active
      ? (slide?.scratchpadStrokes || [])
      : (slide?.strokes || []);
    board.loadStrokes(layerStrokes, { resetHistory: true });
  }
  syncPresenterHeaderControls(slide);
  syncUndoRedoButtons();
  broadcastToStudent();
}

function goToSlide(nextIdx) {
  if (!activeDeck || !activeDeck.slides.length) return;
  const clamped = Math.max(0, Math.min(activeDeck.slides.length - 1, nextIdx));
  if (clamped === session.slideIndex) return;
  if (ggbStudioState.open && ggbStudioState.source === 'presenter') {
    closeGeoGebraStudio({ silentBroadcast: true });
  }
  closeDockGeoGebra({ silentBroadcast: true });
  const ggbModalEl = document.getElementById('geogebra-modal');
  if (ggbModalEl && !ggbModalEl.hidden) {
    closeGeoGebraModal();
  }
  session.slideIndex = clamped;
  resetSlideRevealState();
  renderPresentingSlide({ reloadBoard: true });
  applyPresenterLayoutUI({ broadcast: true });
}

function setBoardBackground(bg) {
  const valid = ['dark', 'green', 'white', 'grid'].includes(bg) ? bg : 'grid';
  session.boardBg = valid;
  const slide = getPresentingSlide();
  if (slide) slide.boardBg = valid;
  infBoard?.setBackground(valid);
  if (session.layoutMode === 'slide') {
    session.layoutMode = 'split';
    session.rightPaneMode = 'board';
  }
  applyPresenterLayoutUI({ broadcast: true });
  scheduleDeckSave();
}

function toggleGeometryInstrument(kind) {
  const target = getActiveBoardTargetName();
  const activeB = target === 'slide' ? board : infBoard;
  if (!activeB) return false;
  const visible = activeB.toggleInstrument(kind);
  session.instruments = activeB.getInstruments();
  syncQuickBoardHudUI();
  syncChannel?.sendLiveInstruments(session.instruments, target === 'slide' ? 'slide' : 'board');
  broadcastToStudent(false);
  return visible;
}

/* --------------------------------------------------------------------------
   GĐ2: GeoGebra Tương Tác Cạnh Đề, Nhiều Hình/Câu, Lưu Trạng Thái Theo Bước
   & Chú Thích (Phóng to / Thu lại KHÔNG tải lại iframe, KHÔNG mất hình!)
   -------------------------------------------------------------------------- */

function ensureSlideFigures(slide) {
  if (!slide) return [];
  if (!Array.isArray(slide.ggbFigures)) slide.ggbFigures = [];
  if (!slide.ggbFigures.length && slide.geogebra) {
    const f = normalizeGeoGebraFigure(slide.geogebra, 0);
    if (f) slide.ggbFigures.push(f);
  }
  if (!Number.isInteger(slide.activeGgbIndex) || slide.activeGgbIndex < 0 || slide.activeGgbIndex >= slide.ggbFigures.length) {
    slide.activeGgbIndex = 0;
  }
  return slide.ggbFigures;
}

function getCurrentSlideActiveFigure(slideInput = null) {
  const slide = slideInput || getPresentingSlide();
  const figs = ensureSlideFigures(slide);
  if (!figs.length) return null;
  return figs[slide.activeGgbIndex] || figs[0] || null;
}

function renderDockGeoGebraBars(slide) {
  const figTabsEl = document.getElementById('pres-ggb-fig-tabs');
  const stepBarEl = document.getElementById('pres-ggb-step-bar');
  const titleEl = document.getElementById('dock-ggb-title');
  const badgeEl = document.getElementById('dock-ggb-mode-badge');
  const annotBtn = document.getElementById('btn-dock-ggb-annot');
  if (!slide) return;

  const figs = ensureSlideFigures(slide);
  const activeFig = figs[slide.activeGgbIndex] || null;

  if (titleEl && activeFig) titleEl.textContent = activeFig.title || 'Mô hình GeoGebra';
  if (badgeEl && activeFig) badgeEl.textContent = activeFig.app === '3d' ? 'GeoGebra 3D' : 'GeoGebra 2D';
  if (annotBtn) {
    annotBtn.classList.toggle('btn--primary', session.ggbAnnotating);
    annotBtn.classList.toggle('btn--ghost', !session.ggbAnnotating);
    annotBtn.setAttribute('aria-pressed', String(session.ggbAnnotating));
    annotBtn.textContent = session.ggbAnnotating ? 'Đang viết chú thích' : 'Viết chú thích';
  }

  if (figTabsEl) {
    figTabsEl.innerHTML = `
      ${figs.map((f, i) => `
        <button type="button" class="btn btn--sm ${i === slide.activeGgbIndex ? 'btn--primary' : 'btn--ghost'}" data-dock-fig-idx="${i}">
          Hình ${i + 1}: ${escapeHtml((f.title || 'GGB').slice(0, 18))}
        </button>
      `).join('')}
      <button type="button" id="btn-dock-add-2d" class="btn btn--ghost btn--sm">+ 2D</button>
      <button type="button" id="btn-dock-add-3d" class="btn btn--ghost btn--sm">+ 3D</button>
      <button type="button" id="btn-dock-open-lib" class="btn btn--ghost btn--sm">Kho mô hình</button>
      ${figs.length > 1 ? '<button type="button" id="btn-dock-del-fig" class="btn btn--ghost btn--sm btn--danger">Xóa hình này</button>' : ''}
    `;
    figTabsEl.querySelectorAll('[data-dock-fig-idx]').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = Number(/** @type {HTMLElement} */ (b).dataset.dockFigIdx) || 0;
        if (idx === slide.activeGgbIndex) return;
        slide.activeGgbIndex = idx;
        openDockGeoGebraForSlide(session.slideIndex, { maximize: session.ggbMaximized, forceSwitch: true });
      });
    });
    figTabsEl.querySelector('#btn-dock-add-2d')?.addEventListener('click', () => {
      addGeoGebraFigureToSlide(session.slideIndex, { kind: 'blank', app: 'classic', title: `Hình 2D #${figs.length + 1}` });
    });
    figTabsEl.querySelector('#btn-dock-add-3d')?.addEventListener('click', () => {
      addGeoGebraFigureToSlide(session.slideIndex, { kind: 'blank', app: '3d', title: `Hình 3D #${figs.length + 1}` });
    });
    figTabsEl.querySelector('#btn-dock-open-lib')?.addEventListener('click', () => {
      activePopover = 'geogebra';
      renderToolPopover();
    });
    figTabsEl.querySelector('#btn-dock-del-fig')?.addEventListener('click', () => {
      if (figs.length <= 1) return;
      figs.splice(slide.activeGgbIndex, 1);
      slide.activeGgbIndex = Math.max(0, slide.activeGgbIndex - 1);
      slide.geogebra = figs[0] ? parseSafeGeoGebraConfig(figs[0]) : null;
      scheduleDeckSave(true);
      openDockGeoGebraForSlide(session.slideIndex, { maximize: session.ggbMaximized, forceSwitch: true });
    });
  }

  if (stepBarEl && activeFig) {
    const stepStates = activeFig.stepStates || {};
    const stepCount = Math.max(3, (slide.steps?.length || 0) + 1);
    const pills = [];
    for (let s = 0; s < stepCount; s += 1) {
      const saved = Boolean(stepStates[String(s)]);
      const active = session.revealedSteps === s;
      pills.push(`
        <button type="button" class="btn btn--sm ${active ? 'btn--primary' : 'btn--ghost'}" data-dock-step-apply="${s}" title="${saved ? 'Nạp trạng thái GeoGebra đã lưu cho bước này' : 'Chưa lưu trạng thái riêng'}">
          Bước ${s}${saved ? ' ★' : ''}
        </button>
      `);
    }
    stepBarEl.innerHTML = `
      <span class="xsmall muted">Trạng thái theo bước:</span>
      ${pills.join('')}
      <button type="button" id="btn-dock-save-step" class="btn btn--ghost btn--sm" title="Lưu trạng thái hình hiện tại gắn vào bước đang mở">Lưu vào Bước ${session.revealedSteps}</button>
    `;
    stepBarEl.querySelectorAll('[data-dock-step-apply]').forEach((b) => {
      b.addEventListener('click', () => {
        const stepIdx = Number(/** @type {HTMLElement} */ (b).dataset.dockStepApply) || 0;
        applyGeoGebraStepState(stepIdx);
      });
    });
    stepBarEl.querySelector('#btn-dock-save-step')?.addEventListener('click', () => {
      saveCurrentGeoGebraStepState(session.revealedSteps);
    });
  }
}

function requestXmlFromDockGeoGebra(timeoutMs = 6000) {
  const iframe = /** @type {HTMLIFrameElement|null} */ (document.getElementById('pres-ggb-dock-iframe'));
  if (!iframe?.contentWindow || !dockGgbState.instanceId) {
    return Promise.reject(new Error('Khung GeoGebra cạnh đề chưa sẵn sàng.'));
  }
  const reqId = makeLocalId('dockxml');
  return new Promise((resolve, reject) => {
    let done = false;
    const onMsg = (ev) => {
      if (ev.origin !== window.location.origin || ev.source !== iframe.contentWindow) return;
      const d = ev.data;
      if (d?.type !== 'ggb-xml-result' || d.reqId !== reqId) return;
      done = true;
      window.removeEventListener('message', onMsg);
      clearTimeout(t);
      if (d.ok && d.xml) resolve(d.xml);
      else reject(new Error(d.error || 'Không đọc được XML GeoGebra.'));
    };
    const t = setTimeout(() => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMsg);
      reject(new Error('Hết thời gian đọc trạng thái GeoGebra.'));
    }, timeoutMs);
    window.addEventListener('message', onMsg);
    iframe.contentWindow.postMessage({ type: 'ggb-get-xml', reqId, instanceId: dockGgbState.instanceId }, window.location.origin);
  });
}

function requestBase64FromDockGeoGebra(timeoutMs = 8000) {
  const iframe = /** @type {HTMLIFrameElement|null} */ (document.getElementById('pres-ggb-dock-iframe'));
  if (!iframe?.contentWindow || !dockGgbState.instanceId) {
    return Promise.reject(new Error('Khung GeoGebra cạnh đề chưa sẵn sàng.'));
  }
  const reqId = makeLocalId('dockb64');
  return new Promise((resolve, reject) => {
    let done = false;
    const onMsg = (ev) => {
      if (ev.origin !== window.location.origin || ev.source !== iframe.contentWindow) return;
      const d = ev.data;
      if (d?.type !== 'ggb-base64-result' || d.reqId !== reqId) return;
      done = true;
      window.removeEventListener('message', onMsg);
      clearTimeout(t);
      if (d.ok && d.base64) resolve(d);
      else reject(new Error(d.error || 'Không xuất được base64 GeoGebra.'));
    };
    const t = setTimeout(() => {
      if (done) return;
      done = true;
      window.removeEventListener('message', onMsg);
      reject(new Error('Hết thời gian lưu hình GeoGebra.'));
    }, timeoutMs);
    window.addEventListener('message', onMsg);
    iframe.contentWindow.postMessage({ type: 'ggb-get-base64', reqId, instanceId: dockGgbState.instanceId }, window.location.origin);
  });
}

async function saveCurrentGeoGebraStepState(stepIdx) {
  const slide = getPresentingSlide();
  const fig = getCurrentSlideActiveFigure(slide);
  if (!fig) return null;
  try {
    const xml = await requestXmlFromDockGeoGebra();
    if (!fig.stepStates) fig.stepStates = {};
    fig.stepStates[String(stepIdx)] = {
      label: `Bước ${stepIdx}`,
      xml,
      updatedAt: Date.now(),
    };
    scheduleDeckSave(true);
    renderDockGeoGebraBars(slide);
    deps.toast(`Đã lưu trạng thái GeoGebra cho Bước ${stepIdx}.`, 'success');
    return fig.stepStates[String(stepIdx)];
  } catch (err) {
    deps.toast(err?.message || 'Chưa lưu được trạng thái bước.', 'error');
    return null;
  }
}

function applyGeoGebraStepState(stepIdx) {
  const slide = getPresentingSlide();
  const fig = getCurrentSlideActiveFigure(slide);
  const iframe = /** @type {HTMLIFrameElement|null} */ (document.getElementById('pres-ggb-dock-iframe'));
  if (!fig || !iframe?.contentWindow || !dockGgbState.instanceId) return false;

  const st = fig.stepStates?.[String(stepIdx)];
  if (!st) return false;

  if (st.xml) {
    iframe.contentWindow.postMessage(
      { type: 'ggb-apply-delta', instanceId: dockGgbState.instanceId, op: 'xml', xml: st.xml, ts: Date.now() },
      window.location.origin
    );
    syncChannel?.sendLiveGeoGebraDelta({
      sessionId: dockGgbState.sessionId,
      target: 'studio',
      op: 'xml',
      xml: st.xml,
      sentAt: Date.now(),
    });
    session.liveGeoGebra.xml = st.xml;
    session.liveGeoGebra.updatedAt = Date.now();
    broadcastToStudent(false);
    return true;
  }
  if (Array.isArray(st.commands) && st.commands.length) {
    iframe.contentWindow.postMessage(
      { type: 'ggb-run-commands', instanceId: dockGgbState.instanceId, commands: st.commands, clearFirst: false },
      window.location.origin
    );
    return true;
  }
  return false;
}

function openDockGeoGebraForSlide(slideIndex, { maximize = false, forceSwitch = false } = {}) {
  const slide = activeDeck?.slides?.[slideIndex] || null;
  const iframe = /** @type {HTMLIFrameElement|null} */ (document.getElementById('pres-ggb-dock-iframe'));
  if (!slide || !iframe) return;

  const figs = ensureSlideFigures(slide);
  if (!figs.length) {
    addGeoGebraFigureToSlide(slideIndex, { kind: 'blank', app: 'classic', title: `Hình 2D · ${slide.title || 'Trang'}` });
    return;
  }
  const fig = figs[slide.activeGgbIndex] || figs[0];
  if (!fig) return;

  // Nếu là link ngoài nguồn geogebra.org/m/... -> mở modal cũ trên cùng
  if (fig.kind === 'external' || (!fig.base64 && !fig.file && !fig.commands?.length && /^https?:\/\/.*geogebra\.org\//i.test(fig.viewerUrl || ''))) {
    openGeoGebraModal(fig.viewerUrl);
    session.liveGeoGebra = {
      active: true,
      sessionId: makeLocalId('ggbext'),
      kind: 'external',
      app: fig.app === '3d' ? '3d' : 'classic',
      title: fig.title || 'Mô hình GeoGebra',
      file: '',
      base64: '',
      commands: [],
      xml: '',
      viewerUrl: fig.viewerUrl,
      updatedAt: Date.now(),
    };
    broadcastToStudent(true);
    return;
  }

  // Luôn chuyển sang chia đôi cạnh đề khi mở không phóng to
  if (!maximize && session.layoutMode === 'slide') {
    session.layoutMode = 'split';
  }
  session.rightPaneMode = 'geogebra';
  session.ggbMaximized = Boolean(maximize);

  // Tải lại iframe CHỈ KHI đổi hình / đổi slide, KHÔNG tải lại khi chỉ phóng to/thu lại!
  const alreadyLoadedSame = !forceSwitch
    && dockGgbState.loadedSlideId === slide.id
    && dockGgbState.loadedFigureId === fig.id
    && session.liveGeoGebra.active
    && iframe.src
    && !iframe.src.startsWith('about:blank');

  if (!alreadyLoadedSame) {
    dockGgbState.cleanupBridge?.();
    dockGgbState.cleanupBridge = null;
    dockGgbState.cleanupLiveSync?.();
    dockGgbState.cleanupLiveSync = null;
    if (dockGgbState.xmlSnapshotTimer) {
      clearTimeout(dockGgbState.xmlSnapshotTimer);
      dockGgbState.xmlSnapshotTimer = 0;
    }

    const instId = makeLocalId('dockggb');
    const sessId = makeLocalId('ggbsess');
    const app = fig.app === '3d' ? '3d' : 'classic';
    const mode = fig.base64 ? 'base64' : (fig.file ? 'file' : 'blank');

    dockGgbState.loadedSlideId = slide.id;
    dockGgbState.loadedFigureId = fig.id;
    dockGgbState.instanceId = instId;
    dockGgbState.sessionId = sessId;
    dockGgbState.app = app;
    dockGgbState.ready = false;
    dockGgbState.iframeLoadCount += 1;
    dockGgbState.pendingCommands = Array.isArray(fig.commands) && !fig.base64 ? [...fig.commands] : [];

    iframe.src = buildGeoGebraEmbedUrl({
      mode,
      app,
      file: mode === 'file' ? fig.file : '',
      title: fig.title || 'Mô hình GeoGebra',
      studio: true,
      embed: true,
      sync: true,
      readonly: false,
      instanceId: instId,
    });

    if (mode === 'base64' && fig.base64) {
      dockGgbState.cleanupBridge = attachGeoGebraBase64Bridge(iframe, fig.base64, instId);
    }

    session.liveGeoGebra = {
      active: true,
      sessionId: sessId,
      kind: fig.kind || mode,
      app,
      title: fig.title || 'Mô hình GeoGebra',
      file: mode === 'file' ? fig.file : '',
      base64: mode === 'base64' ? fig.base64 : '',
      commands: Array.isArray(fig.commands) && !fig.base64 ? [...fig.commands] : [],
      xml: '',
      viewerUrl: '',
      updatedAt: Date.now(),
    };

    const onDockMsg = (ev) => {
      if (dockGgbState.instanceId !== instId) return;
      if (ev.origin !== window.location.origin || ev.source !== iframe.contentWindow) return;
      const d = ev.data;
      if (!d || typeof d !== 'object' || (d.instanceId && d.instanceId !== instId)) return;

      if (d.type === 'ggb-applet-ready') {
        dockGgbState.ready = true;
        if (dockGgbState.pendingCommands.length) {
          const cmds = dockGgbState.pendingCommands.splice(0, dockGgbState.pendingCommands.length);
          iframe.contentWindow?.postMessage(
            { type: 'ggb-run-commands', instanceId: instId, commands: cmds, clearFirst: false },
            window.location.origin
          );
        }
      } else if (d.type === 'ggb-live-delta') {
        if (!presenterOpen || !session.liveGeoGebra.active) return;
        syncChannel?.sendLiveGeoGebraDelta({
          sessionId: sessId,
          target: 'studio',
          op: d.op,
          updates: d.updates,
          xml: d.xml,
          sentAt: d.ts || Date.now(),
        });
        if (d.op === 'xml' && typeof d.xml === 'string' && d.xml.length > 20) {
          session.liveGeoGebra.xml = d.xml;
          session.liveGeoGebra.updatedAt = Date.now();
          broadcastToStudent(false);
        } else if (d.op === 'updates') {
          if (dockGgbState.xmlSnapshotTimer) clearTimeout(dockGgbState.xmlSnapshotTimer);
          dockGgbState.xmlSnapshotTimer = setTimeout(() => {
            dockGgbState.xmlSnapshotTimer = 0;
            if (dockGgbState.instanceId === instId) {
              requestXmlSnapshotFromStudio(iframe, instId);
            }
          }, 320);
        }
      } else if (d.type === 'ggb-xml-result' && d.ok && typeof d.xml === 'string' && d.xml.length > 20) {
        if (presenterOpen && session.liveGeoGebra.active && session.liveGeoGebra.sessionId === sessId) {
          session.liveGeoGebra.xml = d.xml;
          session.liveGeoGebra.updatedAt = Date.now();
          broadcastToStudent(false);
        }
      }
    };
    window.addEventListener('message', onDockMsg);
    dockGgbState.cleanupLiveSync = () => window.removeEventListener('message', onDockMsg);
  }

  // Nạp lớp chú thích của riêng hình này
  session.ggbAnnotations = Array.isArray(fig.annotations) ? fig.annotations : [];
  ggbAnnotBoard?.loadStrokes(session.ggbAnnotations, { resetHistory: true });
  setDockGeoGebraAnnotating(false);

  renderDockGeoGebraBars(slide);
  applyPresenterLayoutUI({ broadcast: true });
  broadcastToStudent(true);
}

function closeDockGeoGebra({ silentBroadcast = false } = {}) {
  const iframe = /** @type {HTMLIFrameElement|null} */ (document.getElementById('pres-ggb-dock-iframe'));
  dockGgbState.cleanupBridge?.();
  dockGgbState.cleanupBridge = null;
  dockGgbState.cleanupLiveSync?.();
  dockGgbState.cleanupLiveSync = null;
  if (dockGgbState.xmlSnapshotTimer) {
    clearTimeout(dockGgbState.xmlSnapshotTimer);
    dockGgbState.xmlSnapshotTimer = 0;
  }
  dockGgbState.loadedFigureId = '';
  dockGgbState.loadedSlideId = '';
  dockGgbState.instanceId = '';
  dockGgbState.sessionId = '';
  dockGgbState.ready = false;
  if (iframe) iframe.src = 'about:blank';
  setDockGeoGebraAnnotating(false);
  clearLiveGeoGebraState();
  session.rightPaneMode = 'board';
  applyPresenterLayoutUI({ broadcast: !silentBroadcast });
  if (!silentBroadcast) broadcastToStudent(true);
}

function setDockGeoGebraAnnotating(flag) {
  session.ggbAnnotating = Boolean(flag);
  const annotCanvas = document.getElementById('pres-ggb-annot-canvas');
  if (annotCanvas) annotCanvas.classList.toggle('is-annotating', session.ggbAnnotating);
  if (ggbAnnotBoard) {
    ggbAnnotBoard.setTool(session.ggbAnnotating ? 'pen' : 'pointer');
    ggbAnnotBoard.resize();
  }
  const slide = getPresentingSlide();
  if (slide) renderDockGeoGebraBars(slide);
  syncUndoRedoButtons();
}

function addGeoGebraFigureToSlide(slideIndex, figInit) {
  const slide = activeDeck?.slides?.[slideIndex];
  if (!slide) return null;
  const figs = ensureSlideFigures(slide);
  const nextFig = normalizeGeoGebraFigure(figInit, figs.length);
  if (!nextFig) return null;
  figs.push(nextFig);
  slide.activeGgbIndex = figs.length - 1;
  if (!slide.geogebra) slide.geogebra = parseSafeGeoGebraConfig(nextFig);
  scheduleDeckSave(true);
  if (presenterOpen && slideIndex === session.slideIndex) {
    openDockGeoGebraForSlide(slideIndex, { maximize: false, forceSwitch: true });
  }
  return nextFig;
}

function insertGeoGebraPresetToSlide(slideIndex, presetId) {
  const preset = getGeoGebraPresetById(presetId);
  if (!preset) return null;
  const stepStates = {};
  (preset.stepCommands || []).forEach((st, i) => {
    stepStates[String(i)] = { label: st.label, commands: st.commands, updatedAt: Date.now() };
  });
  const fig = addGeoGebraFigureToSlide(slideIndex, {
    kind: 'preset',
    presetId: preset.id,
    app: preset.app,
    title: preset.title,
    commands: preset.commands,
    stepStates,
  });
  deps.toast(`Đã chèn mô hình "${preset.title}" ngay cạnh đề.`, 'success');
  return fig;
}

async function saveDockGeoGebraToSlide() {
  const slide = getPresentingSlide();
  const fig = getCurrentSlideActiveFigure(slide);
  if (!slide || !fig) return null;
  const res = await requestBase64FromDockGeoGebra();
  fig.kind = 'inline';
  fig.base64 = res.base64;
  fig.updatedAt = Date.now();
  if (slide.activeGgbIndex === 0) {
    slide.geogebra = parseSafeGeoGebraConfig(fig);
  }
  scheduleDeckSave(true);
  deps.toast(`Đã lưu hình "${fig.title}" (${res.objectCount || 0} đối tượng).`, 'success');
  return fig;
}

/* --------------------------------------------------------------------------
   GĐ4: Điều Khiển Từ Điện Thoại (Chéo Thiết Bị, Có Thu Hồi, Chỉ Công Khai)
   -------------------------------------------------------------------------- */

function getRemotePublicHostState() {
  const slide = getPresentingSlide();
  return {
    deckTitle: activeDeck?.title || 'Bài giảng',
    slideIndex: session.slideIndex,
    totalSlides: activeDeck?.slides?.length || 1,
    slideTitle: slide?.title || `Trang ${session.slideIndex + 1}`,
    revealHint: session.revealHint,
    revealedSteps: session.revealedSteps,
    totalSteps: Array.isArray(slide?.steps) ? slide.steps.length : 0,
    revealAnswer: session.revealAnswer,
    layoutMode: session.layoutMode,
    rightPaneMode: session.rightPaneMode,
    boardBg: session.boardBg,
    laserActive: getActiveInteractiveBoard()?.getTool?.() === 'laser',
    curtainMode: session.curtain.mode,
    zoom: session.zoom,
    ggbFiguresCount: ensureSlideFigures(slide).length,
    activeGgbIndex: slide?.activeGgbIndex || 0,
    ggbMaximized: session.ggbMaximized,
    timerRunning: session.timer.running,
    timerRemainingSec: session.timer.remainingSec,
  };
}

function executeRemoteCommand(cmd) {
  if (!presenterOpen || !cmd?.type) return;
  const p = cmd.payload || {};
  switch (cmd.type) {
    case 'slide_next':
      goToSlide(session.slideIndex + 1);
      break;
    case 'slide_prev':
      goToSlide(session.slideIndex - 1);
      break;
    case 'slide_goto':
      if (Number.isInteger(p.index)) goToSlide(p.index);
      break;
    case 'toggle_hint':
      document.getElementById('btn-pres-hint')?.click();
      break;
    case 'step_next':
      document.getElementById('btn-pres-step-next')?.click();
      break;
    case 'toggle_answer':
      document.getElementById('btn-pres-answer')?.click();
      break;
    case 'reveal_reset':
      document.getElementById('btn-pres-reveal-reset')?.click();
      break;
    case 'layout_mode':
      if (['slide', 'split', 'board'].includes(p.mode)) {
        session.layoutMode = p.mode;
        applyPresenterLayoutUI({ broadcast: true });
      }
      break;
    case 'right_pane_mode':
      session.rightPaneMode = p.mode === 'geogebra' ? 'geogebra' : 'board';
      if (session.rightPaneMode === 'geogebra') openDockGeoGebraForSlide(session.slideIndex, { maximize: false });
      else applyPresenterLayoutUI({ broadcast: true });
      break;
    case 'board_bg':
      if (p.bg) setBoardBackground(p.bg);
      break;
    case 'toggle_laser': {
      const curTool = getActiveInteractiveBoard()?.getTool?.();
      setActiveTool(curTool === 'laser' ? 'pointer' : 'laser');
      break;
    }
    case 'curtain_mode':
      if (['off', 'top', 'bottom', 'full'].includes(p.mode)) {
        session.curtain.mode = p.mode;
        syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
        broadcastToStudent(true);
      }
      break;
    case 'zoom_delta':
      if (Number.isFinite(p.delta)) {
        session.zoom = Math.max(0.6, Math.min(2.6, Math.round((session.zoom + p.delta) * 100) / 100));
        fitStageFrame(document.getElementById('pres-stage-viewport'), document.getElementById('pres-stage-frame'), {
          zoom: session.zoom,
          panX: session.panX,
          panY: session.panY,
        });
        broadcastToStudent(false);
      }
      break;
    case 'zoom_reset':
      document.getElementById('btn-tool-zoom-reset')?.click();
      break;
    case 'ggb_toggle_max':
      if (!session.liveGeoGebra.active) {
        openDockGeoGebraForSlide(session.slideIndex, { maximize: false });
      } else {
        session.ggbMaximized = !session.ggbMaximized;
        if (!session.ggbMaximized && session.layoutMode === 'slide') session.layoutMode = 'split';
        applyPresenterLayoutUI({ broadcast: true });
      }
      break;
    case 'ggb_close':
      closeDockGeoGebra();
      break;
    case 'timer_toggle':
      if (session.timer.running) {
        stopTimerInterval();
        session.timer.running = false;
      } else {
        if (session.timer.remainingSec <= 0) session.timer.remainingSec = session.timer.totalSec || 60;
        session.timer.visible = true;
        session.timer.finished = false;
        session.timer.running = true;
        startTimerInterval();
      }
      syncStageOverlays(document.getElementById('pres-stage-frame'), buildCurrentPublicPayload());
      broadcastToStudent(false);
      break;
    default:
      break;
  }
  remoteHost?.pushStateNow();
}

async function startRemotePhoneSession(relayBaseUrl = getDefaultRemoteRelayUrl()) {
  if (remoteHost) {
    await remoteHost.revokeAll().catch(() => {});
  }
  remoteHost = createRemoteHostController({
    relayBaseUrl,
    getPublicState: getRemotePublicHostState,
    onCommand: (cmd) => executeRemoteCommand(cmd),
    onUpdate: (info) => {
      remoteHostInfo = info;
      const btn = document.getElementById('btn-pres-remote');
      if (btn) {
        btn.classList.toggle('btn--primary', Boolean(info?.active));
        btn.classList.toggle('btn--ghost', !info?.active);
        btn.textContent = info?.active
          ? `Điện thoại (${info.devices?.length || 0})`
          : 'Điện thoại';
      }
      if (activePopover === 'remote') renderToolPopover();
    },
  });
  try {
    const info = await remoteHost.start();
    remoteHostInfo = info;
    deps.toast(`Đã tạo mã ghép điện thoại: ${info.pairCode}`, 'success');
    return info;
  } catch (err) {
    deps.toast(err?.message || 'Không khởi tạo được điều khiển điện thoại.', 'error');
    return null;
  }
}

function bindPresenterEvents() {
  document.getElementById('btn-pres-prev')?.addEventListener('click', () => goToSlide(session.slideIndex - 1));
  document.getElementById('btn-pres-next')?.addEventListener('click', () => goToSlide(session.slideIndex + 1));
  document.getElementById('pres-slide-jump')?.addEventListener('change', (e) => {
    goToSlide(Number(/** @type {HTMLSelectElement} */ (e.target).value) || 0);
  });

  // Mở dần gợi ý / bước giải / đáp án
  document.getElementById('btn-pres-hint')?.addEventListener('click', () => {
    session.revealHint = !session.revealHint;
    renderPresentingSlide({ reloadBoard: false });
  });
  document.getElementById('btn-pres-step-next')?.addEventListener('click', () => {
    const slide = getPresentingSlide();
    const total = Array.isArray(slide?.steps) ? slide.steps.length : 0;
    if (!total) return;
    session.revealedSteps = session.revealedSteps < total ? session.revealedSteps + 1 : 0;
    renderPresentingSlide({ reloadBoard: false });
    if (session.liveGeoGebra.active) {
      applyGeoGebraStepState(session.revealedSteps);
      renderDockGeoGebraBars(slide);
    }
  });
  document.getElementById('btn-pres-answer')?.addEventListener('click', () => {
    session.revealAnswer = !session.revealAnswer;
    renderPresentingSlide({ reloadBoard: false });
  });
  document.getElementById('btn-pres-reveal-reset')?.addEventListener('click', () => {
    resetSlideRevealState();
    renderPresentingSlide({ reloadBoard: false });
  });

  // Chế độ 1 màn hình an toàn / 2 màn hình
  document.getElementById('btn-pres-safe-mode')?.addEventListener('click', () => {
    safeSingleScreen = !safeSingleScreen;
    syncSafeModeUI();
    renderTeacherPrivateConsole(getPresentingSlide());
    if (!safeSingleScreen && !studentConnected) {
      deps.toast('Đã mở Màn GV riêng (đáp án & ghi chú). Hãy kéo Màn hình trình chiếu sang máy chiếu để tránh lộ đáp án.', 'warning');
    }
  });

  document.getElementById('btn-pres-open-student')?.addEventListener('click', () => {
    if (!syncChannel) return;
    if (studentWindowRef && !studentWindowRef.closed) {
      studentWindowRef.focus();
      safeSingleScreen = false;
      syncSafeModeUI();
      renderTeacherPrivateConsole(getPresentingSlide());
      broadcastToStudent(true);
      deps.toast('Đã đưa Màn hình trình chiếu lên trước và đồng bộ lại.', 'info');
      return;
    }
    const url = `teach-screen.html?channel=${encodeURIComponent(syncChannel.channelId)}`;
    const win = window.open(url, `thkc_teach_student_${syncChannel.channelId}`, 'popup=yes,width=1180,height=720');
    if (!win) {
      deps.toast('Trình duyệt đang chặn cửa sổ bật lên (popup). Hãy cho phép popup cho trang này rồi bấm lại.', 'warning');
      return;
    }
    studentWindowRef = win;
    safeSingleScreen = false;
    syncSafeModeUI();
    renderTeacherPrivateConsole(getPresentingSlide());
    setTimeout(() => broadcastToStudent(true), 250);
    setTimeout(() => broadcastToStudent(true), 900);
    deps.toast('Đã mở Màn hình trình chiếu (chỉ hiển thị nội dung công khai, tự động đồng bộ).', 'success');
  });

  document.getElementById('btn-pres-font-dec')?.addEventListener('click', () => {
    session.fontScale = Math.max(0.85, Math.round((session.fontScale - 0.08) * 100) / 100);
    renderPresentingSlide({ reloadBoard: false });
  });
  document.getElementById('btn-pres-font-inc')?.addEventListener('click', () => {
    session.fontScale = Math.min(1.35, Math.round((session.fontScale + 0.08) * 100) / 100);
    renderPresentingSlide({ reloadBoard: false });
  });

  document.getElementById('btn-pres-fullscreen')?.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      deps.toast('Thiết bị hiện tại không hỗ trợ API toàn màn hình.', 'info');
    }
  });

  document.getElementById('btn-pres-exit')?.addEventListener('click', closePresenter);

  // GĐ1: Chuyển bố cục Slide / Chia đôi / Bảng vô hạn & kéo thanh chia đôi
  document.querySelectorAll('[data-pres-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = /** @type {HTMLElement} */ (btn).dataset.presLayout || 'slide';
      session.layoutMode = ['slide', 'split', 'board'].includes(next) ? next : 'slide';
      if (session.layoutMode === 'board') session.rightPaneMode = 'board';
      applyPresenterLayoutUI({ broadcast: true });
    });
  });

  document.getElementById('btn-right-tab-board')?.addEventListener('click', () => {
    session.rightPaneMode = 'board';
    session.ggbMaximized = false;
    setDockGeoGebraAnnotating(false);
    applyPresenterLayoutUI({ broadcast: true });
  });

  document.getElementById('btn-right-tab-ggb')?.addEventListener('click', () => {
    openDockGeoGebraForSlide(session.slideIndex, { maximize: false });
  });

  document.getElementById('btn-right-ggb-lib')?.addEventListener('click', () => {
    activePopover = 'geogebra';
    renderToolPopover();
  });

  document.getElementById('btn-board-cam-reset')?.addEventListener('click', () => {
    infBoard?.resetCamera();
  });

  document.querySelectorAll('[data-quick-bg]').forEach((b) => {
    b.addEventListener('click', () => setBoardBackground(/** @type {HTMLElement} */ (b).dataset.quickBg || 'grid'));
  });
  document.querySelectorAll('[data-quick-inst]').forEach((b) => {
    b.addEventListener('click', () => toggleGeometryInstrument(/** @type {HTMLElement} */ (b).dataset.quickInst || ''));
  });

  // Thanh chia đôi kéo chỉnh mượt
  const splitDivider = document.getElementById('pres-split-divider');
  const splitShellEl = document.getElementById('pres-split-shell');
  if (splitDivider && splitShellEl) {
    let draggingSplit = false;
    splitDivider.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      draggingSplit = true;
      splitDivider.classList.add('is-dragging');
      try { splitDivider.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    splitDivider.addEventListener('pointermove', (e) => {
      if (!draggingSplit) return;
      const r = splitShellEl.getBoundingClientRect();
      if (r.width <= 0) return;
      const ratio = Math.max(0.25, Math.min(0.75, (e.clientX - r.left) / r.width));
      session.splitRatio = Math.round(ratio * 1000) / 1000;
      applyPresenterLayoutUI({ broadcast: true });
    });
    const endSplit = () => {
      if (!draggingSplit) return;
      draggingSplit = false;
      splitDivider.classList.remove('is-dragging');
      broadcastToStudent(true);
    };
    splitDivider.addEventListener('pointerup', endSplit);
    splitDivider.addEventListener('pointercancel', endSplit);
  }

  // Nút điều khiển GeoGebra cạnh đề (Phóng to / Thu lại KHÔNG tải lại iframe, Viết chú thích, Lưu, Đóng)
  document.getElementById('btn-dock-ggb-maximize')?.addEventListener('click', () => {
    session.ggbMaximized = !session.ggbMaximized;
    if (!session.ggbMaximized && session.layoutMode === 'slide') {
      session.layoutMode = 'split';
    }
    applyPresenterLayoutUI({ broadcast: true });
    broadcastToStudent(true);
  });

  document.getElementById('btn-dock-ggb-annot')?.addEventListener('click', () => {
    setDockGeoGebraAnnotating(!session.ggbAnnotating);
  });

  document.getElementById('btn-dock-ggb-annot-clear')?.addEventListener('click', () => {
    ggbAnnotBoard?.clear();
  });

  document.getElementById('btn-dock-ggb-save')?.addEventListener('click', async (e) => {
    const btn = /** @type {HTMLButtonElement} */ (e.currentTarget);
    btn.disabled = true;
    try {
      await saveDockGeoGebraToSlide();
    } catch (err) {
      deps.toast(err?.message || 'Chưa lưu được hình GeoGebra.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('btn-dock-ggb-close')?.addEventListener('click', () => {
    closeDockGeoGebra();
  });

  // Topbar PDF & Remote
  document.getElementById('btn-pres-pdf')?.addEventListener('click', () => {
    activePopover = activePopover === 'pdf' ? '' : 'pdf';
    renderToolPopover();
  });
  document.getElementById('btn-pres-remote')?.addEventListener('click', () => {
    activePopover = activePopover === 'remote' ? '' : 'remote';
    renderToolPopover();
  });

  // Thanh công cụ nổi: thu gọn, tự ẩn & kéo di chuyển
  const floatBar = document.getElementById('teach-float-bar');
  const floatTools = document.getElementById('teach-float-tools');
  const collapseBtn = document.getElementById('btn-float-collapse');
  const autoHideBtn = document.getElementById('btn-float-autohide');

  autoHideBtn?.addEventListener('click', () => {
    toolbarAutoHide = !toolbarAutoHide;
    autoHideBtn.setAttribute('aria-pressed', String(toolbarAutoHide));
    autoHideBtn.classList.toggle('btn--primary', toolbarAutoHide);
    autoHideBtn.classList.toggle('btn--ghost', !toolbarAutoHide);
    resetToolbarIdleHide();
  });

  floatBar?.addEventListener('pointerenter', () => resetToolbarIdleHide());
  floatBar?.addEventListener('pointerdown', () => resetToolbarIdleHide());

  collapseBtn?.addEventListener('click', () => {
    toolbarCollapsed = !toolbarCollapsed;
    if (floatTools) floatTools.hidden = toolbarCollapsed;
    floatBar?.classList.toggle('is-collapsed', toolbarCollapsed);
    collapseBtn.setAttribute('aria-expanded', String(!toolbarCollapsed));
    collapseBtn.textContent = toolbarCollapsed ? 'Mở công cụ' : 'Thu gọn';
    renderToolPopover();
  });

  const dragBtn = document.getElementById('btn-float-drag');
  if (dragBtn && floatBar) {
    let draggingBar = false;
    let barOffsetX = 0;
    let barOffsetY = 0;
    dragBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      draggingBar = true;
      floatBar.classList.add('is-dragged');
      const rect = floatBar.getBoundingClientRect();
      barOffsetX = e.clientX - rect.left;
      barOffsetY = e.clientY - rect.top;
      floatBar.style.left = `${rect.left}px`;
      floatBar.style.top = `${rect.top}px`;
      floatBar.style.right = 'auto';
      floatBar.style.bottom = 'auto';
      floatBar.style.transform = 'none';
      try { dragBtn.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    dragBtn.addEventListener('pointermove', (e) => {
      if (!draggingBar) return;
      const maxX = Math.max(8, window.innerWidth - floatBar.offsetWidth - 8);
      const maxY = Math.max(56, window.innerHeight - floatBar.offsetHeight - 8);
      const x = Math.max(8, Math.min(maxX, e.clientX - barOffsetX));
      const y = Math.max(56, Math.min(maxY, e.clientY - barOffsetY));
      floatBar.style.left = `${x}px`;
      floatBar.style.top = `${y}px`;
    });
    const endBarDrag = () => { draggingBar = false; };
    dragBtn.addEventListener('pointerup', endBarDrag);
    dragBtn.addEventListener('pointercancel', endBarDrag);
  }

  // Các nút công cụ vẽ
  document.querySelectorAll('[data-teach-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveTool(/** @type {HTMLElement} */ (btn).dataset.teachTool || 'pointer');
    });
  });

  document.getElementById('btn-tool-undo')?.addEventListener('click', () => {
    getActiveInteractiveBoard()?.undo();
    syncUndoRedoButtons();
  });
  document.getElementById('btn-tool-redo')?.addEventListener('click', () => {
    getActiveInteractiveBoard()?.redo();
    syncUndoRedoButtons();
  });
  document.getElementById('btn-tool-clear-ink')?.addEventListener('click', () => {
    getActiveInteractiveBoard()?.clear();
    syncUndoRedoButtons();
  });

  document.getElementById('btn-tool-scratchpad')?.addEventListener('click', () => {
    session.scratchpad.active = !session.scratchpad.active;
    activePopover = session.scratchpad.active ? 'scratchpad' : '';
    applyScratchpadToggleNow();
    renderToolPopover();
  });

  // Zoom & Pan
  const applyZoom = (nextZoom) => {
    session.zoom = Math.max(0.6, Math.min(2.6, Math.round(nextZoom * 100) / 100));
    if (session.zoom === 1) {
      session.panX = 0;
      session.panY = 0;
    }
    const vp = document.getElementById('pres-stage-viewport');
    const frame = document.getElementById('pres-stage-frame');
    fitStageFrame(vp, frame, { zoom: session.zoom, panX: session.panX, panY: session.panY });
    const resetBtn = document.getElementById('btn-tool-zoom-reset');
    if (resetBtn) resetBtn.textContent = `${Math.round(session.zoom * 100)}%`;
    broadcastToStudent();
  };

  document.getElementById('btn-tool-zoom-out')?.addEventListener('click', () => applyZoom(session.zoom - 0.2));
  document.getElementById('btn-tool-zoom-reset')?.addEventListener('click', () => applyZoom(1));
  document.getElementById('btn-tool-zoom-in')?.addEventListener('click', () => applyZoom(session.zoom + 0.2));

  const panBtn = document.getElementById('btn-tool-pan');
  panBtn?.addEventListener('click', () => {
    panMode = !panMode;
    if (panMode) {
      board?.setTool('pointer');
      document.querySelectorAll('[data-teach-tool]').forEach((b) => b.classList.remove('is-active'));
      activePopover = '';
      renderToolPopover();
    }
    panBtn.classList.toggle('is-active', panMode);
    panBtn.setAttribute('aria-pressed', String(panMode));
  });

  const vp = document.getElementById('pres-stage-viewport');
  vp?.addEventListener('pointerdown', (e) => {
    if (!panMode) return;
    panDragging = true;
    panStart = { x: e.clientX - session.panX, y: e.clientY - session.panY };
    e.preventDefault();
  });
  vp?.addEventListener('pointermove', (e) => {
    if (!panDragging || !panStart) return;
    session.panX = Math.max(-900, Math.min(900, e.clientX - panStart.x));
    session.panY = Math.max(-600, Math.min(600, e.clientY - panStart.y));
    fitStageFrame(vp, document.getElementById('pres-stage-frame'), {
      zoom: session.zoom,
      panX: session.panX,
      panY: session.panY,
    });
    broadcastToStudent();
  });
  const endPan = () => { panDragging = false; panStart = null; };
  vp?.addEventListener('pointerup', endPan);
  vp?.addEventListener('pointercancel', endPan);

  // Kéo trực tiếp rèm che/mở trên sân khấu
  const curtainHandle = document.getElementById('pres-curtain-handle');
  if (curtainHandle) {
    let draggingCurtain = false;
    curtainHandle.addEventListener('pointerdown', (e) => {
      if (session.curtain.mode !== 'top' && session.curtain.mode !== 'bottom') return;
      draggingCurtain = true;
      e.preventDefault();
      try { curtainHandle.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    curtainHandle.addEventListener('pointermove', (e) => {
      if (!draggingCurtain) return;
      const frame = document.getElementById('pres-stage-frame');
      if (!frame) return;
      const rect = frame.getBoundingClientRect();
      const relY = Math.max(0.08, Math.min(0.96, (e.clientY - rect.top) / rect.height));
      session.curtain.ratio = session.curtain.mode === 'top' ? relY : (1 - relY);
      syncStageOverlays(frame, buildCurrentPublicPayload());
      broadcastToStudent();
    });
    const endCurtain = () => { draggingCurtain = false; };
    curtainHandle.addEventListener('pointerup', endCurtain);
    curtainHandle.addEventListener('pointercancel', endCurtain);
  }

  // Các nút mở popover công cụ
  const togglePop = (name) => {
    activePopover = activePopover === name ? '' : name;
    renderToolPopover();
  };
  document.getElementById('btn-tool-instruments')?.addEventListener('click', () => togglePop('instruments'));
  document.getElementById('btn-tool-boardbg')?.addEventListener('click', () => togglePop('boardbg'));
  document.getElementById('btn-tool-geogebra')?.addEventListener('click', () => togglePop('geogebra'));
  document.getElementById('btn-tool-curtain')?.addEventListener('click', () => togglePop('curtain'));
  document.getElementById('btn-tool-timer')?.addEventListener('click', () => togglePop('timer'));
  document.getElementById('btn-tool-picker')?.addEventListener('click', () => togglePop('picker'));
}

/* --------------------------------------------------------------------------
   Trình dựng hình GeoGebra nhúng (2D / Đồ thị / Slider / 3D — không mở tab)
   -------------------------------------------------------------------------- */

function ensureGeoGebraStudioDom() {
  if (document.getElementById('teach-ggb-studio-overlay')) return;
  const el = document.createElement('div');
  el.id = 'teach-ggb-studio-overlay';
  el.className = 'teach-ggb-studio';
  el.hidden = true;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Công cụ dựng hình GeoGebra nhúng');
  el.innerHTML = `
    <header class="teach-ggb-studio__bar">
      <div class="teach-ggb-studio__left">
        <span id="ggb-studio-mode-badge" class="badge badge--info">GeoGebra 2D</span>
        <input id="teach-ggb-studio-title" type="text" class="input teach-ggb-studio__title-input" maxlength="100" placeholder="Tên hình dựng GeoGebra" aria-label="Tên hình dựng GeoGebra" />
        <span id="ggb-studio-kit-badge" class="badge">GeoGebra</span>
        <span id="ggb-studio-live-badge" class="badge badge--ok" hidden>Tự đồng bộ màn chiếu</span>
      </div>
      <div class="teach-ggb-studio__actions">
        <button type="button" id="btn-ggb-studio-reset" class="btn btn--ghost btn--sm">Đặt lại</button>
        <button type="button" id="btn-ggb-studio-save" class="btn btn--primary btn--sm">Lưu vào trang</button>
        <button type="button" id="btn-ggb-studio-save-close" class="btn btn--primary btn--sm">Lưu &amp; Đóng</button>
        <button type="button" id="btn-ggb-studio-close" class="btn btn--ghost btn--sm btn--danger">Đóng</button>
      </div>
    </header>
    <div class="teach-ggb-studio__stage">
      <iframe id="teach-ggb-studio-iframe" class="teach-ggb-studio__iframe" title="Trình dựng hình GeoGebra nhúng" allowfullscreen></iframe>
    </div>
  `;
  document.body.appendChild(el);
}

function openSlideGeoGebraFromTarget(source, slideIndex, ggbOrUrl) {
  if (source === 'presenter' && presenterOpen) {
    // Ưu tiên mở GeoGebra tương tác ngay cạnh đề (chia đôi Đề/GeoGebra, không che đề mặc định)
    openDockGeoGebraForSlide(slideIndex, { maximize: false });
    return;
  }
  const slide = activeDeck?.slides?.[slideIndex] || null;
  const slideGgb = slide?.geogebra || null;
  const ggb = (typeof ggbOrUrl === 'object' && ggbOrUrl)
    ? {
        ...(slideGgb || {}),
        ...ggbOrUrl,
        file: ggbOrUrl.file || slideGgb?.file || '',
        base64: ggbOrUrl.base64 || slideGgb?.base64 || '',
      }
    : slideGgb;

  if (!ggb) {
    if (typeof ggbOrUrl === 'string' && ggbOrUrl) {
      openGeoGebraModal(ggbOrUrl);
      if (source === 'presenter') {
        session.liveGeoGebra = {
          active: true,
          sessionId: makeLocalId('ggbext'),
          kind: 'external',
          app: 'classic',
          title: 'Mô hình GeoGebra',
          file: '',
          base64: '',
          xml: '',
          viewerUrl: ggbOrUrl,
          updatedAt: Date.now(),
        };
        broadcastToStudent(true);
      }
    }
    return;
  }
  // Link geogebra.org/m/... ngoài nguồn -> mở modal lớp trên cùng và tự đồng bộ sang màn chiếu nếu đang trình chiếu
  if (ggb.kind === 'external' || (!ggb.base64 && !ggb.file && /^https?:\/\/.*geogebra\.org\//i.test(ggb.viewerUrl || ''))) {
    openGeoGebraModal(ggb.viewerUrl);
    if (source === 'presenter') {
      session.liveGeoGebra = {
        active: true,
        sessionId: makeLocalId('ggbext'),
        kind: 'external',
        app: ggb.app === '3d' ? '3d' : 'classic',
        title: ggb.title || 'Mô hình GeoGebra',
        file: '',
        base64: '',
        xml: '',
        viewerUrl: ggb.viewerUrl,
        updatedAt: Date.now(),
      };
      broadcastToStudent(true);
    }
    return;
  }
  if (ggb.base64) {
    openGeoGebraStudio({
      source,
      slideIndex,
      mode: 'base64',
      app: ggb.app || 'classic',
      title: ggb.title || 'Mô hình GeoGebra',
      file: ggb.file || '',
      base64: ggb.base64,
    });
    return;
  }
  if (ggb.file) {
    openGeoGebraStudio({
      source,
      slideIndex,
      mode: 'file',
      app: ggb.app || 'classic',
      title: ggb.title || 'Mô hình GeoGebra',
      file: ggb.file,
    });
    return;
  }
  if (ggb.viewerUrl) openGeoGebraModal(ggb.viewerUrl);
}

function requestXmlSnapshotFromStudio(iframe, instId) {
  if (!iframe?.contentWindow || !instId) return;
  try {
    iframe.contentWindow.postMessage(
      { type: 'ggb-get-xml', reqId: makeLocalId('xmlsnap'), instanceId: instId },
      window.location.origin
    );
  } catch { /* ignore */ }
}

function openGeoGebraStudio({ source = 'editor', slideIndex = 0, mode = 'blank', app = 'classic', title = 'Mô hình GeoGebra', file = '', base64 = '' } = {}) {
  const overlay = document.getElementById('teach-ggb-studio-overlay');
  const iframe = /** @type {HTMLIFrameElement|null} */ (document.getElementById('teach-ggb-studio-iframe'));
  const badge = document.getElementById('ggb-studio-mode-badge');
  const titleInput = /** @type {HTMLInputElement|null} */ (document.getElementById('teach-ggb-studio-title'));
  if (!overlay || !iframe) return;

  ggbStudioState.cleanupBridge?.();
  ggbStudioState.cleanupBridge = null;
  ggbStudioState.cleanupLiveSync?.();
  ggbStudioState.cleanupLiveSync = null;
  if (ggbStudioState.xmlSnapshotTimer) {
    clearTimeout(ggbStudioState.xmlSnapshotTimer);
    ggbStudioState.xmlSnapshotTimer = 0;
  }

  const instId = makeLocalId('ggbstudio');
  const sessId = source === 'presenter' ? makeLocalId('ggbsess') : '';
  const resolvedApp = app === '3d' ? '3d' : 'classic';
  const isPresenterLive = source === 'presenter' && presenterOpen;

  ggbStudioState.open = true;
  ggbStudioState.source = source;
  ggbStudioState.slideIndex = slideIndex;
  ggbStudioState.mode = mode;
  ggbStudioState.app = resolvedApp;
  ggbStudioState.title = title;
  ggbStudioState.file = file;
  ggbStudioState.instanceId = instId;
  ggbStudioState.sessionId = sessId;

  if (badge) badge.textContent = resolvedApp === '3d' ? 'GeoGebra 3D' : 'GeoGebra 2D · Đồ thị & Slider';
  if (titleInput) titleInput.value = title;
  renderGgbToolkitBadge(activeToolkitReport);
  updateStudioLiveBadge();

  iframe.src = buildGeoGebraEmbedUrl({
    mode,
    app: resolvedApp,
    file,
    title,
    studio: true,
    embed: true,
    sync: isPresenterLive,
    readonly: false,
    instanceId: instId,
  });

  if (mode === 'base64' && base64) {
    ggbStudioState.cleanupBridge = attachGeoGebraBase64Bridge(iframe, base64, instId);
  }

  // Khi mở từ Trình chiếu -> tự động mở & đồng bộ thời gian thực sang Màn hình trình chiếu
  if (isPresenterLive) {
    session.liveGeoGebra = {
      active: true,
      sessionId: sessId,
      kind: mode === 'file' ? 'file' : (mode === 'base64' ? 'inline' : 'blank'),
      app: resolvedApp,
      title,
      file: mode === 'file' ? file : '',
      base64: mode === 'base64' ? base64 : '',
      xml: '',
      viewerUrl: '',
      updatedAt: Date.now(),
    };
    broadcastToStudent(true);

    const onLiveStudioMsg = (ev) => {
      if (!ggbStudioState.open || ggbStudioState.instanceId !== instId) return;
      if (ev.origin !== window.location.origin || ev.source !== iframe.contentWindow) return;
      const d = ev.data;
      if (!d || typeof d !== 'object' || (d.instanceId && d.instanceId !== instId)) return;

      if (d.type === 'ggb-live-delta') {
        if (!presenterOpen || ggbStudioState.source !== 'presenter' || !session.liveGeoGebra.active) return;
        syncChannel?.sendLiveGeoGebraDelta({
          sessionId: sessId,
          target: 'studio',
          op: d.op,
          updates: d.updates,
          xml: d.xml,
          sentAt: d.ts || Date.now(),
        });
        if (d.op === 'xml' && typeof d.xml === 'string' && d.xml.length > 20) {
          session.liveGeoGebra.xml = d.xml;
          session.liveGeoGebra.updatedAt = Date.now();
          broadcastToStudent(false);
        } else if (d.op === 'updates') {
          if (ggbStudioState.xmlSnapshotTimer) clearTimeout(ggbStudioState.xmlSnapshotTimer);
          ggbStudioState.xmlSnapshotTimer = setTimeout(() => {
            ggbStudioState.xmlSnapshotTimer = 0;
            if (ggbStudioState.open && ggbStudioState.instanceId === instId) {
              requestXmlSnapshotFromStudio(iframe, instId);
            }
          }, 320);
        }
      } else if (d.type === 'ggb-xml-result' && d.ok && typeof d.xml === 'string' && d.xml.length > 20) {
        if (presenterOpen && session.liveGeoGebra.active && session.liveGeoGebra.sessionId === sessId) {
          session.liveGeoGebra.xml = d.xml;
          session.liveGeoGebra.updatedAt = Date.now();
          broadcastToStudent(false);
        }
      }
    };
    window.addEventListener('message', onLiveStudioMsg);
    ggbStudioState.cleanupLiveSync = () => window.removeEventListener('message', onLiveStudioMsg);
  }

  overlay.hidden = false;
  document.body.classList.add('is-locked');
}

function closeGeoGebraStudio({ silentBroadcast = false } = {}) {
  const overlay = document.getElementById('teach-ggb-studio-overlay');
  const iframe = /** @type {HTMLIFrameElement|null} */ (document.getElementById('teach-ggb-studio-iframe'));
  const wasPresenterSource = ggbStudioState.source === 'presenter';
  ggbStudioState.cleanupBridge?.();
  ggbStudioState.cleanupBridge = null;
  ggbStudioState.cleanupLiveSync?.();
  ggbStudioState.cleanupLiveSync = null;
  if (ggbStudioState.xmlSnapshotTimer) {
    clearTimeout(ggbStudioState.xmlSnapshotTimer);
    ggbStudioState.xmlSnapshotTimer = 0;
  }
  ggbStudioState.open = false;
  ggbStudioState.sessionId = '';
  if (iframe) iframe.src = 'about:blank';
  if (overlay) overlay.hidden = true;
  if (!presenterOpen) document.body.classList.remove('is-locked');

  if (wasPresenterSource && session.liveGeoGebra.active) {
    clearLiveGeoGebraState();
    if (!silentBroadcast) broadcastToStudent(true);
  }
}

function requestBase64FromGeoGebraStudio(timeoutMs = 9000) {
  const iframe = /** @type {HTMLIFrameElement|null} */ (document.getElementById('teach-ggb-studio-iframe'));
  if (!iframe?.contentWindow) return Promise.reject(new Error('Khung GeoGebra chưa sẵn sàng.'));
  const reqId = makeLocalId('ggbreq');
  const instId = ggbStudioState.instanceId;

  return new Promise((resolve, reject) => {
    let settled = false;
    const onMsg = (ev) => {
      if (ev.origin !== window.location.origin || ev.source !== iframe.contentWindow) return;
      const d = ev.data;
      if (d?.type !== 'ggb-base64-result' || d.reqId !== reqId) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      clearTimeout(timer);
      if (d.ok && d.base64) resolve(d);
      else reject(new Error(d.error || 'Không xuất được dữ liệu dựng hình GeoGebra.'));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMsg);
      reject(new Error('Hết thời gian chờ GeoGebra lưu hình.'));
    }, timeoutMs);
    window.addEventListener('message', onMsg);
    iframe.contentWindow.postMessage({ type: 'ggb-get-base64', reqId, instanceId: instId }, window.location.origin);
  });
}

async function saveGeoGebraStudioToSlide({ closeAfter = false, alsoSyncStudent = false } = {}) {
  const slide = activeDeck?.slides?.[ggbStudioState.slideIndex];
  if (!slide) return null;
  const titleInput = /** @type {HTMLInputElement|null} */ (document.getElementById('teach-ggb-studio-title'));
  const title = titleInput?.value?.trim() || ggbStudioState.title || 'Mô hình GeoGebra';
  const res = await requestBase64FromGeoGebraStudio();

  slide.geogebra = parseSafeGeoGebraConfig({
    kind: 'inline',
    file: ggbStudioState.file || '',
    base64: res.base64,
    app: ggbStudioState.app,
    title,
    updatedAt: Date.now(),
  }, ggbStudioState.app, title);

  scheduleDeckSave(true);

  if (alsoSyncStudent && presenterOpen && !closeAfter) {
    session.liveGeoGebra = {
      active: true,
      sessionId: ggbStudioState.sessionId || makeLocalId('ggbsess'),
      kind: 'inline',
      app: ggbStudioState.app,
      title,
      file: '',
      base64: res.base64,
      xml: session.liveGeoGebra.xml || '',
      viewerUrl: '',
      updatedAt: Date.now(),
    };
    broadcastToStudent(true);
  }

  if (closeAfter) {
    closeGeoGebraStudio();
  }

  if (presenterOpen) {
    await renderPresentingSlide({ reloadBoard: false });
  } else {
    renderSlidesList();
    await renderSlideEditorAndPreview();
  }
  refreshOfflineStatusUI().catch(() => {});
  deps.toast(`Đã lưu hình dựng GeoGebra (${ggbStudioState.app === '3d' ? '3D' : '2D'}, ${res.objectCount || 0} đối tượng) vào trang.`, 'success');
  return slide.geogebra;
}

function bindGeoGebraStudioEvents() {
  document.getElementById('btn-ggb-studio-close')?.addEventListener('click', () => closeGeoGebraStudio());
  document.getElementById('btn-ggb-studio-reset')?.addEventListener('click', () => {
    const iframe = /** @type {HTMLIFrameElement|null} */ (document.getElementById('teach-ggb-studio-iframe'));
    iframe?.contentWindow?.postMessage({ type: 'ggb-reset', instanceId: ggbStudioState.instanceId }, window.location.origin);
  });
  document.getElementById('teach-ggb-studio-title')?.addEventListener('input', (e) => {
    const nextTitle = /** @type {HTMLInputElement} */ (e.target).value.trim() || 'Mô hình GeoGebra';
    ggbStudioState.title = nextTitle;
    if (ggbStudioState.open && ggbStudioState.source === 'presenter' && session.liveGeoGebra.active) {
      session.liveGeoGebra.title = nextTitle;
      broadcastToStudent(false);
    }
  });
  document.getElementById('btn-ggb-studio-save')?.addEventListener('click', async (e) => {
    const btn = /** @type {HTMLButtonElement} */ (e.currentTarget);
    btn.disabled = true;
    try {
      await saveGeoGebraStudioToSlide({ closeAfter: false, alsoSyncStudent: false });
    } catch (err) {
      deps.toast(err?.message || 'Không lưu được hình GeoGebra.', 'error');
    } finally {
      btn.disabled = false;
    }
  });
  document.getElementById('btn-ggb-studio-save-close')?.addEventListener('click', async (e) => {
    const btn = /** @type {HTMLButtonElement} */ (e.currentTarget);
    btn.disabled = true;
    try {
      await saveGeoGebraStudioToSlide({ closeAfter: true, alsoSyncStudent: false });
    } catch (err) {
      deps.toast(err?.message || 'Không lưu được hình GeoGebra.', 'error');
    } finally {
      btn.disabled = false;
    }
  });
  window.addEventListener('thkc:ggb-modal-closed', () => {
    if (presenterOpen && session.liveGeoGebra.active && session.liveGeoGebra.kind === 'external') {
      clearLiveGeoGebraState();
      broadcastToStudent(true);
    }
  });
}

function handlePresenterKeydown(e) {
  if (ggbStudioState.open) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeGeoGebraStudio();
    }
    return;
  }
  if (!presenterOpen) return;
  const tag = (/** @type {HTMLElement|null} */ (e.target)?.tagName || '').toLowerCase();
  if (tag === 'textarea' || tag === 'input' || tag === 'select' || /** @type {HTMLElement|null} */ (e.target)?.isContentEditable) {
    return;
  }

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) board?.redo();
    else board?.undo();
    syncUndoRedoButtons();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    board?.redo();
    syncUndoRedoButtons();
    return;
  }

  if (e.key === 'ArrowRight' || e.key === 'PageDown') {
    e.preventDefault();
    goToSlide(session.slideIndex + 1);
  } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
    e.preventDefault();
    goToSlide(session.slideIndex - 1);
  } else if (e.key.toLowerCase() === 'h') {
    e.preventDefault();
    document.getElementById('btn-pres-hint')?.click();
  } else if (e.key.toLowerCase() === 's') {
    e.preventDefault();
    document.getElementById('btn-pres-step-next')?.click();
  } else if (e.key.toLowerCase() === 'a') {
    e.preventDefault();
    document.getElementById('btn-pres-answer')?.click();
  } else if (e.key === 'Escape' && activePopover) {
    e.preventDefault();
    activePopover = '';
    renderToolPopover();
  }
}

/* Cho phép test kiểm tra trạng thái cục bộ trên localhost */
if (typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(window.location?.hostname || '')) {
  window.__thkcTeachingDebug = {
    getActiveDeck: () => activeDeck,
    getOfflineReport: () => activeOfflineReport,
    getToolkitReport: () => activeToolkitReport,
    downloadActiveDeckOffline: () => handleDownloadActiveDeckOffline(),
    downloadSharedGeoGebraToolkit: () => handleDownloadSharedGeoGebraToolkit(),
    verifyActiveDeckOffline: () => refreshOfflineStatusUI(),
    openGeoGebraStudio,
    saveGeoGebraStudioToSlide,
    closeGeoGebraStudio,
    openDockGeoGebraForSlide,
    closeDockGeoGebra,
    insertGeoGebraPresetToSlide,
    saveCurrentGeoGebraStepState,
    applyGeoGebraStepState,
    setDockGeoGebraAnnotating,
    getDockGgbState: () => ({ ...dockGgbState }),
    getSession: () => session,
    isSafeSingleScreen: () => safeSingleScreen,
    getChannelId: () => syncChannel?.channelId || '',
    getBoard: () => board,
    getInfBoard: () => infBoard,
    getGgbAnnotBoard: () => ggbAnnotBoard,
    openTeachingWithQuestions,
    exportPdf: (opts) => triggerDeckPdfExport(opts),
    restoreLastSession: () => restoreSavedPresenterSession(),
    startRemotePhoneSession,
    getRemoteHostInfo: () => remoteHost?.getInfo?.() || remoteHostInfo,
    revokeRemoteAll: () => remoteHost?.revokeAll?.(),
    listHistory: (cid) => listTeachingClassSessions(getCurrentTeacherUid(), cid),
  };
}
