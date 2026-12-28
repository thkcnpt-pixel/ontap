#!/usr/bin/env node
/* ==========================================================================
   scripts/test-repair-web.mjs — Kiểm thử trình duyệt cục bộ cho OT-CHUA
   - Tự mở server loopback (127.0.0.1:0) phục vụ index.html/CSS/JS thật với
     mock Firebase hoàn toàn ngoại tuyến (0 mạng ngoài, 0 dữ liệu thật, 0 phí).
   - Tự tìm Chrome/Edge có sẵn trên máy, chạy headless qua CDP (Node WebSocket
     có sẵn, 0 phụ thuộc npm), kiểm tra 5 kịch bản + sáng/tối + mobile/desktop
     rồi tự đóng trình duyệt, server và thư mục tạm.
   Chạy bằng: node scripts/test-repair-web.mjs
   Dev by Thkc
   ========================================================================== */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

const MOCK_FIREBASE_JS = `
export const ADMIN_EMAIL = 'admin@local.test';
export const COLLECTIONS = Object.freeze({
  USERS: 'users',
  HISTORY: 'history',
  LOGIN_LOGS: 'login_logs',
  CLASSES: 'classes',
  CLASS_CODES: 'class_codes',
  ASSIGNMENTS: 'assignments',
  EXAM_CODES: 'exam_codes',
  SUBMISSIONS: 'submissions',
  SYSTEM_META: 'system_meta',
  PACKS_OVERLAY: 'question_packs_overlay',
  TEACHER_EXAMS: 'teacher_exams',
  TEACHER_EXAM_KEYS: 'teacher_exam_keys',
  CANDIDATE_QUESTIONS: 'candidate_questions',
  QUESTION_REPORTS: 'question_reports',
  TEACHER_REQUESTS: 'teacher_requests',
});
const fakeUser = {
  uid: 'fake-student-ot-chua',
  email: 'fake.student@local.test',
  displayName: 'Học sinh giả lập',
};
export const app = { name: '[MOCK]' };
export const auth = { currentUser: fakeUser, languageCode: 'vi' };
export const db = { _mock: true };
export const authReady = Promise.resolve();
export function signInWithEmailAndPassword() { return Promise.resolve({ user: fakeUser }); }
export function createUserWithEmailAndPassword() { return Promise.resolve({ user: fakeUser }); }
export function sendPasswordResetEmail() { return Promise.resolve(); }
export class GoogleAuthProvider { setCustomParameters() {} }
export function signInWithPopup() { return Promise.resolve({ user: fakeUser }); }
export function signInWithRedirect() { return Promise.resolve(); }
export function getRedirectResult() { return Promise.resolve(null); }
export function signOut() { return Promise.resolve(); }
export function onAuthStateChanged(_auth, cb) {
  setTimeout(() => cb(fakeUser), 0);
  return () => {};
}
export function doc(...args) { return { _doc: args, id: 'mock_doc' }; }
export function getDoc() { return Promise.resolve({ exists: () => false, data: () => null }); }
export function setDoc() { return Promise.resolve(); }
export function addDoc() { return Promise.resolve({ id: 'mock_id' }); }
export function updateDoc() { return Promise.resolve(); }
export function deleteDoc() { return Promise.resolve(); }
export function collection(...args) { return { _col: args }; }
export function query(...args) { return { _q: args }; }
export function where(...args) { return { _w: args }; }
export function orderBy(...args) { return { _o: args }; }
export function limit(n) { return { _l: n }; }
export function getDocs() { return Promise.resolve({ empty: true, docs: [], forEach: () => {} }); }
export function writeBatch() { return { set() {}, update() {}, delete() {}, commit: () => Promise.resolve() }; }
export function serverTimestamp() { return { _ts: Date.now() }; }
export class Timestamp {
  constructor(ms = Date.now()) { this._ms = ms; }
  toMillis() { return this._ms; }
  static now() { return new Timestamp(Date.now()); }
  static fromMillis(ms) { return new Timestamp(ms); }
}
export function increment(n) { return { _inc: n }; }
export function arrayUnion(...items) { return { _union: items }; }
export function arrayRemove(...items) { return { _remove: items }; }
export function deleteField() { return { _del: true }; }
`;

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Microsoft\\Edge\\Application\\msedge.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Không tìm thấy Chrome/Edge trên máy để chạy test web.');
}

function startLoopbackServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
        let pathname = decodeURIComponent(urlObj.pathname);
        if (pathname === '/') pathname = '/index.html';

        if (pathname === '/js/core/firebase.js') {
          res.writeHead(200, { 'Content-Type': MIME_TYPES['.js'], 'Cache-Control': 'no-store' });
          res.end(MOCK_FIREBASE_JS);
          return;
        }
        if (pathname === '/service-worker.js') {
          res.writeHead(200, { 'Content-Type': MIME_TYPES['.js'], 'Cache-Control': 'no-store' });
          res.end('self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));');
          return;
        }

        const safePath = path.normalize(path.join(ROOT, pathname));
        if (!safePath.startsWith(ROOT) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }

        const ext = path.extname(safePath).toLowerCase();
        if (pathname === '/index.html') {
          let html = fs.readFileSync(safePath, 'utf8');
          // Bỏ tài nguyên CDN ngoài trong test cục bộ để không gọi mạng ngoài / không treo chờ font
          html = html.replace(/<link[^>]+https:\/\/[^>]+>/gi, '');
          html = html.replace(/<script[^>]+https:\/\/[^>]+><\/script>/gi, '');
          html = html.replace(/<style id="quiz-style-wait">[\s\S]*?<\/style>/i, '');
          html = html.replace(/<link\s+rel="stylesheet"\s+href="css\/quiz\.css"[^>]*>/i, '<link rel="stylesheet" href="css/quiz.css" />');
          res.writeHead(200, { 'Content-Type': MIME_TYPES['.html'], 'Cache-Control': 'no-store' });
          res.end(html);
          return;
        }

        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(safePath).pipe(res);
      } catch (err) {
        res.writeHead(500);
        res.end(String(err));
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchBrowserCdp(browserPath, userDataDir) {
  const proc = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--mute-audio',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderrBuf = '';
    const timeout = setTimeout(() => {
      reject(new Error(`Trình duyệt không mở cổng CDP kịp thời. Stderr: ${stderrBuf.slice(-400)}`));
    }, 15000);

    const onData = (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timeout);
        resolve(m[1]);
      }
    };
    proc.stderr.on('data', onData);
    proc.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Trình duyệt thoát sớm (code ${code}). ${stderrBuf.slice(-400)}`));
    });
  });

  // Lấy target page WebSocket URL qua JSON endpoint
  const parsed = new URL(wsUrl);
  const targetsRes = await fetch(`http://${parsed.host}/json/list`);
  const targets = await targetsRes.json();
  const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!pageTarget) throw new Error('Không tìm thấy tab trang trình duyệt trong CDP.');

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const eventListeners = new Map();

  ws.addEventListener('message', (evt) => {
    const msg = JSON.parse(String(evt.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method && eventListeners.has(msg.method)) {
      for (const fn of eventListeners.get(msg.method)) fn(msg.params);
    }
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const on = (method, fn) => {
    if (!eventListeners.has(method)) eventListeners.set(method, new Set());
    eventListeners.get(method).add(fn);
  };

  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'JS error';
      throw new Error(`Browser eval error: ${desc}`);
    }
    return res.result?.value;
  };

  return { proc, ws, send, on, evaluate };
}

async function main() {
  const browserPath = findBrowserExecutable();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ontap-repair-web-'));
  const { server, baseUrl } = await startLoopbackServer();
  let cdp = null;

  const consoleErrors = [];
  const pageErrors = [];

  try {
    cdp = await launchBrowserCdp(browserPath, userDataDir);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        const text = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        consoleErrors.push(text);
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'Uncaught exception');
    });

    const loadDone = new Promise((resolve) => {
      cdp.on('Page.loadEventFired', resolve);
    });
    await cdp.send('Page.navigate', { url: `${baseUrl}/index.html` });
    await loadDone;

    // Chờ ứng dụng khởi tạo xong màn hình đăng nhập/trang chủ
    const booted = await cdp.evaluate(`(async () => {
      for (let i = 0; i < 60; i++) {
        const loader = document.getElementById('app-loader');
        if (!loader || loader.hidden || document.body.dataset.screen === 'home') return document.body.dataset.screen || 'ready';
        await new Promise((r) => setTimeout(r, 100));
      }
      return document.body.dataset.screen || 'timeout';
    })()`);
    assert.notEqual(booted, 'timeout', 'App không khởi động xong trong thời gian chờ');
    console.log(`INFO  Trình duyệt: ${path.basename(browserPath)} | Boot screen: ${booted}`);

    /* ----------------------------------------------------------------------
       T1: Tự luyện Toán đủ 3 phần CÓ dữ liệu tự tin thực -> phân tích không đếm
           trùng, lọc xem lại, ưu tiên câu "Chắc chắn" sai lên đầu (kể cả khi bật shuffle)
       ---------------------------------------------------------------------- */
    const t1 = await cdp.evaluate(`(async () => {
      const ctrl = await import('./js/quiz/controller.js');
      const st = await import('./js/core/state.js');
      st.updateSettings({ shuffleQuestions: true, shuffleOptions: false, explainMode: 'after' });

      const questions = [
        { id: 'W1', key: 'W1', part: 1, type: 'mcq', question: 'Câu 1 đúng', options: [{index:0,text:'A'},{index:1,text:'B'}], answer: 0, explanation: 'LG1' },
        { id: 'W2', key: 'W2', part: 1, type: 'mcq', question: 'Câu 2 sai phân vân', options: [{index:0,text:'A'},{index:1,text:'B'}], answer: 0, explanation: 'LG2' },
        { id: 'W3', key: 'W3', part: 1, type: 'mcq', question: 'Câu 3 sai chắc chắn', options: [{index:0,text:'A'},{index:1,text:'B'}], answer: 0, explanation: 'LG3' },
        { id: 'W4', key: 'W4', part: 2, type: 'truefalse', question: 'Câu 4 Đ/S chưa trọn chắc chắn', statements: [
          {id:'a',text:'a',answer:true},{id:'b',text:'b',answer:true},{id:'c',text:'c',answer:false},{id:'d',text:'d',answer:false}
        ], explanation: 'LG4' },
        { id: 'W5', key: 'W5', part: 2, type: 'truefalse', question: 'Câu 5 Đ/S sai hết 0đ', statements: [
          {id:'a',text:'a',answer:true},{id:'b',text:'b',answer:true},{id:'c',text:'c',answer:false},{id:'d',text:'d',answer:false}
        ], explanation: 'LG5' },
        { id: 'W6', key: 'W6', part: 3, type: 'short', question: 'Câu 6 bỏ trống', answer: ['15'], explanation: 'LG6' },
      ];

      await ctrl.startQuiz({ subjectId: 'toan', subjectName: 'Toán học', questions, preserveQuestionOrder: true });
      const quiz = st.getState('quiz');
      quiz.answers = {
        W1: 0,
        W2: 1,
        W3: 1,
        W4: { a: true, b: true, c: false, d: true },  // 3/4 -> +0.5, mất 0.5
        W5: { a: false, b: false, c: true, d: true }, // 0/4 -> +0, mất 1.0
      };
      quiz.certainty = { W1: 'sure', W2: 'unsure', W3: 'sure', W4: 'sure', W5: 'guess' };
      await ctrl.submitQuiz({ auto: false });

      const room = document.getElementById('result-repair-room');
      const roomRect = room.getBoundingClientRect();
      const text = room.textContent;
      const confBadges = document.querySelectorAll('#result-review .repair-confident-badge').length;

      // Bấm chọn nhóm "Riêng bỏ trống" và lọc xem lại
      room.querySelector('[data-repair-mode="unanswered"]').click();
      room.querySelector('#btn-repair-filter-review').click();
      const visibleAfterBlankFilter = [...document.querySelectorAll('#result-review .question-card')].filter((c) => !c.hidden).map((c) => c.dataset.qid);
      const filterBarVisible = !document.getElementById('result-review-filter-bar').hidden;

      // Xóa lọc -> hiện lại đủ 6 câu
      document.querySelector('#result-review-filter-bar [data-action="clear-repair-filter"]').click();
      const visibleAfterClear = [...document.querySelectorAll('#result-review .question-card')].filter((c) => !c.hidden).length;

      // Chọn "Tất cả chưa đạt" (đang bật ưu tiên tự tin sai) -> bấm Luyện lại
      room.querySelector('[data-repair-mode="all_unmet"]').click();
      room.querySelector('#btn-repair-start').click();
      await new Promise((r) => setTimeout(r, 80));

      const screenAfterRepair = document.body.dataset.screen;
      const repairHeader = document.getElementById('quiz-subject')?.textContent || '';
      const repairOrder = [...document.querySelectorAll('#quiz-container .question-card')].map((c) => c.dataset.qid);

      return {
        roomHidden: room.hidden,
        roomHeight: roomRect.height,
        text,
        confBadges,
        visibleAfterBlankFilter,
        filterBarVisible,
        visibleAfterClear,
        screenAfterRepair,
        repairHeader,
        repairOrder,
      };
    })()`);

    assert.equal(t1.roomHidden, false);
    assert.ok(t1.roomHeight > 120, `Chiều cao Phòng chữa bài quá nhỏ: ${t1.roomHeight}`);
    assert.match(t1.text, /1,5 \+ 0,5 \+ 0,5 = 2,5 điểm/);
    assert.match(t1.text, /2 câu chọn "Chắc chắn" nhưng chưa đạt/);
    assert.equal(t1.confBadges, 2);
    assert.deepEqual(t1.visibleAfterBlankFilter, ['W6']);
    assert.equal(t1.filterBarVisible, true);
    assert.equal(t1.visibleAfterClear, 6);
    assert.equal(t1.screenAfterRepair, 'quiz');
    assert.match(t1.repairHeader, /Chữa bài · Tất cả chưa đạt/);
    assert.deepEqual(t1.repairOrder, ['W3', 'W4', 'W2', 'W5', 'W6']);
    console.log('PASS  T1 Desktop: phân tích không đếm trùng, lọc xem lại, ưu tiên tự tin sai lên đầu');

    /* ----------------------------------------------------------------------
       T2: Thiếu dữ liệu certainty -> không suy đoán, giữ nguyên thứ tự gốc
       ---------------------------------------------------------------------- */
    const t2 = await cdp.evaluate(`(async () => {
      const ctrl = await import('./js/quiz/controller.js');
      const st = await import('./js/core/state.js');
      st.updateSettings({ shuffleQuestions: false, shuffleOptions: false });

      const questions = [
        { id: 'H1', key: 'H1', part: 1, type: 'mcq', question: 'Hóa 1', options: [{index:0,text:'A'},{index:1,text:'B'}], answer: 0 },
        { id: 'H2', key: 'H2', part: 1, type: 'mcq', question: 'Hóa 2', options: [{index:0,text:'A'},{index:1,text:'B'}], answer: 1 },
        { id: 'H3', key: 'H3', part: 3, type: 'short', question: 'Hóa 3', answer: ['2'] },
      ];
      await ctrl.startQuiz({ subjectId: 'hoahoc', subjectName: 'Hóa học', questions });
      const quiz = st.getState('quiz');
      quiz.answers = { H1: 1, H2: 0 };
      quiz.timePerQuestion = { H1: 1.2, H2: 0.8 };
      await ctrl.submitQuiz({ auto: false });

      const room = document.getElementById('result-repair-room');
      return {
        text: room.textContent,
        hasPriorityChk: Boolean(room.querySelector('#repair-prioritize-confident')),
        confBadges: document.querySelectorAll('#result-review .repair-confident-badge').length,
      };
    })()`);

    assert.match(t2.text, /chưa có dữ liệu mức tự tin — hệ thống giữ nguyên thứ tự gốc, không suy đoán ưu tiên/);
    assert.equal(t2.hasPriorityChk, false);
    assert.equal(t2.confBadges, 0);
    console.log('PASS  T2 Thiếu certainty: không suy đoán, giữ nguyên thứ tự gốc');

    /* ----------------------------------------------------------------------
       T3: Bảo toàn CBT, Lộ trình 9+, đề chưa công bố & đề cấm làm lại
       ---------------------------------------------------------------------- */
    const t3 = await cdp.evaluate(`(async () => {
      const ctrl = await import('./js/quiz/controller.js');
      const st = await import('./js/core/state.js');
      const qs = [
        { id: 'S1', key: 'S1', part: 1, type: 'mcq', question: 'S1', options: [{index:0,text:'A'},{index:1,text:'B'}], answer: 0 },
        { id: 'S2', key: 'S2', part: 1, type: 'mcq', question: 'S2', options: [{index:0,text:'A'},{index:1,text:'B'}], answer: 1 },
      ];

      // 3a. CBT mode -> giữ banner CBT + Phòng chữa bài hoạt động
      await ctrl.startQuiz({ subjectId: 'toan', subjectName: 'Toán CBT', questions: qs, cbtMode: true });
      st.getState('quiz').answers = { S1: 1 };
      await ctrl.submitQuiz({ auto: false });
      const cbtOk = Boolean(document.querySelector('#result-ai-diagnosis .cbt-result-banner'))
        && !document.getElementById('result-repair-room').hidden;

      // 3b. Đề chưa công bố đáp án -> ẩn hoàn toàn và xóa sạch DOM
      await ctrl.startQuiz({
        subjectId: 'toan',
        subjectName: 'Đề kiểm tra khóa',
        assignmentId: 'EXAM_LOCK_WEB',
        scoreVisibility: 'immediate',
        answerVisibility: 'after_release',
        resultsReleased: false,
        questions: qs,
      });
      st.getState('quiz').answers = { S1: 1 };
      await ctrl.submitQuiz({ auto: false });
      const lockRoom = document.getElementById('result-repair-room');
      const lockHidden = lockRoom.hidden && lockRoom.innerHTML === '' && lockRoom.getBoundingClientRect().height === 0;

      // 3c. Đề đã công bố nhưng allowRetake=false -> xem phân tích OK, không có nút luyện lại
      await ctrl.startQuiz({
        subjectId: 'toan',
        subjectName: 'Đề cấm làm lại',
        assignmentId: 'EXAM_NORETAKE',
        scoreVisibility: 'immediate',
        answerVisibility: 'immediate',
        resultsReleased: true,
        allowRetake: false,
        questions: qs,
      });
      st.getState('quiz').answers = { S1: 1 };
      await ctrl.submitQuiz({ auto: false });
      const noRetakeRoom = document.getElementById('result-repair-room');
      const noRetakeOk = !noRetakeRoom.hidden && !noRetakeRoom.querySelector('#btn-repair-start');

      // 3d. Lộ trình 9+ -> chỉ xem phân tích, không mở nút luyện lại, không phá luồng 9+
      await ctrl.startQuiz({
        subjectId: 'toan',
        subjectName: 'Lộ trình 9+',
        roadmapId: 'lt9_mock_w1',
        questions: qs,
      });
      st.getState('quiz').answers = { S1: 1 };
      await ctrl.submitQuiz({ auto: false });
      const lt9Room = document.getElementById('result-repair-room');
      const lt9Ok = !lt9Room.hidden
        && !lt9Room.querySelector('#btn-repair-start')
        && document.getElementById('btn-retry-wrong').hidden;

      return { cbtOk, lockHidden, noRetakeOk, lt9Ok };
    })()`);

    assert.equal(t3.cbtOk, true, 'CBT banner hoặc Phòng chữa bài không hiển thị đúng');
    assert.equal(t3.lockHidden, true, 'Đề chưa công bố bị lộ DOM Phòng chữa bài');
    assert.equal(t3.noRetakeOk, true, 'Đề allowRetake=false vẫn hiện nút luyện lại');
    assert.equal(t3.lt9Ok, true, 'Lộ trình 9+ không giữ đúng chế độ chỉ xem');
    console.log('PASS  T3 Quyền & bảo mật: CBT, khóa đề chưa công bố, allowRetake=false, Lộ trình 9+');

    /* ----------------------------------------------------------------------
       T4: Responsive 390x844 & 1440x900 + Dark & Light theme + tap target >= 44px
       ---------------------------------------------------------------------- */
    const checkViewportAndThemes = async (width, height, mobile) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: mobile ? 2 : 1,
        mobile,
      });

      return cdp.evaluate(`(async () => {
        const ctrl = await import('./js/quiz/controller.js');
        const st = await import('./js/core/state.js');
        const qs = [
          { id: 'R1', key: 'R1', part: 1, type: 'mcq', question: 'R1', options: [{index:0,text:'A'},{index:1,text:'B'}], answer: 0 },
          { id: 'R2', key: 'R2', part: 2, type: 'truefalse', question: 'R2', statements: [
            {id:'a',text:'a',answer:true},{id:'b',text:'b',answer:true},{id:'c',text:'c',answer:false},{id:'d',text:'d',answer:false}
          ] },
          { id: 'R3', key: 'R3', part: 3, type: 'short', question: 'R3', answer: ['7'] },
        ];
        await ctrl.startQuiz({ subjectId: 'toan', subjectName: 'Toán học', questions: qs });
        const quiz = st.getState('quiz');
        quiz.answers = { R1: 1, R2: { a: true, b: true, c: false, d: true } };
        quiz.certainty = { R1: 'sure' };
        await ctrl.submitQuiz({ auto: false });

        const { applyTheme } = await import('./js/ui/theme.js');
        const results = {};
        for (const theme of ['dark', 'light']) {
          applyTheme(theme);
          void document.documentElement.offsetHeight;
          await new Promise((r) => setTimeout(r, 80));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const room = document.getElementById('result-repair-room');
          const cardEl = room.querySelector('.repair-card');
          const roomBg = getComputedStyle(room).backgroundColor;
          const cardStyle = getComputedStyle(cardEl);
          const cardBg = cardStyle.backgroundColor;
          const cardColor = cardStyle.color;
          const cardTrans = cardStyle.transition;
          const rootSurf = getComputedStyle(document.documentElement).getPropertyValue('--c-surface').trim();
          const cardSurf = cardStyle.getPropertyValue('--c-surface').trim();
          const attrTheme = document.documentElement.getAttribute('data-theme');
          const minBtnHeight = Math.min(
            ...[...room.querySelectorAll('.repair-mode-btn, .repair-actions .btn')].map((b) => b.getBoundingClientRect().height)
          );
          results[theme] = {
            overflowX: document.documentElement.scrollWidth > window.innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            roomBg,
            cardBg,
            cardColor,
            cardTrans,
            rootSurf,
            cardSurf,
            attrTheme,
            minBtnHeight,
          };
        }
        return results;
      })()`);
    };

    const desktopThemes = await checkViewportAndThemes(1440, 900, false);
    assert.equal(desktopThemes.dark.overflowX, false, `Tràn ngang desktop dark: ${JSON.stringify(desktopThemes.dark)}`);
    assert.equal(desktopThemes.light.overflowX, false, `Tràn ngang desktop light: ${JSON.stringify(desktopThemes.light)}`);
    assert.notEqual(desktopThemes.dark.cardBg, desktopThemes.light.cardBg, `Màu thẻ Dark/Light không đổi: ${JSON.stringify(desktopThemes)}`);
    assert.ok(desktopThemes.dark.minBtnHeight >= 44, `Nút desktop < 44px: ${desktopThemes.dark.minBtnHeight}`);

    const mobileThemes = await checkViewportAndThemes(390, 844, true);
    assert.equal(mobileThemes.dark.overflowX, false, `Tràn ngang mobile dark: ${JSON.stringify(mobileThemes.dark)}`);
    assert.equal(mobileThemes.light.overflowX, false, `Tràn ngang mobile light: ${JSON.stringify(mobileThemes.light)}`);
    assert.notEqual(mobileThemes.dark.cardBg, mobileThemes.light.cardBg, 'Màu thẻ mobile Dark/Light không đổi theo biến theme');
    assert.ok(mobileThemes.dark.minBtnHeight >= 44, `Nút mobile < 44px: ${mobileThemes.dark.minBtnHeight}`);
    console.log('PASS  T4 Responsive 1440x900 & 390x844 (Sáng/Tối): 0 tràn ngang, đổi màu theo theme, nút >= 44px');

    assert.equal(pageErrors.length, 0, `Có lỗi uncaught trên trang: ${pageErrors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `Có console.error trên trang: ${consoleErrors.join(' | ')}`);
    console.log('PASS  T5 0 lỗi Console / Uncaught Exception');
    console.log('\nWEB TEST ALL PASS (5/5)');
  } finally {
    try { cdp?.ws?.close(); } catch { /* ignore */ }
    try { cdp?.proc?.kill(); } catch { /* ignore */ }
    await new Promise((r) => server.close(r));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

main().catch((err) => {
  console.error('WEB TEST FAILED:', err);
  process.exitCode = 1;
});
