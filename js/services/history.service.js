/* ==========================================================================
   js/services/history.service.js — Lịch sử thi (users/{uid}/history/{id})
   - Lưu kết quả có dự phòng offline (localStorage queue).
   - ID document được sinh phía client TRƯỚC khi ghi => ghi lại nhiều lần
     (retry/flush) chỉ ghi đè cùng 1 document, KHÔNG tạo bản ghi trùng.
   - Auto-clean: xóa bản ghi cũ hơn 365 ngày, chạy ngầm mỗi lần đăng nhập.
   Dev by Thkc
   ========================================================================== */

import {
  auth,
  db,
  COLLECTIONS,
  doc,
  setDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  writeBatch,
  Timestamp,
  serverTimestamp,
} from '../core/firebase.js';

import {
  enqueue,
  getQueue,
  registerFlusher,
  withTimeout,
  isOnline,
} from './offline.service.js';
import {
  formatLocalDay,
  getStreakCloudPayload,
  ingestProgressSummaryForStreak,
  ingestStreakDays,
  markStreakCloudSynced,
} from '../ui/streak.js';

const RETENTION_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
const WRITE_TIMEOUT_MS = 8000;
const READ_TIMEOUT_MS = 6000;
const CLEAN_BATCH_SIZE = 400; // < 500 (giới hạn writeBatch)
const ATTEMPT_SNAPSHOT_KEY = 'thkc_attempt_snapshots_v1';
const MAX_LOCAL_SNAPSHOTS = 20;

function compactQuestionsForSnapshot(questions = []) {
  const keepSafeImg = (img) => (typeof img === 'string' && !img.startsWith('data:image/') ? img : undefined);
  return (Array.isArray(questions) ? questions : []).map((q) => ({
    id: q.id || q.key,
    key: q.key || q.id,
    ...(q.originalKey ? { originalKey: q.originalKey } : {}),
    ...(q.version !== undefined && q.version !== null && String(q.version).trim() !== '' ? { version: q.version } : {}),
    ...(q.packVersion ? { packVersion: String(q.packVersion) } : {}),
    part: q.part,
    type: q.type,
    subjectId: q.subjectId,
    allowSelectiveHarvest: q.allowSelectiveHarvest,
    evalSource:q.evalSource,
    qualityFlag:q.qualityFlag,
    empiricalIrt:q.empiricalIrt,
    stmtLevels:q.stmtLevels,
    tolerance:q.tolerance,
    topicId: q.topicId,
    ...(q.topicName ? { topicName: q.topicName } : {}),
    ...(q.skill ? { skill: q.skill } : {}),
    levelId: q.levelId,
    ...(q.groupId ? { groupId: String(q.groupId) } : {}),
    ...(Number.isInteger(q.groupOrder) ? { groupOrder: q.groupOrder } : {}),
    ...(Number.isInteger(q.groupSize) ? { groupSize: q.groupSize } : {}),
    ...(Number.isInteger(q.groupRefNum) ? { groupRefNum: q.groupRefNum } : {}),
    ...(Number.isInteger(q.groupRefStart) ? { groupRefStart: q.groupRefStart } : {}),
    ...(Number.isInteger(q.groupRefEnd) ? { groupRefEnd: q.groupRefEnd } : {}),
    ...(q.stimulus && typeof q.stimulus === 'object'
      ? {
          stimulus: {
            title: String(q.stimulus.title || ''),
            instruction: String(q.stimulus.instruction || ''),
            content: String(q.stimulus.content || ''),
            ...(keepSafeImg(q.stimulus.image) ? { image: keepSafeImg(q.stimulus.image) } : {}),
          },
        }
      : {}),
    ...(Number.isFinite(Number(q.points)) ? { points: Number(q.points) } : {}),
    question: q.question || '',
    ...(keepSafeImg(q.image) ? { image: keepSafeImg(q.image) } : {}),
    ...(Array.isArray(q.options)
      ? {
          options: q.options.map((o, i) => (
            typeof o === 'string'
              ? { index: i, text: o }
              : { index: Number.isInteger(o?.index) ? o.index : i, text: o?.text || '', ...(keepSafeImg(o?.image) ? { image: keepSafeImg(o?.image) } : {}) }
          )),
        }
      : {}),
    ...(Array.isArray(q.statements) ? { statements: q.statements.map((s) => ({ ...s })) } : {}),
    ...(q.answer !== undefined ? { answer: q.answer } : {}),
    ...(q.explanation ? { explanation: q.explanation } : {}),
  }));
}

/**
 * Lưu nhanh danh sách mã câu & đáp án đã chọn của 20 bài gần nhất vào localStorage
 * để học sinh bấm xem lại chi tiết lịch sử bài làm cũ.
 */
export function saveLocalAttemptSnapshot(attemptId, result) {
  const uid = auth.currentUser?.uid || 'anon';
  if (!attemptId || !Array.isArray(result?.questions)) return;
  try {
    const key = `${ATTEMPT_SNAPSHOT_KEY}_${uid}`;
    const raw = JSON.parse(localStorage.getItem(key) || '{}');
    const entries = Object.entries(raw && typeof raw === 'object' ? raw : {});
    entries.unshift([
      attemptId,
      {
        id: attemptId,
        archiveId: result.archiveId,
        allowSelectiveHarvest: result.allowSelectiveHarvest,
        subjectId: result.subjectId,
        subjectName: result.subjectName,
        topicId: result.topicId || null,
        levelId: result.levelId || null,
        assignmentId: result.assignmentId || null,
        scoreVisibility: result.scoreVisibility || 'immediate',
        answerVisibility: result.answerVisibility || 'immediate',
        resultsReleased: Boolean(result.resultsReleased),
        allowRetake: result.allowRetake !== false,
        score: result.score,
        earnedPoints: result.earnedPoints,
        maxPoints: result.maxPoints,
        correct: result.correct,
        wrong: result.wrong,
        unanswered: result.unanswered,
        total: result.total,
        durationSec: result.durationSec,
        isRetry: Boolean(result.isRetry),
        isRemedial: Boolean(result.isRemedial),
        isSrsReview: Boolean(result.isSrsReview),
        cbtMode: Boolean(result.cbtMode),
        ...(result.timePerQuestion && typeof result.timePerQuestion === 'object' ? { timePerQuestion: result.timePerQuestion } : {}),
        createdAt: result.createdAt || Date.now(),
        questionKeys: result.questions.map((q) => q.key),
        questionsSnapshot: compactQuestionsForSnapshot(result.questions),
        answers: result.answers || {},
      },
    ]);
    const trimmed = Object.fromEntries(entries.slice(0, MAX_LOCAL_SNAPSHOTS));
    try {
      localStorage.setItem(key, JSON.stringify(trimmed));
    } catch {
      const lighter = Object.fromEntries(entries.slice(0, 8).map(([k, v], i) => [k, i < 5 ? v : { ...v, questionsSnapshot: undefined }]));
      localStorage.setItem(key, JSON.stringify(lighter));
    }
  } catch { /* ignore quota */ }
}

/** Đọc snapshot bài làm cũ theo `attemptId` (trả `null` nếu không có). */
export function loadLocalAttemptSnapshot(attemptId) {
  const uid = auth.currentUser?.uid || 'anon';
  if (!attemptId) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(`${ATTEMPT_SNAPSHOT_KEY}_${uid}`) || '{}');
    return raw?.[attemptId] || null;
  } catch {
    return null;
  }
}

/** Cập nhật nhanh cờ công bố điểm/đáp án trên snapshot local sau khi Giáo viên mở khóa. */
export function updateLocalAttemptSnapshotVisibility(attemptId, patch = {}) {
  const uid = auth.currentUser?.uid || 'anon';
  if (!attemptId || !patch || typeof patch !== 'object') return;
  try {
    const key = `${ATTEMPT_SNAPSHOT_KEY}_${uid}`;
    const raw = JSON.parse(localStorage.getItem(key) || '{}');
    if (raw && raw[attemptId]) {
      raw[attemptId] = { ...raw[attemptId], ...patch };
      localStorage.setItem(key, JSON.stringify(raw));
    }
  } catch { /* ignore */ }
}

/** @param {string} uid */
const historyCol = (uid) => collection(db, COLLECTIONS.USERS, uid, COLLECTIONS.HISTORY);

/**
 * @typedef {Object} HistoryRecord
 * @property {string}   id
 * @property {string}   subjectId
 * @property {string}   subjectName
 * @property {string|null} topicId   Mã chuyên đề (null = trộn nhiều chuyên đề)
 * @property {string|null} levelId   NB | TH | VD | VDC (null = trộn nhiều mức)
 * @property {number}   score         Điểm thang 10 (làm tròn 2 chữ số)
 * @property {number}   correct
 * @property {number}   wrong
 * @property {number}   unanswered
 * @property {number}   total
 * @property {number}   durationSec
 * @property {string[]} wrongIds      Key các câu sai/bỏ trống
 * @property {boolean}  isRetry
 * @property {number}   createdAt     Epoch ms (ngày thi)
 * @property {boolean}  [pending]     Chỉ có ở client: đang chờ đồng bộ
 */

/**
 * Ghi 1 bản ghi lên Firestore (idempotent nhờ ID cố định)
 * ĐỒNG THỜI cập nhật tóm tắt tiến độ (`progressSummary`) vào `users/{uid}` để mở app chỉ tốn 1 read.
 * @param {HistoryRecord} record
 * @param {string} uid
 */
async function writeRemote(record, uid) {
  const { id, createdAt, pending, ...rest } = record;
  const batch = writeBatch(db);
  batch.set(doc(db, COLLECTIONS.USERS, uid, COLLECTIONS.HISTORY, id), {
    ...rest,
    createdAt: Timestamp.fromMillis(createdAt),
    syncedAt: serverTimestamp(),
  });

  // Gộp cập nhật tóm tắt tiến độ + chuỗi lửa _streak vào cùng 1 writeBatch (tiết kiệm 1 round-trip & atomic)
  const totalNum = Number(record.total) || 0;
  const unansweredNum = Number(record.unanswered ?? 0);
  if (totalNum > 0 && unansweredNum < totalNum && Number(createdAt) > 0) {
    const dayStr = formatLocalDay(Number(createdAt));
    if (dayStr) ingestStreakDays(uid, [dayStr], 0);
  }
  const pKey = inferProgressKeyFromRecord(record);
  const streakPayload = getStreakCloudPayload(uid);
  if (pKey || streakPayload) {
    const summaryPatch = {};
    if (pKey) {
      summaryPatch[pKey] = {
        score: Number(record.score) || 0,
        correct: Number(record.correct) || 0,
        total: totalNum,
        answered: Math.max(0, totalNum - unansweredNum),
        createdAt: Number(createdAt) || Date.now(),
      };
    }
    if (streakPayload) {
      summaryPatch._streak = streakPayload;
    }
    batch.set(
      doc(db, COLLECTIONS.USERS, uid),
      {
        progressSummary: summaryPatch,
        progressUpdatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }
  await batch.commit();
  const todayStr = formatLocalDay();
  if (streakPayload && Array.isArray(streakPayload.days) && todayStr && streakPayload.days.includes(todayStr)) {
    markStreakCloudSynced(uid, streakPayload.days);
  }
}

registerFlusher('history', writeRemote);

/**
 * Tạo bản ghi lịch sử thuần JSON từ kết quả chấm điểm.
 * @param {Object} result  Kết quả từ grader + thông tin bài
 * @param {string} uid
 * @returns {HistoryRecord}
 */
function buildRecord(result, uid) {
  const total = Number(result.total) || 0;
  const correct = Number(result.correct) || 0;
  const earned = result.earnedPoints !== undefined ? Number(result.earnedPoints) : correct;
  const computedScore = result.score !== undefined
    ? Number(result.score)
    : (total ? Math.round((earned / total) * 1000) / 100 : 0);

  return {
    id: doc(historyCol(uid)).id, // sinh ID offline được
    subjectId: String(result.subjectId || ''),
    subjectName: String(result.subjectName || '').trim().slice(0, 100),
    topicId: result.topicId ? String(result.topicId) : null,
    levelId: result.levelId ? String(result.levelId) : null,
    assignmentId: result.assignmentId ? String(result.assignmentId) : null,
    score: computedScore,
    correct,
    wrong: Number(result.wrong) || 0,
    unanswered: Number(result.unanswered) || 0,
    total,
    durationSec: Math.max(0, Math.round(Number(result.durationSec) || 0)),
    wrongIds: Array.isArray(result.wrongIds) ? result.wrongIds.map(String) : [],
    isRetry: Boolean(result.isRetry),
    createdAt: Number(result.createdAt) || Date.now(),
  };
}

/* --------------------------------------------------------------------------
   Theo dõi trạng thái "Đã làm / Chưa làm" & phân loại màu theo điểm
   - Dưới 5đ (< 5): màu đỏ ('low')
   - 5đ đến dưới 8đ (5 <= score < 8): màu xanh dương ('mid')
   - 8đ đến 10đ (score >= 8): màu xanh lá ('good')
   -------------------------------------------------------------------------- */

const PROGRESS_STORAGE_PREFIX = 'thkc_progress_';

/** @type {Map<string, {score: number, correct: number, total: number, createdAt: number}>} */
const progressMap = new Map();

/**
 * Tạo khóa tiến độ cho một phạm vi ôn tập: `{môn}:{chuyên đề|*}:{mức|*}`.
 * @param {{subjectId?: string|null, topicId?: string|null, levelId?: string|null}} opts
 * @returns {string}
 */
export function buildProgressKey({ subjectId, topicId, levelId } = {}) {
  return `${String(subjectId || '').trim()}:${topicId || '*'}:${levelId || '*'}`;
}

/**
 * Suy luận khóa tiến độ từ bản ghi lịch sử (bản ghi cũ chưa có `topicId` bị bỏ qua).
 * @param {any} rec
 * @returns {string|null}
 */
function inferProgressKeyFromRecord(rec) {
  if (!rec || !rec.subjectId || !rec.topicId) return null;
  return buildProgressKey(rec);
}

function saveProgressToLocal(uid) {
  if (!uid) return;
  try {
    const obj = Object.fromEntries(progressMap.entries());
    localStorage.setItem(`${PROGRESS_STORAGE_PREFIX}${uid}`, JSON.stringify(obj));
  } catch (err) {
    console.warn('[history] Không lưu được cache tiến độ vào localStorage:', err);
  }
}

function loadProgressFromLocal(uid) {
  progressMap.clear();
  if (!uid) return;
  try {
    const raw = localStorage.getItem(`${PROGRESS_STORAGE_PREFIX}${uid}`);
    if (!raw) return;
    const obj = JSON.parse(raw);
    if (obj && typeof obj === 'object') {
      for (const [k, v] of Object.entries(obj)) {
        if (v && typeof v.score === 'number') {
          progressMap.set(k, v);
        }
      }
    }
  } catch (err) {
    console.warn('[history] Lỗi đọc cache tiến độ từ localStorage:', err);
  }
}

function applyRecordToProgress(rec) {
  const key = inferProgressKeyFromRecord(rec);
  if (!key) return;
  const prev = progressMap.get(key);
  const createdAt = Number(rec.createdAt) || 0;
  const total = Number(rec.total) || 0;
  const unanswered = Number(rec.unanswered ?? 0);
  const answered = typeof rec.answered === 'number'
    ? Math.max(0, Number(rec.answered) || 0)
    : Math.max(0, total - unanswered);
  // Lưu kết quả của lần làm bài mới nhất (hoặc nếu chưa có)
  if (!prev || createdAt >= (prev.createdAt || 0)) {
    progressMap.set(key, {
      score: Number(rec.score) || 0,
      correct: Number(rec.correct) || 0,
      total,
      answered,
      createdAt,
    });
  }
}

/**
 * Nạp trực tiếp `progressSummary` từ document `users/{uid}` (đã lấy ở `loadUserProfile`)
 * vào `progressMap` mà KHÔNG cần tốn thêm 150 lượt đọc Firestore.
 * @param {Object|null} summaryObj
 */
export function hydrateProgressFromSummary(summaryObj) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  loadProgressFromLocal(uid);
  if (summaryObj && typeof summaryObj === 'object') {
    for (const [k, v] of Object.entries(summaryObj)) {
      if (v && typeof v.score === 'number') {
        const prev = progressMap.get(k);
        if (!prev || (Number(v.createdAt) || 0) >= (prev.createdAt || 0)) {
          const entry = {
            score: Number(v.score) || 0,
            correct: Number(v.correct) || 0,
            total: Number(v.total) || 0,
            createdAt: Number(v.createdAt) || 0,
          };
          if (typeof v.answered === 'number') {
            entry.answered = Math.max(0, Number(v.answered) || 0);
          } else if (typeof v.unanswered === 'number') {
            entry.answered = Math.max(0, entry.total - (Number(v.unanswered) || 0));
          } else if (prev && Number(v.createdAt) === Number(prev.createdAt) && typeof prev.answered === 'number') {
            entry.answered = prev.answered;
          }
          progressMap.set(k, entry);
        }
      }
    }
    saveProgressToLocal(uid);
    ingestProgressSummaryForStreak(uid, summaryObj);
  }
}

/**
 * Lấy trạng thái Đã làm / Chưa làm và phân loại màu sắc theo điểm số:
 * - Chưa làm: `{ done: false, level: 'none', text: 'Chưa làm' }`
 * - Dưới 5đ (< 5): `{ done: true, level: 'low', score, text: 'Đã làm · Xđ' }` (Màu đỏ)
 * - Từ 5đ đến dưới 8đ (5 <= score < 8): `{ done: true, level: 'mid', score, text: 'Đã làm · Xđ' }` (Màu xanh dương)
 * - Từ 8đ đến 10đ (score >= 8): `{ done: true, level: 'good', score, text: 'Đã làm · Xđ' }` (Màu xanh lá)
 * @param {{subjectId?: string|null, topicId?: string|null, levelId?: string|null}} opts
 */
export function getAttemptStatus(opts = {}) {
  const key = buildProgressKey(opts);
  const entry = progressMap.get(key);
  if (!entry) {
    return {
      done: false,
      level: 'none',
      score: null,
      text: 'Chưa làm',
    };
  }
  const score = Number(entry.score) || 0;
  const formattedScore = Number.isInteger(score) ? String(score) : score.toFixed(1).replace(/\.0$/, '');
  /** @type {'low'|'mid'|'good'} */
  let level = 'low';
  if (score >= 8) {
    level = 'good';
  } else if (score >= 5) {
    level = 'mid';
  }
  return {
    done: true,
    level,
    score,
    text: `Đã làm · ${formattedScore}đ`,
  };
}

/**
 * Đồng bộ trạng thái bài đã làm ở quy mô 10.000 người dùng:
 * - Nếu đã có `progressSummary` từ `users/{uid}` hoặc cache localStorage -> chỉ đọc tối đa 5 bài gần nhất.
 * - Chỉ khi tài khoản cũ chưa từng có `progressSummary` mới đọc 30 bài gần nhất 1 lần duy nhất để khởi tạo `progressSummary`.
 * @param {Object|null} [remoteSummary]
 */
export async function syncUserProgress(remoteSummary = null) {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    progressMap.clear();
    return;
  }
  hydrateProgressFromSummary(remoteSummary);

  // Nếu tài khoản đã có dữ liệu trong progressSummary (hoặc local cache), không cần quét 150 docs nữa!
  if (remoteSummary && Object.keys(remoteSummary).some((k) => k !== '_streak')) {
    return;
  }
  if (progressMap.size > 0) {
    return;
  }

  // Fallback một lần duy nhất cho tài khoản cũ chưa có progressSummary: đọc tối đa 25 bài gần nhất và lưu lại summary
  await fetchRecentHistory(25);
  saveProgressToLocal(uid);
  if (progressMap.size > 0 && isOnline()) {
    try {
      const summaryObj = Object.fromEntries(progressMap.entries());
      const streakPayload = getStreakCloudPayload(uid);
      if (streakPayload) summaryObj._streak = streakPayload;
      await setDoc(doc(db, COLLECTIONS.USERS, uid), { progressSummary: summaryObj }, { merge: true });
    } catch { /* ignore */ }
  }
}

/**
 * Lưu kết quả bài thi. Không throw khi lỗi mạng — tự chuyển sang hàng đợi offline.
 * @param {Object} result
 * @returns {Promise<{status: 'synced'|'queued', record: HistoryRecord}>}
 */
export async function saveResult(result) {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Chưa đăng nhập — không thể lưu kết quả.');

  const record = buildRecord(result, uid);
  saveLocalAttemptSnapshot(record.id, result);
  applyRecordToProgress(record);
  saveProgressToLocal(uid);

  const queueIt = () => {
    enqueue({ type: 'history', uid, payload: record, dedupeKey: `history:${record.id}` });
    return { status: 'queued', record };
  };

  if (!isOnline()) return queueIt();

  try {
    await withTimeout(writeRemote(record, uid), WRITE_TIMEOUT_MS, 'Lưu kết quả');
    return { status: 'synced', record };
  } catch (err) {
    console.warn('[history] Lưu lên mây thất bại, chuyển sang localStorage:', err);
    return queueIt();
  }
}

/**
 * Lấy lịch sử gần đây: gộp bản trên mây + bản đang chờ đồng bộ.
 * @param {number} [count=5]
 * @returns {Promise<HistoryRecord[]>}
 */
export async function fetchRecentHistory(count = 5) {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];

  /** @type {Map<string, HistoryRecord>} */
  const merged = new Map();

  getQueue(uid, 'history').forEach((item) => {
    const rec = { ...item.payload, pending: true };
    merged.set(item.payload.id, rec);
    applyRecordToProgress(rec);
  });

  if (isOnline()) {
    try {
      const snap = await withTimeout(
        getDocs(query(historyCol(uid), orderBy('createdAt', 'desc'), limit(count))),
        READ_TIMEOUT_MS,
        'Tải lịch sử'
      );
      snap.forEach((d) => {
        const data = d.data();
        const rec = {
          ...data,
          id: d.id,
          createdAt: data.createdAt?.toMillis?.() ?? 0,
          pending: false,
        };
        merged.set(d.id, rec);
        applyRecordToProgress(rec);
      });
      saveProgressToLocal(uid);
    } catch (err) {
      console.warn('[history] Không tải được lịch sử từ mây:', err);
    }
  }

  const streakDays = [];
  for (const rec of merged.values()) {
    const total = Number(rec.total) || 0;
    const unanswered = Number(rec.unanswered ?? 0);
    const createdAt = Number(rec.createdAt) || 0;
    if (total > 0 && unanswered < total && createdAt > 0) {
      const d = formatLocalDay(createdAt);
      if (d) streakDays.push(d);
    }
  }
  if (streakDays.length) {
    ingestStreakDays(uid, streakDays, 0);
  }

  return [...merged.values()]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, count);
}

/* --------------------------------------------------------------------------
   Auto-clean: xóa lịch sử cũ hơn 365 ngày
   -------------------------------------------------------------------------- */

/** uid đã dọn trong phiên hiện tại (tránh chạy lặp khi auth state đổi nhiều lần) */
const cleanedThisSession = new Set();

/**
 * Quét và xóa các bản ghi cũ hơn RETENTION_DAYS của user hiện tại.
 * Truy vấn 1 trường (createdAt) nên không cần tạo composite index.
 * @returns {Promise<number>} Số bản ghi đã xóa
 */
export async function autoCleanHistory() {
  const uid = auth.currentUser?.uid;
  if (!uid || !isOnline() || cleanedThisSession.has(uid)) return 0;

  // Throttle tối đa 1 lần / 7 ngày qua localStorage để tránh đốt 1 Read mỗi lần F5
  const cleanKey = `thkc_last_autoclean_${uid}`;
  try {
    const lastClean = Number(localStorage.getItem(cleanKey) || 0);
    if (lastClean && Date.now() - lastClean < 7 * DAY_MS) {
      cleanedThisSession.add(uid);
      return 0;
    }
  } catch { /* ignore */ }
  cleanedThisSession.add(uid);

  const cutoff = Timestamp.fromMillis(Date.now() - RETENTION_DAYS * DAY_MS);
  let deleted = 0;

  try {
    // Lặp theo lô cho tới khi hết bản ghi cũ
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const snap = await withTimeout(
        getDocs(query(historyCol(uid), where('createdAt', '<', cutoff), limit(CLEAN_BATCH_SIZE))),
        READ_TIMEOUT_MS,
        'Quét lịch sử cũ'
      );
      if (snap.empty) break;

      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await withTimeout(batch.commit(), WRITE_TIMEOUT_MS, 'Xóa lịch sử cũ');

      deleted += snap.size;
      if (snap.size < CLEAN_BATCH_SIZE) break;
    }
    try { localStorage.setItem(cleanKey, String(Date.now())); } catch { /* ignore */ }
    if (deleted) console.info(`[history] Auto-clean: đã xóa ${deleted} bản ghi > ${RETENTION_DAYS} ngày.`);
  } catch (err) {
    cleanedThisSession.delete(uid); // cho phép thử lại lần sau
    console.warn('[history] Auto-clean thất bại:', err);
  }

  return deleted;
}

/** Lên lịch auto-clean khi trình duyệt rảnh (không ảnh hưởng tốc độ mở app). */
export function scheduleAutoClean() {
  const run = () => { autoCleanHistory(); };
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(run, { timeout: 5000 });
  } else {
    setTimeout(run, 3000);
  }
}
