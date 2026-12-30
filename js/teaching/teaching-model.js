/* ==========================================================================
   js/teaching/teaching-model.js — Mô hình dữ liệu Bài giảng & Slide (CH-03)
   - Chuyển đề có sẵn (MCQ / Đúng-Sai / Trả lời ngắn) sang slide giảng dạy.
   - Hỗ trợ ghép câu từ nhiều đề, trang lý thuyết (văn bản, công thức KaTeX,
     ảnh, video, GeoGebra), tách bước giải, nhân bản & sắp xếp trang.
   - Tách bạch rõ nội dung công khai và phần riêng của GV (đáp án, ghi chú).
   Dev by Thkc
   ========================================================================== */

import { isSafeResourceUrl } from '../core/dom.js';

export const STAGE_WIDTH = 1280;
export const STAGE_HEIGHT = 720;
export const DECK_SCHEMA_VERSION = 2;

export const BOARD_BACKGROUNDS = [
  { id: 'dark', label: 'Nền đen', swatch: '#0f172a' },
  { id: 'green', label: 'Bảng xanh', swatch: '#143628' },
  { id: 'white', label: 'Nền trắng', swatch: '#ffffff' },
  { id: 'grid', label: 'Ô ly', swatch: '#1e293b' },
];

const VALID_BOARD_BGS = new Set(['dark', 'green', 'white', 'grid']);

/**
 * Chuẩn hóa 1 đối tượng hình GeoGebra gắn vào slide (hỗ trợ nhiều hình/câu,
 * trạng thái theo từng bước và lớp nét viết chú thích riêng của từng hình).
 * @param {Object|string|null} raw
 * @param {number} [idx=0]
 */
export function normalizeGeoGebraFigure(raw, idx = 0) {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const parsed = parseSafeGeoGebraConfig(raw);
    if (!parsed) return null;
    return {
      id: makeLocalId('ggbfig'),
      ...parsed,
      presetId: '',
      commands: [],
      stepStates: {},
      annotations: [],
    };
  }
  if (typeof raw !== 'object') return null;

  const id = String(raw.id || makeLocalId('ggbfig'));
  const app = raw.app === '3d' ? '3d' : 'classic';
  const title = String(raw.title || `Mô hình ${idx + 1}`).trim().slice(0, 120);
  const presetId = String(raw.presetId || '').trim().slice(0, 80);
  const commands = Array.isArray(raw.commands)
    ? raw.commands.map((c) => String(c || '').trim()).filter(Boolean).slice(0, 80)
    : [];

  const cleanStepStates = {};
  if (raw.stepStates && typeof raw.stepStates === 'object') {
    for (const [k, v] of Object.entries(raw.stepStates)) {
      const sk = String(k).slice(0, 16);
      if (v && typeof v === 'object') {
        cleanStepStates[sk] = {
          label: String(v.label || `Bước ${sk}`).slice(0, 80),
          xml: typeof v.xml === 'string' ? v.xml : '',
          base64: typeof v.base64 === 'string' ? v.base64 : '',
          commands: Array.isArray(v.commands) ? v.commands.map(String).filter(Boolean).slice(0, 30) : [],
          updatedAt: Number(v.updatedAt) || 0,
        };
      }
    }
  }

  const annotations = Array.isArray(raw.annotations) ? raw.annotations : [];

  // 1) Hình khởi tạo từ Kho mô hình thật (commands) hoặc khung trống chưa lưu base64/file
  if (!raw.base64 && !raw.file && (commands.length || raw.kind === 'preset' || raw.kind === 'blank')) {
    return {
      id,
      kind: commands.length ? 'preset' : 'blank',
      file: '',
      base64: '',
      app,
      title,
      presetId,
      commands,
      updatedAt: Number(raw.updatedAt) || Date.now(),
      viewerUrl: `geogebra.html?mode=blank&app=${encodeURIComponent(app)}&title=${encodeURIComponent(title)}&embed=1`,
      stepStates: cleanStepStates,
      annotations,
    };
  }

  // 2) Hình dựng trực tiếp (base64) hoặc có file/link hợp lệ
  const parsed = parseSafeGeoGebraConfig(raw, app, title);
  if (parsed) {
    return {
      id,
      ...parsed,
      presetId,
      commands,
      stepStates: cleanStepStates,
      annotations,
    };
  }

  return null;
}

export function normalizeBoardCamera(raw) {
  const x = Number(raw?.x);
  const y = Number(raw?.y);
  const z = Number(raw?.zoom);
  return {
    x: Number.isFinite(x) ? Math.max(-20000, Math.min(20000, x)) : 0,
    y: Number.isFinite(y) ? Math.max(-20000, Math.min(20000, y)) : 0,
    zoom: Number.isFinite(z) ? Math.max(0.25, Math.min(4, z)) : 1,
  };
}

const OPT_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];

/**
 * Tạo ID ngẫu nhiên ngắn gọn, ổn định (không dùng thông tin cá nhân).
 * @param {string} [prefix='id']
 * @returns {string}
 */
export function makeLocalId(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Chuẩn hóa chuỗi an toàn.
 * @param {any} val
 * @returns {string}
 */
function asText(val) {
  if (val === null || val === undefined) return '';
  if (Array.isArray(val)) return val.map(asText).filter(Boolean).join(' ; ');
  if (typeof val === 'object') return String(val.text ?? val.label ?? val.content ?? val.value ?? '');
  return String(val);
}

/**
 * Kiểm tra đường dẫn ảnh an toàn.
 * @param {string} url
 * @returns {string}
 */
export function sanitizeImageUrl(url) {
  const clean = String(url || '').trim();
  if (!clean) return '';
  if (/^blob:https?:\/\//i.test(clean)) return clean;
  return isSafeResourceUrl(clean, { allowDataImage: true }) ? clean : '';
}

/**
 * Phân tích & kiểm tra nguồn video an toàn (YouTube nocookie, Vimeo, MP4/WebM/Ogg, blob cục bộ).
 * @param {string} rawUrl
 * @returns {{ kind: 'none'|'video'|'embed'|'invalid', src: string, label: string }}
 */
export function parseSafeVideoSource(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return { kind: 'none', src: '', label: '' };
  if (/^(javascript|vbscript|file|data):/i.test(clean)) {
    return { kind: 'invalid', src: '', label: 'Đường dẫn video không an toàn' };
  }
  if (/^blob:/i.test(clean)) {
    return { kind: 'video', src: clean, label: 'Video cục bộ' };
  }

  // YouTube
  const ytMatch = clean.match(
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i
  );
  if (ytMatch) {
    return {
      kind: 'embed',
      src: `https://www.youtube-nocookie.com/embed/${ytMatch[1]}?rel=0`,
      label: 'YouTube',
    };
  }

  // Vimeo
  const vimeoMatch = clean.match(/vimeo\.com\/(?:video\/)?(\d{6,14})/i);
  if (vimeoMatch) {
    return {
      kind: 'embed',
      src: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
      label: 'Vimeo',
    };
  }

  // Video trực tiếp https hoặc tài nguyên nội bộ
  if (/^https?:\/\/.+\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(clean) || /^(\.\/|assets\/).+\.(mp4|webm|ogg)$/i.test(clean)) {
    return { kind: 'video', src: clean, label: 'Video trực tiếp' };
  }

  return { kind: 'invalid', src: '', label: 'Chỉ hỗ trợ MP4/WebM/Ogg, YouTube hoặc Vimeo' };
}

/**
 * Chuẩn hóa cấu hình GeoGebra sang URL an toàn (hỗ trợ cả hình dựng trực tiếp base64,
 * tệp .ggb nội bộ và link geogebra.org).
 * @param {string|{kind?: string, file?: string, base64?: string, app?: string, title?: string, viewerUrl?: string, updatedAt?: number}|null} rawInput
 * @param {string} [app='classic']
 * @param {string} [title='Mô hình GeoGebra']
 * @returns {{ kind: 'inline'|'file'|'external', file: string, base64?: string, app: 'classic'|'3d', title: string, viewerUrl: string, updatedAt?: number } | null}
 */
export function parseSafeGeoGebraConfig(rawInput, app = 'classic', title = 'Mô hình GeoGebra') {
  if (!rawInput) return null;
  let file = '';
  let base64 = '';
  let resolvedApp = app === '3d' ? '3d' : 'classic';
  let resolvedTitle = String(title || 'Mô hình GeoGebra').trim();
  let updatedAt = 0;

  if (typeof rawInput === 'object') {
    file = String(rawInput.file || '').trim();
    base64 = String(rawInput.base64 || '').replace(/\s+/g, '');
    if (rawInput.app === '3d') resolvedApp = '3d';
    if (rawInput.title) resolvedTitle = String(rawInput.title).trim();
    updatedAt = Number(rawInput.updatedAt) || 0;
    if (!file && !base64 && rawInput.viewerUrl) {
      file = String(rawInput.viewerUrl).trim();
    }
  } else {
    file = String(rawInput).trim();
  }

  // 1) Hình dựng trực tiếp đã lưu dưới dạng ggbBase64 (tạo mới 2D/3D hoặc chỉnh sửa từ .ggb)
  if (base64 && /^[A-Za-z0-9+/=]{20,}$/.test(base64)) {
    return {
      kind: 'inline',
      file: file && !/^(javascript|vbscript|data|file):/i.test(file) ? file : '',
      base64,
      app: resolvedApp,
      title: resolvedTitle,
      updatedAt: updatedAt || Date.now(),
      viewerUrl: `geogebra.html?mode=base64&app=${encodeURIComponent(resolvedApp)}&title=${encodeURIComponent(resolvedTitle)}&embed=1`,
    };
  }

  if (!file) return null;
  if (/^(javascript|vbscript|data|file):/i.test(file)) return null;

  // Đã là đường dẫn geogebra.html?... nội bộ
  if (/^(?:\.\/)?geogebra\.html\?/i.test(file)) {
    return { kind: 'file', file, app: resolvedApp, title: resolvedTitle, viewerUrl: file.replace(/^\.\//, '') };
  }

  // Link GeoGebra online: https://www.geogebra.org/m/<id> hoặc /classic/<id> hoặc /3d/<id>
  const ggbWeb = file.match(/geogebra\.org\/(?:m|classic|3d|graphing|geometry|calculator)\/([A-Za-z0-9]{6,16})/i);
  if (ggbWeb) {
    const id = ggbWeb[1];
    return {
      kind: 'external',
      file,
      app: resolvedApp,
      title: resolvedTitle,
      viewerUrl: `https://www.geogebra.org/material/iframe/id/${id}/width/1000/height/560/border/888888/sfsb/true/smb/false/stb/false/stbh/false/ai/false/asb/false/sri/true/rc/false/ld/false/sdz/true/ctl/false`,
    };
  }

  // Tệp .ggb nội bộ hoặc URL an toàn
  if (isSafeResourceUrl(file, { allowDataImage: false })) {
    const viewerUrl = `geogebra.html?file=${encodeURIComponent(file)}&app=${encodeURIComponent(resolvedApp)}&title=${encodeURIComponent(resolvedTitle)}`;
    return { kind: 'file', file, app: resolvedApp, title: resolvedTitle, viewerUrl };
  }

  return null;
}

/**
 * Tạo URL cho khung nhúng GeoGebra (dựng mới rỗng, mở bản đã lưu base64, hoặc mở file .ggb).
 * @param {{ mode: 'blank'|'base64'|'file', app?: 'classic'|'3d', file?: string, title?: string, studio?: boolean, embed?: boolean, sync?: boolean, readonly?: boolean, instanceId?: string }} opts
 * @returns {string}
 */
export function buildGeoGebraEmbedUrl({
  mode = 'blank',
  app = 'classic',
  file = '',
  title = 'Mô hình GeoGebra',
  studio = true,
  embed = true,
  sync = false,
  readonly = false,
  instanceId = '',
} = {}) {
  const safeApp = app === '3d' ? '3d' : 'classic';
  const params = new URLSearchParams();
  if (mode === 'file' && file) {
    params.set('file', file);
  } else {
    params.set('mode', mode === 'base64' ? 'base64' : 'blank');
  }
  params.set('app', safeApp);
  params.set('title', String(title || 'Mô hình GeoGebra').trim());
  if (studio && !readonly) params.set('studio', '1');
  if (embed) params.set('embed', '1');
  if (sync && !readonly) params.set('sync', '1');
  if (readonly) params.set('readonly', '1');
  if (instanceId) params.set('instanceId', instanceId);
  return `geogebra.html?${params.toString()}`;
}

/**
 * Tách lời giải văn bản thành các bước giải rõ ràng (bảo vệ khối công thức KaTeX).
 * @param {string} explanation
 * @returns {string[]}
 */
export function splitExplanationToSteps(explanation) {
  const raw = String(explanation || '').trim();
  if (!raw) return [];

  // Giữ nguyên khối $$...$$ chứa xuống dòng bằng placeholder tạm
  const mathBlocks = [];
  const protectedText = raw.replace(/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/g, (m) => {
    const idx = mathBlocks.push(m) - 1;
    return `__MATH_BLK_${idx}__`;
  });

  const restore = (s) =>
    s.replace(/__MATH_BLK_(\d+)__/g, (_, i) => mathBlocks[Number(i)] || '').trim();

  // 1) Tách theo xuống dòng thực tế
  const byLines = protectedText
    .split(/\r?\n+/)
    .map((line) => restore(line))
    .filter(Boolean);
  if (byLines.length >= 2) return byLines;

  // 2) Tách theo dấu mốc "Bước 1", "Ta có", "Suy ra", "Vậy" nếu là 1 đoạn dài
  const byMarkers = protectedText
    .split(/(?=(?:Bước\s*\d+|B\d+\s*[:.)]|[a-d]\)\s|•\s|-\s+Ta có))/gi)
    .map((seg) => restore(seg))
    .filter(Boolean);
  if (byMarkers.length >= 2) return byMarkers;

  // 3) Tách theo câu kết thúc bằng dấu chấm cách chữ hoa (chỉ khi đoạn đủ dài)
  if (protectedText.length > 140) {
    const bySentence = protectedText
      .split(/(?<=[.!?])\s+(?=[A-ZĐÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸ])/)
      .map((seg) => restore(seg))
      .filter(Boolean);
    if (bySentence.length >= 2) return bySentence;
  }

  return [restore(protectedText)];
}

/**
 * Trích gợi ý ngắn gọn không làm lộ đáp án cuối cùng.
 * @param {Object} question
 * @param {string[]} steps
 * @returns {string}
 */
export function extractAutoHint(question, steps = []) {
  if (question?.hint && String(question.hint).trim()) {
    return String(question.hint).trim();
  }
  if (!Array.isArray(steps) || steps.length < 2) return '';
  const first = String(steps[0] || '').trim();
  if (!first || first.length > 220) return '';
  // Không tự lấy dòng đã lộ đáp án trực tiếp
  if (/(?:chọn\s+[A-D]\b|đáp\s*án\s*[:\s]*[A-D0-9]|kết\s*luận\s*[:\s]|đúng\s*-\s*sai)/i.test(first)) {
    return '';
  }
  return first;
}

/**
 * Chuẩn hóa 1 câu hỏi ONTAP (MCQ, Đúng/Sai, Trả lời ngắn) sang 1 slide giảng dạy.
 * @param {Object} q
 * @param {{ sourceExamId?: string, sourceExamTitle?: string, orderIndex?: number }} [meta]
 * @returns {Object}
 */
export function questionToSlide(q, meta = {}) {
  const partNum = Number(q?.part) || (q?.type === 'truefalse' ? 2 : (q?.type === 'short' ? 3 : 1));
  const qType = q?.type === 'truefalse' || partNum === 2 || Array.isArray(q?.statements)
    ? 'truefalse'
    : (q?.type === 'short' || partNum === 3 ? 'short' : 'mcq');

  const stem = asText(q?.question ?? q?.prompt ?? q?.text ?? '').trim();
  const image = sanitizeImageUrl(q?.image || '');
  const geogebra = parseSafeGeoGebraConfig(q?.geogebra || null);
  const explanation = asText(q?.explanation || '').trim();
  const steps = Array.isArray(q?.steps) && q.steps.length
    ? q.steps.map(asText).filter(Boolean)
    : splitExplanationToSteps(explanation);
  const hint = extractAutoHint(q, steps);

  let options = [];
  let statements = [];
  let answer = null;

  if (qType === 'mcq') {
    const rawOpts = Array.isArray(q?.options) ? q.options : [];
    options = rawOpts.map((opt, idx) => {
      const text = typeof opt === 'object' && opt !== null ? asText(opt.text ?? opt.label ?? opt.content) : asText(opt);
      const optImg = typeof opt === 'object' && opt !== null ? sanitizeImageUrl(opt.image || '') : '';
      const origIndex = typeof opt === 'object' && opt !== null && Number.isInteger(opt.index) ? opt.index : idx;
      return {
        index: origIndex,
        label: OPT_LABELS[idx] || String.fromCharCode(65 + idx),
        text,
        image: optImg,
      };
    });
    if (Number.isInteger(q?.answer)) {
      answer = q.answer;
    } else if (typeof q?.answer === 'string' && /^[A-F]$/i.test(q.answer.trim())) {
      answer = q.answer.trim().toUpperCase().charCodeAt(0) - 65;
    } else if (Number.isFinite(Number(q?.answer))) {
      answer = Number(q.answer);
    }
  } else if (qType === 'truefalse') {
    const rawStmts = Array.isArray(q?.statements) ? q.statements : [];
    const ansArr = Array.isArray(q?.answer) ? q.answer : [];
    const ansMap = {};
    statements = rawStmts.map((st, idx) => {
      const id = (typeof st === 'object' && st?.id ? String(st.id) : String.fromCharCode(97 + idx)).toLowerCase();
      const text = typeof st === 'object' && st !== null ? asText(st.text ?? st.content) : asText(st);
      const stAns = typeof st === 'object' && st !== null && typeof st.answer === 'boolean'
        ? st.answer
        : (typeof ansArr[idx] === 'boolean'
          ? ansArr[idx]
          : (q?.answer && typeof q.answer === 'object' && typeof q.answer[id] === 'boolean' ? q.answer[id] : null));
      if (typeof stAns === 'boolean') ansMap[id] = stAns;
      return { id, text };
    });
    answer = ansMap;
  } else {
    // short answer
    if (Array.isArray(q?.answer)) {
      answer = q.answer.map(asText).filter(Boolean);
    } else if (q?.answer !== undefined && q?.answer !== null && String(q.answer).trim() !== '') {
      answer = [String(q.answer).trim()];
    } else {
      answer = [];
    }
  }

  const orderLabel = Number.isInteger(meta.orderIndex) ? `Câu ${meta.orderIndex + 1}` : 'Câu hỏi';
  const rawStim = q?.stimulus && typeof q.stimulus === 'object' ? q.stimulus : null;
  const stimulus = rawStim && (rawStim.content || rawStim.instruction || rawStim.title || rawStim.image)
    ? {
        title: asText(rawStim.title).trim(),
        instruction: asText(rawStim.instruction).trim(),
        content: asText(rawStim.content).trim(),
        image: sanitizeImageUrl(rawStim.image || ''),
      }
    : null;
  return {
    id: makeLocalId('sld'),
    kind: 'question',
    title: orderLabel,
    questionType: qType,
    part: partNum,
    sourceQuestionKey: String(q?.key || q?.id || '').trim(),
    sourceExamId: String(meta.sourceExamId || '').trim(),
    sourceExamTitle: String(meta.sourceExamTitle || '').trim(),
    ...(q?.groupId ? { groupId: String(q.groupId) } : {}),
    ...(Number.isInteger(q?.groupRefNum) ? { groupRefNum: q.groupRefNum } : {}),
    ...(Number.isInteger(q?.groupRefStart) ? { groupRefStart: q.groupRefStart } : {}),
    ...(Number.isInteger(q?.groupRefEnd) ? { groupRefEnd: q.groupRefEnd } : {}),
    ...(stimulus ? { stimulus } : {}),
    stem,
    image,
    options,
    statements,
    geogebra,
    // Phần riêng của GV (tuyệt đối không gửi sang HS nếu chưa mở)
    answer,
    hint,
    steps,
    explanation,
    teacherNote: '',
    // Nét viết & bảng viết vô hạn lưu riêng theo từng trang
    strokes: [],
    scratchpadStrokes: [],
    boardBg: 'grid',
    boardCamera: { x: 0, y: 0, zoom: 1 },
    boardStrokes: [],
    ggbFigures: geogebra ? [normalizeGeoGebraFigure(geogebra, 0)].filter(Boolean) : [],
    activeGgbIndex: 0,
  };
}

/**
 * Tạo trang lý thuyết mới (văn bản, công thức, ảnh, video, GeoGebra).
 * @param {Object} [opts]
 * @returns {Object}
 */
export function createTheorySlide(opts = {}) {
  const ggb = parseSafeGeoGebraConfig(opts.geogebra || null);
  return {
    id: makeLocalId('sld'),
    kind: 'theory',
    title: String(opts.title || 'Trang lý thuyết mới').trim(),
    body: String(opts.body || '').trim(),
    formula: String(opts.formula || '').trim(),
    image: sanitizeImageUrl(opts.image || ''),
    imageBlobKey: String(opts.imageBlobKey || '').trim(),
    imageCaption: String(opts.imageCaption || '').trim(),
    videoUrl: String(opts.videoUrl || '').trim(),
    videoBlobKey: String(opts.videoBlobKey || '').trim(),
    geogebra: ggb,
    ggbFigures: Array.isArray(opts.ggbFigures)
      ? opts.ggbFigures.map((f, i) => normalizeGeoGebraFigure(f, i)).filter(Boolean)
      : (ggb ? [normalizeGeoGebraFigure(ggb, 0)].filter(Boolean) : []),
    activeGgbIndex: 0,
    hint: String(opts.hint || '').trim(),
    steps: Array.isArray(opts.steps) ? opts.steps.map(asText).filter(Boolean) : [],
    teacherNote: String(opts.teacherNote || '').trim(),
    strokes: [],
    scratchpadStrokes: [],
    boardBg: VALID_BOARD_BGS.has(opts.boardBg) ? opts.boardBg : 'grid',
    boardCamera: normalizeBoardCamera(opts.boardCamera),
    boardStrokes: [],
  };
}

/**
 * Tạo 1 bài giảng (deck) mới.
 * @param {{ title?: string, subjectId?: string, teacherUid?: string, slides?: Array<Object> }} [opts]
 */
export function createDeck({ title = 'Bài giảng mới', subjectId = 'toan', teacherUid = '', slides = [] } = {}) {
  const now = Date.now();
  return {
    schemaVersion: DECK_SCHEMA_VERSION,
    id: makeLocalId('deck'),
    teacherUid: String(teacherUid || '').trim() || 'local_teacher',
    title: String(title || 'Bài giảng mới').trim().slice(0, 140),
    subjectId: String(subjectId || 'toan').trim(),
    createdAt: now,
    updatedAt: now,
    slides: Array.isArray(slides) ? slides : [],
  };
}

/**
 * Nhân bản 1 slide (giữ nội dung, ghi chú và nét vẽ với ID mới độc lập).
 * @param {Object} slide
 * @returns {Object}
 */
export function duplicateSlide(slide) {
  if (!slide || typeof slide !== 'object') return createTheorySlide();
  const clone = JSON.parse(JSON.stringify(slide));
  clone.id = makeLocalId('sld');
  clone.title = `${clone.title || 'Trang'} (bản sao)`.slice(0, 120);
  return clone;
}

/**
 * Đổi vị trí 1 slide trong mảng (trả về mảng mới, không đột biến mảng gốc).
 * @param {Array<Object>} slides
 * @param {number} fromIndex
 * @param {number} toIndex
 * @returns {Array<Object>}
 */
export function reorderSlides(slides, fromIndex, toIndex) {
  if (!Array.isArray(slides) || slides.length < 2) return Array.isArray(slides) ? [...slides] : [];
  if (fromIndex < 0 || fromIndex >= slides.length) return [...slides];
  const boundedTo = Math.max(0, Math.min(slides.length - 1, toIndex));
  if (fromIndex === boundedTo) return [...slides];
  const next = [...slides];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(boundedTo, 0, moved);
  return next;
}

/**
 * Ghép thêm các câu hỏi từ một hoặc nhiều đề vào danh sách slide hiện có.
 * @param {Array<Object>} existingSlides
 * @param {Array<{ question: Object, sourceExamId?: string, sourceExamTitle?: string }>} entries
 * @param {{ dedupeByKey?: boolean }} [opts]
 * @returns {{ slides: Array<Object>, addedCount: number, skippedCount: number }}
 */
export function mergeQuestionEntriesIntoSlides(existingSlides = [], entries = [], { dedupeByKey = true } = {}) {
  const current = Array.isArray(existingSlides) ? [...existingSlides] : [];
  const seenKeys = new Set(
    current
      .filter((s) => s?.kind === 'question' && s.sourceQuestionKey)
      .map((s) => s.sourceQuestionKey)
  );

  let addedCount = 0;
  let skippedCount = 0;
  let qNum = current.filter((s) => s?.kind === 'question').length;

  for (const entry of entries || []) {
    const q = entry?.question || entry;
    if (!q || typeof q !== 'object') continue;
    const key = String(q.key || q.id || '').trim();
    if (dedupeByKey && key && seenKeys.has(key)) {
      skippedCount += 1;
      continue;
    }
    const slide = questionToSlide(q, {
      sourceExamId: entry?.sourceExamId || '',
      sourceExamTitle: entry?.sourceExamTitle || '',
      orderIndex: qNum,
    });
    current.push(slide);
    if (key) seenKeys.add(key);
    addedCount += 1;
    qNum += 1;
  }

  return { slides: current, addedCount, skippedCount };
}

/**
 * Chuẩn hóa deck đọc từ bộ nhớ cục bộ để tránh lỗi thiếu trường hoặc dữ liệu cũ.
 * @param {Object} raw
 * @param {string} [fallbackTeacherUid]
 * @returns {Object|null}
 */
export function normalizeDeck(raw, fallbackTeacherUid = '') {
  if (!raw || typeof raw !== 'object') return null;
  const now = Date.now();
  const slides = Array.isArray(raw.slides)
    ? raw.slides
        .filter((s) => s && typeof s === 'object')
        .map((s, idx) => normalizeSlide(s, idx))
    : [];
  return {
    schemaVersion: DECK_SCHEMA_VERSION,
    id: String(raw.id || makeLocalId('deck')),
    teacherUid: String(raw.teacherUid || fallbackTeacherUid || 'local_teacher'),
    title: String(raw.title || 'Bài giảng chưa đặt tên').trim().slice(0, 140),
    subjectId: String(raw.subjectId || 'toan'),
    createdAt: Number(raw.createdAt) || now,
    updatedAt: Number(raw.updatedAt) || now,
    slides,
  };
}

function normalizeSlide(s, idx) {
  const legacyGgb = parseSafeGeoGebraConfig(s.geogebra || null);
  let ggbFigures = Array.isArray(s.ggbFigures)
    ? s.ggbFigures.map((f, i) => normalizeGeoGebraFigure(f, i)).filter(Boolean)
    : [];
  if (!ggbFigures.length && legacyGgb) {
    const migrated = normalizeGeoGebraFigure(legacyGgb, 0);
    if (migrated) ggbFigures = [migrated];
  }
  const activeGgbIndex = ggbFigures.length
    ? Math.max(0, Math.min(ggbFigures.length - 1, Number(s.activeGgbIndex) || 0))
    : 0;
  const primaryGgb = legacyGgb || (ggbFigures[0] ? parseSafeGeoGebraConfig(ggbFigures[0]) : null);

  const base = {
    id: String(s.id || makeLocalId('sld')),
    kind: s.kind === 'theory' ? 'theory' : 'question',
    title: String(s.title || (s.kind === 'theory' ? `Trang lý thuyết ${idx + 1}` : `Câu ${idx + 1}`)),
    hint: String(s.hint || ''),
    steps: Array.isArray(s.steps) ? s.steps.map(asText).filter(Boolean) : [],
    teacherNote: String(s.teacherNote || ''),
    strokes: Array.isArray(s.strokes) ? s.strokes : [],
    scratchpadStrokes: Array.isArray(s.scratchpadStrokes) ? s.scratchpadStrokes : [],
    boardBg: VALID_BOARD_BGS.has(s.boardBg) ? s.boardBg : 'grid',
    boardCamera: normalizeBoardCamera(s.boardCamera),
    boardStrokes: Array.isArray(s.boardStrokes) ? s.boardStrokes : [],
    geogebra: primaryGgb,
    ggbFigures,
    activeGgbIndex,
  };

  if (base.kind === 'theory') {
    return {
      ...base,
      body: String(s.body || ''),
      formula: String(s.formula || ''),
      image: sanitizeImageUrl(s.image || ''),
      imageBlobKey: String(s.imageBlobKey || ''),
      imageCaption: String(s.imageCaption || ''),
      videoUrl: String(s.videoUrl || ''),
      videoBlobKey: String(s.videoBlobKey || ''),
    };
  }

  const rawStim = s?.stimulus && typeof s.stimulus === 'object' ? s.stimulus : null;
  const stimulus = rawStim && (rawStim.content || rawStim.instruction || rawStim.title || rawStim.image)
    ? {
        title: asText(rawStim.title).trim(),
        instruction: asText(rawStim.instruction).trim(),
        content: asText(rawStim.content).trim(),
        image: sanitizeImageUrl(rawStim.image || ''),
      }
    : null;
  return {
    ...base,
    questionType: s.questionType === 'truefalse' ? 'truefalse' : (s.questionType === 'short' ? 'short' : 'mcq'),
    part: Number(s.part) || 1,
    sourceQuestionKey: String(s.sourceQuestionKey || ''),
    sourceExamId: String(s.sourceExamId || ''),
    sourceExamTitle: String(s.sourceExamTitle || ''),
    ...(s.groupId ? { groupId: String(s.groupId) } : {}),
    ...(Number.isInteger(s.groupRefNum) ? { groupRefNum: s.groupRefNum } : {}),
    ...(Number.isInteger(s.groupRefStart) ? { groupRefStart: s.groupRefStart } : {}),
    ...(Number.isInteger(s.groupRefEnd) ? { groupRefEnd: s.groupRefEnd } : {}),
    ...(stimulus ? { stimulus } : {}),
    stem: String(s.stem || ''),
    image: sanitizeImageUrl(s.image || ''),
    options: Array.isArray(s.options)
      ? s.options.map((o, i) => ({
          index: Number.isInteger(o?.index) ? o.index : i,
          label: String(o?.label || OPT_LABELS[i] || String.fromCharCode(65 + i)),
          text: asText(o?.text),
          image: sanitizeImageUrl(o?.image || ''),
        }))
      : [],
    statements: Array.isArray(s.statements)
      ? s.statements.map((st, i) => ({
          id: String(st?.id || String.fromCharCode(97 + i)).toLowerCase(),
          text: asText(st?.text),
        }))
      : [],
    answer: s.answer ?? null,
    explanation: String(s.explanation || ''),
  };
}

/**
 * Tóm tắt đáp án dạng đọc nhanh cho màn hình riêng của Giáo viên.
 * @param {Object} slide
 * @returns {string}
 */
export function formatAnswerSummaryForTeacher(slide) {
  if (!slide || slide.kind !== 'question') return 'Trang lý thuyết (không có đáp án chấm điểm)';
  if (slide.questionType === 'mcq') {
    if (!Number.isInteger(slide.answer)) return 'Chưa có đáp án';
    const matched = (slide.options || []).find((o) => o.index === slide.answer);
    const label = matched?.label || OPT_LABELS[slide.answer] || String.fromCharCode(65 + slide.answer);
    return `Đáp án đúng: ${label}`;
  }
  if (slide.questionType === 'truefalse') {
    const map = slide.answer && typeof slide.answer === 'object' ? slide.answer : {};
    const parts = (slide.statements || []).map((st) => {
      const v = map[st.id];
      return `${st.id}) ${v === true ? 'Đúng' : (v === false ? 'Sai' : '?')}`;
    });
    return parts.length ? parts.join(' · ') : 'Chưa có đáp án Đúng/Sai';
  }
  const arr = Array.isArray(slide.answer) ? slide.answer : (slide.answer ? [String(slide.answer)] : []);
  return arr.length ? `Đáp án ngắn: ${arr.join(' / ')}` : 'Chưa có đáp án ngắn';
}
