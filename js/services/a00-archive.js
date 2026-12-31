/* ==========================================================================
   js/services/a00-archive.js — Kho lưu trữ & xuất dữ liệu học tập cục bộ (JSON)
   - Dành cho học sinh 3 môn: Toán, Vật lí, Tin học (độc lập với Gemini).
   - Chỉ đọc dữ liệu của học sinh đang đăng nhập; áp dụng danh sách trường cho phép
     (strict allowlist) để loại hoàn toàn thông tin định danh (UID, email, tên, lớp).
   - Phân biệt rõ: đúng, sai, đúng một phần (Đ/S), bỏ trống và thiếu dữ liệu.
   - Tương thích lịch sử cũ: IndexedDB, snapshot đầy đủ, snapshot chỉ còn mã câu
     và hàng đợi lịch sử offline.
   Dev by Thkc
   ========================================================================== */

import { gradeQuiz } from '../quiz/grader.js';
import { itemParameters } from './knowledge-graph.service.js';
import { getSubjectTopicsMeta, loadQuestionsByKeys } from './data.service.js';

export const subjects = Object.freeze({ toan: 'Toán', vatly: 'Vật lí', tinhoc: 'Tin học' });

export const EXPORT_SCHEMA_VERSION = 2;

const DAY_MS = 86400000;
const OFFLINE_QUEUE_KEY = 'thkc_offline_queue_v1';

const TYPE_ALIASES = Object.freeze({
  mcq: 'mcq',
  multiple_choice: 'mcq',
  choice: 'mcq',
  truefalse: 'truefalse',
  true_false: 'truefalse',
  tf: 'truefalse',
  short: 'short',
  short_answer: 'short',
  fill: 'short',
  fill_blank: 'short',
});

const ALLOWED_MODES = new Set(['practice', 'cbt', 'roadmap', 'class', 'unknown']);
const ALLOWED_CERTAINTY = new Set(['sure', 'unsure', 'guess']);
const ALLOWED_EXPOSURES = new Set(['first_recorded', 'repeat', 'review', 'possible_variant', 'unknown']);
const ALLOWED_ITEM_STATUSES = new Set(['correct', 'wrong', 'partial', 'unanswered', 'wrong_or_unanswered', 'missing_data']);
const ALLOWED_SOURCES = new Set(['archive_idb', 'legacy_snapshot', 'legacy_snapshot_keys_only', 'legacy_history_queue']);
const ALLOWED_COMPLETENESS = new Set(['complete', 'partial', 'legacy_summary_only']);

export const ALLOWED_EXPORT_FIELDS = Object.freeze({
  topLevel: Object.freeze([
    'schemaVersion',
    'version',
    'exportedAt',
    'generatedAt',
    'privacy',
    'filters',
    'dictionary',
    'summary',
    'missing',
    'missingDetails',
    'checks',
    'roadmap',
    'attempts',
  ]),
  attempt: Object.freeze([
    'id',
    'subject',
    'subjectName',
    'attemptNumber',
    'date',
    'dateIso',
    'duration',
    'score',
    'earned',
    'maximum',
    'correctCount',
    'wrongCount',
    'unansweredCount',
    'totalQuestions',
    'topicId',
    'levelId',
    'mode',
    'retry',
    'legacy',
    'source',
    'dataCompleteness',
    'missingFields',
    'regradedScore',
    'scoreMismatch',
    'items',
  ]),
  item: Object.freeze([
    'questionId',
    'key',
    'originalKey',
    'version',
    'packVersion',
    'topic',
    'topicName',
    'skill',
    'level',
    'type',
    'part',
    'attemptNumber',
    'exposure',
    'daysSince',
    'question',
    'choices',
    'statements',
    'statementSummary',
    'needsImage',
    'answer',
    'explanation',
    'chosen',
    'answered',
    'correct',
    'status',
    'points',
    'maxPoints',
    'quality',
    'irt',
    'seconds',
    'flagged',
    'certainty',
    'changes',
    'cause',
    'missingFields',
  ]),
  statement: Object.freeze(['id', 'text', 'answer', 'chosen', 'answered', 'correct', 'status', 'irt']),
  choice: Object.freeze(['index', 'text']),
  irt: Object.freeze(['a', 'b', 'c', 'expectedSec', 'source', 'sampleSize', 'rPb']),
  check: Object.freeze(['date', 'dateIso', 'estimate', 'score']),
  roadmap: Object.freeze(['subject', 'week', 'date', 'kind', 'minutes']),
});

export const EXPORT_DICTIONARY = Object.freeze({
  date: 'Unix ms (null nếu bản ghi cũ thiếu thời điểm làm bài)',
  duration: 'Thời gian làm cả bài tính bằng giây (null nếu thiếu)',
  seconds: 'Giây ước lượng trên từng câu (null nếu thiếu)',
  version: 'Phiên bản câu hỏi hoặc phiên bản gói đề nếu có (null nếu không có)',
  attemptNumber: 'Lần làm theo thứ tự thời gian trên thiết bị trong từng môn (ở cấp bài và cấp từng câu; null nếu thiếu mốc thời gian)',
  chosen: 'Đáp án học sinh đã chọn (trắc nghiệm là index gốc của choices; đúng/sai xem statements; null nếu bỏ trống hoặc thiếu dữ liệu)',
  status: 'Phân biệt trạng thái lượt làm: correct = đúng, wrong = sai, partial = Đ/S đúng một phần, unanswered = bỏ trống, wrong_or_unanswered = lịch sử cũ chỉ lưu danh sách câu chưa đúng, missing_data = thiếu đáp án học sinh hoặc thiếu khóa chấm',
  statements: 'Kết quả từng ý Đúng/Sai gồm answer, chosen, answered, correct và status riêng từng ý',
  missingFields: 'Danh sách trường dữ liệu bị thiếu ở lượt/bài này (tách bạch với làm sai)',
  irt: 'a, c và expectedSec là tham số khởi tạo. b được điều chỉnh tạm theo mẫu nếu source=provisional_group. rPb là tương quan, không phải a.',
  quality: 'unverified = chưa xác minh. Phải bỏ qua câu có quality = key_mismatch khi phân tích, không dùng câu này để ước lượng năng lực.',
  exposure: 'first_recorded là lần đầu trên thiết bị. possible_variant là nghi trùng theo mẫu số.',
  cause: 'Nhãn tự chọn sau khi làm sai. certainty là mức tự tin tự khai.',
  legacy: 'Khôi phục từ lịch sử cũ trên thiết bị. Một số trường hành vi hoặc chi tiết câu có thể thiếu.',
  privacy: 'Chỉ xuất dữ liệu của tài khoản đang đăng nhập theo danh sách trường cho phép; đã loại UID, email, họ tên, mã học sinh và thông tin lớp.',
});

function fnv1a32(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function belongsToOwner(record, ownerUid = '') {
  const cleanOwner = typeof ownerUid === 'string' ? ownerUid.trim() : '';
  if (!cleanOwner || !record || typeof record !== 'object') return true;
  const candidates = [
    record.uid,
    record.ownerUid,
    record.userId,
    record.studentUid,
    record.user?.uid,
  ];
  for (const val of candidates) {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      if (String(val).trim() !== cleanOwner) return false;
    }
  }
  return true;
}

function sanitizeOpaqueId(rawId, ownerUid = '', prefix = 'att') {
  const s = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).trim() : '';
  if (!s) return `${prefix}_unknown`;
  const uidStr = typeof ownerUid === 'string' ? ownerUid.trim() : '';
  const lower = s.toLowerCase();
  const uidLower = uidStr.toLowerCase();
  const leaksUid = Boolean(uidStr) && (
    lower === uidLower ||
    (uidStr.length >= 4 && lower.includes(uidLower))
  );
  const leaksEmail = /@/.test(s);
  if (leaksUid || leaksEmail) return `${prefix}_${fnv1a32(s)}`;
  return s.slice(0, 120);
}

function safeNumber(value, { min = -Infinity, max = Infinity } = {}) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function safeString(value, maxLen = 4000) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

function safeVersion(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, 80) : null;
  }
  return null;
}

function toIsoOrNull(epochMs) {
  const ms = safeNumber(epochMs, { min: 1 });
  if (ms === null) return null;
  try {
    return new Date(ms).toISOString();
  } catch {
    return null;
  }
}

function normalizeQuestionType(rawType, q = null) {
  const t = TYPE_ALIASES[String(rawType || '').toLowerCase().trim()];
  if (t) return t;
  if (Array.isArray(q?.statements) && q.statements.length > 0) return 'truefalse';
  if (Array.isArray(q?.options) && q.options.length > 0) return 'mcq';
  return null;
}

function normalizePart(rawPart, type) {
  const p = Number(rawPart);
  if (p === 1 || p === 2 || p === 3) return p;
  if (type === 'mcq') return 1;
  if (type === 'truefalse') return 2;
  if (type === 'short') return 3;
  return null;
}

function inferMetaFromKey(rawKey) {
  const key = String(rawKey || '').trim();
  const match = /^(?:T[A-Z0-9]+-)?([A-Z0-9_]+)-([A-Z0-9_]+)-(NB|TH|VD|VDC)-\d+$/i.exec(key);
  if (!match) return { topic: null, level: null };
  return {
    topic: match[2] ? match[2].toUpperCase() : null,
    level: match[3] ? match[3].toUpperCase() : null,
  };
}

function buildTopicNameMap(customMap = null) {
  const out = {};
  for (const subjectId of Object.keys(subjects)) {
    const map = new Map();
    try {
      const metaList = getSubjectTopicsMeta(subjectId);
      if (Array.isArray(metaList)) {
        for (const t of metaList) {
          if (t?.id && t?.name) map.set(String(t.id), String(t.name));
        }
      }
    } catch { /* ignore when taxonomy not yet loaded */ }
    const extra = customMap?.[subjectId];
    if (extra && typeof extra === 'object') {
      const entries = extra instanceof Map ? extra.entries() : Object.entries(extra);
      for (const [k, v] of entries) {
        if (k && typeof v === 'string' && v.trim()) map.set(String(k), v.trim());
      }
    }
    out[subjectId] = map;
  }
  return out;
}

function resolveTopicName(subjectId, topicId, explicitName, topicMaps) {
  const clean = safeString(explicitName, 200);
  if (clean) return clean;
  if (!topicId) return null;
  return topicMaps?.[subjectId]?.get(String(topicId)) || null;
}

function sanitizeIrt(raw) {
  if (!raw || typeof raw !== 'object') return undefined;
  const out = {};
  for (const field of ['a', 'b', 'c', 'expectedSec', 'sampleSize', 'rPb']) {
    const n = safeNumber(raw[field]);
    if (n !== null) out[field] = n;
  }
  if (typeof raw.source === 'string' && raw.source.trim()) {
    out.source = raw.source.trim().slice(0, 64);
  }
  return Object.keys(out).length ? out : undefined;
}

function sanitizeChoices(rawChoices) {
  if (!Array.isArray(rawChoices) || !rawChoices.length) return undefined;
  return rawChoices.map((opt, idx) => {
    if (typeof opt === 'string') return { index: idx, text: opt };
    const index = Number.isInteger(Number(opt?.index)) ? Number(opt.index) : idx;
    const text = opt?.text != null ? String(opt.text) : '';
    return { index, text };
  });
}

function sanitizeChosen(value, type, statements = null) {
  if (value === null || value === undefined) return null;
  if (type === 'truefalse') {
    const out = {};
    if (Array.isArray(value)) {
      const ids = Array.isArray(statements) && statements.length
        ? statements.map((s, i) => String(s?.id || ['a', 'b', 'c', 'd'][i] || `s${i + 1}`).toLowerCase())
        : ['a', 'b', 'c', 'd'];
      ids.forEach((sid, i) => {
        out[sid] = typeof value[i] === 'boolean' ? value[i] : null;
      });
      return out;
    }
    if (typeof value === 'object') {
      const validIds = Array.isArray(statements) && statements.length
        ? statements.map((s, i) => String(s?.id || ['a', 'b', 'c', 'd'][i] || `s${i + 1}`).toLowerCase())
        : Object.keys(value).map((k) => String(k).trim().toLowerCase()).filter((k) => /^[a-z0-9_]{1,8}$/.test(k));
      for (const sid of validIds) {
        const picked = value[sid];
        out[sid] = typeof picked === 'boolean' ? picked : null;
      }
      return Object.keys(out).length ? out : null;
    }
    return null;
  }
  if (type === 'mcq') {
    const num = safeNumber(value, { min: 0, max: 26 });
    if (num !== null && Number.isInteger(num)) return num;
    return safeString(value, 200);
  }
  if (type === 'short') {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    return safeString(value, 300);
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return safeString(value, 300);
  if (typeof value === 'object' && !Array.isArray(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const cleanKey = String(k).trim().toLowerCase();
      if (/^[a-z0-9_]{1,8}$/.test(cleanKey) && (typeof v === 'boolean' || v === null)) {
        out[cleanKey] = v;
      }
    }
    return Object.keys(out).length ? out : null;
  }
  return null;
}

function sanitizeAnswerKey(value, type) {
  if (value === null || value === undefined) return null;
  if (type === 'mcq') {
    const num = safeNumber(value, { min: 0, max: 26 });
    if (num !== null && Number.isInteger(num)) return num;
    return safeString(value, 200);
  }
  if (type === 'truefalse') {
    if (Array.isArray(value)) return value.map((v) => (typeof v === 'boolean' ? v : null));
    if (typeof value === 'boolean') return value;
    return null;
  }
  if (Array.isArray(value)) {
    const list = value
      .filter((v) => typeof v === 'string' || typeof v === 'number')
      .map((v) => String(v).trim())
      .filter(Boolean);
    return list.length ? list : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value;
  return safeString(value, 300);
}

function hasPresentRawAnswer(val) {
  if (val === null || val === undefined) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (typeof val === 'number') return Number.isFinite(val);
  if (typeof val === 'boolean') return true;
  if (Array.isArray(val)) return val.some((v) => typeof v === 'boolean');
  if (typeof val === 'object') return Object.values(val).some((v) => typeof v === 'boolean');
  return false;
}

function buildStatementResults(rawStatements, chosenMap, { hasAnswers, questionForIrt = null } = {}) {
  if (!Array.isArray(rawStatements) || !rawStatements.length) return { statements: undefined, statementSummary: undefined };
  const summary = { total: 0, answered: 0, correct: 0, wrong: 0, unanswered: 0, missing: 0 };
  const statements = rawStatements
    .filter((s) => s && typeof s === 'object')
    .map((s, idx) => {
      const id = String(s.id || ['a', 'b', 'c', 'd'][idx] || `s${idx + 1}`).trim().toLowerCase();
      const text = s.text != null ? String(s.text) : null;
      const answer = typeof s.answer === 'boolean' ? s.answer : null;
      const fromMap = chosenMap && typeof chosenMap === 'object'
        ? (Array.isArray(chosenMap) ? chosenMap[idx] : chosenMap[id])
        : undefined;
      const rawPicked = typeof fromMap === 'boolean'
        ? fromMap
        : (typeof s.chosen === 'boolean' ? s.chosen : null);
      const chosen = hasAnswers && typeof rawPicked === 'boolean' ? rawPicked : null;

      let answered;
      let correct;
      let status;
      if (!hasAnswers) {
        answered = null;
        correct = null;
        status = 'missing_data';
        summary.missing += 1;
      } else if (chosen === null) {
        answered = false;
        correct = null;
        status = 'unanswered';
        summary.unanswered += 1;
      } else if (answer === null) {
        answered = true;
        correct = null;
        status = 'missing_data';
        summary.answered += 1;
        summary.missing += 1;
      } else if (chosen === answer) {
        answered = true;
        correct = true;
        status = 'correct';
        summary.answered += 1;
        summary.correct += 1;
      } else {
        answered = true;
        correct = false;
        status = 'wrong';
        summary.answered += 1;
        summary.wrong += 1;
      }
      summary.total += 1;

      const irt = sanitizeIrt(s.irt || (questionForIrt ? itemParameters(questionForIrt, s) : undefined));
      return {
        id,
        text,
        answer,
        chosen,
        answered,
        correct,
        status,
        ...(irt ? { irt } : {}),
      };
    });

  return statements.length
    ? { statements, statementSummary: summary }
    : { statements: undefined, statementSummary: undefined };
}

function resolveItemOutcome({ type, hasAnswers, hasAnswerKey, answered, isCorrect, points, maxPoints, statementSummary }) {
  if (!hasAnswers) {
    return { answered: null, correct: null, status: 'missing_data' };
  }
  if (type === 'truefalse' && statementSummary && statementSummary.total > 0) {
    if (statementSummary.answered === 0) {
      return { answered: false, correct: null, status: 'unanswered' };
    }
    if (statementSummary.missing > 0 && statementSummary.correct === 0 && statementSummary.wrong === 0) {
      return { answered: true, correct: null, status: 'missing_data' };
    }
    if (statementSummary.correct === statementSummary.total && statementSummary.missing === 0) {
      return { answered: true, correct: true, status: 'correct' };
    }
    if (statementSummary.correct > 0) {
      return { answered: true, correct: false, status: 'partial' };
    }
    return { answered: true, correct: false, status: 'wrong' };
  }
  if (answered === false) {
    return { answered: false, correct: null, status: 'unanswered' };
  }
  if (!hasAnswerKey) {
    return { answered: true, correct: null, status: 'missing_data' };
  }
  if (isCorrect === true) {
    return { answered: true, correct: true, status: 'correct' };
  }
  if (type === 'truefalse' && safeNumber(points, { min: 0 }) > 0 && safeNumber(maxPoints, { min: 0 }) > Number(points)) {
    return { answered: true, correct: false, status: 'partial' };
  }
  return { answered: true, correct: false, status: 'wrong' };
}

function collectItemMissingFields(row) {
  const list = [];
  if (row.version === null) list.push('version');
  if (!row.topic) list.push('topic');
  if (!row.question) list.push('question');
  if (row.answered === null) list.push('chosen');
  const hasStmtAnswers = Array.isArray(row.statements) && row.statements.some((s) => typeof s.answer === 'boolean');
  if (row.answer === null && !hasStmtAnswers) list.push('answer_key');
  if (row.status === 'missing_data' || row.status === 'wrong_or_unanswered') list.push('grading');
  if (row.seconds === null) list.push('seconds');
  if (row.flagged === null) list.push('flagged');
  return list;
}

function collectAttemptMissingFields(attempt) {
  const list = [];
  if (attempt.date === null) list.push('date');
  if (attempt.duration === null) list.push('duration');
  if (attempt.score === null) list.push('score');
  if (attempt.retry === null) list.push('retry');
  if (attempt.dataCompleteness === 'legacy_summary_only') {
    list.push('question_list', 'student_answers', 'per_item_results', 'time_per_question');
  } else if (Array.isArray(attempt.items) && attempt.items.length > 0) {
    if (attempt.items.every((q) => q.seconds === null)) list.push('time_per_question');
    if (attempt.items.every((q) => q.version === null)) list.push('question_version');
    if (attempt.items.some((q) => q.status === 'missing_data' || q.status === 'wrong_or_unanswered')) {
      list.push('incomplete_item_grading');
    }
  }
  return [...new Set(list)];
}

export function permitted(result) {
  if (!result || typeof result !== 'object') return false;
  const subjectId = result.subjectId || result.subject;
  if (!Object.hasOwn(subjects, subjectId) || result.deferredGrading || result.hidden === true ||
      result.allowSelectiveHarvest === false || result.evalSource === 'unrated_private' ||
      result.scoreVisibility === 'hidden' || result.answerVisibility === 'hidden' ||
      result.answerVisibility === 'never') return false;
  if (!result.assignmentId) return true;
  return (result.scoreVisibility === 'immediate' || result.resultsReleased === true) &&
    (['immediate', 'instant'].includes(result.answerVisibility) ||
      (result.answerVisibility === 'after_release' && result.resultsReleased === true));
}

function transaction(uid, mode, run) {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('INDEXEDDB_UNAVAILABLE'));
  }
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('ontap-a00-v1', 1);
    open.onupgradeneeded = () => {
      const store = open.result.createObjectStore('attempts', { keyPath: ['uid', 'id'] });
      store.createIndex('owner', 'uid');
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('attempts', mode);
      const request = run(tx.objectStore('attempts'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}

function normalizeLegacyQuestion(raw, saved, idx) {
  if (!raw || typeof raw !== 'object') return null;
  const type = normalizeQuestionType(raw.type, raw) || 'mcq';
  const key = String(raw.key || raw.id || `legacy_${idx}`).trim();
  const inferred = inferMetaFromKey(key);
  const options = type === 'mcq' && Array.isArray(raw.options)
    ? raw.options.map((o, i) => (
        typeof o === 'string'
          ? { index: i, text: o }
          : { index: Number.isInteger(Number(o?.index)) ? Number(o.index) : i, text: String(o?.text ?? ''), ...(o?.image ? { image: o.image } : {}) }
      ))
    : undefined;
  const statements = type === 'truefalse' && Array.isArray(raw.statements)
    ? raw.statements.filter(Boolean).map((s, i) => ({
        ...s,
        id: String(s.id || ['a', 'b', 'c', 'd'][i] || `s${i + 1}`).trim().toLowerCase(),
        text: String(s.text ?? s.question ?? ''),
      }))
    : undefined;
  return {
    ...raw,
    id: String(raw.id || key),
    key,
    originalKey: String(raw.originalKey || raw.id || key),
    type,
    part: normalizePart(raw.part, type),
    subjectId: raw.subjectId || saved?.subjectId || saved?.subject,
    topicId: raw.topicId || inferred.topic || saved?.topicId || null,
    levelId: raw.levelId || inferred.level || saved?.levelId || null,
    ...(options ? { options } : {}),
    ...(statements ? { statements } : {}),
  };
}

function item(q, result, detailKey, { legacy = false, hasAnswers = true, topicMaps = null } = {}) {
  const subjectId = result.subjectId || result.subject || q.subjectId;
  const key = String(q.key || q.id || '').trim();
  const originalKey = String(q.originalKey || q.id || key).trim();
  const inferred = inferMetaFromKey(originalKey || key);
  const detail = result.details?.[detailKey] ?? result.details?.[key] ?? null;
  const type = normalizeQuestionType(q.type, q);
  const part = normalizePart(q.part, type);
  const topic = safeString(q.topicId, 80) || inferred.topic || safeString(result.topicId, 80) || null;
  const topicName = resolveTopicName(subjectId, topic, q.topicName, topicMaps);
  const level = safeString(q.levelId, 32) || inferred.level || safeString(result.levelId, 32) || null;
  const version = safeVersion(q.version ?? q.questionVersion ?? q.v ?? q.packVersion);
  const packVersion = safeVersion(q.packVersion);
  const choices = type === 'mcq' ? sanitizeChoices(q.options) : undefined;

  const rawUserAns = hasAnswers
    ? (detail && detail.userAnswer !== undefined ? detail.userAnswer : result.answers?.[key])
    : null;
  const chosen = hasAnswers ? sanitizeChosen(rawUserAns, type, q.statements) : null;
  const { statements, statementSummary } = type === 'truefalse'
    ? buildStatementResults(q.statements, chosen, { hasAnswers, questionForIrt: q })
    : { statements: undefined, statementSummary: undefined };

  const hasAnswerKey = type === 'truefalse'
    ? Boolean(statements && statements.some((s) => typeof s.answer === 'boolean'))
    : q.answer !== undefined && q.answer !== null && (!Array.isArray(q.answer) || q.answer.length > 0);
  const answeredFlag = hasAnswers
    ? (detail && typeof detail.answered === 'boolean' ? detail.answered : hasPresentRawAnswer(chosen))
    : null;
  const outcome = resolveItemOutcome({
    type,
    hasAnswers,
    hasAnswerKey,
    answered: answeredFlag,
    isCorrect: detail?.isCorrect,
    points: detail?.points,
    maxPoints: detail?.maxPoints,
    statementSummary,
  });

  const canScore = outcome.status !== 'missing_data' && outcome.status !== 'wrong_or_unanswered';
  const points = canScore ? (safeNumber(detail?.points, { min: 0 }) ?? 0) : null;
  const maxPoints = safeNumber(detail?.maxPoints, { min: 0 });
  const rawSeconds = result.timePerQuestion?.[key];
  const seconds = safeNumber(rawSeconds, { min: 0 });
  const hasFlagMap = Boolean(result.flagged && typeof result.flagged === 'object');
  const flagged = hasFlagMap ? Boolean(result.flagged[key]) : (legacy ? null : false);
  const certainty = ALLOWED_CERTAINTY.has(result.certainty?.[key]) ? result.certainty[key] : null;
  const changes = type === 'mcq' && result.changes && typeof result.changes === 'object'
    ? (safeNumber(result.changes[key], { min: 0 }) ?? 0)
    : null;
  const cause = safeString(result.causes?.[key], 64);
  const irt = statements ? undefined : sanitizeIrt(itemParameters(q));
  const needsImage = Boolean(
    q.image ||
    (Array.isArray(q.options) && q.options.some((o) => o?.image)) ||
    (Array.isArray(q.statements) && q.statements.some((s) => s?.image))
  );

  const built = {
    questionId: key,
    key,
    originalKey,
    version,
    packVersion,
    topic,
    topicName,
    skill: safeString(q.skill, 120),
    level,
    type,
    part,
    attemptNumber: null,
    exposure: 'unknown',
    daysSince: null,
    question: typeof q.question === 'string' && q.question.trim() ? q.question : null,
    ...(choices ? { choices } : {}),
    ...(statements ? { statements, statementSummary } : {}),
    needsImage,
    answer: sanitizeAnswerKey(q.answer, type),
    explanation: safeString(q.explanation, 8000),
    chosen,
    answered: outcome.answered,
    correct: outcome.correct,
    status: outcome.status,
    points,
    maxPoints,
    quality: safeString(q.qualityFlag, 40) || 'unverified',
    ...(irt ? { irt } : {}),
    seconds,
    flagged,
    certainty,
    changes,
    cause,
    missingFields: [],
  };
  built.missingFields = collectItemMissingFields(built);
  return built;
}

export function capture(id, result, legacy = false, opts = {}) {
  if (!id || !permitted(result) || !Array.isArray(result.questions) || !result.questions.length) return null;
  const subjectId = result.subjectId || result.subject;
  if (result.questions.some((q) => !q || q.allowSelectiveHarvest === false || q.evalSource === 'unrated_private')) {
    return null;
  }

  const hasAnswers = Boolean(
    (result.answers && typeof result.answers === 'object') ||
    (result.details && typeof result.details === 'object' && Object.keys(result.details).length > 0)
  );
  if (!legacy && !hasAnswers) return null;
  if (!legacy && result.questions.some((q) => !result.details?.[q.key || q.id])) return null;

  const topicMaps = opts.topicMaps || buildTopicNameMap(opts.topicNameMap);
  const seenKeys = new Set();
  const items = result.questions.map((q, idx) => {
    const qKey = String(q.key ?? q.id ?? `q_${idx}`);
    const detailKey = seenKeys.has(qKey) ? `${qKey}#${idx}` : qKey;
    seenKeys.add(qKey);
    return item(q, result, detailKey, { legacy, hasAnswers, topicMaps });
  });

  const date = safeNumber(result.createdAt, { min: 1 });
  const duration = safeNumber(result.durationSec, { min: 0 });
  const hasRetryFlag = typeof result.isRetry === 'boolean' || typeof result.isRemedial === 'boolean' || typeof result.isSrsReview === 'boolean';
  const retry = hasRetryFlag
    ? Boolean(result.isRetry || result.isRemedial || result.isSrsReview)
    : (legacy ? null : false);
  const mode = result.roadmapId ? 'roadmap' : result.assignmentId ? 'class' : result.cbtMode ? 'cbt' : 'practice';
  const hasMissingItem = items.some((it) => it.status === 'missing_data' || it.status === 'wrong_or_unanswered');
  const dataCompleteness = hasMissingItem || !hasAnswers ? 'partial' : (legacy ? 'partial' : 'complete');

  const attempt = {
    id: sanitizeOpaqueId(id, opts.ownerUid || ''),
    subject: subjectId,
    subjectName: subjects[subjectId],
    attemptNumber: null,
    date,
    dateIso: toIsoOrNull(date),
    duration,
    score: safeNumber(result.score, { min: 0, max: 10 }),
    earned: safeNumber(result.earnedPoints, { min: 0 }),
    maximum: safeNumber(result.maxPoints, { min: 0 }),
    correctCount: safeNumber(result.correct, { min: 0 }),
    wrongCount: safeNumber(result.wrong, { min: 0 }),
    unansweredCount: safeNumber(result.unanswered, { min: 0 }),
    totalQuestions: safeNumber(result.total, { min: 0 }) ?? items.length,
    topicId: safeString(result.topicId, 80),
    levelId: safeString(result.levelId, 32),
    mode,
    retry,
    legacy: Boolean(legacy),
    source: opts.source || (legacy ? 'legacy_snapshot' : 'archive_idb'),
    dataCompleteness,
    missingFields: [],
    items,
  };
  attempt.missingFields = collectAttemptMissingFields(attempt);
  return attempt;
}

export async function saveAttempt(uid, result) {
  // Class access can be revoked. Only consult the current visibility snapshot for these.
  if (!uid || !result?.archiveId || result.assignmentId) return;
  const row = capture(result.archiveId, result, false, { ownerUid: uid, source: 'archive_idb' });
  if (row) await transaction(uid, 'readwrite', (store) => store.put({ uid, ...row }));
}

function normalizeStoredItem(raw, subjectId, topicMaps) {
  if (!raw || typeof raw !== 'object') return null;
  const key = safeString(raw.questionId || raw.key || raw.originalKey, 160);
  if (!key) return null;
  const originalKey = safeString(raw.originalKey || raw.key || raw.questionId, 160) || key;
  const inferred = inferMetaFromKey(originalKey);
  const type = normalizeQuestionType(raw.type, raw);
  const part = normalizePart(raw.part, type);
  const topic = safeString(raw.topic || raw.topicId, 80) || inferred.topic || null;
  const topicName = resolveTopicName(subjectId, topic, raw.topicName, topicMaps);
  const level = safeString(raw.level || raw.levelId, 32) || inferred.level || null;
  const version = safeVersion(raw.version ?? raw.questionVersion ?? raw.packVersion);
  const packVersion = safeVersion(raw.packVersion);
  const choices = type === 'mcq' ? sanitizeChoices(raw.choices || raw.options) : undefined;

  const explicitStatus = ALLOWED_ITEM_STATUSES.has(raw.status) ? raw.status : null;
  const hasStudentAnswerData = explicitStatus === 'wrong_or_unanswered'
    ? false
    : raw.answered !== null && (
        raw.answered !== undefined ||
        hasPresentRawAnswer(raw.chosen) ||
        typeof raw.correct === 'boolean' ||
        explicitStatus === 'unanswered'
      );

  const chosen = hasStudentAnswerData ? sanitizeChosen(raw.chosen, type, raw.statements) : null;
  const { statements, statementSummary } = type === 'truefalse' && Array.isArray(raw.statements) && raw.statements.length
    ? buildStatementResults(raw.statements, chosen, { hasAnswers: hasStudentAnswerData, questionForIrt: null })
    : { statements: undefined, statementSummary: undefined };

  const hasAnswerKey = type === 'truefalse'
    ? Boolean(statements && statements.some((s) => typeof s.answer === 'boolean'))
    : raw.answer !== undefined && raw.answer !== null && (!Array.isArray(raw.answer) || raw.answer.length > 0);

  let outcome;
  if (explicitStatus === 'wrong_or_unanswered') {
    outcome = { answered: null, correct: null, status: 'wrong_or_unanswered' };
  } else if (explicitStatus === 'missing_data') {
    outcome = {
      answered: typeof raw.answered === 'boolean' ? raw.answered : null,
      correct: null,
      status: 'missing_data',
    };
  } else {
    outcome = resolveItemOutcome({
      type,
      hasAnswers: hasStudentAnswerData,
      hasAnswerKey,
      answered: typeof raw.answered === 'boolean' ? raw.answered : hasPresentRawAnswer(chosen),
      isCorrect: raw.correct === true,
      points: raw.points,
      maxPoints: raw.maxPoints,
      statementSummary,
    });
  }

  const canScore = outcome.status !== 'missing_data' && outcome.status !== 'wrong_or_unanswered';
  const points = canScore ? safeNumber(raw.points, { min: 0 }) : null;
  const maxPoints = safeNumber(raw.maxPoints, { min: 0 });
  const irt = statements ? undefined : sanitizeIrt(raw.irt);

  const clean = {
    questionId: key,
    key,
    originalKey,
    version,
    packVersion,
    topic,
    topicName,
    skill: safeString(raw.skill, 120),
    level,
    type,
    part,
    attemptNumber: safeNumber(raw.attemptNumber, { min: 1 }),
    exposure: ALLOWED_EXPOSURES.has(raw.exposure) ? raw.exposure : 'unknown',
    daysSince: safeNumber(raw.daysSince, { min: 0 }),
    question: typeof raw.question === 'string' && raw.question.trim() ? raw.question : null,
    ...(choices ? { choices } : {}),
    ...(statements ? { statements, statementSummary } : {}),
    needsImage: typeof raw.needsImage === 'boolean' ? raw.needsImage : null,
    answer: sanitizeAnswerKey(raw.answer, type),
    explanation: safeString(raw.explanation, 8000),
    chosen,
    answered: outcome.answered,
    correct: outcome.correct,
    status: outcome.status,
    points,
    maxPoints,
    quality: safeString(raw.quality || raw.qualityFlag, 40),
    ...(irt ? { irt } : {}),
    seconds: safeNumber(raw.seconds, { min: 0 }),
    flagged: typeof raw.flagged === 'boolean' ? raw.flagged : null,
    certainty: ALLOWED_CERTAINTY.has(raw.certainty) ? raw.certainty : null,
    changes: safeNumber(raw.changes, { min: 0 }),
    cause: safeString(raw.cause, 64),
    missingFields: [],
  };
  clean.missingFields = collectItemMissingFields(clean);
  return clean;
}

export function normalizeAttemptForExport(raw, { ownerUid = '', source = null, topicMaps = null } = {}) {
  if (!raw || typeof raw !== 'object' || !belongsToOwner(raw, ownerUid)) return null;
  const subject = raw.subject || raw.subjectId;
  if (!Object.hasOwn(subjects, subject)) return null;
  const maps = topicMaps || buildTopicNameMap();
  const items = Array.isArray(raw.items)
    ? raw.items.map((it) => normalizeStoredItem(it, subject, maps)).filter(Boolean)
    : [];

  const date = safeNumber(raw.date ?? raw.createdAt, { min: 1 });
  const duration = safeNumber(raw.duration ?? raw.durationSec, { min: 0 });
  const effSource = ALLOWED_SOURCES.has(source || raw.source) ? (source || raw.source) : (raw.legacy ? 'legacy_snapshot' : 'archive_idb');
  const effMode = ALLOWED_MODES.has(raw.mode) ? raw.mode : 'unknown';

  const countedCorrect = items.length ? items.filter((q) => q.status === 'correct').length : null;
  const countedWrong = items.length ? items.filter((q) => q.status === 'wrong' || q.status === 'partial').length : null;
  const countedUnanswered = items.length ? items.filter((q) => q.status === 'unanswered').length : null;
  const hasMissingItem = items.some((q) => q.status === 'missing_data' || q.status === 'wrong_or_unanswered');

  let dataCompleteness = ALLOWED_COMPLETENESS.has(raw.dataCompleteness) ? raw.dataCompleteness : null;
  if (!dataCompleteness) {
    if (effSource === 'legacy_history_queue') dataCompleteness = 'legacy_summary_only';
    else if (hasMissingItem || raw.legacy) dataCompleteness = 'partial';
    else dataCompleteness = 'complete';
  }

  const out = {
    id: sanitizeOpaqueId(raw.id, ownerUid),
    subject,
    subjectName: subjects[subject],
    attemptNumber: safeNumber(raw.attemptNumber, { min: 1 }),
    date,
    dateIso: toIsoOrNull(date),
    duration,
    score: safeNumber(raw.score, { min: 0, max: 10 }),
    earned: safeNumber(raw.earned ?? raw.earnedPoints, { min: 0 }),
    maximum: safeNumber(raw.maximum ?? raw.maxPoints, { min: 0 }),
    correctCount: safeNumber(raw.correctCount ?? raw.correct, { min: 0 }) ?? (hasMissingItem ? null : countedCorrect),
    wrongCount: safeNumber(raw.wrongCount ?? raw.wrong, { min: 0 }) ?? (hasMissingItem ? null : countedWrong),
    unansweredCount: safeNumber(raw.unansweredCount ?? raw.unanswered, { min: 0 }) ?? (hasMissingItem ? null : countedUnanswered),
    totalQuestions: safeNumber(raw.totalQuestions ?? raw.total, { min: 0 }) ?? (items.length || null),
    topicId: safeString(raw.topicId, 80),
    levelId: safeString(raw.levelId, 32),
    mode: effMode,
    retry: typeof raw.retry === 'boolean' ? raw.retry : null,
    legacy: Boolean(raw.legacy),
    source: effSource,
    dataCompleteness,
    missingFields: [],
    ...(safeNumber(raw.regradedScore, { min: 0, max: 10 }) !== null ? { regradedScore: safeNumber(raw.regradedScore, { min: 0, max: 10 }) } : {}),
    ...(typeof raw.scoreMismatch === 'boolean' ? { scoreMismatch: raw.scoreMismatch } : {}),
    items,
  };
  out.missingFields = collectAttemptMissingFields(out);
  return out;
}

export function normalizeLegacySnapshot(saved, { ownerUid = '', resolvedQuestionsMap = null, topicMaps = null } = {}) {
  if (!saved || !belongsToOwner(saved, ownerUid) || !permitted(saved)) return null;
  const id = saved.archiveId || saved.id;
  if (!id) return null;
  const subjectId = saved.subjectId || saved.subject;
  const maps = topicMaps || buildTopicNameMap();
  const hasAnswers = Boolean(saved.answers && typeof saved.answers === 'object');

  if (Array.isArray(saved.questionsSnapshot) && saved.questionsSnapshot.length > 0) {
    const questions = saved.questionsSnapshot
      .map((q, idx) => normalizeLegacyQuestion(q, saved, idx))
      .filter(Boolean);
    if (!questions.length) return null;

    let graded = null;
    if (hasAnswers) {
      try {
        graded = gradeQuiz(questions, saved.answers, { subjectId });
      } catch {
        graded = null;
      }
    }

    const row = capture(
      id,
      {
        ...saved,
        subjectId,
        questions,
        answers: hasAnswers ? saved.answers : null,
        details: graded?.details || {},
      },
      true,
      { ownerUid, source: 'legacy_snapshot', topicMaps: maps }
    );
    if (!row) return null;
    if (graded && questions.every((q) => q.answer !== undefined || (Array.isArray(q.statements) && q.statements.some((s) => typeof s.answer === 'boolean')))) {
      row.regradedScore = graded.score;
      const savedScore = safeNumber(saved.score, { min: 0, max: 10 });
      row.scoreMismatch = savedScore !== null ? graded.score !== savedScore : false;
    }
    return row;
  }

  if (Array.isArray(saved.questionKeys) && saved.questionKeys.length > 0) {
    const keys = saved.questionKeys.map((k) => String(k || '').trim()).filter(Boolean);
    if (!keys.length) return null;

    const resolvedList = [];
    const unresolvedItems = [];
    for (const key of keys) {
      const resolved = resolvedQuestionsMap?.get(key);
      if (resolved) {
        resolvedList.push(normalizeLegacyQuestion(resolved, saved, resolvedList.length));
      } else {
        const inferred = inferMetaFromKey(key);
        const topic = inferred.topic || safeString(saved.topicId, 80) || null;
        const rawAns = hasAnswers ? saved.answers[key] : null;
        const present = hasAnswers && hasPresentRawAnswer(rawAns);
        const chosen = hasAnswers ? sanitizeChosen(rawAns, null) : null;
        const built = {
          questionId: key,
          key,
          originalKey: key,
          version: null,
          packVersion: null,
          topic,
          topicName: resolveTopicName(subjectId, topic, null, maps),
          skill: null,
          level: inferred.level || safeString(saved.levelId, 32) || null,
          type: null,
          part: null,
          attemptNumber: null,
          exposure: 'unknown',
          daysSince: null,
          question: null,
          needsImage: null,
          answer: null,
          explanation: null,
          chosen,
          answered: hasAnswers ? present : null,
          correct: null,
          status: hasAnswers ? (present ? 'missing_data' : 'unanswered') : 'missing_data',
          points: null,
          maxPoints: null,
          quality: null,
          seconds: safeNumber(saved.timePerQuestion?.[key], { min: 0 }),
          flagged: null,
          certainty: null,
          changes: null,
          cause: null,
          missingFields: [],
        };
        built.missingFields = collectItemMissingFields(built);
        unresolvedItems.push(built);
      }
    }

    let resolvedItems = [];
    if (resolvedList.length) {
      let graded = null;
      if (hasAnswers) {
        try {
          graded = gradeQuiz(resolvedList, saved.answers, { subjectId });
        } catch {
          graded = null;
        }
      }
      const capturedResolved = capture(
        id,
        { ...saved, subjectId, questions: resolvedList, answers: hasAnswers ? saved.answers : null, details: graded?.details || {} },
        true,
        { ownerUid, source: 'legacy_snapshot_keys_only', topicMaps: maps }
      );
      if (capturedResolved?.items) resolvedItems = capturedResolved.items;
    }

    const byKey = new Map(resolvedItems.map((it) => [it.key, it]));
    const unresolvedByKey = new Map(unresolvedItems.map((it) => [it.key, it]));
    const orderedItems = keys.map((k) => byKey.get(k) || unresolvedByKey.get(k)).filter(Boolean);

    return normalizeAttemptForExport(
      {
        id,
        subject: subjectId,
        date: saved.createdAt,
        duration: saved.durationSec,
        score: saved.score,
        earned: saved.earnedPoints,
        maximum: saved.maxPoints,
        correct: saved.correct,
        wrong: saved.wrong,
        unanswered: saved.unanswered,
        total: saved.total ?? orderedItems.length,
        topicId: saved.topicId,
        levelId: saved.levelId,
        mode: saved.roadmapId ? 'roadmap' : saved.assignmentId ? 'class' : saved.cbtMode ? 'cbt' : 'practice',
        retry: typeof saved.isRetry === 'boolean' ? Boolean(saved.isRetry || saved.isRemedial || saved.isSrsReview) : null,
        legacy: true,
        source: 'legacy_snapshot_keys_only',
        dataCompleteness: unresolvedItems.length || !hasAnswers ? 'partial' : 'complete',
        items: orderedItems,
      },
      { ownerUid, source: 'legacy_snapshot_keys_only', topicMaps: maps }
    );
  }

  return null;
}

export function normalizeLegacyHistoryRecord(rec, { ownerUid = '', topicMaps = null } = {}) {
  if (!rec || typeof rec !== 'object' || !belongsToOwner(rec, ownerUid) || !permitted(rec)) return null;
  const id = rec.id;
  const subject = rec.subjectId || rec.subject;
  if (!id || !Object.hasOwn(subjects, subject)) return null;
  const maps = topicMaps || buildTopicNameMap();

  const wrongIds = Array.isArray(rec.wrongIds)
    ? [...new Set(rec.wrongIds.map((k) => String(k || '').trim()).filter(Boolean))]
    : [];

  const items = wrongIds.map((key) => {
    const inferred = inferMetaFromKey(key);
    const topic = inferred.topic || safeString(rec.topicId, 80) || null;
    const built = {
      questionId: key,
      key,
      originalKey: key,
      version: null,
      packVersion: null,
      topic,
      topicName: resolveTopicName(subject, topic, null, maps),
      skill: null,
      level: inferred.level || safeString(rec.levelId, 32) || null,
      type: null,
      part: null,
      attemptNumber: null,
      exposure: 'unknown',
      daysSince: null,
      question: null,
      needsImage: null,
      answer: null,
      explanation: null,
      chosen: null,
      answered: null,
      correct: null,
      status: 'wrong_or_unanswered',
      points: null,
      maxPoints: null,
      quality: null,
      seconds: null,
      flagged: null,
      certainty: null,
      changes: null,
      cause: null,
      missingFields: [],
    };
    built.missingFields = collectItemMissingFields(built);
    return built;
  });

  return normalizeAttemptForExport(
    {
      id,
      subject,
      date: rec.createdAt,
      duration: rec.durationSec,
      score: rec.score,
      earned: rec.earnedPoints,
      maximum: rec.maxPoints,
      correct: rec.correct,
      wrong: rec.wrong,
      unanswered: rec.unanswered,
      total: rec.total,
      topicId: rec.topicId,
      levelId: rec.levelId,
      mode: rec.assignmentId ? 'class' : 'practice',
      retry: typeof rec.isRetry === 'boolean' ? rec.isRetry : null,
      legacy: true,
      source: 'legacy_history_queue',
      dataCompleteness: 'legacy_summary_only',
      items,
    },
    { ownerUid, source: 'legacy_history_queue', topicMaps: maps }
  );
}

export async function readArchive(uid, opts = {}) {
  const ownerUid = typeof uid === 'string' ? uid.trim() : '';
  if (!ownerUid) return { missing: 0, missingDetails: [], attempts: [] };

  const attempts = new Map();
  let missing = 0;
  const missingDetails = [];
  const topicMaps = buildTopicNameMap(opts.topicNameMap);

  try {
    const rows = await transaction(ownerUid, 'readonly', (store) => store.index('owner').getAll(ownerUid));
    for (const row of rows || []) {
      if (!row || row.uid !== ownerUid || !row.id || row.mode === 'class' || !Object.hasOwn(subjects, row.subject)) continue;
      if (!Array.isArray(row.items) || row.items.some((q) => !q)) continue;
      const clean = normalizeAttemptForExport(row, { ownerUid, source: 'archive_idb', topicMaps });
      if (clean) attempts.set(clean.id, clean);
    }
  } catch (err) {
    if (err?.message !== 'INDEXEDDB_UNAVAILABLE') {
      missing += 1;
      missingDetails.push({ source: 'archive_idb', reason: 'indexeddb_read_failed' });
    }
  }

  let snapshots = {};
  try {
    const storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    const parsed = JSON.parse(storage?.getItem(`thkc_attempt_snapshots_v1_${ownerUid}`) || '{}');
    snapshots = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    missing += 1;
    missingDetails.push({ source: 'legacy_snapshot', reason: 'corrupt_storage' });
  }

  const keysToResolve = new Set();
  const pendingKeyOnlySnapshots = [];
  for (const saved of Object.values(snapshots)) {
    if (!saved || typeof saved !== 'object' || !belongsToOwner(saved, ownerUid) || !permitted(saved)) continue;
    const rawId = saved.archiveId || saved.id;
    if (!rawId) {
      missing += 1;
      missingDetails.push({ source: 'legacy_snapshot', reason: 'missing_id' });
      continue;
    }
    const cleanId = sanitizeOpaqueId(rawId, ownerUid);
    if (attempts.has(cleanId)) continue;

    if (Array.isArray(saved.questionsSnapshot) && saved.questionsSnapshot.length > 0) {
      const normalized = normalizeLegacySnapshot(saved, { ownerUid, topicMaps });
      if (normalized) attempts.set(normalized.id, normalized);
      else {
        missing += 1;
        missingDetails.push({ source: 'legacy_snapshot', reason: 'invalid_snapshot' });
      }
    } else if (Array.isArray(saved.questionKeys) && saved.questionKeys.length > 0) {
      pendingKeyOnlySnapshots.push(saved);
      saved.questionKeys.forEach((k) => { if (k) keysToResolve.add(String(k)); });
    } else {
      missing += 1;
      missingDetails.push({ source: 'legacy_snapshot', reason: 'missing_questions' });
    }
  }

  const resolvedQuestionsMap = new Map();
  if (pendingKeyOnlySnapshots.length && keysToResolve.size && opts.resolveKeys !== false) {
    try {
      const resolver = typeof opts.resolveQuestionsByKeys === 'function' ? opts.resolveQuestionsByKeys : loadQuestionsByKeys;
      const loaded = await resolver([...keysToResolve]);
      for (const q of loaded || []) {
        const k = q?.key || q?.id;
        if (k) resolvedQuestionsMap.set(String(k), q);
      }
    } catch { /* offline or unavailable pack -> keep partial legacy items */ }
  }

  for (const saved of pendingKeyOnlySnapshots) {
    const normalized = normalizeLegacySnapshot(saved, { ownerUid, resolvedQuestionsMap, topicMaps });
    if (normalized && !attempts.has(normalized.id)) {
      attempts.set(normalized.id, normalized);
    } else if (!normalized) {
      missing += 1;
      missingDetails.push({ source: 'legacy_snapshot_keys_only', reason: 'unrecoverable_snapshot' });
    }
  }

  try {
    const storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    const queueRaw = JSON.parse(storage?.getItem(OFFLINE_QUEUE_KEY) || '[]');
    if (Array.isArray(queueRaw)) {
      for (const entry of queueRaw) {
        if (!entry || entry.uid !== ownerUid || entry.type !== 'history' || !entry.payload || !belongsToOwner(entry.payload, ownerUid)) continue;
        const cleanId = sanitizeOpaqueId(entry.payload.id, ownerUid);
        if (attempts.has(cleanId)) continue;
        const legacyRec = normalizeLegacyHistoryRecord(entry.payload, { ownerUid, topicMaps });
        if (legacyRec) attempts.set(legacyRec.id, legacyRec);
      }
    }
  } catch { /* ignore corrupt offline queue */ }

  const sorted = [...attempts.values()].sort((a, b) => {
    const ad = a.date ?? -1;
    const bd = b.date ?? -1;
    return ad - bd;
  });

  return { missing, missingDetails, attempts: sorted };
}

// Retain the first encounter & attempt numbering even when the exported date range starts later.
export function analyze(attempts) {
  const list = (Array.isArray(attempts) ? attempts : []).map((a) => ({
    ...a,
    items: Array.isArray(a?.items) ? a.items.map((q) => ({ ...q })) : [],
  }));
  list.sort((a, b) => (a.date ?? -1) - (b.date ?? -1));

  const seenDate = new Map();
  const seenCount = new Map();
  const subjectAttemptCounts = new Map();
  const stems = new Set();

  for (const attempt of list) {
    const hasDate = attempt.date !== null && Number.isFinite(attempt.date);
    if (hasDate) {
      const nextSubjNo = (subjectAttemptCounts.get(attempt.subject) || 0) + 1;
      subjectAttemptCounts.set(attempt.subject, nextSubjNo);
      attempt.attemptNumber = nextSubjNo;
    } else {
      attempt.attemptNumber = null;
    }

    for (const q of attempt.items) {
      if (!q) continue;
      const prefix = `${attempt.subject}|${q.topic || ''}|`;
      const exactId = `${attempt.subject}|${q.originalKey || q.key}`;
      const stem = q.needsImage || !q.question
        ? exactId
        : prefix + JSON.stringify([
            q.question,
            q.choices?.map((o) => o?.text ?? o).sort(),
            q.statements?.map((s) => s?.text),
          ]).toLowerCase().replace(/\s+/g, ' ').trim();
      const template = stem.replace(/\d+(?:[.,]\d+)?/g, '#');

      const prevCount = seenCount.get(exactId) || 0;
      const previous = seenDate.get(exactId) ?? seenDate.get(stem);
      if (hasDate) {
        q.attemptNumber = prevCount + 1;
        seenCount.set(exactId, prevCount + 1);
      } else {
        q.attemptNumber = null;
      }

      if (!hasDate) {
        q.exposure = 'unknown';
        q.daysSince = null;
      } else {
        q.exposure = previous != null
          ? 'repeat'
          : attempt.retry
            ? 'review'
            : stems.has(template)
              ? 'possible_variant'
              : attempt.legacy
                ? 'unknown'
                : 'first_recorded';
        q.daysSince = previous != null
          ? Math.round(((attempt.date - previous) / DAY_MS) * 100) / 100
          : null;
        seenDate.set(exactId, attempt.date);
        seenDate.set(stem, attempt.date);
        stems.add(template);
      }
    }
  }
  return list;
}

function parseLocalYmd(value, endOfDay = false) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const s = String(value).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!match) return Number.NaN;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = endOfDay
    ? new Date(year, month - 1, day, 23, 59, 59, 999)
    : new Date(year, month - 1, day, 0, 0, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return Number.NaN;
  }
  return d.getTime();
}

export function parseDateRange({ days = 0, dateFrom = '', dateTo = '', now = Date.now() } = {}) {
  const cleanFromStr = typeof dateFrom === 'string' ? dateFrom.trim() : '';
  const cleanToStr = typeof dateTo === 'string' ? dateTo.trim() : '';
  const isCustom = days === 'custom' || Boolean(cleanFromStr || cleanToStr);

  if (isCustom) {
    const fromMs = cleanFromStr ? parseLocalYmd(cleanFromStr, false) : null;
    const toMs = cleanToStr ? parseLocalYmd(cleanToStr, true) : null;
    if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
      return { valid: false, error: 'Định dạng ngày không hợp lệ (cần YYYY-MM-DD).' };
    }
    if (fromMs !== null && toMs !== null && fromMs > toMs) {
      return { valid: false, error: 'Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.' };
    }
    return {
      valid: true,
      mode: fromMs !== null || toMs !== null ? 'custom' : 'all',
      days: null,
      dateFrom: cleanFromStr || null,
      dateTo: cleanToStr || null,
      fromMs,
      toMs,
    };
  }

  const presetDays = Number(days);
  if (Number.isFinite(presetDays) && presetDays > 0) {
    const fromMs = now - presetDays * DAY_MS;
    return {
      valid: true,
      mode: 'preset',
      days: presetDays,
      dateFrom: toIsoOrNull(fromMs)?.slice(0, 10) || null,
      dateTo: toIsoOrNull(now)?.slice(0, 10) || null,
      fromMs,
      toMs: null,
    };
  }

  return {
    valid: true,
    mode: 'all',
    days: 0,
    dateFrom: null,
    dateTo: null,
    fromMs: null,
    toMs: null,
  };
}

function matchesDateRange(epochMs, range) {
  const hasBound = range && (range.fromMs !== null || range.toMs !== null);
  if (!hasBound) return true;
  if (epochMs === null || !Number.isFinite(epochMs)) return false;
  if (range.fromMs !== null && epochMs < range.fromMs) return false;
  if (range.toMs !== null && epochMs > range.toMs) return false;
  return true;
}

export function filterAttempts(attempts, { subject = '', dateRange = null } = {}) {
  const cleanSubject = Object.hasOwn(subjects, subject) ? subject : '';
  const hasBound = Boolean(dateRange && (dateRange.fromMs !== null || dateRange.toMs !== null));
  let excludedUndatedCount = 0;

  const filtered = (Array.isArray(attempts) ? attempts : []).filter((a) => {
    if (!a || !Object.hasOwn(subjects, a.subject)) return false;
    if (cleanSubject && a.subject !== cleanSubject) return false;
    if (hasBound && (a.date === null || !Number.isFinite(a.date))) {
      excludedUndatedCount += 1;
      return false;
    }
    return matchesDateRange(a.date, dateRange);
  });

  return { attempts: filtered, excludedUndatedCount };
}

function sanitizeChecks(rawChecks, subjectFilter, dateRange, ownerUid = '') {
  const out = {};
  for (const key of Object.keys(subjects)) {
    if (subjectFilter && key !== subjectFilter) continue;
    const rows = Array.isArray(rawChecks?.[key]) ? rawChecks[key] : [];
    out[key] = rows
      .filter((row) => {
        if (!row || !belongsToOwner(row, ownerUid)) return false;
        const d = safeNumber(row.date, { min: 1 });
        const sc = safeNumber(row.score, { min: 0, max: 10 });
        return d !== null && sc !== null && matchesDateRange(d, dateRange);
      })
      .map((row) => {
        const d = safeNumber(row.date, { min: 1 });
        return {
          date: d,
          dateIso: toIsoOrNull(d),
          estimate: safeNumber(row.estimate, { min: 0, max: 10 }),
          score: safeNumber(row.score, { min: 0, max: 10 }),
        };
      });
  }
  return out;
}

function sanitizeRoadmapSessions(rawRoadmap, allowedSubjectsMap, dateRange, ownerUid = '') {
  if (rawRoadmap === null) return null;
  if (!Array.isArray(rawRoadmap)) return [];
  const out = [];
  for (const s of rawRoadmap) {
    if (!s || typeof s !== 'object' || !belongsToOwner(s, ownerUid)) continue;
    const subj = typeof s.subject === 'string' ? s.subject.trim().toLowerCase() : '';
    if (!Object.hasOwn(allowedSubjectsMap, subj)) continue;
    const dateStr = safeString(s.date, 20);
    if (!dateStr) continue;
    const sessionMs = parseLocalYmd(dateStr, true);
    if (Number.isNaN(sessionMs) || !matchesDateRange(sessionMs, dateRange)) continue;
    out.push({
      subject: subj,
      week: safeNumber(s.week, { min: 0, max: 100 }),
      date: dateStr,
      kind: safeString(s.kind, 40),
      minutes: safeNumber(s.minutes, { min: 0, max: 600 }),
    });
  }
  return out;
}

function buildSummaryStats(attempts) {
  const stats = {
    attempts: attempts.length,
    completeAttempts: 0,
    partialAttempts: 0,
    summaryOnlyAttempts: 0,
    legacyAttempts: 0,
    items: 0,
    correct: 0,
    wrong: 0,
    partial: 0,
    unanswered: 0,
    wrongOrUnanswered: 0,
    missingData: 0,
    needsImage: 0,
    bySubject: {},
  };

  for (const a of attempts) {
    if (a.legacy) stats.legacyAttempts += 1;
    if (a.dataCompleteness === 'complete') stats.completeAttempts += 1;
    else if (a.dataCompleteness === 'legacy_summary_only') stats.summaryOnlyAttempts += 1;
    else stats.partialAttempts += 1;

    const bucket = stats.bySubject[a.subject] ||= {
      subjectName: subjects[a.subject],
      attempts: 0,
      items: 0,
      correct: 0,
      wrong: 0,
      partial: 0,
      unanswered: 0,
      wrongOrUnanswered: 0,
      missingData: 0,
    };
    bucket.attempts += 1;

    for (const q of a.items || []) {
      stats.items += 1;
      bucket.items += 1;
      if (q.needsImage) stats.needsImage += 1;
      if (q.status === 'correct') { stats.correct += 1; bucket.correct += 1; }
      else if (q.status === 'wrong') { stats.wrong += 1; bucket.wrong += 1; }
      else if (q.status === 'partial') { stats.partial += 1; bucket.partial += 1; }
      else if (q.status === 'unanswered') { stats.unanswered += 1; bucket.unanswered += 1; }
      else if (q.status === 'wrong_or_unanswered') { stats.wrongOrUnanswered += 1; bucket.wrongOrUnanswered += 1; }
      else { stats.missingData += 1; bucket.missingData += 1; }
    }
  }
  return stats;
}

export function buildLearningExport({
  uid = '',
  attempts = [],
  checks = {},
  roadmap = [],
  missing = 0,
  missingDetails = [],
  filters = {},
  now = Date.now(),
  topicNameMap = null,
} = {}) {
  const dateRange = filters.dateRange || parseDateRange({
    days: filters.days ?? 0,
    dateFrom: filters.dateFrom || '',
    dateTo: filters.dateTo || '',
    now,
  });
  if (!dateRange.valid) {
    throw new Error(dateRange.error || 'Khoảng ngày không hợp lệ.');
  }

  const subjectFilter = Object.hasOwn(subjects, filters.subject) ? filters.subject : '';
  const topicMaps = buildTopicNameMap(topicNameMap);
  const sanitizedAll = (Array.isArray(attempts) ? attempts : [])
    .map((a) => normalizeAttemptForExport(a, { ownerUid: uid, topicMaps }))
    .filter(Boolean);

  const analyzed = analyze(sanitizedAll);
  const { attempts: filteredAttempts, excludedUndatedCount } = filterAttempts(analyzed, {
    subject: subjectFilter,
    dateRange,
  });
  const sanitizedChecks = sanitizeChecks(checks, subjectFilter, dateRange, uid);
  const sanitizedRoadmap = sanitizeRoadmapSessions(roadmap, sanitizedChecks, dateRange, uid);
  const cleanMissingDetails = (Array.isArray(missingDetails) ? missingDetails : []).map((d) => ({
    source: safeString(d?.source, 40) || 'unknown',
    reason: safeString(d?.reason, 80) || 'unknown',
  }));

  return {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    version: EXPORT_SCHEMA_VERSION,
    exportedAt: toIsoOrNull(now),
    generatedAt: now,
    privacy: {
      scope: 'current_student_only',
      piiRemoved: true,
      localDownloadOnly: true,
      allowlistEnforced: true,
      allowedSubjects: Object.keys(subjects),
    },
    filters: {
      subject: subjectFilter || 'all',
      mode: dateRange.mode,
      days: dateRange.days,
      dateFrom: dateRange.dateFrom,
      dateTo: dateRange.dateTo,
      excludedUndatedCount,
    },
    dictionary: EXPORT_DICTIONARY,
    summary: buildSummaryStats(filteredAttempts),
    missing: Math.max(0, Number(missing) || 0),
    missingDetails: cleanMissingDetails,
    checks: sanitizedChecks,
    roadmap: sanitizedRoadmap,
    attempts: filteredAttempts,
  };
}

export function examCheck(uid, subject, result) {
  const ownerUid = typeof uid === 'string' ? uid.trim() : '';
  if (!ownerUid || !Object.hasOwn(subjects, subject) || typeof localStorage === 'undefined') return [];
  const key = `a00:check:${ownerUid}:${subject}`;
  let series = [];
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(saved)) {
      const seenIds = new Set();
      series = saved.filter((row) => {
        if (!Number.isFinite(row?.score) || !Number.isFinite(row.date) || seenIds.has(row.id)) return false;
        if (row.id != null) seenIds.add(row.id);
        return true;
      });
    }
  } catch { /* Keep the study archive available when a comparison is corrupted. */ }
  if (result && result.id != null && Number.isFinite(result.score) && Number.isFinite(result.date) &&
      !series.some((row) => row.id === result.id)) {
    series.push({
      id: result.id,
      date: result.date,
      estimate: Number.isFinite(result.estimate) ? result.estimate : null,
      score: result.score,
    });
    localStorage.setItem(key, JSON.stringify(series));
  }
  return series;
}
