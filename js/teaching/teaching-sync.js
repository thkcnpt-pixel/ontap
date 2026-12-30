/* ==========================================================================
   js/teaching/teaching-sync.js — Đồng bộ 2 cửa sổ GV ↔ HS & Chống lộ đáp án
   - Chế độ 2 cửa sổ: GV trình chiếu ở cửa sổ chính, cửa sổ Học sinh
     (`teach-screen.html`) chỉ nhận gói dữ liệu CÔNG KHAI đã qua bộ lọc
     whitelist `buildStudentPayload()`.
   - Tuyệt đối KHÔNG truyền `teacherNote`, `explanation`, `answer` chưa mở,
     `hint` chưa mở hoặc các `steps` chưa mở sang cửa sổ Học sinh.
   - Kênh đồng bộ: `BroadcastChannel` cùng nguồn (same-origin) + fallback
     `localStorage` storage event (không qua server, 0 chi phí).
   Dev by Thkc
   ========================================================================== */

import { parseSafeGeoGebraConfig, parseSafeVideoSource, sanitizeImageUrl } from './teaching-model.js';

const CHANNEL_PREFIX = 'thkc_teach_ch_';
const STORAGE_PREFIX = 'thkc_teach_sync_';

/** Các khóa tuyệt đối cấm xuất hiện ở bất kỳ cấp nào trong gói dữ liệu gửi cho màn hình trình chiếu. */
const FORBIDDEN_STUDENT_KEYS = new Set([
  'teacherNote',
  'explanation',
  'teacherUid',
  'rawAnswer',
  'correctAnswer',
  'answerKey',
  'privateDraft',
  'teacherDraft',
  'draft',
  'nextSlide',
  'teacherConsole',
  'hiddenSteps',
  'unrevealedHint',
]);

const SAFE_INTERNAL_GGB_RE = /^assets\/geogebra\/[a-zA-Z0-9_/-]+\.ggb$/;

/**
 * Lọc whitelist để tạo gói dữ liệu CÔNG KHAI duy nhất được phép gửi sang cửa sổ Học sinh.
 * @param {Object} deck
 * @param {Object} session
 * @returns {Object}
 */
export function buildStudentPayload(deck, session = {}) {
  const slides = Array.isArray(deck?.slides) ? deck.slides : [];
  const totalSlides = slides.length;
  const slideIndex = totalSlides > 0
    ? Math.max(0, Math.min(totalSlides - 1, Number(session.slideIndex) || 0))
    : 0;
  const slide = slides[slideIndex] || null;

  const revealHint = Boolean(session.revealHint);
  const revealedStepsCount = Math.max(0, Number(session.revealedSteps) || 0);
  const revealAnswer = Boolean(session.revealAnswer);

  let publicSlide = null;
  if (slide) {
    const allSteps = Array.isArray(slide.steps) ? slide.steps : [];
    const safeSteps = revealedStepsCount > 0 ? allSteps.slice(0, revealedStepsCount) : [];
    const safeHint = revealHint && slide.hint ? String(slide.hint) : '';

    if (slide.kind === 'theory') {
      const videoInfo = parseSafeVideoSource(session.resolvedVideoUrl || slide.videoUrl || '');
      const ggb = parseSafeGeoGebraConfig(slide.geogebra || null);
      publicSlide = {
        id: String(slide.id || ''),
        kind: 'theory',
        title: String(slide.title || ''),
        body: String(slide.body || ''),
        formula: String(slide.formula || ''),
        image: sanitizeImageUrl(session.resolvedImageUrl || slide.image || ''),
        imageCaption: String(slide.imageCaption || ''),
        video: videoInfo.kind === 'video' || videoInfo.kind === 'embed' ? videoInfo : null,
        geogebra: ggb
          ? {
              kind: ggb.kind || (ggb.base64 ? 'inline' : 'file'),
              app: ggb.app,
              title: ggb.title,
              file: ggb.kind === 'file' && SAFE_INTERNAL_GGB_RE.test(String(ggb.file || '')) ? String(ggb.file) : '',
              viewerUrl: ggb.viewerUrl,
              base64: ggb.base64 || '',
              updatedAt: ggb.updatedAt || 0,
            }
          : null,
        hint: safeHint,
        steps: safeSteps,
        totalSteps: allSteps.length,
        hasHint: Boolean(slide.hint),
      };
    } else {
      const qType = slide.questionType === 'truefalse' ? 'truefalse' : (slide.questionType === 'short' ? 'short' : 'mcq');
      const ggb = parseSafeGeoGebraConfig(slide.geogebra || null);

      const safeOptions = (Array.isArray(slide.options) ? slide.options : []).map((opt, idx) => {
        const item = {
          label: String(opt?.label || String.fromCharCode(65 + idx)),
          text: String(opt?.text || ''),
          image: sanitizeImageUrl(opt?.image || ''),
        };
        if (revealAnswer && qType === 'mcq' && Number.isInteger(slide.answer) && opt.index === slide.answer) {
          item.isCorrect = true;
        }
        return item;
      });

      const tfAnsMap = slide.answer && typeof slide.answer === 'object' ? slide.answer : {};
      const safeStatements = (Array.isArray(slide.statements) ? slide.statements : []).map((st, idx) => {
        const sid = String(st?.id || String.fromCharCode(97 + idx)).toLowerCase();
        const item = {
          id: sid,
          text: String(st?.text || ''),
        };
        if (revealAnswer && qType === 'truefalse' && typeof tfAnsMap[sid] === 'boolean') {
          item.revealedTruth = tfAnsMap[sid];
        }
        return item;
      });

      const shortAnsList = Array.isArray(slide.answer)
        ? slide.answer.map(String).filter(Boolean)
        : (slide.answer ? [String(slide.answer)] : []);

      const rawStim = slide.stimulus && typeof slide.stimulus === 'object' ? slide.stimulus : null;
      const safeStimulus = rawStim && (rawStim.content || rawStim.instruction || rawStim.title || rawStim.image)
        ? {
            title: String(rawStim.title || ''),
            instruction: String(rawStim.instruction || ''),
            content: String(rawStim.content || ''),
            image: sanitizeImageUrl(rawStim.image || ''),
          }
        : null;

      publicSlide = {
        id: String(slide.id || ''),
        kind: 'question',
        title: String(slide.title || ''),
        questionType: qType,
        part: Number(slide.part) || 1,
        ...(slide.groupId ? { groupId: String(slide.groupId) } : {}),
        ...(Number.isInteger(slide.groupRefNum) ? { groupRefNum: slide.groupRefNum } : {}),
        ...(Number.isInteger(slide.groupRefStart) ? { groupRefStart: slide.groupRefStart } : {}),
        ...(Number.isInteger(slide.groupRefEnd) ? { groupRefEnd: slide.groupRefEnd } : {}),
        ...(safeStimulus ? { stimulus: safeStimulus } : {}),
        stem: String(slide.stem || ''),
        image: sanitizeImageUrl(slide.image || ''),
        options: safeOptions,
        statements: safeStatements,
        geogebra: ggb
          ? {
              kind: ggb.kind || (ggb.base64 ? 'inline' : 'file'),
              app: ggb.app,
              title: ggb.title,
              file: ggb.kind === 'file' && SAFE_INTERNAL_GGB_RE.test(String(ggb.file || '')) ? String(ggb.file) : '',
              viewerUrl: ggb.viewerUrl,
              base64: ggb.base64 || '',
              updatedAt: ggb.updatedAt || 0,
            }
          : null,
        hint: safeHint,
        steps: safeSteps,
        totalSteps: allSteps.length,
        hasHint: Boolean(slide.hint),
        revealAnswer,
        revealedShortAnswer: revealAnswer && qType === 'short' ? shortAnsList : [],
      };
    }
  }

  return {
    type: 'SYNC_STATE',
    seq: Number(session.seq) || Date.now(),
    deckTitle: String(deck?.title || 'Bài giảng'),
    slideIndex,
    totalSlides,
    theme: session.theme === 'light' ? 'light' : 'dark',
    fontScale: clampNum(session.fontScale, 0.85, 1.4, 1),
    zoom: clampNum(session.zoom, 0.5, 3, 1),
    panX: clampNum(session.panX, -1200, 1200, 0),
    panY: clampNum(session.panY, -800, 800, 0),
    layoutMode: ['slide', 'split', 'board'].includes(session.layoutMode) ? session.layoutMode : 'slide',
    splitRatio: clampNum(session.splitRatio, 0.25, 0.75, 0.48),
    rightPaneMode: session.rightPaneMode === 'geogebra' ? 'geogebra' : 'board',
    boardBg: ['dark', 'green', 'white', 'grid'].includes(session.boardBg) ? session.boardBg : (slide?.boardBg || 'grid'),
    boardCamera: {
      x: clampNum(session.boardCamera?.x ?? slide?.boardCamera?.x, -20000, 20000, 0),
      y: clampNum(session.boardCamera?.y ?? slide?.boardCamera?.y, -20000, 20000, 0),
      zoom: clampNum(session.boardCamera?.zoom ?? slide?.boardCamera?.zoom, 0.25, 4, 1),
    },
    boardStrokes: Array.isArray(slide?.boardStrokes) ? cloneStrokesPublic(slide.boardStrokes, true) : [],
    instruments: sanitizeInstrumentsPublic(session.instruments),
    ggbMaximized: Boolean(session.ggbMaximized),
    ggbAnnotations: Array.isArray(session.ggbAnnotations) ? cloneStrokesPublic(session.ggbAnnotations) : [],
    scratchpad: {
      active: Boolean(session.scratchpad?.active),
      bg: ['blank', 'grid', 'lined', 'chalkboard'].includes(session.scratchpad?.bg)
        ? session.scratchpad.bg
        : 'grid',
    },
    curtain: {
      mode: ['off', 'top', 'bottom', 'full'].includes(session.curtain?.mode)
        ? session.curtain.mode
        : 'off',
      ratio: clampNum(session.curtain?.ratio, 0.05, 1, 0.5),
    },
    timer: session.timer?.visible
      ? {
          visible: true,
          remainingSec: Math.max(0, Math.round(Number(session.timer.remainingSec) || 0)),
          totalSec: Math.max(0, Math.round(Number(session.timer.totalSec) || 0)),
          running: Boolean(session.timer.running),
          finished: Boolean(session.timer.finished),
        }
      : { visible: false },
    picker: session.picker?.visible
      ? {
          visible: true,
          spinning: Boolean(session.picker.spinning),
          selectedLabel: String(session.picker.selectedLabel || '').slice(0, 80),
          poolName: String(session.picker.poolName || '').slice(0, 80),
        }
      : { visible: false },
    strokes: Array.isArray(slide?.strokes) ? cloneStrokesPublic(slide.strokes) : [],
    scratchpadStrokes: session.scratchpad?.active && Array.isArray(slide?.scratchpadStrokes)
      ? cloneStrokesPublic(slide.scratchpadStrokes)
      : [],
    liveStroke: session.liveStroke ? cloneSingleStroke(session.liveStroke) : null,
    liveGeoGebra: session.liveGeoGebra?.active
      ? {
          active: true,
          sessionId: String(session.liveGeoGebra.sessionId || '').slice(0, 64),
          kind: ['inline', 'file', 'blank', 'preset', 'external'].includes(session.liveGeoGebra.kind)
            ? session.liveGeoGebra.kind
            : (session.liveGeoGebra.base64 ? 'inline' : (session.liveGeoGebra.file ? 'file' : 'blank')),
          app: session.liveGeoGebra.app === '3d' ? '3d' : 'classic',
          title: String(session.liveGeoGebra.title || 'Mô hình GeoGebra').slice(0, 120),
          file: SAFE_INTERNAL_GGB_RE.test(String(session.liveGeoGebra.file || ''))
            ? String(session.liveGeoGebra.file)
            : '',
          viewerUrl: session.liveGeoGebra.kind === 'external'
            ? String(session.liveGeoGebra.viewerUrl || '')
            : '',
          base64: String(session.liveGeoGebra.base64 || ''),
          commands: Array.isArray(session.liveGeoGebra.commands)
            ? session.liveGeoGebra.commands.map((c) => String(c || '').slice(0, 200)).filter(Boolean).slice(0, 80)
            : [],
          xml: String(session.liveGeoGebra.xml || ''),
          updatedAt: Number(session.liveGeoGebra.updatedAt) || Date.now(),
        }
      : { active: false },
    slide: publicSlide,
  };
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeInstrumentsPublic(inst) {
  if (!inst || typeof inst !== 'object') return null;
  return {
    ruler: inst.ruler?.visible
      ? {
          visible: true,
          x: clampNum(inst.ruler.x, -50, 50, 0.5),
          y: clampNum(inst.ruler.y, -50, 50, 0.55),
          angle: clampNum(inst.ruler.angle, -Math.PI * 2, Math.PI * 2, 0),
          length: clampNum(inst.ruler.length, 0.15, 1.2, 0.42),
        }
      : { visible: false },
    compass: inst.compass?.visible
      ? {
          visible: true,
          cx: clampNum(inst.compass.cx, -50, 50, 0.5),
          cy: clampNum(inst.compass.cy, -50, 50, 0.48),
          radius: clampNum(inst.compass.radius, 0.04, 0.8, 0.16),
          angle: clampNum(inst.compass.angle, -Math.PI * 2, Math.PI * 2, 0),
        }
      : { visible: false },
    protractor: inst.protractor?.visible
      ? {
          visible: true,
          cx: clampNum(inst.protractor.cx, -50, 50, 0.5),
          cy: clampNum(inst.protractor.cy, -50, 50, 0.62),
          radius: clampNum(inst.protractor.radius, 0.08, 0.6, 0.19),
          angle: clampNum(inst.protractor.angle, -Math.PI * 2, Math.PI * 2, 0),
          measureDeg: clampNum(inst.protractor.measureDeg, 0, 180, 60),
        }
      : { visible: false },
  };
}

function cloneSingleStroke(st, unbounded = false) {
  if (!st || typeof st !== 'object') return null;
  const minC = unbounded ? -80 : -0.5;
  const maxC = unbounded ? 80 : 1.5;
  return {
    id: String(st.id || ''),
    tool: String(st.tool || 'pen'),
    shape: st.shape ? String(st.shape) : undefined,
    color: String(st.color || '#ef4444'),
    widthRatio: clampNum(st.widthRatio, 0.0005, 0.08, 0.003),
    alpha: clampNum(st.alpha, 0.05, 1, 1),
    points: Array.isArray(st.points)
      ? st.points.map((pt) => ({
          x: clampNum(pt.x, minC, maxC, 0),
          y: clampNum(pt.y, minC, maxC, 0),
          p: clampNum(pt.p, 0.1, 1, 0.5),
        }))
      : [],
  };
}

function cloneStrokesPublic(list, unbounded = false) {
  return list.map((st) => cloneSingleStroke(st, unbounded)).filter(Boolean);
}

/**
 * Kiểm định an ninh tĩnh/động: chứng minh gói dữ liệu Học sinh không chứa bất kỳ
 * bí mật GV (`teacherNote`, `explanation`) hay đáp án/gợi ý/bước giải chưa được mở.
 * @param {Object} payload
 * @param {Object} [originalSlide]
 * @param {{ revealHint?: boolean, revealedSteps?: number, revealAnswer?: boolean }} [revealState]
 * @returns {{ ok: boolean, violations: string[] }}
 */
export function inspectStudentPayloadForLeaks(payload, originalSlide = null, revealState = {}) {
  const violations = [];

  const walk = (node, pathStr) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((item, idx) => walk(item, `${pathStr}[${idx}]`));
      return;
    }
    for (const [k, v] of Object.entries(node)) {
      const nextPath = pathStr ? `${pathStr}.${k}` : k;
      if (FORBIDDEN_STUDENT_KEYS.has(k)) {
        violations.push(`Khóa cấm xuất hiện: ${nextPath}`);
      }
      if (k === 'answer') {
        violations.push(`Trường answer thô xuất hiện: ${nextPath}`);
      }
      walk(v, nextPath);
    }
  };
  walk(payload, '');

  const s = payload?.slide;
  if (s && originalSlide) {
    if (!revealState.revealHint && s.hint) {
      violations.push('Lộ gợi ý khi revealHint=false');
    }
    const maxSteps = Math.max(0, Number(revealState.revealedSteps) || 0);
    if (Array.isArray(s.steps) && s.steps.length > maxSteps) {
      violations.push(`Lộ quá số bước giải (${s.steps.length} > ${maxSteps})`);
    }
    if (!revealState.revealAnswer) {
      if (s.revealAnswer) violations.push('Cờ revealAnswer=true khi chưa mở');
      if (Array.isArray(s.options) && s.options.some((o) => 'isCorrect' in o)) {
        violations.push('Lộ isCorrect trên phương án MCQ khi chưa mở đáp án');
      }
      if (Array.isArray(s.statements) && s.statements.some((st) => 'revealedTruth' in st)) {
        violations.push('Lộ revealedTruth trên mệnh đề Đ/S khi chưa mở đáp án');
      }
      if (Array.isArray(s.revealedShortAnswer) && s.revealedShortAnswer.length > 0) {
        violations.push('Lộ đáp án trả lời ngắn khi chưa mở đáp án');
      }
    }
    if (originalSlide.teacherNote && originalSlide.teacherNote.trim().length >= 4) {
      const serialized = JSON.stringify(payload);
      if (serialized.includes(originalSlide.teacherNote.trim())) {
        violations.push('Nội dung teacherNote xuất hiện trong gói gửi HS');
      }
    }
  }

  if (!payload?.scratchpad?.active && Array.isArray(payload?.scratchpadStrokes) && payload.scratchpadStrokes.length > 0) {
    violations.push('Gửi nét bảng nháp khi bảng nháp đang tắt');
  }

  return { ok: violations.length === 0, violations };
}

function sanitizeGeoGebraDeltaPublic(delta) {
  if (!delta || typeof delta !== 'object') return null;
  const op = delta.op === 'xml' ? 'xml' : (delta.op === 'updates' ? 'updates' : '');
  if (!op) return null;
  const target = delta.target === 'inline' ? 'inline' : 'studio';
  const sessionId = String(delta.sessionId || '').slice(0, 64);
  const sentAt = Number(delta.sentAt) || Date.now();
  if (op === 'xml') {
    const xml = typeof delta.xml === 'string' ? delta.xml : '';
    if (xml.length < 20) return null;
    return { sessionId, target, op: 'xml', xml, sentAt };
  }
  const updates = (Array.isArray(delta.updates) ? delta.updates : [])
    .map((u) => {
      if (!u || typeof u !== 'object' || typeof u.name !== 'string') return null;
      const name = u.name.slice(0, 80);
      if (u.op === 'value' && Number.isFinite(Number(u.value))) {
        return { op: 'value', name, value: Number(u.value) };
      }
      if (u.op === 'coords' && Number.isFinite(Number(u.x)) && Number.isFinite(Number(u.y))) {
        return { op: 'coords', name, x: Number(u.x), y: Number(u.y) };
      }
      if (u.op === 'coords3d' && Number.isFinite(Number(u.x)) && Number.isFinite(Number(u.y)) && Number.isFinite(Number(u.z))) {
        return { op: 'coords3d', name, x: Number(u.x), y: Number(u.y), z: Number(u.z) };
      }
      return null;
    })
    .filter(Boolean);
  if (!updates.length) return null;
  return { sessionId, target, op: 'updates', updates, sentAt };
}

/**
 * Tạo kênh phát sóng từ cửa sổ Giáo viên sang màn hình trình chiếu cùng nguồn.
 * @param {string} channelId
 * @param {(msg: Object) => void} [onStudentEvent]
 */
export function createTeacherSyncChannel(channelId, onStudentEvent = () => {}) {
  const cleanId = String(channelId || '').replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  const bcName = CHANNEL_PREFIX + cleanId;
  const lsKey = STORAGE_PREFIX + cleanId;
  const lsLiveKey = `${lsKey}_live`;
  let bc = null;
  let seq = 0;
  let liveSeq = 0;
  let persistTimer = 0;
  let lastPacketToPersist = null;

  const persistSnapshotNow = (packet) => {
    if (!packet) return;
    try {
      localStorage.setItem(lsKey, JSON.stringify(packet));
    } catch { /* ignore quota */ }
  };

  const handleIncoming = (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'STUDENT_READY' || msg.type === 'STUDENT_PING' || msg.type === 'STUDENT_CLOSED') {
      onStudentEvent(msg);
    }
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(bcName);
      bc.onmessage = (ev) => handleIncoming(ev.data);
    } catch {
      bc = null;
    }
  }

  const onStorage = (ev) => {
    if (ev.key !== `${lsKey}_ack` || !ev.newValue) return;
    try {
      handleIncoming(JSON.parse(ev.newValue));
    } catch { /* ignore */ }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  return {
    channelId: cleanId,
    send(payload, { immediatePersist = false } = {}) {
      seq += 1;
      const packet = { ...payload, seq, sentAt: Date.now() };
      if (bc) {
        try { bc.postMessage(packet); } catch { /* ignore */ }
      }
      lastPacketToPersist = packet;
      if (!bc || immediatePersist) {
        if (persistTimer) {
          clearTimeout(persistTimer);
          persistTimer = 0;
        }
        persistSnapshotNow(packet);
      } else if (!persistTimer) {
        persistTimer = setTimeout(() => {
          persistTimer = 0;
          persistSnapshotNow(lastPacketToPersist);
        }, 50);
      }
    },
    sendLiveStroke(liveStroke, { scratchpadActive = false, target = 'slide' } = {}) {
      liveSeq += 1;
      const packet = {
        type: 'LIVE_STROKE',
        seq: liveSeq,
        sentAt: Date.now(),
        target: ['slide', 'board', 'ggb'].includes(target) ? target : 'slide',
        scratchpadActive: Boolean(scratchpadActive),
        stroke: liveStroke ? cloneSingleStroke(liveStroke, target === 'board') : null,
      };
      if (bc) {
        try { bc.postMessage(packet); } catch { /* ignore */ }
      } else {
        try { localStorage.setItem(lsLiveKey, JSON.stringify(packet)); } catch { /* ignore */ }
      }
    },
    sendLiveLaser(points, target = 'slide') {
      liveSeq += 1;
      const unbounded = target === 'board';
      const minC = unbounded ? -80 : -0.5;
      const maxC = unbounded ? 80 : 1.5;
      const safePts = (Array.isArray(points) ? points : []).slice(-36).map((p) => ({
        x: clampNum(p.x, minC, maxC, 0),
        y: clampNum(p.y, minC, maxC, 0),
        t: Number(p.t) || Date.now(),
      }));
      const packet = {
        type: 'LIVE_LASER',
        seq: liveSeq,
        sentAt: Date.now(),
        target: ['slide', 'board', 'ggb'].includes(target) ? target : 'slide',
        points: safePts,
      };
      if (bc) {
        try { bc.postMessage(packet); } catch { /* ignore */ }
      }
    },
    sendLiveBoardCamera(camera) {
      liveSeq += 1;
      const packet = {
        type: 'LIVE_BOARD_CAMERA',
        seq: liveSeq,
        sentAt: Date.now(),
        camera: {
          x: clampNum(camera?.x, -20000, 20000, 0),
          y: clampNum(camera?.y, -20000, 20000, 0),
          zoom: clampNum(camera?.zoom, 0.25, 4, 1),
        },
      };
      if (bc) {
        try { bc.postMessage(packet); } catch { /* ignore */ }
      }
    },
    sendLiveInstruments(instruments, target = 'board') {
      liveSeq += 1;
      const packet = {
        type: 'LIVE_INSTRUMENTS',
        seq: liveSeq,
        sentAt: Date.now(),
        target: target === 'slide' ? 'slide' : 'board',
        instruments: sanitizeInstrumentsPublic(instruments),
      };
      if (bc) {
        try { bc.postMessage(packet); } catch { /* ignore */ }
      }
    },
    sendLiveGeoGebraDelta(delta) {
      const safe = sanitizeGeoGebraDeltaPublic(delta);
      if (!safe) return;
      liveSeq += 1;
      const packet = {
        type: 'LIVE_GGB_DELTA',
        seq: liveSeq,
        ...safe,
      };
      if (bc) {
        try { bc.postMessage(packet); } catch { /* ignore */ }
      } else {
        try { localStorage.setItem(lsLiveKey, JSON.stringify(packet)); } catch { /* ignore */ }
      }
    },
    destroy() {
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = 0;
      }
      if (bc) {
        try { bc.close(); } catch { /* ignore */ }
        bc = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage);
      }
      try {
        localStorage.removeItem(lsKey);
        localStorage.removeItem(lsLiveKey);
        localStorage.removeItem(`${lsKey}_ack`);
      } catch { /* ignore */ }
    },
  };
}

/**
 * Tạo kênh nhận cho màn hình trình chiếu (`teach-screen.html`).
 * @param {string} channelId
 * @param {(payload: Object) => void} onState
 * @param {(ev: Object) => void} [onLiveEvent]
 */
export function createStudentSyncReceiver(channelId, onState, onLiveEvent = () => {}) {
  const cleanId = String(channelId || '').replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  const bcName = CHANNEL_PREFIX + cleanId;
  const lsKey = STORAGE_PREFIX + cleanId;
  const lsLiveKey = `${lsKey}_live`;
  let bc = null;
  let lastSeq = -1;
  let lastLiveSeq = -1;

  const accept = (packet) => {
    if (!packet || typeof packet !== 'object') return;
    if (packet.type === 'SYNC_STATE') {
      const s = Number(packet.seq) || 0;
      if (s > 0 && s <= lastSeq) return;
      lastSeq = s;
      onState?.(packet);
      return;
    }
    if (
      packet.type === 'LIVE_STROKE'
      || packet.type === 'LIVE_GGB_DELTA'
      || packet.type === 'LIVE_LASER'
      || packet.type === 'LIVE_BOARD_CAMERA'
      || packet.type === 'LIVE_INSTRUMENTS'
    ) {
      const s = Number(packet.seq) || 0;
      if (s > 0 && s <= lastLiveSeq) return;
      lastLiveSeq = s;
      onLiveEvent?.(packet);
    }
  };

  const postAck = (type) => {
    const msg = { type, channelId: cleanId, ts: Date.now() };
    if (bc) {
      try { bc.postMessage(msg); } catch { /* ignore */ }
    }
    try {
      localStorage.setItem(`${lsKey}_ack`, JSON.stringify(msg));
    } catch { /* ignore */ }
  };

  if (typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(bcName);
      bc.onmessage = (ev) => accept(ev.data);
    } catch {
      bc = null;
    }
  }

  const onStorage = (ev) => {
    if ((ev.key !== lsKey && ev.key !== lsLiveKey) || !ev.newValue) return;
    try {
      accept(JSON.parse(ev.newValue));
    } catch { /* ignore */ }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  // Đọc snapshot hiện có nếu giáo viên đã gửi trước khi cửa sổ tải xong
  try {
    const existing = localStorage.getItem(lsKey);
    if (existing) accept(JSON.parse(existing));
  } catch { /* ignore */ }

  postAck('STUDENT_READY');

  return {
    notifyReady: () => postAck('STUDENT_READY'),
    notifyClosed: () => postAck('STUDENT_CLOSED'),
    destroy() {
      postAck('STUDENT_CLOSED');
      if (bc) {
        try { bc.close(); } catch { /* ignore */ }
        bc = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage);
      }
    },
  };
}
