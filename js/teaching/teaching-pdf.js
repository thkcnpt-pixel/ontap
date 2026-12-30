/* ==========================================================================
   js/teaching/teaching-pdf.js — Xuất PDF Thực (Đề + Lời giải + Nét viết) (CH-03 PRO · GĐ3)
   - Tạo tệp nhị phân `%PDF-1.4` hợp lệ 100% phía trình duyệt, KHÔNG cần thư viện
     ngoài, KHÔNG tốn phí, hoạt động 100% ngoại tuyến.
   - Dựng từng trang bài giảng (đề bài / lý thuyết, đáp án & các bước giải,
     nét viết trên slide và nét bảng viết vô hạn) lên Canvas độ phân giải cao
     rồi đóng gói trực tiếp thành trang JPEG XObject trong tệp PDF chuẩn A4.
   Dev by Thkc
   ========================================================================== */

import { STAGE_WIDTH, STAGE_HEIGHT, formatAnswerSummaryForTeacher } from './teaching-model.js';
import { renderStrokesToCanvas } from './teaching-board.js';

const PAGE_W_PX = 1240; // ~150 DPI A4 Portrait
const PAGE_H_PX = 1754;
const PDF_W_PT = 595.28; // A4 width in PostScript points
const PDF_H_PT = 841.89; // A4 height in PostScript points

/**
 * Làm đẹp công thức LaTeX cơ bản thành văn bản Unicode dễ đọc khi vẽ lên Canvas PDF.
 * @param {string} raw
 * @returns {string}
 */
export function prettifyMathTextForPdf(raw) {
  let s = String(raw || '');
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, '$1').replace(/\$([^$]+)\$/g, '$1');
  s = s.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)');
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, '√($1)');
  s = s.replace(/\\int_\{?([^\s{}^]+)\}?\^\{?([^\s{}]+)\}?/g, '∫[$1→$2]');
  s = s.replace(/\\int/g, '∫');
  s = s.replace(/\\lim_\{([^{}]+)\}/g, 'lim($1)');
  s = s.replace(/\\overrightarrow\{([^{}]+)\}/g, '→$1');
  s = s.replace(/\\mathbb\{R\}/g, 'ℝ').replace(/\\mathbb\{Z\}/g, 'ℤ').replace(/\\mathbb\{N\}/g, 'ℕ');
  s = s.replace(/\\left|\\right|\\,|\\;|\\text\{([^{}]+)\}/g, (_, t) => t || '');
  s = s.replace(/\\pi\b/g, 'π').replace(/\\alpha\b/g, 'α').replace(/\\beta\b/g, 'β').replace(/\\Delta\b/g, 'Δ').replace(/\\omega\b/g, 'ω');
  s = s.replace(/\\le\b/g, '≤').replace(/\\ge\b/g, '≥').replace(/\\ne\b/g, '≠').replace(/\\infty\b/g, '∞').replace(/\\cdot\b/g, '·').replace(/\\times\b/g, '×');
  s = s.replace(/\\Leftrightarrow\b/g, '⇔').replace(/\\Rightarrow\b/g, '⇒').replace(/\\to\b/g, '→').replace(/\\in\b/g, '∈');
  s = s.replace(/\^2\b/g, '²').replace(/\^3\b/g, '³').replace(/\^\{2\}/g, '²').replace(/\^\{3\}/g, '³');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  return s.replace(/[ \t]+/g, ' ').trim();
}

function wrapTextLines(ctx, text, maxWidth) {
  const paragraphs = String(text || '').split(/\r?\n/);
  const lines = [];
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const w of words) {
      const test = current ? `${current} ${w}` : w;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) lines.push(current);
        current = w;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Chuẩn hóa tập nét vẽ (bao gồm cả bảng viết vô hạn có tọa độ âm hoặc >1) vào hộp [0..1]
 * để hiển thị trọn vẹn nét viết trong khung PDF mà không bị cắt mất nét.
 */
function normalizeStrokesIntoBox(strokes) {
  const list = Array.isArray(strokes) ? strokes.filter((s) => Array.isArray(s?.points) && s.points.length) : [];
  if (!list.length) return [];
  let minX = 0;
  let maxX = 1;
  let minY = 0;
  let maxY = 1;
  for (const st of list) {
    for (const pt of st.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const pad = 0.04;
  const scale = (1 - pad * 2) / Math.max(spanX, spanY);
  const offX = pad + ((1 - pad * 2) - spanX * scale) / 2;
  const offY = pad + ((1 - pad * 2) - spanY * scale) / 2;

  return list.map((st) => ({
    ...st,
    color: st.color === '#f8fafc' || st.color === '#ffffff' ? '#0f172a' : st.color,
    widthRatio: Math.max(0.0022, (Number(st.widthRatio) || 0.0035) * Math.max(0.7, scale)),
    points: st.points.map((pt) => ({
      x: offX + (pt.x - minX) * scale,
      y: offY + (pt.y - minY) * scale,
      p: pt.p ?? 0.5,
    })),
  }));
}

function renderSlideToCanvasPage(deck, slide, idx, total, opts) {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W_PX;
  canvas.height = PAGE_H_PX;
  const ctx = canvas.getContext('2d');

  // Nền giấy trắng chuẩn in
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, PAGE_W_PX, PAGE_H_PX);

  const margin = 72;
  const contentW = PAGE_W_PX - margin * 2;
  let y = 64;

  // Header
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 28px "Segoe UI", Arial, sans-serif';
  ctx.fillText(String(deck?.title || 'Bài giảng ONTAP').slice(0, 68), margin, y);

  ctx.fillStyle = '#475569';
  ctx.font = '600 20px "Segoe UI", Arial, sans-serif';
  const pageTag = `Trang ${idx + 1} / ${total}`;
  const tagW = ctx.measureText(pageTag).width;
  ctx.fillText(pageTag, PAGE_W_PX - margin - tagW, y);
  y += 18;

  if (opts.className) {
    ctx.fillStyle = '#059669';
    ctx.font = '600 18px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`Lớp: ${opts.className} · Ngày xuất: ${new Date().toLocaleDateString('vi-VN')}`, margin, y + 18);
    y += 30;
  }

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(margin, y + 8);
  ctx.lineTo(PAGE_W_PX - margin, y + 8);
  ctx.stroke();
  y += 40;

  // Slide Title Badge
  const badgeText = slide.kind === 'theory' ? 'LÝ THUYẾT' : `PHẦN ${slide.part || 1}`;
  ctx.fillStyle = '#d1fae5';
  drawRoundedRect(ctx, margin, y - 24, 150, 34, 8);
  ctx.fill();
  ctx.fillStyle = '#065f46';
  ctx.font = 'bold 18px "Segoe UI", Arial, sans-serif';
  ctx.fillText(badgeText, margin + 16, y - 1);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px "Segoe UI", Arial, sans-serif';
  ctx.fillText(prettifyMathTextForPdf(slide.title || `Trang ${idx + 1}`).slice(0, 60), margin + 168, y);
  y += 38;

  // 1) Phần Đề bài / Nội dung lý thuyết (kèm Dữ kiện chung nếu có)
  if (opts.includeQuestion !== false) {
    if (slide.kind === 'question' && slide.stimulus && (slide.stimulus.title || slide.stimulus.content || slide.stimulus.instruction)) {
      const stimText = [slide.stimulus.instruction, slide.stimulus.title, slide.stimulus.content].filter(Boolean).join('\n');
      ctx.font = '19px "Segoe UI", Arial, sans-serif';
      const stimLines = wrapTextLines(ctx, prettifyMathTextForPdf(stimText), contentW - 28).slice(0, 8);
      if (stimLines.length) {
        const sBoxH = 32 + stimLines.length * 25;
        ctx.fillStyle = '#f8fafc';
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.5;
        drawRoundedRect(ctx, margin, y - 16, contentW, sBoxH, 10);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0369a1';
        ctx.font = 'bold 16px "Segoe UI", Arial, sans-serif';
        ctx.fillText('DỮ KIỆN CHUNG', margin + 14, y + 6);
        ctx.fillStyle = '#334155';
        ctx.font = '19px "Segoe UI", Arial, sans-serif';
        let syStim = y + 32;
        for (const sl of stimLines) {
          ctx.fillText(sl, margin + 14, syStim);
          syStim += 25;
        }
        y = y - 16 + sBoxH + 26;
      }
    }
    ctx.fillStyle = '#1e293b';
    ctx.font = '23px "Segoe UI", Arial, sans-serif';
    const bodyRaw = slide.kind === 'theory'
      ? [slide.body, slide.formula ? `Công thức: ${slide.formula}` : ''].filter(Boolean).join('\n')
      : (slide.stem || '');
    const stemLines = wrapTextLines(ctx, prettifyMathTextForPdf(bodyRaw), contentW);
    for (const line of stemLines.slice(0, 14)) {
      ctx.fillText(line, margin, y);
      y += 32;
    }
    y += 10;

    if (slide.kind === 'question' && slide.questionType === 'mcq' && Array.isArray(slide.options)) {
      ctx.font = '21px "Segoe UI", Arial, sans-serif';
      for (const opt of slide.options) {
        const isCorrect = opts.includeSolution && Number.isInteger(slide.answer) && opt.index === slide.answer;
        const txt = `${opt.label}. ${prettifyMathTextForPdf(opt.text || '')}${isCorrect ? '  [✓ Đáp án đúng]' : ''}`;
        ctx.fillStyle = isCorrect ? '#047857' : '#334155';
        const lines = wrapTextLines(ctx, txt, contentW - 24);
        for (const l of lines.slice(0, 3)) {
          ctx.fillText(l, margin + 18, y);
          y += 28;
        }
      }
      y += 8;
    } else if (slide.kind === 'question' && slide.questionType === 'truefalse' && Array.isArray(slide.statements)) {
      ctx.font = '21px "Segoe UI", Arial, sans-serif';
      const ansMap = slide.answer && typeof slide.answer === 'object' ? slide.answer : {};
      for (const st of slide.statements) {
        const truth = opts.includeSolution && typeof ansMap[st.id] === 'boolean'
          ? (ansMap[st.id] ? ' [Đúng]' : ' [Sai]')
          : '';
        ctx.fillStyle = '#334155';
        const lines = wrapTextLines(ctx, `${st.id}) ${prettifyMathTextForPdf(st.text || '')}${truth}`, contentW - 24);
        for (const l of lines.slice(0, 3)) {
          ctx.fillText(l, margin + 18, y);
          y += 28;
        }
      }
      y += 8;
    }

    const ggbList = Array.isArray(slide.ggbFigures) && slide.ggbFigures.length
      ? slide.ggbFigures
      : (slide.geogebra ? [slide.geogebra] : []);
    if (ggbList.length) {
      ctx.fillStyle = '#0369a1';
      ctx.font = 'italic 19px "Segoe UI", Arial, sans-serif';
      ctx.fillText(`Mô hình GeoGebra đi kèm (${ggbList.length}): ${ggbList.map((g) => g.title || 'GeoGebra').join(' · ')}`.slice(0, 95), margin, y);
      y += 30;
    }
  }

  // 2) Phần Lời giải / Đáp án / Các bước giải
  if (opts.includeSolution) {
    const answerSum = formatAnswerSummaryForTeacher(slide);
    const steps = Array.isArray(slide.steps) && slide.steps.length
      ? slide.steps
      : (slide.explanation ? [slide.explanation] : []);

    const solTop = y;
    const solLines = [];
    if (slide.kind === 'question') solLines.push(answerSum);
    if (slide.hint) solLines.push(`Gợi ý: ${prettifyMathTextForPdf(slide.hint)}`);
    steps.forEach((st, i) => solLines.push(`Bước ${i + 1}: ${prettifyMathTextForPdf(st)}`));

    if (solLines.length) {
      ctx.font = '20px "Segoe UI", Arial, sans-serif';
      const wrapped = [];
      for (const item of solLines) {
        wrapped.push(...wrapTextLines(ctx, item, contentW - 36));
      }
      const clipped = wrapped.slice(0, 12);
      const boxH = 44 + clipped.length * 27;
      ctx.fillStyle = '#f0fdf4';
      ctx.strokeStyle = '#86efac';
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, margin, solTop, contentW, boxH, 12);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#065f46';
      ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
      ctx.fillText('ĐÁP ÁN & HƯỚNG DẪN GIẢI', margin + 18, solTop + 30);

      ctx.fillStyle = '#1e293b';
      ctx.font = '19px "Segoe UI", Arial, sans-serif';
      let sy = solTop + 58;
      for (const line of clipped) {
        ctx.fillText(line, margin + 18, sy);
        sy += 27;
      }
      y = solTop + boxH + 26;
    }
  }

  // 3) Phần Nét viết bảng (Slide Ink + Infinite Board Ink + GeoGebra Annotations)
  if (opts.includeInk) {
    const allStrokes = [
      ...(Array.isArray(slide.strokes) ? slide.strokes : []),
      ...(Array.isArray(slide.boardStrokes) ? slide.boardStrokes : []),
      ...(Array.isArray(slide.scratchpadStrokes) ? slide.scratchpadStrokes : []),
    ];
    const remainingH = PAGE_H_PX - y - 90;
    const inkBoxH = Math.max(260, Math.min(540, remainingH));
    const inkBoxW = contentW;

    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, margin, y, inkBoxW, inkBoxH, 12);
    ctx.fill();
    ctx.stroke();

    // Kẻ ô ly nhạt nền bảng trong PDF
    ctx.save();
    ctx.beginPath();
    ctx.rect(margin + 2, y + 36, inkBoxW - 4, inkBoxH - 38);
    ctx.clip();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    for (let gx = margin + 28; gx < margin + inkBoxW; gx += 28) {
      ctx.beginPath();
      ctx.moveTo(gx, y + 36);
      ctx.lineTo(gx, y + inkBoxH);
      ctx.stroke();
    }
    for (let gy = y + 64; gy < y + inkBoxH; gy += 28) {
      ctx.beginPath();
      ctx.moveTo(margin, gy);
      ctx.lineTo(margin + inkBoxW, gy);
      ctx.stroke();
    }
    ctx.restore();

    ctx.fillStyle = '#334155';
    ctx.font = 'bold 18px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`BẢNG VIẾT & GHI CHÚ TRÌNH CHIẾU (${allStrokes.length} nét)`, margin + 16, y + 26);

    if (allStrokes.length > 0) {
      const inkCanvas = document.createElement('canvas');
      inkCanvas.width = inkBoxW - 16;
      inkCanvas.height = inkBoxH - 46;
      const inkCtx = inkCanvas.getContext('2d');
      const normalized = normalizeStrokesIntoBox(allStrokes);
      renderStrokesToCanvas(inkCtx, normalized, inkCanvas.width, inkCanvas.height, null);
      ctx.drawImage(inkCanvas, margin + 8, y + 38);
    } else {
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'italic 18px "Segoe UI", Arial, sans-serif';
      ctx.fillText('Chưa có nét viết tay trên trang này.', margin + 18, y + 74);
    }
  }

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = '16px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Xuất cục bộ từ Không Gian Giảng Dạy ONTAP · Dev by Thkc', margin, PAGE_H_PX - 34);

  return canvas;
}

function dataUrlToUint8Array(dataUrl) {
  const idx = dataUrl.indexOf(',');
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Đóng gói mảng ảnh JPEG thành tệp nhị phân `%PDF-1.4` hợp lệ (chuẩn xref).
 * @param {Array<{ jpegBytes: Uint8Array, width: number, height: number }>} pages
 * @returns {Uint8Array}
 */
export function buildBinaryPdfFromJpegPages(pages) {
  const encoder = new TextEncoder();
  const chunks = [];
  let offset = 0;
  const offsets = [0]; // object 0 free entry

  const pushStr = (s) => {
    const b = encoder.encode(s);
    chunks.push(b);
    offset += b.length;
  };
  const pushBytes = (b) => {
    chunks.push(b);
    offset += b.length;
  };

  // Header + binary comment
  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const n = pages.length;
  // Object IDs:
  // 1: Catalog
  // 2: Pages
  // For page i (0..n-1):
  //   imgId = 3 + i*3
  //   contentId = 4 + i*3
  //   pageId = 5 + i*3
  const pageIds = [];
  for (let i = 0; i < n; i += 1) pageIds.push(5 + i * 3);

  // Obj 1: Catalog
  offsets.push(offset);
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Obj 2: Pages
  offsets.push(offset);
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${n} >>\nendobj\n`);

  for (let i = 0; i < n; i += 1) {
    const pg = pages[i];
    const imgId = 3 + i * 3;
    const contentId = 4 + i * 3;
    const pageId = 5 + i * 3;

    // Image XObject
    offsets.push(offset);
    pushStr(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pg.width} /Height ${pg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(pg.jpegBytes);
    pushStr('\nendstream\nendobj\n');

    // Content Stream
    const contentStr = `q\n${PDF_W_PT.toFixed(2)} 0 0 ${PDF_H_PT.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = encoder.encode(contentStr);
    offsets.push(offset);
    pushStr(`${contentId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
    pushBytes(contentBytes);
    pushStr('endstream\nendobj\n');

    // Page Object
    offsets.push(offset);
    pushStr(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_W_PT.toFixed(2)} ${PDF_H_PT.toFixed(2)}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
  }

  const xrefOffset = offset;
  const totalObjs = offsets.length;
  pushStr(`xref\n0 ${totalObjs}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < totalObjs; i += 1) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Xuất bài giảng (đề, lời giải, nét viết) thành tệp `.pdf` thực sự và tùy chọn kích hoạt tải xuống.
 * @param {Object} deck
 * @param {{
 *   includeQuestion?: boolean,
 *   includeSolution?: boolean,
 *   includeInk?: boolean,
 *   className?: string,
 *   slideIndices?: number[],
 *   download?: boolean
 * }} [opts]
 * @returns {Promise<{ blob: Blob, bytes: Uint8Array, pageCount: number, filename: string, header: string }>}
 */
export async function exportDeckToPdf(deck, opts = {}) {
  const slides = Array.isArray(deck?.slides) ? deck.slides : [];
  if (!slides.length) throw new Error('Bài giảng chưa có trang nào để xuất PDF.');

  const indices = Array.isArray(opts.slideIndices) && opts.slideIndices.length
    ? opts.slideIndices.filter((i) => i >= 0 && i < slides.length)
    : slides.map((_, i) => i);

  const pages = [];
  for (const idx of indices) {
    const canvas = renderSlideToCanvasPage(deck, slides[idx], idx, slides.length, {
      includeQuestion: opts.includeQuestion !== false,
      includeSolution: opts.includeSolution !== false,
      includeInk: opts.includeInk !== false,
      className: opts.className || '',
    });
    const jpegUrl = canvas.toDataURL('image/jpeg', 0.88);
    pages.push({
      jpegBytes: dataUrlToUint8Array(jpegUrl),
      width: canvas.width,
      height: canvas.height,
    });
  }

  const bytes = buildBinaryPdfFromJpegPages(pages);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const safeName = String(deck.title || 'bai-giang')
    .replace(/Đ/g, 'D').replace(/đ/g, 'd')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'bai-giang';
  const filename = `${safeName}-${Date.now().toString(36)}.pdf`;

  if (opts.download !== false && typeof document !== 'undefined' && typeof URL !== 'undefined') {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    }, 3000);
  }

  const header = new TextDecoder().decode(bytes.slice(0, 8));
  return { blob, bytes, pageCount: pages.length, filename, header };
}
