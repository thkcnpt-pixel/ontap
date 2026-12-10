#!/usr/bin/env node
/* Kỹ sư giao diện — soi giao diện bằng số liệu tĩnh (CHỈ ĐỌC). Chạy: node .agents/skills/chi-huy/scripts/soi-ui.cjs
   In: ID trùng, ảnh thiếu alt/lazy/kích thước, nút chỉ có icon thiếu nhãn, ô nhập thiếu nhãn,
   biến CSS dùng mà chưa khai báo, class CSS nghi thừa, màu viết cứng/!important/style nội tuyến, ảnh nặng.
   Đây là kết quả NGHI VẤN từ phân tích văn bản; chỗ cần mắt nhìn thì giao Thợ Test Web. */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..', '..', '..');
process.chdir(root);
const posix = (p) => p.split(path.sep).join('/');
function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, exts, out);
    else if (exts.some((x) => e.name.toLowerCase().endsWith(x))) out.push(posix(p));
  }
  return out;
}
const read = (f) => fs.readFileSync(f, 'utf8');
const lineOf = (t, idx) => t.slice(0, idx).split('\n').length;
const kb = (n) => (n / 1024).toFixed(1);
const show = (arr, n = 10) => (arr.length ? arr.slice(0, n).join(', ') + (arr.length > n ? ` ... (+${arr.length - n})` : '') : 'không thấy');

const htmlFiles = fs.readdirSync('.').filter((f) => f.endsWith('.html'));
const cssFiles = walk('css', ['.css']);
const jsFiles = walk('js', ['.js']);
const htmlText = new Map(htmlFiles.map((f) => [f, read(f)]));
const cssText = new Map(cssFiles.map((f) => [f, read(f)]));
const jsText = new Map(jsFiles.map((f) => [f, read(f)]));

console.log('== KÍCH THƯỚC ==');
[...htmlFiles, ...cssFiles].forEach((f) => console.log(`  ${kb(fs.statSync(f).size).padStart(7)} KB  ${f}`));

/* 1) ID trùng */
const dupIds = [];
for (const [f, t] of htmlText) {
  const seen = new Map();
  for (const m of t.matchAll(/\sid="([^"]+)"/g)) { const l = lineOf(t, m.index); if (!seen.has(m[1])) seen.set(m[1], []); seen.get(m[1]).push(l); }
  for (const [id, ls] of seen) if (ls.length > 1) dupIds.push(`${f}#${id} (dòng ${ls.join(',')})`);
}
console.log('\n== 1. ID TRÙNG TRONG HTML ==\n  ' + show(dupIds, 15));

/* 2) Ảnh */
const imgIssues = [];
for (const [f, t] of htmlText) {
  for (const m of t.matchAll(/<img\b[^>]*>/g)) {
    const a = m[0];
    const miss = [];
    if (!/\balt=/.test(a)) miss.push('alt');
    if (!/\bloading=/.test(a)) miss.push('loading');
    if (!/\bwidth=/.test(a) || !/\bheight=/.test(a)) miss.push('width/height');
    if (miss.length) imgIssues.push(`${f}:${lineOf(t, m.index)} thiếu ${miss.join('+')}`);
  }
}
console.log('\n== 2. THẺ <img> TRONG HTML THIẾU alt / loading / width-height ==\n  ' + show(imgIssues, 10));

/* 3) Nút chỉ có icon thiếu nhãn */
const btnIssues = [];
for (const [f, t] of htmlText) {
  for (const m of t.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) {
    const inner = m[2].replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/&[a-z#0-9]+;/g, '').trim();
    if (!inner && !/aria-label=|aria-labelledby=|title=/.test(m[1])) btnIssues.push(`${f}:${lineOf(t, m.index)}`);
  }
}
console.log('\n== 3. NÚT CHỈ CÓ ICON, THIẾU aria-label/title ==\n  ' + show(btnIssues, 12));

/* 4) Ô nhập thiếu nhãn */
const inputIssues = [];
for (const [f, t] of htmlText) {
  const labelFor = new Set([...t.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)].map((m) => m[1]));
  for (const m of t.matchAll(/<(input|select|textarea)\b([^>]*)>/g)) {
    const attrs = m[2];
    if (/type="(hidden|submit|button|reset|image)"/.test(attrs)) continue;
    const id = (attrs.match(/\sid="([^"]+)"/) || [])[1];
    if (/aria-label=|aria-labelledby=|title=/.test(attrs) || (id && labelFor.has(id))) continue;
    const before = t.slice(Math.max(0, m.index - 300), m.index);
    const lastOpen = before.lastIndexOf('<label');
    if (lastOpen >= 0 && !before.slice(lastOpen).includes('</label>')) continue;
    inputIssues.push(`${f}:${lineOf(t, m.index)} <${m[1]}${id ? ' #' + id : ''}>`);
  }
}
console.log('\n== 4. Ô NHẬP/CHỌN NGHI THIẾU NHÃN (placeholder không tính là nhãn) ==\n  ' + show(inputIssues, 12));

/* 5) Biến CSS */
const defined = new Set();
const used = new Map();
const scanVars = (t, f) => {
  for (const m of t.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
  for (const m of t.matchAll(/setProperty\(\s*['"](--[\w-]+)['"]/g)) defined.add(m[1]);
  for (const m of t.matchAll(/var\(\s*(--[\w-]+)/g)) { if (!used.has(m[1])) used.set(m[1], f); }
};
for (const [f, t] of cssText) scanVars(t, f);
for (const [f, t] of htmlText) scanVars(t, f);
for (const [f, t] of jsText) scanVars(t, f);
const undef = [...used.keys()].filter((v) => !defined.has(v)).map((v) => `${v} (dùng ở ${used.get(v)})`);
console.log('\n== 5. BIẾN CSS DÙNG MÀ CHƯA KHAI BÁO ==\n  ' + show(undef, 15));

/* 6) Class CSS nghi thừa */
const usage = [...htmlText.values(), ...jsText.values()].join('\n');
const classDefs = new Map();
for (const [f, raw] of cssText) {
  const t = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"[^"]*"|'[^']*'/g, '""');
  for (const m of t.matchAll(/([^{}]+)\{/g)) {
    const sel = m[1].trim();
    if (sel.startsWith('@')) continue;
    const clean = sel.replace(/\[[^\]]*\]/g, '');
    for (const c of clean.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) if (!classDefs.has(c[1])) classDefs.set(c[1], f);
  }
}
const unusedCls = [...classDefs.keys()].filter((c) => !usage.includes(c));
console.log(`\n== 6. CLASS CSS KHÔNG THẤY TRONG HTML/JS (nghi thừa: ${unusedCls.length}/${classDefs.size}) ==`);
console.log('  ' + show(unusedCls.map((c) => `.${c}`), 25));
console.log('  Lưu ý: class ghép bằng code (vd btn--${x}) có thể bị báo oan; phải grep kỹ trước khi xóa.');

/* 7) Màu cứng / !important / style nội tuyến */
console.log('\n== 7. MÀU VIẾT CỨNG / !important (mỗi file css) / style nội tuyến ==');
for (const [f, t] of cssText) {
  if (f.endsWith('variables.css')) continue;
  console.log(`  ${f}: ${(t.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length} màu hex, ${(t.match(/!important/g) || []).length} !important`);
}
for (const [f, t] of htmlText) console.log(`  ${f}: ${(t.match(/\sstyle="/g) || []).length} style="..." nội tuyến, ${(t.match(/<style\b/g) || []).length} khối <style>`);

/* 8) Ảnh nặng */
const imgs = walk('assets/images', ['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const big = imgs.map((f) => [f, fs.statSync(f).size]).sort((a, b) => b[1] - a[1]);
const total = big.reduce((a, b) => a + b[1], 0);
console.log(`\n== 8. ẢNH MINH HỌA assets/images: ${imgs.length} ảnh, ${(total / 1048576).toFixed(1)} MB; ${big.filter((b) => b[1] > 250 * 1024).length} ảnh >250KB; ${big.filter((b) => /\.png$/i.test(b[0])).length} ảnh PNG ==`);
big.slice(0, 8).forEach(([f, s]) => console.log(`  ${kb(s).padStart(8)} KB  ${f}`));
