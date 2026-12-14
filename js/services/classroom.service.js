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
import { gradeQuiz } from '../quiz/grader.js';
import {
  stripQuestionAnswers,
  buildExamAnswerKeyMap,
  mergeExamAnswerKey,
} from './exam-ingest.service.js';

const TIMEOUT_MS = 8000;
const LOCAL_CLASSES_KEY = 'thkc_lms_classes_cache';
const LOCAL_ASSIGNMENTS_KEY = 'thkc_lms_assignments_cache';
const LOCAL_SUBMISSIONS_KEY = 'thkc_lms_submissions_cache';

/** Cache tạm đáp án trong RAM cho đề ngân hàng tĩnh khi thi chế độ Commit-then-Reveal */
const examSecretKeysCache = new Map();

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
export const MAX_CLASSES_PER_TEACHER = 20;

/**
 * Chuyển văn bản danh sách lớp nhiều dòng (`Nguyễn Văn A` hoặc `HS01 - Nguyễn Văn A` / `1. Nguyễn Văn A`)
 * thành `rosterMap` tĩnh: `{ HS01: 'Nguyễn Văn A', HS02: ... }` (tối đa 150 học sinh).
 * @param {string} rawText
 * @returns {Record<string, string>}
 */
export function parseRosterTextToMap(rawText) {
  const lines = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 150);

  const map = {};
  let autoIdx = 1;
  for (const line of lines) {
    const prefixed = /^(HS\s*\d{1,3})\s*[:\-|.,\t]\s*(.+)$/i.exec(line);
    if (prefixed) {
      const code = prefixed[1].replace(/\s+/g, '').toUpperCase();
      const name = prefixed[2].trim();
      if (name) map[code] = name;
      continue;
    }
    const numbered = /^\d{1,3}\s*[.:)\-\t]\s*(.+)$/.exec(line);
    const cleanName = (numbered ? numbered[1] : line).trim();
    if (!cleanName) continue;
    while (map[`HS${String(autoIdx).padStart(2, '0')}`]) autoIdx += 1;
    const code = `HS${String(autoIdx).padStart(2, '0')}`;
    map[code] = cleanName;
    autoIdx += 1;
  }
  return map;
}

/**
 * Giáo viên tạo lớp học mới (tối đa 20 lớp / giáo viên).
 * @param {{name: string, subjectId: string, grade?: string, requireApproval?: boolean, rosterMap?: Record<string, string>|string}} payload
 */
export async function createClassroom({
  name,
  subjectId = 'toan',
  grade = '12',
  requireApproval = false,
  rosterMap = {},
}) {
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

  const normalizedRoster = typeof rosterMap === 'string'
    ? parseRosterTextToMap(rosterMap)
    : (rosterMap && typeof rosterMap === 'object' ? { ...rosterMap } : {});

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
    rosterMap: normalizedRoster,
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
  let deletedTarget = localList.find((c) => c.id === cleanId) || null;

  if (isOnline()) {
    try {
      if (!deletedTarget?.code) {
        const snap = await withTimeout(getDoc(doc(db, COLLECTIONS.CLASSES, cleanId)), 4000, 'Đọc lớp học').catch(() => null);
        if (snap?.exists?.()) deletedTarget = { ...snap.data(), id: snap.id };
      }
      await withTimeout(deleteDoc(doc(db, COLLECTIONS.CLASSES, cleanId)), TIMEOUT_MS, 'Xóa lớp học');
      if (deletedTarget?.code) {
        await Promise.allSettled([
          withTimeout(deleteDoc(doc(db, COLLECTIONS.CLASS_CODES, String(deletedTarget.code).toUpperCase())), 4000, 'Xóa mã lớp'),
        ]);
      }
    } catch (err) {
      console.warn('[classroom] Xóa lớp trên Firestore lỗi:', err);
      throw new Error('Không thể xóa lớp trên máy chủ lúc này. Vui lòng thử lại khi có mạng.');
    }
  }

  const nextLocal = readLocalCache(LOCAL_CLASSES_KEY, []).filter((c) => c.id !== cleanId);
  writeLocalCache(LOCAL_CLASSES_KEY, nextLocal);

  return { deletedId: cleanId, remaining: nextLocal.filter((c) => c.teacherId === user.uid).length };
}

/**
 * Giáo viên cập nhật danh sách học sinh tĩnh (`rosterMap`: `HS01..HSN`) cho lớp học.
 * @param {string} classId
 * @param {Record<string, string>|string} rosterMapOrText
 */
export async function updateClassroomRoster(classId, rosterMapOrText) {
  if (!classId) throw new Error('Thiếu mã lớp học.');
  const normalized = typeof rosterMapOrText === 'string'
    ? parseRosterTextToMap(rosterMapOrText)
    : (rosterMapOrText && typeof rosterMapOrText === 'object' ? { ...rosterMapOrText } : {});

  const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
  const target = localList.find((c) => c.id === classId);
  if (target) {
    target.rosterMap = normalized;
    writeLocalCache(LOCAL_CLASSES_KEY, localList);
  }

  if (isOnline()) {
    await withTimeout(
      updateDoc(doc(db, COLLECTIONS.CLASSES, classId), {
        rosterMap: normalized,
        updatedAt: serverTimestamp(),
      }),
      TIMEOUT_MS,
      'Cập nhật danh sách lớp'
    );
  }
  return normalized;
}

/**
 * Tải thông tin 1 lớp học (bao gồm `rosterMap`) cho học sinh trước khi vào phòng thi.
 * @param {string} classId
 */
export async function fetchClassByIdForStudent(classId) {
  if (!classId) return null;
  const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
  const localHit = localList.find((c) => c.id === classId) || null;

  if (isOnline()) {
    try {
      const snap = await withTimeout(getDoc(doc(db, COLLECTIONS.CLASSES, classId)), TIMEOUT_MS, 'Tải thông tin lớp');
      if (snap.exists()) {
        const cls = { ...snap.data(), id: snap.id };
        const idx = localList.findIndex((c) => c.id === classId);
        if (idx >= 0) localList[idx] = cls;
        else localList.unshift(cls);
        writeLocalCache(LOCAL_CLASSES_KEY, localList);
        return cls;
      }
    } catch (err) {
      console.warn('[classroom] Tải thông tin lớp lỗi (dùng cache):', err);
    }
  }
  return localHit;
}

/**
 * Học sinh chọn tên trong `rosterMap` (`HS01..HS30`) và ghi `studentCode` vào nhánh riêng `membersMap[uid]` (0 nghẽn mạng).
 * @param {string} classId
 * @param {{studentCode: string, studentName?: string}} payload
 */
export async function claimClassRosterStudent(classId, { studentCode, studentName = '' }) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid || !classId) return null;

  const cleanCode = String(studentCode || '').trim().toUpperCase();
  if (!cleanCode) return null;

  const cls = await fetchClassByIdForStudent(classId);
  const rosterName = cls?.rosterMap?.[cleanCode] || '';
  const cleanName = String(studentName || rosterName || user.displayName || 'Học sinh').trim();
  const existing = cls?.membersMap?.[user.uid];
  const status = cls?.requireApproval === false
    ? 'approved'
    : (existing?.status === 'approved' ? 'approved' : 'pending');

  const memberRecord = {
    uid: user.uid,
    email: user.email || '',
    name: cleanName,
    studentClass: existing?.studentClass || '',
    studentCode: cleanCode,
    status,
    joinedAt: existing?.joinedAt || Date.now(),
  };

  const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
  const idx = localList.findIndex((c) => c.id === classId);
  if (idx >= 0) {
    localList[idx].membersMap = localList[idx].membersMap || {};
    localList[idx].membersMap[user.uid] = memberRecord;
    writeLocalCache(LOCAL_CLASSES_KEY, localList);
  }

  if (isOnline()) {
    try {
      await withTimeout(
        setDoc(
          doc(db, COLLECTIONS.CLASSES, classId),
          {
            membersMap: { [user.uid]: memberRecord },
            ...(status === 'approved'
              ? { approvedStudentIds: arrayUnion(user.uid) }
              : { pendingStudentIds: arrayUnion(user.uid) }),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        TIMEOUT_MS,
        'Xác nhận mã học sinh'
      );
    } catch (err) {
      console.warn('[classroom] Ghi studentCode vào membersMap[uid] lỗi:', err);
    }
  }
  return memberRecord;
}

/**
 * Giáo viên gán lại mã số học sinh (`HS01..`) 1 chạm khi 2 tài khoản chọn nhầm trùng mã.
 * @param {{classId?: string|null, assignmentId?: string|null, studentUid: string, newStudentCode: string}} params
 */
export async function reassignStudentRosterCode({ classId = null, assignmentId = null, studentUid, newStudentCode }) {
  const uid = String(studentUid || '').trim();
  const cleanCode = String(newStudentCode || '').trim().toUpperCase();
  if (!uid || !cleanCode) throw new Error('Thiếu thông tin tài khoản hoặc mã số học sinh mới.');

  let resolvedRosterName = '';
  if (classId) {
    const cls = await fetchClassByIdForStudent(classId);
    if (cls) {
      resolvedRosterName = String(cls.rosterMap?.[cleanCode] || '').trim();
      const prevMember = cls.membersMap?.[uid] || { uid, status: 'approved', joinedAt: Date.now() };
      const nextMember = {
        ...prevMember,
        uid,
        studentCode: cleanCode,
        ...(resolvedRosterName ? { name: resolvedRosterName } : {}),
      };
      const localList = readLocalCache(LOCAL_CLASSES_KEY, []);
      const idx = localList.findIndex((c) => c.id === classId);
      if (idx >= 0) {
        localList[idx].membersMap = localList[idx].membersMap || {};
        localList[idx].membersMap[uid] = nextMember;
        writeLocalCache(LOCAL_CLASSES_KEY, localList);
      }
      if (isOnline()) {
        await withTimeout(
          setDoc(
            doc(db, COLLECTIONS.CLASSES, classId),
            {
              membersMap: { [uid]: nextMember },
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),
          TIMEOUT_MS,
          'Gán lại mã học sinh trong lớp'
        );
      }
    }
  }

  if (assignmentId) {
    const allSubs = readLocalCache(LOCAL_SUBMISSIONS_KEY, {});
    if (allSubs?.[assignmentId]?.[uid]) {
      allSubs[assignmentId][uid].studentCode = cleanCode;
      if (resolvedRosterName) allSubs[assignmentId][uid].studentName = resolvedRosterName;
      writeLocalCache(LOCAL_SUBMISSIONS_KEY, allSubs);
    }
    if (isOnline()) {
      const subRef = doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId, COLLECTIONS.SUBMISSIONS, uid);
      const subSnap = await withTimeout(getDoc(subRef), TIMEOUT_MS, 'Đọc bài nộp học sinh');
      if (subSnap.exists()) {
        await withTimeout(
          updateDoc(subRef, {
            studentCode: cleanCode,
            ...(resolvedRosterName ? { studentName: resolvedRosterName } : {}),
            updatedAt: serverTimestamp(),
          }),
          TIMEOUT_MS,
          'Cập nhật mã học sinh trên bài nộp'
        );
      }
    }
  }

  return { uid, studentCode: cleanCode, studentName: resolvedRosterName };
}

/**
 * Học sinh gửi yêu cầu tham gia lớp bằng Mã Lớp 6 ký tự.
 * @param {{classCode: string, studentName: string, studentClass?: string, studentCode?: string}} params
 */
export async function requestJoinClassByCode({ classCode, studentName, studentClass = '', studentCode = '' }) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập trước khi tham gia lớp.');

  const cleanCode = String(classCode || '').trim().toUpperCase();
  const cleanName = String(studentName || user.displayName || '').trim();
  if (!cleanCode) throw new Error('Vui lòng nhập Mã Lớp (6 ký tự).');
  if (!cleanName) throw new Error('Vui lòng nhập Họ và tên học sinh để giáo viên kiểm duyệt.');

  let targetClass = null;

  // 1) Tìm trên Firestore qua `class_codes/{code}` (không cần quyền list hay lộ PII `membersMap` cả lớp)
  if (isOnline()) {
    try {
      const codeSnap = await withTimeout(getDoc(doc(db, COLLECTIONS.CLASS_CODES, cleanCode)), TIMEOUT_MS, 'Tìm mã lớp');
      if (codeSnap.exists() && codeSnap.data()?.classId) {
        const codeData = codeSnap.data();
        try {
          const clsSnap = await withTimeout(
            getDoc(doc(db, COLLECTIONS.CLASSES, codeData.classId)),
            TIMEOUT_MS,
            'Tải thông tin lớp'
          );
          if (clsSnap.exists()) {
            targetClass = { ...clsSnap.data(), id: clsSnap.id };
          }
        } catch {
          // Học sinh mới chưa nằm trong lớp không có quyền đọc membersMap -> dùng metadata công khai từ class_codes
        }
        if (!targetClass) {
          targetClass = {
            id: codeData.classId,
            code: codeData.code || cleanCode,
            name: codeData.name || 'Lớp học',
            subjectId: codeData.subjectId || 'toan',
            grade: codeData.grade || '12',
            teacherId: codeData.teacherId || '',
            teacherName: codeData.teacherName || 'Giáo viên',
            requireApproval: Boolean(codeData.requireApproval),
            rosterMap: {},
            approvedStudentIds: [],
            pendingStudentIds: [],
            membersMap: {},
          };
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
    ...(studentCode ? { studentCode: String(studentCode).trim().toUpperCase() } : {}),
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
export function getAssignmentClassIds(exam) {
  if (!exam || typeof exam !== 'object') return [];
  const raw = Array.isArray(exam.classIds) ? exam.classIds : [];
  const out = [];
  raw.forEach((id) => {
    const clean = String(id || '').trim();
    if (clean && !out.includes(clean)) out.push(clean);
  });
  const legacyId = String(exam.classId || '').trim();
  if (legacyId && !out.includes(legacyId)) out.push(legacyId);
  return out.slice(0, 20);
}

export function normalizeAssignmentClassScope({ classId = null, classIds = null } = {}) {
  const list = [];
  if (Array.isArray(classIds)) {
    classIds.forEach((id) => {
      const clean = String(id || '').trim();
      if (clean && !list.includes(clean)) list.push(clean);
    });
  }
  const single = String(classId || '').trim();
  if (single && !list.includes(single)) list.push(single);
  const limited = list.slice(0, 20);
  if (limited.length === 0) {
    return { classId: null, classIds: [], assignmentScope: 'free' };
  }
  if (limited.length === 1) {
    return { classId: limited[0], classIds: limited, assignmentScope: 'single_class' };
  }
  return { classId: null, classIds: limited, assignmentScope: 'multi_class' };
}

export async function createOnlineAssignment({
  title,
  subjectId = 'toan',
  topicId = null,
  levelId = null,
  classId = null,
  classIds = null,
  durationMin = 45,
  part1Count = 12,
  part2Count = 4,
  part3Count = 6,
  requireApproval = true,
  allowRetake = false,
  deadlineAt = null,
  maxAttempts = null,
  scoreVisibility = 'immediate',
  answerVisibility = 'immediate',
  resultsReleased = false,
  forceShuffleQuestions = false,
  forceShuffleOptions = false,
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

  const scopeInfo = normalizeAssignmentClassScope({ classId, classIds });
  const assignmentDoc = {
    id: examId,
    code: examCode,
    title: cleanTitle,
    subjectId,
    topicId: topicId || null,
    levelId: levelId || null,
    blueprintRows: Array.isArray(blueprintRows) ? blueprintRows : null,
    classId: scopeInfo.classId,
    classIds: scopeInfo.classIds,
    assignmentScope: scopeInfo.assignmentScope,
    teacherId: user.uid,
    teacherName: user.displayName || (user.email ? user.email.split('@')[0] : 'Giáo viên'),
    durationMin: Number(durationMin) === 0 ? 0 : Math.max(5, Math.min(300, Number(durationMin) || 45)),
    questionKeys: selectedKeys,
    questionCount: selectedKeys.length,
    requireApproval: Boolean(requireApproval),
    allowRetake: Boolean(allowRetake),
    deadlineAt: Number(deadlineAt) > 0 ? Number(deadlineAt) : null,
    maxAttempts: Number(maxAttempts) > 0 ? Number(maxAttempts) : null,
    scoreVisibility: scoreVisibility === 'after_release' ? 'after_release' : 'immediate',
    answerVisibility: ['instant', 'after_release', 'never'].includes(answerVisibility) ? answerVisibility : 'immediate',
    resultsReleased: Boolean(resultsReleased),
    forceShuffleQuestions: Boolean(forceShuffleQuestions),
    forceShuffleOptions: Boolean(forceShuffleOptions),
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
      scopeInfo.classIds.forEach((cid) => {
        batch.update(doc(db, COLLECTIONS.CLASSES, cid), {
          assignmentIds: arrayUnion(examId),
          updatedAt: serverTimestamp(),
        });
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
  const isAdmin = user.role === 'admin' || String(user.email || '').trim().toLowerCase() === ADMIN_EMAIL;

  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  const byId = new Map();
  localExams
    .filter((e) => e.teacherId === user.uid || isAdmin)
    .forEach((e) => byId.set(e.id, e));

  if (isOnline()) {
    try {
      const q = query(
        collection(db, COLLECTIONS.ASSIGNMENTS),
        where('teacherId', '==', user.uid),
        limit(100)
      );
      const snap = await withTimeout(getDocs(q), TIMEOUT_MS, 'Tải danh sách đề đã giao');
      const serverIds = new Set();
      snap.forEach((d) => {
        serverIds.add(d.id);
        byId.set(d.id, { ...d.data(), id: d.id });
      });
      if (snap.size < 100) {
        for (const [id, item] of byId.entries()) {
          if (item.teacherId === user.uid && !serverIds.has(id)) {
            byId.delete(id);
          }
        }
      }
      writeLocalCache(LOCAL_ASSIGNMENTS_KEY, [...byId.values()]);
    } catch (err) {
      console.warn('[classroom] Tải đề thi giáo viên lỗi:', err);
    }
  }

  return [...byId.values()].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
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

  const isAdmin = user.role === 'admin' || String(user.email || '').trim().toLowerCase() === ADMIN_EMAIL;
  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  let deletedTarget = localExams.find((e) => e.id === cleanId) || null;

  if (deletedTarget?.teacherId && deletedTarget.teacherId !== user.uid && !isAdmin) {
    throw new Error('Bạn không có quyền xóa đề thi này.');
  }

  if (!deletedTarget?.localOnly && (!isOnline() || !db)) {
    throw new Error('Cần có kết nối mạng để xóa đề trên hệ thống. Vui lòng thử lại khi có mạng.');
  }

  // Hủy ngay lịch chấm AI ngầm nếu đây là đề nháp giáo viên vừa xóa (tiết kiệm 100% token)
  try {
    const { cancelScheduledRubricEvaluation } = await import('./question-harvester.service.js');
    cancelScheduledRubricEvaluation(cleanId);
  } catch { /* ignore */ }

  if (!deletedTarget?.localOnly) {
    try {
      if (!deletedTarget) {
        const snap = await withTimeout(getDoc(doc(db, COLLECTIONS.ASSIGNMENTS, cleanId)), 4000, 'Đọc đề thi').catch(() => null);
        if (snap?.exists?.()) deletedTarget = { ...snap.data(), id: snap.id };
      }

      if (deletedTarget?.teacherId && deletedTarget.teacherId !== user.uid && !isAdmin) {
        throw new Error('Bạn không có quyền xóa đề thi này.');
      }

      // Xóa sạch sub-collection `submissions/*` TRƯỚC khi xóa document cha `assignments/{cleanId}`
      // (firestore.rules kiểm tra `exists(assignments/{examId})` để xác nhận quyền teacherId)
      try {
        const subSnap = await withTimeout(
          getDocs(collection(db, COLLECTIONS.ASSIGNMENTS, cleanId, COLLECTIONS.SUBMISSIONS)),
          6000,
          'Tải bài nộp cần dọn'
        );
        if (!subSnap.empty) {
          const docs = subSnap.docs;
          for (let i = 0; i < docs.length; i += 400) {
            const batch = writeBatch(db);
            docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
            await withTimeout(batch.commit(), TIMEOUT_MS, 'Xóa bài nộp của đề');
          }
        }
      } catch (subErr) {
        console.warn('[classroom] Dọn submissions con khi xóa đề bị bỏ qua:', subErr);
      }

      await withTimeout(deleteDoc(doc(db, COLLECTIONS.ASSIGNMENTS, cleanId)), TIMEOUT_MS, 'Xóa đề thi');

      const cleanupTasks = [];
      if (deletedTarget?.code) {
        cleanupTasks.push(
          withTimeout(deleteDoc(doc(db, COLLECTIONS.EXAM_CODES, String(deletedTarget.code))), 4000, 'Xóa mã đề')
        );
      }
      const customRefId = String(deletedTarget?.customExamRef || cleanId).trim();
      if (cleanId.startsWith('texam_') || deletedTarget?.isCustomTeacherExam) {
        cleanupTasks.push(
          withTimeout(deleteDoc(doc(db, COLLECTIONS.TEACHER_EXAMS, customRefId)), 4000, 'Xóa đề riêng'),
          withTimeout(deleteDoc(doc(db, COLLECTIONS.TEACHER_EXAM_KEYS, customRefId)), 4000, 'Xóa đáp án đề riêng')
        );
      }
      const linkedClassIds = getAssignmentClassIds(deletedTarget);
      linkedClassIds.forEach((cid) => {
        cleanupTasks.push(
          withTimeout(
            updateDoc(doc(db, COLLECTIONS.CLASSES, cid), {
              assignmentIds: arrayRemove(cleanId),
              updatedAt: serverTimestamp(),
            }),
            4000,
            'Gỡ đề khỏi lớp'
          )
        );
      });
      if (cleanupTasks.length > 0) {
        await Promise.allSettled(cleanupTasks);
      }
    } catch (err) {
      if (err?.message === 'Bạn không có quyền xóa đề thi này.') throw err;
      console.warn('[classroom] Xóa đề thi trên Firestore lỗi:', err);
      throw new Error('Không thể xóa đề thi trên máy chủ lúc này. Vui lòng thử lại khi có mạng.');
    }
  }

  const nextLocal = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []).filter((e) => e.id !== cleanId);
  writeLocalCache(LOCAL_ASSIGNMENTS_KEY, nextLocal);

  const allSubs = readLocalCache(LOCAL_SUBMISSIONS_KEY, {});
  if (allSubs && Object.prototype.hasOwnProperty.call(allSubs, cleanId)) {
    delete allSubs[cleanId];
    writeLocalCache(LOCAL_SUBMISSIONS_KEY, allSubs);
  }

  const localClasses = readLocalCache(LOCAL_CLASSES_KEY, []);
  if (Array.isArray(localClasses) && localClasses.some((c) => Array.isArray(c.assignmentIds) && c.assignmentIds.includes(cleanId))) {
    const cleanedClasses = localClasses.map((c) => (
      Array.isArray(c.assignmentIds) && c.assignmentIds.includes(cleanId)
        ? { ...c, assignmentIds: c.assignmentIds.filter((id) => id !== cleanId) }
        : c
    ));
    writeLocalCache(LOCAL_CLASSES_KEY, cleanedClasses);
  }

  try {
    const customCacheRaw = typeof localStorage !== 'undefined' ? localStorage.getItem('thkc_teacher_custom_exams_v1') : null;
    if (customCacheRaw) {
      const parsed = JSON.parse(customCacheRaw);
      if (Array.isArray(parsed)) {
        const customRefId = String(deletedTarget?.customExamRef || cleanId).trim();
        const filteredCustom = parsed.filter((e) => e?.id !== cleanId && e?.id !== customRefId);
        if (filteredCustom.length !== parsed.length) {
          localStorage.setItem('thkc_teacher_custom_exams_v1', JSON.stringify(filteredCustom));
        }
      }
    }
  } catch { /* ignore */ }

  teacherQuestionsCache.delete(cleanId);
  examSecretKeysCache.delete(cleanId);

  return { deletedId: cleanId };
}

/**
 * Giáo viên cho phép 1 học sinh cụ thể làm lại bài (xóa bản ghi nộp bài cũ trên Firestore & cache).
 * @param {string} assignmentId
 * @param {string} studentUid
 */
export async function resetStudentSubmission(assignmentId, studentUid) {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập để thao tác.');
  const cleanExamId = String(assignmentId || '').trim();
  const cleanUid = String(studentUid || '').trim();
  if (!cleanExamId || !cleanUid) throw new Error('Thiếu thông tin bài thi hoặc học sinh.');

  const allSubs = readLocalCache(LOCAL_SUBMISSIONS_KEY, {});
  if (allSubs?.[cleanExamId]?.[cleanUid]) {
    delete allSubs[cleanExamId][cleanUid];
    writeLocalCache(LOCAL_SUBMISSIONS_KEY, allSubs);
  }

  if (isOnline()) {
    await withTimeout(
      deleteDoc(doc(db, COLLECTIONS.ASSIGNMENTS, cleanExamId, COLLECTIONS.SUBMISSIONS, cleanUid)),
      TIMEOUT_MS,
      'Cho học sinh làm lại bài'
    );
  }
  return { assignmentId: cleanExamId, studentUid: cleanUid };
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
  const exam = idx >= 0 ? localExams[idx] : null;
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
    if (exam?.customExamRef || exam?.isCustomTeacherExam || cleanId.startsWith('texam_')) {
      const customExamId = String(exam?.customExamRef || cleanId).trim();
      if (customExamId && customExamId === cleanId) {
        try {
          await withTimeout(
            updateDoc(doc(db, COLLECTIONS.TEACHER_EXAMS, customExamId), {
              status,
              updatedAt: serverTimestamp(),
            }),
            4000,
            'Đồng bộ trạng thái đề riêng'
          );
        } catch (err) {
          console.warn('[classroom] Đồng bộ trạng thái sang teacher_exams bỏ qua:', err);
        }
      }
    }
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
/**
 * Giáo viên Công bố / Khóa lại kết quả điểm & đáp án cho cả lớp (`resultsReleased`).
 * @param {string} assignmentId
 * @param {boolean} [released=true]
 */
export async function releaseAssignmentResults(assignmentId, released = true) {
  if (!assignmentId) return false;
  const flag = Boolean(released);
  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  const target = localExams.find((e) => e.id === assignmentId);
  if (flag) {
    try {
      await regradeAssignmentSubmissions(assignmentId, target || null);
    } catch (err) {
      console.warn('[classroom] Chấm bù các bài chờ chấm trước khi công bố lỗi:', err);
    }
  }
  if (target) {
    target.resultsReleased = flag;
    writeLocalCache(LOCAL_ASSIGNMENTS_KEY, localExams);
  }
  if (isOnline()) {
    await withTimeout(
      updateDoc(doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId), {
        resultsReleased: flag,
        updatedAt: serverTimestamp(),
      }),
      TIMEOUT_MS,
      'Công bố kết quả đề thi'
    );
  }
  return flag;
}

/**
 * Tra cứu nhanh cờ công bố & hiển thị điểm/đáp án cho danh sách `assignmentId` (phục vụ màn Lịch sử).
 * @param {Array<string>} assignmentIds
 */
export async function fetchAssignmentVisibilityMap(assignmentIds = []) {
  const uniqueIds = [...new Set((Array.isArray(assignmentIds) ? assignmentIds : []).filter(Boolean))];
  const out = {};
  if (!uniqueIds.length) return out;

  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  uniqueIds.forEach((id) => {
    const hit = localExams.find((e) => e.id === id);
    if (hit) {
      out[id] = {
        scoreVisibility: hit.scoreVisibility || 'immediate',
        answerVisibility: hit.answerVisibility || 'immediate',
        resultsReleased: Boolean(hit.resultsReleased),
        allowRetake: hit.allowRetake !== false,
      };
    }
  });

  if (isOnline()) {
    await Promise.all(
      uniqueIds.map(async (id) => {
        try {
          const snap = await withTimeout(getDoc(doc(db, COLLECTIONS.ASSIGNMENTS, id)), TIMEOUT_MS, 'Đọc cờ công bố đề');
          if (snap.exists()) {
            const d = snap.data() || {};
            out[id] = {
              scoreVisibility: d.scoreVisibility || 'immediate',
              answerVisibility: d.answerVisibility || 'immediate',
              resultsReleased: Boolean(d.resultsReleased),
              allowRetake: d.allowRetake !== false,
            };
          }
        } catch { /* fallback local */ }
      })
    );
  }
  return out;
}

/**
 * Kiểm tra học sinh đã nộp bài cho đề thi `assignmentId` hay chưa (local + Firestore).
 * @param {string} assignmentId
 * @param {string|null} [uid=null]
 * @returns {Promise<{submitted: boolean, submission: Object|null}>}
 */
export async function hasStudentSubmittedAssignment(assignmentId, uid = null) {
  const targetUid = uid || getState('user')?.uid || auth.currentUser?.uid;
  if (!assignmentId || !targetUid) return { submitted: false, submission: null };

  const allSubs = readLocalCache(LOCAL_SUBMISSIONS_KEY, {});
  const localSub = allSubs?.[assignmentId]?.[targetUid] || null;
  if (localSub && (localSub.gradingStatus === 'graded' || localSub.gradingStatus === 'submitted' || Number(localSub.submittedAt) > 0)) {
    return { submitted: true, submission: localSub };
  }

  if (isOnline()) {
    try {
      const snap = await withTimeout(
        getDoc(doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId, COLLECTIONS.SUBMISSIONS, targetUid)),
        TIMEOUT_MS,
        'Kiểm tra trạng thái nộp bài'
      );
      if (snap.exists()) {
        const subData = { ...snap.data(), id: snap.id };
        allSubs[assignmentId] = allSubs[assignmentId] || {};
        allSubs[assignmentId][targetUid] = subData;
        writeLocalCache(LOCAL_SUBMISSIONS_KEY, allSubs);
        return { submitted: true, submission: subData };
      }
    } catch { /* ignore */ }
  }
  return { submitted: false, submission: null };
}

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

  if (exam.allowRetake === false && user?.uid && exam.teacherId !== user.uid) {
    const { submitted } = await hasStudentSubmittedAssignment(exam.id, user.uid);
    if (submitted) {
      throw new Error('Bạn đã nộp bài cho đề thi này rồi (giáo viên không cho phép làm lại).');
    }
  }

  const targetClassIds = getAssignmentClassIds(exam);
  let matchedClass = null;

  if (user?.uid) {
    try {
      const studentClasses = await fetchStudentClasses();
      if (targetClassIds.length > 0) {
        const approvedMatch = studentClasses.find((c) => targetClassIds.includes(c.id) && c.myStatus === 'approved');
        const pendingMatch = studentClasses.find((c) => targetClassIds.includes(c.id));
        matchedClass = approvedMatch || pendingMatch || null;

        if (exam.requireApproval && exam.teacherId !== user.uid) {
          if (!matchedClass) {
            throw new Error('Đề thi này thuộc lớp học nội bộ. Bạn cần nhập Mã Lớp để xin vào lớp và chờ giáo viên duyệt trước.');
          }
          if (matchedClass.myStatus !== 'approved') {
            throw new Error(`Tài khoản của bạn đang ở trạng thái "Chờ giáo viên duyệt" trong lớp "${matchedClass.name}". Vui lòng báo giáo viên bấm Duyệt!`);
          }
        }
      } else {
        matchedClass = studentClasses.find((c) => c.myStatus === 'approved' && c.teacherId === exam.teacherId) || null;
      }
    } catch (err) {
      if (exam.requireApproval && targetClassIds.length > 0 && exam.teacherId !== user.uid) {
        throw err;
      }
    }
  }

  const questions = await loadQuestionsForAssignment(exam, { stripAnswersForExam: true });
  return { exam, questions, matchedClass };
}

/**
 * Tải danh sách câu hỏi cho 1 đề giao: nếu là Đề Riêng Giáo Viên (`isCustomTeacherExam`)
 * thì đọc nguyên khối từ `teacher_exams/{examId}` (1 lượt đọc), ngược lại tra cứu từ Ngân hàng chuẩn.
 * Khi `stripAnswersForExam === true`, ẩn toàn bộ `answer`/`explanation` khỏi RAM phiên thi trước khi nộp.
 * @param {Object} exam
 * @param {{stripAnswersForExam?: boolean}} [opts]
 */
export async function loadQuestionsForAssignment(exam, { stripAnswersForExam = false } = {}) {
  if (!exam) return [];
  let qs = [];
  if (exam.isCustomTeacherExam || String(exam.id || '').startsWith('texam_')) {
    const { loadCustomTeacherExamQuestions } = await import('./exam-ingest.service.js');
    qs = await loadCustomTeacherExamQuestions(exam.customExamRef || exam.id);
  }
  if (!qs.length && Array.isArray(exam.questionKeys) && exam.questionKeys.length > 0) {
    qs = await loadQuestionsByKeys(exam.questionKeys);
  }

  if (stripAnswersForExam && qs.length > 0) {
    if (exam.answerVisibility === 'instant') {
      const needsKeyMerge = qs.some(
        (q) => q.answer === undefined && !(Array.isArray(q.statements) && q.statements.some((s) => typeof s.answer === 'boolean'))
      );
      if (needsKeyMerge) {
        try {
          const { loadCustomTeacherExamAnswerKey } = await import('./exam-ingest.service.js');
          const keyDoc = await loadCustomTeacherExamAnswerKey(exam.customExamRef || exam.id);
          if (keyDoc) qs = mergeExamAnswerKey(qs, keyDoc);
        } catch { /* ignore */ }
      }
      return qs;
    }
    const hasInlineAnswers = qs.some(
      (q) => q.answer !== undefined || (Array.isArray(q.statements) && q.statements.some((s) => typeof s.answer === 'boolean'))
    );
    if (hasInlineAnswers && exam.id) {
      examSecretKeysCache.set(exam.id, buildExamAnswerKeyMap(qs));
    }
    return stripQuestionAnswers(qs);
  }
  return qs;
}

const teacherQuestionsCache = new Map();

/**
 * Tải đầy đủ câu hỏi KÈM đáp án & lời giải cho Giáo viên (dùng trong Ma trận câu hỏi & Tờ bài làm HS).
 * Hỗ trợ cả đề ngân hàng chuẩn lẫn đề riêng có đáp án tách trong `teacher_exam_keys/{examId}`.
 * @param {Object} exam
 * @returns {Promise<Array<Object>>}
 */
export async function loadAssignmentQuestionsWithAnswersForTeacher(exam) {
  if (!exam?.id) return [];
  if (teacherQuestionsCache.has(exam.id)) return teacherQuestionsCache.get(exam.id);

  let qs = await loadQuestionsForAssignment(exam, { stripAnswersForExam: false });
  const needsKeyMerge = qs.some(
    (q) => q.answer === undefined && !(Array.isArray(q.statements) && q.statements.some((s) => typeof s.answer === 'boolean'))
  );
  if (needsKeyMerge) {
    try {
      const { loadCustomTeacherExamAnswerKey } = await import('./exam-ingest.service.js');
      const keyDoc = await loadCustomTeacherExamAnswerKey(exam.customExamRef || exam.id);
      if (keyDoc) {
        qs = mergeExamAnswerKey(qs, keyDoc);
      }
    } catch { /* ignore */ }
  }
  if (qs.length > 0) {
    teacherQuestionsCache.set(exam.id, qs);
  }
  return qs;
}

/**
 * Lấy danh sách đề thi được giao cho các lớp mà học sinh đã được duyệt (`approved`).
 */
export async function fetchApprovedClassAssignmentsForStudent(preloadedClasses = null) {
  const myClasses = Array.isArray(preloadedClasses) ? preloadedClasses : await fetchStudentClasses();
  const approvedClasses = myClasses.filter((c) => c.myStatus === 'approved');
  const approvedClassIds = approvedClasses.map((c) => c.id);
  if (!approvedClassIds.length) return [];

  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  const byId = new Map();
  localExams
    .filter((e) => {
      const ids = getAssignmentClassIds(e);
      return ids.some((id) => approvedClassIds.includes(id));
    })
    .forEach((e) => byId.set(e.id, e));

  if (isOnline()) {
    try {
      const classChunks = [];
      for (let i = 0; i < approvedClassIds.length; i += 10) {
        classChunks.push(approvedClassIds.slice(i, i + 10));
      }
      await Promise.all(
        classChunks.map(async (chunk) => {
          const q = query(
            collection(db, COLLECTIONS.ASSIGNMENTS),
            where('classId', 'in', chunk),
            limit(30)
          );
          const snap = await withTimeout(getDocs(q), TIMEOUT_MS, 'Tải bài tập lớp');
          snap.forEach((d) => byId.set(d.id, { ...d.data(), id: d.id }));
        })
      );
    } catch (err) {
      console.warn('[classroom] Tải danh sách đề của lớp lỗi:', err);
    }

    // Tải bổ sung đề giao đa lớp từ `classes/{cid}.assignmentIds` (Zero-Exposure, không nới allow list)
    const linkedExamIds = new Set();
    approvedClasses.forEach((cls) => {
      if (Array.isArray(cls.assignmentIds)) {
        cls.assignmentIds.forEach((eid) => {
          const clean = String(eid || '').trim();
          if (clean && !byId.has(clean)) linkedExamIds.add(clean);
        });
      }
    });
    if (linkedExamIds.size > 0) {
      await Promise.all(
        [...linkedExamIds].slice(0, 40).map(async (eid) => {
          try {
            const snap = await withTimeout(getDoc(doc(db, COLLECTIONS.ASSIGNMENTS, eid)), 4000, 'Tải đề đa lớp');
            if (snap.exists()) {
              byId.set(snap.id, { ...snap.data(), id: snap.id });
            }
          } catch { /* ignore */ }
        })
      );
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
async function resolveInitialApprovalStatus(assignmentId, metaOrResult = {}) {
  const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
  let exam = localExams.find((e) => e.id === assignmentId) || null;
  if (!exam && isOnline()) {
    try {
      const snap = await withTimeout(
        getDoc(doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId)),
        3500,
        'Kiểm tra cấu hình duyệt đề'
      );
      if (snap.exists()) exam = snap.data();
    } catch { /* ignore */ }
  }
  const requireApproval = exam ? Boolean(exam.requireApproval) : Boolean(metaOrResult?.requireApproval);
  const examClassIds = exam ? getAssignmentClassIds(exam) : [];
  const hasExamClass = examClassIds.length > 0 || Boolean(exam?.classId);
  if (requireApproval && !hasExamClass) return 'pending';
  return 'approved';
}

export async function commitAndRevealAssignmentAnswers(assignmentId, questions, rawAnswers = {}, meta = {}) {
  const user = getState('user') || auth.currentUser;
  if (!assignmentId || !user?.uid || !Array.isArray(questions) || !questions.length) return questions;

  const needsReveal = questions.some(
    (q) => q.answer === undefined && !(Array.isArray(q.statements) && q.statements.some((s) => typeof s.answer === 'boolean'))
  );
  if (!needsReveal) return questions;

  if (isOnline()) {
    try {
      const initialApprovalStatus = await resolveInitialApprovalStatus(assignmentId, meta);
      await withTimeout(
        setDoc(
          doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId, COLLECTIONS.SUBMISSIONS, user.uid),
          {
            id: user.uid,
            assignmentId,
            studentUid: user.uid,
            studentEmail: user.email || '',
            studentName: user.displayName || (user.email ? user.email.split('@')[0] : 'Học sinh'),
            ...(meta.classId ? { classId: String(meta.classId).trim() } : {}),
            ...(meta.className ? { className: String(meta.className).trim() } : {}),
            gradingStatus: 'submitted',
            rawAnswers,
            durationSec: Number(meta.durationSec) || 0,
            tabSwitches: Number(meta.tabSwitches) || 0,
            focusLossCount: Number(meta.focusLossCount) || 0,
            approvalStatus: initialApprovalStatus,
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

  const ansVis = meta.answerVisibility || 'immediate';
  const scoreVis = meta.scoreVisibility || 'immediate';
  const released = Boolean(meta.resultsReleased);
  const allowRetake = meta.allowRetake !== false;
  const canStudentRevealKeyNow =
    ansVis !== 'never' &&
    (ansVis === 'instant' || released || (ansVis === 'immediate' && scoreVis === 'immediate' && !allowRetake));

  if (canStudentRevealKeyNow) {
    if (examSecretKeysCache.has(assignmentId)) {
      return mergeExamAnswerKey(questions, { keys: examSecretKeysCache.get(assignmentId) });
    }
    const { loadCustomTeacherExamAnswerKey } = await import('./exam-ingest.service.js');
    const keyDoc = await loadCustomTeacherExamAnswerKey(assignmentId);
    if (keyDoc) return mergeExamAnswerKey(questions, keyDoc);
  }

  // Fallback cho đề ngân hàng tĩnh (không áp dụng cho đề riêng texam_ đang khóa đáp án)
  if (!String(assignmentId).startsWith('texam_')) {
    const bankQuestions = await loadQuestionsByKeys(questions.map((q) => q.key || q.id));
    if (bankQuestions.length > 0) {
      return mergeExamAnswerKey(questions, { keys: buildExamAnswerKeyMap(bankQuestions) });
    }
  }
  return questions;
}

export async function submitAssignmentResult(assignmentId, fullResult, sessionDiagnosis) {
  const user = getState('user') || auth.currentUser;
  if (!assignmentId || !user?.uid) return null;

  const allSubs = readLocalCache(LOCAL_SUBMISSIONS_KEY, {});
  let prevSub = allSubs?.[assignmentId]?.[user.uid] || null;
  if (!prevSub && isOnline()) {
    try {
      const prevSnap = await withTimeout(
        getDoc(doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId, COLLECTIONS.SUBMISSIONS, user.uid)),
        4000,
        'Đọc lượt thi trước'
      );
      if (prevSnap.exists()) prevSub = prevSnap.data();
    } catch { /* ignore */ }
  }

  const now = Date.now();
  const isDeferred = Boolean(fullResult.deferredGrading);
  const currScore = Number(fullResult.score) || 0;
  const prevFirst = Number(prevSub?.firstScore);
  const prevScore = Number(prevSub?.score);
  const firstScore = Number.isFinite(prevFirst)
    ? prevFirst
    : (Number.isFinite(prevScore) ? prevScore : currScore);
  const bestScore = Math.max(
    Number.isFinite(Number(prevSub?.bestScore)) ? Number(prevSub.bestScore) : 0,
    Number.isFinite(prevScore) ? prevScore : 0,
    currScore
  );
  const prevHistory = Array.isArray(prevSub?.attemptHistory) ? prevSub.attemptHistory : [];
  const attemptHistory = isDeferred
    ? prevHistory
    : [
        ...prevHistory,
        {
          score: currScore,
          earnedPoints: Number(fullResult.earnedPoints) || 0,
          durationSec: Number(fullResult.durationSec) || 0,
          submittedAt: now,
        },
      ].slice(-10);

  const initialApprovalStatus = prevSub?.approvalStatus === 'approved'
    ? 'approved'
    : await resolveInitialApprovalStatus(assignmentId, fullResult);

  const submission = isDeferred
    ? {
        id: user.uid,
        assignmentId,
        studentUid: user.uid,
        studentEmail: user.email || '',
        studentName: user.displayName || (user.email ? user.email.split('@')[0] : 'Học sinh'),
        ...(fullResult.studentCode ? { studentCode: String(fullResult.studentCode).trim().toUpperCase() } : {}),
        ...(fullResult.classId ? { classId: String(fullResult.classId).trim() } : {}),
        ...(fullResult.className ? { className: String(fullResult.className).trim() } : {}),
        gradingStatus: 'submitted',
        rawAnswers: fullResult.answers || {},
        total: Number(fullResult.total) || 0,
        unanswered: Number(fullResult.unanswered) || 0,
        durationSec: Number(fullResult.durationSec) || 0,
        tabSwitches: Number(fullResult.tabSwitches) || 0,
        focusLossCount: Number(fullResult.focusLossCount) || 0,
        timePerQuestion: fullResult.timePerQuestion || {},
        approvalStatus: initialApprovalStatus,
        submittedAt: now,
      }
    : {
        id: user.uid,
        assignmentId,
        studentUid: user.uid,
        studentEmail: user.email || '',
        studentName: user.displayName || (user.email ? user.email.split('@')[0] : 'Học sinh'),
        ...(fullResult.studentCode ? { studentCode: String(fullResult.studentCode).trim().toUpperCase() } : {}),
        ...(fullResult.classId ? { classId: String(fullResult.classId).trim() } : {}),
        ...(fullResult.className ? { className: String(fullResult.className).trim() } : {}),
        gradingStatus: 'graded',
        rawAnswers: fullResult.answers || {},
        score: currScore,
        firstScore,
        bestScore,
        attemptHistory,
        earnedPoints: Number(fullResult.earnedPoints) || 0,
        total: Number(fullResult.total) || 0,
        correct: Number(fullResult.correct) || 0,
        wrong: Number(fullResult.wrong) || 0,
        unanswered: Number(fullResult.unanswered) || 0,
        durationSec: Number(fullResult.durationSec) || 0,
        tabSwitches: Number(fullResult.tabSwitches) || 0,
        focusLossCount: Number(fullResult.focusLossCount) || 0,
        wrongIds: Array.isArray(fullResult.wrongIds) ? fullResult.wrongIds : [],
        timePerQuestion: fullResult.timePerQuestion || {},
        aiHeadline: sessionDiagnosis?.headline || '',
        aiArchetypes: (sessionDiagnosis?.topArchetypes || []).map((a) => a.id),
        predictedScore10: (sessionDiagnosis?.predictedScore10 !== null
          && sessionDiagnosis?.predictedScore10 !== undefined
          && sessionDiagnosis?.predictedScore10 !== ''
          && typeof sessionDiagnosis?.predictedScore10 !== 'boolean'
          && Number.isFinite(Number(sessionDiagnosis.predictedScore10)))
          ? Number(sessionDiagnosis.predictedScore10)
          : currScore,
        approvalStatus: initialApprovalStatus, // 'pending' nếu đề tự do yêu cầu duyệt; ngược lại 'approved'
        submittedAt: now,
      };

  // Lưu local cache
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

  // Tự động chạy Bộ máy Hiệu chỉnh Thực nghiệm khi đề công khai đạt >= 15 bài nộp (cả Giáo viên chủ đề lẫn Admin; riêng ghi Kho chung chỉ chạy khi là Admin)
  let harvestSummary = null;
  const currentUser = getState('user') || auth.currentUser;
  const isAdminOrOwner = currentUser?.role === 'admin'
    || currentUser?.email === ADMIN_EMAIL
    || (currentUser?.uid && assignmentDoc?.teacherId === currentUser.uid);
  if (isAdminOrOwner && assignmentDoc?.allowSelectiveHarvest && submissions.length >= 15) {
    try {
      const { evaluateAndHarvestExamCandidates, MIN_EMPIRICAL_SAMPLE_SIZE } = await import('./question-harvester.service.js');
      if (submissions.length >= MIN_EMPIRICAL_SAMPLE_SIZE) {
        harvestSummary = await evaluateAndHarvestExamCandidates(assignmentId, submissions);
      }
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

/**
 * Chấm lại toàn bộ bảng điểm của 1 đề thi từ `rawAnswers` đã lưu (dùng khi giáo viên sửa đáp án 1 câu sau khi HS đã nộp).
 * @param {string} assignmentId
 * @param {Object|null} [assignmentDoc=null]
 */
export async function regradeAssignmentSubmissions(assignmentId, assignmentDoc = null) {
  if (!assignmentId) throw new Error('Thiếu mã đề cần chấm lại.');
  let exam = assignmentDoc;
  if (!exam) {
    const localExams = readLocalCache(LOCAL_ASSIGNMENTS_KEY, []);
    exam = localExams.find((e) => e.id === assignmentId) || null;
    if (!exam && isOnline()) {
      const snap = await withTimeout(getDoc(doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId)), TIMEOUT_MS, 'Tải thông tin đề');
      if (snap.exists()) exam = { ...snap.data(), id: snap.id };
    }
  }
  if (!exam) throw new Error('Không tìm thấy thông tin đề thi để chấm lại.');

  let questions = await loadQuestionsForAssignment(exam, { stripAnswersForExam: false });
  if (exam.isCustomTeacherExam || String(exam.id || '').startsWith('texam_')) {
    const { loadCustomTeacherExamAnswerKey } = await import('./exam-ingest.service.js');
    const keyDoc = await loadCustomTeacherExamAnswerKey(exam.customExamRef || exam.id);
    if (keyDoc) questions = mergeExamAnswerKey(questions, keyDoc);
  }
  if (!questions.length) throw new Error('Không tải được danh sách câu hỏi kèm đáp án để chấm lại.');

  const { submissions } = await fetchSubmissionsAndAnalyzeClass(assignmentId, exam);
  if (!submissions.length) return { updatedCount: 0, submissions: [] };

  const allSubsCache = readLocalCache(LOCAL_SUBMISSIONS_KEY, {});
  allSubsCache[assignmentId] = allSubsCache[assignmentId] || {};

  const updatedSubs = [];
  for (const sub of submissions) {
    const rawAnswers = sub.rawAnswers && typeof sub.rawAnswers === 'object' ? sub.rawAnswers : {};
    const graded = gradeQuiz(questions, rawAnswers, { subjectId: exam.subjectId });
    const historyCount = Array.isArray(sub.attemptHistory) ? sub.attemptHistory.length : 0;
    const nextFirstScore = historyCount <= 1 ? graded.score : (Number.isFinite(Number(sub.firstScore)) ? Number(sub.firstScore) : graded.score);
    const nextBestScore = Math.max(Number(sub.bestScore) || 0, graded.score);

    const nextSub = {
      ...sub,
      gradingStatus: 'graded',
      score: graded.score,
      firstScore: nextFirstScore,
      bestScore: historyCount <= 1 ? graded.score : nextBestScore,
      earnedPoints: graded.earnedPoints,
      total: graded.total,
      correct: graded.correct,
      wrong: graded.wrong,
      unanswered: graded.unanswered,
      wrongIds: graded.wrongIds,
    };
    allSubsCache[assignmentId][sub.id || sub.studentUid] = nextSub;
    updatedSubs.push(nextSub);
  }
  writeLocalCache(LOCAL_SUBMISSIONS_KEY, allSubsCache);

  if (isOnline()) {
    for (let i = 0; i < updatedSubs.length; i += 400) {
      const batch = writeBatch(db);
      updatedSubs.slice(i, i + 400).forEach((sub) => {
        const uid = sub.id || sub.studentUid;
        batch.set(
          doc(db, COLLECTIONS.ASSIGNMENTS, assignmentId, COLLECTIONS.SUBMISSIONS, uid),
          {
            gradingStatus: 'graded',
            score: sub.score,
            firstScore: sub.firstScore,
            bestScore: sub.bestScore,
            earnedPoints: sub.earnedPoints,
            total: sub.total,
            correct: sub.correct,
            wrong: sub.wrong,
            unanswered: sub.unanswered,
            wrongIds: sub.wrongIds,
            syncedAt: serverTimestamp(),
          },
          { merge: true }
        );
      });
      await withTimeout(batch.commit(), TIMEOUT_MS, 'Cập nhật bảng điểm chấm lại');
    }
  }

  return { updatedCount: updatedSubs.length, submissions: updatedSubs };
}

/* --------------------------------------------------------------------------
   4. SINH MÃ QR SVG NỘI BỘ (ISO/IEC 18004 BYTE MODE, ECC-L, 0 PHỤ THUỘC CDN)
   -------------------------------------------------------------------------- */

const QR_GF_EXP = new Uint8Array(512);
const QR_GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    QR_GF_EXP[i] = x;
    QR_GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) QR_GF_EXP[i] = QR_GF_EXP[i - 255];
})();

function qrGfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]];
}

function qrRsGenPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = QR_GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= qrGfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function qrRsEncode(data, ecCount) {
  const gen = qrRsGenPoly(ecCount);
  const res = new Uint8Array(data.length + ecCount);
  res.set(data);
  for (let i = 0; i < data.length; i += 1) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j += 1) {
        res[i + j] ^= qrGfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

// Bảng thông số ECC-L cho Version 1..6: [totalCodewords, ecPerBlock, numBlocks, alignCoords]
const QR_VER_SPEC = [
  null,
  [26, 7, 1, []],
  [44, 10, 1, [6, 18]],
  [70, 15, 1, [6, 22]],
  [100, 20, 1, [6, 26]],
  [134, 26, 1, [6, 30]],
  [172, 18, 2, [6, 34]],
];

function qrFormatBits(mask) {
  const data = (1 << 3) | mask; // ECC-L = 01
  let d = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if ((d >> i) & 1) d ^= 0x537 << (i - 10);
  }
  return ((data << 10) | d) ^ 0x5412;
}

/**
 * Sinh chuỗi SVG Mã QR chuẩn xác 100% nội bộ (không cần thư viện ngoài hay Internet).
 * Hỗ trợ URL/text tới ~134 byte (đủ cho link `https://onluyendevbythkc.click/?exam=849201`).
 * @param {string} text
 * @param {{size?: number, margin?: number, darkColor?: string, lightColor?: string}} [opts]
 * @returns {string}
 */
export function generateQrSvg(text, { size = 180, margin = 2, darkColor = '#111827', lightColor = '#ffffff' } = {}) {
  const bytes = new TextEncoder().encode(String(text || ''));
  let ver = 1;
  while (ver < QR_VER_SPEC.length) {
    const spec = QR_VER_SPEC[ver];
    const dataCap = spec[0] - spec[1] * spec[2];
    if (bytes.length + 2 <= dataCap) break;
    ver += 1;
  }
  if (ver >= QR_VER_SPEC.length) ver = QR_VER_SPEC.length - 1;

  const [totalCw, ecPerBlock, numBlocks, alignCoords] = QR_VER_SPEC[ver];
  const dataCw = totalCw - ecPerBlock * numBlocks;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = dataCw * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  for (let p = 0; bits.length < maxBits; p += 1) pushBits(padBytes[p % 2], 8);

  const dataBytes = new Uint8Array(dataCw);
  for (let i = 0; i < dataCw; i += 1) {
    let v = 0;
    for (let b = 0; b < 8; b += 1) v = (v << 1) | bits[i * 8 + b];
    dataBytes[i] = v;
  }

  const blockSize = Math.floor(dataCw / numBlocks);
  const extraBlocks = dataCw % numBlocks;
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let b = 0; b < numBlocks; b += 1) {
    const len = blockSize + (b >= numBlocks - extraBlocks ? 1 : 0);
    const blk = dataBytes.slice(offset, offset + len);
    offset += len;
    dataBlocks.push(blk);
    ecBlocks.push(qrRsEncode(blk, ecPerBlock));
  }

  const finalCw = [];
  const maxBlockLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxBlockLen; i += 1) {
    for (let b = 0; b < numBlocks; b += 1) if (i < dataBlocks[b].length) finalCw.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (let b = 0; b < numBlocks; b += 1) finalCw.push(ecBlocks[b][i]);
  }

  const n = ver * 4 + 17;
  const grid = Array.from({ length: n }, () => new Int8Array(n).fill(-1));
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

  const setFunc = (r, c, v) => {
    if (r >= 0 && r < n && c >= 0 && c < n) {
      grid[r][c] = v ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  const drawFinder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (onBorder || inCenter));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  for (let i = 8; i < n - 8; i += 1) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  if (alignCoords.length >= 2) {
    const ar = alignCoords[1];
    const ac = alignCoords[1];
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        const v = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
        setFunc(ar + dr, ac + dc, v);
      }
    }
  }

  setFunc(n - 8, 8, 1);
  for (let i = 0; i < 9; i += 1) {
    if (!isFunc[8][i]) setFunc(8, i, 0);
    if (!isFunc[i][8]) setFunc(i, 8, 0);
  }
  for (let i = 0; i < 8; i += 1) {
    if (!isFunc[8][n - 1 - i]) setFunc(8, n - 1 - i, 0);
    if (!isFunc[n - 1 - i][8]) setFunc(n - 1 - i, 8, 0);
  }

  const bitStream = [];
  for (const cw of finalCw) {
    for (let b = 7; b >= 0; b -= 1) bitStream.push((cw >> b) & 1);
  }
  let bitIdx = 0;
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let i = 0; i < n; i += 1) {
      const r = up ? n - 1 - i : i;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = col - dc;
        if (!isFunc[r][c]) {
          const bit = bitIdx < bitStream.length ? bitStream[bitIdx] : 0;
          bitIdx += 1;
          grid[r][c] = bit ^ ((r + c) % 2 === 0 ? 1 : 0);
        }
      }
    }
    up = !up;
  }

  const fmt = qrFormatBits(0);
  for (let i = 0; i < 15; i += 1) {
    const bit = (fmt >> i) & 1;
    if (i < 6) setFunc(i, 8, bit);
    else if (i < 8) setFunc(i + 1, 8, bit);
    else setFunc(n - 15 + i, 8, bit);

    if (i < 8) setFunc(8, n - 1 - i, bit);
    else if (i < 9) setFunc(8, 15 - i, bit);
    else setFunc(8, 14 - i, bit);
  }

  const totalSize = n + margin * 2;
  const rects = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (grid[r][c] === 1) {
        rects.push(`<rect x="${c + margin}" y="${r + margin}" width="1" height="1"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalSize} ${totalSize}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="Mã QR vào thi"><rect width="${totalSize}" height="${totalSize}" fill="${lightColor}"/><g fill="${darkColor}">${rects.join('')}</g></svg>`;
}
