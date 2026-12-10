#!/usr/bin/env node
/* Cô lao công — quét rác / dọn vào thùng rác (NGOÀI repo, hoàn tác được) / đổ thùng rác.
   node thung-rac.cjs quet                         quét (CHỈ ĐỌC) -> bao-cao/ung-vien.json + tóm tắt
   node thung-rac.cjs don <nhom|file|tat-ca> [--dry] [--bo=<chuỗi>]   chuyển vào thùng rác (chỉ file có trong ung-vien.json)
   node thung-rac.cjs hoan-tac [<lô>]              không có <lô>: liệt kê; có <lô>: trả file về chỗ cũ
   node thung-rac.cjs do-thung <lô> --chac-chan    XÓA HẲN 1 lô (chỉ khi chủ dự án cho phép) */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..', '..', '..', '..');
const binRoot = path.resolve(root, '..', '_ontap-thung-rac');
const reportDir = path.resolve(__dirname, '..', 'bao-cao');
const candFile = path.join(reportDir, 'ung-vien.json');
const IGNORE = new Set(['.git', 'node_modules', '.agents', '.agent', '.specify', 'specs']);
const IMG = /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/i;
const TEXT = /\.(js|cjs|mjs|html|css|json|jsonc|yml|yaml|py|webmanifest)$/i;
const rel = (p) => path.relative(root, p).split(path.sep).join('/');
const abs = (r) => path.join(root, ...r.split('/'));
const mb = (n) => (n / 1048576).toFixed(2);
const die = (m) => { console.log('LỖI  ' + m); process.exit(1); };
const pad2 = (n) => String(n).padStart(2, '0');
function stamp() {
  const d = new Date();
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(rel(p));
  }
  return out;
}
function moveFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.renameSync(src, dest); } catch (e) { fs.copyFileSync(src, dest); fs.unlinkSync(src); }
}

function quet() {
  const all = walk(root);
  const sizeOf = new Map(all.map((f) => [f, fs.statSync(abs(f)).size]));
  const texts = new Map();
  for (const f of all) if (TEXT.test(f) && sizeOf.get(f) <= 8 * 1048576) texts.set(f, fs.readFileSync(abs(f), 'utf8'));
  const lowerAll = [...texts.values()].join('\n').toLowerCase();

  const tokens = new Set();
  const re = /[^\s"'`()<>\\,;=|]+?\.(?:png|jpe?g|gif|webp|svg|ico|bmp|avif|ggb|woff2?|ttf|otf|mp3|mp4|webm|pdf)\b/g;
  let m;
  while ((m = re.exec(lowerAll))) {
    const b = m[0].split('/').pop();
    tokens.add(b);
    try { tokens.add(decodeURIComponent(b)); } catch (e) { /* bỏ qua */ }
  }
  const refd = (f) => { const b = f.split('/').pop().toLowerCase(); return tokens.has(b) || lowerAll.includes(b); };

  const cats = { 'rac': [], 'anh-mo-coi': [], 'ggb-mo-coi': [], 'asset-khac-mo-coi': [], 'js-mo-coi': [], 'css-mo-coi': [] };
  const flagged = new Set();
  const add = (c, f, why) => { cats[c].push({ path: f, size: sizeOf.get(f), why }); flagged.add(f); };

  const JUNK_EXT = /\.(bak|tmp|temp|log|orig|rej|swp|swo|old|crdownload|part)$/i;
  const JUNK_NAME = /^(thumbs\.db|\.ds_store|desktop\.ini)$|~$|:zone\.identifier$|^~\$/i;
  const COPY_NAME = /(^|[ _-])(copy|sao chép|bản sao)([ _-]?\(?\d+\)?)?\.[^.]+$|\s\(\d+\)\.[^.]+$/i;
  for (const f of all) {
    if (f.startsWith('.github/')) continue;
    const base = f.split('/').pop();
    if (JUNK_EXT.test(base)) add('rac', f, 'đuôi file tạm/sao lưu');
    else if (JUNK_NAME.test(base)) add('rac', f, 'file rác hệ điều hành/tạm');
    else if (COPY_NAME.test(base)) add('rac', f, 'tên giống bản sao');
    else if (sizeOf.get(f) === 0 && !base.startsWith('.')) add('rac', f, 'file rỗng 0 byte (grep tên trước khi dọn)');
  }

  const assetFiles = all.filter((f) => f.startsWith('assets/') || f.startsWith('icons/'));
  for (const f of assetFiles) {
    if (flagged.has(f) || refd(f)) continue;
    const ext = path.extname(f).toLowerCase();
    if (IMG.test(f)) add('anh-mo-coi', f, 'không thấy tên file trong code/html/css/json');
    else if (ext === '.ggb') add('ggb-mo-coi', f, 'không thấy tên file trong code/html/css/json');
    else add('asset-khac-mo-coi', f, 'không thấy tên file trong code/html/css/json');
  }

  const keys = [...texts.keys()];
  const usedByOther = (f, name) => keys.some((k) => k !== f && texts.get(k).includes(name));
  for (const f of all.filter((x) => x.startsWith('js/') && x.endsWith('.js'))) {
    if (!flagged.has(f) && !usedByOther(f, f.split('/').pop())) add('js-mo-coi', f, 'không file nào nhắc tên (import/script/service-worker)');
  }
  for (const f of all.filter((x) => /^css\/[^/]+\.css$/.test(x))) {
    if (!flagged.has(f) && !usedByOther(f, f.split('/').pop())) add('css-mo-coi', f, 'không file nào nhắc tên (link/import/service-worker)');
  }

  const dyn = [];
  for (const [f, t] of texts) {
    if (!/\.(js|html|css)$/.test(f)) continue;
    t.split('\n').forEach((line, i) => {
      if (/assets\/|icons\//.test(line) && (/\$\{/.test(line) || /['"`]\s*\+|\+\s*['"`]/.test(line))) dyn.push(`${f}:${i + 1}: ${line.trim().slice(0, 110)}`);
    });
  }

  const bySize = new Map();
  for (const f of assetFiles) {
    const s = sizeOf.get(f);
    if (s < 1024) continue;
    if (!bySize.has(s)) bySize.set(s, []);
    bySize.get(s).push(f);
  }
  const dups = [];
  let dupSave = 0;
  for (const [s, list] of bySize) {
    if (list.length < 2) continue;
    const byHash = new Map();
    for (const f of list) {
      const h = crypto.createHash('sha1').update(fs.readFileSync(abs(f))).digest('hex');
      if (!byHash.has(h)) byHash.set(h, []);
      byHash.get(h).push(f);
    }
    for (const g of byHash.values()) if (g.length > 1) { dups.push({ size: s, files: g }); dupSave += s * (g.length - 1); }
  }
  const topBig = [...sizeOf.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([f, s]) => ({ path: f, mb: Number(mb(s)) }));

  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(candFile, JSON.stringify({
    at: new Date().toISOString(), atMs: Date.now(), categories: cats,
    info: { trungNoiDung: dups.slice(0, 40), duongDanDong: dyn.slice(0, 40), topLon: topBig },
  }, null, 1));

  console.log(`QUÉT XONG — ${all.length} file được xét (bỏ qua .git, .agents, specs...).`);
  for (const [c, items] of Object.entries(cats)) {
    const sum = items.reduce((a, b) => a + b.size, 0);
    console.log(`  ${c.padEnd(18)} ${String(items.length).padStart(4)} file  ${mb(sum).padStart(8)} MB` + (items.length ? '   vd: ' + items.slice(0, 3).map((i) => i.path).join(', ') : ''));
  }
  console.log(`  trùng nội dung (gộp được, cần kỹ sư sửa tham chiếu): ${dups.length} nhóm, tiết kiệm ~${mb(dupSave)} MB`);
  if (dyn.length) {
    console.log(`  CẢNH BÁO: ${dyn.length} chỗ ghép đường dẫn assets/icons bằng code (file có thể đang dùng mà quét không thấy). Chi tiết: info.duongDanDong. Vd:`);
    dyn.slice(0, 3).forEach((d) => console.log('    ' + d));
  }
  console.log('  Chi tiết đầy đủ: ' + rel(candFile));
}

function don(args) {
  if (!fs.existsSync(candFile)) die('Chưa quét. Chạy `quet` trước.');
  const data = JSON.parse(fs.readFileSync(candFile, 'utf8'));
  const flags = args.filter((a) => a.startsWith('--'));
  const targets = args.filter((a) => !a.startsWith('--'));
  if (!targets.length) die('Thiếu đích: <nhom|file|tat-ca>.');
  const dry = flags.includes('--dry');
  const skip = flags.filter((a) => a.startsWith('--bo=')).map((a) => a.slice(5));
  const pool = new Set();
  Object.values(data.categories).forEach((items) => items.forEach((i) => pool.add(i.path)));
  let chosen = [];
  for (const t of targets) {
    if (t === 'tat-ca') chosen.push(...pool);
    else if (data.categories[t]) chosen.push(...data.categories[t].map((i) => i.path));
    else if (pool.has(t)) chosen.push(t);
    else die(`"${t}" không nằm trong danh sách ứng viên (ung-vien.json) nên KHÔNG được dọn.`);
  }
  chosen = [...new Set(chosen)].filter((f) => !skip.some((s) => f.includes(s)));
  const ok = [];
  for (const f of chosen) {
    if (!fs.existsSync(abs(f))) continue;
    if (fs.statSync(abs(f)).mtimeMs > data.atMs) { console.log('BỎ QUA (đã sửa sau lúc quét): ' + f); continue; }
    ok.push(f);
  }
  const total = ok.reduce((a, f) => a + fs.statSync(abs(f)).size, 0);
  if (dry) { console.log(`THỬ (không di chuyển): sẽ dọn ${ok.length} file, ${mb(total)} MB.`); ok.slice(0, 20).forEach((f) => console.log('  ' + f)); return; }
  if (!ok.length) { console.log('Không có file nào để dọn.'); return; }
  const batch = stamp();
  const dir = path.join(binRoot, batch);
  const items = [];
  for (const f of ok) {
    const size = fs.statSync(abs(f)).size;
    moveFile(abs(f), path.join(dir, ...f.split('/')));
    items.push({ path: f, size });
  }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ batch, at: new Date().toISOString(), root, items }, null, 1));
  console.log(`ĐÃ DỌN ${items.length} file (${mb(total)} MB) vào thùng rác: ${dir}`);
  console.log(`HOÀN TÁC: node .agents/skills/chi-huy/scripts/thung-rac.cjs hoan-tac ${batch}`);
}

function listBatches() {
  if (!fs.existsSync(binRoot)) return [];
  return fs.readdirSync(binRoot).filter((n) => fs.existsSync(path.join(binRoot, n, 'manifest.json'))).sort();
}

function hoanTac(args) {
  const batches = listBatches();
  if (!args[0]) {
    if (!batches.length) { console.log('Thùng rác trống.'); return; }
    batches.forEach((b) => { const mf = JSON.parse(fs.readFileSync(path.join(binRoot, b, 'manifest.json'), 'utf8')); console.log(`${b}  ${mf.items.length} file  ${mb(mf.items.reduce((a, i) => a + i.size, 0))} MB`); });
    return;
  }
  if (!batches.includes(args[0])) die('Không có lô: ' + args[0]);
  const dir = path.join(binRoot, args[0]);
  const mf = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  let back = 0;
  for (const it of mf.items) {
    const src = path.join(dir, ...it.path.split('/'));
    if (!fs.existsSync(src)) continue;
    if (fs.existsSync(abs(it.path))) { console.log('BỎ QUA (chỗ cũ đã có file): ' + it.path); continue; }
    moveFile(src, abs(it.path));
    back += 1;
  }
  console.log(`ĐÃ HOÀN TÁC ${back}/${mf.items.length} file từ lô ${args[0]}.`);
}

function doThung(args) {
  const batches = listBatches();
  if (!args[0] || !batches.includes(args[0])) die('Cần tên lô hợp lệ. Xem: hoan-tac (không tham số).');
  if (!args.includes('--chac-chan')) die('Xóa hẳn không hoàn tác được. Thêm --chac-chan nếu chủ dự án đã cho phép.');
  fs.rmSync(path.join(binRoot, args[0]), { recursive: true, force: true });
  console.log('ĐÃ XÓA HẲN lô ' + args[0]);
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === 'quet') quet();
else if (cmd === 'don') don(rest);
else if (cmd === 'hoan-tac') hoanTac(rest);
else if (cmd === 'do-thung') doThung(rest);
else console.log('Dùng: quet | don <nhom|file|tat-ca> [--dry] [--bo=chuỗi] | hoan-tac [lô] | do-thung <lô> --chac-chan');
