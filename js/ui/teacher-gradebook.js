/* ==========================================================================
   js/ui/teacher-gradebook.js — Sổ Điểm Đa Đề Ẩn Danh KHKT & Đối Chiếu Danh Sách Lớp
   - Phân tách học sinh Đã nộp / Chưa nộp từ `rosterMap` (`HS01..HS30`), phát hiện trùng mã.
   - Ghép ngang điểm Lần thi đầu tiên của chuỗi Đề 1..N, lỗi bất cẩn, thời gian,
     độ lệch tiến bộ Δ và trạng thái làm bài ôn bù -> xuất CSV UTF-8 BOM ẩn danh.
   Dev by Thkc
   ========================================================================== */

import { escapeHtml } from '../core/dom.js';
import { gradeQuestion } from '../quiz/grader.js';

const OPT_LETTERS_CSV = ['A', 'B', 'C', 'D', 'E', 'F'];

function normalizeCode(val) {
  return String(val || '').trim().toUpperCase();
}

function estimateCarelessSlips(sub) {
  if (!sub || typeof sub !== 'object') return 0;
  if (Number.isFinite(Number(sub.carelessSlipsCount))) {
    return Math.max(0, Number(sub.carelessSlipsCount));
  }
  const archs = Array.isArray(sub.aiArchetypes) ? sub.aiArchetypes : [];
  const hasSlipPattern = archs.includes('RUSH_GUESSING') || archs.includes('CALCULATION_TRAP');
  const wrong = Math.max(0, Number(sub.wrong) || 0);
  if (hasSlipPattern && wrong > 0) {
    return Math.min(wrong, Math.max(1, Math.round(wrong * 0.5)));
  }
  const sc = Number(sub.score) || 0;
  if (sc >= 6.5 && wrong > 0) return Math.min(wrong, 2);
  return 0;
}

/**
 * Đối chiếu danh sách bài nộp của 1 đề với `rosterMap` tĩnh và `membersMap` của lớp.
 * @param {Object|null} classDoc
 * @param {Array<Object>} [submissions=[]]
 * @returns {{
 *   submittedList: Array<Object>,
 *   missingRoster: Array<{studentCode: string, studentName: string}>,
 *   duplicateCodes: Array<{studentCode: string, rosterName: string, accounts: Array<{uid: string, studentName: string, studentEmail: string}>}>
 * }}
 */
export function analyzeRosterSubmissionStatus(classDoc, submissions = []) {
  const rosterMap = classDoc?.rosterMap && typeof classDoc.rosterMap === 'object' ? classDoc.rosterMap : {};
  const membersMap = classDoc?.membersMap && typeof classDoc.membersMap === 'object' ? classDoc.membersMap : {};

  // Tạo bảng tra cứu tên -> mã HS (nếu HS chưa gắn studentCode nhưng tên trùng khớp rosterMap)
  const nameToCode = new Map();
  Object.entries(rosterMap).forEach(([code, name]) => {
    const cleanName = String(name || '').trim().toLowerCase();
    if (cleanName && !nameToCode.has(cleanName)) {
      nameToCode.set(cleanName, normalizeCode(code));
    }
  });

  const codeAccountMap = new Map(); // code -> Map<uid, {uid, studentName, studentEmail}>
  const recordAccountForCode = (code, uid, studentName, studentEmail) => {
    if (!code || !uid) return;
    if (!codeAccountMap.has(code)) codeAccountMap.set(code, new Map());
    const accMap = codeAccountMap.get(code);
    if (!accMap.has(uid)) {
      accMap.set(uid, {
        uid,
        studentName: studentName || 'Học sinh',
        studentEmail: studentEmail || '',
      });
    }
  };

  Object.entries(membersMap).forEach(([uid, m]) => {
    const code = normalizeCode(m?.studentCode);
    if (code) recordAccountForCode(code, uid, m?.name, m?.email);
  });

  const submittedCodes = new Set();
  const submittedList = (Array.isArray(submissions) ? submissions : []).map((sub) => {
    const uid = sub.studentUid || sub.id || '';
    const memberCode = normalizeCode(membersMap[uid]?.studentCode);
    const explicitCode = normalizeCode(sub.studentCode);
    const byNameCode = nameToCode.get(String(sub.studentName || '').trim().toLowerCase()) || '';
    const resolvedStudentCode = explicitCode || memberCode || byNameCode || '';

    if (resolvedStudentCode) {
      submittedCodes.add(resolvedStudentCode);
      recordAccountForCode(resolvedStudentCode, uid, sub.studentName, sub.studentEmail);
    }
    return {
      ...sub,
      resolvedStudentCode,
    };
  });

  const missingRoster = Object.entries(rosterMap)
    .map(([code, name]) => ({ studentCode: normalizeCode(code), studentName: String(name || '') }))
    .filter((entry) => entry.studentCode && !submittedCodes.has(entry.studentCode))
    .sort((a, b) => a.studentCode.localeCompare(b.studentCode, undefined, { numeric: true }));

  const duplicateCodes = [];
  codeAccountMap.forEach((accMap, code) => {
    if (accMap.size >= 2) {
      duplicateCodes.push({
        studentCode: code,
        rosterName: rosterMap[code] || '',
        accounts: [...accMap.values()],
      });
    }
  });
  duplicateCodes.sort((a, b) => a.studentCode.localeCompare(b.studentCode, undefined, { numeric: true }));

  return { submittedList, missingRoster, duplicateCodes };
}

/**
 * Xây dựng Sổ Điểm Tổng Hợp Đa Đề Theo Lớp (hỗ trợ điểm Lần 1 / Cao nhất / Mới nhất).
 * @param {{classDoc: Object|null, assignments: Array<Object>, submissionsByExam: Record<string, Array<Object>>, scoreMode?: 'first'|'best'|'latest'}} params
 */
export function buildMultiExamClassGradebook({
  classDoc = null,
  assignments = [],
  submissionsByExam = {},
  scoreMode = 'first',
}) {
  const exams = [...(Array.isArray(assignments) ? assignments : [])]
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));

  const rosterMap = classDoc?.rosterMap && typeof classDoc.rosterMap === 'object' ? classDoc.rosterMap : {};
  const membersMap = classDoc?.membersMap && typeof classDoc.membersMap === 'object' ? classDoc.membersMap : {};
  const className = classDoc?.name || '';

  const rowMap = new Map();
  Object.keys(rosterMap)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .forEach((rawCode) => {
      const code = normalizeCode(rawCode);
      if (!code) return;
      rowMap.set(code, {
        studentCode: code,
        studentName: String(rosterMap[rawCode] || '').trim(),
        studentUid: '',
        className,
        cells: new Array(exams.length).fill(null),
        didRemedial: false,
        deltaScore: null,
        avgScore: null,
        submittedCount: 0,
        missingCount: exams.length,
      });
    });

  let anonSeq = 1;
  const uidToFallbackCode = new Map();

  const pickScore = (sub) => {
    if (sub?.approvalStatus === 'rejected') return 0;
    const first = Number(sub?.firstScore);
    const best = Number(sub?.bestScore);
    const latest = Number(sub?.score);
    if (scoreMode === 'best' && Number.isFinite(best)) return Math.round(best * 100) / 100;
    if (scoreMode === 'latest' && Number.isFinite(latest)) return Math.round(latest * 100) / 100;
    if (Number.isFinite(first)) return Math.round(first * 100) / 100;
    return Number.isFinite(latest) ? Math.round(latest * 100) / 100 : 0;
  };

  exams.forEach((ex, exIdx) => {
    const subs = Array.isArray(submissionsByExam[ex.id]) ? submissionsByExam[ex.id] : [];
    subs.forEach((sub) => {
      const uid = sub.studentUid || sub.id || `anon_${exIdx}_${anonSeq}`;
      let code = normalizeCode(sub.studentCode) || normalizeCode(membersMap[uid]?.studentCode);
      if (!code) {
        if (!uidToFallbackCode.has(uid)) {
          const fallbackCode = `HS_KHAC_${String(anonSeq).padStart(2, '0')}`;
          anonSeq += 1;
          uidToFallbackCode.set(uid, fallbackCode);
        }
        code = uidToFallbackCode.get(uid);
      }

      const resolvedName = String(rosterMap[code] || sub.studentName || membersMap[uid]?.name || '').trim();
      if (!rowMap.has(code)) {
        rowMap.set(code, {
          studentCode: code,
          studentName: resolvedName,
          studentUid: uid,
          className: sub.className || className || 'Tự do',
          cells: new Array(exams.length).fill(null),
          didRemedial: false,
          deltaScore: null,
          avgScore: null,
          submittedCount: 0,
          missingCount: exams.length,
        });
      }

      const row = rowMap.get(code);
      if (!row.studentName && resolvedName) row.studentName = resolvedName;
      if (!row.studentUid && uid) row.studentUid = uid;
      const chosenScore = pickScore(sub);
      const didRem = Boolean(sub.didRemedial || (Array.isArray(sub.attemptHistory) && sub.attemptHistory.length > 1));

      row.cells[exIdx] = {
        studentUid: uid,
        score: chosenScore,
        firstScore: chosenScore,
        carelessSlips: estimateCarelessSlips(sub),
        durationSec: Math.max(0, Math.round(Number(sub.durationSec) || 0)),
      };
      if (didRem) row.didRemedial = true;
    });
  });

  const rows = [...rowMap.values()].map((row) => {
    const validScores = row.cells
      .map((c) => (c ? c.score : null))
      .filter((v) => Number.isFinite(v));
    row.submittedCount = validScores.length;
    row.missingCount = Math.max(0, exams.length - validScores.length);
    if (validScores.length >= 1) {
      row.avgScore = Math.round((validScores.reduce((a, b) => a + b, 0) / validScores.length) * 100) / 100;
    }
    if (validScores.length >= 2) {
      row.deltaScore = Math.round((validScores[validScores.length - 1] - validScores[0]) * 100) / 100;
    }
    return row;
  });

  // Tính xếp hạng trong lớp dựa trên ĐTB tích lũy
  const ranked = [...rows]
    .filter((r) => Number.isFinite(r.avgScore))
    .sort((a, b) => (b.avgScore ?? -1) - (a.avgScore ?? -1));
  let curRank = 0;
  let prevAvg = null;
  ranked.forEach((r, idx) => {
    if (r.avgScore !== prevAvg) {
      curRank = idx + 1;
      prevAvg = r.avgScore;
    }
    r.rank = curRank;
  });

  return { exams, rows, scoreMode };
}

/**
 * Xuất chuỗi CSV Sổ điểm đa đề chuẩn UTF-8 BOM hỗ trợ 2 chế độ:
 * - `includeNames = false` (Chế độ 1 — Giấu tên KHKT): chỉ xuất `MaHS_AnDanh` (`HS01..`), tuyệt đối không chứa họ tên/email.
 * - `includeNames = true` (Chế độ 2 — Công bố tên GV): xuất `MaHS,HoVaTen` để giáo viên vào sổ điểm lớp.
 * @param {{exams: Array<Object>, rows: Array<Object>}} gradebook
 * @param {{includeNames?: boolean}} [options]
 * @returns {string}
 */
/**
 * Trung hòa ký tự công thức nguy hiểm khi mở CSV bằng Excel (CSV Formula Injection).
 * Giữ nguyên số âm hợp lệ (VD: `-1.5`), chỉ thêm `'` cho chuỗi bắt đầu bằng `=`, `+`, `@`, `\t`, `\r` hoặc `-` phi số.
 * @param {any} val
 * @returns {string}
 */
export function sanitizeCsvFormula(val) {
  const str = String(val ?? '');
  const trimmed = str.trimStart();
  if (!trimmed) return str;
  const ch = trimmed[0];
  if (ch === '=' || ch === '+' || ch === '@' || ch === '\t' || ch === '\r') {
    return `'${str}`;
  }
  if (ch === '-' && !/^-\d+(\.\d+)?$/.test(trimmed)) {
    return `'${str}`;
  }
  return str;
}

const csvSafeQuote = (val) => `"${sanitizeCsvFormula(val).replace(/"/g, '""')}"`;

export function formatGradebookCsv(gradebook, { includeNames = false } = {}) {
  const exams = Array.isArray(gradebook?.exams) ? gradebook.exams : [];
  const rows = Array.isArray(gradebook?.rows) ? gradebook.rows : [];
  const csvQuote = csvSafeQuote;

  const headers = includeNames ? ['MaHS', 'HoVaTen', 'Lop'] : ['MaHS_AnDanh', 'Lop'];
  exams.forEach((_, idx) => {
    const n = idx + 1;
    headers.push(`Diem_De${n}`, `LoiBatCan_De${n}`, `ThoiGianGiay_De${n}`);
  });
  headers.push('DiemTB', 'SoBaiChuaNop', 'DoLechTienBo_Delta', 'CoLamOnBu');

  const lines = rows.map((row) => {
    const cols = includeNames
      ? [csvQuote(row.studentCode || ''), csvQuote(row.studentName || ''), csvQuote(row.className || '')]
      : [csvQuote(row.studentCode || ''), csvQuote(row.className || '')];
    exams.forEach((_, idx) => {
      const cell = row.cells?.[idx];
      if (cell) {
        cols.push(cell.score ?? cell.firstScore, cell.carelessSlips, cell.durationSec);
      } else {
        cols.push('', '', '');
      }
    });
    cols.push(row.avgScore !== null && row.avgScore !== undefined ? row.avgScore : '');
    cols.push(row.missingCount ?? '');
    cols.push(row.deltaScore !== null && row.deltaScore !== undefined ? row.deltaScore : '');
    cols.push(row.didRemedial ? 'Co' : 'Khong');
    return cols.join(',');
  });

  return '\uFEFF' + [headers.join(','), ...lines].join('\n');
}

/**
 * Xuất CSV 1 bài kiểm tra đa kịch bản (tất cả thí sinh / lọc theo lớp / kèm HS chưa nộp từ rosterMap).
 */
export function formatSingleExamCsv({
  exam = null,
  submissions = [],
  classDocsMap = new Map(),
  includeNames = false,
  includeMissingRoster = false,
  scoreMode = 'latest',
  filterClassId = 'all',
} = {}) {
  const csvQuote = csvSafeQuote;
  const headers = includeNames
    ? ['MaHS', 'HoVaTen', 'Email', 'Lop', 'TrangThai', 'Diem', 'SoCauDung', 'TongCau', 'ThoiGianGiay', 'RoiTab']
    : ['MaHS_AnDanh', 'Lop', 'TrangThai', 'Diem', 'SoCauDung', 'TongCau', 'ThoiGianGiay', 'RoiTab'];

  const pickScore = (sub) => {
    if (sub?.approvalStatus === 'rejected') return 0;
    if (scoreMode === 'first' && Number.isFinite(Number(sub?.firstScore))) return Math.round(Number(sub.firstScore) * 100) / 100;
    if (scoreMode === 'best' && Number.isFinite(Number(sub?.bestScore))) return Math.round(Number(sub.bestScore) * 100) / 100;
    return Math.round((Number(sub?.score) || 0) * 100) / 100;
  };

  const resolveCls = (sub) => {
    const uid = sub.studentUid || sub.id || '';
    if (sub.classId && classDocsMap.has(sub.classId)) {
      const c = classDocsMap.get(sub.classId);
      return { id: c.id, name: c.name || sub.className || '' };
    }
    for (const c of classDocsMap.values()) {
      if (c.membersMap?.[uid] || (Array.isArray(c.approvedStudentIds) && c.approvedStudentIds.includes(uid))) {
        return { id: c.id, name: c.name || '' };
      }
    }
    return { id: '__free__', name: sub.className || 'Tu do' };
  };

  const lines = [];
  const submittedCodeByClass = new Map();
  let anonIdx = 1;

  (Array.isArray(submissions) ? submissions : []).forEach((sub) => {
    const cls = resolveCls(sub);
    if (filterClassId !== 'all' && cls.id !== filterClassId) return;
    const classDoc = classDocsMap.get(cls.id);
    const uid = sub.studentUid || sub.id || '';
    const code = normalizeCode(sub.studentCode) || normalizeCode(classDoc?.membersMap?.[uid]?.studentCode) || `HS_${String(anonIdx++).padStart(2, '0')}`;
    if (!submittedCodeByClass.has(cls.id)) submittedCodeByClass.set(cls.id, new Set());
    submittedCodeByClass.get(cls.id).add(code);

    const status = sub.approvalStatus === 'rejected' ? 'DaHuy' : 'DaNop';
    const sc = pickScore(sub);
    const row = includeNames
      ? [
          csvQuote(code),
          csvQuote(sub.studentName || classDoc?.rosterMap?.[code] || ''),
          csvQuote(sub.studentEmail || ''),
          csvQuote(cls.name),
          csvQuote(status),
          sc,
          Number(sub.correct) || 0,
          Number(sub.total) || Number(exam?.questionCount) || 0,
          Math.max(0, Math.round(Number(sub.durationSec) || 0)),
          Number(sub.tabSwitches) || 0,
        ]
      : [
          csvQuote(code),
          csvQuote(cls.name),
          csvQuote(status),
          sc,
          Number(sub.correct) || 0,
          Number(sub.total) || Number(exam?.questionCount) || 0,
          Math.max(0, Math.round(Number(sub.durationSec) || 0)),
          Number(sub.tabSwitches) || 0,
        ];
    lines.push(row.join(','));
  });

  if (includeMissingRoster) {
    const targetClassIds = filterClassId !== 'all'
      ? [filterClassId]
      : [...new Set([...(Array.isArray(exam?.classIds) ? exam.classIds : []), ...(exam?.classId ? [exam.classId] : [])])];

    targetClassIds.forEach((cid) => {
      const cls = classDocsMap.get(cid);
      if (!cls?.rosterMap) return;
      const doneSet = submittedCodeByClass.get(cid) || new Set();
      Object.entries(cls.rosterMap)
        .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
        .forEach(([rawCode, fullName]) => {
          const code = normalizeCode(rawCode);
          if (!code || doneSet.has(code)) return;
          const row = includeNames
            ? [csvQuote(code), csvQuote(fullName || ''), '""', csvQuote(cls.name || ''), '"ChuaNop"', '', '', Number(exam?.questionCount) || 0, '', '']
            : [csvQuote(code), csvQuote(cls.name || ''), '"ChuaNop"', '', '', Number(exam?.questionCount) || 0, '', ''];
          lines.push(row.join(','));
        });
    });
  }

  return '\uFEFF' + [headers.join(','), ...lines].join('\n');
}

/**
 * Xuất chuỗi CSV thực nghiệm KHKT chuẩn UTF-8 BOM (ẩn danh tuyệt đối `HS01..HS30`, không chứa tên thật hay email).
 * @param {{exams: Array<Object>, rows: Array<Object>}} gradebook
 * @returns {string}
 */
export function formatKhktAnonymousCsv(gradebook) {
  return formatGradebookCsv(gradebook, { includeNames: false });
}

/**
 * Dựng giao diện nút Công bố kết quả, Chấm lại bảng điểm, Xuất CSV 2 chế độ và danh sách Đã nộp / Chưa nộp.
 */
export function renderExamRosterAndControlsHtml({ exam, rosterAnalysis, classDoc = null, privacyMode = 'anonymous' }) {
  const { submittedList = [], missingRoster = [], duplicateCodes = [] } = rosterAnalysis || {};
  const isReleased = Boolean(exam?.resultsReleased);
  const isNamedMode = privacyMode === 'named';
  const rosterEntries = Object.entries(classDoc?.rosterMap || {})
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  const usedCodeSet = new Set(submittedList.map((s) => normalizeCode(s.resolvedStudentCode)).filter(Boolean));
  Object.values(classDoc?.membersMap || {}).forEach((m) => {
    const c = normalizeCode(m?.studentCode);
    if (c) usedCodeSet.add(c);
  });

  const dupHtml = duplicateCodes.length > 0
    ? `
      <div class="lms-box" style="margin-top:10px;background:#fef3c7;border:1px solid #f59e0b;color:#92400e">
        <strong>⚠️ Phát hiện ${duplicateCodes.length} mã học sinh bị chọn trùng (chọn mã trống bên dưới để tách 1 chạm):</strong>
        <ul class="small" style="margin:6px 0 0 18px">
          ${duplicateCodes.map((d) => `
            <li style="margin-bottom:6px"><strong>${escapeHtml(d.studentCode)}</strong>${d.rosterName ? ` (${escapeHtml(d.rosterName)})` : ''}:
              ${d.accounts.map((a) => rosterEntries.length > 0
                ? `<span style="display:inline-flex;align-items:center;gap:4px;margin:2px 8px 2px 0;flex-wrap:wrap">
                    <span>${escapeHtml(a.studentName)} (${escapeHtml(a.studentEmail || a.uid.slice(0, 6))})</span>
                    <select class="input" style="width:auto;padding:2px 6px;font-size:11px;color:#111827;background:#fff" data-reassign-select="${escapeHtml(a.uid)}">
                      ${rosterEntries.map(([code, nm]) => {
                        const norm = normalizeCode(code);
                        const freeTag = usedCodeSet.has(norm) ? '' : ' (✓ Trống)';
                        return `<option value="${escapeHtml(norm)}" ${norm === d.studentCode ? 'selected' : ''}>${escapeHtml(norm)} - ${escapeHtml(nm)}${freeTag}</option>`;
                      }).join('')}
                    </select>
                    <button type="button" class="btn btn--primary btn--sm" style="padding:2px 8px;font-size:11px" data-gb-action="reassign-code" data-uid="${escapeHtml(a.uid)}">Đổi mã</button>
                  </span>`
                : `${escapeHtml(a.studentName)} (${escapeHtml(a.studentEmail || a.uid.slice(0, 6))})`
              ).join(' · ')}
            </li>
          `).join('')}
        </ul>
      </div>`
    : '';

  const submittedChips = submittedList.length > 0
    ? submittedList.map((s) => `<span class="badge badge--info" style="margin:2px">${s.resolvedStudentCode ? `${escapeHtml(s.resolvedStudentCode)} · ` : ''}${escapeHtml(s.studentName || 'Học sinh')} (${Number(s.score) || 0}đ)</span>`).join('')
    : '<span class="muted small">Chưa có học sinh nào nộp bài.</span>';

  const missingChips = missingRoster.length > 0
    ? missingRoster.map((m) => `<span class="badge" style="margin:2px">${escapeHtml(m.studentCode)} — ${escapeHtml(m.studentName)}</span>`).join('')
    : '<span class="muted small">Tất cả học sinh trong danh sách lớp đã nộp bài.</span>';

  return `
    <div class="lms-box" style="margin-bottom:12px">
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between">
        <strong class="small">🎛️ Điều khiển Phòng Thi &amp; Xuất Dữ Liệu</strong>
        <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center">
          <button type="button" class="btn ${isReleased ? 'btn--ghost' : 'btn--primary'} btn--sm" data-gb-action="toggle-release">
            ${isReleased ? '🔒 Đang công bố (Bấm để khóa lại)' : '🔓 Công bố kết quả'}
          </button>
          <button type="button" class="btn btn--ghost btn--sm" data-gb-action="regrade">
            🔄 Chấm lại bảng điểm
          </button>
          <select class="input" style="width:auto;min-width:215px;padding:4px 8px;font-size:12px" data-gb-privacy-mode aria-label="Chế độ hiển thị tên học sinh khi xuất CSV">
            <option value="anonymous" ${!isNamedMode ? 'selected' : ''}>🙈 Chế độ 1: Giấu tên (Ẩn danh KHKT)</option>
            <option value="named" ${isNamedMode ? 'selected' : ''}>👤 Chế độ 2: Công bố tên (Sổ điểm GV)</option>
          </select>
          <button type="button" class="btn btn--ghost btn--sm" data-gb-action="export-khkt-multi">
            📊 Xuất CSV Đa Đề (${isNamedMode ? 'Có tên HS' : 'Ẩn danh HS01..'})
          </button>
        </div>
      </div>
      ${dupHtml}
      <div class="lms-dual-grid" style="margin-top:10px">
        <div>
          <strong class="small">✅ Đã nộp (${submittedList.length})</strong>
          <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px">${submittedChips}</div>
        </div>
        <div>
          <strong class="small">⏳ Chưa nộp (${missingRoster.length})</strong>
          <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:4px">${missingChips}</div>
        </div>
      </div>
    </div>
  `;
}

/**
 * Mẫu 2 (Chuẩn Azota): Xuất Ma trận Chi tiết Từng câu của 1 Đề (`Học sinh × Câu 1..N`)
 * kèm dòng tổng kết tỷ lệ `% Làm đúng` cho từng câu ở cuối bảng.
 */
export function formatQuestionMatrixCsv({
  exam = null,
  questions = [],
  submissions = [],
  classDocsMap = new Map(),
  includeNames = true,
  binaryMode = false,
  filterClassId = 'all',
} = {}) {
  const csvQuote = csvSafeQuote;
  const headers = includeNames
    ? ['MaHS', 'HoVaTen', 'Lop', 'TongDiem']
    : ['MaHS_AnDanh', 'Lop', 'TongDiem'];
  questions.forEach((_, idx) => headers.push(`Cau_${idx + 1}`));

  const resolveCls = (sub) => {
    const uid = sub.studentUid || sub.id || '';
    if (sub.classId && classDocsMap.has(sub.classId)) {
      const c = classDocsMap.get(sub.classId);
      return { id: c.id, name: c.name || sub.className || '' };
    }
    for (const c of classDocsMap.values()) {
      if (c.membersMap?.[uid] || (Array.isArray(c.approvedStudentIds) && c.approvedStudentIds.includes(uid))) {
        return { id: c.id, name: c.name || '' };
      }
    }
    return { id: '__free__', name: sub.className || 'Tu do' };
  };

  const correctCounts = new Array(questions.length).fill(0);
  const assignedCounts = new Array(questions.length).fill(0);
  const lines = [];
  let includedCount = 0;
  let anonIdx = 1;

  (Array.isArray(submissions) ? submissions : []).forEach((sub) => {
    const cls = resolveCls(sub);
    if (filterClassId !== 'all' && cls.id !== filterClassId) return;
    includedCount += 1;
    const classDoc = classDocsMap.get(cls.id);
    const uid = sub.studentUid || sub.id || '';
    const code = normalizeCode(sub.studentCode) || normalizeCode(classDoc?.membersMap?.[uid]?.studentCode) || `HS_${String(anonIdx++).padStart(2, '0')}`;
    const sc = sub.approvalStatus === 'rejected' ? 0 : (Math.round((Number(sub.score) || 0) * 100) / 100);
    const row = includeNames
      ? [csvQuote(code), csvQuote(sub.studentName || classDoc?.rosterMap?.[code] || ''), csvQuote(cls.name), sc]
      : [csvQuote(code), csvQuote(cls.name), sc];

    const rawAnswers = sub?.rawAnswers && typeof sub.rawAnswers === 'object' ? sub.rawAnswers : {};
    questions.forEach((q, qIdx) => {
      const qKey = q.key || q.id;
      if (Array.isArray(sub?.drawnQuestionKeys) && sub.drawnQuestionKeys.length > 0 && !sub.drawnQuestionKeys.includes(qKey)) {
        row.push(binaryMode ? '' : '-');
        return;
      }
      assignedCounts[qIdx] += 1;
      const ans = rawAnswers[qKey];
      const res = gradeQuestion(q, ans, { subjectId: exam?.subjectId || '' });
      if (res.isCorrect) correctCounts[qIdx] += 1;
      if (binaryMode) {
        row.push(res.isCorrect ? 1 : 0);
      } else {
        let cellText = 'Bo trong';
        if (q.type === 'mcq' && Number.isInteger(ans)) {
          const letter = OPT_LETTERS_CSV[ans] || String(ans + 1);
          cellText = `${letter} (${res.isCorrect ? 'Dung' : 'Sai'})`;
        } else if (q.type === 'truefalse' && Array.isArray(q.statements)) {
          const obj = ans && typeof ans === 'object' ? ans : {};
          const parts = q.statements.map((st) => {
            const v = obj[st.id];
            return typeof v === 'boolean' ? (v ? 'D' : 'S') : '-';
          });
          cellText = `${parts.join('-')} (${res.correctCount || 0}/${res.totalStatements || q.statements.length})`;
        } else if (q.type === 'short' && res.answered) {
          cellText = `${String(ans).trim()} (${res.isCorrect ? 'Dung' : 'Sai'})`;
        }
        row.push(csvQuote(cellText));
      }
    });
    lines.push(row.join(','));
  });

  // Dòng tổng kết tỷ lệ % làm đúng ở cuối bảng
  const summaryRow = includeNames
    ? [csvQuote('TONG_KET'), csvQuote(`Ty le lam dung (${includedCount} HS)`), '""', '""']
    : [csvQuote('TONG_KET'), csvQuote(`Ty le dung (${includedCount} HS)`), '""'];
  correctCounts.forEach((cnt, qIdx) => {
    const denom = assignedCounts[qIdx] || 0;
    summaryRow.push(denom > 0 ? csvQuote(`${Math.round((cnt / denom) * 100)}%`) : '-');
  });
  lines.push(summaryRow.join(','));

  return '\uFEFF' + [headers.join(','), ...lines].join('\n');
}

/**
 * Mẫu 4: Xuất Phiếu điểm cá nhân của riêng 1 Học sinh xuyên suốt các đề.
 */
export function formatStudentPersonalReportCsv({
  studentName = '',
  studentCode = '',
  className = '',
  items = [],
} = {}) {
  const csvQuote = csvSafeQuote;
  const headers = ['MaHS', 'HoVaTen', 'Lop', 'TenDe', 'PhamVi', 'TrangThai', 'DiemLan1', 'DiemCaoNhat', 'DiemGanNhat', 'DiemTB_Lop', 'ThoiGianGiay', 'RoiTab'];
  const lines = (Array.isArray(items) ? items : []).map((it) => [
    csvQuote(studentCode),
    csvQuote(studentName),
    csvQuote(className),
    csvQuote(it.title || ''),
    csvQuote(it.scopeLabel || ''),
    csvQuote(it.submitted ? 'DaNop' : 'ChuaNop'),
    it.submitted && Number.isFinite(it.firstScore) ? it.firstScore : '',
    it.submitted && Number.isFinite(it.bestScore) ? it.bestScore : '',
    it.submitted && Number.isFinite(it.latestScore) ? it.latestScore : '',
    Number.isFinite(it.classAvg) ? it.classAvg : '',
    it.submitted ? (it.durationSec || 0) : '',
    it.submitted ? (it.tabSwitches || 0) : '',
  ].join(','));
  return '\uFEFF' + [headers.join(','), ...lines].join('\n');
}

/**
 * Chuyển chuỗi CSV (UTF-8 BOM, có dấu ngoặc kép) thành mảng 2D để dùng chung cho xuất Excel `.xlsx`.
 * @param {string} csvText
 * @returns {Array<Array<string|number>>}
 */
export function csvTextToRows(csvText) {
  const clean = String(csvText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.map((r) => r.map((cell) => {
    const trimmed = String(cell).trim();
    if (trimmed !== '' && /^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
    return cell;
  }));
}

let sheetJsLoadPromise = null;

function ensureSheetJsLoaded() {
  if (typeof window !== 'undefined' && window.XLSX) return Promise.resolve(window.XLSX);
  if (sheetJsLoadPromise) return sheetJsLoadPromise;
  sheetJsLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
    script.async = true;
    script.onload = () => {
      if (window.XLSX) resolve(window.XLSX);
      else reject(new Error('Không khởi tạo được thư viện Excel (SheetJS).'));
    };
    script.onerror = () => {
      sheetJsLoadPromise = null;
      reject(new Error('Không tải được thư viện xuất Excel từ CDN (hãy kiểm tra kết nối mạng hoặc chọn định dạng CSV Offline).'));
    };
    document.head.appendChild(script);
  });
  return sheetJsLoadPromise;
}

function sanitizeSheetName(raw, usedNames) {
  let base = String(raw || 'Sheet')
    .replace(/[\\/*?:[\]]/g, ' ')
    .trim()
    .slice(0, 28) || 'Sheet';
  let name = base;
  let seq = 2;
  while (usedNames.has(name.toLowerCase())) {
    name = `${base.slice(0, 25)}_${seq}`;
    seq += 1;
  }
  usedNames.add(name.toLowerCase());
  return name;
}

/**
 * Xuất file Excel `.xlsx` nhiều sheet (lazy-load SheetJS chỉ khi bấm xuất `.xlsx`).
 * @param {{sheets: Array<{name: string, rows: Array<Array<any>>}>, filename: string}} params
 */
export async function exportWorkbookXlsx({ sheets = [], filename = 'BaoCao.xlsx' }) {
  const XLSX = await ensureSheetJsLoaded();
  const wb = XLSX.utils.book_new();
  const usedNames = new Set();
  sheets.forEach((sh) => {
    const ws = XLSX.utils.aoa_to_sheet(Array.isArray(sh.rows) ? sh.rows : []);
    XLSX.utils.book_append_sheet(wb, ws, sanitizeSheetName(sh.name, usedNames));
  });
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

/**
 * Dựng bảng HTML Sổ Điểm Tổng Hợp Đa Đề Theo Lớp (hỗ trợ cả chế độ Giấu tên và Công bố tên).
 * @param {Object} gradebook
 * @param {{includeNames?: boolean}} [options]
 */
export function renderMultiExamGradebookHtml(gradebook, { includeNames = false } = {}) {
  const exams = Array.isArray(gradebook?.exams) ? gradebook.exams : [];
  const rows = Array.isArray(gradebook?.rows) ? gradebook.rows : [];
  if (!exams.length || !rows.length) {
    return '<p class="muted small" style="margin:8px 0">Chưa có dữ liệu đa đề của lớp để tổng hợp.</p>';
  }
  const modeLabel = gradebook?.scoreMode === 'best'
    ? 'Điểm Cao nhất'
    : gradebook?.scoreMode === 'latest'
      ? 'Điểm Mới nhất'
      : 'Điểm Lần 1';

  return `
    <div class="lms-box" style="margin-top:12px">
      <strong class="small" style="display:block;margin-bottom:8px">📒 Sổ Điểm Tổng Hợp Đa Đề Theo Lớp (${modeLabel} · ${includeNames ? 'Chế độ 2: Kèm Họ tên HS' : 'Chế độ 1: Ẩn danh HS01..'})</strong>
      <div class="lms-table-wrap">
        <table class="lms-table">
          <thead>
            <tr>
              <th>Mã HS</th>
              ${includeNames ? '<th>Họ và tên</th>' : ''}
              ${exams.map((ex, i) => `<th>Đề ${i + 1}<br><small class="muted">${escapeHtml(String(ex.title || '').slice(0, 18))}</small></th>`).join('')}
              <th>Tiến bộ (Δ)</th>
              <th>Ôn bù</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map((r) => `
              <tr>
                <td><strong>${escapeHtml(r.studentCode)}</strong></td>
                ${includeNames ? `<td>${escapeHtml(r.studentName || '—')}</td>` : ''}
                ${r.cells.map((c) => `<td>${c ? `<strong>${c.score ?? c.firstScore}đ</strong><br><small class="muted">${c.carelessSlips} ẩu · ${c.durationSec}s</small>` : '<span class="muted">—</span>'}</td>`).join('')}
                <td>${r.deltaScore !== null ? `<span class="status-badge ${r.deltaScore >= 0 ? 'status-badge--good' : 'status-badge--low'}">${r.deltaScore >= 0 ? `+${r.deltaScore}` : r.deltaScore}đ</span>` : '<span class="muted">—</span>'}</td>
                <td>${r.didRemedial ? '✅ Có' : '—'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}
