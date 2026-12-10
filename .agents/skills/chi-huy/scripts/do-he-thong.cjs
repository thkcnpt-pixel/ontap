#!/usr/bin/env node
/* Kỹ sư hệ thống — đo hệ thống bằng số liệu (CHỈ ĐỌC). Chạy: node .agents/skills/chi-huy/scripts/do-he-thong.cjs
   In: file nặng, JS tải ngay khi mở app (import tĩnh từ entry) vs tải lười, vòng lặp import,
   precache PWA, lượt gọi Firestore theo file + nghi vấn gọi trong vòng lặp, hàm quá dài. */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..', '..', '..');
process.chdir(root);
const kb = (n) => (n / 1024).toFixed(1);
const posix = (p) => p.split(path.sep).join('/');
function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(posix(p));
  }
  return out;
}
const read = (f) => fs.readFileSync(f, 'utf8');
const sizeOf = (f) => fs.statSync(f).size;

const jsFiles = walk('js', ['.js']);
const cssFiles = walk('css', ['.css']);
const htmlFiles = fs.readdirSync('.').filter((f) => f.endsWith('.html'));
const workerFiles = walk('cloudflare-worker', ['.js']);
const src = new Map();
[...jsFiles, ...cssFiles, ...htmlFiles, ...workerFiles, 'service-worker.js'].forEach((f) => { if (fs.existsSync(f)) src.set(f, read(f)); });

/* 1) File nặng nhất */
console.log('== 1. FILE NẶNG NHẤT (KB | số dòng) ==');
[...src.keys()].sort((a, b) => sizeOf(b) - sizeOf(a)).slice(0, 12).forEach((f) => {
  console.log(`  ${kb(sizeOf(f)).padStart(7)} KB  ${String(src.get(f).split('\n').length).padStart(5)} dòng  ${f}`);
});

/* 2) Đồ thị import */
const resolveSpec = (from, spec) => {
  if (!spec.startsWith('.')) return null;
  let r = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  if (!r.endsWith('.js')) r += '.js';
  return r;
};
const reStatic = /(?:^|\n)\s*(?:import|export)\s[^'";]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;
const reDyn = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
const graph = new Map();
const lazyEdges = [];
for (const f of jsFiles) {
  const t = src.get(f);
  const st = new Set();
  let m;
  reStatic.lastIndex = 0;
  while ((m = reStatic.exec(t))) { const r = resolveSpec(f, m[1] || m[2]); if (r && src.has(r)) st.add(r); }
  reDyn.lastIndex = 0;
  while ((m = reDyn.exec(t))) { const r = resolveSpec(f, m[1]); if (r && src.has(r)) lazyEdges.push([f, r]); }
  graph.set(f, [...st]);
}
const html = src.get('index.html') || '';
const entries = [...html.matchAll(/<script[^>]*type=["']module["'][^>]*src=["']([^"']+)["']/g)].map((m) => posix(path.posix.normalize(m[1]))).filter((e) => src.has(e));
if (!entries.length && src.has('js/app.js')) entries.push('js/app.js');
const boot = new Set();
const queue = [...entries];
while (queue.length) { const f = queue.shift(); if (boot.has(f)) continue; boot.add(f); (graph.get(f) || []).forEach((n) => queue.push(n)); }
const bootBytes = [...boot].reduce((a, f) => a + sizeOf(f), 0);
const allJsBytes = jsFiles.reduce((a, f) => a + sizeOf(f), 0);
console.log(`\n== 2. JS TẢI NGAY KHI MỞ APP (import tĩnh từ ${entries.join(', ') || '?'}) ==`);
console.log(`  ${boot.size}/${jsFiles.length} file, ${kb(bootBytes)} KB trên tổng ${kb(allJsBytes)} KB JS (còn lại tải lười hoặc không dùng).`);
[...boot].sort((a, b) => sizeOf(b) - sizeOf(a)).slice(0, 8).forEach((f) => console.log(`  ${kb(sizeOf(f)).padStart(7)} KB  ${f}`));
const lazyOnly = jsFiles.filter((f) => !boot.has(f));
console.log(`  Ngoài đường tải ngay (${lazyOnly.length} file): ` + lazyOnly.sort((a, b) => sizeOf(b) - sizeOf(a)).slice(0, 8).map((f) => `${f.replace('js/', '')} ${kb(sizeOf(f))}KB`).join(', '));
console.log(`  Số điểm import() lười hiện có: ${lazyEdges.length}`);

/* 3) Vòng lặp import */
const cycles = [];
const state = new Map();
const stack = [];
function dfs(f) {
  state.set(f, 1); stack.push(f);
  for (const n of graph.get(f) || []) {
    if (state.get(n) === 1) { if (cycles.length < 5) cycles.push([...stack.slice(stack.indexOf(n)), n].map((x) => x.replace('js/', '')).join(' -> ')); }
    else if (!state.get(n)) dfs(n);
  }
  stack.pop(); state.set(f, 2);
}
jsFiles.forEach((f) => { if (!state.get(f)) dfs(f); });
console.log('\n== 3. VÒNG LẶP IMPORT (import vòng) ==');
console.log(cycles.length ? cycles.map((c) => '  ' + c).join('\n') : '  không có');

/* 4) Precache PWA */
const sw = src.get('service-worker.js') || '';
const blockSize = (name) => {
  const m = sw.match(new RegExp('const\\s+' + name + '\\s*=\\s*\\[([\\s\\S]*?)\\];'));
  if (!m) return null;
  const files = [...m[1].matchAll(/['"](\.\/[^'"?]+)['"]/g)].map((x) => x[1].slice(2)).filter((x) => x && fs.existsSync(x) && fs.statSync(x).isFile());
  return { n: files.length, bytes: files.reduce((a, f) => a + sizeOf(f), 0) };
};
const core = blockSize('CORE_SHELL_ASSETS');
const opt = blockSize('OPTIONAL_PRECACHE_ASSETS');
console.log('\n== 4. PRECACHE PWA (tải lúc cài app) ==');
console.log(core ? `  CORE: ${core.n} file local, ${kb(core.bytes)} KB` : '  không đọc được CORE_SHELL_ASSETS');
console.log(opt ? `  OPTIONAL: ${opt.n} file local, ${kb(opt.bytes)} KB` : '  không đọc được OPTIONAL_PRECACHE_ASSETS');

/* 5) Firestore */
const reFs = /\b(getDoc|getDocs|setDoc|addDoc|updateDoc|deleteDoc|writeBatch|onSnapshot)\(/g;
const fsCount = [];
const loopSuspects = [];
for (const f of jsFiles) {
  const t = src.get(f);
  const n = (t.match(reFs) || []).length;
  if (n) fsCount.push([f, n]);
  const lines = t.split('\n');
  lines.forEach((line, i) => {
    if (/\b(for|while)\s*\(|\.forEach\(|\.map\(/.test(line)) {
      for (let k = i; k <= Math.min(i + 12, lines.length - 1); k += 1) {
        if (/await\s+[^;]*\b(getDoc|getDocs|setDoc|updateDoc|deleteDoc|addDoc)\(/.test(lines[k])) { loopSuspects.push(`${f}:${k + 1}`); break; }
      }
    }
  });
}
console.log('\n== 5. FIRESTORE: số lời gọi theo file (đọc/ghi) ==');
fsCount.sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([f, n]) => console.log(`  ${String(n).padStart(4)}  ${f}`));
console.log('  Nghi vấn await Firestore bên trong vòng lặp (cần mắt xem): ' + (loopSuspects.length ? loopSuspects.slice(0, 12).join(', ') : 'không thấy'));

/* 6) Hàm dài */
function matchClose(s, i, open, close) {
  let depth = 0;
  for (; i < s.length; i += 1) {
    const c = s[i];
    const n = s[i + 1];
    if (c === '/' && n === '/') { i = s.indexOf('\n', i); if (i < 0) return -1; continue; }
    if (c === '/' && n === '*') { i = s.indexOf('*/', i + 2); if (i < 0) return -1; i += 1; continue; }
    if (c === '"' || c === "'") { const q = c; i += 1; while (i < s.length && s[i] !== q) { if (s[i] === '\\') i += 1; if (s[i] === '\n') break; i += 1; } continue; }
    if (c === '`') { i += 1; while (i < s.length && s[i] !== '`') { if (s[i] === '\\') i += 1; i += 1; } continue; }
    if (c === open) depth += 1;
    else if (c === close) { depth -= 1; if (depth === 0) return i; }
  }
  return -1;
}
const longFns = [];
const reFn = /(?:^|\n)[ \t]*(?:export\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z0-9_$]+)\s*\(/g;
const reArrow = /(?:^|\n)[ \t]*(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\(/g;
for (const f of jsFiles) {
  const t = src.get(f);
  const consider = (re, isArrow) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(t))) {
      const openParen = m.index + m[0].length - 1;
      const closeParen = matchClose(t, openParen, '(', ')');
      if (closeParen < 0) continue;
      const rest = t.slice(closeParen + 1, closeParen + 60);
      const body = isArrow ? rest.match(/^\s*=>\s*\{/) : rest.match(/^\s*\{/);
      if (!body) continue;
      const bodyIdx = closeParen + 1 + body[0].length - 1;
      const end = matchClose(t, bodyIdx, '{', '}');
      if (end < 0) continue;
      const lines = t.slice(bodyIdx, end).split('\n').length;
      if (lines >= 100) longFns.push({ f, name: m[1], lines, line: t.slice(0, bodyIdx).split('\n').length });
    }
  };
  consider(reFn, false);
  consider(reArrow, true);
}
console.log('\n== 6. HÀM DÀI ≥100 DÒNG (ước lượng, nên cân nhắc tách) ==');
longFns.sort((a, b) => b.lines - a.lines).slice(0, 12).forEach((x) => console.log(`  ${String(x.lines).padStart(5)} dòng  ${x.name}  (${x.f}:${x.line})`));
if (!longFns.length) console.log('  không có');

/* 7) Khác */
let logs = 0;
let todos = 0;
jsFiles.forEach((f) => { const t = src.get(f); logs += (t.match(/console\.log\(/g) || []).length; todos += (t.match(/\b(TODO|FIXME|HACK)\b/g) || []).length; });
console.log(`\n== 7. KHÁC ==\n  console.log còn lại: ${logs} | TODO/FIXME/HACK: ${todos}`);
