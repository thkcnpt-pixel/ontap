/* ==========================================================================
   js/teaching/teaching-board.js — Bảng viết vô hạn, Dụng cụ hình học & Laser (CH-03 PRO · GĐ1)
   - Hỗ trợ 2 chế độ:
     1) Overlay trên Slide 1280×720 (`infinite: false`) — tọa độ chuẩn hóa [0..1].
     2) Bảng viết vô hạn theo câu (`infinite: true`) — hệ tọa độ thế giới
        (world space) kéo/phóng vô hạn mọi hướng, nền Đen / Xanh / Trắng / Ô ly.
   - Hỗ trợ Chuột, Cảm ứng (Touch), Bút cảm ứng (Pen) + Chống tì tay nâng cao
     (nhận diện vùng chạm lòng bàn tay `width/height > 28px`, khóa touch 900ms
     sau nét bút, công tắc Chỉ nhận bút).
   - Công cụ: Con trỏ, Kéo bảng (Pan), Bút, Highlight, Laser (vệt sáng tự tắt,
     không lưu thành nét), Tẩy nét, Hình học, Dụng cụ tương tác (Thước kẻ bắt
     thẳng nét, Compa vẽ cung/đường tròn, Thước đo góc đo & vẽ góc).
   Dev by Thkc
   ========================================================================== */

import { makeLocalId, STAGE_WIDTH, STAGE_HEIGHT } from './teaching-model.js';

export const PEN_COLORS = [
  { id: 'red', label: 'Đỏ', hex: '#ef4444' },
  { id: 'blue', label: 'Xanh dương', hex: '#3b82f6' },
  { id: 'emerald', label: 'Xanh lá', hex: '#10b981' },
  { id: 'amber', label: 'Vàng cam', hex: '#f59e0b' },
  { id: 'violet', label: 'Tím', hex: '#a855f7' },
  { id: 'ink', label: 'Trắng sáng', hex: '#f8fafc' },
  { id: 'dark', label: 'Đen đậm', hex: '#0f172a' },
];

export const PEN_SIZES = [
  { id: 'xs', label: 'Mảnh', px: 2.5 },
  { id: 'sm', label: 'Vừa', px: 4.5 },
  { id: 'md', label: 'Đậm', px: 7.5 },
  { id: 'lg', label: 'Rất đậm', px: 12 },
];

export function createDefaultInstruments() {
  return {
    ruler: { visible: false, x: 0.5, y: 0.55, angle: 0, length: 0.42 },
    compass: { visible: false, cx: 0.5, cy: 0.48, radius: 0.16, angle: 0 },
    protractor: { visible: false, cx: 0.5, cy: 0.62, radius: 0.19, angle: 0, measureDeg: 60 },
  };
}

/**
 * Chuyển tọa độ màn hình sang tọa độ chuẩn hóa [0..1, 0..1] (hoặc world coords khi infinite).
 */
export function normalizePointerToStage(clientX, clientY, rect, camera = null) {
  const w = rect?.width > 0 ? rect.width : STAGE_WIDTH;
  const h = rect?.height > 0 ? rect.height : STAGE_HEIGHT;
  const sx = (clientX - (rect?.left || 0)) / w;
  const sy = (clientY - (rect?.top || 0)) / h;
  if (!camera) return { x: sx, y: sy };
  const zoom = Number(camera.zoom) > 0 ? Number(camera.zoom) : 1;
  return {
    x: (sx - (Number(camera.x) || 0) / STAGE_WIDTH) / zoom,
    y: (sy - (Number(camera.y) || 0) / STAGE_HEIGHT) / zoom,
  };
}

export function denormalizeStagePoint(pt, width, height) {
  return {
    x: (Number(pt?.x) || 0) * width,
    y: (Number(pt?.y) || 0) * height,
  };
}

function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-10) {
    return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

export function hitTestStrokeNormalized(stroke, nx, ny, radiusNorm = 0.018) {
  const pts = Array.isArray(stroke?.points) ? stroke.points : [];
  if (!pts.length) return false;
  const extra = (Number(stroke.widthRatio) || 0.003) * 1.4;
  const r = radiusNorm + extra;
  const rSq = r * r;

  if (stroke.tool === 'shape' && pts.length >= 2) {
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (stroke.shape === 'rect') {
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      return (
        pointToSegmentDistSq(nx, ny, minX, minY, maxX, minY) <= rSq ||
        pointToSegmentDistSq(nx, ny, maxX, minY, maxX, maxY) <= rSq ||
        pointToSegmentDistSq(nx, ny, maxX, maxY, minX, maxY) <= rSq ||
        pointToSegmentDistSq(nx, ny, minX, maxY, minX, minY) <= rSq
      );
    }
    if (stroke.shape === 'circle') {
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const rx = Math.max(Math.abs(b.x - a.x) / 2, 0.005);
      const ry = Math.max(Math.abs(b.y - a.y) / 2, 0.005);
      const normDist = Math.hypot((nx - cx) / rx, (ny - cy) / ry);
      return Math.abs(normDist - 1) * Math.min(rx, ry) <= r;
    }
    if (stroke.shape === 'axes') {
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      return (
        pointToSegmentDistSq(nx, ny, minX, cy, maxX, cy) <= rSq ||
        pointToSegmentDistSq(nx, ny, cx, minY, cx, maxY) <= rSq
      );
    }
    return pointToSegmentDistSq(nx, ny, a.x, a.y, b.x, b.y) <= rSq;
  }

  if (pts.length === 1) {
    const dx = nx - pts[0].x;
    const dy = ny - pts[0].y;
    return dx * dx + dy * dy <= rSq;
  }

  for (let i = 1; i < pts.length; i += 1) {
    if (pointToSegmentDistSq(nx, ny, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= rSq) {
      return true;
    }
  }
  return false;
}

/**
 * Vẽ nền bảng viết vô hạn (Đen / Xanh / Trắng / Ô ly) di chuyển mượt theo camera.
 */
export function renderBoardBackground(ctx, width, height, bg = 'grid', camera = { x: 0, y: 0, zoom: 1 }) {
  const fills = {
    dark: '#0f172a',
    green: '#143628',
    white: '#ffffff',
    grid: '#f8fafc',
  };
  ctx.save();
  ctx.fillStyle = fills[bg] || fills.grid;
  ctx.fillRect(0, 0, width, height);

  if (bg === 'grid' || bg === 'green' || bg === 'dark') {
    const zoom = Number(camera?.zoom) > 0 ? Number(camera.zoom) : 1;
    const scaleX = width / STAGE_WIDTH;
    const scaleY = height / STAGE_HEIGHT;
    const stepX = Math.max(12, 32 * scaleX * zoom);
    const stepY = Math.max(12, 32 * scaleY * zoom);
    const offX = ((Number(camera?.x) || 0) * scaleX) % stepX;
    const offY = ((Number(camera?.y) || 0) * scaleY) % stepY;

    if (bg === 'grid') {
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = offX; x < width; x += stepX) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      for (let y = offY; y < height; y += stepY) {
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();
    } else if (bg === 'dark' || bg === 'green') {
      // Lưới chấm mờ tinh tế hỗ trợ định hướng khi kéo bảng vô hạn
      ctx.fillStyle = bg === 'green' ? 'rgba(255,255,255,0.08)' : 'rgba(148,163,184,0.12)';
      for (let x = offX; x < width; x += stepX * 2) {
        for (let y = offY; y < height; y += stepY * 2) {
          ctx.fillRect(x, y, 2, 2);
        }
      }
    }
  }
  ctx.restore();
}

/**
 * Vẽ tia Laser phát sáng và vệt mờ tự tắt (không lưu vào nét bảng).
 */
export function renderLaserOverlay(ctx, laserPoints, width, height) {
  const pts = Array.isArray(laserPoints) ? laserPoints : [];
  if (!pts.length) return;
  const now = Date.now();
  const active = pts.filter((p) => !p.t || now - p.t < 750);
  if (!active.length) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 1; i < active.length; i += 1) {
    const p0 = denormalizeStagePoint(active[i - 1], width, height);
    const p1 = denormalizeStagePoint(active[i], width, height);
    const age = active[i].t ? Math.max(0, 1 - (now - active[i].t) / 700) : (i / active.length);
    ctx.strokeStyle = `rgba(239, 68, 68, ${(age * 0.78).toFixed(3)})`;
    ctx.lineWidth = Math.max(3, width * 0.0045 * age);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.lineTo(p1.x, p1.y);
    ctx.stroke();
  }
  const head = denormalizeStagePoint(active[active.length - 1], width, height);
  const r = Math.max(7, width * 0.0075);
  const grad = ctx.createRadialGradient(head.x, head.y, 1, head.x, head.y, r * 2.2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
  grad.addColorStop(0.35, 'rgba(239, 68, 68, 0.95)');
  grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(head.x, head.y, r * 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Vẽ các dụng cụ hình học tương tác: Thước kẻ, Compa, Thước đo góc.
 */
export function renderGeometryInstruments(ctx, instruments, width, height) {
  if (!instruments || typeof instruments !== 'object') return;
  const aspect = width / Math.max(1, height);

  // 1) Thước kẻ (Ruler)
  if (instruments.ruler?.visible) {
    const r = instruments.ruler;
    const cx = r.x * width;
    const cy = r.y * height;
    const lenPx = Math.max(180, (r.length || 0.42) * width);
    const thickPx = Math.max(46, height * 0.072);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(r.angle || 0);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.24)';
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.fillRect(-lenPx / 2, 0, lenPx, thickPx);
    ctx.strokeRect(-lenPx / 2, 0, lenPx, thickPx);

    // Mép vẽ trên cùng đậm rõ
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-lenPx / 2, 0);
    ctx.lineTo(lenPx / 2, 0);
    ctx.stroke();

    // Vạch chia cm / mm
    const cmCount = 12;
    const pxPerCm = lenPx / cmCount;
    ctx.strokeStyle = '#92400e';
    ctx.fillStyle = '#92400e';
    ctx.font = `bold ${Math.max(11, Math.round(thickPx * 0.24))}px sans-serif`;
    for (let i = 0; i <= cmCount * 2; i += 1) {
      const tx = -lenPx / 2 + (i * pxPerCm) / 2;
      const isCm = i % 2 === 0;
      const tickH = isCm ? thickPx * 0.36 : thickPx * 0.2;
      ctx.beginPath();
      ctx.moveTo(tx, 0);
      ctx.lineTo(tx, tickH);
      ctx.stroke();
      if (isCm && i > 0 && i < cmCount * 2) {
        ctx.fillText(String(i / 2), tx - 4, tickH + 14);
      }
    }

    // Tay xoay ở đầu phải thước
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(lenPx / 2 - 14, thickPx / 2, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText('↻', lenPx / 2 - 18, thickPx / 2 + 4);
    ctx.restore();
  }

  // 2) Compa (Compass)
  if (instruments.compass?.visible) {
    const c = instruments.compass;
    const cx = c.cx * width;
    const cy = c.cy * height;
    const radPx = Math.max(36, (c.radius || 0.16) * width);
    const ang = c.angle || 0;
    const tipX = cx + Math.cos(ang) * radPx;
    const tipY = cy + Math.sin(ang) * radPx;

    ctx.save();
    // Vòng quỹ đạo nét đứt
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, radPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Hai chân compa (đỉnh trên cùng)
    const apexX = (cx + tipX) / 2 - Math.sin(ang) * 42;
    const apexY = (cy + tipY) / 2 - Math.max(48, radPx * 0.42);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(apexX, apexY);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();

    // Tâm kim (kéo di chuyển compa)
    ctx.fillStyle = '#3b82f6';
    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Đầu bút compa (kéo xoay để vẽ cung/đường tròn)
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(tipX, tipY, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // Nút chỉnh bán kính ở giữa
    const midX = cx + Math.cos(ang) * (radPx * 0.55);
    const midY = cy + Math.sin(ang) * (radPx * 0.55);
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(midX, midY, 8, 0, Math.PI * 2);
    ctx.fill();

    // Nhãn bán kính
    ctx.fillStyle = '#10b981';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(`R = ${(c.radius * 20).toFixed(1)} cm`, cx + 14, cy - 12);
    ctx.restore();
  }

  // 3) Thước đo góc (Protractor)
  if (instruments.protractor?.visible) {
    const p = instruments.protractor;
    const cx = p.cx * width;
    const cy = p.cy * height;
    const radPx = Math.max(85, (p.radius || 0.19) * width);
    const baseAng = p.angle || 0;
    const deg = Math.max(0, Math.min(180, Number(p.measureDeg) || 60));

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(baseAng);

    // Nửa hình tròn trong suốt
    ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, radPx, Math.PI, 0, false);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Vạch độ 0..180
    ctx.font = '11px sans-serif';
    ctx.fillStyle = '#0369a1';
    for (let d = 0; d <= 180; d += 10) {
      const a = -d * (Math.PI / 180);
      const inner = d % 30 === 0 ? radPx * 0.8 : radPx * 0.88;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * radPx, Math.sin(a) * radPx);
      ctx.stroke();
      if (d % 30 === 0) {
        const lx = Math.cos(a) * (radPx * 0.66) - 10;
        const ly = Math.sin(a) * (radPx * 0.66) + 4;
        ctx.fillText(`${d}°`, lx, ly);
      }
    }

    // Tia đo góc hiện tại
    const mRad = -deg * (Math.PI / 180);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(mRad) * (radPx + 14), Math.sin(mRad) * (radPx + 14));
    ctx.stroke();

    // Tay kéo góc
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(Math.cos(mRad) * radPx, Math.sin(mRad) * radPx, 10, 0, Math.PI * 2);
    ctx.fill();

    // Tâm thước đo góc (kéo di chuyển)
    ctx.fillStyle = '#0284c7';
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.fill();

    // Nhãn số đo góc
    ctx.fillStyle = '#ef4444';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`${Math.round(deg)}°`, -16, -radPx * 0.32);

    ctx.restore();
  }
  void aspect;
}

/**
 * Vẽ toàn bộ bảng (nền nếu infinite + nét viết + laser + dụng cụ hình học).
 */
export function renderBoardSurface(ctx, width, height, {
  infinite = false,
  bg = 'grid',
  camera = { x: 0, y: 0, zoom: 1 },
  strokes = [],
  liveStroke = null,
  laserPoints = [],
  instruments = null,
} = {}) {
  if (!ctx || width <= 0 || height <= 0) return;
  ctx.clearRect(0, 0, width, height);

  if (infinite) {
    renderBoardBackground(ctx, width, height, bg, camera);
    ctx.save();
    const zoom = Number(camera?.zoom) > 0 ? Number(camera.zoom) : 1;
    const scaleX = width / STAGE_WIDTH;
    const scaleY = height / STAGE_HEIGHT;
    ctx.translate((Number(camera?.x) || 0) * scaleX, (Number(camera?.y) || 0) * scaleY);
    ctx.scale(zoom, zoom);
    const list = Array.isArray(strokes) ? strokes : [];
    for (const st of list) drawSingleStroke(ctx, st, width, height);
    if (liveStroke) drawSingleStroke(ctx, liveStroke, width, height);
    renderLaserOverlay(ctx, laserPoints, width, height);
    renderGeometryInstruments(ctx, instruments, width, height);
    ctx.restore();
    return;
  }

  const list = Array.isArray(strokes) ? strokes : [];
  for (const st of list) drawSingleStroke(ctx, st, width, height);
  if (liveStroke) drawSingleStroke(ctx, liveStroke, width, height);
  renderLaserOverlay(ctx, laserPoints, width, height);
  renderGeometryInstruments(ctx, instruments, width, height);
}

/**
 * Giữ tương thích ngược cho các lệnh gọi cũ `renderStrokesToCanvas(...)`.
 */
export function renderStrokesToCanvas(ctx, strokes, width, height, liveStroke = null) {
  renderBoardSurface(ctx, width, height, { infinite: false, strokes, liveStroke });
}

function drawSingleStroke(ctx, st, width, height) {
  const pts = Array.isArray(st?.points) ? st.points : [];
  if (!pts.length) return;

  const lineW = Math.max(1.2, (Number(st.widthRatio) || 0.003) * width);
  ctx.save();
  ctx.strokeStyle = st.color || '#ef4444';
  ctx.fillStyle = st.color || '#ef4444';
  ctx.globalAlpha = Number.isFinite(Number(st.alpha)) ? Number(st.alpha) : 1;
  ctx.lineWidth = lineW;
  ctx.lineJoin = 'round';
  ctx.lineCap = st.tool === 'highlighter' ? 'butt' : 'round';

  if (st.tool === 'shape' && pts.length >= 2) {
    drawShape(ctx, st.shape || 'line', pts[0], pts[pts.length - 1], width, height, lineW);
    ctx.restore();
    return;
  }

  if (pts.length === 1) {
    const p0 = denormalizeStagePoint(pts[0], width, height);
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, lineW / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  const p0 = denormalizeStagePoint(pts[0], width, height);
  ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i < pts.length - 1; i += 1) {
    const pi = denormalizeStagePoint(pts[i], width, height);
    const pn = denormalizeStagePoint(pts[i + 1], width, height);
    const midX = (pi.x + pn.x) / 2;
    const midY = (pi.y + pn.y) / 2;
    ctx.quadraticCurveTo(pi.x, pi.y, midX, midY);
  }
  const last = denormalizeStagePoint(pts[pts.length - 1], width, height);
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

function drawArrowHead(ctx, x1, y1, x2, y2, headLen) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
  ctx.stroke();
}

function drawShape(ctx, shape, pStart, pEnd, width, height, lineW) {
  const a = denormalizeStagePoint(pStart, width, height);
  const b = denormalizeStagePoint(pEnd, width, height);

  if (shape === 'dashed') {
    ctx.setLineDash([lineW * 3, lineW * 2]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    return;
  }
  if (shape === 'line') {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    return;
  }
  if (shape === 'arrow') {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    drawArrowHead(ctx, a.x, a.y, b.x, b.y, Math.max(12, lineW * 3.8));
    return;
  }
  if (shape === 'rect') {
    ctx.beginPath();
    ctx.strokeRect(
      Math.min(a.x, b.x),
      Math.min(a.y, b.y),
      Math.abs(b.x - a.x),
      Math.abs(b.y - a.y)
    );
    return;
  }
  if (shape === 'circle') {
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const rx = Math.max(1, Math.abs(b.x - a.x) / 2);
    const ry = Math.max(1, Math.abs(b.y - a.y) / 2);
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    return;
  }
  if (shape === 'axes') {
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const head = Math.max(10, lineW * 3.2);
    ctx.beginPath();
    ctx.moveTo(minX, cy);
    ctx.lineTo(maxX, cy);
    ctx.moveTo(cx, maxY);
    ctx.lineTo(cx, minY);
    ctx.stroke();
    drawArrowHead(ctx, minX, cy, maxX, cy, head);
    drawArrowHead(ctx, cx, maxY, cx, minY, head);
  }
}

/**
 * Khởi tạo bộ điều khiển bảng vẽ tương tác gắn vào 1 phần tử `<canvas>`.
 */
export function createTeachingBoard(canvas, {
  infinite = false,
  bg = 'grid',
  onChange = () => {},
  onLiveStroke = () => {},
  onLiveLaser = () => {},
  onCameraChange = () => {},
  onInstrumentsChange = () => {},
  onWritingActivity = () => {},
} = {}) {
  const ctx = canvas.getContext('2d');

  let tool = infinite ? 'pen' : 'pointer'; // 'pointer' | 'pan' | 'pen' | 'highlighter' | 'laser' | 'eraser' | 'shape'
  let shapeKind = 'line';
  let color = '#ef4444';
  let sizePx = 4.5;
  let penOnlyMode = false;
  let boardBg = bg || 'grid';
  let camera = { x: 0, y: 0, zoom: 1 };
  let instruments = createDefaultInstruments();

  let strokes = [];
  let undoStack = [];
  let redoStack = [];
  let activeStroke = null;
  let laserPoints = [];
  let laserFadeTimer = null;
  let activePointerId = null;
  let panLastClient = null;
  let activeInstrumentDrag = null; // { kind, part, offsetX, offsetY, stroke }
  let lastPenSeenAt = 0;
  let lastLiveEmitAt = 0;
  let erasedInGesture = false;
  let palmRejectCount = 0;

  const cloneList = (arr) => JSON.parse(JSON.stringify(arr || []));

  function pushUndoSnapshot() {
    undoStack.push(cloneList(strokes));
    if (undoStack.length > 60) undoStack.shift();
    redoStack = [];
  }

  function resizeBackingStore() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (infinite) {
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.max(320, Math.round((rect.width || STAGE_WIDTH) * dpr));
      const targetH = Math.max(240, Math.round((rect.height || STAGE_HEIGHT) * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    } else {
      const targetW = Math.round(STAGE_WIDTH * dpr);
      const targetH = Math.round(STAGE_HEIGHT * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    }
    redraw();
  }

  function redraw() {
    renderBoardSurface(ctx, canvas.width, canvas.height, {
      infinite,
      bg: boardBg,
      camera,
      strokes,
      liveStroke: activeStroke,
      laserPoints,
      instruments,
    });
  }

  function syncCanvasInteractivity() {
    const hasInstrument = instruments.ruler.visible || instruments.compass.visible || instruments.protractor.visible;
    const interactive = infinite || tool !== 'pointer' || hasInstrument;
    canvas.style.pointerEvents = interactive ? 'auto' : 'none';
    canvas.style.touchAction = interactive ? 'none' : 'auto';
    canvas.dataset.tool = tool;
  }

  function shouldIgnorePointer(e) {
    if (!infinite && tool === 'pointer' && !(instruments.ruler.visible || instruments.compass.visible || instruments.protractor.visible)) {
      return true;
    }
    if (e.pointerType === 'mouse' && e.button !== 0 && e.buttons === 0) return true;
    if (e.pointerType === 'pen') {
      lastPenSeenAt = Date.now();
      return false;
    }
    if (e.pointerType === 'touch') {
      // Chống tì tay nâng cao: diện tích tiếp xúc lớn > 28px (lòng bàn tay)
      if ((Number(e.width) > 28 || Number(e.height) > 28)) {
        palmRejectCount += 1;
        return true;
      }
      if (penOnlyMode) {
        palmRejectCount += 1;
        return true;
      }
      if (Date.now() - lastPenSeenAt < 900) {
        palmRejectCount += 1;
        return true;
      }
    }
    return false;
  }

  function emitLive(st, force = false) {
    const now = Date.now();
    if (!force && now - lastLiveEmitAt < 16) return;
    lastLiveEmitAt = now;
    onLiveStroke(st);
  }

  function emitLaser(pts, force = false) {
    const now = Date.now();
    if (!force && now - lastLiveEmitAt < 20) return;
    lastLiveEmitAt = now;
    onLiveLaser(pts);
  }

  function scheduleLaserDecay() {
    if (laserFadeTimer) clearTimeout(laserFadeTimer);
    laserFadeTimer = setTimeout(() => {
      const now = Date.now();
      laserPoints = laserPoints.filter((p) => now - p.t < 700);
      redraw();
      if (laserPoints.length > 0) {
        scheduleLaserDecay();
      } else {
        onLiveLaser([]);
      }
    }, 60);
  }

  /**
   * Kiểm tra xem điểm chuẩn hóa (nx, ny) có nằm gần mép thước kẻ đang bật để bắt thẳng nét không.
   */
  function snapPointToRulerIfNear(nx, ny, rect) {
    if (!instruments.ruler.visible) return null;
    const r = instruments.ruler;
    const aspect = (rect.width || STAGE_WIDTH) / Math.max(1, rect.height || STAGE_HEIGHT);
    const dx = (nx - r.x) * aspect;
    const dy = ny - r.y;
    const cos = Math.cos(r.angle || 0);
    const sin = Math.sin(r.angle || 0);
    const along = dx * cos + dy * sin;
    const perp = -dx * sin + dy * cos;
    const halfLen = ((r.length || 0.42) * aspect) / 2;
    if (Math.abs(perp) <= 0.036 && along >= -halfLen - 0.02 && along <= halfLen + 0.02) {
      const clampedAlong = Math.max(-halfLen, Math.min(halfLen, along));
      return {
        x: r.x + (clampedAlong * cos) / aspect,
        y: r.y + clampedAlong * sin,
      };
    }
    return null;
  }

  /**
   * Kiểm tra va chạm tay cầm của Thước kẻ / Compa / Thước đo góc.
   */
  function hitTestInstrumentHandle(nx, ny, rect) {
    const aspect = (rect.width || STAGE_WIDTH) / Math.max(1, rect.height || STAGE_HEIGHT);
    const dist = (x1, y1, x2, y2) => Math.hypot((x1 - x2) * aspect, y1 - y2);

    // 1) Compa
    if (instruments.compass.visible) {
      const c = instruments.compass;
      const radW = (c.radius || 0.16) * aspect;
      const tipX = c.cx + (Math.cos(c.angle || 0) * radW) / aspect;
      const tipY = c.cy + Math.sin(c.angle || 0) * radW;
      const midX = c.cx + (Math.cos(c.angle || 0) * radW * 0.55) / aspect;
      const midY = c.cy + Math.sin(c.angle || 0) * radW * 0.55;
      if (dist(nx, ny, tipX, tipY) <= 0.045) return { kind: 'compass', part: 'draw' };
      if (dist(nx, ny, midX, midY) <= 0.04) return { kind: 'compass', part: 'radius' };
      if (dist(nx, ny, c.cx, c.cy) <= 0.045) return { kind: 'compass', part: 'move' };
    }

    // 2) Thước đo góc
    if (instruments.protractor.visible) {
      const p = instruments.protractor;
      const radW = (p.radius || 0.19) * aspect;
      const mAng = (p.angle || 0) - ((Number(p.measureDeg) || 60) * Math.PI) / 180;
      const armX = p.cx + (Math.cos(mAng) * radW) / aspect;
      const armY = p.cy + Math.sin(mAng) * radW;
      if (dist(nx, ny, armX, armY) <= 0.045) return { kind: 'protractor', part: 'angle' };
      if (dist(nx, ny, p.cx, p.cy) <= 0.05) return { kind: 'protractor', part: 'move' };
    }

    // 3) Thước kẻ
    if (instruments.ruler.visible) {
      const r = instruments.ruler;
      const dx = (nx - r.x) * aspect;
      const dy = ny - r.y;
      const cos = Math.cos(r.angle || 0);
      const sin = Math.sin(r.angle || 0);
      const along = dx * cos + dy * sin;
      const perp = -dx * sin + dy * cos;
      const halfLen = ((r.length || 0.42) * aspect) / 2;
      if (Math.hypot(along - (halfLen - 0.025), perp - 0.036) <= 0.045) {
        return { kind: 'ruler', part: 'rotate' };
      }
      if (tool === 'pointer' && Math.abs(along) <= halfLen && perp >= 0 && perp <= 0.085) {
        return { kind: 'ruler', part: 'move', offsetX: nx - r.x, offsetY: ny - r.y };
      }
    }
    return null;
  }

  function handlePointerDown(e) {
    if (shouldIgnorePointer(e)) return;
    if (activePointerId !== null) return;

    const rect = canvas.getBoundingClientRect();
    const norm = normalizePointerToStage(e.clientX, e.clientY, rect, infinite ? camera : null);

    // Ưu tiên thao tác tay cầm dụng cụ hình học (Trừ khi đang dùng tẩy/laser)
    if (tool !== 'eraser' && tool !== 'laser') {
      const hit = hitTestInstrumentHandle(norm.x, norm.y, rect);
      if (hit) {
        e.preventDefault();
        activePointerId = e.pointerId;
        try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
        activeInstrumentDrag = hit;
        if (hit.kind === 'compass' && hit.part === 'draw') {
          const c = instruments.compass;
          const aspect = (rect.width || STAGE_WIDTH) / Math.max(1, rect.height || STAGE_HEIGHT);
          const radW = (c.radius || 0.16) * aspect;
          const startX = c.cx + (Math.cos(c.angle || 0) * radW) / aspect;
          const startY = c.cy + Math.sin(c.angle || 0) * radW;
          activeStroke = {
            id: makeLocalId('stk'),
            tool: 'pen',
            color,
            widthRatio: sizePx / STAGE_WIDTH,
            alpha: 1,
            points: [{ x: startX, y: startY, p: 0.5 }],
          };
        }
        return;
      }
    }

    if (tool === 'pointer') return;

    e.preventDefault();
    activePointerId = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }

    if (tool === 'pan' && infinite) {
      panLastClient = { x: e.clientX, y: e.clientY };
      return;
    }

    if (tool === 'laser') {
      laserPoints = [{ x: norm.x, y: norm.y, t: Date.now() }];
      redraw();
      emitLaser(laserPoints, true);
      scheduleLaserDecay();
      return;
    }

    const pressure = e.pointerType === 'pen' && Number.isFinite(e.pressure) && e.pressure > 0
      ? Math.max(0.25, Math.min(1, e.pressure))
      : 0.5;

    if (tool === 'eraser') {
      erasedInGesture = false;
      eraseAt(norm.x, norm.y);
      return;
    }

    onWritingActivity(true);
    const snapped = (tool === 'pen' || tool === 'highlighter') ? snapPointToRulerIfNear(norm.x, norm.y, rect) : null;
    const startPt = snapped || norm;

    const isHighlighter = tool === 'highlighter';
    const basePx = isHighlighter ? Math.max(18, sizePx * 3.8) : sizePx;
    const penFactor = e.pointerType === 'pen' ? (0.72 + pressure * 0.56) : 1;
    const widthRatio = (basePx * penFactor) / STAGE_WIDTH;

    activeStroke = {
      id: makeLocalId('stk'),
      tool: snapped ? 'shape' : tool,
      shape: snapped ? 'line' : (tool === 'shape' ? shapeKind : undefined),
      snappedRuler: Boolean(snapped),
      color,
      widthRatio,
      alpha: isHighlighter ? 0.34 : 1,
      points: [{ x: startPt.x, y: startPt.y, p: pressure }],
    };
    redraw();
    emitLive(activeStroke, true);
  }

  function eraseAt(nx, ny) {
    const rad = infinite ? 0.022 / Math.max(0.4, camera.zoom) : 0.02;
    const idx = strokes.findIndex((st) => hitTestStrokeNormalized(st, nx, ny, rad));
    if (idx === -1) return;
    if (!erasedInGesture) {
      pushUndoSnapshot();
      erasedInGesture = true;
    }
    strokes = strokes.filter((_, i) => i !== idx);
    redraw();
    onChange(cloneList(strokes));
  }

  function handlePointerMove(e) {
    if (activePointerId === null || e.pointerId !== activePointerId) return;
    e.preventDefault();

    const rect = canvas.getBoundingClientRect();

    if (tool === 'pan' && infinite && panLastClient) {
      const dx = ((e.clientX - panLastClient.x) / Math.max(1, rect.width)) * STAGE_WIDTH;
      const dy = ((e.clientY - panLastClient.y) / Math.max(1, rect.height)) * STAGE_HEIGHT;
      panLastClient = { x: e.clientX, y: e.clientY };
      camera = { ...camera, x: camera.x + dx, y: camera.y + dy };
      redraw();
      onCameraChange({ ...camera });
      return;
    }

    const norm = normalizePointerToStage(e.clientX, e.clientY, rect, infinite ? camera : null);

    // Kéo dụng cụ hình học
    if (activeInstrumentDrag) {
      const aspect = (rect.width || STAGE_WIDTH) / Math.max(1, rect.height || STAGE_HEIGHT);
      const { kind, part } = activeInstrumentDrag;
      if (kind === 'ruler') {
        if (part === 'move') {
          instruments.ruler.x = norm.x - (activeInstrumentDrag.offsetX || 0);
          instruments.ruler.y = norm.y - (activeInstrumentDrag.offsetY || 0);
        } else if (part === 'rotate') {
          instruments.ruler.angle = Math.atan2(norm.y - instruments.ruler.y, (norm.x - instruments.ruler.x) * aspect);
        }
      } else if (kind === 'compass') {
        const c = instruments.compass;
        if (part === 'move') {
          c.cx = norm.x;
          c.cy = norm.y;
        } else if (part === 'radius') {
          const distW = Math.hypot((norm.x - c.cx) * aspect, norm.y - c.cy);
          c.radius = Math.max(0.05, Math.min(0.45, distW / (aspect * 0.55)));
          c.angle = Math.atan2(norm.y - c.cy, (norm.x - c.cx) * aspect);
        } else if (part === 'draw') {
          const ang = Math.atan2(norm.y - c.cy, (norm.x - c.cx) * aspect);
          c.angle = ang;
          const radW = c.radius * aspect;
          const px = c.cx + (Math.cos(ang) * radW) / aspect;
          const py = c.cy + Math.sin(ang) * radW;
          if (activeStroke) {
            activeStroke.points.push({ x: px, y: py, p: 0.5 });
            emitLive(activeStroke, false);
          }
        }
      } else if (kind === 'protractor') {
        const p = instruments.protractor;
        if (part === 'move') {
          p.cx = norm.x;
          p.cy = norm.y;
        } else if (part === 'angle') {
          const rawAng = Math.atan2(norm.y - p.cy, (norm.x - p.cx) * aspect) - (p.angle || 0);
          let deg = (-rawAng * 180) / Math.PI;
          if (deg < 0) deg += 360;
          if (deg > 180) deg = deg > 270 ? 0 : 180;
          p.measureDeg = Math.round(deg);
        }
      }
      redraw();
      onInstrumentsChange(JSON.parse(JSON.stringify(instruments)));
      return;
    }

    if (tool === 'laser') {
      laserPoints.push({ x: norm.x, y: norm.y, t: Date.now() });
      if (laserPoints.length > 36) laserPoints.shift();
      redraw();
      emitLaser(laserPoints, false);
      scheduleLaserDecay();
      return;
    }

    if (tool === 'eraser') {
      eraseAt(norm.x, norm.y);
      return;
    }
    if (!activeStroke) return;

    const snapped = activeStroke.snappedRuler ? snapPointToRulerIfNear(norm.x, norm.y, rect) : null;
    const ptNow = snapped || norm;
    const pts = activeStroke.points;
    const last = pts[pts.length - 1];
    const distSq = (ptNow.x - last.x) ** 2 + (ptNow.y - last.y) ** 2;
    if (distSq < 1e-6) return;

    const pressure = e.pointerType === 'pen' && Number.isFinite(e.pressure) && e.pressure > 0
      ? Math.max(0.25, Math.min(1, e.pressure))
      : 0.5;

    if (activeStroke.tool === 'shape') {
      if (pts.length === 1) pts.push({ x: ptNow.x, y: ptNow.y, p: pressure });
      else pts[1] = { x: ptNow.x, y: ptNow.y, p: pressure };
    } else {
      pts.push({ x: ptNow.x, y: ptNow.y, p: pressure });
    }

    redraw();
    emitLive(activeStroke, false);
  }

  function finishGesture(e) {
    if (activePointerId === null || (e && e.pointerId !== activePointerId)) return;
    try { canvas.releasePointerCapture(activePointerId); } catch { /* ignore */ }
    activePointerId = null;
    panLastClient = null;

    if (activeInstrumentDrag) {
      const wasCompassDraw = activeInstrumentDrag.kind === 'compass' && activeInstrumentDrag.part === 'draw';
      activeInstrumentDrag = null;
      if (wasCompassDraw && activeStroke && activeStroke.points.length >= 2) {
        pushUndoSnapshot();
        strokes = [...strokes, activeStroke];
        activeStroke = null;
        redraw();
        emitLive(null, true);
        onChange(cloneList(strokes));
      } else {
        activeStroke = null;
      }
      onInstrumentsChange(JSON.parse(JSON.stringify(instruments)));
      return;
    }

    if (tool === 'eraser') {
      erasedInGesture = false;
      return;
    }
    if (tool === 'laser' || tool === 'pan') return;

    onWritingActivity(false);
    if (activeStroke) {
      pushUndoSnapshot();
      const committed = { ...activeStroke };
      delete committed.snappedRuler;
      strokes = [...strokes, committed];
      activeStroke = null;
      redraw();
      emitLive(null, true);
      onChange(cloneList(strokes));
    }
  }

  function handleWheel(e) {
    if (!infinite) return;
    if (!e.ctrlKey && tool !== 'pan') return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextZoom = Math.max(0.35, Math.min(3.5, Math.round(camera.zoom * factor * 100) / 100));
    camera = { ...camera, zoom: nextZoom };
    redraw();
    onCameraChange({ ...camera });
  }

  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerup', finishGesture);
  canvas.addEventListener('pointercancel', finishGesture);
  if (infinite) canvas.addEventListener('wheel', handleWheel, { passive: false });

  resizeBackingStore();
  syncCanvasInteractivity();

  return {
    setTool(nextTool) {
      tool = ['pointer', 'pan', 'pen', 'highlighter', 'laser', 'eraser', 'shape'].includes(nextTool) ? nextTool : 'pointer';
      syncCanvasInteractivity();
    },
    getTool: () => tool,
    setShape(nextShape) {
      shapeKind = ['line', 'arrow', 'rect', 'circle', 'dashed', 'axes'].includes(nextShape) ? nextShape : 'line';
    },
    getShape: () => shapeKind,
    setColor(hex) {
      if (typeof hex === 'string' && /^#[0-9a-f]{3,8}$/i.test(hex)) color = hex;
    },
    getColor: () => color,
    setSize(px) {
      const n = Number(px);
      if (Number.isFinite(n) && n >= 1 && n <= 36) sizePx = n;
    },
    getSize: () => sizePx,
    setPenOnlyMode(flag) {
      penOnlyMode = Boolean(flag);
    },
    getPenOnlyMode: () => penOnlyMode,
    getPalmRejectCount: () => palmRejectCount,
    setBackground(nextBg) {
      boardBg = ['dark', 'green', 'white', 'grid'].includes(nextBg) ? nextBg : 'grid';
      redraw();
    },
    getBackground: () => boardBg,
    setCamera(nextCam) {
      camera = {
        x: Number.isFinite(Number(nextCam?.x)) ? Number(nextCam.x) : 0,
        y: Number.isFinite(Number(nextCam?.y)) ? Number(nextCam.y) : 0,
        zoom: Number.isFinite(Number(nextCam?.zoom)) ? Math.max(0.25, Math.min(4, Number(nextCam.zoom))) : 1,
      };
      redraw();
    },
    getCamera: () => ({ ...camera }),
    panBy(dx, dy) {
      camera = { ...camera, x: camera.x + (Number(dx) || 0), y: camera.y + (Number(dy) || 0) };
      redraw();
      onCameraChange({ ...camera });
    },
    resetCamera() {
      camera = { x: 0, y: 0, zoom: 1 };
      redraw();
      onCameraChange({ ...camera });
    },
    toggleInstrument(kind) {
      if (!instruments[kind]) return false;
      instruments[kind].visible = !instruments[kind].visible;
      syncCanvasInteractivity();
      redraw();
      onInstrumentsChange(JSON.parse(JSON.stringify(instruments)));
      return instruments[kind].visible;
    },
    getInstruments: () => JSON.parse(JSON.stringify(instruments)),
    setInstruments(next) {
      if (!next || typeof next !== 'object') return;
      instruments = {
        ruler: { ...instruments.ruler, ...(next.ruler || {}) },
        compass: { ...instruments.compass, ...(next.compass || {}) },
        protractor: { ...instruments.protractor, ...(next.protractor || {}) },
      };
      syncCanvasInteractivity();
      redraw();
    },
    stampCompassCircle() {
      if (!instruments.compass.visible) return false;
      const c = instruments.compass;
      const rect = canvas.getBoundingClientRect();
      const aspect = (rect.width || STAGE_WIDTH) / Math.max(1, rect.height || STAGE_HEIGHT);
      const radW = c.radius * aspect;
      const pts = [];
      for (let i = 0; i <= 48; i += 1) {
        const a = (i / 48) * Math.PI * 2;
        pts.push({ x: c.cx + (Math.cos(a) * radW) / aspect, y: c.cy + Math.sin(a) * radW, p: 0.5 });
      }
      pushUndoSnapshot();
      strokes = [...strokes, { id: makeLocalId('stk'), tool: 'pen', color, widthRatio: sizePx / STAGE_WIDTH, alpha: 1, points: pts }];
      redraw();
      onChange(cloneList(strokes));
      return true;
    },
    stampProtractorAngle() {
      if (!instruments.protractor.visible) return false;
      const p = instruments.protractor;
      const rect = canvas.getBoundingClientRect();
      const aspect = (rect.width || STAGE_WIDTH) / Math.max(1, rect.height || STAGE_HEIGHT);
      const radW = p.radius * aspect;
      const a0 = p.angle || 0;
      const a1 = a0 - ((Number(p.measureDeg) || 60) * Math.PI) / 180;
      const ray1 = {
        id: makeLocalId('stk'),
        tool: 'shape',
        shape: 'line',
        color,
        widthRatio: sizePx / STAGE_WIDTH,
        alpha: 1,
        points: [
          { x: p.cx, y: p.cy, p: 0.5 },
          { x: p.cx + (Math.cos(a0) * radW) / aspect, y: p.cy + Math.sin(a0) * radW, p: 0.5 },
        ],
      };
      const ray2 = {
        id: makeLocalId('stk'),
        tool: 'shape',
        shape: 'line',
        color,
        widthRatio: sizePx / STAGE_WIDTH,
        alpha: 1,
        points: [
          { x: p.cx, y: p.cy, p: 0.5 },
          { x: p.cx + (Math.cos(a1) * radW) / aspect, y: p.cy + Math.sin(a1) * radW, p: 0.5 },
        ],
      };
      pushUndoSnapshot();
      strokes = [...strokes, ray1, ray2];
      redraw();
      onChange(cloneList(strokes));
      return true;
    },
    loadStrokes(nextStrokes, { resetHistory = true } = {}) {
      strokes = cloneList(Array.isArray(nextStrokes) ? nextStrokes : []);
      activeStroke = null;
      if (resetHistory) {
        undoStack = [];
        redoStack = [];
      }
      redraw();
    },
    getStrokes: () => cloneList(strokes),
    undo() {
      if (!undoStack.length) return false;
      activeStroke = null;
      redoStack.push(cloneList(strokes));
      strokes = undoStack.pop();
      redraw();
      emitLive(null, true);
      onChange(cloneList(strokes));
      return true;
    },
    redo() {
      if (!redoStack.length) return false;
      activeStroke = null;
      undoStack.push(cloneList(strokes));
      strokes = redoStack.pop();
      redraw();
      emitLive(null, true);
      onChange(cloneList(strokes));
      return true;
    },
    clear() {
      if (!strokes.length) return false;
      activeStroke = null;
      pushUndoSnapshot();
      strokes = [];
      redraw();
      emitLive(null, true);
      onChange([]);
      return true;
    },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    resize: resizeBackingStore,
    redraw,
    destroy() {
      if (laserFadeTimer) clearTimeout(laserFadeTimer);
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', finishGesture);
      canvas.removeEventListener('pointercancel', finishGesture);
      if (infinite) canvas.removeEventListener('wheel', handleWheel);
    },
  };
}
