#!/usr/bin/env node
/**
 * scripts/qa-check.mjs — Bộ kiểm thử tự động toàn diện (Static + Data + Functional Regression)
 * Chạy trên Node.js >= 22 (0 phụ thuộc npm ngoài) cho cả môi trường local & GitHub Actions CI.
 * Dev by Thkc
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');

/* ==========================================================================
   1. Môi trường giả lập tối thiểu cho ES Modules phía trình duyệt & Firebase CDN
   ========================================================================== */
const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(String(k)) ? lsStore.get(String(k)) : null),
  setItem: (k, v) => { lsStore.set(String(k), String(v)); },
  removeItem: (k) => { lsStore.delete(String(k)); },
  clear: () => { lsStore.clear(); },
  get length() { return lsStore.size; },
  key: (i) => Array.from(lsStore.keys())[i] ?? null,
};

globalThis.window = {
  location: {
    href: 'https://onluyendevbythkc.click/',
    origin: 'https://onluyendevbythkc.click',
    hostname: 'onluyendevbythkc.click',
  },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
  localStorage: globalThis.localStorage,
};

if (typeof globalThis.CustomEvent === 'undefined') {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(name, opts = {}) {
      super(name);
      this.detail = opts.detail;
    }
  };
}

if (typeof globalThis.navigator === 'undefined') {
  globalThis.navigator = { onLine: true };
}

const FIREBASE_MOCKS = {
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-app.js': `
    export function initializeApp(cfg) { return { name: '[DEFAULT]', options: cfg }; }
  `,
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-auth.js': `
    export const browserLocalPersistence = 'LOCAL';
    export function getAuth() { return { currentUser: null, languageCode: 'vi' }; }
    export function setPersistence() { return Promise.resolve(); }
    export function signInWithEmailAndPassword() { return Promise.resolve({}); }
    export function createUserWithEmailAndPassword() { return Promise.resolve({}); }
    export function sendPasswordResetEmail() { return Promise.resolve(); }
    export class GoogleAuthProvider { setCustomParameters() {} }
    export function signInWithPopup() { return Promise.resolve({}); }
    export function signInWithRedirect() { return Promise.resolve(); }
    export function getRedirectResult() { return Promise.resolve(null); }
    export function signOut() { return Promise.resolve(); }
    export function onAuthStateChanged() { return () => {}; }
  `,
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-firestore.js': `
    export function getFirestore() { return { _mock: true }; }
    export function doc(...args) { return { _doc: args, id: 'mock_' + Math.random().toString(36).slice(2, 10) }; }
    export function getDoc() { return Promise.resolve({ exists: () => false, data: () => null }); }
    export function setDoc() { return Promise.resolve(); }
    export function addDoc() { return Promise.resolve({ id: 'mock-id' }); }
    export function updateDoc() { return Promise.resolve(); }
    export function deleteDoc() { return Promise.resolve(); }
    export function collection(...args) { return { _col: args }; }
    export function query(...args) { return { _query: args }; }
    export function where(...args) { return { _where: args }; }
    export function orderBy(...args) { return { _orderBy: args }; }
    export function limit(n) { return { _limit: n }; }
    export function getDocs() { return Promise.resolve({ empty: true, docs: [], forEach: () => {} }); }
    export function writeBatch() { return { set() {}, update() {}, delete() {}, commit: () => Promise.resolve() }; }
    export function serverTimestamp() { return { _ts: Date.now() }; }
    export class Timestamp { static now() { return { toMillis: () => Date.now() }; } }
    export function increment(n) { return { _inc: n }; }
    export function arrayUnion(...items) { return { _union: items }; }
    export function arrayRemove(...items) { return { _remove: items }; }
    export function deleteField() { return { _del: true }; }
  `,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (FIREBASE_MOCKS[specifier]) return { url: specifier, shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (FIREBASE_MOCKS[url]) return { format: 'module', source: FIREBASE_MOCKS[url], shortCircuit: true };
    return nextLoad(url, context);
  },
});

const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

/* ==========================================================================
   2. Tiện ích kiểm tra file, case-sensitivity & Test Runner
   ========================================================================== */
function walkDir(dir, filterFn = () => true) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkDir(full, filterFn));
    else if (filterFn(full)) out.push(full);
  }
  return out;
}

const dirEntriesCache = new Map();
function existsCaseSensitive(absPath) {
  const rel = path.relative(ROOT, absPath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return fs.existsSync(absPath);
  const parts = rel.split(path.sep).filter(Boolean);
  let cur = ROOT;
  for (const part of parts) {
    let entries = dirEntriesCache.get(cur);
    if (!entries) {
      try { entries = new Set(fs.readdirSync(cur)); } catch { return false; }
      dirEntriesCache.set(cur, entries);
    }
    if (!entries.has(part)) return false;
    cur = path.join(cur, part);
  }
  return true;
}

let passed = 0;
let failed = 0;
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    const msg = err?.message || String(err);
    failures.push({ name, msg });
    console.error(`  ✗ ${name}\n    -> ${msg}`);
  }
}

/* ==========================================================================
   3. Kiểm tra Tĩnh, DOM, PWA, Ngân hàng Câu hỏi & Quy tắc Bảo mật
   ========================================================================== */
console.log('\n[1/2] Kiểm tra Tĩnh, ES Modules, DOM, PWA, Ngân hàng Câu hỏi & Bảo mật...');

await check('Cú pháp JS (node --check trên toàn bộ js/, service-worker.js, cloudflare-worker/)', () => {
  const jsFiles = [
    path.join(ROOT, 'service-worker.js'),
    ...walkDir(path.join(ROOT, 'js'), (f) => f.endsWith('.js')),
    ...walkDir(path.join(ROOT, 'cloudflare-worker'), (f) => f.endsWith('.js')),
  ];
  assert.ok(jsFiles.length >= 39, `Kỳ vọng >= 39 file JS, thực tế: ${jsFiles.length}`);
  for (const f of jsFiles) {
    const res = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    assert.equal(res.status, 0, `Lỗi cú pháp trong ${path.relative(ROOT, f)}: ${res.stderr}`);
  }
});

await check('Liên kết ES Module tương đối tồn tại đúng chữ hoa/thường (case-sensitive)', () => {
  const jsFiles = walkDir(path.join(ROOT, 'js'), (f) => f.endsWith('.js'));
  const relImportRe = /(?:from|import)\s*\(?\s*['"](\.\.?\/[^'"]+)['"]/g;
  for (const f of jsFiles) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(relImportRe)) {
      const target = path.resolve(path.dirname(f), m[1]);
      assert.ok(
        existsCaseSensitive(target),
        `Import gãy hoặc lệch chữ hoa/thường "${m[1]}" trong ${path.relative(ROOT, f)}`
      );
    }
  }
});

await check('HTML không có ID trùng lặp & khớp precache Service Worker / manifest.json', () => {
  for (const htmlRel of ['index.html', 'geogebra.html', 'teacher_studio.html']) {
    const html = fs.readFileSync(path.join(ROOT, htmlRel), 'utf8');
    const seen = new Set();
    for (const m of html.matchAll(/\bid="([^"]+)"/g)) {
      assert.ok(!seen.has(m[1]), `Trùng id="${m[1]}" trong ${htmlRel}`);
      seen.add(m[1]);
    }
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  for (const icon of manifest.icons || []) {
    const cleanRel = String(icon.src || '').replace(/^\.\//, '');
    assert.ok(existsCaseSensitive(path.join(ROOT, cleanRel)), `Thiếu icon manifest: ${cleanRel}`);
  }
  const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
  for (const m of sw.matchAll(/['"](\.\/[^'"]+)['"]/g)) {
    const cleanRel = m[1].slice(2);
    if (cleanRel) {
      assert.ok(existsCaseSensitive(path.join(ROOT, cleanRel)), `Thiếu file precache SW: ${cleanRel}`);
    }
  }
});

await check('Toàn vẹn Ngân hàng Câu hỏi (102 packs, 0 ID trùng, 0 ảnh/ggb thiếu, 100% options chuẩn object)', () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/catalog.json'), 'utf8'));
  const legacyMap = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/legacy-key-map.json'), 'utf8'));
  const packFiles = walkDir(path.join(ROOT, 'data/bank'), (f) => f.endsWith('.json'));
  assert.equal(packFiles.length, Object.keys(catalog.packs || {}).length, 'Lệch số lượng file pack so với catalog.json');

  const globalIds = new Set();
  let totalCount = 0;
  let stringOptionCount = 0;

  for (const pf of packFiles) {
    const data = JSON.parse(fs.readFileSync(pf, 'utf8'));
    const qs = data.questions || [];
    const meta = catalog.packs[data.packId];
    assert.ok(meta, `Pack ${data.packId} chưa khai báo trong catalog.json`);
    assert.equal(qs.length, meta.n, `Pack ${data.packId} lệch số câu (${qs.length} vs ${meta.n})`);

    for (const q of qs) {
      assert.ok(q.id && !globalIds.has(q.id), `Trùng hoặc thiếu ID câu hỏi: ${q.id}`);
      globalIds.add(q.id);
      totalCount += 1;

      if (Array.isArray(q.options)) {
        for (const opt of q.options) {
          if (typeof opt === 'string') stringOptionCount += 1;
        }
      }
      if (q.image && !String(q.image).startsWith('data:') && !String(q.image).startsWith('http')) {
        const cleanImg = String(q.image).replace(/^\.\//, '');
        assert.ok(existsCaseSensitive(path.join(ROOT, cleanImg)), `Thiếu ảnh câu hỏi ${q.id}: ${cleanImg}`);
      }
      const ggbPath = typeof q.geogebra === 'string' ? q.geogebra : q.geogebra?.ggbPath;
      if (ggbPath && !String(ggbPath).startsWith('http')) {
        const cleanGgb = String(ggbPath).replace(/^\.\//, '');
        assert.ok(existsCaseSensitive(path.join(ROOT, cleanGgb)), `Thiếu file GeoGebra ${q.id}: ${cleanGgb}`);
      }
    }
  }

  assert.equal(totalCount, catalog.total, `Tổng câu hỏi (${totalCount}) lệch catalog.total (${catalog.total})`);
  assert.equal(stringOptionCount, 0, `Còn ${stringOptionCount} phương án MCQ dạng chuỗi thô chưa chuẩn hóa`);
  for (const [oldK, newId] of Object.entries(legacyMap)) {
    assert.ok(globalIds.has(newId), `legacy-key-map "${oldK}" trỏ tới ID không tồn tại "${newId}"`);
  }
});

await check('Bảo mật Firestore Rules & Cloudflare Worker (khớp khóa đáp án, PII lớp, trần 512KB)', () => {
  const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  let depth = 0;
  for (const ch of rules) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    assert.ok(depth >= 0, 'Dấu đóng ngoặc nhọn dư trong firestore.rules');
  }
  assert.equal(depth, 0, 'Lệch cặp ngoặc nhọn trong firestore.rules');
  assert.ok(rules.includes('canStudentReadTeacherExamKeys'), 'Thiếu hàm bảo vệ canStudentReadTeacherExamKeys trong firestore.rules');
  assert.ok(rules.includes("'focusLossCount'"), 'Thiếu trường focusLossCount trong firestore.rules');

  const worker = fs.readFileSync(path.join(ROOT, 'cloudflare-worker/gemini-proxy.js'), 'utf8');
  assert.ok(worker.includes("'evaluate-rubric': 512 * 1024"), 'Worker chưa nâng giới hạn 512KB cho evaluate-rubric');
  assert.ok(worker.includes('lastJwkForceRefreshAt'), 'Worker chưa có cơ chế tự làm mới JWK khi xoay vòng kid');
  assert.ok(!worker.includes("url.pathname === '/ip'"), 'Worker vẫn còn route GET /ip dư thừa');
});

/* ==========================================================================
   4. Kiểm thử Chức năng & Hồi quy (Functional & Regression Suite)
   ========================================================================== */
console.log('\n[2/2] Kiểm thử Chức năng & Hồi quy các Module Cốt lõi...');

const { prepareQuizQuestions } = await imp('js/quiz/shuffle.js');
const { gradeQuiz, gradeQuestion, parseMathNumeric } = await imp('js/quiz/grader.js');
const { buildExamVariants } = await imp('js/services/exam-print.service.js');
const {
  sanitizeQuestionText,
  parseWordTextToQuestions,
  EXAM_TEMPLATE_SAMPLE,
  stripQuestionAnswers,
  buildExamAnswerKeyMap,
  mergeExamAnswerKey,
} = await imp('js/services/exam-ingest.service.js');
const { verifyTeacherKeyAgainstAi, getRubricProfileForSubject } = await imp('js/services/difficulty-rubric.service.js');
const { sanitizeCsvFormula, formatGradebookCsv, renderMultiExamGradebookHtml } = await imp('js/ui/teacher-gradebook.js');
const { applySafeTimeDecay, updateThetaIrt3pl } = await imp('js/services/knowledge-graph.service.js');
const { hydrateAiModel, buildSessionDiagnosis } = await imp('js/services/ai-diagnostic.service.js');
const { getDeadLetterItems } = await imp('js/services/offline.service.js');
const { getLastAiCallDiagnostic } = await imp('js/core/ai-config.js');

await check('shuffle.js & grader.js: Tự bù option.index cho dữ liệu thô & không ghi đè câu trùng key', () => {
  const rawUnnormalized = [{
    key: 'RAW_1',
    part: 1,
    type: 'mcq',
    question: '2 + 2 bằng mấy?',
    options: ['3', '4', '5', '6'],
    answer: 1,
  }];
  const shuffled = prepareQuizQuestions(rawUnnormalized, { shuffleQuestions: true, shuffleOptions: true });
  assert.equal(shuffled.length, 1);
  const chosenOpt = shuffled[0].options.find((o) => o.text === '4');
  assert.ok(chosenOpt && typeof chosenOpt.index === 'number', 'option.index chưa được tự động gán');
  const res = gradeQuestion(shuffled[0], chosenOpt.index, { subjectId: 'toan' });
  assert.equal(res.isCorrect, true, 'Chấm sai sau khi trộn câu hỏi thô chưa qua normalize');
  assert.ok(res.correctDisplay.includes('4'), 'correctDisplay bị rỗng');

  const dupQuestions = [
    { ...shuffled[0], key: 'DUP_KEY' },
    { ...shuffled[0], key: 'DUP_KEY' },
  ];
  const dupGraded = gradeQuiz(dupQuestions, { DUP_KEY: chosenOpt.index }, { subjectId: 'toan' });
  assert.equal(dupGraded.total, 2);
  assert.ok(dupGraded.details.DUP_KEY && dupGraded.details['DUP_KEY#1'], 'Ghi đè mất chi tiết khi trùng question.key');
});

await check('grader.js: Chấm chuẩn THPT 2025 (P1, P2 lũy tiến 0.1/0.25/0.5/1.0, P3 phân số/đơn vị)', () => {
  const p2Q = {
    key: 'TF1',
    part: 2,
    type: 'truefalse',
    statements: [
      { id: 'a', text: 'a', answer: true },
      { id: 'b', text: 'b', answer: false },
      { id: 'c', text: 'c', answer: true },
      { id: 'd', text: 'd', answer: false },
    ],
  };
  assert.equal(gradeQuestion(p2Q, { a: true, b: true, c: false, d: true }).points, 0.1);
  assert.equal(gradeQuestion(p2Q, { a: true, b: false, c: false, d: true }).points, 0.25);
  assert.equal(gradeQuestion(p2Q, { a: true, b: false, c: true, d: true }).points, 0.5);
  assert.equal(gradeQuestion(p2Q, { a: true, b: false, c: true, d: false }).points, 1.0);

  const p3Q = { key: 'SA1', part: 3, type: 'short', answer: '0.5' };
  assert.equal(gradeQuestion(p3Q, '1/2', { subjectId: 'toan' }).isCorrect, true);
  assert.equal(gradeQuestion(p3Q, '0,5 cm', { subjectId: 'toan' }).isCorrect, true);
  assert.equal(gradeQuestion(p3Q, '0.5 hoặc 1', { subjectId: 'toan' }).isCorrect, false);
  assert.equal(parseMathNumeric('1/2'), 0.5);
});

await check('exam-print.service.js [Regression]: Bảo toàn option.image khi trộn nhiều mã đề (101..104)', () => {
  const sampleWithOptImg = [{
    id: 'IMG_OPT_1',
    part: 1,
    type: 'mcq',
    question: 'Đồ thị nào dưới đây là của hàm số bậc ba?',
    options: [
      { text: 'Hình 1', image: 'assets/images/opt-a.png', shuffle: true },
      { text: 'Hình 2', image: 'assets/images/opt-b.png', shuffle: true },
      { text: 'Hình 3', image: 'assets/images/opt-c.png', shuffle: true },
      { text: 'Hình 4', image: 'assets/images/opt-d.png', shuffle: false },
    ],
    answer: 1,
  }];
  const variants = buildExamVariants(sampleWithOptImg, {
    examCodeStart: '101',
    variantCount: 4,
    shuffleFirstVariant: true,
  });
  assert.equal(variants.length, 4);
  for (const v of variants) {
    const q = v.part1[0];
    const imgs = q.options.map((o) => o.image).filter(Boolean).sort();
    assert.deepEqual(
      imgs,
      ['assets/images/opt-a.png', 'assets/images/opt-b.png', 'assets/images/opt-c.png', 'assets/images/opt-d.png'],
      `Mã đề ${v.code} làm rơi mất ảnh trong phương án MCQ`
    );
    assert.equal(q.options[q.answer].text, 'Hình 2', `Mã đề ${v.code} lệch đáp án đúng sau khi trộn`);
    assert.equal(q.options[3].text, 'Hình 4', `Mã đề ${v.code} không giữ cố định phương án shuffle: false`);
  }
});

await check('difficulty-rubric.service.js [Regression]: Đối chiếu phân số Phần III ("1/2" khớp "0.5")', () => {
  assert.equal(getRubricProfileForSubject('toan').id, 'STEM_CALC');
  assert.equal(getRubricProfileForSubject('tienganh').id, 'ENGLISH');
  const shortQ = { id: 'Q_FRAC', part: 3, type: 'short', answer: '1/2' };
  const flag = verifyTeacherKeyAgainstAi(shortQ, '0.5', 0.92);
  assert.equal(flag, 'verified', `Kỳ vọng 'verified' cho "1/2" vs "0.5", nhận '${flag}'`);
});

await check('exam-ingest.service.js: Chống XSS, giữ LaTeX bất đẳng thức & vòng đời Commit-then-Reveal', () => {
  const cleaned = sanitizeQuestionText('Cho $x < 5$ và <script>alert(1)</script> \\(y > 2\\)');
  assert.ok(!cleaned.includes('<script>'));
  assert.ok(cleaned.includes('$x < 5$') && cleaned.includes('$y > 2$'));

  const parsed = parseWordTextToQuestions(EXAM_TEMPLATE_SAMPLE, 'toan').map((q, i) => ({
    ...q,
    id: `QA-Q${i + 1}`,
    key: `QA-Q${i + 1}`,
  }));
  assert.ok(parsed.length >= 3, 'Không tách đủ 3 phần từ đề mẫu');
  assert.equal(parsed[0].options[0].index, 0, 'Option Phần I từ parseWordTextToQuestions thiếu index=0');
  assert.equal(parsed[0].options[3].index, 3, 'Option Phần I từ parseWordTextToQuestions thiếu index=3');

  // Regression: BẢNG ĐÁP ÁN có tiêu đề Phần nằm cùng dòng với đáp án ("Phần I: 1A 2B")
  const inlineTableExam = [
    'PHẦN I.',
    'Câu 1. Đạo hàm của $x^2$ là?',
    'A. $2x$',
    'B. $x$',
    'C. $2$',
    'D. $x^2$',
    'Câu 2. Đạo hàm của $x^3$ là?',
    'A. $x^2$',
    'B. $3x^2$',
    'C. $3x$',
    'D. $x^3$',
    'PHẦN II.',
    'Câu 1. Xét hàm $f(x)=x^2$.',
    'a) $f(0)=0$.',
    'b) $f(1)=1$.',
    'c) $f(-1)=-1$.',
    'd) $f(2)=4$.',
    'PHẦN III.',
    'Câu 1. Tính $\\int_0^1 x\\,dx$.',
    'BẢNG ĐÁP ÁN',
    'Phần I: 1A 2B',
    'Phần II: 1: Đ-Đ-S-Đ',
    'Phần III: 1: 1/2',
  ].join('\n');
  const parsedTable = parseWordTextToQuestions(inlineTableExam, 'toan');
  assert.equal(parsedTable.length, 4, 'Không tách đủ 4 câu từ đề có BẢNG ĐÁP ÁN cùng dòng');
  assert.equal(parsedTable[0].answer, 0);
  assert.equal(parsedTable[1].answer, 1);
  assert.deepEqual(parsedTable[2].answer, [true, true, false, true]);
  assert.ok(parsedTable[3].answer.includes('1/2'));
  assert.ok(parsedTable.every((q) => !q.missingAnswer), 'Vẫn bị gắn cờ missingAnswer dù BẢNG ĐÁP ÁN đã đủ');

  const stripped = stripQuestionAnswers(parsed);
  assert.equal(stripped[0].answer, undefined);
  assert.ok(stripped[1].statements.every((s) => s.answer === undefined));
  const keyMap = buildExamAnswerKeyMap(parsed);
  const restored = mergeExamAnswerKey(stripped, { keys: keyMap });
  assert.equal(restored[0].answer, parsed[0].answer);
});

await check('teacher-gradebook.js [Regression]: Chống CSV Formula Injection & nhãn động theo scoreMode', () => {
  assert.equal(sanitizeCsvFormula('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.equal(sanitizeCsvFormula('+cmd|"/c calc"!A0'), "'+cmd|\"/c calc\"!A0");
  assert.equal(sanitizeCsvFormula('@IMPORTXML()'), "'@IMPORTXML()");
  assert.equal(sanitizeCsvFormula('-2+3'), "'-2+3");
  assert.equal(sanitizeCsvFormula('-7.5'), '-7.5');
  assert.equal(sanitizeCsvFormula('Nguyễn Văn A'), 'Nguyễn Văn A');

  const gb = {
    scoreMode: 'best',
    exams: [{ id: 'e1', title: 'Đề kiểm tra 15p' }],
    rows: [{
      studentCode: 'HS01',
      studentName: '=EVIL()',
      className: '12A1',
      cells: [{ score: 9.5, firstScore: 7.0, carelessSlips: 0, durationSec: 120 }],
      avgScore: 9.5,
      missingCount: 0,
      deltaScore: null,
      didRemedial: false,
    }],
  };
  const csv = formatGradebookCsv(gb, { includeNames: true });
  assert.ok(csv.includes("\"'=EVIL()\""), 'CSV chưa trung hòa công thức độc hại trong tên HS');
  const htmlAnon = renderMultiExamGradebookHtml(gb, { includeNames: false });
  assert.ok(htmlAnon.includes('Điểm Cao nhất'), 'Tiêu đề sổ điểm chưa cập nhật theo scoreMode=best');
  assert.ok(htmlAnon.includes('9.5đ') && !htmlAnon.includes('EVIL'), 'Lộ tên hoặc sai điểm ở chế độ ẩn danh');
});

await check('knowledge-graph, ai-diagnostic, offline dead-letter & ai-config diagnostic', () => {
  const now = Date.now();
  const posDecay = applySafeTimeDecay(1.5, now - 30 * 86400_000, now);
  assert.ok(posDecay.decayedTheta < 1.5 && posDecay.decayedTheta > 0);
  const negDecay = applySafeTimeDecay(-0.8, now - 30 * 86400_000, now);
  assert.equal(negDecay.decayedTheta, -0.8);
  const nextTheta = updateThetaIrt3pl(0, true, { a: 1.2, b: 0.0, c: 0.25 }, 0);
  assert.ok(Number.isFinite(nextTheta) && nextTheta > 0);

  const aiModel = hydrateAiModel({ mastery: { HSDH: NaN } });
  assert.ok(aiModel && typeof aiModel === 'object');
  const diag = buildSessionDiagnosis({ subjectId: 'toan', wrongIds: [] }, aiModel, []);
  assert.ok(diag && typeof diag.headline === 'string');
  assert.deepEqual(getDeadLetterItems('uid_test'), []);
  assert.equal(typeof getLastAiCallDiagnostic().ok, 'boolean');
});

await check('Vòng 2 [Regression]: 12 câu remedial, draft.questions, missingAnswer Phần III & Worker 400/placement', () => {
  // 1. 12 câu remedial
  const aiDiagSrc = fs.readFileSync(path.join(ROOT, 'js/services/ai-diagnostic.service.js'), 'utf8');
  const aiDashSrc = fs.readFileSync(path.join(ROOT, 'js/ui/ai-lms-dashboard.js'), 'utf8');
  assert.ok(
    aiDiagSrc.includes('targetCount = 12'),
    'generateAdaptiveRemedialQuiz không còn mặc định 12 câu'
  );
  assert.ok(
    aiDashSrc.includes('generateAdaptiveRemedialQuiz(subjectId, 12)'),
    'ai-lms-dashboard.js không gọi generateAdaptiveRemedialQuiz với 12 câu'
  );

  // 2. draft.questions khôi phục F5 Tự luyện
  const ctrlSrc = fs.readFileSync(path.join(ROOT, 'js/quiz/controller.js'), 'utf8');
  assert.ok(
    ctrlSrc.includes('Array.isArray(draft.questions)') && ctrlSrc.includes('prepared = draft.questions'),
    'controller.js thiếu cơ chế khôi phục draft.questions khi F5'
  );

  // 3. missingAnswer Phần III (thiếu đáp án phải cảnh báo; đủ đáp án phải sạch cờ)
  const p3Missing = parseWordTextToQuestions('PHẦN III.\nCâu 1. Tính $\\int_0^1 3x^2\\,dx$.', 'toan');
  assert.equal(p3Missing.length, 1);
  assert.equal(p3Missing[0].missingAnswer, true, 'Câu Phần III thiếu đáp án không bị gắn cờ missingAnswer');
  assert.equal(p3Missing[0].answer.length, 0, 'Câu Phần III thiếu đáp án phải có mảng answer rỗng');

  const p3Valid = parseWordTextToQuestions('PHẦN III.\nCâu 1. Tính $\\int_0^1 3x^2\\,dx$.\nĐáp án: 3/4', 'toan');
  assert.equal(p3Valid.length, 1);
  assert.ok(!p3Valid[0].missingAnswer, 'Câu Phần III có đáp án vẫn bị gắn cờ missingAnswer');
  assert.ok(p3Valid[0].answer.includes('3/4'), 'Câu Phần III không giữ đáp án phân số 3/4');

  // 4. Worker 400 payload sanitization, failover & pinned region
  const workerSrc = fs.readFileSync(path.join(ROOT, 'cloudflare-worker/gemini-proxy.js'), 'utf8');
  const wranglerSrc = fs.readFileSync(path.join(ROOT, 'cloudflare-worker/wrangler.jsonc'), 'utf8');
  assert.ok(workerSrc.includes("FALLBACK_MODEL = 'gemini-3.6-flash'"), 'Worker FALLBACK_MODEL phải là gemini-3.6-flash');
  assert.ok(workerSrc.includes('delete existingCfg.temperature') && workerSrc.includes('delete existingCfg.topP'), 'Worker chưa lọc temperature/topP cho Gemini 3.5+/3.6');
  assert.ok(workerSrc.includes('thinkingBudget === 0') && workerSrc.includes('delete existingCfg.thinkingConfig'), 'Worker chưa loại thinkingBudget: 0 gây HTTP 400');
  assert.ok(workerSrc.includes('if (res.status === 400)') && workerSrc.includes('X-AI-Colo'), 'Worker thiếu failover 400 hoặc header X-AI-Colo');
  assert.ok(wranglerSrc.includes('"region": "gcp:us-west1"'), 'wrangler.jsonc chưa cố định placement.region = gcp:us-west1');
});

await check('Phần II [Regression]: Lazy KG, Rubric 1-chạm, Worker /health zero-secret, Admin cleanup, Azota & Gate 5/+3', async () => {
  // 1. Lazy-load knowledge-graph.service.js (0 static import từ ai-diagnostic)
  const aiDiagSrc = fs.readFileSync(path.join(ROOT, 'js/services/ai-diagnostic.service.js'), 'utf8');
  assert.ok(!aiDiagSrc.includes("from './knowledge-graph.service.js'"), 'ai-diagnostic.service.js vẫn static import knowledge-graph.service.js');

  // 2. GĐ 1: Rubric 1-chạm
  const rubricMod = await imp('js/services/difficulty-rubric.service.js');
  assert.equal(typeof rubricMod.evaluateQuestionsWithRubric, 'function', 'Thiếu export evaluateQuestionsWithRubric');
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('id="btn-audit-custom-exam-rubric"'), 'Thiếu nút #btn-audit-custom-exam-rubric trong index.html');

  // 3. GĐ 2: Worker GET /health zero-secret contract
  const { default: worker } = await imp('cloudflare-worker/gemini-proxy.js');
  const hRes = await worker.fetch(
    new Request('https://thkc-gemini-proxy.thkc-ontap.workers.dev/health', {
      method: 'GET',
      headers: { Origin: 'https://onluyendevbythkc.click' },
    }),
    { GEMINI_API_KEY: 'secret_qa_k1', GEMINI_API_KEY_2: 'secret_qa_k2', AI_CACHE_KV: {} },
    {}
  );
  assert.equal(hRes.status, 200, 'Worker GET /health không trả 200');
  const hText = await hRes.text();
  assert.ok(!hText.includes('secret_qa_'), 'Worker GET /health bị lộ API key!');
  const hJson = JSON.parse(hText);
  assert.equal(hJson.ok, true);
  assert.equal(hJson.keyPool?.configuredSlots, 2);
  assert.equal(hJson.keyPool?.healthySlots, 2);
  assert.equal(hJson.kvBound, true);

  // 4. GĐ 3: Admin cleanup exports
  const harvesterMod = await imp('js/services/question-harvester.service.js');
  const stats = harvesterMod.computeItemPsychometrics;
  assert.equal(stats('a',[{}, {wrongIds:[]}, {drawnQuestionKeys:['b'],wrongIds:[]}]).sampleSize,0);
  const allWrong = stats('a',[{wrongIds:['a']},{wrongIds:['a']}]);
  assert.equal(allWrong.p,0);
  assert.equal(allWrong.calibratedB,2.5);
  const partial = stats('a',[.25,.5,1].map(points=>({
    details:{a:{points,maxPoints:1},b:{points:1-points,maxPoints:1}}
  })));
  assert.equal(partial.p,.583);
  assert.equal(partial.rPb,-1);
  const legacyRows = [true,false].map(isCorrect=>({details:{a:{isCorrect},b:{isCorrect}}}));
  assert.equal(stats('a',legacyRows).rPb,1);
  assert.equal(stats('a',legacyRows.slice(0,1)).hasCorrelation,false);
  assert.equal(stats('a',[{uid:'same',wrongIds:['a']},{uid:'same',wrongIds:['a']}]).sampleSize,1);
  assert.equal(typeof harvesterMod.deleteCandidateQuestion, 'function');
  assert.equal(typeof harvesterMod.purgeCandidateQuestions, 'function');
  assert.equal(typeof harvesterMod.deleteQuestionErrataReport, 'function');
  assert.equal(typeof harvesterMod.purgeQuestionErrataReports, 'function');

  // 5. GĐ 4: Azota anti-cheat severity
  const azotaMod = await imp('js/ui/teacher-analytics-azota.js');
  assert.equal(azotaMod.buildAntiCheatSummary(0, 0).level, 'clean');
  assert.equal(azotaMod.buildAntiCheatSummary(1, 0).level, 'warn');
  assert.equal(azotaMod.buildAntiCheatSummary(3, 2).level, 'high');

  // 6. GĐ 5: Khóa nút Phân tích AI mốc 5 bài đầu / +3 bài mỗi lần sau
  const studentAiMod = await imp('js/ui/student-ai-view.js');
  assert.equal(studentAiMod.evaluateDeepAiGate(4, null).unlocked, false);
  assert.equal(studentAiMod.evaluateDeepAiGate(4, null).remaining, 1);
  assert.equal(studentAiMod.evaluateDeepAiGate(5, null).unlocked, true);
  assert.equal(studentAiMod.evaluateDeepAiGate(7, 5).unlocked, false);
  assert.equal(studentAiMod.evaluateDeepAiGate(7, 5).remaining, 1);
  assert.equal(studentAiMod.evaluateDeepAiGate(8, 5).unlocked, true);
});

await check('KHKT Audit [Regression]: Quiz Core, AI Compact, Bảo mật Rules/Class & GeoGebra Offline', async () => {
  // 1. ai-diagnostic: computeSubjectPredictedScore & getOverallAiSummary không crash khi n > 0
  const aiDiagMod = await imp('js/services/ai-diagnostic.service.js');
  const sampleBranch = {
    totalQuestionsAnswered: 12,
    totalCorrect: 9,
    theta: 0.6,
    confidence: 0.55,
    scoreHistory: [{ score: 7.5, n: 12 }],
  };
  const predScore = aiDiagMod.computeSubjectPredictedScore(sampleBranch);
  assert.ok(Number.isFinite(predScore) && predScore > 0 && predScore <= 10, `computeSubjectPredictedScore bất thường: ${predScore}`);
  const overall = aiDiagMod.getOverallAiSummary({ subjects: { toan: sampleBranch } });
  assert.ok(Number.isFinite(overall.score10) && overall.totalQuestions === 12, 'getOverallAiSummary không tính đúng khi có dữ liệu');

  // 2. grader.js: chặn xung đột đơn vị, siết dung sai 1 chữ số thập phân, tính partial Phần II
  const unitQ = { key: 'U1', part: 3, type: 'short', answer: ['25 m/s'] };
  assert.equal(gradeQuestion(unitQ, '25 km/h').isCorrect, false, 'Phải từ chối đơn vị xung đột 25 km/h vs 25 m/s');
  assert.equal(gradeQuestion(unitQ, '25 m/s').isCorrect, true, 'Phải chấp nhận đúng đơn vị 25 m/s');
  const bareNumQ = { key: 'U2', part: 3, type: 'short', answer: ['25'] };
  assert.equal(gradeQuestion(bareNumQ, '25 cm').isCorrect, true, 'Đáp án số thuần vẫn chấp nhận kèm đơn vị hợp lệ');

  const dec1Q = { key: 'D1', part: 3, type: 'short', answer: ['1.5'] };
  assert.equal(gradeQuestion(dec1Q, '1.45').isCorrect, false, 'Phải từ chối 1.45 cho đáp án chính xác 1.5');
  assert.equal(gradeQuestion(dec1Q, '1,50').isCorrect, true, 'Phải chấp nhận 1,50 cho đáp án 1.5');

  const tfPartialQ = {
    key: 'TFP1',
    part: 2,
    type: 'truefalse',
    statements: [
      { id: 'a', text: 'a', answer: true },
      { id: 'b', text: 'b', answer: false },
      { id: 'c', text: 'c', answer: true },
      { id: 'd', text: 'd', answer: false },
    ],
  };
  const tfRes = gradeQuiz([tfPartialQ], { TFP1: { a: true, b: false, c: true, d: true } });
  assert.equal(tfRes.partial, 1, 'Câu Đ/S đúng 3/4 ý phải ghi nhận partial === 1');

  // 3. controller.js: sửa ngược tham số isAnswered và phím tắt dùng dataset.index
  const ctrlSrc = fs.readFileSync(path.join(ROOT, 'js/quiz/controller.js'), 'utf8');
  assert.ok(!ctrlSrc.includes('isAnswered(q, quiz.answers'), 'controller.js vẫn còn lỗi ngược tham số isAnswered(q, ...)');
  assert.ok(ctrlSrc.includes('btn.dataset.index'), 'controller.js phím tắt chưa đọc chỉ số gốc từ btn.dataset.index');

  // 4. classroom.service.js & firestore.rules: không ghi rosterMap vào CLASS_CODES, khóa closed & firstScore
  const clsSrc = fs.readFileSync(path.join(ROOT, 'js/services/classroom.service.js'), 'utf8');
  assert.ok(!/COLLECTIONS\.CLASS_CODES[\s\S]{0,360}rosterMap\s*:/m.test(clsSrc), 'classroom.service.js vẫn ghi rosterMap lên CLASS_CODES');
  assert.ok(clsSrc.includes('resolveInitialApprovalStatus'), 'classroom.service.js chưa tự suy luận approvalStatus=pending cho đề tự do requireApproval');
  const aiDiagSrc = fs.readFileSync(path.join(ROOT, 'js/services/ai-diagnostic.service.js'), 'utf8');
  assert.ok(aiDiagSrc.includes('if (!answered) return;'), 'ai-diagnostic.service.js chưa bỏ qua câu bỏ trống trong vòng lặp BKT');
  const rulesSrc = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  assert.ok(rulesSrc.includes('data.rosterMap.size() == 0'), 'firestore.rules chưa siết rosterMap trên class_codes');
  assert.ok(rulesSrc.includes("resource.data.get('status', 'open') == 'open'"), 'firestore.rules chưa khóa get với đề closed');
  assert.ok(rulesSrc.includes("request.resource.data.get('firstScore', null) == resource.data.firstScore"), 'firestore.rules chưa khóa bất biến firstScore khi làm lại');
  assert.ok(/match \/teacher_exams\/\{examId\}[\s\S]{0,320}submissions\/\$\(request\.auth\.uid\)/m.test(rulesSrc), 'firestore.rules teacher_exams chưa cho HS đã nộp bài xem lại đề khi đóng');

  // 5. UI/UX & PWA: Wizard nav ẩn/hiện ngữ cảnh, geogebra.html có CSP, SW cache CDN GeoGebra
  const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(idxHtml.includes('id="home-wizard-nav"'), 'index.html thiếu id="home-wizard-nav"');
  const ggbHtml = fs.readFileSync(path.join(ROOT, 'geogebra.html'), 'utf8');
  assert.ok(ggbHtml.includes('Content-Security-Policy'), 'geogebra.html thiếu thẻ Content-Security-Policy');
  const swSrc = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
  assert.ok(swSrc.includes("'www.geogebra.org'"), 'service-worker.js chưa thêm www.geogebra.org vào CACHEABLE_CDN_HOSTS');
});

const srsMod = await imp('js/services/spaced-review.service.js');
const cbtMod = await imp('js/quiz/cbt-exam-mode.js');

await check('spaced-review.service.js: Sổ lỗi SM-2 (due ngay, tiến độ 3 lần -> mastered, chống lặp vô tận trong ngày, nhãn concept_gap)', async () => {
  const uid = 'qa_srs_user';
  const t0 = new Date(2026, 11, 25, 10, 0, 0).getTime();
  const q1 = {
    key: 'CUSTOM-SRS-1',
    id: 'CUSTOM-SRS-1',
    part: 1,
    type: 'mcq',
    subjectId: 'toan',
    topicId: 'HAMSO',
    levelId: 'TH',
    question: 'Hàm số $y = x^2$ đồng biến khi nào?',
    options: [{ index: 0, text: 'x > 0' }, { index: 1, text: 'x < 0' }],
    answer: 0,
  };
  const s1 = srsMod.ingestQuizResultToSrs(uid, {
    subjectId: 'toan',
    subjectName: 'Toán',
    questions: [q1],
    details: { [q1.key]: { isCorrect: false } },
  }, t0);
  assert.equal(s1.dueCount, 1, 'Câu mới sai phải tới hạn ôn ngay');
  assert.equal(s1.learningCount, 1);

  // Gắn nhãn hổng kiến thức
  srsMod.setMistakeCause(uid, q1.key, 'concept_gap', { question: q1, subjectId: 'toan' }, t0);
  assert.equal(srsMod.getMistakeCause(uid, q1.key), 'concept_gap');

  // Làm sai lại trong phiên isSrsReview -> đẩy sang ngày hôm sau (không lặp vô tận trong ngày)
  const sRetryFail = srsMod.ingestQuizResultToSrs(uid, {
    subjectId: 'toan',
    subjectName: 'Toán',
    isSrsReview: true,
    questions: [q1],
    details: { [q1.key]: { isCorrect: false } },
  }, t0 + 1000);
  assert.equal(sRetryFail.dueCount, 0, 'Làm sai trong phiên Sổ lỗi phải hẹn sang ngày hôm sau');

  // Ôn đúng 3 lần liên tiếp -> learning -> reviewing -> mastered
  let curTime = t0 + 2 * 24 * 3600 * 1000;
  const r1 = srsMod.ingestQuizResultToSrs(uid, {
    subjectId: 'toan',
    isSrsReview: true,
    questions: [q1],
    details: { [q1.key]: { isCorrect: true } },
  }, curTime);
  assert.equal(r1.reviewingCount, 1);

  curTime += 2 * 24 * 3600 * 1000;
  srsMod.ingestQuizResultToSrs(uid, {
    subjectId: 'toan',
    isSrsReview: true,
    questions: [q1],
    details: { [q1.key]: { isCorrect: true } },
  }, curTime);

  curTime += 5 * 24 * 3600 * 1000;
  const r3 = srsMod.ingestQuizResultToSrs(uid, {
    subjectId: 'toan',
    isSrsReview: true,
    questions: [q1],
    details: { [q1.key]: { isCorrect: true } },
  }, curTime);
  assert.equal(r3.masteredCount, 1, 'Ôn đúng 3 lần liên tiếp phải chuyển sang mastered');
  assert.equal(r3.causeCounts.concept_gap, 1);

  const built = await srsMod.buildDailySrsQuiz(uid, { includeAhead: true, nowMs: curTime });
  assert.ok(Array.isArray(built.questions));
});

await check('ai-diagnostic.service.js: Ghi nhận nhãn nguyên nhân sai không cộng trùng & fallback Socratic theo nhãn', async () => {
  const { setState } = await imp('js/core/state.js');
  setState('user', { uid: 'qa_cause_user', email: 'qa@test.local' });
  const mod = await imp('js/services/ai-diagnostic.service.js');
  const before = mod.hydrateAiModel();
  const prevTrap = Number(before?.subjects?.toan?.archetypeCounts?.CALCULATION_TRAP) || 0;
  mod.recordUserMistakeCauseInAiModel('toan', 'Q_CAUSE_1', 'careless');
  mod.recordUserMistakeCauseInAiModel('toan', 'Q_CAUSE_1', 'careless');
  const after = mod.hydrateAiModel();
  const nextTrap = Number(after?.subjects?.toan?.archetypeCounts?.CALCULATION_TRAP) || 0;
  assert.equal(nextTrap, prevTrap + 1, 'Gắn cùng 1 nhãn 2 lần không được cộng trùng archetypeCounts');
  setState('user', null);

  const offlineExplain = await mod.explainMistakeWithAi(
    { key: 'Q_CAUSE_1', type: 'mcq', levelId: 'TH', question: 'Test?', options: [{ index: 0, text: 'A' }, { index: 1, text: 'B' }], answer: 0 },
    1,
    { correctDisplay: 'A' },
    { userCause: 'misread' }
  );
  assert.ok(offlineExplain.includes('Đọc sai đề'), 'Fallback Socratic Engine phải phản ánh nhãn nguyên nhân sai');
});

await check('cbt-exam-mode.js: Rà soát đủ 3 phần & phát hiện câu Đúng/Sai chọn thiếu mệnh đề', () => {
  const qs = [
    { key: 'P1', part: 1, type: 'mcq' },
    {
      key: 'P2',
      part: 2,
      type: 'truefalse',
      statements: [
        { id: 'a', text: 'a' },
        { id: 'b', text: 'b' },
        { id: 'c', text: 'c' },
        { id: 'd', text: 'd' },
      ],
    },
    { key: 'P3', part: 3, type: 'short' },
  ];
  const report = cbtMod.buildCbtPreSubmitReport(
    qs,
    { P1: 0, P2: { a: true, b: false } }, // P2 mới chọn 2/4 ý, P3 bỏ trống
    { P2: true },
    { tabSwitches: 2, focusLossCount: 1, remainingSec: 600 }
  );
  assert.equal(report.totalQuestions, 3);
  assert.equal(report.completedCount, 1);
  assert.equal(report.partialTfCount, 1);
  assert.equal(report.unansweredCount, 2);
  assert.equal(report.flaggedCount, 1);
  assert.equal(report.firstIncompleteIndex, 1);
  assert.equal(report.tabSwitches, 2);
  const msg = cbtMod.formatCbtConfirmMessage(report);
  assert.ok(msg.includes('Phần II') && msg.includes('rời màn hình'), 'Thông điệp xác nhận CBT thiếu cảnh báo');
});

console.log(`\n==================================================`);
console.log(`KẾT QUẢ QA SUITE: ${passed} PASSED, ${failed} FAILED`);
console.log(`==================================================\n`);

if (failed > 0) {
  process.exit(1);
}
