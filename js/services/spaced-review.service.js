/* ==========================================================================
   js/services/spaced-review.service.js — Sổ lỗi & Lặp lại ngắt quãng (SRS)
   - Tự động thu nhận câu sai từ các bài làm có đáp án, lên lịch ôn tập theo SM-2
     kết hợp hệ số điều chỉnh theo nguyên nhân sai do học sinh tự gắn nhãn.
   - Lưu tách theo UID trong localStorage (`thkc_srs_notebook_v1_<uid>`).
   Dev by Thkc
   ========================================================================== */

import { readJson, writeJson, scopedKey } from '../core/storage.js';
import { loadQuestionsByKeys } from './data.service.js';

const SRS_STORAGE_PREFIX = 'thkc_srs_notebook_v1';
const MAX_SRS_ITEMS = 200;
const STATIC_KEY_REGEX = /^(?:T[A-Z0-9]+-)?[A-Z0-9_]+-[A-Z0-9_]+-(?:NB|TH|VD|VDC)-\d+$/;

export const MISTAKE_CAUSES = Object.freeze([
  Object.freeze({
    id: 'concept_gap',
    label: 'Hổng kiến thức',
    shortLabel: 'Hổng kiến thức',
    icon: '📚',
    archetype: 'CONCEPT_GAP',
    intervalFactor: 0.7,
  }),
  Object.freeze({
    id: 'careless',
    label: 'Tính nhầm / Cẩu thả',
    shortLabel: 'Cẩu thả',
    icon: '⚡',
    archetype: 'CALCULATION_TRAP',
    intervalFactor: 1.0,
  }),
  Object.freeze({
    id: 'misread',
    label: 'Đọc sai đề',
    shortLabel: 'Đọc sai đề',
    icon: '👀',
    archetype: 'RUSH_GUESSING',
    intervalFactor: 1.1,
  }),
  Object.freeze({
    id: 'time_pressure',
    label: 'Hết giờ / Áp lực',
    shortLabel: 'Hết giờ',
    icon: '⏱️',
    archetype: 'RUSH_GUESSING',
    intervalFactor: 1.0,
  }),
]);

const CAUSE_BY_ID = new Map(MISTAKE_CAUSES.map((c) => [c.id, c]));

/**
 * Mốc 04:00 sáng theo giờ địa phương của `daysToAdd` ngày tiếp theo.
 * @param {number} nowMs
 * @param {number} daysToAdd
 * @returns {number}
 */
function startOfNextLocalDay(nowMs = Date.now(), daysToAdd = 1) {
  const d = new Date(nowMs);
  d.setHours(4, 0, 0, 0);
  d.setDate(d.getDate() + Math.max(0, Number(daysToAdd) || 0));
  return d.getTime();
}

function getStageFromReps(reps) {
  if (reps >= 3) return 'mastered';
  if (reps === 1 || reps === 2) return 'reviewing';
  return 'learning';
}

function stripHeavyImage(img) {
  if (typeof img !== 'string') return null;
  if (img.startsWith('data:image/')) return null;
  return img;
}

function buildCompactSnapshot(q, fallback = {}) {
  if (!q || typeof q !== 'object') return null;
  const key = String(q.key || q.id || '');
  const compactStimulus = q.stimulus && typeof q.stimulus === 'object'
    ? {
        title: String(q.stimulus.title || ''),
        instruction: String(q.stimulus.instruction || ''),
        content: String(q.stimulus.content || ''),
        image: stripHeavyImage(q.stimulus.image),
      }
    : null;
  return {
    id: q.id || key,
    key,
    part: q.part ?? fallback.part ?? 1,
    type: q.type || 'mcq',
    subjectId: q.subjectId || fallback.subjectId || 'toan',
    topicId: q.topicId ?? fallback.topicId ?? null,
    levelId: q.levelId ?? fallback.levelId ?? null,
    ...(q.groupId ? { groupId: String(q.groupId) } : {}),
    ...(Number.isInteger(q.groupOrder) ? { groupOrder: q.groupOrder } : {}),
    ...(Number.isInteger(q.groupSize) ? { groupSize: q.groupSize } : {}),
    ...(Number.isInteger(q.groupRefNum) ? { groupRefNum: q.groupRefNum } : {}),
    ...(Number.isInteger(q.groupRefStart) ? { groupRefStart: q.groupRefStart } : {}),
    ...(Number.isInteger(q.groupRefEnd) ? { groupRefEnd: q.groupRefEnd } : {}),
    ...(compactStimulus ? { stimulus: compactStimulus } : {}),
    question: q.question || '',
    image: stripHeavyImage(q.image),
    options: Array.isArray(q.options) ? structuredClone(q.options) : null,
    statements: Array.isArray(q.statements) ? structuredClone(q.statements) : null,
    answer: q.answer !== undefined ? structuredClone(q.answer) : null,
    explanation: q.explanation || '',
  };
}

function readSrsStore(uid) {
  const key = scopedKey(SRS_STORAGE_PREFIX, uid);
  const raw = readJson(key, null);
  if (!raw || typeof raw !== 'object' || !raw.items || typeof raw.items !== 'object') {
    return { version: 1, items: {}, updatedAt: 0 };
  }
  return {
    version: 1,
    items: { ...raw.items },
    updatedAt: Number(raw.updatedAt) || 0,
  };
}

function trimSrsItems(items, maxItems = MAX_SRS_ITEMS) {
  const entries = Object.entries(items || {});
  if (entries.length <= maxItems) return items;

  const stageRank = (entry) => {
    if (entry?.stage === 'mastered') return 2;
    if (entry?.stage === 'reviewing') return 1;
    return 0;
  };

  // Ưu tiên giữ learning -> reviewing -> mastered; cùng nhóm giữ mục mới cập nhật hơn
  entries.sort(([, a], [, b]) => {
    const rankDiff = stageRank(a) - stageRank(b);
    if (rankDiff !== 0) return rankDiff;
    return (b?.updatedAt || b?.lastReviewedAt || 0) - (a?.updatedAt || a?.lastReviewedAt || 0);
  });

  return Object.fromEntries(entries.slice(0, maxItems));
}

function writeSrsStore(uid, store, nowMs = Date.now()) {
  store.items = trimSrsItems(store.items, MAX_SRS_ITEMS);
  store.updatedAt = nowMs;
  writeJson(scopedKey(SRS_STORAGE_PREFIX, uid), store);
}

/**
 * Thu nhận kết quả bài làm vào Sổ lỗi SRS.
 * @param {string|null|undefined} uid
 * @param {Object} fullResult
 * @param {number} [nowMs=Date.now()]
 */
export function ingestQuizResultToSrs(uid, fullResult, nowMs = Date.now()) {
  if (
    !fullResult ||
    fullResult.deferredGrading ||
    fullResult.roadmapId ||
    fullResult.answerVisibility === 'never' ||
    (fullResult.answerVisibility === 'after_release' && !fullResult.resultsReleased)
  ) {
    return getSrsSummary(uid, { nowMs });
  }

  const questions = Array.isArray(fullResult.questions) ? fullResult.questions : [];
  if (questions.length === 0) {
    return getSrsSummary(uid, { nowMs });
  }

  const store = readSrsStore(uid);
  const details = fullResult.details || {};
  let changed = false;

  for (const q of questions) {
    const key = String(q?.key || q?.id || '').trim();
    if (!key) continue;

    const det = details[key];
    const prev = store.items[key] || null;
    const subjId = String(q.subjectId || fullResult.subjectId || prev?.subjectId || 'toan').toLowerCase();
    const subjName = q.subjectName || fullResult.subjectName || prev?.subjectName || '';
    const isStatic = STATIC_KEY_REGEX.test(key);
    const snapshot = isStatic ? null : (buildCompactSnapshot(q, { subjectId: subjId }) || prev?.snapshot || null);

    if (!det?.isCorrect) {
      const nextEf = Math.max(1.3, Math.round(((prev?.ef || 2.5) - 0.2) * 100) / 100);
      const nextDueAt = fullResult.isSrsReview === true
        ? startOfNextLocalDay(nowMs, 1)
        : (!prev ? nowMs : Math.min(prev.dueAt || nowMs, nowMs));

      store.items[key] = {
        key,
        subjectId: subjId,
        subjectName: subjName,
        topicId: q.topicId ?? prev?.topicId ?? fullResult.topicId ?? null,
        levelId: q.levelId ?? prev?.levelId ?? fullResult.levelId ?? null,
        part: q.part ?? prev?.part ?? 1,
        reps: 0,
        ef: nextEf,
        intervalDays: 1,
        dueAt: nextDueAt,
        wrongCount: (prev?.wrongCount || 0) + 1,
        reviewCount: prev?.reviewCount || 0,
        cause: prev?.cause || null,
        stage: 'learning',
        snapshot,
        lastReviewedAt: fullResult.isSrsReview === true ? nowMs : (prev?.lastReviewedAt || null),
        updatedAt: nowMs,
      };
      changed = true;
    } else if (prev) {
      const nextReps = (prev.reps || 0) + 1;
      const nextEf = Math.min(3.0, Math.round(((prev.ef || 2.5) + 0.1) * 100) / 100);
      const baseDays = nextReps === 1
        ? 1
        : nextReps === 2
          ? 3
          : Math.max(4, Math.round((prev.intervalDays || 3) * nextEf));
      const causeMeta = prev.cause ? CAUSE_BY_ID.get(prev.cause) : null;
      const factor = causeMeta?.intervalFactor ?? 1.0;
      const nextIntervalDays = Math.max(1, Math.round(baseDays * factor));
      const nextStage = getStageFromReps(nextReps);

      store.items[key] = {
        ...prev,
        subjectId: subjId,
        subjectName: subjName || prev.subjectName || '',
        topicId: q.topicId ?? prev.topicId ?? null,
        levelId: q.levelId ?? prev.levelId ?? null,
        part: q.part ?? prev.part ?? 1,
        reps: nextReps,
        ef: nextEf,
        intervalDays: nextIntervalDays,
        dueAt: startOfNextLocalDay(nowMs, nextIntervalDays),
        reviewCount: (prev.reviewCount || 0) + 1,
        stage: nextStage,
        snapshot: isStatic ? null : (prev.snapshot || snapshot),
        lastReviewedAt: nowMs,
        updatedAt: nowMs,
      };
      changed = true;
    }
  }

  if (changed) {
    writeSrsStore(uid, store, nowMs);
  }

  return getSrsSummary(uid, { nowMs });
}

/**
 * Gắn hoặc cập nhật nguyên nhân sai do học sinh tự nhận diện.
 * @param {string|null|undefined} uid
 * @param {string} questionKey
 * @param {string|null} causeId
 * @param {Object} [meta={}]
 * @param {number} [nowMs=Date.now()]
 * @returns {Object|null}
 */
export function setMistakeCause(uid, questionKey, causeId, meta = {}, nowMs = Date.now()) {
  const key = String(questionKey || '').trim();
  if (!key) return null;

  const validCause = causeId && CAUSE_BY_ID.has(causeId) ? causeId : null;
  const store = readSrsStore(uid);
  let entry = store.items[key] || null;

  if (!entry && meta?.question) {
    const q = meta.question;
    const subjId = String(meta.subjectId || q.subjectId || 'toan').toLowerCase();
    const isStatic = STATIC_KEY_REGEX.test(key);
    entry = {
      key,
      subjectId: subjId,
      subjectName: meta.subjectName || q.subjectName || '',
      topicId: meta.topicId ?? q.topicId ?? null,
      levelId: meta.levelId ?? q.levelId ?? null,
      part: meta.part ?? q.part ?? 1,
      reps: 0,
      ef: 2.5,
      intervalDays: 1,
      dueAt: nowMs,
      wrongCount: 1,
      reviewCount: 0,
      cause: null,
      stage: 'learning',
      snapshot: isStatic ? null : buildCompactSnapshot(q, { subjectId: subjId }),
      lastReviewedAt: null,
      updatedAt: nowMs,
    };
    store.items[key] = entry;
  }

  if (!entry) return null;

  entry.cause = validCause;
  entry.updatedAt = nowMs;

  if (validCause === 'concept_gap' && (entry.reps || 0) > 0) {
    entry.intervalDays = Math.max(1, Math.round((entry.intervalDays || 1) * 0.7));
    entry.dueAt = Math.min(
      entry.dueAt || nowMs,
      startOfNextLocalDay(entry.lastReviewedAt || nowMs, entry.intervalDays)
    );
  }

  writeSrsStore(uid, store, nowMs);
  return entry;
}

/**
 * Lấy nguyên nhân sai hiện tại của 1 câu trong Sổ lỗi.
 * @param {string|null|undefined} uid
 * @param {string} questionKey
 * @returns {string|null}
 */
export function getMistakeCause(uid, questionKey) {
  const key = String(questionKey || '').trim();
  if (!key) return null;
  const store = readSrsStore(uid);
  return store.items?.[key]?.cause || null;
}

/**
 * Thống kê tổng quan Sổ lỗi SRS (toàn bộ hoặc lọc theo môn).
 * @param {string|null|undefined} uid
 * @param {{ subjectId?: string|null, nowMs?: number }} [opts]
 */
export function getSrsSummary(uid, { subjectId = null, nowMs = Date.now() } = {}) {
  const store = readSrsStore(uid);
  const targetSubj = subjectId ? String(subjectId).toLowerCase() : null;
  const items = Object.values(store.items || {}).filter(
    (item) => !targetSubj || String(item?.subjectId || '').toLowerCase() === targetSubj
  );

  const causeCounts = {
    concept_gap: 0,
    careless: 0,
    misread: 0,
    time_pressure: 0,
  };

  let dueCount = 0;
  let learningCount = 0;
  let reviewingCount = 0;
  let masteredCount = 0;

  for (const item of items) {
    if ((item.dueAt || 0) <= nowMs) dueCount += 1;
    const stage = item.stage || getStageFromReps(item.reps || 0);
    if (stage === 'mastered') masteredCount += 1;
    else if (stage === 'reviewing') reviewingCount += 1;
    else learningCount += 1;

    if (item.cause && Object.prototype.hasOwnProperty.call(causeCounts, item.cause)) {
      causeCounts[item.cause] += 1;
    }
  }

  let topCause = null;
  let topCount = 0;
  for (const cause of MISTAKE_CAUSES) {
    const count = causeCounts[cause.id] || 0;
    if (count > topCount) {
      topCount = count;
      topCause = cause.id;
    }
  }

  return {
    totalTracked: items.length,
    dueCount,
    activeCount: learningCount + reviewingCount,
    learningCount,
    reviewingCount,
    masteredCount,
    causeCounts,
    topCause,
  };
}

/**
 * Tạo đề ôn tập SRS hằng ngày từ các câu đến hạn (hoặc ôn trước nếu `includeAhead`).
 * @param {string|null|undefined} uid
 * @param {{ subjectId?: string|null, limit?: number, includeAhead?: boolean, nowMs?: number }} [opts]
 */
export async function buildDailySrsQuiz(
  uid,
  { subjectId = null, limit = 15, includeAhead = false, nowMs = Date.now() } = {}
) {
  const store = readSrsStore(uid);
  const targetSubj = subjectId ? String(subjectId).toLowerCase() : null;
  const allItems = Object.values(store.items || {}).filter(
    (item) => !targetSubj || String(item?.subjectId || '').toLowerCase() === targetSubj
  );

  let selected = allItems
    .filter((item) => (item.dueAt || 0) <= nowMs)
    .sort((a, b) => {
      const aGap = a.cause === 'concept_gap' ? 0 : 1;
      const bGap = b.cause === 'concept_gap' ? 0 : 1;
      if (aGap !== bGap) return aGap - bGap;
      const wrongDiff = (b.wrongCount || 0) - (a.wrongCount || 0);
      if (wrongDiff !== 0) return wrongDiff;
      return (a.dueAt || 0) - (b.dueAt || 0);
    });

  let isAheadReview = false;
  if (selected.length === 0 && includeAhead === true) {
    isAheadReview = true;
    selected = allItems
      .filter((item) => (item.stage || getStageFromReps(item.reps || 0)) !== 'mastered')
      .sort((a, b) => (a.dueAt || 0) - (b.dueAt || 0));
  }

  const maxCount = Math.max(1, Number(limit) || 15);
  const pickedEntries = selected.slice(0, maxCount);
  const keys = pickedEntries.map((e) => e.key);

  const loaded = keys.length > 0 ? await loadQuestionsByKeys(keys) : [];
  const loadedByKey = new Map();
  for (const q of loaded) {
    if (q?.id) loadedByKey.set(String(q.id), q);
    if (q?.key) loadedByKey.set(String(q.key), q);
  }

  const questions = [];
  const subjectCounts = new Map();
  const subjectNames = new Map();

  for (const entry of pickedEntries) {
    const staticQ = loadedByKey.get(entry.key);
    const q = staticQ
      ? {
          ...staticQ,
          key: entry.key,
          subjectId: staticQ.subjectId || entry.subjectId || 'toan',
          subjectName: entry.subjectName || staticQ.subjectName || '',
        }
      : (entry.snapshot ? structuredClone(entry.snapshot) : null);

    if (!q) continue;
    questions.push(q);

    const sId = String(q.subjectId || entry.subjectId || 'toan').toLowerCase();
    subjectCounts.set(sId, (subjectCounts.get(sId) || 0) + 1);
    if (!subjectNames.has(sId) && (entry.subjectName || q.subjectName)) {
      subjectNames.set(sId, entry.subjectName || q.subjectName);
    }
  }

  let resolvedSubjectId = targetSubj || 'toan';
  if (subjectCounts.size > 0) {
    resolvedSubjectId = [...subjectCounts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }

  let resolvedSubjectName = 'Sổ lỗi đa môn';
  if (subjectCounts.size <= 1) {
    resolvedSubjectName = subjectNames.get(resolvedSubjectId) || pickedEntries[0]?.subjectName || resolvedSubjectId;
  }

  return {
    questions,
    subjectId: resolvedSubjectId,
    subjectName: resolvedSubjectName,
    isAheadReview,
    summary: getSrsSummary(uid, { subjectId, nowMs }),
  };
}
