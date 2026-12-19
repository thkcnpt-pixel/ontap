#!/usr/bin/env node
/* --bat-dau ghi mốc nội dung; --moc=<đường dẫn> kiểm tra thay đổi từ mốc đó.
   Không có mốc: chỉ kiểm tra chung. Thoát 1 khi có FAIL, 2 khi lỗi lấy mốc. */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createHash } = require('crypto');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..', '..', '..', '..');
process.chdir(root);

const cacheVersionPattern = /^(\s*(?:const|let|var) CACHE_VERSION\s*=\s*)(['"])([^'"\r\n]+)\2/m;

function hash(content) {
  return createHash('sha256').update(content).digest('hex');
}

function cacheState(source) {
  const match = cacheVersionPattern.exec(source);
  return {
    version: match?.[3] ?? null,
    otherContent: hash(match
      ? source.replace(cacheVersionPattern, '$1$2$2')
      : source),
  };
}

function snapshot() {
  const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  }).split('\0').filter(Boolean);
  const files = Object.create(null);
  for (const file of new Set(paths)) {
    if (file === '.agents/skills/chi-huy/nhat-ky.md') continue;
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (entry?.isFile()) files[file] = hash(fs.readFileSync(file));
    else if (entry?.isSymbolicLink()) files[file] = 'link:' + fs.readlinkSync(file);
  }
  return { root, files, cache: cacheState(fs.readFileSync('service-worker.js', 'utf8')) };
}

const args = process.argv.slice(2);
const mocArg = args.find((arg) => arg.startsWith('--moc='));
const reuse = args.find((arg) => /^--pass=[a-f0-9]{24}$/.test(arg));
let before;
let after;
try {
  if (args.length === 1 && args[0] === '--bat-dau') {
    const state = snapshot();
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ontap-kiem-tra-'));
    const file = path.join(directory, 'moc.json');
    fs.writeFileSync(file, JSON.stringify(state), { flag: 'wx' });
    console.log('MỐC: ' + file);
    process.exit(0);
  }
  if (args.length) {
    if (args.length !== (reuse ? 2 : 1) || !mocArg?.slice(6)) {
      throw new Error('Dùng --bat-dau hoặc --moc=<đường dẫn>.');
    }
    before = JSON.parse(fs.readFileSync(mocArg.slice(6), 'utf8'));
    if (before?.root !== root || !before.files || !before.cache?.otherContent) {
      throw new Error('Mốc không hợp lệ hoặc thuộc workspace khác.');
    }
    after = snapshot();
  }
} catch (error) {
  console.error('LỖI MỐC: ' + error.message);
  process.exit(2);
}

// Bind a successful check to both the original scope and the current content.
const revision = after && hash(JSON.stringify([before, after, process.version])).slice(0, 24);
if (reuse && reuse === '--pass=' + revision) {
  console.log('CÙNG BẢN: ' + revision + ' (dùng lại PASS của Thợ Code)');
  process.exit(0);
}
const changed = before
  ? [...new Set([...Object.keys(before.files), ...Object.keys(after.files)])]
      .filter((file) => Object.hasOwn(before.files, file) !== Object.hasOwn(after.files, file)
        || before.files[file] !== after.files[file])
      .sort()
  : [];
const cacheVersionChanged = Boolean(after?.cache.version && before.cache.version !== after.cache.version);
const onlyCacheVersion = cacheVersionChanged && before.cache.otherContent === after.cache.otherContent;
const files = changed.filter((file) => !(file === 'service-worker.js' && onlyCacheVersion));

let fails = 0;
const ok = (m) => { if (!before) console.log('OK    ' + m); };
const fail = (m) => { fails += 1; console.log('FAIL  ' + m); };

function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(p);
  }
  return out;
}

/* 1) Cú pháp JS */
const jsFiles = ['service-worker.js', ...walk('js', ['.js']), ...walk('cloudflare-worker', ['.js'])]
  .filter((f) => fs.existsSync(f));
// Parse the entire batch without executing project code.
try {
  execFileSync(process.execPath, ['--experimental-vm-modules', '--no-warnings',
    path.join(__dirname, 'cu-phap.cjs')], { input: JSON.stringify(jsFiles), stdio: 'pipe' });
  ok('cú pháp JS (' + jsFiles.length + ' file)');
} catch (error) {
  fail('cú pháp JS: ' + (error.stderr?.toString().trim() || error.message));
}

/* 2) JSON hợp lệ */
const jsonFiles = ['manifest.json', 'firebase.json', '.firebaserc', 'firestore.indexes.json']
  .filter((f) => fs.existsSync(f))
  .concat(walk('data', ['.json']));
let badJson = 0;
for (const f of jsonFiles) {
  try { JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { badJson += 1; fail('JSON lỗi: ' + f + ' -> ' + e.message); }
}
if (!badJson) ok('JSON hợp lệ (' + jsonFiles.length + ' file)');

/* 3) File precache trong service-worker.js phải tồn tại */
const swSrc = fs.readFileSync('service-worker.js', 'utf8');
const refs = [...swSrc.matchAll(/["'](\.\/[^"'?]+)["']/g)].map((m) => m[1].slice(2)).filter(Boolean);
const missing = refs.filter((r) => !fs.existsSync(r));
if (missing.length) fail('service-worker.js tham chiếu file không tồn tại: ' + missing.join(', '));
else ok('precache đủ file (' + refs.length + ' đường dẫn)');

/* 4) Kiểm tra đổi CACHE_VERSION theo nội dung của việc, không dựa giờ sửa tệp. */
const version = cacheState(swSrc).version;
const affectsCache = files.some((file) => (
  refs.includes(file) || /^(?:index\.html$|service-worker\.js$|(?:css|js)\/|data\/(?:taxonomy|catalog)\.json$)/.test(file)
));
if (!version) {
  fail('không tìm thấy CACHE_VERSION trong service-worker.js');
} else if (affectsCache && !cacheVersionChanged) {
  fail('chưa đổi CACHE_VERSION so với mốc của việc (đang ' + version + ')');
} else {
  ok('CACHE_VERSION ' + version + (cacheVersionChanged ? ' đã đổi so với mốc' : ''));
}

/* 5) Lộ khóa bí mật (bỏ qua apiKey công khai của Firebase trong js/core/firebase.js) */
const secretRes = [
  { re: /AIza[0-9A-Za-z_-]{35}/, name: 'khóa kiểu Google/Gemini' },
  { re: /\bsk-[A-Za-z0-9]{20,}/, name: 'khóa kiểu sk-' },
  { re: /(GEMINI_API_KEY\w*)\s*[:=]\s*['"][A-Za-z0-9_-]{10,}['"]/, name: 'GEMINI_API_KEY gán cứng' },
];
const scan = [...walk('js', ['.js']), ...walk('cloudflare-worker', ['.js', '.jsonc']), 'index.html', 'geogebra.html']
  .filter((f) => fs.existsSync(f) && path.normalize(f) !== path.normalize('js/core/firebase.js'));
let leaks = 0;
for (const f of scan) {
  const txt = fs.readFileSync(f, 'utf8');
  for (const s of secretRes) {
    if (s.re.test(txt)) { leaks += 1; fail('nghi lộ ' + s.name + ' trong ' + f); }
  }
}
if (!leaks) ok('không thấy khóa bí mật bị lộ');

console.log(fails ? 'KẾT QUẢ: ' + fails + ' FAIL' : 'KẾT QUẢ: TẤT CẢ OK' + (revision ? ' | --pass=' + revision : ''));
if (!before) {
  console.log('PHẠM VI: chưa có mốc; chỉ kiểm tra chung, chưa đối chiếu thay đổi CACHE_VERSION.');
  process.exit(fails ? 1 : 0);
}

const preview = changed.slice(0, 12).join(', ');
const remaining = changed.length > 12 ? ' … (+' + (changed.length - 12) + ')' : '';
console.log('PHẠM VI: ' + (preview ? preview + remaining : 'không có thay đổi'));
if (onlyCacheVersion) console.log('CACHE: chỉ đổi phiên bản; không tính service-worker.js vào cỡ việc.');
if (!files.length) {
  console.log('CỜ RỦI RO: không');
  console.log('CỠ GỢI Ý: không có thay đổi cần phân luồng');
  process.exit(fails ? 1 : 0);
}

const flags = [];
const has = (pattern) => files.some((file) => pattern.test(file));
if (has(/^(?:firestore\.(?:rules|indexes\.json)|firebase\.json|\.firebaserc)$/)) flags.push('RULES/CẤU HÌNH FIREBASE');
if (has(/^cloudflare-worker\//)) flags.push('CLOUDFLARE WORKER');
if (has(/^data\/|^scripts\/.*\.py$/)) flags.push('DỮ LIỆU/NGÂN HÀNG CÂU HỎI');
if (has(/^(?:service-worker\.js|manifest\.json|js\/services\/offline\.service\.js)$/)) flags.push('OFFLINE/PWA');
if (has(/^\.github\/workflows\//)) flags.push('CI/DEPLOY');
const quotaRe = /\b(getDocs?|setDoc|addDoc|updateDoc|deleteDoc|onSnapshot|writeBatch|runTransaction)\b|generativelanguage|gemini-proxy/;
const quotaHit = files.filter((file) => file.endsWith('.js')
  && after.files[file] && !after.files[file].startsWith('link:')
  && quotaRe.test(fs.readFileSync(file, 'utf8')));
if (quotaHit.length) flags.push('QUOTA FIREBASE/GEMINI (' + quotaHit.slice(0, 3).join(', ') + ')');
const uiTouch = has(/\.html$|^css\/|^js\/ui\/|^js\/quiz\/renderer/);
const logic = has(/^js\/|\.(?:html|mjs|cjs)$/);
const size = flags.length || files.length > 5 ? 'LỚN' : (files.length > 2 || logic ? 'VỪA' : 'NHỎ');
const route = size === 'LỚN' ? 'Test Code → Test Web (bỏ bước không áp dụng)' : size === 'VỪA' ? (uiTouch ? '1 lượt Test Web' : '1 lượt Test Code') : 'không cần thợ test';
console.log('CỜ RỦI RO: ' + (flags.length ? flags.join('; ') : 'không'));
console.log('CỠ GỢI Ý: ' + size + ' (' + files.length + ' file, ' + (uiTouch ? 'có giao diện' : 'không giao diện') + ') → ' + route);

process.exit(fails ? 1 : 0);
