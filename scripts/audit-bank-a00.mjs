#!/usr/bin/env node
/**
 * scripts/audit-bank-a00.mjs
 * Công cụ CLI Node.js độc lập (0 phụ thuộc ngoài, Node >= 22) kiểm định chất lượng
 * ngân hàng câu hỏi Toán, Vật lí, Tin học cho repo `ontap` và đối chiếu JSONL phiếu Gemini.
 *
 * Nguyên tắc an toàn:
 * - CHỈ ĐỌC nguồn ngân hàng (`data/bank/**`, `data/catalog.json`, `data/taxonomy.json`, `assets/**`).
 * - KHÔNG tự sửa nguồn, KHÔNG tự hiệu chỉnh hệ số IRT/độ khó, KHÔNG đọc tệp bí mật, KHÔNG commit/deploy.
 * - Trạng thái `verified` ("đã xác minh") CHỈ được gán khi có bằng chứng kiểm chéo đầy đủ từ JSONL Gemini
 *   (độ tin cậy >= ngưỡng, khớp khóa, có dấu vết/giải trình và không có lỗi tĩnh).
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_SUBJECTS = Object.freeze(['toan', 'vatly', 'tinhoc']);

export const STATUS = Object.freeze({
  VERIFIED: 'verified',
  NEEDS_FIX: 'needs_fix',
  PENDING_REVIEW: 'pending_review',
  EXCLUDE_FROM_EVAL: 'exclude_from_eval',
});

export const STATUS_LABELS_VI = Object.freeze({
  verified: 'đã xác minh',
  needs_fix: 'cần sửa',
  pending_review: 'chờ duyệt',
  exclude_from_eval: 'tạm loại đánh giá',
});

export const FINDING_CODES = Object.freeze({
  KEY_OUT_OF_RANGE: 'KEY_OUT_OF_RANGE',
  KEY_SOLUTION_CONTRADICTION: 'KEY_SOLUTION_CONTRADICTION',
  KEY_SOLUTION_ERRATA_NOTE: 'KEY_SOLUTION_ERRATA_NOTE',
  AMBIGUOUS_MULTI_KEY: 'AMBIGUOUS_MULTI_KEY',
  MISSING_IMAGE: 'MISSING_IMAGE',
  DUPLICATE_ID: 'DUPLICATE_ID',
  DUPLICATE_CONTENT: 'DUPLICATE_CONTENT',
  DUPLICATE_CONFLICTING_KEY: 'DUPLICATE_CONFLICTING_KEY',
  DUPLICATE_OPTION: 'DUPLICATE_OPTION',
  DUPLICATE_STATEMENT: 'DUPLICATE_STATEMENT',
  REPEATED_ANOMALOUS_COEFFICIENTS: 'REPEATED_ANOMALOUS_COEFFICIENTS',
  ANOMALOUS_COEFFICIENT: 'ANOMALOUS_COEFFICIENT',
  LOW_DISCRIMINATION_RPB: 'LOW_DISCRIMINATION_RPB',
  CROSS_CHECK_NOT_RUN: 'CROSS_CHECK_NOT_RUN',
  CROSS_CHECK_LOW_CONFIDENCE: 'CROSS_CHECK_LOW_CONFIDENCE',
  GEMINI_KEY_MISMATCH: 'GEMINI_KEY_MISMATCH',
  SCHEMA_MISMATCH: 'SCHEMA_MISMATCH',
});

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

const TYPE_TO_PART = Object.freeze({ mcq: 1, truefalse: 2, short: 3 });

const SUBJECT_ALIASES = Object.freeze({
  toan: 'toan',
  'toan-hoc': 'toan',
  vatly: 'vatly',
  'vat-ly': 'vatly',
  'vat-li': 'vatly',
  vatli: 'vatly',
  tinhoc: 'tinhoc',
  'tin-hoc': 'tinhoc',
  tin: 'tinhoc',
});

const SECRET_PATH_RE = /(?:^|[\\/])(?:\.env(?:\.|$)|.*service[-_]?account.*\.json$|.*\.pem$|.*\.p12$|.*\.pfx$|.*\.key$|.*credentials.*\.json$|.*secret.*\.json$|id_rsa(?:\.pub)?$)/i;

const PROTECTED_WRITE_DIRS = Object.freeze([
  'data',
  'assets',
  'js',
  'css',
  'cloudflare-worker',
  '.git',
  '.github',
]);

const STOP_WORDS = new Set([
  'cua', 'cho', 'trong', 'cac', 'mot', 'hai', 'ba', 'bon', 'khi', 'nao', 'sau',
  'day', 'nhu', 'voi', 'tai', 'theo', 'tren', 'duoi', 'biet', 'rang', 'hay',
  'tim', 'tinh', 'gia', 'tri', 'ket', 'qua', 'phuong', 'an', 'cau', 'hoi',
  'bang', 'la', 'va', 'hoac', 'duoc', 'co', 'khong', 'cung', 'den', 'tu',
  'cong', 'tru', 'mu', '<n>',
]);

const SHARED_CONTEXT_RE = /^\s*(?:sử\s+dụng|dùng)\s+(?:các\s+)?(?:thông\s+tin|dữ\s+kiện|đoạn\s+văn|bảng\s+số\s+liệu)\s+sau(?:\s+đây)?\s+cho\s+câu/iu;

const VISUAL_REF_RE = /(?:(?:như|trong|ở|từ|theo)\s+(?:hình\s*(?:vẽ|bên|dưới|trên|sau|minh\s*họa|\d+|[a-d]\))|đồ\s*thị(?:\s*(?:bên|dưới|trên|sau|trong\s*hình))?|sơ\s*đồ(?:\s*(?:bên|dưới|trên|sau|trong\s*hình))?|biểu\s*đồ(?:\s*(?:bên|dưới|trên|sau|trong\s*hình))?)|tham\s*khảo\s+hình(?:\s*(?:vẽ|bên))?|quan\s*sát\s+(?:hình(?:\s*(?:vẽ|bên|dưới|trên|sau))?|đồ\s*thị|sơ\s*đồ|biểu\s*đồ)|hình\s+(?:vẽ\s+)?(?:bên|dưới|trên|sau)|đồ\s*thị\s+(?:bên|dưới|trên|sau|như\s+hình)|sơ\s*đồ\s+(?:bên|dưới|trên|sau|cho\s+thấy)|biểu\s*đồ\s+(?:bên|dưới|trên|sau|cho\s+thấy)|hình\s+[a-d]\)\s+cho\s+thấy)/iu;

const ERRATA_NOTE_RE = /(?:bám\s+sát\s+bảng\s+đáp\s+án\s+gốc|theo\s+bảng\s+đáp\s+án(?:\s+và\s+lời\s+giải)?\s+gốc|lưu\s+ý\s+về\s+mặt\s+học\s+thuật|theo\s+phép\s+tính\s+đúng[^.\n]{0,120}(?:nhưng|tuy\s+nhiên)|tác\s+giả\s+(?:viết|giải)\s+nhầm|tác\s+giả\s+quên\s+nhân|đề\s+gốc\s+(?:chọn|đánh\s+dấu)\s+(?:đúng|sai)|cả\s+hai\s+(?:kết\s+quả|giá\s+trị)[^.\n]{0,60}đều\s+được\s+ghi\s+nhận)/iu;

const PLACEHOLDER_SHORT_RE = /^(?:\?+|\.{2,}|n\/a|na|todo|tbd|null|undefined|-+|_+)$/i;

/* ==========================================================================
   1. Bảo vệ an toàn đường dẫn & tệp
   ========================================================================== */

export function assertSafeReadPath(filePath) {
  const normalized = path.resolve(filePath);
  if (SECRET_PATH_RE.test(normalized)) {
    throw new Error(`Từ chối đọc tệp nhạy cảm/bí mật: ${filePath}`);
  }
  return normalized;
}

export function assertSafeOutputPath(outPath, rootDir = DEFAULT_ROOT) {
  const resolvedOut = path.resolve(outPath);
  if (SECRET_PATH_RE.test(resolvedOut)) {
    throw new Error(`Từ chối ghi vào tệp nhạy cảm: ${outPath}`);
  }
  const resolvedRoot = path.resolve(rootDir);
  for (const dirName of PROTECTED_WRITE_DIRS) {
    const protectedDir = path.resolve(resolvedRoot, dirName);
    const rel = path.relative(protectedDir, resolvedOut);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      throw new Error(`Từ chối ghi báo cáo vào thư mục nguồn được bảo vệ (${dirName}/): ${outPath}`);
    }
  }
  return resolvedOut;
}

function createCaseSensitiveChecker(rootDir) {
  const cache = new Map();
  const absRoot = path.resolve(rootDir);
  return function existsCaseSensitive(relOrAbsPath) {
    const absPath = path.isAbsolute(relOrAbsPath)
      ? path.resolve(relOrAbsPath)
      : path.resolve(absRoot, relOrAbsPath);
    const rel = path.relative(absRoot, absPath);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return fs.existsSync(absPath);
    }
    const parts = rel.split(path.sep).filter(Boolean);
    let cur = absRoot;
    for (const part of parts) {
      let entries = cache.get(cur);
      if (!entries) {
        try {
          entries = new Set(fs.readdirSync(cur));
        } catch {
          return false;
        }
        cache.set(cur, entries);
      }
      if (!entries.has(part)) return false;
      cur = path.join(cur, part);
    }
    return true;
  };
}

function walkJsonFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      out.push(...walkJsonFiles(full));
    } else if (e.isFile() && e.name.toLowerCase().endsWith('.json')) {
      out.push(full);
    }
  }
  return out;
}

/* ==========================================================================
   2. Chuẩn hóa văn bản, số học & so khớp đáp án
   ========================================================================== */

export function normalizeSubjectId(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  return SUBJECT_ALIASES[clean] || clean;
}

export function normalizeType(rawType, q = null) {
  const key = String(rawType || '').trim().toLowerCase();
  if (TYPE_ALIASES[key]) return TYPE_ALIASES[key];
  if (Array.isArray(q?.statements) && q.statements.length > 0) return 'truefalse';
  if (Array.isArray(q?.options) && q.options.length > 0) return 'mcq';
  return null;
}

export function parseMathNumeric(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : Number.NaN;
  let s = String(raw ?? '')
    .normalize('NFC')
    .replace(/[\u2212\u2013\u2014]/g, '-')
    .replace(/\$/g, '')
    .replace(/\\,/g, '')
    .replace(/\s+/g, '')
    .trim();
  if (!s) return Number.NaN;
  // Đổi dấu phẩy thập phân kiểu Việt: "3,14" -> "3.14", "-0,5" -> "-0.5"
  s = s.replace(/(^|[+-]),(\d)/g, '$10.$2').replace(/(\d),(\d)/g, '$1.$2').replace(/(\d),(\d)/g, '$1.$2');
  if (/^[+-]?\d+(?:\.\d+)?$/.test(s)) return Number(s);
  const frac = s.match(/^([+-]?\d+(?:\.\d+)?)\/([+-]?\d+(?:\.\d+)?)$/);
  if (frac) {
    const den = Number(frac[2]);
    if (Number.isFinite(den) && Math.abs(den) > 1e-12) return Number(frac[1]) / den;
  }
  return Number.NaN;
}

export function normalizeShortText(raw) {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/[\u2212\u2013\u2014]/g, '-')
    .trim()
    .toLowerCase()
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function shortAnswersMatch(candidateRaw, targetRaw, explicitTol = null) {
  const cNorm = normalizeShortText(candidateRaw);
  const tNorm = normalizeShortText(targetRaw);
  if (!cNorm || !tNorm) return false;
  if (cNorm === tNorm || cNorm.replace(/\s+/g, '') === tNorm.replace(/\s+/g, '')) return true;

  const cNum = parseMathNumeric(cNorm);
  const tNum = parseMathNumeric(tNorm);
  if (Number.isFinite(cNum) && Number.isFinite(tNum)) {
    const tol = (explicitTol !== null && explicitTol !== undefined && Number.isFinite(Number(explicitTol)) && Number(explicitTol) >= 0)
      ? Math.max(1e-6, Number(explicitTol))
      : Math.max(1e-2, Math.abs(tNum) * 0.015);
    return Math.abs(cNum - tNum) <= tol;
  }
  return false;
}

export function parseBoolStrict(val) {
  if (typeof val === 'boolean') return val;
  return null;
}

export function parseBoolFlexible(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') {
    if (val === 1) return true;
    if (val === 0) return false;
    return null;
  }
  const s = String(val ?? '').normalize('NFC').trim().toLowerCase();
  if (['true', 'đúng', 'dung', 'đ', 'd', 'yes', '1'].includes(s)) return true;
  if (['false', 'sai', 's', 'no', '0'].includes(s)) return false;
  return null;
}

export function parseMcqIndex(val) {
  if (typeof val === 'number' && Number.isInteger(val)) return val;
  if (typeof val === 'string') {
    const s = val.trim();
    if (/^-?\d+$/.test(s)) return Number(s);
    if (/^[A-Za-z]$/.test(s)) return s.toUpperCase().charCodeAt(0) - 65;
  }
  return null;
}

export function normalizeTextForDuplicate(text) {
  let s = String(text || '').normalize('NFC').toLowerCase();
  if (!s) return '';
  s = s
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\\(?:d|t)frac\b/g, '\\frac')
    .replace(/\\(?:left|right|displaystyle|mathrm|mathbf|mathit|text)\b/g, ' ')
    .replace(/\$+/g, ' ')
    .replace(/\\cdot|[×·∗*]/g, ' * ')
    .replace(/\\([a-z]+)/g, ' $1 ')
    .replace(/[^\p{L}\p{N}.]+/gu, ' ')
    .replace(/\.(?!\d)/g, ' ')
    .replace(/(?<!\d)\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

function extractTailSentence(rawQuestion) {
  const s = String(rawQuestion || '').trim();
  if (!s) return '';
  const parts = s.split(/(?:\n+|(?<=[.?!])\s+)/).map((p) => p.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : s;
}

function extractNumberSignature(normText) {
  const matches = normText.match(/(?<![\p{L}])\d+(?:\.\d+)?(?![\p{L}])/gu) || [];
  return matches.map((n) => (Number.isFinite(Number(n)) ? String(Number(n)) : n)).join(',');
}

function buildShingles(words, k = 2) {
  const set = new Set();
  if (words.length <= k) {
    if (words.length) set.add(words.join(' '));
    return set;
  }
  for (let i = 0; i <= words.length - k; i += 1) {
    set.add(words.slice(i, i + k).join(' '));
  }
  return set;
}

function setJaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) {
    if (big.has(x)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

/* ==========================================================================
   3. Nạp ngân hàng câu hỏi thật (read-only)
   ========================================================================== */

export function loadBank({
  rootDir = DEFAULT_ROOT,
  bankDir = null,
  catalogPath = null,
  taxonomyPath = null,
  subjects = DEFAULT_SUBJECTS,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedBankDir = assertSafeReadPath(bankDir ? path.resolve(bankDir) : path.join(resolvedRoot, 'data', 'bank'));
  const resolvedCatalog = catalogPath ? assertSafeReadPath(path.resolve(catalogPath)) : path.join(resolvedRoot, 'data', 'catalog.json');
  const resolvedTaxonomy = taxonomyPath ? assertSafeReadPath(path.resolve(taxonomyPath)) : path.join(resolvedRoot, 'data', 'taxonomy.json');

  const allowedSubjects = new Set(
    (Array.isArray(subjects) ? subjects : String(subjects || '').split(','))
      .map(normalizeSubjectId)
      .filter(Boolean)
  );

  let catalog = null;
  if (fs.existsSync(resolvedCatalog)) {
    assertSafeReadPath(resolvedCatalog);
    catalog = JSON.parse(fs.readFileSync(resolvedCatalog, 'utf8'));
  }

  let taxonomy = null;
  if (fs.existsSync(resolvedTaxonomy)) {
    assertSafeReadPath(resolvedTaxonomy);
    taxonomy = JSON.parse(fs.readFileSync(resolvedTaxonomy, 'utf8'));
  }

  if (!fs.existsSync(resolvedBankDir)) {
    throw new Error(`Không tìm thấy thư mục ngân hàng: ${resolvedBankDir}`);
  }

  const stat = fs.statSync(resolvedBankDir);
  const files = stat.isFile() ? [resolvedBankDir] : walkJsonFiles(resolvedBankDir);

  const packs = [];
  const questions = [];
  const loadErrors = [];

  for (const filePath of files) {
    assertSafeReadPath(filePath);
    const relPath = path.relative(resolvedRoot, filePath).replace(/\\/g, '/');
    let parsed;
    try {
      const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
      parsed = JSON.parse(raw);
    } catch (err) {
      loadErrors.push({ file: relPath, error: `JSON không hợp lệ: ${err.message}` });
      continue;
    }

    const parentSubject = normalizeSubjectId(path.basename(path.dirname(filePath)));
    const isArrayPayload = Array.isArray(parsed);
    const packSubject = normalizeSubjectId(
      isArrayPayload ? parentSubject : (parsed?.subject || parsed?.subjectId || parentSubject)
    );

    if (allowedSubjects.size > 0 && !allowedSubjects.has(packSubject)) {
      continue;
    }

    const packId = (!isArrayPayload && parsed?.packId)
      ? String(parsed.packId)
      : path.basename(filePath, '.json');
    const packTopic = (!isArrayPayload && parsed?.topic) ? String(parsed.topic) : '';
    const packLevel = (!isArrayPayload && parsed?.level) ? String(parsed.level) : '';
    const qs = isArrayPayload ? parsed : (Array.isArray(parsed?.questions) ? parsed.questions : []);

    packs.push({
      packId,
      subject: packSubject,
      topic: packTopic,
      level: packLevel,
      file: relPath,
      count: qs.length,
    });

    qs.forEach((rawQ, idx) => {
      questions.push({
        raw: rawQ,
        indexInPack: idx,
        packId,
        subject: normalizeSubjectId(rawQ?.subject || rawQ?.subjectId || packSubject),
        topic: String(rawQ?.topic || rawQ?.topicId || packTopic),
        level: String(rawQ?.level || rawQ?.levelId || packLevel),
        file: relPath,
      });
    });
  }

  return {
    rootDir: resolvedRoot,
    bankDir: resolvedBankDir,
    allowedSubjects: [...allowedSubjects],
    catalog,
    taxonomy,
    packs,
    questions,
    loadErrors,
  };
}

/* ==========================================================================
   4. Nạp & chuẩn hóa JSONL phiếu Gemini (Flat ticket + Batch API output/request)
   ========================================================================== */

function splitCompositeId(rawId, explicitSubId = null) {
  const s = String(rawId ?? '').trim();
  if (!s) return { questionId: '', statementId: explicitSubId ? String(explicitSubId).trim().toLowerCase() : null };
  if (explicitSubId) {
    return { questionId: s, statementId: String(explicitSubId).trim().toLowerCase() };
  }
  const m = s.match(/^(.+?)[#:/]([a-d])$/i);
  if (m) {
    return { questionId: m[1].trim(), statementId: m[2].toLowerCase() };
  }
  return { questionId: s, statementId: null };
}

function normalizeVerdict(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).normalize('NFC').trim().toLowerCase();
  if (!s) return null;
  if (['verified', 'pass', 'passed', 'ok', 'match', 'agree', 'valid', 'correct', 'đã xác minh', 'da xac minh', 'khớp', 'khop'].includes(s)) {
    return 'verified';
  }
  if (['key_mismatch', 'mismatch', 'contradiction', 'wrong_key', 'fail', 'failed', 'disagree', 'conflict', 'invalid', 'sai khóa', 'mâu thuẫn', 'cần sửa'].includes(s)) {
    return 'mismatch';
  }
  if (['review', 'needs_review', 'review_needed', 'ambiguous', 'uncertain', 'chờ duyệt', 'cho duyet'].includes(s)) {
    return 'review';
  }
  if (['unverified', 'skipped', 'pending', 'not_run', 'chưa kiểm', 'chua kiem'].includes(s)) {
    return 'unverified';
  }
  return null;
}

function extractGeminiResponseText(obj) {
  const candidates = obj?.response?.candidates;
  if (!Array.isArray(candidates) || !candidates.length) return null;
  const parts = candidates[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const texts = parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).filter(Boolean);
  return texts.length ? texts.join('\n').trim() : null;
}

function tryParseJsonFromText(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

function extractTicketObject(payload, fallbackKey, meta) {
  const rawId = payload?.id ?? payload?.questionId ?? payload?.key ?? payload?.custom_id ?? fallbackKey;
  const rawSub = payload?.statementId ?? payload?.subId ?? payload?.itemId ?? payload?.statement ?? null;
  const { questionId, statementId } = splitCompositeId(rawId, rawSub);
  if (!questionId) return null;

  const verdict = normalizeVerdict(
    payload?.verdict ?? payload?.status ?? payload?.qualityFlag ?? payload?.result ?? payload?.decision
  );

  const aiAnswer = payload?.aiAnswer !== undefined
    ? payload.aiAnswer
    : payload?.aiSuggestedAnswer !== undefined
      ? payload.aiSuggestedAnswer
      : payload?.suggestedAnswer !== undefined
        ? payload.suggestedAnswer
        : payload?.ans !== undefined
          ? payload.ans
          : payload?.answer !== undefined
            ? payload.answer
            : null;

  const rawConf = payload?.confidence ?? payload?.aiConfidence ?? payload?.cf ?? null;
  const confidence = (rawConf !== null && rawConf !== undefined && rawConf !== '' && Number.isFinite(Number(rawConf)))
    ? Math.max(0, Math.min(1, Number(rawConf)))
    : null;

  const evidenceParts = [
    payload?.evidence,
    payload?.microTrace,
    payload?.tr,
    payload?.rationale,
    payload?.explanation,
    payload?.reason,
    payload?.note,
  ].filter((x) => typeof x === 'string' && x.trim().length > 0);
  const evidence = evidenceParts.join(' | ').trim();

  let statementMap = null;
  if (payload?.statements && typeof payload.statements === 'object' && !Array.isArray(payload.statements)) {
    statementMap = {};
    for (const [k, v] of Object.entries(payload.statements)) {
      const sid = String(k).trim().toLowerCase();
      if (!sid) continue;
      if (typeof v === 'boolean') {
        statementMap[sid] = { answer: v, verdict: null, confidence, evidence };
      } else if (v && typeof v === 'object') {
        const sConf = (v.confidence ?? v.cf ?? confidence);
        const sEv = [v.evidence, v.microTrace, v.tr, v.rationale, v.explanation, v.note, evidence]
          .find((x) => typeof x === 'string' && x.trim().length > 0) || '';
        statementMap[sid] = {
          answer: v.aiAnswer ?? v.answer ?? v.ans ?? null,
          verdict: normalizeVerdict(v.verdict ?? v.status ?? v.qualityFlag),
          confidence: (sConf !== null && sConf !== undefined && Number.isFinite(Number(sConf))) ? Number(sConf) : null,
          evidence: sEv.trim(),
        };
      }
    }
  } else if (Array.isArray(payload?.statements)) {
    statementMap = {};
    payload.statements.forEach((v, idx) => {
      if (!v || typeof v !== 'object') return;
      const sid = String(v.id || v.statementId || ['a', 'b', 'c', 'd'][idx] || '').trim().toLowerCase();
      if (!sid) return;
      const sConf = (v.confidence ?? v.cf ?? confidence);
      const sEv = [v.evidence, v.microTrace, v.tr, v.rationale, v.explanation, v.note, evidence]
        .find((x) => typeof x === 'string' && x.trim().length > 0) || '';
      statementMap[sid] = {
        answer: v.aiAnswer ?? v.answer ?? v.ans ?? null,
        verdict: normalizeVerdict(v.verdict ?? v.status ?? v.qualityFlag),
        confidence: (sConf !== null && sConf !== undefined && Number.isFinite(Number(sConf))) ? Number(sConf) : null,
        evidence: sEv.trim(),
      };
    });
  }

  const hasDecisionData = verdict !== null || aiAnswer !== null || (statementMap && Object.keys(statementMap).length > 0);
  return {
    sourceFile: meta.sourceFile,
    lineNumber: meta.lineNumber,
    questionId,
    statementId,
    state: hasDecisionData ? 'completed' : 'incomplete',
    verdict,
    aiAnswer,
    statementMap,
    confidence,
    evidence,
    model: payload?.model ? String(payload.model) : (meta.model || null),
    errorMessage: null,
  };
}

export function parseGeminiJsonl(filePaths = []) {
  const ticketsByQuestion = new Map();
  const ticketsByStatement = new Map();
  const parseErrors = [];
  let totalLines = 0;
  let loadedFiles = 0;

  const list = (Array.isArray(filePaths) ? filePaths : [filePaths]).filter(Boolean);

  for (const rawPath of list) {
    const absPath = assertSafeReadPath(rawPath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Không tìm thấy tệp JSONL phiếu Gemini: ${rawPath}`);
    }
    loadedFiles += 1;
    const content = fs.readFileSync(absPath, 'utf8').replace(/^\uFEFF/, '');
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line) continue;
      totalLines += 1;
      const lineNumber = i + 1;

      let obj;
      try {
        obj = JSON.parse(line);
      } catch (err) {
        parseErrors.push({ file: rawPath, line: lineNumber, error: `JSONL lỗi cú pháp: ${err.message}` });
        continue;
      }

      if (!obj || typeof obj !== 'object') {
        parseErrors.push({ file: rawPath, line: lineNumber, error: 'Dòng JSONL không phải object' });
        continue;
      }

      const outerKey = obj.key ?? obj.custom_id ?? obj.id ?? obj.questionId ?? '';
      const meta = {
        sourceFile: rawPath,
        lineNumber,
        model: obj?.response?.modelVersion || obj?.model || null,
      };

      const extracted = [];

      // Trường hợp 1: Dòng lỗi từ Gemini Batch API
      if (obj.error || (obj.status && typeof obj.status === 'object' && obj.status.code && obj.status.code !== 0)) {
        const { questionId, statementId } = splitCompositeId(outerKey, obj.statementId);
        if (questionId) {
          extracted.push({
            sourceFile: rawPath,
            lineNumber,
            questionId,
            statementId,
            state: 'error',
            verdict: null,
            aiAnswer: null,
            statementMap: null,
            confidence: null,
            evidence: '',
            model: meta.model,
            errorMessage: String(obj.error?.message || obj.status?.message || 'Gemini batch error'),
          });
        }
      }
      // Trường hợp 2: Gemini Batch API Output (`response.candidates`)
      else if (obj.response && typeof obj.response === 'object') {
        const rawText = extractGeminiResponseText(obj);
        const inner = tryParseJsonFromText(rawText);
        if (Array.isArray(inner)) {
          for (const item of inner) {
            if (item && typeof item === 'object') {
              const t = extractTicketObject(item, outerKey, meta);
              if (t) extracted.push(t);
            }
          }
        } else if (inner && typeof inner === 'object' && Array.isArray(inner.items)) {
          for (const item of inner.items) {
            if (item && typeof item === 'object') {
              const t = extractTicketObject(item, outerKey, meta);
              if (t) extracted.push(t);
            }
          }
        } else if (inner && typeof inner === 'object') {
          const t = extractTicketObject(inner, outerKey, meta);
          if (t) extracted.push(t);
        } else {
          const { questionId, statementId } = splitCompositeId(outerKey, obj.statementId);
          if (questionId) {
            extracted.push({
              sourceFile: rawPath,
              lineNumber,
              questionId,
              statementId,
              state: 'incomplete',
              verdict: null,
              aiAnswer: null,
              statementMap: null,
              confidence: null,
              evidence: rawText ? rawText.slice(0, 300) : '',
              model: meta.model,
              errorMessage: 'Phản hồi Gemini không phải JSON có cấu trúc',
            });
          }
        }
      }
      // Trường hợp 3: Gemini Batch Request chưa chạy (`request` mà không có `response`/`verdict`/`aiAnswer`)
      else if (obj.request && typeof obj.request === 'object' && obj.verdict === undefined && obj.aiAnswer === undefined && obj.ans === undefined) {
        const { questionId, statementId } = splitCompositeId(outerKey, obj.statementId);
        if (questionId) {
          extracted.push({
            sourceFile: rawPath,
            lineNumber,
            questionId,
            statementId,
            state: 'request_only',
            verdict: null,
            aiAnswer: null,
            statementMap: null,
            confidence: null,
            evidence: '',
            model: meta.model,
            errorMessage: 'Phiếu mới chỉ là request JSONL, chưa có response kiểm chéo',
          });
        }
      }
      // Trường hợp 4: Phiếu phẳng JSONL chuẩn
      else {
        const t = extractTicketObject(obj, outerKey, meta);
        if (t) {
          extracted.push(t);
        } else {
          parseErrors.push({ file: rawPath, line: lineNumber, error: 'Thiếu mã câu hỏi (id/questionId/key/custom_id)' });
        }
      }

      for (const ticket of extracted) {
        if (ticket.statementId) {
          ticketsByStatement.set(`${ticket.questionId}#${ticket.statementId}`, ticket);
        } else {
          ticketsByQuestion.set(ticket.questionId, ticket);
        }
      }
    }
  }

  return {
    loadedFiles,
    totalLines,
    ticketsByQuestion,
    ticketsByStatement,
    parseErrors,
  };
}

/* ==========================================================================
   5. Các bộ kiểm tra chi tiết (6 nhóm lỗi chính)
   ========================================================================== */

function addFinding(findings, {
  questionId,
  statementId = null,
  packId,
  subject,
  code,
  severity,
  message,
  evidence = null,
}) {
  findings.push({
    questionId,
    statementId,
    target: statementId ? `${questionId}#${statementId}` : questionId,
    packId,
    subject,
    code,
    severity, // 'critical' | 'error' | 'warning' | 'info'
    message,
    ...(evidence ? { evidence } : {}),
  });
}

function extractInlineAssetPaths(text) {
  const paths = [];
  const s = String(text || '');
  for (const m of s.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    paths.push(m[1].trim());
  }
  for (const m of s.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
    paths.push(m[1].trim());
  }
  return paths;
}

function isLocalAssetPath(p) {
  const s = String(p || '').trim();
  if (!s) return false;
  if (/^(?:https?:|data:|blob:|\/\/)/i.test(s)) return false;
  return true;
}

function checkLocalAsset(assetPath, rootDir, existsCaseSensitive) {
  const clean = String(assetPath || '').trim().replace(/^\.\//, '');
  if (!clean) return { ok: false, reason: 'đường dẫn rỗng' };
  const abs = path.resolve(rootDir, clean);
  if (!existsCaseSensitive(abs)) {
    return { ok: false, reason: `không tồn tại tệp (${clean})` };
  }
  try {
    const st = fs.statSync(abs);
    if (!st.isFile() || st.size <= 0) {
      return { ok: false, reason: `tệp rỗng hoặc không hợp lệ (${clean})` };
    }
  } catch {
    return { ok: false, reason: `không đọc được kích thước tệp (${clean})` };
  }
  return { ok: true, reason: null };
}

/**
 * Tách lời giải theo từng ý a), b), c), d) từ `q.explanation`.
 */
function parseStatementExplanations(fullExplanation) {
  const map = new Map();
  const text = String(fullExplanation || '');
  if (!text.trim()) return map;
  const rx = /(?:^|\n)\s*(?:\*{0,2})?([a-d])\)\s*/gi;
  const markers = [];
  for (const m of text.matchAll(rx)) {
    const id = m[1].toLowerCase();
    const start = m.index + m[0].length;
    markers.push({ id, matchStart: m.index, contentStart: start });
  }
  for (let i = 0; i < markers.length; i += 1) {
    const cur = markers[i];
    const end = i + 1 < markers.length ? markers[i + 1].matchStart : text.length;
    const chunk = text.slice(cur.contentStart, end).trim();
    if (chunk && !map.has(cur.id)) {
      map.set(cur.id, chunk);
    }
  }
  return map;
}

/**
 * Rút kết luận Đúng/Sai rõ ràng từ lời giải 1 mệnh đề.
 */
function extractStatementVerdictFromExplanation(stmtText) {
  const s = String(stmtText || '').normalize('NFC').trim();
  if (!s) return { verdict: null, internalConflict: false, hasErrataNote: false };

  const hasErrataNote = ERRATA_NOTE_RE.test(s);

  const leadMatch = s.match(/^\s*(?:(?:mệnh\s+đề|phát\s+biểu|ý|nhận\s+định)\s*(?:[a-d]\)?)?\s*(?:là|:)?\s*)?(?:\*{0,2})(đúng|sai)(?:\*{0,2})(?=\s*(?:[.,;:\n!()]|$))/iu);
  const leadVal = leadMatch ? leadMatch[1].toLowerCase() === 'đúng' : null;

  // Bỏ câu lưu ý trong ngoặc cuối nếu có để tránh nhiễu khi tìm kết luận cuối
  const trimmed = s.replace(/\s+$/u, '');
  const tailMatches = [
    ...trimmed.matchAll(/(?:(?:mệnh\s+đề|phát\s+biểu|ý|nhận\s+định)\s*(?:[a-d]\)?)?|kết\s+luận)\s*(?:là|có\s+đáp\s+án\s+là|được\s+(?:chọn|đánh\s+dấu)\s+(?:là\s+)?|:|=>|⇒)?\s*(?:\*{0,2})(đúng|sai)(?:\*{0,2})(?:\s*\((?:true|false)\))?(?=\s*(?:[.;!)\n]|$))/giu),
  ];
  const tailVal = tailMatches.length
    ? tailMatches[tailMatches.length - 1][1].toLowerCase() === 'đúng'
    : null;

  if (leadVal !== null && tailVal !== null && leadVal !== tailVal) {
    return { verdict: tailVal, internalConflict: true, hasErrataNote };
  }
  return {
    verdict: tailVal !== null ? tailVal : leadVal,
    internalConflict: false,
    hasErrataNote,
  };
}

/**
 * Rút chữ cái kết luận cuối cùng (A/B/C/D) từ lời giải câu MCQ.
 */
function extractMcqLetterFromExplanation(explanation, optionCount = 4) {
  const s = String(explanation || '').normalize('NFC').trim();
  if (!s) return { index: null, letter: null, hasErrataNote: false };

  const hasErrataNote = ERRATA_NOTE_RE.test(s);
  const maxLetter = String.fromCharCode(64 + Math.min(26, Math.max(4, optionCount)));
  const rx = new RegExp(
    `(?:^|[\\n.!?,:;()]\\s*|=>\\s*|⇒\\s*)(?:(?:vậy|suy\\s+ra|do\\s+đó|từ\\s+đó|kết\\s+luận)\\s*,?\\s*)?(?:chọn\\s+(?:đáp\\s+án\\s+|phương\\s+án\\s+)?|đáp\\s+án(?:\\s+đúng)?\\s*(?:là|:)\\s*|phương\\s+án(?:\\s+đúng)?\\s*(?:là|:)\\s*)(?:\\*{0,2})([A-${maxLetter}])(?:\\*{0,2})(?=\\s*(?:[.!;)\\]\\n]|$))`,
    'giu'
  );
  const matches = [...s.matchAll(rx)];
  if (!matches.length) {
    return { index: null, letter: null, hasErrataNote };
  }
  const lastLetter = matches[matches.length - 1][1].toUpperCase();
  return {
    index: lastLetter.charCodeAt(0) - 65,
    letter: lastLetter,
    hasErrataNote,
  };
}

/**
 * Rút số kết luận cuối từ lời giải câu trả lời ngắn (chỉ khi có neo kết luận rõ ràng).
 */
function extractShortConclusionNumbers(explanation) {
  const s = String(explanation || '').normalize('NFC').trim();
  if (!s) return [];
  const lastPara = s.split(/\n+/).map((x) => x.trim()).filter(Boolean).slice(-2).join(' ');
  const rx = /(?:đáp\s*(?:án|số)(?:\s*(?:là|:|=|≈))?|kết\s*quả(?:\s*làm\s*tròn[^.\n=:≈]{0,35})?(?:\s*(?:là|được|:|=|≈))?|vậy[^.\n]{0,90}?(?:là|bằng|được|≈|=)|làm\s*tròn[^.\n]{0,45}?(?:được|là))\s*\$?\s*([+-]?\d+(?:[.,]\d+)?(?:\s*\/\s*[+-]?\d+(?:[.,]\d+)?)?)/giu;
  const nums = [];
  for (const m of lastPara.matchAll(rx)) {
    const val = parseMathNumeric(m[1]);
    if (Number.isFinite(val)) nums.push({ raw: m[1].trim(), value: val });
  }
  return nums;
}

/**
 * Kiểm tra cấu trúc khóa, phạm vi đáp án, mâu thuẫn lời giải, thiếu hình cho 1 câu hỏi.
 */
function auditSingleQuestion(entry, ctx) {
  const { raw: q, packId, subject, indexInPack } = entry;
  const { findings, rootDir, existsCaseSensitive } = ctx;

  if (!q || typeof q !== 'object') {
    addFinding(findings, {
      questionId: `${packId}#${indexInPack}`,
      packId,
      subject,
      code: FINDING_CODES.KEY_OUT_OF_RANGE,
      severity: 'critical',
      message: 'Phần tử câu hỏi không phải object hợp lệ',
    });
    return null;
  }

  const questionId = String(q.id || '').trim() || `${packId}#${indexInPack}`;
  const type = normalizeType(q.type, q);
  const rawPart = Number(q.part);
  const part = [1, 2, 3].includes(rawPart) ? rawPart : (type ? TYPE_TO_PART[type] : null);
  const questionText = typeof q.question === 'string' ? q.question.trim() : '';
  const explanationText = typeof q.explanation === 'string' ? q.explanation.trim() : '';

  if (!q.id || !String(q.id).trim()) {
    addFinding(findings, {
      questionId,
      packId,
      subject,
      code: FINDING_CODES.SCHEMA_MISMATCH,
      severity: 'error',
      message: 'Thiếu trường `id` của câu hỏi',
    });
  }

  if (!type) {
    addFinding(findings, {
      questionId,
      packId,
      subject,
      code: FINDING_CODES.KEY_OUT_OF_RANGE,
      severity: 'critical',
      message: `Loại câu hỏi \`type\` không hợp lệ: "${q.type}"`,
    });
  } else if ([1, 2, 3].includes(rawPart) && TYPE_TO_PART[type] !== rawPart) {
    addFinding(findings, {
      questionId,
      packId,
      subject,
      code: FINDING_CODES.SCHEMA_MISMATCH,
      severity: 'error',
      message: `Lệch giữa \`part\` (${rawPart}) và \`type\` ("${type}")`,
    });
  }

  if (!questionText) {
    addFinding(findings, {
      questionId,
      packId,
      subject,
      code: FINDING_CODES.KEY_OUT_OF_RANGE,
      severity: 'critical',
      message: 'Thiếu nội dung đề bài (`question` rỗng)',
    });
  }

  if (q.tolerance !== undefined && q.tolerance !== null) {
    const tol = Number(q.tolerance);
    if (!Number.isFinite(tol) || tol < 0) {
      addFinding(findings, {
        questionId,
        packId,
        subject,
        code: FINDING_CODES.KEY_OUT_OF_RANGE,
        severity: 'error',
        message: `Giá trị \`tolerance\` ngoài phạm vi hợp lệ: ${JSON.stringify(q.tolerance)}`,
      });
    }
  }

  if (q.points !== undefined && q.points !== null) {
    const pts = Number(q.points);
    if (!Number.isFinite(pts) || pts <= 0) {
      addFinding(findings, {
        questionId,
        packId,
        subject,
        code: FINDING_CODES.KEY_OUT_OF_RANGE,
        severity: 'error',
        message: `Giá trị \`points\` ngoài phạm vi hợp lệ: ${JSON.stringify(q.points)}`,
      });
    }
  }

  if (q.qualityFlag === 'key_mismatch') {
    addFinding(findings, {
      questionId,
      packId,
      subject,
      code: FINDING_CODES.KEY_SOLUTION_CONTRADICTION,
      severity: 'critical',
      message: 'Câu hỏi đang mang cờ `qualityFlag="key_mismatch"` cần tạm loại đánh giá và kiểm tra khóa',
    });
  }

  /* ---- 1. Kiểm tra khóa ngoài phạm vi & mâu thuẫn lời giải theo dạng câu ---- */
  let normalizedKey = null;
  let normalizedStatements = [];

  if (type === 'mcq') {
    const options = Array.isArray(q.options) ? q.options : [];
    if (options.length < 2) {
      addFinding(findings, {
        questionId,
        packId,
        subject,
        code: FINDING_CODES.KEY_OUT_OF_RANGE,
        severity: 'critical',
        message: `Câu MCQ có ít hơn 2 phương án (${options.length})`,
      });
    }

    const ansIdx = parseMcqIndex(q.answer);
    if (ansIdx === null || ansIdx < 0 || ansIdx >= options.length) {
      addFinding(findings, {
        questionId,
        packId,
        subject,
        code: FINDING_CODES.KEY_OUT_OF_RANGE,
        severity: 'critical',
        message: `Khóa đáp án MCQ ngoài phạm vi: answer=${JSON.stringify(q.answer)} (hợp lệ: 0..${Math.max(0, options.length - 1)})`,
      });
    } else {
      normalizedKey = ansIdx;
      const keyedOpt = options[ansIdx];
      const keyedText = typeof keyedOpt === 'string' ? keyedOpt.trim() : String(keyedOpt?.text || '').trim();
      const keyedImg = typeof keyedOpt === 'object' && keyedOpt ? keyedOpt.image : null;
      if (!keyedText && !keyedImg) {
        addFinding(findings, {
          questionId,
          packId,
          subject,
          code: FINDING_CODES.KEY_OUT_OF_RANGE,
          severity: 'critical',
          message: `Phương án khóa đúng (index ${ansIdx}) bị rỗng cả chữ lẫn hình`,
        });
      }
    }

    // Kiểm tra phương án trùng nội dung trong cùng 1 câu MCQ
    const seenOptTexts = new Map();
    options.forEach((opt, idx) => {
      const txt = typeof opt === 'string' ? opt : String(opt?.text || '');
      const hasImg = Boolean(typeof opt === 'object' && opt?.image);
      const norm = normalizeTextForDuplicate(txt);
      if (norm && !hasImg) {
        if (seenOptTexts.has(norm)) {
          addFinding(findings, {
            questionId,
            packId,
            subject,
            code: FINDING_CODES.DUPLICATE_OPTION,
            severity: 'error',
            message: `Phương án ${String.fromCharCode(65 + idx)} trùng nội dung với phương án ${String.fromCharCode(65 + seenOptTexts.get(norm))}`,
          });
        } else {
          seenOptTexts.set(norm, idx);
        }
      }
    });

    // Kiểm tra mâu thuẫn khóa vs lời giải MCQ
    if (normalizedKey !== null && explanationText) {
      const expRes = extractMcqLetterFromExplanation(explanationText, options.length);
      if (expRes.index !== null && expRes.index !== normalizedKey) {
        addFinding(findings, {
          questionId,
          packId,
          subject,
          code: FINDING_CODES.KEY_SOLUTION_CONTRADICTION,
          severity: 'critical',
          message: `Khóa MCQ là ${String.fromCharCode(65 + normalizedKey)} (index ${normalizedKey}) nhưng lời giải kết luận chọn ${expRes.letter} (index ${expRes.index})`,
          evidence: explanationText.slice(-160),
        });
      } else if (expRes.hasErrataNote) {
        addFinding(findings, {
          questionId,
          packId,
          subject,
          code: FINDING_CODES.KEY_SOLUTION_ERRATA_NOTE,
          severity: 'error',
          message: 'Lời giải ghi chú sai lệch/đính chính giữa đáp án gốc của đề và phép giải',
          evidence: explanationText.slice(-180),
        });
      }
    }
  } else if (type === 'truefalse') {
    const rawStmts = Array.isArray(q.statements) ? q.statements : [];
    if (!rawStmts.length) {
      addFinding(findings, {
        questionId,
        packId,
        subject,
        code: FINDING_CODES.KEY_OUT_OF_RANGE,
        severity: 'critical',
        message: 'Câu Đúng/Sai thiếu danh sách `statements`',
      });
    } else if (rawStmts.length !== 4) {
      addFinding(findings, {
        questionId,
        packId,
        subject,
        code: FINDING_CODES.SCHEMA_MISMATCH,
        severity: 'error',
        message: `Câu Đúng/Sai có ${rawStmts.length} ý (chuẩn THPT là 4 ý a, b, c, d)`,
      });
    }

    const expByStmt = parseStatementExplanations(explanationText);
    const seenStmtIds = new Set();
    const seenStmtTexts = new Map();
    const hasTopAnswer = q.answer !== undefined && q.answer !== null;

    if (hasTopAnswer && (!Array.isArray(q.answer) || q.answer.length !== rawStmts.length)) {
      addFinding(findings, {
        questionId,
        packId,
        subject,
        code: FINDING_CODES.KEY_OUT_OF_RANGE,
        severity: 'critical',
        message: `Mảng \`answer\` cấp câu (${JSON.stringify(q.answer)}) không khớp độ dài \`statements\` (${rawStmts.length})`,
      });
    }

    rawStmts.forEach((s, idx) => {
      const sid = String(s?.id || ['a', 'b', 'c', 'd'][idx] || `s${idx + 1}`).trim().toLowerCase();
      if (seenStmtIds.has(sid)) {
        addFinding(findings, {
          questionId,
          statementId: sid,
          packId,
          subject,
          code: FINDING_CODES.KEY_OUT_OF_RANGE,
          severity: 'critical',
          message: `Trùng mã ý "${sid}" trong cùng câu Đúng/Sai`,
        });
      }
      seenStmtIds.add(sid);

      const sText = String(s?.text ?? '').trim();
      const sAns = parseBoolStrict(s?.answer);
      if (sAns === null) {
        addFinding(findings, {
          questionId,
          statementId: sid,
          packId,
          subject,
          code: FINDING_CODES.KEY_OUT_OF_RANGE,
          severity: 'critical',
          message: `Khóa ý "${sid}" ngoài phạm vi boolean: answer=${JSON.stringify(s?.answer)}`,
        });
      }

      if (hasTopAnswer && Array.isArray(q.answer) && idx < q.answer.length) {
        const topAns = parseBoolStrict(q.answer[idx]);
        if (topAns === null) {
          addFinding(findings, {
            questionId,
            statementId: sid,
            packId,
            subject,
            code: FINDING_CODES.KEY_OUT_OF_RANGE,
            severity: 'critical',
            message: `Phần tử answer[${idx}] (ý "${sid}") không phải boolean: ${JSON.stringify(q.answer[idx])}`,
          });
        } else if (sAns !== null && topAns !== sAns) {
          addFinding(findings, {
            questionId,
            statementId: sid,
            packId,
            subject,
            code: FINDING_CODES.KEY_OUT_OF_RANGE,
            severity: 'critical',
            message: `Khóa cấp câu answer[${idx}]=${topAns} mâu thuẫn với statements[${idx}].answer=${sAns}`,
          });
        }
      }

      const normStmt = normalizeTextForDuplicate(sText);
      if (normStmt) {
        if (seenStmtTexts.has(normStmt)) {
          addFinding(findings, {
            questionId,
            statementId: sid,
            packId,
            subject,
            code: FINDING_CODES.DUPLICATE_STATEMENT,
            severity: 'error',
            message: `Nội dung ý "${sid}" trùng với ý "${seenStmtTexts.get(normStmt)}"`,
          });
        } else {
          seenStmtTexts.set(normStmt, sid);
        }
      }

      // Kiểm tra mâu thuẫn lời giải cho từng ý
      const sExp = (typeof s?.explanation === 'string' && s.explanation.trim())
        ? s.explanation.trim()
        : (expByStmt.get(sid) || '');

      if (sAns !== null && sExp) {
        const parsedExp = extractStatementVerdictFromExplanation(sExp);
        if (parsedExp.internalConflict) {
          addFinding(findings, {
            questionId,
            statementId: sid,
            packId,
            subject,
            code: FINDING_CODES.KEY_SOLUTION_CONTRADICTION,
            severity: 'critical',
            message: `Lời giải ý "${sid}" tự mâu thuẫn kết luận Đúng/Sai giữa đầu và cuối`,
            evidence: sExp.slice(0, 180),
          });
        } else if (parsedExp.verdict !== null && parsedExp.verdict !== sAns) {
          addFinding(findings, {
            questionId,
            statementId: sid,
            packId,
            subject,
            code: FINDING_CODES.KEY_SOLUTION_CONTRADICTION,
            severity: 'critical',
            message: `Khóa ý "${sid}" là ${sAns ? 'Đúng' : 'Sai'} nhưng lời giải kết luận ${parsedExp.verdict ? 'Đúng' : 'Sai'}`,
            evidence: sExp.slice(0, 180),
          });
        } else if (parsedExp.hasErrataNote) {
          addFinding(findings, {
            questionId,
            statementId: sid,
            packId,
            subject,
            code: FINDING_CODES.KEY_SOLUTION_ERRATA_NOTE,
            severity: 'error',
            message: `Lời giải ý "${sid}" ghi chú xung đột giữa đáp án đề gốc và kết quả tính toán/học thuật`,
            evidence: sExp.slice(0, 200),
          });
        }
      }

      normalizedStatements.push({
        id: sid,
        text: sText,
        answer: sAns,
        raw: s,
      });
    });
    normalizedKey = normalizedStatements.map((s) => s.answer);
  } else if (type === 'short') {
    const rawAnsList = Array.isArray(q.answer) ? q.answer : [q.answer];
    const validList = rawAnsList
      .filter((a) => typeof a === 'string' || (typeof a === 'number' && Number.isFinite(a)))
      .map((a) => String(a).trim())
      .filter(Boolean);

    if (!validList.length) {
      addFinding(findings, {
        questionId,
        packId,
        subject,
        code: FINDING_CODES.KEY_OUT_OF_RANGE,
        severity: 'critical',
        message: `Khóa câu trả lời ngắn rỗng hoặc không hợp lệ: ${JSON.stringify(q.answer)}`,
      });
    } else {
      const hasPlaceholder = validList.some((v) => PLACEHOLDER_SHORT_RE.test(v));
      if (hasPlaceholder) {
        addFinding(findings, {
          questionId,
          packId,
          subject,
          code: FINDING_CODES.KEY_OUT_OF_RANGE,
          severity: 'critical',
          message: `Khóa câu trả lời ngắn chứa giá trị giữ chỗ không hợp lệ: ${JSON.stringify(validList)}`,
        });
      }
      normalizedKey = validList;

      // Kiểm tra nhiều đáp án số mâu thuẫn rõ ràng trong cùng mảng `answer` (VD: ["322", "314"] hoặc ["31,4", "3,14"])
      const numericVals = validList.map(parseMathNumeric).filter((v) => Number.isFinite(v));
      if (numericVals.length >= 2) {
        const minV = Math.min(...numericVals);
        const maxV = Math.max(...numericVals);
        const diff = Math.abs(maxV - minV);
        const scale = Math.max(1, Math.abs(minV), Math.abs(maxV));
        // Cho phép chênh lệch nhỏ do làm tròn (<= 1.5% hoặc <= 1 đơn vị khi làm tròn nguyên)
        const isSignificantSplit = (diff / scale > 0.025) && !(Number.isInteger(minV) && Number.isInteger(maxV) && diff <= 1);
        if (isSignificantSplit) {
          addFinding(findings, {
            questionId,
            packId,
            subject,
            code: FINDING_CODES.AMBIGUOUS_MULTI_KEY,
            severity: 'error',
            message: `Mảng khóa trả lời ngắn chứa nhiều trị số lệch nhau lớn (${minV} vs ${maxV}): ${JSON.stringify(validList)}`,
          });
        }
      }

      // Kiểm tra mâu thuẫn rõ ràng giữa khóa số và số kết luận cuối lời giải
      if (explanationText) {
        if (ERRATA_NOTE_RE.test(explanationText)) {
          addFinding(findings, {
            questionId,
            packId,
            subject,
            code: FINDING_CODES.KEY_SOLUTION_ERRATA_NOTE,
            severity: 'error',
            message: 'Lời giải trả lời ngắn ghi chú sai lệch giữa đáp án đề gốc và phép tính',
            evidence: explanationText.slice(-180),
          });
        }
        if (numericVals.length > 0) {
          const concludedNums = extractShortConclusionNumbers(explanationText);
          if (concludedNums.length > 0) {
            const explicitTol = (q.tolerance !== undefined && q.tolerance !== null && Number.isFinite(Number(q.tolerance)))
              ? Number(q.tolerance)
              : null;
            const anyMatch = concludedNums.some((cn) => numericVals.some((kv) => {
              const tol = explicitTol !== null
                ? Math.max(1e-6, explicitTol)
                : Math.max(0.05, Math.abs(kv) * 0.02);
              return Math.abs(cn.value - kv) <= tol;
            }));
            if (!anyMatch) {
              const lastConcluded = concludedNums[concludedNums.length - 1];
              addFinding(findings, {
                questionId,
                packId,
                subject,
                code: FINDING_CODES.KEY_SOLUTION_CONTRADICTION,
                severity: 'critical',
                message: `Khóa trả lời ngắn là ${JSON.stringify(validList)} nhưng kết luận lời giải ghi ${lastConcluded.raw}`,
                evidence: explanationText.slice(-160),
              });
            }
          }
        }
      }
    }
  }

  /* ---- 2. Kiểm tra thiếu hình (tệp ảnh/GeoGebra bị thiếu hoặc đề nhắc hình nhưng không đính kèm) ---- */
  const assetRefs = [];
  if (typeof q.image === 'string' && q.image.trim()) {
    assetRefs.push({ path: q.image.trim(), statementId: null, kind: 'image' });
  }
  if (typeof q.geogebra === 'string' && q.geogebra.trim()) {
    assetRefs.push({ path: q.geogebra.trim(), statementId: null, kind: 'geogebra' });
  } else if (q.geogebra && typeof q.geogebra === 'object') {
    const ggb = q.geogebra.file || q.geogebra.ggbPath || '';
    if (typeof ggb === 'string' && ggb.trim()) {
      assetRefs.push({ path: ggb.trim(), statementId: null, kind: 'geogebra' });
    }
  }
  for (const p of extractInlineAssetPaths(questionText)) {
    assetRefs.push({ path: p, statementId: null, kind: 'inline_image' });
  }
  if (Array.isArray(q.options)) {
    q.options.forEach((opt) => {
      if (opt && typeof opt === 'object' && typeof opt.image === 'string' && opt.image.trim()) {
        assetRefs.push({ path: opt.image.trim(), statementId: null, kind: 'option_image' });
      }
      const txt = typeof opt === 'string' ? opt : opt?.text;
      for (const p of extractInlineAssetPaths(txt)) {
        assetRefs.push({ path: p, statementId: null, kind: 'option_inline_image' });
      }
    });
  }
  normalizedStatements.forEach((st) => {
    if (st.raw && typeof st.raw.image === 'string' && st.raw.image.trim()) {
      assetRefs.push({ path: st.raw.image.trim(), statementId: st.id, kind: 'statement_image' });
    }
    for (const p of extractInlineAssetPaths(st.text)) {
      assetRefs.push({ path: p, statementId: st.id, kind: 'statement_inline_image' });
    }
  });

  let hasAnyValidVisual = false;
  for (const ref of assetRefs) {
    if (!isLocalAssetPath(ref.path)) {
      hasAnyValidVisual = true;
      continue;
    }
    const res = checkLocalAsset(ref.path, rootDir, existsCaseSensitive);
    if (res.ok) {
      hasAnyValidVisual = true;
    } else {
      addFinding(findings, {
        questionId,
        statementId: ref.statementId,
        packId,
        subject,
        code: FINDING_CODES.MISSING_IMAGE,
        severity: 'critical',
        message: `Thiếu tệp ${ref.kind}: ${res.reason}`,
        evidence: ref.path,
      });
    }
  }

  // Phát hiện đề bài/mệnh đề nhắc tới hình vẽ/đồ thị/sơ đồ nhưng không có tệp hình nào
  const hasAnyRefDeclared = assetRefs.length > 0;
  if (!hasAnyRefDeclared) {
    const stemVisualMatch = questionText.match(VISUAL_REF_RE);
    if (stemVisualMatch) {
      addFinding(findings, {
        questionId,
        packId,
        subject,
        code: FINDING_CODES.MISSING_IMAGE,
        severity: 'critical',
        message: `Đề bài nhắc tới hình/đồ thị ("${stemVisualMatch[0]}") nhưng không có trường \`image\` hoặc \`geogebra\``,
      });
    } else {
      for (const st of normalizedStatements) {
        const stMatch = st.text.match(VISUAL_REF_RE);
        if (stMatch) {
          addFinding(findings, {
            questionId,
            statementId: st.id,
            packId,
            subject,
            code: FINDING_CODES.MISSING_IMAGE,
            severity: 'critical',
            message: `Ý "${st.id}" nhắc tới hình/đồ thị ("${stMatch[0]}") nhưng câu hỏi không có tệp hình đính kèm`,
          });
        }
      }
    }
  }

  /* ---- 3. Chuẩn bị chữ ký cho kiểm tra trùng lặp & hệ số ---- */
  const normStem = normalizeTextForDuplicate(questionText);
  let optionParts = [];
  if (type === 'truefalse') {
    optionParts = normalizedStatements.map((s) => normalizeTextForDuplicate(s.text)).filter(Boolean).sort();
  } else if (type === 'mcq' && Array.isArray(q.options)) {
    optionParts = q.options
      .map((o) => normalizeTextForDuplicate(typeof o === 'string' ? o : o?.text || ''))
      .filter(Boolean)
      .sort();
  }
  const sortedOptionsSig = optionParts.join(' | ');
  const fullCanonical = sortedOptionsSig ? `${normStem} || ${sortedOptionsSig}` : normStem;
  const fullWords = fullCanonical.split(' ').filter((w) => w && w !== '||' && w !== '|');
  const fullWordsSet = new Set(fullWords);
  const fullBigrams = buildShingles(fullWords, 2);
  const rareTokens = [...new Set(fullWords.filter((w) => w.length >= 4 && !STOP_WORDS.has(w)))]
    .sort((a, b) => b.length - a.length)
    .slice(0, 6);

  const tailNorm = normalizeTextForDuplicate(extractTailSentence(questionText));
  const tailWordsSet = new Set(tailNorm.split(' ').filter(Boolean));

  return {
    questionId,
    packId,
    subject,
    topic: entry.topic,
    level: entry.level,
    file: entry.file,
    part,
    type,
    raw: q,
    questionText,
    explanationText,
    normalizedKey,
    statements: normalizedStatements,
    hasAnyValidVisual,
    dupSig: {
      normStem,
      sortedOptionsSig,
      fullCanonical,
      fullWordsSet,
      fullBigrams,
      rareTokens,
      numberSig: extractNumberSignature(fullCanonical),
      tailNorm,
      tailWordsSet,
      isSharedContext: SHARED_CONTEXT_RE.test(questionText),
    },
  };
}

/**
 * Kiểm tra trùng ID và trùng nội dung (trùng khớp tuyệt đối & gần trùng) trên toàn tập câu hỏi.
 */
function auditDuplicates(items, { findings, dupThreshold = 0.86 }) {
  // 1. Trùng ID toàn cục
  const byId = new Map();
  for (const item of items) {
    if (byId.has(item.questionId)) {
      const prev = byId.get(item.questionId);
      addFinding(findings, {
        questionId: item.questionId,
        packId: item.packId,
        subject: item.subject,
        code: FINDING_CODES.DUPLICATE_ID,
        severity: 'error',
        message: `Trùng ID câu hỏi giữa gói ${prev.packId} và ${item.packId}`,
      });
    } else {
      byId.set(item.questionId, item);
    }
  }

  // 2. Trùng tuyệt đối theo văn bản chuẩn hóa (theo môn + dạng câu)
  const exactGroups = new Map();
  for (const item of items) {
    if (!item.dupSig.fullCanonical || item.dupSig.fullCanonical.length < 15) continue;
    const key = `${item.subject}|${item.type || ''}|${item.dupSig.fullCanonical}`;
    let group = exactGroups.get(key);
    if (!group) {
      group = [];
      exactGroups.set(key, group);
    }
    group.push(item);
  }

  const exactFlaggedPairs = new Set();
  for (const group of exactGroups.values()) {
    if (group.length < 2) continue;
    const canonicalKeys = new Set(group.map((it) => JSON.stringify(it.normalizedKey)));
    const hasConflict = canonicalKeys.size > 1;
    const primary = group[0];
    for (let i = 1; i < group.length; i += 1) {
      const dup = group[i];
      const pairKey = [primary.questionId, dup.questionId].sort().join('<>');
      exactFlaggedPairs.add(pairKey);
      const code = hasConflict ? FINDING_CODES.DUPLICATE_CONFLICTING_KEY : FINDING_CODES.DUPLICATE_CONTENT;
      const severity = hasConflict ? 'critical' : 'error';
      const msg = hasConflict
        ? `Trùng nội dung tuyệt đối với ${primary.questionId} (${primary.packId}) nhưng KHÁC khóa đáp án`
        : `Trùng nội dung tuyệt đối với ${primary.questionId} (${primary.packId})`;
      addFinding(findings, {
        questionId: dup.questionId,
        packId: dup.packId,
        subject: dup.subject,
        code,
        severity,
        message: msg,
        evidence: `peer=${primary.questionId}`,
      });
      if (hasConflict) {
        addFinding(findings, {
          questionId: primary.questionId,
          packId: primary.packId,
          subject: primary.subject,
          code,
          severity,
          message: `Trùng nội dung tuyệt đối với ${dup.questionId} (${dup.packId}) nhưng KHÁC khóa đáp án`,
          evidence: `peer=${dup.questionId}`,
        });
      }
    }
  }

  // 3. Gần trùng nội dung (inverted index theo môn + dạng câu, lọc bỏ cặp câu chung ngữ cảnh)
  const byBucket = new Map();
  for (const item of items) {
    if (!item.dupSig.rareTokens.length || item.dupSig.fullWordsSet.size < 6) continue;
    const bKey = `${item.subject}|${item.type || ''}`;
    let list = byBucket.get(bKey);
    if (!list) {
      list = [];
      byBucket.set(bKey, list);
    }
    list.push(item);
  }

  for (const group of byBucket.values()) {
    const tokenIndex = new Map();
    group.forEach((item, idx) => {
      for (const tok of item.dupSig.rareTokens) {
        let arr = tokenIndex.get(tok);
        if (!arr) {
          arr = [];
          tokenIndex.set(tok, arr);
        }
        arr.push(idx);
      }
    });

    const maxBucket = Math.max(80, Math.floor(group.length * 0.15));
    const compared = new Set();

    for (let i = 0; i < group.length; i += 1) {
      const a = group[i];
      const candidates = new Set();
      for (const tok of a.dupSig.rareTokens) {
        const arr = tokenIndex.get(tok);
        if (!arr || arr.length > maxBucket) continue;
        for (const j of arr) {
          if (j > i) candidates.add(j);
        }
      }

      for (const j of candidates) {
        const b = group[j];
        if (a.questionId === b.questionId) continue;
        const pairKey = [a.questionId, b.questionId].sort().join('<>');
        if (exactFlaggedPairs.has(pairKey) || compared.has(pairKey)) continue;
        compared.add(pairKey);

        // Chênh lệch độ dài từ quá lớn -> bỏ qua nhanh
        const minW = Math.min(a.dupSig.fullWordsSet.size, b.dupSig.fullWordsSet.size);
        const maxW = Math.max(a.dupSig.fullWordsSet.size, b.dupSig.fullWordsSet.size);
        if (minW / maxW < 0.72) continue;

        const sim = 0.55 * setJaccard(a.dupSig.fullBigrams, b.dupSig.fullBigrams)
          + 0.45 * setJaccard(a.dupSig.fullWordsSet, b.dupSig.fullWordsSet);
        if (sim < dupThreshold) continue;

        // Tránh báo nhầm các câu dùng chung đoạn dẫn ("Sử dụng thông tin sau cho câu 1 và câu 2")
        const tailSim = setJaccard(a.dupSig.tailWordsSet, b.dupSig.tailWordsSet);
        if ((a.dupSig.isSharedContext || b.dupSig.isSharedContext) && tailSim < 0.6) {
          continue;
        }
        if (a.type === 'short' && tailSim < 0.55) {
          continue;
        }

        // Bỏ qua biến thể thay số liệu rõ ràng (cùng khung câu nhưng vector số hoàn toàn khác nhau)
        if (a.dupSig.numberSig && b.dupSig.numberSig && a.dupSig.numberSig !== b.dupSig.numberSig && sim < 0.94) {
          continue;
        }

        const pct = Math.round(sim * 100);
        addFinding(findings, {
          questionId: b.questionId,
          packId: b.packId,
          subject: b.subject,
          code: FINDING_CODES.DUPLICATE_CONTENT,
          severity: 'warning',
          message: `Gần trùng nội dung (${pct}%) với ${a.questionId} (${a.packId})`,
          evidence: `peer=${a.questionId}; similarity=${sim.toFixed(3)}`,
        });
      }
    }
  }
}

/**
 * Kiểm tra hệ số IRT / độ khó bất thường hoặc lặp bất thường (CHỈ BÁO CÁO, KHÔNG HIỆU CHỈNH).
 */
function auditCoefficients(items, { findings, catalog, coefRepeatThreshold = 3 }) {
  const repeatBuckets = new Map();
  let explicitCoefItemCount = 0;

  const inspectCoefObj = ({ questionId, statementId, packId, subject, type, coefObj, containerName }) => {
    if (!coefObj || typeof coefObj !== 'object') return;
    const fields = ['a', 'b', 'c', 'p', 'rPb', 'difficulty', 'difficultyScore'];
    const presentFields = fields.filter((f) => coefObj[f] !== undefined && coefObj[f] !== null && coefObj[f] !== '');
    if (!presentFields.length) return;

    explicitCoefItemCount += 1;
    const source = String(coefObj.source || '').trim().toLowerCase();
    const isPrior = source === 'level_prior';

    const numOf = (k) => {
      if (coefObj[k] === undefined || coefObj[k] === null || coefObj[k] === '') return null;
      const n = Number(coefObj[k]);
      return Number.isFinite(n) ? n : Number.NaN;
    };

    const a = numOf('a');
    const b = numOf('b');
    const c = numOf('c');
    const p = numOf('p');
    const rPb = numOf('rPb');
    const sampleSize = numOf('sampleSize');

    if (a !== null && (Number.isNaN(a) || a <= 0 || a > 5)) {
      addFinding(findings, {
        questionId, statementId, packId, subject,
        code: FINDING_CODES.ANOMALOUS_COEFFICIENT,
        severity: 'error',
        message: `Hệ số phân biệt \`${containerName}.a\` ngoài phạm vi (0, 5]: ${coefObj.a}`,
      });
    }
    if (b !== null && (Number.isNaN(b) || b < -5 || b > 5)) {
      addFinding(findings, {
        questionId, statementId, packId, subject,
        code: FINDING_CODES.ANOMALOUS_COEFFICIENT,
        severity: 'error',
        message: `Hệ số độ khó \`${containerName}.b\` ngoài phạm vi [-5, 5]: ${coefObj.b}`,
      });
    }
    if (c !== null) {
      if (Number.isNaN(c) || c < 0 || c > 0.5) {
        addFinding(findings, {
          questionId, statementId, packId, subject,
          code: FINDING_CODES.ANOMALOUS_COEFFICIENT,
          severity: 'error',
          message: `Hệ số đoán mò \`${containerName}.c\` ngoài phạm vi [0, 0.5]: ${coefObj.c}`,
        });
      } else if (type === 'short' && c > 0.01) {
        addFinding(findings, {
          questionId, statementId, packId, subject,
          code: FINDING_CODES.ANOMALOUS_COEFFICIENT,
          severity: 'error',
          message: `Câu trả lời ngắn có \`${containerName}.c=${c}\` bất thường (chuẩn = 0)`,
        });
      }
    }
    if (p !== null && (Number.isNaN(p) || p < 0 || p > 1)) {
      addFinding(findings, {
        questionId, statementId, packId, subject,
        code: FINDING_CODES.ANOMALOUS_COEFFICIENT,
        severity: 'error',
        message: `Tỉ lệ đúng \`${containerName}.p\` ngoài phạm vi [0, 1]: ${coefObj.p}`,
      });
    }
    if (rPb !== null) {
      if (Number.isNaN(rPb) || rPb < -1 || rPb > 1) {
        addFinding(findings, {
          questionId, statementId, packId, subject,
          code: FINDING_CODES.ANOMALOUS_COEFFICIENT,
          severity: 'error',
          message: `Tương quan \`${containerName}.rPb\` ngoài phạm vi [-1, 1]: ${coefObj.rPb}`,
        });
      } else if (rPb < 0.15) {
        addFinding(findings, {
          questionId, statementId, packId, subject,
          code: FINDING_CODES.LOW_DISCRIMINATION_RPB,
          severity: 'critical',
          message: `Độ phân biệt thực nghiệm thấp bất thường (\`${containerName}.rPb=${rPb} < 0.15\`), nghi ngờ khóa hoặc đề tối nghĩa`,
        });
      }
    }
    if (sampleSize !== null && (Number.isNaN(sampleSize) || !Number.isInteger(sampleSize) || sampleSize < 0)) {
      addFinding(findings, {
        questionId, statementId, packId, subject,
        code: FINDING_CODES.ANOMALOUS_COEFFICIENT,
        severity: 'error',
        message: `Cỡ mẫu \`${containerName}.sampleSize\` không hợp lệ: ${coefObj.sampleSize}`,
      });
    } else if (!isPrior && source && ['provisional_group', 'calibrated', 'empirical'].includes(source) && (sampleSize === null || sampleSize < 15)) {
      addFinding(findings, {
        questionId, statementId, packId, subject,
        code: FINDING_CODES.ANOMALOUS_COEFFICIENT,
        severity: 'warning',
        message: `Gán nguồn hệ số "${source}" nhưng cỡ mẫu quá nhỏ (sampleSize=${sampleSize ?? 'thiếu'}, yêu cầu >= 15)`,
      });
    }

    // Gom nhóm để phát hiện hệ số lặp giống hệt nhau bất thường giữa nhiều câu/ý khác nhau
    if (!isPrior) {
      const sigParts = presentFields
        .map((k) => {
          const v = Number(coefObj[k]);
          return `${k}=${Number.isFinite(v) ? v.toFixed(4) : String(coefObj[k])}`;
        })
        .join(',');
      const bucketKey = `${subject}|${containerName}|${sigParts}`;
      let list = repeatBuckets.get(bucketKey);
      if (!list) {
        list = [];
        repeatBuckets.set(bucketKey, list);
      }
      list.push({ questionId, statementId, packId, subject, sigParts });
    }
  };

  for (const item of items) {
    const q = item.raw;
    if (q.empiricalIrt && typeof q.empiricalIrt === 'object') {
      inspectCoefObj({
        questionId: item.questionId,
        statementId: null,
        packId: item.packId,
        subject: item.subject,
        type: item.type,
        coefObj: q.empiricalIrt,
        containerName: 'empiricalIrt',
      });
      if (q.empiricalIrt.statements && typeof q.empiricalIrt.statements === 'object') {
        for (const [sid, sCoef] of Object.entries(q.empiricalIrt.statements)) {
          inspectCoefObj({
            questionId: item.questionId,
            statementId: sid.toLowerCase(),
            packId: item.packId,
            subject: item.subject,
            type: item.type,
            coefObj: sCoef,
            containerName: `empiricalIrt.statements.${sid}`,
          });
        }
      }
    }
    if (q.irt && typeof q.irt === 'object') {
      inspectCoefObj({
        questionId: item.questionId,
        statementId: null,
        packId: item.packId,
        subject: item.subject,
        type: item.type,
        coefObj: q.irt,
        containerName: 'irt',
      });
    }
    if (typeof q.difficultyScore === 'number' || typeof q.difficulty === 'number') {
      inspectCoefObj({
        questionId: item.questionId,
        statementId: null,
        packId: item.packId,
        subject: item.subject,
        type: item.type,
        coefObj: {
          ...(typeof q.difficultyScore === 'number' ? { difficultyScore: q.difficultyScore } : {}),
          ...(typeof q.difficulty === 'number' ? { difficulty: q.difficulty } : {}),
        },
        containerName: 'difficulty',
      });
    }
    for (const st of item.statements) {
      if (st.raw?.empiricalIrt && typeof st.raw.empiricalIrt === 'object') {
        inspectCoefObj({
          questionId: item.questionId,
          statementId: st.id,
          packId: item.packId,
          subject: item.subject,
          type: item.type,
          coefObj: st.raw.empiricalIrt,
          containerName: 'statement.empiricalIrt',
        });
      }
      if (st.raw?.irt && typeof st.raw.irt === 'object') {
        inspectCoefObj({
          questionId: item.questionId,
          statementId: st.id,
          packId: item.packId,
          subject: item.subject,
          type: item.type,
          coefObj: st.raw.irt,
          containerName: 'statement.irt',
        });
      }
    }
  }

  // Báo lỗi hệ số lặp giống hệt nhau >= coefRepeatThreshold câu/ý khác nhau
  for (const group of repeatBuckets.values()) {
    if (group.length < coefRepeatThreshold) continue;
    const sampleTargets = group.slice(0, 5).map((g) => (g.statementId ? `${g.questionId}#${g.statementId}` : g.questionId)).join(', ');
    for (const g of group) {
      addFinding(findings, {
        questionId: g.questionId,
        statementId: g.statementId,
        packId: g.packId,
        subject: g.subject,
        code: FINDING_CODES.REPEATED_ANOMALOUS_COEFFICIENTS,
        severity: 'warning',
        message: `Hệ số lặp giống hệt nhau bất thường (${g.sigParts}) trên ${group.length} mục (không tự hiệu chỉnh)`,
        evidence: `clusterSize=${group.length}; sample=[${sampleTargets}]`,
      });
    }
  }

  const bankNotices = [];
  if (explicitCoefItemCount === 0 && catalog?.levelSource === 'heuristic-v1') {
    bankNotices.push({
      code: 'HEURISTIC_LEVEL_PRIOR_ONLY',
      message: `Catalog đang dùng levelSource="heuristic-v1" và 0/${items.length} câu có tham số IRT thực nghiệm riêng; hệ thống runtime sẽ dùng bảng tham số cố định theo mức độ (không tự hiệu chỉnh).`,
    });
  }

  return { explicitCoefItemCount, bankNotices };
}

/**
 * Đối chiếu kết quả kiểm chéo Gemini JSONL theo từng câu (và từng ý Đúng/Sai).
 */
function auditCrossCheck(items, geminiData, { findings, minConfidence = 0.78 }) {
  const unitVerifications = new Map(); // targetKey -> { verified: boolean, reason: string, ticket?: Object }
  const matchedTicketKeys = new Set();

  const evaluateUnit = ({ item, statement = null, idx = 0 }) => {
    const qId = item.questionId;
    const sid = statement ? statement.id : null;
    const targetKey = sid ? `${qId}#${sid}` : qId;

    if (!geminiData || geminiData.loadedFiles === 0) {
      addFinding(findings, {
        questionId: qId,
        statementId: sid,
        packId: item.packId,
        subject: item.subject,
        code: FINDING_CODES.CROSS_CHECK_NOT_RUN,
        severity: 'warning',
        message: 'Chưa chạy kiểm chéo (chưa cung cấp tệp JSONL phiếu Gemini)',
      });
      unitVerifications.set(targetKey, { verified: false, reason: 'no_gemini_jsonl' });
      return;
    }

    const stmtTicket = sid ? geminiData.ticketsByStatement.get(targetKey) : null;
    const qTicket = geminiData.ticketsByQuestion.get(qId) || null;
    const ticket = stmtTicket || qTicket;

    if (!ticket) {
      addFinding(findings, {
        questionId: qId,
        statementId: sid,
        packId: item.packId,
        subject: item.subject,
        code: FINDING_CODES.CROSS_CHECK_NOT_RUN,
        severity: 'warning',
        message: 'Kiểm chéo chưa chạy cho mục này (không có phiếu trong JSONL Gemini)',
      });
      unitVerifications.set(targetKey, { verified: false, reason: 'missing_ticket' });
      return;
    }

    matchedTicketKeys.add(stmtTicket ? targetKey : qId);

    if (ticket.state !== 'completed') {
      addFinding(findings, {
        questionId: qId,
        statementId: sid,
        packId: item.packId,
        subject: item.subject,
        code: FINDING_CODES.CROSS_CHECK_NOT_RUN,
        severity: 'warning',
        message: `Phiếu Gemini chưa hoàn tất (${ticket.state}): ${ticket.errorMessage || 'thiếu dữ liệu phản hồi'}`,
        evidence: `${ticket.sourceFile}:${ticket.lineNumber}`,
      });
      unitVerifications.set(targetKey, { verified: false, reason: ticket.state, ticket });
      return;
    }

    // Rút dữ liệu cấp ý (nếu câu truefalse và dùng phiếu cấp câu)
    let unitVerdict = ticket.verdict;
    let unitAnswer = ticket.aiAnswer;
    let unitConf = ticket.confidence;
    let unitEvidence = ticket.evidence;

    if (sid && !stmtTicket) {
      if (ticket.statementMap && Object.prototype.hasOwnProperty.call(ticket.statementMap, sid)) {
        const sEntry = ticket.statementMap[sid];
        unitVerdict = sEntry.verdict ?? unitVerdict;
        unitAnswer = sEntry.answer !== undefined ? sEntry.answer : null;
        unitConf = sEntry.confidence ?? unitConf;
        unitEvidence = sEntry.evidence || unitEvidence;
      } else if (Array.isArray(ticket.aiAnswer) && idx < ticket.aiAnswer.length) {
        unitAnswer = ticket.aiAnswer[idx];
      } else {
        addFinding(findings, {
          questionId: qId,
          statementId: sid,
          packId: item.packId,
          subject: item.subject,
          code: FINDING_CODES.CROSS_CHECK_NOT_RUN,
          severity: 'warning',
          message: `Phiếu Gemini cấp câu không có kết quả kiểm chéo cho ý "${sid}"`,
          evidence: `${ticket.sourceFile}:${ticket.lineNumber}`,
        });
        unitVerifications.set(targetKey, { verified: false, reason: 'missing_statement_result', ticket });
        return;
      }
    }

    // So khớp đáp án Gemini với khóa ngân hàng
    let keyMatchesAi = null;
    if (unitAnswer !== null && unitAnswer !== undefined) {
      if (item.type === 'mcq' && item.normalizedKey !== null) {
        const aiIdx = parseMcqIndex(unitAnswer);
        if (aiIdx !== null) keyMatchesAi = (aiIdx === item.normalizedKey);
      } else if (item.type === 'truefalse' && statement && statement.answer !== null) {
        const aiBool = parseBoolFlexible(unitAnswer);
        if (aiBool !== null) keyMatchesAi = (aiBool === statement.answer);
      } else if (item.type === 'short' && Array.isArray(item.normalizedKey)) {
        const aiList = (Array.isArray(unitAnswer) ? unitAnswer : [unitAnswer]).map((x) => String(x ?? '').trim()).filter(Boolean);
        if (aiList.length) {
          keyMatchesAi = aiList.some((cand) => item.normalizedKey.some((k) => shortAnswersMatch(cand, k, item.raw?.tolerance)));
        }
      }
    }

    const isMismatch = unitVerdict === 'mismatch' || keyMatchesAi === false;
    const hasHighConf = unitConf !== null && unitConf >= minConfidence;
    const hasEvidence = typeof unitEvidence === 'string' && unitEvidence.trim().length >= 3;

    if (isMismatch) {
      const strongMismatch = unitConf === null || hasHighConf;
      addFinding(findings, {
        questionId: qId,
        statementId: sid,
        packId: item.packId,
        subject: item.subject,
        code: strongMismatch ? FINDING_CODES.GEMINI_KEY_MISMATCH : FINDING_CODES.CROSS_CHECK_LOW_CONFIDENCE,
        severity: strongMismatch ? 'critical' : 'warning',
        message: strongMismatch
          ? `Phiếu Gemini lệch khóa ngân hàng (aiAnswer=${JSON.stringify(unitAnswer)}, cf=${unitConf ?? 'n/a'})`
          : `Phiếu Gemini nghi lệch khóa nhưng độ tin cậy thấp (aiAnswer=${JSON.stringify(unitAnswer)}, cf=${unitConf} < ${minConfidence})`,
        evidence: unitEvidence ? unitEvidence.slice(0, 180) : `${ticket.sourceFile}:${ticket.lineNumber}`,
      });
      unitVerifications.set(targetKey, { verified: false, reason: 'mismatch', ticket });
      return;
    }

    if (unitVerdict === 'review' || unitVerdict === 'unverified') {
      addFinding(findings, {
        questionId: qId,
        statementId: sid,
        packId: item.packId,
        subject: item.subject,
        code: FINDING_CODES.CROSS_CHECK_LOW_CONFIDENCE,
        severity: 'warning',
        message: `Phiếu Gemini trả trạng thái "${unitVerdict}", chưa đủ điều kiện xác minh`,
        evidence: unitEvidence ? unitEvidence.slice(0, 180) : `${ticket.sourceFile}:${ticket.lineNumber}`,
      });
      unitVerifications.set(targetKey, { verified: false, reason: unitVerdict, ticket });
      return;
    }

    if (!hasHighConf) {
      addFinding(findings, {
        questionId: qId,
        statementId: sid,
        packId: item.packId,
        subject: item.subject,
        code: FINDING_CODES.CROSS_CHECK_LOW_CONFIDENCE,
        severity: 'warning',
        message: `Thiếu độ tin cậy đạt ngưỡng để xác minh (cf=${unitConf ?? 'thiếu'}, yêu cầu >= ${minConfidence})`,
        evidence: `${ticket.sourceFile}:${ticket.lineNumber}`,
      });
      unitVerifications.set(targetKey, { verified: false, reason: 'low_confidence', ticket });
      return;
    }

    if (!hasEvidence) {
      addFinding(findings, {
        questionId: qId,
        statementId: sid,
        packId: item.packId,
        subject: item.subject,
        code: FINDING_CODES.CROSS_CHECK_LOW_CONFIDENCE,
        severity: 'warning',
        message: 'Phiếu Gemini thiếu bằng chứng/dấu vết giải trình (`evidence`/`microTrace`/`explanation`) nên không cấp trạng thái đã xác minh',
        evidence: `${ticket.sourceFile}:${ticket.lineNumber}`,
      });
      unitVerifications.set(targetKey, { verified: false, reason: 'missing_evidence', ticket });
      return;
    }

    if (keyMatchesAi === true || unitVerdict === 'verified') {
      unitVerifications.set(targetKey, { verified: true, reason: 'evidenced_match', ticket });
    } else {
      addFinding(findings, {
        questionId: qId,
        statementId: sid,
        packId: item.packId,
        subject: item.subject,
        code: FINDING_CODES.CROSS_CHECK_NOT_RUN,
        severity: 'warning',
        message: 'Phiếu Gemini không đủ dữ liệu đối chiếu khóa (`aiAnswer`/`verdict`)',
        evidence: `${ticket.sourceFile}:${ticket.lineNumber}`,
      });
      unitVerifications.set(targetKey, { verified: false, reason: 'insufficient_ticket_fields', ticket });
    }
  };

  for (const item of items) {
    if (item.type === 'truefalse' && item.statements.length > 0) {
      item.statements.forEach((st, idx) => evaluateUnit({ item, statement: st, idx }));
    } else {
      evaluateUnit({ item, statement: null, idx: 0 });
    }
  }

  // Tìm phiếu thừa không khớp câu nào trong phạm vi ngân hàng đã nạp
  const orphanTickets = [];
  if (geminiData) {
    for (const [k, t] of geminiData.ticketsByQuestion.entries()) {
      if (!matchedTicketKeys.has(k)) {
        orphanTickets.push({ key: k, file: t.sourceFile, line: t.lineNumber });
      }
    }
    for (const [k, t] of geminiData.ticketsByStatement.entries()) {
      if (!matchedTicketKeys.has(k)) {
        orphanTickets.push({ key: k, file: t.sourceFile, line: t.lineNumber });
      }
    }
  }

  return { unitVerifications, orphanTickets };
}

/* ==========================================================================
   6. Phân loại 4 trạng thái theo từng ID / ý
   ========================================================================== */

const EXCLUDE_CODES = new Set([
  FINDING_CODES.KEY_OUT_OF_RANGE,
  FINDING_CODES.KEY_SOLUTION_CONTRADICTION,
  FINDING_CODES.MISSING_IMAGE,
  FINDING_CODES.DUPLICATE_CONFLICTING_KEY,
  FINDING_CODES.LOW_DISCRIMINATION_RPB,
  FINDING_CODES.GEMINI_KEY_MISMATCH,
]);

const NEEDS_FIX_CODES = new Set([
  FINDING_CODES.KEY_SOLUTION_ERRATA_NOTE,
  FINDING_CODES.AMBIGUOUS_MULTI_KEY,
  FINDING_CODES.DUPLICATE_ID,
  FINDING_CODES.DUPLICATE_OPTION,
  FINDING_CODES.DUPLICATE_STATEMENT,
  FINDING_CODES.ANOMALOUS_COEFFICIENT,
  FINDING_CODES.SCHEMA_MISMATCH,
]);

function classifyStatus(unitFindings, verification) {
  const hasExclude = unitFindings.some((f) => EXCLUDE_CODES.has(f.code) || f.severity === 'critical');
  if (hasExclude) {
    return {
      status: STATUS.EXCLUDE_FROM_EVAL,
      statusVi: STATUS_LABELS_VI[STATUS.EXCLUDE_FROM_EVAL],
      excludeFromEval: true,
      fixRequired: true,
    };
  }

  const hasNeedsFix = unitFindings.some(
    (f) => NEEDS_FIX_CODES.has(f.code) || (f.code === FINDING_CODES.DUPLICATE_CONTENT && f.severity === 'error')
  );
  if (hasNeedsFix) {
    return {
      status: STATUS.NEEDS_FIX,
      statusVi: STATUS_LABELS_VI[STATUS.NEEDS_FIX],
      excludeFromEval: false,
      fixRequired: true,
    };
  }

  const hasAnyWarning = unitFindings.length > 0;
  if (!hasAnyWarning && verification?.verified === true) {
    return {
      status: STATUS.VERIFIED,
      statusVi: STATUS_LABELS_VI[STATUS.VERIFIED],
      excludeFromEval: false,
      fixRequired: false,
    };
  }

  return {
    status: STATUS.PENDING_REVIEW,
    statusVi: STATUS_LABELS_VI[STATUS.PENDING_REVIEW],
    excludeFromEval: false,
    fixRequired: false,
  };
}

/* ==========================================================================
   7. Hàm điều phối chính `auditBank`
   ========================================================================== */

export function auditBank({
  rootDir = DEFAULT_ROOT,
  bankDir = null,
  catalogPath = null,
  taxonomyPath = null,
  subjects = DEFAULT_SUBJECTS,
  geminiJsonl = [],
  minConfidence = 0.78,
  dupThreshold = 0.86,
  coefRepeatThreshold = 3,
} = {}) {
  const bank = loadBank({ rootDir, bankDir, catalogPath, taxonomyPath, subjects });
  const geminiPaths = (Array.isArray(geminiJsonl) ? geminiJsonl : [geminiJsonl]).filter(Boolean);
  const geminiData = geminiPaths.length ? parseGeminiJsonl(geminiPaths) : null;

  const existsCaseSensitive = createCaseSensitiveChecker(bank.rootDir);
  const findings = [];

  const items = [];
  for (const entry of bank.questions) {
    const inspected = auditSingleQuestion(entry, {
      findings,
      rootDir: bank.rootDir,
      existsCaseSensitive,
    });
    if (inspected) items.push(inspected);
  }

  auditDuplicates(items, { findings, dupThreshold });
  const coefMeta = auditCoefficients(items, {
    findings,
    catalog: bank.catalog,
    coefRepeatThreshold,
  });
  const { unitVerifications, orphanTickets } = auditCrossCheck(items, geminiData, {
    findings,
    minConfidence,
  });

  // Gom findings theo câu và theo từng ý để phân trạng thái chính xác theo ID/ý
  const findingsByQuestion = new Map();
  const findingsByTarget = new Map();
  for (const f of findings) {
    if (!findingsByQuestion.has(f.questionId)) findingsByQuestion.set(f.questionId, []);
    findingsByQuestion.get(f.questionId).push(f);
    if (!findingsByTarget.has(f.target)) findingsByTarget.set(f.target, []);
    findingsByTarget.get(f.target).push(f);
  }

  const units = [];
  const statusCounts = {
    [STATUS.VERIFIED]: 0,
    [STATUS.NEEDS_FIX]: 0,
    [STATUS.PENDING_REVIEW]: 0,
    [STATUS.EXCLUDE_FROM_EVAL]: 0,
  };
  const subjectStats = {};

  for (const item of items) {
    const sBucket = (subjectStats[item.subject] ||= {
      questions: 0,
      units: 0,
      byStatus: {
        [STATUS.VERIFIED]: 0,
        [STATUS.NEEDS_FIX]: 0,
        [STATUS.PENDING_REVIEW]: 0,
        [STATUS.EXCLUDE_FROM_EVAL]: 0,
      },
    });
    sBucket.questions += 1;

    const qLevelFindings = (findingsByTarget.get(item.questionId) || []);

    if (item.type === 'truefalse' && item.statements.length > 0) {
      for (const st of item.statements) {
        const target = `${item.questionId}#${st.id}`;
        const stFindings = [...qLevelFindings, ...(findingsByTarget.get(target) || [])];
        const ver = unitVerifications.get(target);
        const cls = classifyStatus(stFindings, ver);
        statusCounts[cls.status] += 1;
        sBucket.units += 1;
        sBucket.byStatus[cls.status] += 1;
        units.push({
          target,
          questionId: item.questionId,
          statementId: st.id,
          packId: item.packId,
          subject: item.subject,
          type: item.type,
          ...cls,
          findingCodes: [...new Set(stFindings.map((f) => f.code))],
          findings: stFindings,
        });
      }
    } else {
      const target = item.questionId;
      const ver = unitVerifications.get(target);
      const cls = classifyStatus(qLevelFindings, ver);
      statusCounts[cls.status] += 1;
      sBucket.units += 1;
      sBucket.byStatus[cls.status] += 1;
      units.push({
        target,
        questionId: item.questionId,
        statementId: null,
        packId: item.packId,
        subject: item.subject,
        type: item.type,
        ...cls,
        findingCodes: [...new Set(qLevelFindings.map((f) => f.code))],
        findings: qLevelFindings,
      });
    }
  }

  const findingCountsByCode = {};
  for (const f of findings) {
    findingCountsByCode[f.code] = (findingCountsByCode[f.code] || 0) + 1;
  }

  return {
    meta: {
      tool: 'ontap-audit-bank-a00',
      readOnly: true,
      noAutoFix: true,
      noCoefficientCalibration: true,
      generatedAt: new Date().toISOString(),
      rootDir: bank.rootDir,
      bankDir: bank.bankDir,
      subjects: bank.allowedSubjects,
      geminiFiles: geminiPaths,
      minConfidence,
      dupThreshold,
      coefRepeatThreshold,
    },
    summary: {
      packsScanned: bank.packs.length,
      questionsScanned: items.length,
      unitsEvaluated: units.length,
      totalFindings: findings.length,
      byStatus: statusCounts,
      byStatusVi: {
        [STATUS_LABELS_VI.verified]: statusCounts.verified,
        [STATUS_LABELS_VI.needs_fix]: statusCounts.needs_fix,
        [STATUS_LABELS_VI.pending_review]: statusCounts.pending_review,
        [STATUS_LABELS_VI.exclude_from_eval]: statusCounts.exclude_from_eval,
      },
      byFindingCode: findingCountsByCode,
      bySubject: subjectStats,
      explicitCoefItems: coefMeta.explicitCoefItemCount,
      loadErrors: bank.loadErrors,
      jsonlParseErrors: geminiData ? geminiData.parseErrors : [],
      orphanTickets,
      bankNotices: coefMeta.bankNotices,
    },
    units,
    findings,
  };
}

/* ==========================================================================
   8. Định dạng xuất báo cáo (text / markdown / json)
   ========================================================================== */

export function formatReportText(report, { onlyIssues = false, maxRows = 120 } = {}) {
  const s = report.summary;
  const lines = [
    '=== OT-QA BÁO CÁO KIỂM ĐỊNH NGÂN HÀNG (TOÁN · VẬT LÍ · TIN HỌC) ===',
    `Thư mục ngân hàng : ${report.meta.bankDir}`,
    `Môn kiểm định     : ${report.meta.subjects.join(', ')}`,
    `Phiếu Gemini JSONL: ${report.meta.geminiFiles.length ? report.meta.geminiFiles.join(', ') : '(chưa cung cấp)'}`,
    `Quy mô            : ${s.packsScanned} gói | ${s.questionsScanned} câu | ${s.unitsEvaluated} đơn vị (ID/ý) | ${s.totalFindings} phát hiện`,
    `Trạng thái        : đã xác minh=${s.byStatus.verified} | cần sửa=${s.byStatus.needs_fix} | chờ duyệt=${s.byStatus.pending_review} | tạm loại đánh giá=${s.byStatus.exclude_from_eval}`,
  ];

  const codeEntries = Object.entries(s.byFindingCode).sort((a, b) => b[1] - a[1]);
  if (codeEntries.length) {
    lines.push('Theo mã lỗi       : ' + codeEntries.map(([k, v]) => `${k}=${v}`).join(' | '));
  }
  for (const notice of s.bankNotices || []) {
    lines.push(`[Ghi chú ngân hàng] ${notice.code}: ${notice.message}`);
  }
  if (s.loadErrors.length) {
    lines.push(`[Lỗi nạp JSON ngân hàng] ${s.loadErrors.length} tệp`);
  }
  if (s.jsonlParseErrors.length) {
    lines.push(`[Lỗi cú pháp JSONL Gemini] ${s.jsonlParseErrors.length} dòng`);
  }
  if (s.orphanTickets.length) {
    lines.push(`[Phiếu Gemini ngoài phạm vi] ${s.orphanTickets.length} phiếu`);
  }

  const rows = onlyIssues
    ? report.units.filter((u) => u.status !== STATUS.VERIFIED)
    : report.units;

  lines.push('');
  lines.push(`--- CHI TIẾT THEO ID/Ý (${Math.min(rows.length, maxRows)}/${rows.length} dòng) ---`);
  for (const u of rows.slice(0, maxRows)) {
    const codes = u.findingCodes.length ? u.findingCodes.join(',') : 'OK';
    const firstMsg = u.findings.length ? u.findings[0].message : 'Đạt kiểm định & có bằng chứng kiểm chéo';
    lines.push(`[${u.statusVi.toUpperCase()}] ${u.target} (${u.packId}) | ${codes} | ${firstMsg}`);
  }
  if (rows.length > maxRows) {
    lines.push(`... còn ${rows.length - maxRows} dòng khác (dùng --format json --out <file> để xem toàn bộ).`);
  }
  return lines.join('\n');
}

export function formatReportMarkdown(report, { onlyIssues = true, maxRows = 200 } = {}) {
  const s = report.summary;
  const rows = onlyIssues
    ? report.units.filter((u) => u.status !== STATUS.VERIFIED)
    : report.units;
  const lines = [
    '# Báo cáo kiểm định ngân hàng OT-QA (Toán · Vật lí · Tin học)',
    '',
    `- **Quy mô**: ${s.packsScanned} gói, ${s.questionsScanned} câu, ${s.unitsEvaluated} đơn vị (ID/ý).`,
    `- **Trạng thái**: đã xác minh \`${s.byStatus.verified}\` | cần sửa \`${s.byStatus.needs_fix}\` | chờ duyệt \`${s.byStatus.pending_review}\` | tạm loại đánh giá \`${s.byStatus.exclude_from_eval}\`.`,
    `- **Phiếu Gemini JSONL**: ${report.meta.geminiFiles.length ? report.meta.geminiFiles.join(', ') : '_Chưa chạy_'}.`,
    '',
    '| ID / Ý | Gói | Trạng thái | Mã phát hiện | Tóm tắt |',
    '| :--- | :--- | :--- | :--- | :--- |',
  ];
  for (const u of rows.slice(0, maxRows)) {
    const msg = (u.findings[0]?.message || 'Đạt kiểm định').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    lines.push(`| \`${u.target}\` | \`${u.packId}\` | ${u.statusVi} | \`${u.findingCodes.join(', ') || 'OK'}\` | ${msg} |`);
  }
  return lines.join('\n');
}

/* ==========================================================================
   9. Built-in Self-Test với fixture giả (không đụng ngân hàng thật)
   ========================================================================== */

export function runBuiltInSelfTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ontap-otqa-selftest-'));
  try {
    const bankDir = path.join(tmpDir, 'data', 'bank');
    const imgDir = path.join(tmpDir, 'assets', 'images', 'demo');
    fs.mkdirSync(path.join(bankDir, 'toan'), { recursive: true });
    fs.mkdirSync(path.join(bankDir, 'vatly'), { recursive: true });
    fs.mkdirSync(path.join(bankDir, 'tinhoc'), { recursive: true });
    fs.mkdirSync(imgDir, { recursive: true });
    fs.writeFileSync(path.join(imgDir, 'ok.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const toanPack = {
      packId: 'TOAN-HSDH-NB',
      subject: 'toan',
      topic: 'HSDH',
      level: 'NB',
      questions: [
        {
          id: 'TOAN-HSDH-NB-000001',
          part: 1,
          type: 'mcq',
          question: 'Đạo hàm của hàm số $y = x^2$ là gì?',
          image: 'assets/images/demo/ok.png',
          options: [{ text: '$2x$' }, { text: '$x$' }, { text: '$x^2$' }, { text: '$2$' }],
          answer: 0,
          explanation: 'Áp dụng công thức đạo hàm: $y\' = 2x$. Chọn A.',
        },
        {
          id: 'TOAN-HSDH-NB-000002',
          part: 1,
          type: 'mcq',
          question: 'Giá trị của $2 + 3$ bằng bao nhiêu?',
          options: [{ text: '4' }, { text: '5' }, { text: '6' }, { text: '7' }],
          answer: 5,
          explanation: 'Ta có $2 + 3 = 5$. Chọn B.',
        },
        {
          id: 'TOAN-HSDH-NB-000003',
          part: 1,
          type: 'mcq',
          question: 'Giá trị lớn nhất của $f(x) = -x^2 + 4$ trên $\\mathbb{R}$ là?',
          options: [{ text: '2' }, { text: '4' }, { text: '0' }, { text: '-4' }],
          answer: 0,
          explanation: 'Vì $-x^2 \\le 0$ nên $f(x) \\le 4$. Chọn B.',
        },
        {
          id: 'TOAN-HSDH-NB-000004',
          part: 3,
          type: 'short',
          question: 'Giải phương trình $2x = 10$, tìm $x$.',
          answer: ['5', '9'],
          explanation: 'Ta có $x = 5$ (lưu ý cả hai kết quả 5 và 9 đều được ghi nhận).',
        },
      ],
    };

    const vatlyPack = {
      packId: 'VATLY-NHIET-VD',
      subject: 'vatly',
      topic: 'NHIET',
      level: 'VD',
      questions: [
        {
          id: 'VATLY-NHIET-VD-000001',
          part: 1,
          type: 'mcq',
          question: 'Quan sát đồ thị hình bên, nhiệt độ nóng chảy của chất là bao nhiêu?',
          options: [{ text: '$0^\\circ$C' }, { text: '$10^\\circ$C' }, { text: '$20^\\circ$C' }, { text: '$30^\\circ$C' }],
          answer: 0,
          explanation: 'Đoạn nằm ngang ở $0^\\circ$C. Chọn A.',
        },
        {
          id: 'VATLY-NHIET-VD-000002',
          part: 2,
          type: 'truefalse',
          question: 'Xét quá trình truyền nhiệt giữa hai vật A và B.',
          statements: [
            { id: 'a', text: 'Nhiệt tự truyền từ vật nóng sang vật lạnh.', answer: true },
            { id: 'b', text: 'Nhiệt tự truyền từ vật lạnh sang vật nóng.', answer: true },
            { id: 'c', text: 'Hai vật cân bằng nhiệt có cùng nhiệt độ.', answer: true },
            { id: 'd', text: 'Đơn vị nhiệt lượng trong hệ SI là Jun.', answer: true },
          ],
          explanation: 'a) Đúng.\nb) Sai. Nhiệt không tự truyền từ lạnh sang nóng. Mệnh đề b) Sai.\nc) Đúng.\nd) Đúng.',
        },
        {
          id: 'VATLY-NHIET-VD-000003',
          part: 1,
          type: 'mcq',
          question: 'Nhiệt lượng cần thiết để đun nóng nước tỉ lệ với đại lượng nào?',
          image: 'assets/images/demo/missing-file.png',
          options: [{ text: 'Khối lượng' }, { text: 'Màu sắc' }, { text: 'Áp suất khí quyển' }, { text: 'Hình dạng bình' }],
          answer: 0,
          explanation: 'Theo $Q = mc\\Delta t$. Chọn A.',
        },
      ],
    };

    const tinhocPack = {
      packId: 'TINHOC-CSDL-TH',
      subject: 'tinhoc',
      topic: 'CSDL',
      level: 'TH',
      questions: [
        {
          id: 'TINHOC-CSDL-TH-000001',
          part: 1,
          type: 'mcq',
          question: 'Khóa chính trong bảng cơ sở dữ liệu quan hệ có tác dụng gì?',
          options: [{ text: 'Định danh duy nhất mỗi bản ghi.' }, { text: 'Tăng tốc độ mạng.' }, { text: 'Xóa toàn bộ bảng.' }, { text: 'Mã hóa màn hình.' }],
          answer: 0,
          explanation: 'Khóa chính dùng để định danh duy nhất mỗi bản ghi. Chọn A.',
          empiricalIrt: { a: 1.42, b: 0.37, c: 0.25, p: 0.61, rPb: 0.33, sampleSize: 30, source: 'provisional_group' },
        },
        {
          id: 'TINHOC-CSDL-TH-000002',
          part: 1,
          type: 'mcq',
          question: 'Khóa chính trong bảng cơ sở dữ liệu quan hệ có tác dụng gì?',
          options: [{ text: 'Định danh duy nhất mỗi bản ghi.' }, { text: 'Tăng tốc độ mạng.' }, { text: 'Xóa toàn bộ bảng.' }, { text: 'Mã hóa màn hình.' }],
          answer: 0,
          explanation: 'Khóa chính định danh duy nhất mỗi bản ghi. Chọn A.',
          empiricalIrt: { a: 1.42, b: 0.37, c: 0.25, p: 0.61, rPb: 0.33, sampleSize: 30, source: 'provisional_group' },
        },
        {
          id: 'TINHOC-CSDL-TH-000003',
          part: 1,
          type: 'mcq',
          question: 'Lệnh SELECT * FROM HOCSINH dùng để làm gì trong SQL?',
          options: [{ text: 'Chọn toàn bộ cột của bảng HOCSINH.' }, { text: 'Xóa bảng HOCSINH.' }, { text: 'Tạo bảng mới.' }, { text: 'Đóng kết nối mạng.' }],
          answer: 0,
          explanation: 'Ký tự * lấy tất cả cột. Chọn A.',
          empiricalIrt: { a: 1.42, b: 0.37, c: 0.25, p: 0.61, rPb: 0.33, sampleSize: 30, source: 'provisional_group' },
        },
      ],
    };

    fs.writeFileSync(path.join(bankDir, 'toan', 'HSDH-NB.json'), JSON.stringify(toanPack));
    fs.writeFileSync(path.join(bankDir, 'vatly', 'NHIET-VD.json'), JSON.stringify(vatlyPack));
    fs.writeFileSync(path.join(bankDir, 'tinhoc', 'CSDL-TH.json'), JSON.stringify(tinhocPack));

    // Tạo JSONL phiếu Gemini trộn cả dạng phẳng, dạng Batch Output và dạng Request chưa chạy
    const geminiPath = path.join(tmpDir, 'gemini-tickets.jsonl');
    const jsonlLines = [
      JSON.stringify({
        key: 'TOAN-HSDH-NB-000001',
        response: {
          candidates: [{
            content: {
              parts: [{ text: JSON.stringify({ ans: 0, cf: 0.96, tr: 'd/dx(x^2)=2x -> A', verdict: 'verified' }) }],
            },
          }],
        },
      }),
      JSON.stringify({
        id: 'VATLY-NHIET-VD-000002',
        statements: {
          a: { answer: true, confidence: 0.95, evidence: 'Nguyên lí II nhiệt động lực học' },
          b: { answer: false, confidence: 0.95, evidence: 'Nhiệt không tự truyền từ lạnh sang nóng' },
          c: { answer: true, confidence: 0.60, evidence: 'Độ tin cậy thấp cố ý' },
        },
      }),
      // d cố ý bỏ trống -> CROSS_CHECK_NOT_RUN
      JSON.stringify({
        key: 'TINHOC-CSDL-TH-000003',
        request: { contents: [{ role: 'user', parts: [{ text: 'Chưa chạy batch' }] }] },
      }),
    ];
    fs.writeFileSync(geminiPath, jsonlLines.join('\n') + '\n', 'utf8');

    // Chạy kiểm định KHÔNG có JSONL -> không câu nào được phép mang trạng thái `verified`
    const repNoGemini = auditBank({ rootDir: tmpDir, bankDir });
    if (repNoGemini.summary.byStatus.verified !== 0) {
      throw new Error(`Self-test lỗi: không có JSONL nhưng verified=${repNoGemini.summary.byStatus.verified}`);
    }

    // Chạy kiểm định CÓ JSONL
    const rep = auditBank({ rootDir: tmpDir, bankDir, geminiJsonl: [geminiPath] });
    const byTarget = new Map(rep.units.map((u) => [u.target, u]));

    const checks = [
      ['TOAN-HSDH-NB-000001', STATUS.VERIFIED, null],
      ['TOAN-HSDH-NB-000002', STATUS.EXCLUDE_FROM_EVAL, FINDING_CODES.KEY_OUT_OF_RANGE],
      ['TOAN-HSDH-NB-000003', STATUS.EXCLUDE_FROM_EVAL, FINDING_CODES.KEY_SOLUTION_CONTRADICTION],
      ['TOAN-HSDH-NB-000004', STATUS.NEEDS_FIX, FINDING_CODES.AMBIGUOUS_MULTI_KEY],
      ['VATLY-NHIET-VD-000001', STATUS.EXCLUDE_FROM_EVAL, FINDING_CODES.MISSING_IMAGE],
      ['VATLY-NHIET-VD-000002#a', STATUS.VERIFIED, null],
      ['VATLY-NHIET-VD-000002#b', STATUS.EXCLUDE_FROM_EVAL, FINDING_CODES.KEY_SOLUTION_CONTRADICTION],
      ['VATLY-NHIET-VD-000002#c', STATUS.PENDING_REVIEW, FINDING_CODES.CROSS_CHECK_LOW_CONFIDENCE],
      ['VATLY-NHIET-VD-000002#d', STATUS.PENDING_REVIEW, FINDING_CODES.CROSS_CHECK_NOT_RUN],
      ['VATLY-NHIET-VD-000003', STATUS.EXCLUDE_FROM_EVAL, FINDING_CODES.MISSING_IMAGE],
      ['TINHOC-CSDL-TH-000002', STATUS.NEEDS_FIX, FINDING_CODES.DUPLICATE_CONTENT],
      ['TINHOC-CSDL-TH-000003', STATUS.PENDING_REVIEW, FINDING_CODES.REPEATED_ANOMALOUS_COEFFICIENTS],
    ];

    for (const [target, expectedStatus, expectedCode] of checks) {
      const u = byTarget.get(target);
      if (!u) throw new Error(`Self-test thiếu đơn vị ${target}`);
      if (u.status !== expectedStatus) {
        throw new Error(`Self-test ${target}: kỳ vọng "${expectedStatus}", thực tế "${u.status}" (codes=${u.findingCodes.join(',')})`);
      }
      if (expectedCode && !u.findingCodes.includes(expectedCode)) {
        throw new Error(`Self-test ${target}: thiếu mã lỗi ${expectedCode} (thực tế: ${u.findingCodes.join(',')})`);
      }
    }

    return { ok: true, checkedUnits: checks.length, summary: rep.summary };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/* ==========================================================================
   10. CLI Parser & Entrypoint
   ========================================================================== */

function printUsage() {
  console.log([
    'OT-QA — Công cụ CLI kiểm định ngân hàng Toán, Vật lí, Tin học (read-only)',
    '',
    'Cách dùng:',
    '  node scripts/audit-bank-a00.mjs [tùy chọn]',
    '',
    'Tùy chọn:',
    '  --bank-dir <path>              Thư mục hoặc tệp JSON ngân hàng (mặc định: data/bank)',
    '  --catalog <path>               Tệp catalog.json (mặc định: data/catalog.json)',
    '  --taxonomy <path>              Tệp taxonomy.json (mặc định: data/taxonomy.json)',
    '  --root <path>                  Thư mục gốc repo để kiểm ảnh/GeoGebra (mặc định: gốc repo)',
    '  --subjects <list>              Danh sách môn, phân tách dấu phẩy (mặc định: toan,vatly,tinhoc)',
    '  --gemini-jsonl <path>          Tệp JSONL phiếu kiểm chéo Gemini (có thể truyền nhiều lần)',
    '  --min-confidence <0..1>        Ngưỡng độ tin cậy tối thiểu để xác minh (mặc định: 0.78)',
    '  --dup-threshold <0..1>         Ngưỡng gần trùng nội dung (mặc định: 0.86)',
    '  --coef-repeat-threshold <n>    Số mục lặp hệ số giống hệt nhau gây cảnh báo (mặc định: 3)',
    '  --format <text|markdown|json>  Định dạng báo cáo (mặc định: text)',
    '  --out <path>                   Ghi báo cáo ra tệp ngoài vùng nguồn được bảo vệ',
    '  --only-issues                  Chỉ in các ID/ý chưa ở trạng thái đã xác minh',
    '  --max-rows <n>                 Số dòng chi tiết tối đa khi in text/markdown (mặc định: 120)',
    '  --strict                       Trả mã thoát 1 nếu có mục tạm loại đánh giá hoặc cần sửa',
    '  --self-test                    Chạy kiểm thử tự động trên fixture giả trong thư mục tạm',
    '  -h, --help                     Hiển thị hướng dẫn này',
  ].join('\n'));
}

export function parseCliArgs(argv) {
  const opts = {
    rootDir: DEFAULT_ROOT,
    bankDir: null,
    catalogPath: null,
    taxonomyPath: null,
    subjects: [...DEFAULT_SUBJECTS],
    geminiJsonl: [],
    minConfidence: 0.78,
    dupThreshold: 0.86,
    coefRepeatThreshold: 3,
    format: 'text',
    out: null,
    onlyIssues: false,
    maxRows: 120,
    strict: false,
    selfTest: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const nextVal = () => {
      if (i + 1 >= argv.length) throw new Error(`Thiếu giá trị cho tùy chọn ${arg}`);
      i += 1;
      return argv[i];
    };

    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '--self-test') opts.selfTest = true;
    else if (arg === '--only-issues') opts.onlyIssues = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--root') opts.rootDir = nextVal();
    else if (arg === '--bank-dir') opts.bankDir = nextVal();
    else if (arg === '--catalog') opts.catalogPath = nextVal();
    else if (arg === '--taxonomy') opts.taxonomyPath = nextVal();
    else if (arg === '--subjects') opts.subjects = nextVal().split(',').map((s) => s.trim()).filter(Boolean);
    else if (arg === '--gemini-jsonl') opts.geminiJsonl.push(...nextVal().split(',').map((s) => s.trim()).filter(Boolean));
    else if (arg === '--min-confidence') opts.minConfidence = Number(nextVal());
    else if (arg === '--dup-threshold') opts.dupThreshold = Number(nextVal());
    else if (arg === '--coef-repeat-threshold') opts.coefRepeatThreshold = Math.max(2, Math.floor(Number(nextVal())));
    else if (arg === '--format') opts.format = nextVal().toLowerCase();
    else if (arg === '--out') opts.out = nextVal();
    else if (arg === '--max-rows') opts.maxRows = Math.max(1, Math.floor(Number(nextVal())));
    else throw new Error(`Tùy chọn không hỗ trợ: ${arg}`);
  }

  if (!['text', 'markdown', 'json'].includes(opts.format)) {
    throw new Error(`Định dạng --format không hợp lệ: "${opts.format}" (chọn text|markdown|json)`);
  }
  if (!Number.isFinite(opts.minConfidence) || opts.minConfidence <= 0 || opts.minConfidence > 1) {
    throw new Error('--min-confidence phải nằm trong khoảng (0, 1]');
  }
  if (!Number.isFinite(opts.dupThreshold) || opts.dupThreshold <= 0 || opts.dupThreshold > 1) {
    throw new Error('--dup-threshold phải nằm trong khoảng (0, 1]');
  }
  if (!Number.isFinite(opts.coefRepeatThreshold) || opts.coefRepeatThreshold < 2) {
    throw new Error('--coef-repeat-threshold phải là số nguyên >= 2');
  }
  if (!Number.isFinite(opts.maxRows) || opts.maxRows < 1) {
    throw new Error('--max-rows phải là số nguyên >= 1');
  }
  return opts;
}

function main() {
  let opts;
  try {
    opts = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[OT-QA Lỗi tham số] ${err.message}`);
    process.exitCode = 2;
    return;
  }

  if (opts.help) {
    printUsage();
    return;
  }

  if (opts.selfTest) {
    const res = runBuiltInSelfTest();
    console.log(`[OT-QA Self-Test] ĐẠT (${res.checkedUnits} ca kiểm định fixture giả).`);
    console.log(JSON.stringify(res.summary.byStatusVi));
    return;
  }

  const report = auditBank({
    rootDir: opts.rootDir,
    bankDir: opts.bankDir,
    catalogPath: opts.catalogPath,
    taxonomyPath: opts.taxonomyPath,
    subjects: opts.subjects,
    geminiJsonl: opts.geminiJsonl,
    minConfidence: opts.minConfidence,
    dupThreshold: opts.dupThreshold,
    coefRepeatThreshold: opts.coefRepeatThreshold,
  });

  let outputText;
  if (opts.format === 'json') {
    const payload = opts.onlyIssues
      ? { ...report, units: report.units.filter((u) => u.status !== STATUS.VERIFIED) }
      : report;
    outputText = JSON.stringify(payload, null, 2);
  } else if (opts.format === 'markdown') {
    outputText = formatReportMarkdown(report, { onlyIssues: opts.onlyIssues, maxRows: opts.maxRows });
  } else {
    outputText = formatReportText(report, { onlyIssues: opts.onlyIssues, maxRows: opts.maxRows });
  }

  if (opts.out) {
    const safeOut = assertSafeOutputPath(opts.out, opts.rootDir);
    fs.mkdirSync(path.dirname(safeOut), { recursive: true });
    fs.writeFileSync(safeOut, outputText + '\n', 'utf8');
    console.log(`[OT-QA] Đã xuất báo cáo (${opts.format}) tới: ${safeOut}`);
  } else {
    console.log(outputText);
  }

  if (opts.strict && (report.summary.byStatus.exclude_from_eval > 0 || report.summary.byStatus.needs_fix > 0)) {
    process.exitCode = 1;
  }
}

const isEntrypoint = (() => {
  if (!process.argv[1]) return false;
  const a = path.resolve(process.argv[1]);
  const b = path.resolve(__filename);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
})();

if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(`[OT-QA Lỗi thực thi] ${err.message}`);
    process.exitCode = 1;
  }
}
