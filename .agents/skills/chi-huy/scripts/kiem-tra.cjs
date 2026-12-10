#!/usr/bin/env node
/* Tự kiểm tra nhanh cho thợ (dự án ontap). Chạy: node .agents/skills/chi-huy/scripts/kiem-tra.cjs
   Kiểm: cú pháp JS, JSON hợp lệ, file precache tồn tại, đã tăng CACHE_VERSION chưa, lộ khóa bí mật.
   Thoát mã 1 nếu có FAIL. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..', '..', '..', '..');
process.chdir(root);

let fails = 0;
const ok = (m) => console.log('OK    ' + m);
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
let badJs = 0;
for (const f of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    badJs += 1;
    fail('cú pháp JS: ' + f + ' -> ' + String(e.stderr || e.message).split('\n').slice(0, 4).join(' | '));
  }
}
if (!badJs) ok('cú pháp JS (' + jsFiles.length + ' file)');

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

/* 4) Đã tăng CACHE_VERSION chưa? (file giao diện/dữ liệu sửa SAU service-worker.js => chưa tăng) */
const ver = (swSrc.match(/CACHE_VERSION\s*=\s*['"]([^'"]+)['"]/) || [])[1] || '?';
const swTime = fs.statSync('service-worker.js').mtimeMs;
const assets = ['index.html', 'data/taxonomy.json', 'data/catalog.json']
  .filter((f) => fs.existsSync(f))
  .concat(walk('css', ['.css']), walk('js', ['.js']));
const newer = assets.filter((f) => fs.statSync(f).mtimeMs > swTime + 1000);
if (newer.length) {
  fail('CHƯA tăng CACHE_VERSION (đang ' + ver + '): ' + newer.length + ' file sửa sau service-worker.js, vd ' + newer.slice(0, 3).join(', '));
} else {
  ok('CACHE_VERSION ' + ver + ' mới hơn mọi file giao diện/dữ liệu');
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

console.log(fails ? '\nKẾT QUẢ: ' + fails + ' FAIL — sửa rồi chạy lại.' : '\nKẾT QUẢ: TẤT CẢ OK');
/* 6) Thông tin (máy không có git): file đổi gần đây. Dùng --recent=<phút>, mặc định 120 */
const recentArg = process.argv.find((a) => a.startsWith('--recent='));
const mins = Number(recentArg ? recentArg.split('=')[1] : 120) || 120;
const since = Date.now() - mins * 60000;
const watch = ['index.html', 'service-worker.js', 'firestore.rules', 'manifest.json', 'firebase.json', 'MAP.md']
  .filter((f) => fs.existsSync(f))
  .concat(walk('js', ['.js']), walk('css', ['.css']), walk('cloudflare-worker', ['.js', '.jsonc']), walk('scripts', ['.py']), walk('data', ['.json']));
const recent = watch.filter((f) => fs.statSync(f).mtimeMs >= since);
console.log('INFO  file đổi trong ' + mins + ' phút gần đây: ' + (recent.length ? recent.slice(0, 15).join(', ') + (recent.length > 15 ? ' ... (+' + (recent.length - 15) + ')' : '') : 'không có'));

process.exit(fails ? 1 : 0);
