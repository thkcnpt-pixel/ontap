import { applyTheme, getCurrentTheme } from './theme.js';
import { initStudyAudio } from './study-audio.js';

const key = 'ontap.device.v1';
const root = typeof document !== 'undefined' ? document.documentElement : null;
const system = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : { matches: false, addEventListener() {} };

export const HOTKEY_ACTIONS = Object.freeze([
  { key: 'ans1', label: 'Chọn đáp án A', def: '1', group: 'Đáp án câu hỏi' },
  { key: 'ans2', label: 'Chọn đáp án B', def: '2', group: 'Đáp án câu hỏi' },
  { key: 'ans3', label: 'Chọn đáp án C', def: '3', group: 'Đáp án câu hỏi' },
  { key: 'ans4', label: 'Chọn đáp án D', def: '4', group: 'Đáp án câu hỏi' },
  { key: 'previous', label: 'Câu trước', def: 'A', group: 'Phím tắt học tập' },
  { key: 'next', label: 'Câu sau', def: 'D', group: 'Phím tắt học tập' },
  { key: 'flag', label: 'Đánh dấu câu', def: 'F', group: 'Phím tắt học tập' },
  { key: 'music', label: 'Phát / dừng nhạc', def: 'P', group: 'Phím tắt học tập' },
  { key: 'focus', label: 'Bật / tắt tối giản', def: 'Q', group: 'Phím tắt học tập' },
]);

export const DEFAULT_HOTKEYS = Object.freeze(
  Object.fromEntries(HOTKEY_ACTIONS.map((a) => [a.key, a.def]))
);

const HOTKEY_ACTION_MAP = Object.freeze(
  Object.fromEntries(HOTKEY_ACTIONS.map((a) => [a.key, a]))
);

const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const MODIFIER_ALIASES = Object.freeze({
  ctrl: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  meta: 'Meta',
  cmd: 'Meta',
  command: 'Meta',
  win: 'Meta',
});
const IGNORED_KEYS = new Set([
  'Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph',
  'CapsLock', 'NumLock', 'ScrollLock', 'Dead', 'Process', 'Unidentified',
]);
const NAMED_KEY_LOOKUP = Object.freeze({
  space: 'Space',
  spacebar: 'Space',
  ' ': 'Space',
  arrowup: 'ArrowUp',
  up: 'ArrowUp',
  arrowdown: 'ArrowDown',
  down: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  left: 'ArrowLeft',
  arrowright: 'ArrowRight',
  right: 'ArrowRight',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  enter: 'Enter',
  return: 'Enter',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  ins: 'Insert',
  tab: 'Tab',
  escape: 'Escape',
  esc: 'Escape',
});
const KEY_DISPLAY_LABELS = Object.freeze({
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Space: 'Space',
  Backspace: 'Backspace',
  Delete: 'Del',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
});
const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color']);

/** Kiểm tra tổ hợp phím bị cấm gán để bảo toàn điều hướng / đóng hộp thoại. */
export function isDisallowedHotkey(combo) {
  if (!combo) return '';
  if (combo === 'Escape') return 'Phím Esc dùng để đóng hộp thoại nên không thể gán.';
  if (combo === 'Tab' || combo === 'Shift+Tab') return 'Không dùng Tab làm phím tắt để giữ điều hướng chuẩn.';
  return '';
}

function normalizeBaseKeyToken(token) {
  if (typeof token !== 'string') return null;
  if (token === ' ') return 'Space';
  const trimmed = token.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (NAMED_KEY_LOOKUP[lower]) return NAMED_KEY_LOOKUP[lower];
  if (/^f([1-9]|1[0-2])$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^[a-z]$/i.test(trimmed)) return trimmed.toUpperCase();
  if (trimmed.length === 1 && !/\s/.test(trimmed)) return trimmed.toUpperCase();
  return null;
}

/** Chuẩn hóa chuỗi tổ hợp phím về dạng chuẩn (`Ctrl+Shift+A`, `1`, `Space`, hoặc `''`). */
export function normalizeHotkey(value) {
  if (value === '') return '';
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return '';

  // Tách token cẩn thận để hỗ trợ phím dấu `+` (VD: "+" hoặc "Ctrl++")
  const tokens = [];
  let rest = raw;
  while (rest.length) {
    if (rest === '+') {
      tokens.push('+');
      break;
    }
    const idx = rest.indexOf('+');
    if (idx === -1) {
      tokens.push(rest.trim());
      break;
    }
    const head = rest.slice(0, idx).trim();
    if (!head) return null;
    tokens.push(head);
    rest = rest.slice(idx + 1).trim();
    if (!rest) return null;
  }
  if (!tokens.length) return null;

  const baseRaw = tokens.pop();
  const mods = new Set();
  for (const t of tokens) {
    const mod = MODIFIER_ALIASES[t.toLowerCase()];
    if (!mod) return null;
    mods.add(mod);
  }
  const base = normalizeBaseKeyToken(baseRaw);
  if (!base || MODIFIER_ALIASES[base.toLowerCase()]) return null;

  const orderedMods = MODIFIER_ORDER.filter((m) => mods.has(m));
  return [...orderedMods, base].join('+');
}

/** Chuyển KeyboardEvent sang chuỗi phím tắt chuẩn. */
export function eventToHotkey(e) {
  if (!e || e.isComposing) return null;
  const rawKey = String(e.key || '');
  if (!rawKey || IGNORED_KEYS.has(rawKey)) return null;

  const hasMod = Boolean(e.ctrlKey || e.altKey || e.shiftKey || e.metaKey);
  const code = String(e.code || '');
  let base = null;

  if (rawKey === ' ') {
    base = 'Space';
  } else if (/^[a-z]$/i.test(rawKey)) {
    base = rawKey.toUpperCase();
  } else if (hasMod && /^Key([A-Z])$/.test(code)) {
    base = code.slice(3);
  } else if (hasMod && /^Digit([0-9])$/.test(code)) {
    base = code.slice(5);
  } else {
    base = normalizeBaseKeyToken(rawKey);
  }
  if (!base) return null;

  const mods = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Meta');
  return [...mods, base].join('+');
}

/** Hiển thị nhãn phím dễ đọc cho người dùng. */
export function formatHotkeyLabel(combo) {
  if (!combo) return 'Chưa gán';
  const parts = combo.split('+');
  // Trường hợp kết thúc bằng '+' (VD: 'Ctrl++' -> ['Ctrl','',''])
  if (combo.endsWith('++')) {
    return [...combo.slice(0, -2).split('+').filter(Boolean), '+'].join('+');
  }
  if (combo === '+') return '+';
  return parts.map((p) => KEY_DISPLAY_LABELS[p] || p).join('+');
}

/** Chuyển cấu hình cũ (`digits: '1234'|'5678'`) & mới thành bảng 9 phím tắt hoàn chỉnh. */
export function resolveHotkeys(data = {}) {
  const legacyDigits = typeof data?.digits === 'string' && /^[0-9A-Za-z]{4}$/.test(data.digits)
    ? data.digits
    : null;
  const result = {};
  HOTKEY_ACTIONS.forEach(({ key: k, def }) => {
    const raw = data?.[k];
    if (raw === '') {
      result[k] = '';
      return;
    }
    if (typeof raw === 'string') {
      const norm = normalizeHotkey(raw);
      if (norm && !isDisallowedHotkey(norm)) {
        result[k] = norm;
        return;
      }
    }
    if (legacyDigits && /^ans([1-4])$/.test(k)) {
      const idx = Number(k.slice(3)) - 1;
      const norm = normalizeHotkey(legacyDigits[idx]);
      if (norm && !isDisallowedHotkey(norm)) {
        result[k] = norm;
        return;
      }
    }
    result[k] = def;
  });
  return result;
}

/** Tìm hành động khác đang dùng cùng phím tắt (trả về action object hoặc null). */
export function findHotkeyConflict(resolvedMap, actionKey, combo) {
  if (!combo) return null;
  for (const action of HOTKEY_ACTIONS) {
    if (action.key === actionKey) continue;
    if (resolvedMap[action.key] && resolvedMap[action.key] === combo) {
      return action;
    }
  }
  return null;
}

/** Tìm toàn bộ cặp phím tắt bị trùng trong 1 cấu hình. */
export function findAllHotkeyConflicts(resolvedMap) {
  const seen = new Map();
  const conflicts = [];
  for (const action of HOTKEY_ACTIONS) {
    const combo = resolvedMap[action.key];
    if (!combo) continue;
    if (seen.has(combo)) {
      conflicts.push({ combo, first: seen.get(combo), second: action });
    } else {
      seen.set(combo, action);
    }
  }
  return conflicts;
}

/** Kiểm tra phần tử có đang là ô nhập liệu cần bảo vệ khỏi phím tắt hay không. */
export function isEditableTarget(el) {
  if (!el || typeof el !== 'object') return false;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const t = String(el.type || 'text').toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(t);
  }
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function') {
    const ce = el.closest('[contenteditable]');
    if (ce) {
      const attr = String(ce.getAttribute?.('contenteditable') ?? '').toLowerCase();
      if (attr !== 'false') return true;
    }
    const field = el.closest('input, textarea, select');
    if (field && field !== el) return isEditableTarget(field);
  }
  return false;
}

/** Bảo vệ nhập liệu / modal / trạng thái tắt phím tắt chung cho toàn app. */
export function shouldIgnoreHotkeyEvent(e, opts = {}) {
  if (!e || e.repeat || e.isComposing) return true;
  const doc = opts.document || (typeof document !== 'undefined' ? document : null);
  if (doc?.documentElement?.hasAttribute?.('data-disable-keys')) return true;
  if (doc?.querySelector?.('dialog[open], .modal:not(dialog):not([hidden]), .ggb-modal:not([hidden])')) return true;
  if (isEditableTarget(doc?.activeElement) || isEditableTarget(e.target)) return true;
  return false;
}

let activeHotkeys = resolveHotkeys({});
/** Đọc bảng phím tắt đang có hiệu lực sau khi đã lưu. */
export function getActiveHotkeys() {
  return { ...activeHotkeys };
}
const palettes = {
  OLED: ['#000000','#0c0c0c','#191919'],
  'Giấy vàng': ['#f5ead1','#fff8e6','#f4e6c9'],
  'Rừng': ['#071b17','#102d25','#183f33'],
  'Biển': ['#06152a','#102848','#163963'],
  'Tím': ['#efeafa','#faf7ff','#e7def7']
};

export const APPEARANCE_PRESETS = Object.freeze([
  {
    id: 'ontap-light',
    name: 'Ôn Tập Sáng',
    desc: 'Sáng rõ · chữ sắc nét',
    preview: { bg: '#f8fafc', card: '#ffffff', text: '#0f172a', muted: '#64748b', accent: '#059669' },
    values: { preset: 'ontap-light', mode: 'Sáng' },
  },
  {
    id: 'ontap-dark',
    name: 'Ôn Tập Tối',
    desc: 'Tối sâu · dịu mắt ban đêm',
    preview: { bg: '#09090b', card: '#111827', text: '#f3f4f6', muted: '#9ca3af', accent: '#10b981' },
    values: { preset: 'ontap-dark', mode: 'Tối' },
  },
  {
    id: 'warm-paper',
    name: 'Giấy ấm',
    desc: 'Giấy kem · đọc lâu ít mỏi',
    preview: { bg: '#f5ead1', card: '#fff8e6', text: '#292524', muted: '#78716c', accent: '#b45309' },
    values: { preset: 'warm-paper', palette: 'Giấy vàng', mode: 'Sáng' },
  },
  {
    id: 'eye-care',
    name: 'Dịu mắt',
    desc: 'Xanh rừng · giảm chói mắt',
    preview: { bg: '#071b17', card: '#102d25', text: '#e6f4ef', muted: '#9ec5b9', accent: '#22c1b0' },
    values: { preset: 'eye-care', palette: 'Rừng', mode: 'Tối' },
  },
  {
    id: 'focus',
    name: 'Tập trung',
    desc: 'Tối giản · ẩn gợi ý & mờ phụ',
    preview: { bg: '#000000', card: '#0c0c0c', text: '#f3f4f6', muted: '#9ca3af', accent: '#34d399' },
    values: { preset: 'focus', palette: 'OLED', mode: 'Tối', quiet: true, dim: true, dnd: true, still: true },
  },
  {
    id: 'system',
    name: 'Theo máy',
    desc: 'Tự đổi theo Sáng / Tối máy',
    preview: { bg: '#0f172a', card: '#f8fafc', text: '#0f172a', muted: '#64748b', accent: '#10b981', split: true },
    values: { preset: 'system', mode: 'Hệ thống' },
  },
]);

export const TEXT_SCALES = Object.freeze([
  { id: 'sm', label: 'Nhỏ', hint: '15px', values: { textScale: 'sm', base: 14, question: 15, answer: 14, explanation: 14, line: 1.55 } },
  { id: 'md', label: 'Vừa', hint: '17px', values: { textScale: 'md' } },
  { id: 'lg', label: 'Lớn', hint: '20px', values: { textScale: 'lg', base: 18, question: 20, answer: 18, explanation: 18, line: 1.75 } },
  { id: 'xl', label: 'Rất lớn', hint: '23px', values: { textScale: 'xl', base: 20, question: 23, answer: 21, explanation: 20, line: 1.85 } },
]);

const PRESET_IDS = Object.freeze(APPEARANCE_PRESETS.map((p) => p.id));
const TEXT_SCALE_IDS = Object.freeze(TEXT_SCALES.map((s) => s.id));
const APPEARANCE_KEYS = Object.freeze(['preset', 'mode', 'palette', 'accent', 'contrast', 'radius', 'still', 'quiet', 'dim', 'dnd']);
const TYPOGRAPHY_KEYS = Object.freeze(['textScale', 'base', 'question', 'answer', 'linked', 'explanation', 'line', 'spacing', 'weight', 'font', 'align']);

export function detectActivePreset(data = {}, fallbackTheme = 'dark') {
  if (PRESET_IDS.includes(data?.preset)) return data.preset;
  if (data?.palette === 'Giấy vàng') return 'warm-paper';
  if (data?.palette === 'Rừng') return 'eye-care';
  if (data?.palette === 'OLED' && (data?.quiet || data?.dim || data?.dnd)) return 'focus';
  if (data?.palette && data.palette !== 'Mặc định') return '';
  if (data?.mode === 'Hệ thống') return 'system';
  if (data?.mode === 'Sáng') return 'ontap-light';
  if (data?.mode === 'Tối') return 'ontap-dark';
  return fallbackTheme === 'light' ? 'ontap-light' : 'ontap-dark';
}

export function detectActiveTextScale(data = {}) {
  if (TEXT_SCALE_IDS.includes(data?.textScale)) return data.textScale;
  const hasCustomSize = ['base', 'question', 'answer', 'explanation'].some((k) => Number.isFinite(data?.[k]));
  return hasCustomSize ? '' : 'md';
}

const sections = {
  'Giao diện': {
    mode:['Chế độ',['Theo nút sáng/tối','Hệ thống','Sáng','Tối']],
    palette:['Chủ đề',['Mặc định', ...Object.keys(palettes)]],
    accent:['Màu nhấn','color'], contrast:['Tương phản cao'],
    radius:['Bo góc',0,24,12], still:['Giảm chuyển động'],
    opacity:['Độ rõ ảnh nền (%)',0,100,35], blur:['Làm mờ (px)',0,30,0]
  },
  'Văn bản': {
    base:['Toàn trang (px)',12,28,16], question:['Câu hỏi (px)',14,36,17],
    answer:['Đáp án (px)',14,32,16], linked:['Dùng cỡ chữ câu hỏi cho đáp án'],
    explanation:['Lời giải (px)',12,32,16], line:['Giãn dòng',1,2.5,1.65,.05],
    spacing:['Giãn chữ (px)',0,3,0,.1], weight:['Độ đậm',300,800,400,100],
    font:['Phông chữ',['Mặc định','system-ui','Arial','Georgia','Roboto','Inter','Nunito']],
    align:['Căn chữ',['Mặc định','Trái','Giữa','Đều hai bên']]
  },
  'Bố cục': {
    width:['Chiều rộng (px)',600,1600,780,10],
    density:['Mật độ',['Tiêu chuẩn','Thu gọn','Rộng rãi']],
    gap:['Giữa các câu (px)',8,48,16], options:['Giữa đáp án (px)',4,24,12],
    columns:['Đáp án',['Tự động','Một cột','Hai cột']],
    subjectList:['Hiện môn học dạng danh sách'], leftPanel:['Bảng câu hỏi bên trái trên máy tính'],
    staticBar:['Cuộn thanh đầu trang cùng nội dung'],
    noClock:['Ẩn đồng hồ làm bài'], noProgress:['Ẩn thanh tiến trình'], percent:['Hiện tiến độ theo phần trăm']
  },
  'Âm thanh': {},
  'Tập trung': {
    quiet:['Ẩn gợi ý phím khi làm bài'], dim:['Làm mờ câu khác khi chọn câu'],
    work:['Thời gian học (phút)',1,120,25], rest:['Nghỉ (phút)',1,30,5],
    eye:['Nhắc nghỉ mắt (phút, 0 để tắt)',0,60,0],
    goal:['Mục tiêu số câu mỗi bài (0 để tắt)',0,200,0],
    dnd:['Không làm phiền khi làm bài (giữ cảnh báo thi và lỗi)']
  },
  'Làm bài': {
    group:['Số câu cùng hiện ở chế độ Từng câu',1,10,1],
    advance:['Tự chuyển câu đơn (giây, 0 để tắt)',0,5,0,.5],
    quickSubmit:['Bỏ xác nhận khi tự luyện và đã trả lời đủ']
  },
  'Phím tắt': {
    disabled:['Tắt phím tắt học tập'],
    ans1:['Chọn đáp án A','hotkey',undefined,'1'],
    ans2:['Chọn đáp án B','hotkey',undefined,'2'],
    ans3:['Chọn đáp án C','hotkey',undefined,'3'],
    ans4:['Chọn đáp án D','hotkey',undefined,'4'],
    previous:['Câu trước','hotkey',undefined,'A'],
    next:['Câu sau','hotkey',undefined,'D'],
    flag:['Đánh dấu câu','hotkey',undefined,'F'],
    music:['Phát / dừng nhạc','hotkey',undefined,'P'],
    focus:['Bật / tắt tối giản','hotkey',undefined,'Q']
  },
  'Hồ sơ': {}
};
const schema = Object.assign({}, ...Object.values(sections));
export function cleanPreferences(data) {
  const output = {};
  if (!data || typeof data !== 'object' || Array.isArray(data)) return output;
  if (PRESET_IDS.includes(data.preset)) output.preset = data.preset;
  if (TEXT_SCALE_IDS.includes(data.textScale)) output.textScale = data.textScale;
  for (const [k,[,type,max,,step=1]] of Object.entries(schema)) {
    const v = data[k];
    if (type === 'hotkey') {
      if (v === '') output[k] = '';
      else if (typeof v === 'string') {
        const norm = normalizeHotkey(v);
        if (norm && !isDisallowedHotkey(norm)) output[k] = norm;
      }
    } else if (Array.isArray(type) ? type.includes(v) :
        type === 'color' ? typeof v === 'string' && /^#[a-f0-9]{6}$/i.test(v) :
        type === undefined ? typeof v === 'boolean' :
        Number.isFinite(v) && v >= type && v <= max &&
        Math.abs((v-type)/step-Math.round((v-type)/step))<1e-7) output[k] = v;
  }
  // Tương thích cấu hình cũ dùng trường `digits: '1234' | '5678'`
  if (typeof data.digits === 'string' && /^[0-9A-Za-z]{4}$/.test(data.digits)) {
    ['ans1', 'ans2', 'ans3', 'ans4'].forEach((ak, i) => {
      if (output[ak] === undefined) {
        const norm = normalizeHotkey(data.digits[i]);
        if (norm && !isDisallowedHotkey(norm)) output[ak] = norm;
      }
    });
  }
  return output;
}
export function isValidImportedPreferences(data) {
  if (!data || Array.isArray(data) || typeof data !== 'object') return false;
  for (const [k, v] of Object.entries(data)) {
    if (k === 'preset') {
      if (!PRESET_IDS.includes(v)) return false;
      continue;
    }
    if (k === 'textScale') {
      if (!TEXT_SCALE_IDS.includes(v)) return false;
      continue;
    }
    if (k === 'digits') {
      if (typeof v !== 'string' || !/^[0-9A-Za-z]{4}$/.test(v)) return false;
      continue;
    }
    const def = schema[k];
    if (!def) return false;
    const [, type, max, , step = 1] = def;
    if (type === 'hotkey') {
      if (v === '') continue;
      if (typeof v !== 'string') return false;
      const norm = normalizeHotkey(v);
      if (!norm || isDisallowedHotkey(norm)) return false;
    } else if (Array.isArray(type)) {
      if (!type.includes(v)) return false;
    } else if (type === 'color') {
      if (typeof v !== 'string' || !/^#[a-f0-9]{6}$/i.test(v)) return false;
    } else if (type === undefined) {
      if (typeof v !== 'boolean') return false;
    } else if (!(Number.isFinite(v) && v >= type && v <= max && Math.abs((v - type) / step - Math.round((v - type) / step)) < 1e-7)) {
      return false;
    }
  }
  return true;
}
const clean = cleanPreferences;
function read(name) {
  try { return JSON.parse(localStorage.getItem(name)); } catch { return null; }
}
const savedTheme = () => {
  try { return localStorage.getItem('thkc_theme') || getCurrentTheme(); }
  catch { return getCurrentTheme(); }
};

export function initPreferences(dialog, form, toast) {
  const css = document.createElement('style');
  document.head.append(css);
  let saved = clean(read(key)), draft = {...saved}, theme = savedTheme(), initial;
  let image = read(key+'.image'), picture = image;
  if (typeof image !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(image)) picture = image = '';
  const message = document.createElement('small');
  message.setAttribute('role','status');
  form.querySelector('footer').before(message);
  function report(text) { message.textContent = text; }
  function write(name,value) {
    try { localStorage.setItem(name,JSON.stringify(value)); return true; }
    catch { report('Không đủ bộ nhớ hoặc trình duyệt đang chặn lưu trữ.'); return false; }
  }
  function computeIsLight(d, baseTheme = theme) {
    const colors = palettes[d.palette];
    return colors ? ['Giấy vàng','Tím'].includes(d.palette)
      : d.mode==='Hệ thống' ? system.matches : d.mode==='Sáng' || (d.mode!=='Tối' && baseTheme==='light');
  }
  function paint() {
    const d = draft, colors = palettes[d.palette];
    const light = computeIsLight(d);
    root.dataset.theme = light?'light':'dark';
    root.dataset.textScale = detectActiveTextScale(d) || 'custom';
    root.toggleAttribute('data-device-text-scale', Boolean(d.textScale));
    if (d.textScale) {
      root.dataset.quizFont = d.textScale === 'sm' ? 'sm' : (d.textScale === 'lg' || d.textScale === 'xl') ? 'lg' : 'md';
    }
    for (const [name,value] of Object.entries({quiet:d.quiet,dim:d.dim,still:d.still,'no-clock':d.noClock}))
      root.toggleAttribute('data-'+name,!!value);
    root.dataset.columns = String(schema.columns[1].indexOf(d.columns));
    root.toggleAttribute('data-subject-list',!!d.subjectList);
    root.toggleAttribute('data-left-panel',!!d.leftPanel);
    root.toggleAttribute('data-static-bar',!!d.staticBar);
    const rules = [];
    const set = (selector,prop,value) => {
      if (value!=null) rules.push(selector+'{'+prop+':'+value+'!important}');
    };
    const token = (name,value) => set(':root','--'+name,value);
    const px = n => n==null ? null : n+'px';
    colors?.forEach((v,i)=>token(['c-bg','c-bg-elevated','c-surface'][i],v));
    if(d.accent) {
      const mix = 'color-mix(in srgb,'+d.accent+' 55%,'+(light?'black':'white')+')';
      for(const name of ['primary','primary-hover','primary-text','accent']) token('c-'+name,mix);
      token('c-primary-soft','color-mix(in srgb,'+d.accent+' 15%,transparent)');
      token('c-text-invert',light?'white':'black');
    }
    if(d.contrast) for(const n of ['text','text-muted','text-faint','border-strong']) token('c-'+n,light?'black':'white');
    for(const n of ['sm','md','lg','xl']) token('radius-'+n,px(d.radius));
    if(picture) {
      set('body::before','content','""');
      rules.push('body::before{position:fixed;inset:0;pointer-events:none;z-index:-1;background:center/cover url("'+picture+'");opacity:'+((d.opacity??35)/100)+';filter:blur('+(d.blur??0)+'px)}');
    }
    set(':root','font-size',px(d.base));
    if(d.font && d.font!=='Mặc định') token('font-sans',d.font+',system-ui,sans-serif');
    const q='.question-card__body', a='.option__text,.tf-row__text', e='.accordion__text';
    set(q,'font-size',px(d.question)); set(a,'font-size',d.linked&&!d.question?'var(--fs-md)':px(d.linked?d.question:d.answer));
    set(e,'font-size',px(d.explanation));
    for (const [prop,v] of Object.entries({'line-height':d.line,'font-weight':d.weight,'letter-spacing':px(d.spacing),
      'text-align':[null,'left','center','justify'][schema.align[1].indexOf(d.align)]})) set([q,a,e].join(','),prop,v);
    token('container-max',px(d.width)); token('option-gap',px(d.options));
    set('#quiz-container','gap',px(d.gap)); set('.question-card__options','gap',px(d.options));
    if (d.density==='Thu gọn'||d.density==='Rộng rãi') set('.question-card,.panel', 'padding', d.density==='Thu gọn'?'12px':'24px');
    if(d.noProgress) set('#screen-quiz .progress','display','none');
    css.textContent = rules.join('\n');
  }
  system.addEventListener('change',paint);
  document.addEventListener('click',event=>{
    if (!event.target.closest?.('[data-action="toggle-theme"]')) return;
    theme=getCurrentTheme();
    delete saved.mode; delete saved.palette; delete saved.preset;
    draft={...saved}; write(key,saved); syncAppearanceTier1(); paint();
  });
  const quiz = form.querySelector('.modal__body');
  const main = document.createElement('div');
  main.className='pref-main';
  quiz.before(main);
  const nav = document.createElement('nav');
  nav.setAttribute('aria-label','Nhóm cài đặt');
  main.append(nav);
  const pages={}, controls={};
  function button(parent,title,handler) {
    const b=document.createElement('button');
    b.type='button'; b.textContent=title; b.onclick=handler; parent.append(b);
    return b;
  }
  let recordingAction = null;
  let recordingBtn = null;
  const hotkeyRows = {};
  let hotkeyStatusEl = null;

  function setHotkeyStatus(text = '', kind = '') {
    if (!hotkeyStatusEl) return;
    hotkeyStatusEl.textContent = text;
    hotkeyStatusEl.className = 'hotkey-status' + (kind ? ' is-' + kind : '');
  }

  function clearConflictHighlight() {
    for (const r of Object.values(hotkeyRows)) r.classList.remove('is-conflict');
  }

  function stopRecording(restoreUI = true) {
    if (!recordingAction) return;
    const prevKey = recordingAction;
    recordingAction = null;
    if (recordingBtn) {
      recordingBtn.classList.remove('is-recording');
      recordingBtn.setAttribute('aria-pressed', 'false');
      recordingBtn = null;
    }
    window.removeEventListener('keydown', onCaptureKeydown, true);
    if (restoreUI && controls[prevKey]) controls[prevKey]();
  }

  function onCaptureKeydown(e) {
    if (!recordingAction || !dialog.open) {
      stopRecording(false);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (e.isComposing) return;

    const rawKey = String(e.key || '');
    if (rawKey === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
      stopRecording(true);
      setHotkeyStatus('Đã hủy ghi phím.', '');
      return;
    }

    if (IGNORED_KEYS.has(rawKey)) {
      const held = [];
      if (e.ctrlKey) held.push('Ctrl');
      if (e.altKey) held.push('Alt');
      if (e.shiftKey) held.push('Shift');
      if (e.metaKey) held.push('Meta');
      if (held.length && recordingBtn) {
        recordingBtn.textContent = held.join('+') + '+...';
      }
      return;
    }

    const combo = eventToHotkey(e);
    if (!combo) {
      setHotkeyStatus('Phím này chưa được hỗ trợ. Hãy thử phím khác.', 'error');
      return;
    }

    const disallowed = isDisallowedHotkey(combo);
    if (disallowed) {
      setHotkeyStatus(disallowed, 'error');
      return;
    }

    const actionKey = recordingAction;
    const resolved = resolveHotkeys(draft);
    const conflict = findHotkeyConflict(resolved, actionKey, combo);
    clearConflictHighlight();
    if (conflict) {
      hotkeyRows[conflict.key]?.classList.add('is-conflict');
      hotkeyRows[actionKey]?.classList.add('is-conflict');
      setHotkeyStatus(`Phím "${formatHotkeyLabel(combo)}" đang trùng với "${conflict.label}". Hãy gỡ hoặc chọn phím khác.`, 'error');
      stopRecording(true);
      return;
    }

    draft[actionKey] = combo;
    stopRecording(false);
    controls[actionKey]?.();
    setHotkeyStatus(`Đã gán "${formatHotkeyLabel(combo)}" cho "${HOTKEY_ACTION_MAP[actionKey].label}". Bấm Lưu cài đặt để áp dụng.`, 'ok');
  }

  let syncAppearanceTier1 = () => {};

  function show(name) {
    stopRecording(true);
    Object.entries(pages).forEach(([n,{pane,tab}])=>{
      pane.hidden=n!==name; tab.setAttribute('aria-current',String(n===name));
    });
    pages[name].pane.scrollTop=0;
    if(dialog.open) pages[name].tab.scrollIntoView({block:'nearest',inline:'nearest'});
    report('');
  }
  const sync = () => {
    stopRecording(false);
    clearConflictHighlight();
    for(const fn of Object.values(controls)) fn();
    syncAppearanceTier1();
    paint();
  };
  const typography=document.createElement('section');
  typography.className='pref-typography';
  const advancedDetails = document.createElement('details');
  advancedDetails.className = 'pref-advanced';
  const advancedSummary = document.createElement('summary');
  advancedSummary.textContent = 'Tùy chỉnh nâng cao (màu riêng, phông chữ, cỡ chi tiết, ảnh nền)';
  const advancedBody = document.createElement('div');
  advancedBody.className = 'pref-advanced__body';
  advancedDetails.append(advancedSummary, advancedBody);

  for(const [name,fields] of Object.entries(sections)) {
    const pane = name==='Văn bản'?typography:name==='Làm bài'?quiz:document.createElement('section');
    const host = name==='Giao diện'?advancedBody:pane;
    if(pane!==typography) {
      if(pane!==quiz) pane.className='pref-pane';
      const tab=button(nav,name,()=>show(name));
      pages[name]={pane,tab}; main.append(pane);
    }
    if(name==='Văn bản') pane.innerHTML='<div class="pref-preview"><small>XEM TRƯỚC</small><strong class="question-card__body">Thủ đô của Việt Nam là gì?</strong><span class="option__text">A. Hà Nội</span><span class="accordion__text">Hà Nội là thủ đô của Việt Nam.</span></div><small>Cỡ chi tiết ưu tiên hơn cỡ chữ 4 mức. Phông chữ cần có sẵn trên máy.</small>';
    if(name==='Giao diện') advancedBody.innerHTML='<small>Các tùy chọn cũ vẫn được bảo toàn. Bấm Lưu cài đặt sau khi chỉnh trong mục nâng cao.</small>';
    if(name==='Phím tắt') {
      pane.innerHTML='<small>Bấm vào nút phím để gán phím tùy ý hoặc tổ hợp (VD: Ctrl+1, Alt+A, Shift+F). Esc hủy khi đang ghi. Phím tắt tự khóa khi đang nhập liệu.</small>';
      hotkeyStatusEl = document.createElement('div');
      hotkeyStatusEl.className = 'hotkey-status';
      hotkeyStatusEl.setAttribute('role', 'status');
      hotkeyStatusEl.setAttribute('aria-live', 'polite');
      pane.append(hotkeyStatusEl);
    }
    let lastHotkeyGroup = '';
    for(const [k,[label,type,max,def,step=1]] of Object.entries(fields)) {
      if (type === 'hotkey') {
        const meta = HOTKEY_ACTION_MAP[k];
        if (meta && meta.group !== lastHotkeyGroup) {
          lastHotkeyGroup = meta.group;
          const headingEl = document.createElement('div');
          headingEl.className = 'hotkey-group-title';
          headingEl.textContent = meta.group;
          host.append(headingEl);
        }
        const row = document.createElement('div');
        row.className = 'pref-row hotkey-row';
        row.dataset.hotkeyRow = k;
        hotkeyRows[k] = row;
        const title = document.createElement('span');
        title.textContent = label;
        const group = document.createElement('div');
        group.className = 'hotkey-controls';

        const captureBtn = document.createElement('button');
        captureBtn.type = 'button';
        captureBtn.className = 'hotkey-capture';
        captureBtn.dataset.hotkeyAction = k;
        captureBtn.setAttribute('aria-pressed', 'false');
        captureBtn.setAttribute('aria-label', 'Gán phím tắt cho ' + label);
        captureBtn.onclick = () => {
          if (recordingAction === k) {
            stopRecording(true);
            setHotkeyStatus('Đã hủy ghi phím.', '');
            return;
          }
          stopRecording(true);
          clearConflictHighlight();
          recordingAction = k;
          recordingBtn = captureBtn;
          captureBtn.classList.add('is-recording');
          captureBtn.classList.remove('is-empty');
          captureBtn.setAttribute('aria-pressed', 'true');
          captureBtn.textContent = 'Nhấn phím...';
          setHotkeyStatus(`Đang ghi phím cho "${label}" (nhấn Esc để hủy)...`, '');
          window.addEventListener('keydown', onCaptureKeydown, true);
        };

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'hotkey-clear';
        clearBtn.textContent = 'Gỡ';
        clearBtn.setAttribute('aria-label', 'Gỡ phím tắt ' + label);
        clearBtn.onclick = () => {
          stopRecording(true);
          clearConflictHighlight();
          draft[k] = '';
          controls[k]();
          setHotkeyStatus(`Đã gỡ phím tắt "${label}".`, '');
        };

        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'hotkey-reset';
        resetBtn.textContent = '↺';
        resetBtn.title = 'Đặt lại mặc định (' + formatHotkeyLabel(def) + ')';
        resetBtn.setAttribute('aria-label', 'Đặt lại phím tắt ' + label);
        resetBtn.onclick = () => {
          stopRecording(true);
          clearConflictHighlight();
          const resolved = resolveHotkeys(draft);
          const conflict = findHotkeyConflict(resolved, k, def);
          if (conflict) {
            hotkeyRows[conflict.key]?.classList.add('is-conflict');
            row.classList.add('is-conflict');
            setHotkeyStatus(`Không thể đặt lại "${label}" về "${formatHotkeyLabel(def)}" vì đang trùng với "${conflict.label}".`, 'error');
            return;
          }
          delete draft[k];
          controls[k]();
          setHotkeyStatus(`Đã đặt lại "${label}" về "${formatHotkeyLabel(def)}".`, 'ok');
        };

        group.append(captureBtn, clearBtn, resetBtn);
        row.append(title, group);
        host.append(row);

        controls[k] = () => {
          const val = resolveHotkeys(draft)[k];
          captureBtn.textContent = formatHotkeyLabel(val);
          captureBtn.classList.toggle('is-empty', !val);
          captureBtn.classList.remove('is-recording');
          captureBtn.setAttribute('aria-pressed', 'false');
          clearBtn.disabled = !val;
        };
        continue;
      }

      const row=document.createElement('div');
      row.className='pref-row'; host.append(row);
      const title=document.createElement('span'); title.textContent=label; row.append(title);
      const select=Array.isArray(type);
      const input=document.createElement(select?'select':'input');
      input.setAttribute('aria-label',label);
      if(select) for(const opt of type) input.add(new Option(opt,opt));
      else input.type=type===undefined?'checkbox':type==='color'?'color':'range';
      let num;
      if(input.type==='range') {
        title.style.width='100%';
        Object.assign(input,{min:type,max,step});
        num=input.cloneNode(); num.type='number'; num.setAttribute('aria-label',label+' • nhập số');
        num.onchange=()=>{ input.value=num.value||String(def); input.oninput(); };
        button(row,'−',()=>{ input.stepDown(); input.oninput(); }).setAttribute('aria-label','Giảm '+label);
        row.append(input);
        button(row,'+',()=>{ input.stepUp(); input.oninput(); }).setAttribute('aria-label','Tăng '+label);
        row.append(num);
        button(row,'↺',()=>{delete draft[k];sync();}).setAttribute('aria-label','Đặt lại '+label);
      } else row.append(input);
      controls[k]=()=>{
        if(input.type==='checkbox') input.checked=!!draft[k];
        else {
          const desktop=matchMedia('(min-width:768px)').matches;
          const fallback=k==='question'&&desktop?18:k==='width'&&desktop?(innerWidth>=1024?1120:920):def;
          input.value=draft[k]??(select?type[0]:fallback??'#10b981');
        }
        if(num) num.value=input.value;
      };
      input.oninput=()=>{
        draft[k]=input.type==='checkbox'?input.checked:num?Number(input.value):input.value;
        if(k==='mode') { delete draft.palette; delete draft.preset; controls.palette(); }
        if(k==='palette' || k==='accent' || k==='contrast') { delete draft.preset; }
        if(['base','question','answer','explanation','line','linked'].includes(k)) { delete draft.textScale; }
        if(num) num.value=input.value;
        syncAppearanceTier1();
        paint();
      };
    }
    if(Object.keys(fields).length) button(host,'Đặt lại '+name.toLowerCase()+' trên máy',()=>{
      stopRecording(true);
      for(const k in fields) delete draft[k];
      if (name === 'Giao diện') delete draft.preset;
      if (name === 'Văn bản') delete draft.textScale;
      if (name === 'Phím tắt') {
        delete draft.digits;
        clearConflictHighlight();
        setHotkeyStatus('Đã đặt lại toàn bộ phím tắt về mặc định.', 'ok');
      }
      sync();
    });
  }

  // ==================== GIAO DIỆN 2 TẦNG (CH-05) ====================
  const design = pages['Giao diện'].pane;
  const tier1 = document.createElement('div');
  tier1.className = 'pref-tier1';

  const tier1Intro = document.createElement('small');
  tier1Intro.textContent = 'Chọn 1 chạm để áp dụng và tự lưu ngay trên thiết bị. Toàn bộ tùy chỉnh chi tiết nằm trong mục Nâng cao bên dưới.';

  const presetHeading = document.createElement('div');
  presetHeading.className = 'pref-section-title';
  presetHeading.textContent = 'Chủ đề giao diện (6 mẫu xem trước)';

  const presetGrid = document.createElement('div');
  presetGrid.className = 'preset-grid';
  presetGrid.setAttribute('role', 'group');
  presetGrid.setAttribute('aria-label', 'Chọn mẫu giao diện');

  const scaleHeading = document.createElement('div');
  scaleHeading.className = 'pref-section-title';
  scaleHeading.textContent = 'Cỡ chữ thống nhất (4 mức)';

  const scaleGrid = document.createElement('div');
  scaleGrid.className = 'text-scale-grid';
  scaleGrid.setAttribute('role', 'group');
  scaleGrid.setAttribute('aria-label', 'Chọn cỡ chữ 4 mức');

  const tier1Actions = document.createElement('div');
  tier1Actions.className = 'pref-row pref-tier1-actions';

  const undoBar = document.createElement('div');
  undoBar.className = 'pref-undo-bar';
  undoBar.setAttribute('role', 'status');
  undoBar.setAttribute('aria-live', 'polite');
  undoBar.hidden = true;
  const undoText = document.createElement('span');
  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'pref-undo-btn';
  undoBtn.textContent = 'Hoàn tác (5s)';
  undoBar.append(undoText, undoBtn);

  let undoSnapshot = null;
  let undoTimer = null;
  let undoTickTimer = null;
  let undoDeadline = 0;

  function clearUndoBar() {
    clearTimeout(undoTimer);
    clearInterval(undoTickTimer);
    undoTimer = null;
    undoTickTimer = null;
    undoSnapshot = null;
    undoDeadline = 0;
    undoBar.hidden = true;
  }

  function showUndoBar(snapshotObj, labelText) {
    clearUndoBar();
    undoSnapshot = snapshotObj;
    undoDeadline = Date.now() + 5000;
    undoText.textContent = labelText;
    const updateCountdown = () => {
      const sec = Math.max(1, Math.ceil((undoDeadline - Date.now()) / 1000));
      undoBtn.textContent = `Hoàn tác (${sec}s)`;
    };
    updateCountdown();
    undoBar.hidden = false;
    undoTickTimer = setInterval(updateCountdown, 500);
    undoTimer = setTimeout(() => clearUndoBar(), 5000);
  }

  function persistAutoAppearance(nextSaved, nextTheme, undoSnap, labelText) {
    const prevSaved = saved;
    const prevDraft = { ...draft };
    const prevTheme = theme;
    saved = clean(nextSaved);
    draft = { ...draft };
    for (const k of [...APPEARANCE_KEYS, ...TYPOGRAPHY_KEYS]) {
      if (Object.hasOwn(saved, k)) draft[k] = saved[k];
      else delete draft[k];
    }
    if (!write(key, saved)) {
      saved = prevSaved;
      draft = prevDraft;
      theme = prevTheme;
      return false;
    }
    theme = nextTheme;
    const isLight = computeIsLight(saved, theme);
    applyTheme(isLight ? 'light' : 'dark');
    theme = getCurrentTheme();
    sync();
    apply();
    if (undoSnap) showUndoBar(undoSnap, labelText);
    return true;
  }

  undoBtn.onclick = () => {
    if (!undoSnapshot) return;
    const snap = undoSnapshot;
    clearUndoBar();
    picture = snap.picture;
    const ok = persistAutoAppearance(snap.saved, snap.theme, null, '');
    if (ok) report('Đã hoàn tác giao diện trước đó.');
  };

  for (const preset of APPEARANCE_PRESETS) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'preset-card' + (preset.preview.split ? ' preset-card--split' : '');
    card.dataset.presetId = preset.id;
    card.setAttribute('aria-pressed', 'false');
    card.style.setProperty('--pv-bg', preset.preview.bg);
    card.style.setProperty('--pv-card', preset.preview.card);
    card.style.setProperty('--pv-text', preset.preview.text);
    card.style.setProperty('--pv-muted', preset.preview.muted);
    card.style.setProperty('--pv-accent', preset.preview.accent);

    const thumb = document.createElement('span');
    thumb.className = 'preset-card__preview';
    thumb.setAttribute('aria-hidden', 'true');
    thumb.innerHTML = '<span class="preset-card__bar"></span><span class="preset-card__card"><span class="preset-card__line"></span><span class="preset-card__line preset-card__line--short"></span></span>';

    const titleEl = document.createElement('strong');
    titleEl.className = 'preset-card__title';
    titleEl.textContent = preset.name;

    const descEl = document.createElement('small');
    descEl.className = 'preset-card__desc';
    descEl.textContent = preset.desc;

    card.append(thumb, titleEl, descEl);
    card.onclick = () => {
      const snap = { saved: { ...saved }, picture, theme };
      const next = { ...saved };
      for (const k of APPEARANCE_KEYS) delete next[k];
      Object.assign(next, preset.values);
      persistAutoAppearance(next, theme, snap, `Đã áp dụng "${preset.name}".`);
    };
    presetGrid.append(card);
  }

  for (const scale of TEXT_SCALES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'text-scale-btn';
    btn.dataset.textScale = scale.id;
    btn.setAttribute('aria-pressed', 'false');
    const lbl = document.createElement('strong');
    lbl.textContent = scale.label;
    const hint = document.createElement('small');
    hint.textContent = scale.hint;
    btn.append(lbl, hint);
    btn.onclick = () => {
      const snap = { saved: { ...saved }, picture, theme };
      const next = { ...saved };
      for (const k of ['textScale', 'base', 'question', 'answer', 'linked', 'explanation', 'line']) delete next[k];
      Object.assign(next, scale.values);
      persistAutoAppearance(next, theme, snap, `Đã đổi cỡ chữ: ${scale.label}.`);
    };
    scaleGrid.append(btn);
  }

  const resetDefaultBtn = button(tier1Actions, 'Mặc định', () => {
    const snap = { saved: { ...saved }, picture, theme };
    const next = { ...saved };
    for (const k of [...APPEARANCE_KEYS, ...TYPOGRAPHY_KEYS]) delete next[k];
    if (root) root.dataset.quizFont = 'md';
    persistAutoAppearance(next, 'dark', snap, 'Đã đưa giao diện và cỡ chữ về mặc định.');
  });
  resetDefaultBtn.className = 'pref-default-btn';

  button(tier1Actions, 'Lưu thành hồ sơ', () => {
    const activeId = detectActivePreset(draft, theme);
    const activeObj = APPEARANCE_PRESETS.find((p) => p.id === activeId);
    show('Hồ sơ');
    title.value = activeObj ? activeObj.name + ' của tôi' : 'Giao diện của tôi';
    title.focus();
    title.select();
  });

  syncAppearanceTier1 = () => {
    const activePreset = detectActivePreset(draft, theme);
    for (const card of presetGrid.children) {
      card.setAttribute('aria-pressed', String(card.dataset.presetId === activePreset));
    }
    const activeScale = detectActiveTextScale(draft);
    for (const btn of scaleGrid.children) {
      btn.setAttribute('aria-pressed', String(btn.dataset.textScale === activeScale));
    }
  };

  tier1.append(tier1Intro, presetHeading, presetGrid, scaleHeading, scaleGrid, tier1Actions, undoBar);

  const upload = document.createElement('input');
  upload.type='file'; upload.accept='image/png,image/jpeg,image/webp';
  upload.setAttribute('aria-label','Ảnh nền');
  const heading=document.createElement('h3');
  heading.textContent='Chữ và cách đọc chi tiết';
  heading.tabIndex=-1;
  typography.prepend(heading);
  advancedBody.append('Ảnh nền • PNG, JPEG, WebP tối đa 1 MB',upload);
  upload.onchange=()=>{
    const file=upload.files[0];
    upload.value='';
    if(!file) return;
    if(file.size>1048576||!/^image\/(png|jpeg|webp)$/.test(file.type)) return report('Ảnh không hợp lệ hoặc quá lớn.');
    const reader=new FileReader();
    reader.onload=()=>{ if(dialog.open) {picture=reader.result; paint();} };
    reader.readAsDataURL(file);
  };
  button(advancedBody,'Bỏ ảnh nền',()=>{picture=''; paint();});
  advancedBody.append(typography);
  design.append(tier1, advancedDetails);
  const profiles=pages['Hồ sơ'].pane;
  profiles.innerHTML='<small>Hồ sơ gồm giao diện, văn bản, bố cục, tập trung và phím tắt. Không chứa nhạc, ảnh hay dữ liệu tài khoản. Quản lý hồ sơ có hiệu lực ngay.</small><input maxlength="50" placeholder="Tên hồ sơ" aria-label="Tên hồ sơ"><select aria-label="Hồ sơ"></select>';
  const title=profiles.querySelector('input'), list=profiles.querySelector('select');
  const bank = new Map(Object.entries(read(key+'.profiles')||{}));
  const refresh=()=>list.replaceChildren(...Array.from(bank.keys(),name=>new Option(name,name)));
  refresh();
  button(profiles,'Lưu thành hồ sơ',()=>{
    const n=title.value.trim();
    if(!n) return report('Nhập tên hồ sơ.');
    if(bank.has(n)&&!confirm('Thay thế hồ sơ này?')) return;
    bank.set(n,{...draft});
    if(write(key+'.profiles',Object.fromEntries(bank))) { refresh(); list.value=n; report('Đã lưu hồ sơ.'); }
  });
  button(profiles,'Xem thử hồ sơ',()=>{if(list.value){draft=clean(bank.get(list.value));sync();report('Chọn Lưu cài đặt để áp dụng.');}});
  button(profiles,'Xóa hồ sơ',()=>{
    if(list.value&&confirm('Xóa hồ sơ đã chọn?')) {bank.delete(list.value);write(key+'.profiles',Object.fromEntries(bank));refresh();}
  });
  button(profiles,'Xuất tùy chỉnh JSON',()=>{
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(draft)],{type:'application/json'}));
    a.download='ontap.json'; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  });
  const file=document.createElement('input');
  file.type='file';file.accept='.json';profiles.append('Nhập tùy chỉnh JSON',file);
  file.onchange=async()=>{
    try {
      const f=file.files[0]; file.value='';
      if(!f||f.size>32000) throw Error();
      const data=JSON.parse(await f.text());
      if(!isValidImportedPreferences(data)) throw Error();
      const cleaned = clean(data);
      const conflicts = findAllHotkeyConflicts(resolveHotkeys(cleaned));
      if(dialog.open){
        draft=cleaned;sync();
        report(conflicts.length
          ? `Tệp có phím tắt trùng ("${formatHotkeyLabel(conflicts[0].combo)}"). Hãy sửa ở mục Phím tắt trước khi lưu.`
          : 'Chọn Lưu cài đặt để áp dụng.');
      }
    } catch {report('Tệp cấu hình không hợp lệ.');}
  };
  const dock=document.createElement('aside');
  dock.className='study-dock pref-row';dock.hidden=true;document.body.append(dock);
  const clock=document.createElement('button'); clock.type='button'; clock.hidden=true; dock.append(clock);
  const audio=initStudyAudio(pages['Âm thanh'].pane,dock,report);
  const focus=pages['Tập trung'].pane;
  let timer;
  const info=document.createElement('small'); focus.append(info);
  function stop() {
    clearInterval(timer); clock.hidden=true; audio.update(); info.textContent='Đồng hồ học độc lập với giờ thi. Hẹn giờ có hiệu lực ngay.';
  }
  stop();
  function start(countUp) {
    stop();
    let from=Date.now(), resting=false, eye=0;
    const work=draft.work||25, rest=draft.rest||5, remind=draft.eye;
    function tick() {
      let seconds=Math.floor((Date.now()-from)/1000);
      if(!countUp && seconds>=(resting?rest:work)*60) {
        resting=!resting; from=Date.now();seconds=eye=0;
        document.dispatchEvent(new CustomEvent('study-tone',{detail:'break'}));
        toast?.(resting?'Đến giờ nghỉ. Đồng hồ thi vẫn chạy.':'Tiếp tục học.','info');
      }
      if(!resting&&remind&&seconds-eye>=remind*60) {eye=seconds; toast?.('Hãy nhìn ra xa để mắt nghỉ ngơi.','info');}
      const t=countUp?seconds:(resting?rest:work)*60-seconds;
      clock.textContent=info.textContent=(resting?'Nghỉ ':'Học ')+Math.floor(t/60)+':'+String(t%60).padStart(2,'0');
    }
    clock.hidden=false;dock.hidden=false;tick();timer=setInterval(tick,1000);
  }
  button(focus,'Bắt đầu Pomodoro',()=>start(false));
  button(focus,'Bắt đầu đếm xuôi',()=>start(true));
  button(focus,'Dừng đồng hồ học',stop);
  button(focus,'Bật / tắt toàn màn hình',async()=>{
    try { if(document.fullscreenElement) await document.exitFullscreen(); else await root.requestFullscreen(); }
    catch {report('Trình duyệt chưa hỗ trợ toàn màn hình.');}
  });
  clock.onclick=()=>{document.querySelector('[data-action="open-settings"]')?.click();show('Tập trung');};
  window.addEventListener('keydown',e=>{
    if(saved.disabled||shouldIgnoreHotkeyEvent(e)) return;
    const pressed=eventToHotkey(e);
    if(!pressed) return;
    const hk=activeHotkeys;
    if(hk.music && pressed===hk.music) {
      e.preventDefault();
      audio.toggle();
      return;
    }
    if(hk.focus && pressed===hk.focus) {
      e.preventDefault();
      root.toggleAttribute('data-quiet');
    }
  });
  const snapshot=()=>JSON.stringify([...new FormData(form)]);
  form.addEventListener('preferences-open',()=>{
    stopRecording(false);
    setHotkeyStatus('', '');
    clearUndoBar();
    advancedDetails.open = false;
    initial=snapshot();draft={...saved};picture=image;sync();show('Giao diện');
    nav.scrollTop=nav.scrollLeft=0;
  });
  dialog.addEventListener('close',()=>{ stopRecording(false); clearUndoBar(); draft={...saved}; picture=image; paint(); });
  function renderHotkeyHints(hk) {
    const bar = document.getElementById('quiz-hotkey-bar');
    if (bar) {
      bar.replaceChildren();
      const addItem = (keys, text) => {
        const span = document.createElement('span');
        keys.forEach((kText, idx) => {
          if (idx > 0) span.append(' / ');
          const kbd = document.createElement('kbd');
          kbd.className = 'kbd-hint';
          kbd.textContent = kText;
          span.append(kbd);
        });
        span.append(' ' + text);
        bar.append(span);
      };
      const ansKeys = [hk.ans1, hk.ans2, hk.ans3, hk.ans4];
      const letters = ['A', 'B', 'C', 'D'];
      if (ansKeys.every((v) => v && v.length === 1) && ansKeys.join('') === '1234') {
        const span = document.createElement('span');
        const k1 = document.createElement('kbd'); k1.className = 'kbd-hint'; k1.textContent = '1';
        const k4 = document.createElement('kbd'); k4.className = 'kbd-hint'; k4.textContent = '4';
        span.append(k1, '–', k4, ' Chọn A–D');
        bar.append(span);
      } else {
        const boundAns = ansKeys.map((k, i) => (k ? `${formatHotkeyLabel(k)}:${letters[i]}` : null)).filter(Boolean);
        if (boundAns.length) addItem(boundAns, 'Chọn đáp án');
      }
      if (hk.previous) {
        addItem(hk.previous === 'ArrowLeft' ? ['←'] : [formatHotkeyLabel(hk.previous), '←'], 'Câu trước');
      }
      if (hk.next) {
        addItem(hk.next === 'ArrowRight' ? ['→'] : [formatHotkeyLabel(hk.next), '→'], 'Câu tiếp');
      }
      if (hk.flag) addItem([formatHotkeyLabel(hk.flag)], 'Gắn cờ');
    }
    const back = document.querySelector('#btn-prev kbd');
    const forward = document.querySelector('#btn-next kbd');
    if (back) {
      back.hidden = !hk.previous;
      back.textContent = hk.previous === 'ArrowLeft' ? '←' : (hk.previous ? formatHotkeyLabel(hk.previous) + ' / ←' : '');
    }
    if (forward) {
      forward.hidden = !hk.next;
      forward.textContent = hk.next === 'ArrowRight' ? '→' : (hk.next ? formatHotkeyLabel(hk.next) + ' / →' : '');
    }
  }
  function apply() {
    root.toggleAttribute('data-disable-keys',!!saved.disabled);
    root.dataset.advance=saved.advance||0;
    root.dataset.group=saved.group||1;
    root.dataset.goal=saved.goal||0;
    root.toggleAttribute('data-percent',!!saved.percent);
    root.toggleAttribute('data-dnd',!!saved.dnd);
    root.toggleAttribute('data-quick-submit',!!saved.quickSubmit);
    activeHotkeys = resolveHotkeys(saved);
    for (const { key: ak } of HOTKEY_ACTIONS) root.dataset['hk_' + ak] = activeHotkeys[ak];
    renderHotkeyHints(activeHotkeys);
    paint();
  }
  apply();
  return {
    needsRefresh:()=>['group','advance','goal','percent'].some(k=>draft[k]!==saved[k]),
    quizChanged:()=>snapshot()!==initial,
    commit() {
      stopRecording(true);
      const conflicts = findAllHotkeyConflicts(resolveHotkeys(draft));
      if (conflicts.length) {
        const c = conflicts[0];
        show('Phím tắt');
        clearConflictHighlight();
        hotkeyRows[c.first.key]?.classList.add('is-conflict');
        hotkeyRows[c.second.key]?.classList.add('is-conflict');
        const msg = `Phím "${formatHotkeyLabel(c.combo)}" đang trùng giữa "${c.first.label}" và "${c.second.label}".`;
        setHotkeyStatus(msg, 'error');
        report(msg);
        return false;
      }
      if(picture!==image&&!write(key+'.image',picture)) return false;
      if(!write(key,draft)) return false;
      image=picture; saved={...draft}; apply();
      applyTheme(getCurrentTheme());
      return true;
    }
  };
}
