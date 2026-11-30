/* ==========================================================================
   js/services/question-harvester.service.js
   Bộ Máy "Thu Nhận Câu Hỏi Có Chọn Lọc" 2 Giai Đoạn & Hệ Thống Báo Lỗi / Hiệu Chỉnh Nhãn:
   - Giai đoạn A (Cách ly & Chống trùng lặp):
     + Khi giáo viên đăng đề riêng và bật `allowSelectiveHarvest`, câu hỏi đi vào
       kho tạm `candidate_questions` (`status: 'candidate'`), kèm kiểm tra trùng lặp
       Jaccard 3-gram + SimHash (> 80% tương đồng -> tự động gắn cờ `DUPLICATE`).
   - Giai đoạn B (Kiểm định thực nghiệm tự động khi có N >= 10 học sinh nộp bài):
     + Tính Độ khó thực nghiệm `p_i = rightCount / N`.
     + Tính Độ phân biệt Point-Biserial `r_pb = ((M1 - M0) / s_Y) * sqrt(p_i * (1 - p_i))`.
     + Tự động loại (`rejected`) nếu `r_pb < 0.15` (nghi ngờ sai đáp án / tối nghĩa).
     + Tự động thăng hạng (`promoted`) vào Lớp phủ `question_packs_overlay/{packId}`
       nếu `r_pb >= 0.25`, `0.08 <= p_i <= 0.92`, có lời giải & công thức hợp lệ,
       kèm hiệu chuẩn tham số IRT `b_i = ln((1 - p_i) / p_i)` và vinh danh giáo viên.
     + Các câu `0.15 <= r_pb < 0.25` chuyển sang `review_needed` để Admin duyệt 1 chạm.
   - Bảng Báo Lỗi & Sửa Nóng Câu Hỏi (`question_reports`):
     + Học sinh / Giáo viên báo lỗi câu hỏi; Admin sửa nóng trực tiếp lên Lớp phủ.
   Dev by Thkc
   ========================================================================== */

import {
  auth,
  db,
  ADMIN_EMAIL,
  COLLECTIONS,
  doc,
  setDoc,
  updateDoc,
  getDocs,
  collection,
  query,
  where,
  limit,
  serverTimestamp,
} from '../core/firebase.js';
import { getState } from '../core/state.js';
import {
  loadQuestions,
  packIdOf,
  upsertQuestionsToPackOverlay,
} from './data.service.js';

const LOCAL_CANDIDATES_KEY = 'thkc_candidate_questions_v1';
const LOCAL_REPORTS_KEY = 'thkc_question_reports_v1';
export const MIN_EMPIRICAL_SAMPLE_SIZE = 10;

/* --------------------------------------------------------------------------
   1. TOÁN HỌC CHỐNG TRÙNG LẶP (SHINGLES JACCARD + SIMHASH) & POINT-BISERIAL
   -------------------------------------------------------------------------- */

function normalizeForSimilarity(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\$+/g, ' ')
    .replace(/\\[a-z]+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildWordShingles(normText, k = 3) {
  const words = normText.split(' ').filter(Boolean);
  if (words.length <= k) return new Set([words.join(' ')]);
  const set = new Set();
  for (let i = 0; i <= words.length - k; i += 1) {
    set.add(words.slice(i, i + k).join(' '));
  }
  return set;
}

/**
 * Độ tương đồng văn bản kết hợp Tập từ & Cụm 2 từ (Bigram + Unigram Jaccard: 0.0 -> 1.0),
 * giúp phát hiện chính xác câu trùng lặp (> 80%) kể cả khi thay đổi nhẹ hư từ ("của", "cho"...).
 */
export function computeTextSimilarity(textA, textB) {
  const normA = normalizeForSimilarity(textA);
  const normB = normalizeForSimilarity(textB);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1.0;

  const setA2 = buildWordShingles(normA, 2);
  const setB2 = buildWordShingles(normB, 2);
  let inter2 = 0;
  setA2.forEach((tok) => {
    if (setB2.has(tok)) inter2 += 1;
  });
  const union2 = setA2.size + setB2.size - inter2;
  const j2 = union2 > 0 ? inter2 / union2 : 0;

  const setA1 = new Set(normA.split(' ').filter(Boolean));
  const setB1 = new Set(normB.split(' ').filter(Boolean));
  let inter1 = 0;
  setA1.forEach((tok) => {
    if (setB1.has(tok)) inter1 += 1;
  });
  const union1 = setA1.size + setB1.size - inter1;
  const j1 = union1 > 0 ? inter1 / union1 : 0;

  return Math.round((0.55 * j2 + 0.45 * j1) * 1000) / 1000;
}

/**
 * Sinh chữ ký băm ngắn SimHash 32-bit dạng hex 8 ký tự để lưu trữ gọn nhẹ.
 */
export function computeSimHashHex(text) {
  const words = normalizeForSimilarity(text).split(' ').filter(Boolean);
  const bits = new Array(32).fill(0);
  words.forEach((w) => {
    let h = 2166136261;
    for (let i = 0; i < w.length; i += 1) {
      h ^= w.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    for (let b = 0; b < 32; b += 1) {
      bits[b] += ((h >>> b) & 1) ? 1 : -1;
    }
  });
  let out = 0;
  for (let b = 0; b < 32; b += 1) {
    if (bits[b] > 0) out |= (1 << b);
  }
  return (out >>> 0).toString(16).padStart(8, '0');
}

/**
 * Tính các chỉ số đo lường thực nghiệm cho 1 câu hỏi từ danh sách bài nộp của lớp:
 * - `p`: Độ khó thực nghiệm (Facility Index = tỉ lệ làm đúng).
 * - `r_pb`: Độ phân biệt Point-Biserial: `((meanRight - meanWrong) / stdTotal) * sqrt(p * (1 - p))`.
 * - `calibratedB`: Độ khó IRT quy đổi `clamp(ln((1 - p) / p), -2.5, 2.5)`.
 * @param {string} questionId
 * @param {Array<{score: number, wrongIds?: string[]}>} submissions
 */
export function computeItemPsychometrics(questionId, submissions = []) {
  const n = Array.isArray(submissions) ? submissions.length : 0;
  if (n === 0) {
    return { sampleSize: 0, p: 0, rPb: 0, calibratedB: 0 };
  }

  const totalScores = submissions.map((s) => Number(s.score) || 0);
  const meanAll = totalScores.reduce((a, b) => a + b, 0) / n;
  const variance = totalScores.reduce((acc, y) => acc + ((y - meanAll) ** 2), 0) / n;
  const stdTotal = Math.sqrt(variance);

  const rightScores = [];
  const wrongScores = [];

  submissions.forEach((sub) => {
    const wrongSet = new Set(Array.isArray(sub.wrongIds) ? sub.wrongIds : []);
    const isRight = !wrongSet.has(questionId);
    if (isRight) rightScores.push(Number(sub.score) || 0);
    else wrongScores.push(Number(sub.score) || 0);
  });

  const p = rightScores.length / n;
  let rPb = 0;
  if (stdTotal > 1e-6 && rightScores.length > 0 && wrongScores.length > 0) {
    const m1 = rightScores.reduce((a, b) => a + b, 0) / rightScores.length;
    const m0 = wrongScores.reduce((a, b) => a + b, 0) / wrongScores.length;
    rPb = ((m1 - m0) / stdTotal) * Math.sqrt(p * (1 - p));
  } else if (rightScores.length === n && meanAll >= 7.5) {
    // Cả lớp giỏi đều làm đúng câu cơ bản -> trung tính dương nhẹ
    rPb = 0.20;
  }

  const clampedP = Math.min(0.95, Math.max(0.05, p || 0.5));
  const calibratedB = Math.round(
    Math.min(2.5, Math.max(-2.5, Math.log((1 - clampedP) / clampedP))) * 100
  ) / 100;

  return {
    sampleSize: n,
    p: Math.round(p * 1000) / 1000,
    rPb: Math.round(rPb * 1000) / 1000,
    calibratedB,
  };
}

function hasValidExplanationAndLatex(q) {
  const expl = String(q?.explanation || '').trim();
  if (expl.length < 10) return false;
  const full = `${q?.question || ''} ${expl}`;
  // Không chứa thẻ HTML thô và số dấu $ (sau khi bỏ $$) phải chẵn
  if (/<(br|div|span|p|b|i|sup|sub)\b/i.test(full)) return false;
  const singleDollars = (full.replace(/\$\$/g, '').match(/\$/g) || []).length;
  return singleDollars % 2 === 0;
}

/* --------------------------------------------------------------------------
   2. GIAI ĐOẠN A & B: ĐƯA VÀO KHO ỨNG VIÊN & KIỂM ĐỊNH THĂNG HẠNG TỰ ĐỘNG
   -------------------------------------------------------------------------- */

function readLocalList(key) {
  try {
    const raw = localStorage.getItem(key);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeLocalList(key, list) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch { /* ignore */ }
}

/**
 * Giai đoạn A: Đưa các câu hỏi từ Đề Riêng Giáo Viên (khi bật `allowSelectiveHarvest`)
 * vào kho ứng viên `candidate_questions`, tự động đối chiếu trùng lặp > 80% với kho hiện tại.
 * @param {Object} teacherExamDoc
 * @param {Array<Object>} preparedQuestions
 */
export async function stageCandidateQuestionsFromTeacherExam(teacherExamDoc, preparedQuestions = []) {
  if (!teacherExamDoc?.allowSelectiveHarvest || !Array.isArray(preparedQuestions) || !preparedQuestions.length) {
    return { staged: 0, duplicates: 0 };
  }

  let existingBankPool = [];
  try {
    existingBankPool = await loadQuestions(teacherExamDoc.subjectId, {});
  } catch { /* ignore */ }

  const localCandidates = readLocalList(LOCAL_CANDIDATES_KEY);
  const byId = new Map(localCandidates.map((c) => [c.id, c]));

  let staged = 0;
  let duplicates = 0;

  for (const q of preparedQuestions) {
    let maxSim = 0;
    let duplicateOfId = null;

    // Quét nhanh trong cùng chuyên đề trước để tối ưu tốc độ
    const sameTopicPool = existingBankPool.filter((bq) => bq.topicId === q.topicId);
    const checkPool = sameTopicPool.length > 0 ? sameTopicPool : existingBankPool.slice(0, 250);

    for (const bq of checkPool) {
      const sim = computeTextSimilarity(q.question, bq.question);
      if (sim > maxSim) {
        maxSim = sim;
        duplicateOfId = bq.id;
      }
      if (maxSim > 0.82) break;
    }

    const isDup = maxSim > 0.80;
    if (isDup) duplicates += 1;
    else staged += 1;

    const candidateDoc = {
      id: q.id,
      examId: teacherExamDoc.id,
      examTitle: teacherExamDoc.title,
      subjectId: q.subjectId,
      topicId: q.topicId,
      levelId: q.levelId,
      targetPackId: packIdOf(q.subjectId, q.topicId, q.levelId),
      simHash: computeSimHashHex(q.question),
      maxSimilarity: maxSim,
      duplicateOfId: isDup ? duplicateOfId : null,
      status: isDup ? 'rejected_duplicate' : 'candidate',
      rejectReason: isDup ? `Trùng lặp ${Math.round(maxSim * 100)}% với câu ${duplicateOfId}` : null,
      metrics: { sampleSize: 0, p: null, rPb: null, calibratedB: null },
      contributorUid: q.contributorUid || teacherExamDoc.teacherId,
      contributorName: q.contributorName || teacherExamDoc.teacherName,
      questionData: q,
      createdAt: Date.now(),
    };

    byId.set(candidateDoc.id, candidateDoc);

    if (typeof navigator === 'undefined' || navigator.onLine) {
      try {
        await setDoc(doc(db, COLLECTIONS.CANDIDATE_QUESTIONS, candidateDoc.id), {
          ...candidateDoc,
          updatedAt: serverTimestamp(),
        }, { merge: true });
      } catch (err) {
        console.warn('[harvester] Lỗi lưu candidate_questions:', err);
      }
    }
  }

  writeLocalList(LOCAL_CANDIDATES_KEY, [...byId.values()]);
  return { staged, duplicates };
}

/**
 * Giai đoạn B: Chạy Kiểm định Thực nghiệm trên toàn bộ câu ứng viên của 1 đề giáo viên
 * ngay khi số học sinh nộp bài đạt `submissions.length >= minSample` (mặc định 10 học sinh).
 * @param {string} examId
 * @param {Array<Object>} submissions
 * @param {number} [minSample=MIN_EMPIRICAL_SAMPLE_SIZE]
 */
export async function evaluateAndHarvestExamCandidates(examId, submissions = [], minSample = MIN_EMPIRICAL_SAMPLE_SIZE) {
  if (!examId || !Array.isArray(submissions) || submissions.length < minSample) {
    return {
      ready: false,
      sampleSize: Array.isArray(submissions) ? submissions.length : 0,
      minRequired: minSample,
      promoted: [],
      rejected: [],
      reviewNeeded: [],
    };
  }

  const candidates = await fetchCandidateQuestions({ examId });
  const activeCandidates = candidates.filter((c) => c.status === 'candidate' || c.status === 'review_needed');
  if (!activeCandidates.length) {
    return { ready: true, sampleSize: submissions.length, minRequired: minSample, promoted: [], rejected: [], reviewNeeded: [] };
  }

  const promotedByPack = new Map();
  const promoted = [];
  const rejected = [];
  const reviewNeeded = [];

  for (const cand of activeCandidates) {
    const metrics = computeItemPsychometrics(cand.id, submissions);
    const validFormat = hasValidExplanationAndLatex(cand.questionData);
    let nextStatus = 'review_needed';
    let reason = '';

    if (metrics.rPb < 0.15) {
      nextStatus = 'rejected_low_rpb';
      reason = `Độ phân biệt thấp (r_pb = ${metrics.rPb} < 0.15) — cần rà soát lại đáp án hoặc độ rõ ràng của đề.`;
      rejected.push({ id: cand.id, metrics, reason });
    } else if (metrics.rPb >= 0.25 && metrics.p >= 0.08 && metrics.p <= 0.92 && validFormat) {
      nextStatus = 'promoted';
      reason = `Đạt chuẩn thực nghiệm (N=${metrics.sampleSize}, p=${metrics.p}, r_pb=${metrics.rPb}, b_IRT=${metrics.calibratedB}).`;
      const enrichedQ = {
        ...cand.questionData,
        empiricalIrt: {
          p: metrics.p,
          rPb: metrics.rPb,
          b: metrics.calibratedB,
          sampleSize: metrics.sampleSize,
        },
        status: 'active',
      };
      const pid = cand.targetPackId || packIdOf(cand.subjectId, cand.topicId, cand.levelId);
      if (pid) {
        if (!promotedByPack.has(pid)) promotedByPack.set(pid, []);
        promotedByPack.get(pid).push(enrichedQ);
      }
      promoted.push({ id: cand.id, packId: pid, metrics });
    } else {
      nextStatus = 'review_needed';
      reason = !validFormat
        ? `Chỉ số tốt (r_pb = ${metrics.rPb}) nhưng thiếu lời giải chi tiết (>=10 ký tự) nên chờ duyệt tay.`
        : `Độ phân biệt trung bình (r_pb = ${metrics.rPb}, p = ${metrics.p}) — chờ Admin/Tổ chuyên môn duyệt.`;
      reviewNeeded.push({ id: cand.id, metrics, reason });
    }

    cand.status = nextStatus;
    cand.metrics = metrics;
    cand.decisionNote = reason;
    cand.evaluatedAt = Date.now();

    if (typeof navigator === 'undefined' || navigator.onLine) {
      try {
        await setDoc(doc(db, COLLECTIONS.CANDIDATE_QUESTIONS, cand.id), {
          status: nextStatus,
          metrics,
          decisionNote: reason,
          evaluatedAt: cand.evaluatedAt,
          updatedAt: serverTimestamp(),
        }, { merge: true });
      } catch { /* ignore */ }
    }
  }

  // Đẩy toàn bộ các câu đạt chuẩn vào Lớp phủ Ngân hàng chung (Delta-Sync)
  for (const [pid, qs] of promotedByPack.entries()) {
    await upsertQuestionsToPackOverlay(pid, qs);
  }

  // Cập nhật lại cache local
  const allLocal = readLocalList(LOCAL_CANDIDATES_KEY);
  const mapLocal = new Map(allLocal.map((c) => [c.id, c]));
  activeCandidates.forEach((c) => mapLocal.set(c.id, c));
  writeLocalList(LOCAL_CANDIDATES_KEY, [...mapLocal.values()]);

  return {
    ready: true,
    sampleSize: submissions.length,
    minRequired: minSample,
    promoted,
    rejected,
    reviewNeeded,
  };
}

/**
 * Duyệt tay 1 chạm (dành cho Admin / Tổ trưởng chuyên môn) đối với câu ứng viên ở trạng thái `review_needed`.
 */
export async function manuallyPromoteOrRejectCandidate(candidateId, decision = 'promote') {
  const all = await fetchCandidateQuestions({});
  const target = all.find((c) => c.id === candidateId);
  if (!target) throw new Error('Không tìm thấy câu hỏi ứng viên.');

  if (decision === 'promote') {
    const pid = target.targetPackId || packIdOf(target.subjectId, target.topicId, target.levelId);
    if (!pid) throw new Error('Không xác định được Pack đích của câu hỏi.');
    await upsertQuestionsToPackOverlay(pid, [{ ...target.questionData, status: 'active' }]);
    target.status = 'promoted';
    target.decisionNote = 'Đã được duyệt thăng hạng thủ công vào kho chung.';
  } else {
    target.status = 'rejected_manual';
    target.decisionNote = 'Đã từ chối thủ công.';
  }

  const localMap = new Map(readLocalList(LOCAL_CANDIDATES_KEY).map((c) => [c.id, c]));
  localMap.set(target.id, target);
  writeLocalList(LOCAL_CANDIDATES_KEY, [...localMap.values()]);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      await updateDoc(doc(db, COLLECTIONS.CANDIDATE_QUESTIONS, target.id), {
        status: target.status,
        decisionNote: target.decisionNote,
        updatedAt: serverTimestamp(),
      });
    } catch { /* ignore */ }
  }
  return target;
}

/**
 * Tải danh sách câu hỏi ứng viên (của riêng giáo viên hoặc toàn bộ nếu là Admin).
 */
export async function fetchCandidateQuestions({ examId = null } = {}) {
  const user = getState('user') || auth.currentUser;
  const isAdmin = user?.email === ADMIN_EMAIL || user?.role === 'admin';
  const local = readLocalList(LOCAL_CANDIDATES_KEY);
  const byId = new Map();

  local.forEach((c) => {
    if (examId && c.examId !== examId) return;
    if (!isAdmin && user?.uid && c.contributorUid && c.contributorUid !== user.uid) return;
    byId.set(c.id, c);
  });

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      let qRef;
      if (examId) {
        qRef = query(collection(db, COLLECTIONS.CANDIDATE_QUESTIONS), where('examId', '==', examId), limit(60));
      } else if (isAdmin) {
        qRef = query(collection(db, COLLECTIONS.CANDIDATE_QUESTIONS), limit(60));
      } else if (user?.uid) {
        qRef = query(collection(db, COLLECTIONS.CANDIDATE_QUESTIONS), where('contributorUid', '==', user.uid), limit(60));
      }
      if (qRef) {
        const snap = await getDocs(qRef);
        snap.forEach((d) => byId.set(d.id, { id: d.id, ...d.data() }));
      }
    } catch (err) {
      console.warn('[harvester] Không đọc được candidate_questions:', err);
    }
  }

  return [...byId.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/* --------------------------------------------------------------------------
   3. BÁO LỖI CÂU HỎI & HIỆU CHỈNH NHÃN NÓNG (ERRATA & TAG CALIBRATION)
   -------------------------------------------------------------------------- */

export const REPORT_ISSUE_TYPES = Object.freeze([
  { id: 'wrong_topic', label: 'Sai chuyên đề (topic)' },
  { id: 'wrong_level', label: 'Độ khó chưa sát (NB/TH/VD/VDC)' },
  { id: 'formula_display', label: 'Lỗi hiển thị công thức / hình vẽ' },
  { id: 'wrong_answer', label: 'Nghi ngờ đáp án / lời giải' },
]);

/**
 * Học sinh hoặc Giáo viên gửi báo lỗi nhanh cho 1 câu hỏi bất kỳ.
 */
export async function submitQuestionErrataReport({
  question,
  issueType = 'wrong_answer',
  note = '',
  suggestedTopicId = null,
  suggestedLevelId = null,
}) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập để gửi báo cáo câu hỏi.');
  if (!question?.id) throw new Error('Thiếu mã định danh câu hỏi.');

  const reportId = `rep_${question.id}_${Date.now().toString(36)}`;
  const reportDoc = {
    id: reportId,
    questionId: question.id,
    subjectId: question.subjectId || 'toan',
    currentTopicId: question.topicId || '',
    currentLevelId: question.levelId || 'TH',
    suggestedTopicId: suggestedTopicId || question.topicId || '',
    suggestedLevelId: suggestedLevelId || question.levelId || 'TH',
    issueType,
    note: String(note || '').trim().slice(0, 500),
    questionSnapshot: {
      id: question.id,
      part: question.part,
      type: question.type,
      subjectId: question.subjectId,
      topicId: question.topicId,
      levelId: question.levelId,
      skill: question.skill || null,
      question: question.question,
      options: question.options || [],
      statements: question.statements || null,
      answer: question.answer,
      explanation: question.explanation || '',
      image: question.image || null,
      geogebra: question.geogebra || null,
    },
    reporterUid: user.uid,
    reporterEmail: user.email || '',
    status: 'open', // 'open' | 'resolved' | 'dismissed'
    createdAt: Date.now(),
  };

  const local = readLocalList(LOCAL_REPORTS_KEY);
  local.unshift(reportDoc);
  writeLocalList(LOCAL_REPORTS_KEY, local);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      await setDoc(doc(db, COLLECTIONS.QUESTION_REPORTS, reportId), {
        ...reportDoc,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('[errata] Lỗi ghi báo cáo lên Firestore (đã lưu cục bộ):', err);
    }
  }

  return reportDoc;
}

export async function fetchQuestionErrataReports() {
  const local = readLocalList(LOCAL_REPORTS_KEY);
  const byId = new Map(local.map((r) => [r.id, r]));

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      const snap = await getDocs(query(collection(db, COLLECTIONS.QUESTION_REPORTS), limit(50)));
      snap.forEach((d) => byId.set(d.id, { id: d.id, ...d.data() }));
    } catch { /* ignore */ }
  }

  return [...byId.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/**
 * Sửa nóng câu hỏi hoặc hiệu chỉnh lại `topicId` / `levelId` ngay trên giao diện Web (giữ nguyên `id` gốc bất biến!).
 * Nếu đổi chuyên đề hoặc mức độ: đánh dấu ẩn ở pack cũ (`targetPackId` trỏ sang pack mới) và ghi câu hỏi vào pack mới.
 */
export async function applyHotfixFromErrataReport(report, patch = {}) {
  if (!report?.questionSnapshot?.id) throw new Error('Báo cáo thiếu dữ liệu câu hỏi gốc.');
  const snap = report.questionSnapshot;

  const newTopicId = patch.topicId || report.suggestedTopicId || snap.topicId;
  const newLevelId = patch.levelId || report.suggestedLevelId || snap.levelId;
  const oldPackId = packIdOf(snap.subjectId, snap.topicId, snap.levelId);
  const newPackId = packIdOf(snap.subjectId, newTopicId, newLevelId);

  const updatedQuestion = {
    ...snap,
    topicId: newTopicId,
    levelId: newLevelId,
    question: patch.question !== undefined ? String(patch.question).trim() : snap.question,
    explanation: patch.explanation !== undefined ? String(patch.explanation).trim() : snap.explanation,
    answer: patch.answer !== undefined ? patch.answer : snap.answer,
    targetPackId: newPackId,
    status: patch.retire ? 'retired' : 'active',
  };

  // Nếu chuyển sang pack mới -> ghi bản đánh dấu chuyển hướng ở pack cũ để không bị lặp 2 nơi
  if (oldPackId && newPackId && oldPackId !== newPackId) {
    await upsertQuestionsToPackOverlay(oldPackId, [{
      id: snap.id,
      part: snap.part,
      type: snap.type,
      question: snap.question,
      targetPackId: newPackId,
      status: 'retired',
    }]);
  }

  if (newPackId) {
    await upsertQuestionsToPackOverlay(newPackId, [updatedQuestion]);
  }

  report.status = 'resolved';
  report.resolvedAt = Date.now();
  const localMap = new Map(readLocalList(LOCAL_REPORTS_KEY).map((r) => [r.id, r]));
  localMap.set(report.id, report);
  writeLocalList(LOCAL_REPORTS_KEY, [...localMap.values()]);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    try {
      await updateDoc(doc(db, COLLECTIONS.QUESTION_REPORTS, report.id), {
        status: 'resolved',
        resolvedAt: report.resolvedAt,
        updatedAt: serverTimestamp(),
      });
    } catch { /* ignore */ }
  }

  return { updatedQuestion, oldPackId, newPackId };
}

/**
 * Khi giáo viên TÍCH CHỌN cho phép đóng góp câu hỏi:
 * 1) Kiểm tra trùng lặp với toàn bộ ngân hàng hiện có của môn (SimHash + Jaccard > 80%).
 * 2) Các câu chưa có trong hệ thống được phân loại đúng `{subjectId}-{topicId}-{levelId}`
 *    và đưa thẳng lên Lớp phủ Ngân hàng chung (`question_packs_overlay/{packId}`).
 * @param {Object} teacherExamDoc
 * @param {Array<Object>} preparedQuestions
 * @returns {Promise<{published: number, duplicates: number}>}
 */
export async function publishContributedQuestionsToSystem(teacherExamDoc, preparedQuestions = []) {
  if (!teacherExamDoc?.allowSelectiveHarvest || !preparedQuestions.length) {
    return { published: 0, duplicates: 0 };
  }

  const subjectId = teacherExamDoc.subjectId || 'toan';
  let existingPool = [];
  try {
    existingPool = await loadQuestions(subjectId, {});
  } catch {
    existingPool = [];
  }

  const existingTexts = existingPool.map((q) => String(q.question || ''));
  const existingHashes = new Set(existingTexts.map((t) => computeSimHashHex(t)));

  const byPack = new Map();
  let published = 0;
  let duplicates = 0;

  for (const q of preparedQuestions) {
    const qText = String(q.question || '').trim();
    if (!qText || qText.length < 8) continue;

    const hash = computeSimHashHex(qText);
    const isDup =
      existingHashes.has(hash) ||
      existingTexts.some((ex) => computeTextSimilarity(qText, ex) >= 0.8);

    if (isDup) {
      duplicates += 1;
      continue;
    }

    existingHashes.add(hash);
    existingTexts.push(qText);

    const topicId = q.topicId && q.topicId !== 'CUSTOM' ? q.topicId : 'CHUNG';
    const levelId = ['NB', 'TH', 'VD', 'VDC'].includes(q.levelId) ? q.levelId : 'TH';
    const pid = packIdOf(subjectId, topicId, levelId);
    if (!byPack.has(pid)) byPack.set(pid, []);
    byPack.get(pid).push({
      ...q,
      topicId,
      levelId,
      status: 'active',
      version: Date.now(),
      contributedAt: Date.now(),
    });
    published += 1;
  }

  for (const [pid, list] of byPack.entries()) {
    try {
      await upsertQuestionsToPackOverlay(pid, list);
    } catch (err) {
      console.warn(`[harvester] Không đẩy được pack ${pid} lên lớp phủ:`, err);
    }
  }

  return { published, duplicates };
}
