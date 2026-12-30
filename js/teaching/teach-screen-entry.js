/* ==========================================================================
   js/teaching/teach-screen-entry.js — Màn hình Trình chiếu Công khai (CH-03 PRO)
   - Hoàn toàn tách khỏi dữ liệu riêng của Giáo viên: KHÔNG nạp Firebase,
     KHÔNG đọc IndexedDB bài giảng, KHÔNG có quyền truy cập ghi chú/đáp án ẩn.
   - Đồng bộ thời gian thực: Slide, Chia đôi Đề/Bảng vô hạn, Nền bảng, Dụng cụ
     hình học (thước/compa/đo góc), Laser, GeoGebra tương tác cạnh đề & phóng
     to/thu lại KHÔNG tải lại iframe, lớp viết chú thích trên GeoGebra.
   Dev by Thkc
   ========================================================================== */

import { STAGE_WIDTH, STAGE_HEIGHT, buildGeoGebraEmbedUrl, makeLocalId } from './teaching-model.js';
import { createStudentSyncReceiver } from './teaching-sync.js';
import { renderBoardSurface } from './teaching-board.js';
import { fitStageFrame, renderPublicSlideContent, syncStageOverlays, attachGeoGebraBase64Bridge } from './teaching-stage.js';

const params = new URLSearchParams(window.location.search);
const channelId = params.get('channel') || 'default';

const waitingWrap = document.getElementById('student-waiting-wrap');
const splitShell = document.getElementById('student-split-shell');
const leftPane = document.getElementById('student-left-pane');
const rightPane = document.getElementById('student-right-pane');
const viewportEl = document.getElementById('student-stage-viewport');
const frameEl = document.getElementById('student-stage-frame');
const contentEl = document.getElementById('student-stage-content');
const slideCanvas = /** @type {HTMLCanvasElement|null} */ (document.getElementById('student-ink-canvas'));
const infWrap = document.getElementById('student-inf-board-wrap');
const infCanvas = /** @type {HTMLCanvasElement|null} */ (document.getElementById('student-inf-canvas'));
const fsBtn = document.getElementById('btn-student-fullscreen');
const ggbDock = document.getElementById('student-ggb-modal');
const ggbTitleEl = document.getElementById('student-ggb-title');
const ggbFrame = /** @type {HTMLIFrameElement|null} */ (document.getElementById('student-ggb-iframe'));
const ggbAnnotCanvas = /** @type {HTMLCanvasElement|null} */ (document.getElementById('student-ggb-annot-canvas'));
const ggbCloseBtn = document.getElementById('btn-student-ggb-close');

const slideCtx = slideCanvas ? slideCanvas.getContext('2d') : null;
const infCtx = infCanvas ? infCanvas.getContext('2d') : null;
const ggbAnnotCtx = ggbAnnotCanvas ? ggbAnnotCanvas.getContext('2d') : null;

let lastPayload = null;
let lastSlideSignature = '';
let cleanupModalBridge = null;
let liveOverlaySessionId = '';
let liveOverlayApp = '';
let liveOverlayInstanceId = '';
let liveOverlayReady = false;
let lastAppliedXmlSig = '';
let pendingCommands = [];
const pendingStudioDeltas = [];

let liveSlideStroke = null;
let liveBoardStroke = null;
let liveGgbStroke = null;
let liveSlideLaser = [];
let liveBoardLaser = [];
let liveGgbLaser = [];
let laserFadeTimer = null;

const syncStats = {
  strokeEvents: 0,
  lastStrokeLatencyMs: null,
  maxStrokeLatencyMs: 0,
  ggbDeltaEvents: 0,
  lastGgbLatencyMs: null,
  maxGgbLatencyMs: 0,
  lastGgbApplyLatencyMs: null,
  laserEvents: 0,
  ggbIframeReloadCount: 0,
};

function ensureSlideCanvasSize() {
  if (!slideCanvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(STAGE_WIDTH * dpr);
  const h = Math.round(STAGE_HEIGHT * dpr);
  if (slideCanvas.width !== w || slideCanvas.height !== h) {
    slideCanvas.width = w;
    slideCanvas.height = h;
  }
}

function ensureInfCanvasSize() {
  if (!infCanvas || !infWrap || infWrap.hidden) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = infWrap.getBoundingClientRect();
  const w = Math.max(320, Math.round((r.width || STAGE_WIDTH) * dpr));
  const h = Math.max(240, Math.round((r.height || STAGE_HEIGHT) * dpr));
  if (infCanvas.width !== w || infCanvas.height !== h) {
    infCanvas.width = w;
    infCanvas.height = h;
  }
}

function ensureGgbAnnotCanvasSize() {
  if (!ggbAnnotCanvas || !ggbDock || ggbDock.hidden) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = ggbAnnotCanvas.getBoundingClientRect();
  const w = Math.max(320, Math.round((r.width || STAGE_WIDTH) * dpr));
  const h = Math.max(240, Math.round((r.height || STAGE_HEIGHT) * dpr));
  if (ggbAnnotCanvas.width !== w || ggbAnnotCanvas.height !== h) {
    ggbAnnotCanvas.width = w;
    ggbAnnotCanvas.height = h;
  }
}

function redrawSlideCanvas() {
  if (!lastPayload || !slideCanvas || !slideCtx) return;
  ensureSlideCanvasSize();
  const activeStrokes = lastPayload.scratchpad?.active
    ? (lastPayload.scratchpadStrokes || [])
    : (lastPayload.strokes || []);
  renderBoardSurface(slideCtx, slideCanvas.width, slideCanvas.height, {
    infinite: false,
    strokes: activeStrokes,
    liveStroke: liveSlideStroke || lastPayload.liveStroke || null,
    laserPoints: liveSlideLaser,
    instruments: lastPayload.layoutMode === 'slide' ? lastPayload.instruments : null,
  });
}

function redrawInfBoardCanvas() {
  if (!lastPayload || !infCanvas || !infCtx || !infWrap || infWrap.hidden) return;
  ensureInfCanvasSize();
  renderBoardSurface(infCtx, infCanvas.width, infCanvas.height, {
    infinite: true,
    bg: lastPayload.boardBg || 'grid',
    camera: lastPayload.boardCamera || { x: 0, y: 0, zoom: 1 },
    strokes: lastPayload.boardStrokes || [],
    liveStroke: liveBoardStroke,
    laserPoints: liveBoardLaser,
    instruments: lastPayload.layoutMode !== 'slide' ? lastPayload.instruments : null,
  });
}

function redrawGgbAnnotCanvas() {
  if (!lastPayload || !ggbAnnotCanvas || !ggbAnnotCtx || !ggbDock || ggbDock.hidden) return;
  ensureGgbAnnotCanvasSize();
  renderBoardSurface(ggbAnnotCtx, ggbAnnotCanvas.width, ggbAnnotCanvas.height, {
    infinite: false,
    strokes: lastPayload.ggbAnnotations || [],
    liveStroke: liveGgbStroke,
    laserPoints: liveGgbLaser,
  });
}

function scheduleLaserFade() {
  if (laserFadeTimer) clearTimeout(laserFadeTimer);
  laserFadeTimer = setTimeout(() => {
    const now = Date.now();
    liveSlideLaser = liveSlideLaser.filter((p) => !p.t || now - p.t < 720);
    liveBoardLaser = liveBoardLaser.filter((p) => !p.t || now - p.t < 720);
    liveGgbLaser = liveGgbLaser.filter((p) => !p.t || now - p.t < 720);
    redrawSlideCanvas();
    redrawInfBoardCanvas();
    redrawGgbAnnotCanvas();
    if (liveSlideLaser.length || liveBoardLaser.length || liveGgbLaser.length) {
      scheduleLaserFade();
    }
  }, 70);
}

function closeGgbOverlay() {
  if (!ggbDock || !ggbFrame) return;
  cleanupModalBridge?.();
  cleanupModalBridge = null;
  liveOverlaySessionId = '';
  liveOverlayApp = '';
  liveOverlayInstanceId = '';
  liveOverlayReady = false;
  lastAppliedXmlSig = '';
  pendingCommands = [];
  pendingStudioDeltas.length = 0;
  ggbFrame.src = 'about:blank';
  ggbDock.classList.remove('is-maximized');
  ggbDock.hidden = true;
}

function sendDeltaToStudentStudioFrame(delta) {
  if (!ggbFrame?.contentWindow || !liveOverlayInstanceId) return;
  try {
    ggbFrame.contentWindow.postMessage(
      {
        type: 'ggb-apply-delta',
        instanceId: liveOverlayInstanceId,
        op: delta.op,
        updates: delta.updates,
        xml: delta.xml,
        ts: delta.sentAt || Date.now(),
      },
      window.location.origin
    );
  } catch { /* ignore */ }
}

function sendCommandsToStudentFrame(commands) {
  if (!ggbFrame?.contentWindow || !liveOverlayInstanceId || !Array.isArray(commands) || !commands.length) return;
  try {
    ggbFrame.contentWindow.postMessage(
      {
        type: 'ggb-run-commands',
        instanceId: liveOverlayInstanceId,
        commands,
        clearFirst: false,
      },
      window.location.origin
    );
  } catch { /* ignore */ }
}

function applyLayoutFromPayload(payload) {
  if (!splitShell || !leftPane || !rightPane || !infWrap || !ggbDock) return;
  const mode = payload.layoutMode || 'slide';
  const ratio = Math.max(0.25, Math.min(0.75, Number(payload.splitRatio) || 0.48));
  const ggbActive = Boolean(payload.liveGeoGebra?.active);
  const ggbMax = ggbActive && (Boolean(payload.ggbMaximized) || mode === 'slide');
  const rightMode = payload.rightPaneMode === 'geogebra' && ggbActive ? 'geogebra' : 'board';

  splitShell.dataset.layout = mode;
  splitShell.style.setProperty('--teach-split-pct', `${Math.round(ratio * 100)}%`);

  leftPane.hidden = mode === 'board';
  // Right pane hiển thị khi chia đôi, bảng toàn màn, hoặc khi GeoGebra đang phóng to phủ toàn màn
  rightPane.hidden = mode === 'slide' && !ggbMax;
  infWrap.hidden = rightMode === 'geogebra' || (mode === 'slide' && ggbMax);
  ggbDock.hidden = !ggbActive;
  ggbDock.classList.toggle('is-maximized', ggbMax);
}

function syncLiveGeoGebraFromTeacher(liveGgb) {
  if (!ggbDock || !ggbFrame) return;
  if (!liveGgb?.active) {
    if (!ggbDock.hidden || liveOverlaySessionId) closeGgbOverlay();
    return;
  }

  const nextApp = liveGgb.app === '3d' ? '3d' : 'classic';
  const nextSessionId = String(liveGgb.sessionId || `${liveGgb.kind || ''}|${nextApp}|${liveGgb.file || ''}|${(liveGgb.base64 || '').length}`);
  if (ggbTitleEl) {
    ggbTitleEl.textContent = `${nextApp === '3d' ? 'GeoGebra 3D' : 'GeoGebra 2D'} · ${liveGgb.title || 'Mô hình tương tác'}`;
  }

  // Cùng phiên GeoGebra đang mở -> KHÔNG tải lại iframe (giữ nguyên khi phóng to/thu lại/kéo chia đôi!)
  if (liveOverlaySessionId === nextSessionId && liveOverlayApp === nextApp) {
    if (liveGgb.xml && !liveOverlayReady) {
      const xmlSig = `${liveGgb.xml.length}:${liveGgb.updatedAt}`;
      if (xmlSig !== lastAppliedXmlSig) {
        lastAppliedXmlSig = xmlSig;
        pendingStudioDeltas.length = 0;
        pendingStudioDeltas.push({ op: 'xml', xml: liveGgb.xml, sentAt: Date.now() });
      }
    }
    return;
  }

  cleanupModalBridge?.();
  cleanupModalBridge = null;
  pendingStudioDeltas.length = 0;
  pendingCommands = [];
  liveOverlaySessionId = nextSessionId;
  liveOverlayApp = nextApp;
  liveOverlayReady = false;
  lastAppliedXmlSig = '';

  if (liveGgb.kind === 'external' && liveGgb.viewerUrl) {
    liveOverlayInstanceId = '';
    ggbFrame.src = liveGgb.viewerUrl;
    syncStats.ggbIframeReloadCount += 1;
    return;
  }

  const instId = makeLocalId('stlive');
  liveOverlayInstanceId = instId;
  const embedMode = liveGgb.base64 ? 'base64' : (liveGgb.file ? 'file' : 'blank');
  ggbFrame.src = buildGeoGebraEmbedUrl({
    mode: embedMode,
    app: nextApp,
    file: embedMode === 'file' ? (liveGgb.file || '') : '',
    title: liveGgb.title || 'Mô hình GeoGebra',
    studio: false,
    embed: true,
    readonly: true,
    instanceId: instId,
  });
  syncStats.ggbIframeReloadCount += 1;
  if (embedMode === 'base64' && liveGgb.base64) {
    cleanupModalBridge = attachGeoGebraBase64Bridge(ggbFrame, liveGgb.base64, instId);
  }
  if (Array.isArray(liveGgb.commands) && liveGgb.commands.length && !liveGgb.xml && !liveGgb.base64) {
    pendingCommands = [...liveGgb.commands];
  }
  if (liveGgb.xml) {
    lastAppliedXmlSig = `${liveGgb.xml.length}:${liveGgb.updatedAt}`;
    pendingStudioDeltas.push({ op: 'xml', xml: liveGgb.xml, sentAt: Date.now() });
  }
}

ggbCloseBtn?.addEventListener('click', closeGgbOverlay);
window.addEventListener('message', (e) => {
  if (e.origin !== window.location.origin) return;
  if (e.data?.type === 'ggb-close') {
    closeGgbOverlay();
    return;
  }
  if (ggbFrame && e.source === ggbFrame.contentWindow) {
    if (e.data?.type === 'ggb-applet-ready' && (!liveOverlayInstanceId || e.data.instanceId === liveOverlayInstanceId)) {
      liveOverlayReady = true;
      if (pendingCommands.length) {
        const cmds = pendingCommands.splice(0, pendingCommands.length);
        sendCommandsToStudentFrame(cmds);
      }
      if (pendingStudioDeltas.length) {
        const list = pendingStudioDeltas.splice(0, pendingStudioDeltas.length);
        list.forEach((d) => sendDeltaToStudentStudioFrame(d));
      }
    } else if (e.data?.type === 'ggb-delta-applied' && Number(e.data.ts) > 0) {
      syncStats.lastGgbApplyLatencyMs = Math.max(0, Date.now() - Number(e.data.ts));
    }
  }
});

function handleLiveEvent(ev) {
  if (!ev || typeof ev !== 'object') return;
  const latencyMs = Number(ev.sentAt) > 0 ? Math.max(0, Date.now() - Number(ev.sentAt)) : 0;

  if (ev.type === 'LIVE_STROKE') {
    syncStats.strokeEvents += 1;
    syncStats.lastStrokeLatencyMs = latencyMs;
    if (latencyMs > syncStats.maxStrokeLatencyMs) syncStats.maxStrokeLatencyMs = latencyMs;
    if (!lastPayload) return;
    if (ev.target === 'board') {
      liveBoardStroke = ev.stroke || null;
      redrawInfBoardCanvas();
    } else if (ev.target === 'ggb') {
      liveGgbStroke = ev.stroke || null;
      redrawGgbAnnotCanvas();
    } else {
      liveSlideStroke = ev.stroke || null;
      lastPayload.liveStroke = ev.stroke || null;
      redrawSlideCanvas();
    }
    return;
  }

  if (ev.type === 'LIVE_LASER') {
    syncStats.laserEvents += 1;
    const pts = Array.isArray(ev.points) ? ev.points : [];
    if (ev.target === 'board') {
      liveBoardLaser = pts;
      redrawInfBoardCanvas();
    } else if (ev.target === 'ggb') {
      liveGgbLaser = pts;
      redrawGgbAnnotCanvas();
    } else {
      liveSlideLaser = pts;
      redrawSlideCanvas();
    }
    if (pts.length) scheduleLaserFade();
    return;
  }

  if (ev.type === 'LIVE_BOARD_CAMERA') {
    if (!lastPayload || !ev.camera) return;
    lastPayload.boardCamera = ev.camera;
    redrawInfBoardCanvas();
    return;
  }

  if (ev.type === 'LIVE_INSTRUMENTS') {
    if (!lastPayload) return;
    lastPayload.instruments = ev.instruments;
    if (ev.target === 'slide') redrawSlideCanvas();
    else redrawInfBoardCanvas();
    return;
  }

  if (ev.type === 'LIVE_GGB_DELTA') {
    syncStats.ggbDeltaEvents += 1;
    syncStats.lastGgbLatencyMs = latencyMs;
    if (latencyMs > syncStats.maxGgbLatencyMs) syncStats.maxGgbLatencyMs = latencyMs;
    if (ev.target === 'inline') {
      const inlineFrame = /** @type {HTMLIFrameElement|null} */ (contentEl?.querySelector('.teach-ggb-iframe'));
      if (inlineFrame?.contentWindow) {
        try {
          inlineFrame.contentWindow.postMessage(
            {
              type: 'ggb-apply-delta',
              instanceId: inlineFrame.dataset.ggbInstanceId || '',
              op: ev.op,
              updates: ev.updates,
              xml: ev.xml,
              ts: ev.sentAt || Date.now(),
            },
            window.location.origin
          );
        } catch { /* ignore */ }
      }
      return;
    }

    if (!ggbDock || ggbDock.hidden) return;
    if (ev.sessionId && liveOverlaySessionId && ev.sessionId !== liveOverlaySessionId) return;
    if (!liveOverlayReady) {
      if (ev.op === 'xml') pendingStudioDeltas.length = 0;
      pendingStudioDeltas.push(ev);
      return;
    }
    sendDeltaToStudentStudioFrame(ev);
  }
}

function applyPayload(payload) {
  lastPayload = payload;
  if (waitingWrap) waitingWrap.hidden = true;
  if (splitShell) splitShell.hidden = false;

  if (payload.theme === 'light' || payload.theme === 'dark') {
    document.documentElement.setAttribute('data-theme', payload.theme);
  }

  document.title = `${payload.deckTitle || 'Màn hình trình chiếu'} · Ôn tập THPT | Dev by Thkc`;

  const sig = JSON.stringify({
    id: payload.slide?.id,
    kind: payload.slide?.kind,
    title: payload.slide?.title,
    stem: payload.slide?.stem,
    body: payload.slide?.body,
    formula: payload.slide?.formula,
    image: payload.slide?.image,
    video: payload.slide?.video,
    geogebra: payload.slide?.geogebra,
    hint: payload.slide?.hint,
    steps: payload.slide?.steps,
    revealAnswer: payload.slide?.revealAnswer,
    options: payload.slide?.options,
    statements: payload.slide?.statements,
    revealedShortAnswer: payload.slide?.revealedShortAnswer,
    slideIndex: payload.slideIndex,
    totalSlides: payload.totalSlides,
    fontScale: payload.fontScale,
  });

  if (sig !== lastSlideSignature) {
    lastSlideSignature = sig;
    renderPublicSlideContent(contentEl, payload.slide, {
      deckTitle: payload.deckTitle,
      slideIndex: payload.slideIndex,
      totalSlides: payload.totalSlides,
      fontScale: payload.fontScale,
      studentReadOnly: true,
    });
  }

  syncStageOverlays(frameEl, payload);
  syncLiveGeoGebraFromTeacher(payload.liveGeoGebra);
  applyLayoutFromPayload(payload);
  fitStageFrame(viewportEl, frameEl, {
    zoom: payload.zoom,
    panX: payload.panX,
    panY: payload.panY,
  });

  liveSlideStroke = payload.liveStroke || null;
  redrawSlideCanvas();
  redrawInfBoardCanvas();
  redrawGgbAnnotCanvas();
}

const ro = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver(() => {
      if (!lastPayload) return;
      fitStageFrame(viewportEl, frameEl, {
        zoom: lastPayload.zoom,
        panX: lastPayload.panX,
        panY: lastPayload.panY,
      });
      redrawSlideCanvas();
      redrawInfBoardCanvas();
      redrawGgbAnnotCanvas();
    })
  : null;

if (ro) {
  if (viewportEl) ro.observe(viewportEl);
  if (infWrap) ro.observe(infWrap);
  if (ggbDock) ro.observe(ggbDock);
}

fsBtn?.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { /* ignore */ }
});

const receiver = createStudentSyncReceiver(channelId, applyPayload, handleLiveEvent);

window.addEventListener('beforeunload', () => {
  if (laserFadeTimer) clearTimeout(laserFadeTimer);
  receiver.destroy();
  ro?.disconnect();
});

// Phơi duy nhất trạng thái kiểm tra ở localhost cho test tự động (không chứa bí mật GV)
if (/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || '')) {
  Object.defineProperty(window, '__thkcStudentScreenState', {
    get: () => lastPayload,
    configurable: true,
  });
  Object.defineProperty(window, '__thkcStudentScreenStats', {
    get: () => ({
      ...syncStats,
      liveOverlayReady,
      liveOverlaySessionId,
      modalOpen: Boolean(ggbDock && !ggbDock.hidden),
      ggbMaximized: Boolean(ggbDock && ggbDock.classList.contains('is-maximized')),
      layoutMode: lastPayload?.layoutMode || 'slide',
      boardBg: lastPayload?.boardBg || 'grid',
    }),
    configurable: true,
  });
}
