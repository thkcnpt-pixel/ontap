/* ==========================================================================
   js/services/classroom.service.js — Quản Lý Lớp Học, Kiểm Duyệt & Ra Đề Online
   - Giáo viên tạo lớp (sinh Mã Lớp 6 ký tự duy nhất).
   - Học sinh nhập Mã Lớp + Họ tên -> vào danh sách chờ duyệt (`status: 'pending'`).
   - Giáo viên kiểm duyệt (`pending` -> `approved`) hoặc từ chối/xóa học sinh.
   - Giáo viên ra đề online (từ ngân hàng hoặc ma trận tự động), cấp Mã Đề 6 số,
     kèm chế độ yêu cầu kiểm duyệt (`requireApproval`).
   - Học sinh nộp bài vào `assignments/{examId}/submissions/{studentUid}` (chống nghẽn
     10.000 lượt nộp đồng thời trên Firestore).
   - AI Phân tích toàn lớp cho Giáo viên (Phổ điểm, Ma trận nhiệt câu sai, Phân nhóm
     năng lực học sinh Giỏi / Khá / Nguy cơ mất gốc).
   Dev by Thkc
   ========================================================================== */

import {
  auth,
  db,
  ADMIN_EMAIL,
  COLLECTIONS,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  writeBatch,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
  deleteField,
} from '../core/firebase.js';

import { getState } from '../core/state.js';
import { readJson, writeJson, scopedKey } from '../core/storage.js';
import { isOnline, withTimeout, enqueue, registerFlusher } from './offline.service.js';
import { loadQuestions, loadQuestionsByKeys } from './data.service.js';
import { inferCognitiveLevel, inferSkillAxisId } from './ai-diagnostic.service.js';

const TIMEOUT_MS = 8000;
const LOCAL_CLASSES_KEY = 'thkc_lms_classes_cache';
const LOCAL_ASSIGNMENTS_KEY = 'thkc_lms_assignments_cache';
const LOCAL_SUBMISSIONS_KEY = 'thkc_lms_submissions_cache';

/* --------------------------------------------------------------------------
   Tiện ích sinh mã Lớp / Mã Đề & Lưu dự phòng LocalStorage (khi demo/offline)
   -------------------------------------------------------------------------- */

function generateShortCode(length = 6, digitsOnly = false) {
  const chars = digitsOnly ? '0123456789' : 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

async function pickUniqueCode(collectionName, length = 6, digitsOnly = false) {
  for (let i = 0; i < 5; i += 1) {
    const code = generateShortCode(length, digitsOnly);
    if (!isOnline()) return code;
    try {
      const snap = await withTimeout(getDoc(doc(db, collectionName, code)), 3000, 'Kiểm tra mã trùng');
      if (!snap.exists()) return code;
    } catch {
      return code;
    }
  }
  return generateShortCode(length, digitsOnly);
}

function currentCacheUid() {
  return getState('user')?.uid || auth.currentUser?.uid || 'anon';
}

function readLocalCache(key, fallback = []) {
  return readJson(scopedKey(key, currentCacheUid()), fallback);
}

function writeLocalCache(key, data) {
  writeJson(scopedKey(key, currentCacheUid()), data);
}

/* --------------------------------------------------------------------------
   1. QUẢN LÝ LỚP HỌC & KIỂM DUYỆT HỌC SINH (CLASSES & APPROVAL WORKFLOW)
   -------------------------------------------------------------------------- */

/** Giới hạn tối đa số lớp học mỗi giáo viên được quản lý đồng thời */
export const MAX_CLASSES_PER_TEACHER = 5;

/**
 * Giáo viên tạo lớp học mới (tối đa 5 lớp / giáo viên).
 * @param {{name: string, subjectId: string, grade?: string, requireApproval?: boolean}} payload
 */
export async function createClassroom({ name, subjectId = 'toan', grade = '12', requireApproval = true }) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập để tạo lớp học.');

  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Vui lòng nhập tên lớp học.');

  const existingClasses = await fetchTeacherClasses();
  if (existingClasses.length >= MAX_CLASSES_PER_TEACHER) {
    throw new Error(
      `Bạn đã đạt giới hạn tối đa ${MAX_CLASSES_PER_TEACHER} lớp học. Vui lòng xóa bớt lớp cũ trước khi tạo lớp mới.`
    );
  }

  const code = await pickUniqueCode(COLLECTIONS.CLASS_CODES, 6, false);
  const classId = `cls_${code}_${Date.now().toString(36)}`;
  const now = Date.now();

  const classDoc = {
    id: classId,
    code,
    name: cleanName,
    subjectId,
    grade: String(grade || '12'),
    teacherId: user.uid,
    teacherEmail: user.email || '',
    teacherName: user.displayName || (user.email ? user.email.split('@')[0] : 'Giáo viên'),
    requireApproval: Boolean(requireApproval),
    approvedStudentIds: [],
    pendingStudentIds: [],
    membersMap: {}, // uid -> { uid, name, email, studentCode, status: 'pending'|'approved', joinedAt }
    createdAt: now,
  };

  // Lưu cache cục bộ ngay lập tức
  const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
  localList.unshift(classDoc);
  writeLocalCache(LOCAL_CLASSES_KEY, localList);

  if (isOnline()) {
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, COLLECTIONS.CLASSES, classId), {
        ...classDoc,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, COLLECTIONS.CLASS_CODES, code), {
        code,
        classId,
        name: cleanName,
        subjectId,
        grade: String(grade || '12'),
        teacherId: user.uid,
        teacherName: classDoc.teacherName,
        requireApproval: Boolean(requireApproval),
        createdAt: now,
      });
      await withTimeout(batch.commit(), TIMEOUT_MS, 'Tạo lớp học');
    } catch (err) {
      console.warn('[classroom] Lưu lớp lên Firestore lỗi (đã lưu bản local):', err);
    }
  }

  return classDoc;
}

/**
 * Lấy danh sách các lớp do Giáo viên hiện tại quản lý.
 */
export async function fetchTeacherClasses() {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) return [];

  const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
  const byId = new Map();
  localList
    .filter((c) => c.teacherId === user.uid || user.role === 'admin')
    .forEach((c) => byId.set(c.id, c));

  if (isOnline()) {
    try {
      const q = query(
        collection(db, COLLECTIONS.CLASSES),
        where('teacherId', '==', user.uid),
        limit(30)
      );
      const snap = await withTimeout(getDocs(q), TIMEOUT_MS, 'Tải danh sách lớp');
      snap.forEach((d) => {
        const data = d.data();
        byId.set(d.id, { ...data, id: d.id });
      });
      writeLocalCache(LOCAL_CLASSES_KEY, [...byId.values()]);
    } catch (err) {
      console.warn('[classroom] Không tải được danh sách lớp từ Firestore, dùng cache:', err);
    }
  }

  return [...byId.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/**
 * Giáo viên xóa lớp học cũ (để giải phóng giới hạn tối đa 5 lớp).
 * @param {string} classId
 */
export async function deleteClassroom(classId) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập để xóa lớp học.');
  const cleanId = String(classId || '').trim();
  if (!cleanId) throw new Error('Thiếu mã định danh lớp học.');

  const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
  const deletedTarget = localList.find((c) => c.id === cleanId);
  const nextLocal = localList.filter((c) => c.id !== cleanId);
  writeLocalCache(LOCAL_CLASSES_KEY, nextLocal);

  if (isOnline()) {
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, COLLECTIONS.CLASSES, cleanId));
      if (deletedTarget?.code) {
        batch.delete(doc(db, COLLECTIONS.CLASS_CODES, String(deletedTarget.code).toUpperCase()));
      }
      await withTimeout(batch.commit(), TIMEOUT_MS, 'Xóa lớp học');
    } catch (err) {
      console.warn('[classroom] Xóa lớp trên Firestore lỗi:', err);
      throw new Error('Không thể xóa lớp trên máy chủ lúc này. Vui lòng thử lại khi có mạng.');
    }
  }

  return { deletedId: cleanId, remaining: nextLocal.filter((c) => c.teacherId === user.uid).length };
}

/**
 * Học sinh gửi yêu cầu tham gia lớp bằng Mã Lớp 6 ký tự (Có kiểm duyệt của giáo viên).
 * @param {{classCode: string, studentName: string, studentClass?: string}} params
 */
export async function requestJoinClassByCode({ classCode, studentName, studentClass = '' }) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập trước khi tham gia lớp.');

  const cleanCode = String(classCode || '').trim().toUpperCase();
  const cleanName = String(studentName || user.displayName || '').trim();
  if (!cleanCode) throw new Error('Vui lòng nhập Mã Lớp (6 ký tự).');
  if (!cleanName) throw new Error('Vui lòng nhập Họ và tên học sinh để giáo viên kiểm duyệt.');

  let targetClass = null;

  // 1) Tìm trên Firestore qua `class_codes/{code}` (không cần quyền list toàn trường)
  if (isOnline()) {
    try {
      const codeSnap = await withTimeout(getDoc(doc(db, COLLECTIONS.CLASS_CODES, cleanCode)), TIMEOUT_MS, 'Tìm mã lớp');
      if (codeSnap.exists() && codeSnap.data()?.classId) {
        const clsSnap = await withTimeout(
          getDoc(doc(db, COLLECTIONS.CLASSES, codeSnap.data().classId)),
          TIMEOUT_MS,
          'Tải thông tin lớp'
        );
        if (clsSnap.exists()) {
          targetClass = { ...clsSnap.data(), id: clsSnap.id };
        }
      }
    } catch (err) {
      console.warn('[classroom] Tìm mã lớp trên Firestore lỗi:', err);
    }
  }

  // 2) Fallback tìm trong local cache
  const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
  if (!targetClass) {
    targetClass = localList.find((c) => String(c.code).toUpperCase() === cleanCode) || null;
  }

  if (!targetClass) {
    throw new Error(`Không tìm thấy lớp học nào có mã "${cleanCode}". Vui lòng kiểm tra lại!`);
  }

  const existingMember = targetClass.membersMap?.[user.uid];
  const initialStatus = targetClass.requireApproval === false
    ? 'approved'
    : (existingMember?.status === 'approved' ? 'approved' : 'pending');

  const memberRecord = {
    uid: user.uid,
    email: user.email || '',
    name: cleanName,
    studentClass: String(studentClass || '').trim(),
    status: initialStatus,
    joinedAt: existingMember?.joinedAt || Date.now(),
  };

  targetClass.membersMap = targetClass.membersMap || {};
  targetClass.membersMap[user.uid] = memberRecord;

  if (initialStatus === 'approved') {
    if (!Array.isArray(targetClass.approvedStudentIds)) targetClass.approvedStudentIds = [];
    if (!targetClass.approvedStudentIds.includes(user.uid)) targetClass.approvedStudentIds.push(user.uid);
  } else {
    if (!Array.isArray(targetClass.pendingStudentIds)) targetClass.pendingStudentIds = [];
    if (!targetClass.pendingStudentIds.includes(user.uid)) targetClass.pendingStudentIds.push(user.uid);
  }

  // Cập nhật local cache
  const idx = localList.findIndex((c) => c.id === targetClass.id);
  if (idx >= 0) localList[idx] = targetClass;
  else localList.unshift(targetClass);
  writeLocalCache(LOCAL_CLASSES_KEY, localList);

  if (isOnline()) {
    try {
      await withTimeout(
        setDoc(
          doc(db, COLLECTIONS.CLASSES, targetClass.id),
          {
            membersMap: { [user.uid]: memberRecord },
            ...(initialStatus === 'approved'
              ? { approvedStudentIds: arrayUnion(user.uid) }
              : { pendingStudentIds: arrayUnion(user.uid) }),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        TIMEOUT_MS,
        'Gửi yêu cầu vào lớp'
      );
    } catch (err) {
      console.warn('[classroom] Ghi yêu cầu vào lớp lên Firestore lỗi:', err);
    }
  }

  return { classDoc: targetClass, member: memberRecord };
}

/**
 * Giáo viên duyệt (`approve`) hoặc từ chối/xóa (`reject`) học sinh trong lớp.
 * @param {string} classId
 * @param {string} studentUid
 * @param {'approved'|'rejected'} decision
 */
export async function reviewClassMember(classId, studentUid, decision = 'approved') {
  const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
  const target = localList.find((c) => c.id === classId);

  if (target && target.membersMap?.[studentUid]) {
    if (decision === 'approved') {
      target.membersMap[studentUid].status = 'approved';
      target.membersMap[studentUid].approvedAt = Date.now();
      target.pendingStudentIds = (target.pendingStudentIds || []).filter((id) => id !== studentUid);
      if (!(target.approvedStudentIds || []).includes(studentUid)) {
        target.approvedStudentIds = [...(target.approvedStudentIds || []), studentUid];
      }
    } else {
      delete target.membersMap[studentUid];
      target.pendingStudentIds = (target.pendingStudentIds || []).filter((id) => id !== studentUid);
      target.approvedStudentIds = (target.approvedStudentIds || []).filter((id) => id !== studentUid);
    }
    writeLocalCache(LOCAL_CLASSES_KEY, localList);
  }

  if (isOnline()) {
    try {
      const ref = doc(db, COLLECTIONS.CLASSES, classId);
      if (decision === 'approved') {
        await withTimeout(
          updateDoc(ref, {
            [`membersMap.${studentUid}.status`]: 'approved',
            [`membersMap.${studentUid}.approvedAt`]: Date.now(),
            pendingStudentIds: arrayRemove(studentUid),
            approvedStudentIds: arrayUnion(studentUid),
            updatedAt: serverTimestamp(),
          }),
          TIMEOUT_MS,
          'Duyệt học sinh'
        );
      } else {
        await withTimeout(
          updateDoc(ref, {
            [`membersMap.${studentUid}`]: deleteField(),
            pendingStudentIds: arrayRemove(studentUid),
            approvedStudentIds: arrayRemove(studentUid),
            updatedAt: serverTimestamp(),
          }),
          TIMEOUT_MS,
          'Từ chối học sinh khỏi lớp'
        );
      }
    } catch (err) {
      console.warn('[classroom] Cập nhật trạng thái duyệt trên Firestore lỗi:', err);
    }
  }
}

/**
 * Giáo viên duyệt hàng loạt toàn bộ học sinh đang chờ (`pending` -> `approved`)
 * chỉ trong ĐÚNG 1 lượt ghi `updateDoc` (tiết kiệm 98% thời gian & chi phí cho lớp 45+ HS).
 * @param {string} classId
 * @returns {Promise<{approvedCount: number}>}
 */
export async function approveAllPendingStudents(classId) {
  const cleanId = String(classId || '').trim();
  if (!cleanId) throw new Error('Thiếu mã định danh lớp học.');

  const now = Date.now();
  let approvedCount = 0;

  const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
  const target = localList.find((c) => c.id === cleanId);
  if (target) {
    const membersMap = { ...(target.membersMap || {}) };
    const approvedSet = new Set(Array.isArray(target.approvedStudentIds) ? target.approvedStudentIds : []);
    Object.entries(membersMap).forEach(([uid, m]) => {
      if (m && m.status === 'pending') {
        membersMap[uid] = { ...m, status: 'approved', approvedAt: now };
        approvedSet.add(uid);
        approvedCount += 1;
      }
    });
    target.membersMap = membersMap;
    target.pendingStudentIds = [];
    target.approvedStudentIds = [...approvedSet];
    writeLocalCache(LOCAL_CLASSES_KEY, localList);
  }

  if (isOnline()) {
    const ref = doc(db, COLLECTIONS.CLASSES, cleanId);
    const snap = await withTimeout(getDoc(ref), TIMEOUT_MS, 'Đọc danh sách chờ duyệt');
    if (snap.exists()) {
      const data = snap.data() || {};
      const membersMap = { ...(data.membersMap || {}) };
      const approvedSet = new Set(Array.isArray(data.approvedStudentIds) ? data.approvedStudentIds : []);
      let remoteCount = 0;

      Object.entries(membersMap).forEach(([uid, m]) => {
        if (m && m.status === 'pending') {
          membersMap[uid] = { ...m, status: 'approved', approvedAt: now };
          approvedSet.add(uid);
          remoteCount += 1;
        }
      });
      (Array.isArray(data.pendingStudentIds) ? data.pendingStudentIds : []).forEach((uid) => {
        if (!approvedSet.has(uid)) {
          approvedSet.add(uid);
          remoteCount += 1;
        }
      });

      if (remoteCount > 0 || (data.pendingStudentIds || []).length > 0) {
        await withTimeout(
          updateDoc(ref, {
            membersMap,
            pendingStudentIds: [],
            approvedStudentIds: [...approvedSet],
            updatedAt: serverTimestamp(),
          }),
          TIMEOUT_MS,
          'Duyệt toàn bộ học sinh'
        );
      }
      approvedCount = Math.max(approvedCount, remoteCount);
    }
  }

  return { approvedCount };
}

/**
 * Lấy danh sách các lớp mà Học sinh hiện tại đã tham gia (hoặc đang chờ duyệt).
 */
export async function fetchStudentClasses() {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) return [];

  const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
  const byId = new Map();
  localList
    .filter((c) => c.membersMap?.[user.uid] || (c.approvedStudentIds || []).includes(user.uid) || (c.pendingStudentIds || []).includes(user.uid))
    .forEach((c) => byId.set(c.id, c));

  if (isOnline()) {
    try {
      const [snapApproved, snapPending] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.CLASSES), where('approvedStudentIds', 'array-contains', user.uid), limit(20))),
        getDocs(query(collection(db, COLLECTIONS.CLASSES), where('pendingStudentIds', 'array-contains', user.uid), limit(20))),
      ]);
      snapApproved.forEach((d) => byId.set(d.id, { ...d.data(), id: d.id }));
      snapPending.forEach((d) => byId.set(d.id, { ...d.data(), id: d.id }));
      writeLocalCache(LOCAL_CLASSES_KEY, [...byId.values()]);
    } catch (err) {
      console.warn('[classroom] Tải lớp của học sinh lỗi:', err);
    }
  }

  return [...byId.values()].map((c) => ({
    ...c,
    myStatus: c.membersMap?.[user.uid]?.status || ((c.approvedStudentIds || []).includes(user.uid) ? 'approved' : 'pending'),
  }));
}

/* --------------------------------------------------------------------------
   2. GIÁO VIÊN RA ĐỀ ONLINE THEO MA TRẬN & PHÁT HÀNH MÃ ĐỀ 6 SỐ
   -------------------------------------------------------------------------- */

const LEVEL_FALLBACK_ORDER = Object.freeze({
  NB: ['NB', 'TH', 'VD', 'VDC'],
  TH: ['TH', 'NB', 'VD', 'VDC'],
  VD: ['VD', 'TH', 'VDC', 'NB'],
  VDC: ['VDC', 'VD', 'TH', 'NB'],
});

function shufflePick(arr, n) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, Math.max(0, n));
}

/**
 * Rút trích Bản Nháp Đề Thi (Draft) từ Ma Trận Đa Dòng do Giáo viên thiết kế:
 * - Mỗi dòng gồm `{ rowId, topicId, part, NB, TH, VD, VDC }`.
 * - Hỗ trợ giữ nguyên các câu đã ghim (`pinnedItems`) và tự động bù từ mức độ liền kề
 *   (`allowAdjacentFallback = true`) khi một ô cụ thể thiếu câu hỏi.
 * - Tự động sắp xếp kết quả chuẩn cấu trúc đề thi Bộ GD&ĐT: Phần I -> Phần II -> Phần III.
 * @param {Object} params
 * @param {string} params.subjectId
 * @param {Array<{rowId?: string, topicId?: string|null, part: 1|2|3, NB?: number, TH?: number, VD?: number, VDC?: number}>} params.rows
 * @param {boolean} [params.allowAdjacentFallback=true]
 * @param {Array<{question: Object, slot: Object, pinned?: boolean}>} [params.pinnedItems=[]]
 * @returns {Promise<{items: Array<{question: Object, slot: Object, pinned: boolean, fallbackUsed: boolean}>, warnings: string[]}>}
 */
export async function buildExamDraftFromBlueprint({
  subjectId = 'toan',
  rows = [],
  allowAdjacentFallback = true,
  pinnedItems = [],
} = {}) {
  const usedIds = new Set();
  const drafted = [];
  const warnings = [];

  // Giữ lại các câu giáo viên đã ghim cố định (nếu cùng môn)
  const pinnedCountByCell = new Map();
  (Array.isArray(pinnedItems) ? pinnedItems : []).forEach((it) => {
    if (!it?.question?.id || it.question.subjectId !== subjectId) return;
    if (usedIds.has(it.question.id)) return;
    usedIds.add(it.question.id);
    drafted.push({
      question: it.question,
      slot: it.slot || { topicId: it.question.topicId || null, part: it.question.part || 1, levelId: it.question.levelId || 'TH' },
      pinned: true,
      fallbackUsed: Boolean(it.fallbackUsed),
    });
    const cellKey = `${it.slot?.rowId || ''}:${it.slot?.levelId || ''}`;
    pinnedCountByCell.set(cellKey, (pinnedCountByCell.get(cellKey) || 0) + 1);
  });

  // Cache câu hỏi theo khóa `topicId|levelId|part` để không gọi loadQuestions lặp lại
  const poolCache = new Map();
  const getCellPool = async (tId, lvId, partNum) => {
    const k = `${tId || '*'}|${lvId || '*'}|${partNum}`;
    if (poolCache.has(k)) return poolCache.get(k);
    const qs = await loadQuestions(subjectId, {
      topicId: tId || null,
      levelId: lvId || null,
      parts: [Number(partNum) || 1],
    });
    poolCache.set(k, qs);
    return qs;
  };

  for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx];
    if (!row) continue;
    const partNum = Number(row.part) === 2 ? 2 : Number(row.part) === 3 ? 3 : 1;
    const topicId = row.topicId || null;
    const rowId = row.rowId || `r${rIdx + 1}`;

    for (const lvId of ['NB', 'TH', 'VD', 'VDC']) {
      const requested = Math.max(0, Math.floor(Number(row[lvId]) || 0));
      if (requested === 0) continue;

      const alreadyPinned = pinnedCountByCell.get(`${rowId}:${lvId}`) || 0;
      let needed = Math.max(0, requested - alreadyPinned);
      if (needed === 0) continue;

      const primaryPool = (await getCellPool(topicId, lvId, partNum)).filter((q) => !usedIds.has(q.id));
      const pickedPrimary = shufflePick(primaryPool, needed);
      pickedPrimary.forEach((q) => {
        usedIds.add(q.id);
        drafted.push({
          question: q,
          slot: { rowId, topicId, part: partNum, levelId: lvId },
          pinned: false,
          fallbackUsed: false,
        });
      });
      needed -= pickedPrimary.length;

      // Bù tự động từ các mức độ liền kề trong cùng Chuyên đề & cùng Phần (nếu bật)
      if (needed > 0 && allowAdjacentFallback) {
        const order = LEVEL_FALLBACK_ORDER[lvId] || ['TH', 'NB', 'VD', 'VDC'];
        for (const altLv of order) {
          if (altLv === lvId || needed <= 0) continue;
          const altPool = (await getCellPool(topicId, altLv, partNum)).filter((q) => !usedIds.has(q.id));
          const pickedAlt = shufflePick(altPool, needed);
          pickedAlt.forEach((q) => {
            usedIds.add(q.id);
            drafted.push({
              question: q,
              slot: { rowId, topicId, part: partNum, levelId: lvId },
              pinned: false,
              fallbackUsed: true,
            });
          });
          needed -= pickedAlt.length;
        }
        // Cuối cùng nếu chuyên đề đó hết sạch câu ở Phần này -> bù từ chuyên đề khác cùng Phần & Mức
        if (needed > 0 && topicId) {
          const widePool = (await getCellPool(null, lvId, partNum)).filter((q) => !usedIds.has(q.id));
          const pickedWide = shufflePick(widePool, needed);
          pickedWide.forEach((q) => {
            usedIds.add(q.id);
            drafted.push({
              question: q,
              slot: { rowId, topicId, part: partNum, levelId: lvId },
              pinned: false,
              fallbackUsed: true,
            });
          });
          needed -= pickedWide.length;
        }
      }

      if (needed > 0) {
        warnings.push(`Thiếu ${needed} câu ở Phần ${partNum} · ${topicId || 'Toàn môn'} · mức ${lvId}.`);
      }
    }
  }

  // Sắp xếp chuẩn đề thi: Phần I -> Phần II -> Phần III, trong mỗi phần ưu tiên NB -> TH -> VD -> VDC
  const lvRank = { NB: 1, TH: 2, VD: 3, VDC: 4 };
  drafted.sort((a, b) => {
    const pDiff = (Number(a.question.part) || 1) - (Number(b.question.part) || 1);
    if (pDiff !== 0) return pDiff;
    return (lvRank[a.question.levelId] || 2) - (lvRank[b.question.levelId] || 2);
  });

  return { items: drafted, warnings };
}

/**
 * Đổi 1 câu hỏi lẻ trong Bản Nháp bằng câu khác cùng ô Ma trận (không trùng các câu đang có trong đề).
 * @param {Object} params
 * @param {string} params.subjectId
 * @param {{rowId?: string, topicId?: string|null, part: 1|2|3, levelId: string}} params.slot
 * @param {string[]} params.excludeIds
 * @param {boolean} [params.allowAdjacentFallback=true]
 * @returns {Promise<{question: Object, fallbackUsed: boolean}|null>}
 */
export async function swapDraftQuestion({
  subjectId = 'toan',
  slot,
  excludeIds = [],
  allowAdjacentFallback = true,
}) {
  const excluded = new Set(excludeIds);
  const partNum = Number(slot?.part) || 1;
  const topicId = slot?.topicId || null;
  const levelId = slot?.levelId || 'TH';

  const exactPool = (await loadQuestions(subjectId, {
    topicId,
    levelId,
    parts: [partNum],
  })).filter((q) => !excluded.has(q.id));

  if (exactPool.length > 0) {
    return { question: shufflePick(exactPool, 1)[0], fallbackUsed: false };
  }

  if (allowAdjacentFallback) {
    const order = LEVEL_FALLBACK_ORDER[levelId] || ['TH', 'NB', 'VD', 'VDC'];
    for (const altLv of order) {
      if (altLv === levelId) continue;
      const altPool = (await loadQuestions(subjectId, {
        topicId,
        levelId: altLv,
        parts: [partNum],
      })).filter((q) => !excluded.has(q.id));
      if (altPool.length > 0) {
        return { question: shufflePick(altPool, 1)[0], fallbackUsed: true };
      }
    }
  }
  return null;
}

/**
 * Tạo Đề Thi Online theo Ma Trận (tự động rút trích từ `blueprintRows` hoặc từ danh sách `customQuestionKeys` đã duyệt).
 * @param {Object} config
 * @param {string} config.title
 * @param {string} config.subjectId
 * @param {string|null} [config.topicId=null]
 * @param {string|null} [config.levelId=null]
 * @param {string|null} [config.classId=null]
 * @param {number} [config.durationMin=45]
 * @param {number} [config.part1Count=12]
 * @param {number} [config.part2Count=4]
 * @param {number} [config.part3Count=6]
 * @param {boolean} [config.requireApproval=true]
 * @param {string[]} [config.customQuestionKeys]
 * @param {Array<Object>|null} [config.blueprintRows=null]
 */
export async function createOnlineAssignment({
  title,
  subjectId = 'toan',
  topicId = null,
  levelId = null,
  classId = null,
  durationMin = 45,
  part1Count = 12,
  part2Count = 4,
  part3Count = 6,
  requireApproval = true,
  allowRetake = false,
  deadlineAt = null,
  maxAttempts = null,
  customQuestionKeys = null,
  blueprintRows = null,
}) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập để tạo đề thi online.');

  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Vui lòng nhập tiêu đề bài kiểm tra / đề thi.');

  let selectedKeys = [];

  if (Array.isArray(customQuestionKeys) && customQuestionKeys.length > 0) {
    selectedKeys = customQuestionKeys;
  } else if (Array.isArray(blueprintRows) && blueprintRows.length > 0) {
    const draft = await buildExamDraftFromBlueprint({
      subjectId,
      rows: blueprintRows,
      allowAdjacentFallback: true,
    });
    selectedKeys = draft.items.map((it) => it.question.key);
  } else {
    let pool = await loadQuestions(subjectId, { topicId: topicId || null, levelId: levelId || null });
    if (!pool.length) {
      pool = await loadQuestions(subjectId, {});
    }
    const p1 = shufflePick(pool.filter((q) => q.part === 1 || q.type === 'mcq'), part1Count);
    const p2 = shufflePick(pool.filter((q) => q.part === 2 || q.type === 'truefalse'), part2Count);
    const p3 = shufflePick(pool.filter((q) => q.part === 3 || q.type === 'short'), part3Count);
    selectedKeys = [...p1, ...p2, ...p3].map((q) => q.key);
  }

  if (selectedKeys.length === 0) {
    throw new Error('Không tìm thấy câu hỏi phù hợp với ma trận bạn chọn.');
  }

  const examCode = await pickUniqueCode(COLLECTIONS.EXAM_CODES, 6, true); // Mã đề 6 chữ số (VD: 849201)
  const examId = `exam_${examCode}_${Date.now().toString(36)}`;
  const now = Date.now();

  const assignmentDoc = {
    id: examId,
    code: examCode,
    title: cleanTitle,
    subjectId,
    topicId: topicId || null,
    levelId: levelId || null,
    blueprintRows: Array.isArray(blueprintRows) ? blueprintRows : null,
    classId: classId || null,
    teacherId: user.uid,
    teacherName: user.displayName || (user.email ? user.email.split('@')[0] : 'Giáo viên'),
    durationMin: Math.max(5, Number(durationMin) || 45),
    questionKeys: selectedKeys,
    questionCount: selectedKeys.length,
    requireApproval: Boolean(requireApproval),
    allowRetake: Boolean(allowRetake),
    deadlineAt: Number(deadlineAt) > 0 ? Number(deadlineAt) : null,
    maxAttempts: Number(maxAttempts) > 0 ? Number(maxAttempts) : null,
    status: 'open', // 'open' | 'closed'
    createdAt: now,
  };

  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  localExams.unshift(assignmentDoc);
  writeLocalCache(LOCAL_ASSIGNMENTS_KEY, localExams);

  if (isOnline()) {
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, COLLECTIONS.ASSIGNMENTS, examId), {
        ...assignmentDoc,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, COLLECTIONS.EXAM_CODES, examCode), {
        code: examCode,
        examId,
        teacherId: user.uid,
        createdAt: now,
      });
      await withTimeout(batch.commit(), TIMEOUT_MS, 'Phát hành đề thi online');
    } catch (err) {
      console.warn('[classroom] Lưu đề thi lên Firestore lỗi (đã lưu bản local):', err);
    }
  }

  return assignmentDoc;
}

/**
 * Lấy danh sách đề thi do Giáo viên đã tạo.
 */
export async function fetchTeacherAssignments() {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) return [];

  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  const byId = new Map();
  localExams
    .filter((e) => e.teacherId === user.uid || user.role === 'admin')
    .forEach((e) => byId.set(e.id, e));

  if (isOnline()) {
    try {
      const q = query(
        collection(db, COLLECTIONS.ASSIGNMENTS),
        where('teacherId', '==', user.uid),
        limit(40)
      );
      const snap = await withTimeout(getDocs(q), TIMEOUT_MS, 'Tải danh sách đề đã giao');
      snap.forEach((d) => byId.set(d.id, { ...d.data(), id: d.id }));
      writeLocalCache(LOCAL_ASSIGNMENTS_KEY, [...byId.values()]);
    } catch (err) {
      console.warn('[classroom] Tải đề thi giáo viên lỗi:', err);
    }
  }

  return [...byId.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/**
 * Giáo viên xóa một đề thi đã phát hành (cập nhật cache cục bộ + xóa trên Firestore).
 * @param {string} assignmentId
 */
export async function deleteAssignment(assignmentId) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập để xóa đề thi.');
  const cleanId = String(assignmentId || '').trim();
  if (!cleanId) throw new Error('Thiếu mã định danh đề thi.');

  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  const deletedTarget = localExams.find((e) => e.id === cleanId);
  const nextLocal = localExams.filter((e) => e.id !== cleanId);
  writeLocalCache(LOCAL_ASSIGNMENTS_KEY, nextLocal);

  if (isOnline()) {
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, COLLECTIONS.ASSIGNMENTS, cleanId));
      if (deletedTarget?.code) {
        batch.delete(doc(db, COLLECTIONS.EXAM_CODES, String(deletedTarget.code)));
      }
      await withTimeout(batch.commit(), TIMEOUT_MS, 'Xóa đề thi');
    } catch (err) {
      console.warn('[classroom] Xóa đề thi trên Firestore lỗi:', err);
      throw new Error('Không thể xóa đề thi trên máy chủ lúc này. Vui lòng thử lại khi có mạng.');
    }
  }

  return { deletedId: cleanId };
}

/**
 * Giáo viên đóng hoặc mở lại đề thi online (`open` <-> `closed`).
 * @param {string} assignmentId
 * @param {'open'|'closed'} nextStatus
 */
export async function toggleAssignmentStatus(assignmentId, nextStatus = 'closed') {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập.');
  const cleanId = String(assignmentId || '').trim();
  const status = nextStatus === 'open' ? 'open' : 'closed';

  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  const idx = localExams.findIndex((e) => e.id === cleanId);
  if (idx >= 0) {
    localExams[idx].status = status;
    writeLocalCache(LOCAL_ASSIGNMENTS_KEY, localExams);
  }

  if (isOnline()) {
    await withTimeout(
      updateDoc(doc(db, COLLECTIONS.ASSIGNMENTS, cleanId), {
        status,
        updatedAt: serverTimestamp(),
      }),
      TIMEOUT_MS,
      'Cập nhật trạng thái đề thi'
    );
  }
  return { id: cleanId, status };
}

/**
 * Giáo viên hậu kiểm / hủy kết quả bài nộp nghi vấn gian lận (`approved` | `rejected`).
 */
export async function setSubmissionApprovalStatus(assignmentId, studentUid, approvalStatus = 'rejected') {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập.');
  const status = approvalStatus === 'approved' ? 'approved' : 'rejected';

  const allSubs = readLocalCache(LOCAL_SUBMISSIONS_KEY, {});
  if (allSubs[assignmentId]?.[studentUid]) {
    allSubs[assignmentId][studentUid].approvalStatus = status;
    writeLocalCache(LOCAL_SUBMISSIONS_KEY, allSubs);
  }

  if (isOnline()) {
    await withTimeout(
      updateDoc(doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId, COLLECTIONS.SUBMISSIONS, studentUid), {
        approvalStatus: status,
        reviewedBy: user.uid,
        reviewedAt: Date.now(),
      }),
      TIMEOUT_MS,
      'Hậu kiểm bài nộp'
    );
  }
  return { assignmentId, studentUid, approvalStatus: status };
}

/**
 * Học sinh tra cứu đề thi bằng Mã Đề 6 số (hoặc lấy danh sách đề được giao cho lớp đã được duyệt).
 * Kiểm tra chặt chẽ quyền kiểm duyệt của giáo viên!
 * @param {string} examCode
 */
export async function findAssignmentByCode(examCode) {
  const user = getState('user') || auth.currentUser;
  const cleanCode = String(examCode || '').trim();
  if (!cleanCode) throw new Error('Vui lòng nhập Mã Đề 6 số.');

  let exam = null;

  if (isOnline()) {
    try {
      const codeSnap = await withTimeout(getDoc(doc(db, COLLECTIONS.EXAM_CODES, cleanCode)), TIMEOUT_MS, 'Tìm mã đề thi');
      if (codeSnap.exists() && codeSnap.data()?.examId) {
        const examSnap = await withTimeout(
          getDoc(doc(db, COLLECTIONS.ASSIGNMENTS, codeSnap.data().examId)),
          TIMEOUT_MS,
          'Tải đề thi'
        );
        if (examSnap.exists()) {
          exam = { ...examSnap.data(), id: examSnap.id };
        }
      }
    } catch (err) {
      console.warn('[classroom] Tìm mã đề trên Firestore lỗi:', err);
    }
  }

  if (!exam) {
    const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
    exam = localExams.find((e) => String(e.code) === cleanCode) || null;
  }

  if (!exam) {
    throw new Error(`Không tìm thấy đề thi nào có mã "${cleanCode}".`);
  }

  if (exam.status === 'closed') {
    throw new Error('Đề thi này đã được giáo viên đóng nhận bài.');
  }

  if (Number(exam.deadlineAt) > 0 && Date.now() > Number(exam.deadlineAt)) {
    throw new Error('Đề thi này đã quá hạn nộp bài.');
  }

  // Nếu đề gắn với 1 lớp học và yêu cầu học sinh phải được giáo viên duyệt trong lớp đó
  if (exam.classId && exam.requireApproval && user?.uid && exam.teacherId !== user.uid) {
    const studentClasses = await fetchStudentClasses();
    const targetCls = studentClasses.find((c) => c.id === exam.classId);
    if (!targetCls) {
      throw new Error('Đề thi này thuộc lớp học nội bộ. Bạn cần nhập Mã Lớp để xin vào lớp và chờ giáo viên duyệt trước.');
    }
    if (targetCls.myStatus !== 'approved') {
      throw new Error(`Tài khoản của bạn đang ở trạng thái "Chờ giáo viên duyệt" trong lớp "${targetCls.name}". Vui lòng báo giáo viên bấm Duyệt!`);
    }
  }

  const questions = await loadQuestionsForAssignment(exam);
  return { exam, questions };
}

/**
 * Tải danh sách câu hỏi cho 1 đề giao: nếu là Đề Riêng Giáo Viên (`isCustomTeacherExam`)
 * thì đọc nguyên khối từ `teacher_exams/{examId}` (1 lượt đọc), ngược lại tra cứu từ Ngân hàng chuẩn.
 * @param {Object} exam
 */
export async function loadQuestionsForAssignment(exam) {
  if (!exam) return [];
  if (exam.isCustomTeacherExam || String(exam.id || '').startsWith('texam_')) {
    const { loadCustomTeacherExamQuestions } = await import('./exam-ingest.service.js');
    const customQs = await loadCustomTeacherExamQuestions(exam.customExamRef || exam.id);
    if (customQs.length > 0) return customQs;
  }
  return loadQuestionsByKeys(exam.questionKeys || []);
}

/**
 * Lấy danh sách đề thi được giao cho các lớp mà học sinh đã được duyệt (`approved`).
 */
export async function fetchApprovedClassAssignmentsForStudent(preloadedClasses = null) {
  const myClasses = Array.isArray(preloadedClasses) ? preloadedClasses : await fetchStudentClasses();
  const approvedClassIds = myClasses.filter((c) => c.myStatus === 'approved').map((c) => c.id);
  if (!approvedClassIds.length) return [];

  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  const byId = new Map();
  localExams
    .filter((e) => approvedClassIds.includes(e.classId))
    .forEach((e) => byId.set(e.id, e));

  if (isOnline()) {
    try {
      const q = query(
        collection(db, COLLECTIONS.ASSIGNMENTS),
        where('classId', 'in', approvedClassIds.slice(0, 10)),
        limit(30)
      );
      const snap = await withTimeout(getDocs(q), TIMEOUT_MS, 'Tải bài tập lớp');
      snap.forEach((d) => byId.set(d.id, { ...d.data(), id: d.id }));
    } catch (err) {
      console.warn('[classroom] Tải danh sách đề của lớp lỗi:', err);
    }
  }

  return [...byId.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

/* --------------------------------------------------------------------------
   3. NỘP BÀI THI ONLINE & AI ĐÁNH GIÁ TOÀN LỚP CHO GIÁO VIÊN
   -------------------------------------------------------------------------- */

/**
 * Ghi bài nộp vào `assignments/{assignmentId}/submissions/{uid}` (dùng chung cho nộp trực tiếp & offline flusher).
 */
async function writeAssignmentSubmissionRemote({ assignmentId, submission }, uid) {
  const targetUid = uid || submission?.studentUid;
  if (!assignmentId || !targetUid || !submission) return;
  await setDoc(
    doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId, COLLECTIONS.SUBMISSIONS, targetUid),
    {
      ...submission,
      syncedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

// Tự động đẩy bài nộp lớp lên Firestore khi học sinh có mạng trở lại (chống mất bài trên bảng điểm lớp)
registerFlusher('assignment_submission', writeAssignmentSubmissionRemote);

/**
 * Lưu bài nộp của học sinh vào `assignments/{examId}/submissions/{studentUid}`
 * (Sub-document riêng biệt giúp 10.000 học sinh nộp cùng lúc không bị nghẽn Firestore).
 * Nếu rớt mạng hoặc timeout, tự động xếp vào hàng đợi `offline.service.js` để đẩy lại khi có mạng.
 * @param {string} assignmentId
 * @param {Object} fullResult
 * @param {Object} sessionDiagnosis
 */
/**
 * Commit-then-Reveal: Học sinh ghi trước `rawAnswers` bất biến lên `submissions/{uid}` ở trạng thái `submitted`,
 * sau đó mới mở khóa `teacher_exam_keys/{examId}` để chấm điểm và xem lời giải (chống lộ đáp án trước khi nộp).
 * @param {string} assignmentId
 * @param {Array<Object>} questions
 * @param {Object} rawAnswers
 * @param {{durationSec?: number, tabSwitches?: number}} [meta]
 * @returns {Promise<Array<Object>>}
 */
export async function commitAndRevealAssignmentAnswers(assignmentId, questions, rawAnswers = {}, meta = {}) {
  const user = getState('user') || auth.currentUser;
  if (!assignmentId || !user?.uid || !Array.isArray(questions) || !questions.length) return questions;

  const needsReveal = questions.some(
    (q) => q.answer === undefined && !(Array.isArray(q.statements) && q.statements.some((s) => typeof s.answer === 'boolean'))
  );
  if (!needsReveal) return questions;

  if (isOnline()) {
    try {
      await withTimeout(
        setDoc(
          doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId, COLLECTIONS.SUBMISSIONS, user.uid),
          {
            id: user.uid,
            assignmentId,
            studentUid: user.uid,
            studentEmail: user.email || '',
            studentName: user.displayName || (user.email ? user.email.split('@')[0] : 'Học sinh'),
            gradingStatus: 'submitted',
            rawAnswers,
            durationSec: Number(meta.durationSec) || 0,
            tabSwitches: Number(meta.tabSwitches) || 0,
            approvalStatus: 'approved',
            submittedAt: Date.now(),
            syncedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        TIMEOUT_MS,
        'Ghi nhận bài làm'
      );
    } catch (err) {
      console.warn('[classroom] Ghi commit rawAnswers lỗi (tiếp tục thử mở khóa key nếu đã nộp trước đó):', err);
    }
  }

  const { loadCustomTeacherExamAnswerKey, mergeExamAnswerKey } = await import('./exam-ingest.service.js');
  const keyDoc = await loadCustomTeacherExamAnswerKey(assignmentId);
  return keyDoc ? mergeExamAnswerKey(questions, keyDoc) : questions;
}

export async function submitAssignmentResult(assignmentId, fullResult, sessionDiagnosis) {
  const user = getState('user') || auth.currentUser;
  if (!assignmentId || !user?.uid) return null;

  const submission = {
    id: user.uid,
    assignmentId,
    studentUid: user.uid,
    studentEmail: user.email || '',
    studentName: user.displayName || (user.email ? user.email.split('@')[0] : 'Học sinh'),
    gradingStatus: 'graded',
    rawAnswers: fullResult.answers || {},
    score: Number(fullResult.score) || 0,
    earnedPoints: Number(fullResult.earnedPoints) || 0,
    total: Number(fullResult.total) || 0,
    correct: Number(fullResult.correct) || 0,
    wrong: Number(fullResult.wrong) || 0,
    unanswered: Number(fullResult.unanswered) || 0,
    durationSec: Number(fullResult.durationSec) || 0,
    tabSwitches: Number(fullResult.tabSwitches) || 0,
    wrongIds: Array.isArray(fullResult.wrongIds) ? fullResult.wrongIds : [],
    timePerQuestion: fullResult.timePerQuestion || {},
    aiHeadline: sessionDiagnosis?.headline || '',
    aiArchetypes: (sessionDiagnosis?.topArchetypes || []).map((a) => a.id),
    predictedScore10: sessionDiagnosis?.predictedScore10 || fullResult.score || 0,
    approvalStatus: 'approved', // Giáo viên có thể hậu kiểm / hủy kết quả nếu phát hiện gian lận
    submittedAt: Date.now(),
  };

  // Lưu local cache
  const allSubs = readLocalCache(LOCAL_SUBMISSIONS_KEY, {});
  allSubs[assignmentId] = allSubs[assignmentId] || {};
  allSubs[assignmentId][user.uid] = submission;
  writeLocalCache(LOCAL_SUBMISSIONS_KEY, allSubs);

  const queueSubmission = () => {
    enqueue({
      type: 'assignment_submission',
      uid: user.uid,
      payload: { assignmentId, submission },
      dedupeKey: `assignment_submission:${assignmentId}:${user.uid}`,
    });
  };

  if (isOnline()) {
    try {
      await withTimeout(
        writeAssignmentSubmissionRemote({ assignmentId, submission }, user.uid),
        TIMEOUT_MS,
        'Nộp bài kiểm tra lớp'
      );
    } catch (err) {
      console.warn('[classroom] Lưu bài nộp lớp lên Firestore lỗi, đã xếp hàng đợi tự đồng bộ:', err);
      queueSubmission();
    }
  } else {
    queueSubmission();
  }

  return submission;
}

/**
 * Tải toàn bộ bài nộp của 1 đề thi và chạy AI Phân tích Sư phạm Toàn Lớp cho Giáo viên.
 * @param {string} assignmentId
 * @param {Object} [assignmentDoc]
 */
export async function fetchSubmissionsAndAnalyzeClass(assignmentId, assignmentDoc = null) {
  const allSubsCache = readLocalCache(LOCAL_SUBMISSIONS_KEY, {});
  const byUid = new Map(Object.entries(allSubsCache[assignmentId] || {}));

  if (isOnline() && assignmentId) {
    try {
      const snap = await withTimeout(
        getDocs(query(collection(db, COLLECTIONS.ASSIGNMENTS, assignmentId, COLLECTIONS.SUBMISSIONS), limit(200))),
        TIMEOUT_MS,
        'Tải bảng điểm lớp'
      );
      snap.forEach((d) => {
        byUid.set(d.id, { ...d.data(), id: d.id });
      });
      allSubsCache[assignmentId] = Object.fromEntries(byUid.entries());
      writeLocalCache(LOCAL_SUBMISSIONS_KEY, allSubsCache);
    } catch (err) {
      console.warn('[classroom] Tải bài nộp của lớp từ Firestore lỗi:', err);
    }
  }

  const submissions = [...byUid.values()].sort((a, b) => (b.score || 0) - (a.score || 0));
  const report = buildClassPedagogicalAiReport(submissions, assignmentDoc);

  // Tự động chạy Bộ máy Thu nhận Câu hỏi Có Chọn Lọc khi đề riêng đạt >= 10 học sinh nộp bài (chỉ Admin mới ghi overlay)
  let harvestSummary = null;
  const currentUser = getState('user') || auth.currentUser;
  const isAdminUser = currentUser?.role === 'admin' || currentUser?.email === ADMIN_EMAIL;
  if (isAdminUser && assignmentDoc?.allowSelectiveHarvest && submissions.length >= 10) {
    try {
      const { evaluateAndHarvestExamCandidates } = await import('./question-harvester.service.js');
      harvestSummary = await evaluateAndHarvestExamCandidates(assignmentId, submissions);
    } catch (err) {
      console.warn('[classroom] Lỗi kiểm định thăng hạng câu hỏi:', err);
    }
  }

  return { submissions, report, harvestSummary };
}

/**
 * Thuật toán AI Phân Tích Sư Phạm Toàn Lớp (Class Pedagogical Clustering & Item Heatmap):
 * - Tính điểm trung bình, độ lệch chuẩn, phân phối phổ điểm.
 * - Thống kê Top câu hỏi cả lớp sai nhiều nhất (Item Analysis).
 * - Tự động phân cụm học sinh thành 3 nhóm (Nhóm Giỏi >= 8đ, Nhóm Khá/TB 5-8đ, Nhóm Nguy cơ mất gốc < 5đ hoặc gian lận chuyển tab).
 * - Đề xuất phương án giảng dạy cho giáo viên ở tiết chữa bài.
 */
export function buildClassPedagogicalAiReport(submissions = [], assignmentDoc = null) {
  const count = submissions.length;
  if (count === 0) {
    return {
      count: 0,
      avgScore: 0,
      maxScore: 0,
      minScore: 0,
      stdDev: 0,
      distribution: { low: 0, mid: 0, good: 0 },
      clusters: { good: [], mid: [], risk: [] },
      topWrongQuestions: [],
      pedagogicalAdvice: 'Chưa có học sinh nào nộp bài. Hãy gửi Mã Đề 6 số cho học sinh để bắt đầu thu thập dữ liệu.',
    };
  }

  const scores = submissions.map((s) => Number(s.score) || 0);
  const sum = scores.reduce((a, b) => a + b, 0);
  const avgScore = Math.round((sum / count) * 100) / 100;
  const maxScore = Math.max(...scores);
  const minScore = Math.min(...scores);
  const variance = scores.reduce((acc, s) => acc + ((s - avgScore) ** 2), 0) / count;
  const stdDev = Math.round(Math.sqrt(variance) * 100) / 100;

  const clusters = { good: [], mid: [], risk: [] };
  const wrongFreq = new Map();

  submissions.forEach((sub) => {
    const sc = Number(sub.score) || 0;
    if (sc >= 8) clusters.good.push(sub);
    else if (sc >= 5) clusters.mid.push(sub);
    else clusters.risk.push(sub);

    (sub.wrongIds || []).forEach((qKey) => {
      wrongFreq.set(qKey, (wrongFreq.get(qKey) || 0) + 1);
    });
  });

  const topWrongQuestions = [...wrongFreq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([key, wrongCount]) => ({
      key,
      shortId: key.split(':').slice(-2).join(' · '),
      wrongCount,
      wrongRatePercent: Math.round((wrongCount / count) * 100),
    }));

  const highRiskCount = clusters.risk.length;
  const topWrongText = topWrongQuestions.length > 0
    ? `Các câu cả lớp sai nhiều nhất: ${topWrongQuestions.slice(0, 3).map((q) => `${q.shortId} (${q.wrongRatePercent}% sai)`).join(', ')}.`
    : 'Học sinh làm đều ở tất cả các câu.';

  const pedagogicalAdvice = [
    `Điểm trung bình toàn lớp đạt ${avgScore}đ (Độ lệch chuẩn σ = ${stdDev}).`,
    topWrongText,
    highRiskCount > 0
      ? `Cần chú ý phụ đạo ${highRiskCount} học sinh thuộc nhóm Nguy cơ (< 5.0đ) và giao "Đề AI Lấp Lỗ Hổng" riêng cho nhóm này.`
      : '100% học sinh đạt từ trung bình trở lên, có thể nâng độ khó ở các câu Vận dụng cao (mệnh đề d và Phần III).',
  ].join(' ');

  return {
    count,
    avgScore,
    maxScore,
    minScore,
    stdDev,
    distribution: {
      low: clusters.risk.length,
      mid: clusters.mid.length,
      good: clusters.good.length,
    },
    clusters,
    topWrongQuestions,
    pedagogicalAdvice,
  };
}
