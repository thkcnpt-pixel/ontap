/* ==========================================================================
   js/services/profile.service.js — Hồ sơ & đồng bộ cài đặt (users/{uid})
   Thứ tự ưu tiên khi tải: cache localStorage (hiện ngay) -> Firestore (ghi đè nếu có).
   Nếu đang có thay đổi cài đặt chưa đồng bộ trong hàng đợi, bản local được ưu tiên.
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
  limit,
  getDocs,
  writeBatch,
  serverTimestamp,
} from '../core/firebase.js';

import {
  getState,
  setState,
  patchState,
  normalizeSettings,
  loadCachedSettings,
  cacheSettings,
  updateSettings,
  DEFAULT_SETTINGS,
} from '../core/state.js';

import {
  enqueue,
  getQueue,
  registerFlusher,
  withTimeout,
  isOnline,
} from './offline.service.js';

const READ_TIMEOUT_MS = 6000;
const WRITE_TIMEOUT_MS = 6000;
const ROLE_CACHE_PREFIX = 'thkc_role_';
const TEACHER_REQ_CACHE_PREFIX = 'thkc_teacher_req_';

/** @param {string} uid */
const userDoc = (uid) => doc(db, COLLECTIONS.USERS, uid);

/**
 * Ghi cài đặt lên Firestore (idempotent — dùng merge).
 * @param {Object} settings
 * @param {string} uid
 */
async function writeSettingsRemote(settings, uid) {
  await setDoc(
    userDoc(uid),
    { settings: normalizeSettings(settings), settingsUpdatedAt: serverTimestamp() },
    { merge: true }
  );
}

// Cho phép offline.service đẩy cài đặt khi có mạng lại
registerFlusher('settings', writeSettingsRemote);

/**
 * Suy luận vai trò tài khoản (3 tầng phân quyền chặt chẽ):
 * - Admin (`thkcnpt@gmail.com`) luôn có quyền `admin`.
 * - Giáo viên (`teacher`) CHỈ có hiệu lực khi được Admin duyệt và lưu `role: 'teacher'` trên Firestore.
 * - Mọi tài khoản mặc định là `student` (có thể gửi yêu cầu 1 chạm xin cấp quyền Giáo viên).
 * @param {string|null} email
 * @param {string|null} remoteRole
 * @returns {'admin'|'teacher'|'student'}
 */
export function resolveUserRole(email, remoteRole) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail === ADMIN_EMAIL) return 'admin';
  if (remoteRole === 'admin' || remoteRole === 'teacher' || remoteRole === 'student') {
    return remoteRole;
  }
  return 'student';
}

/**
 * Tải hồ sơ của user (settings + role + displayName + progressSummary + aiModel) chỉ với **1 lượt đọc Firestore duy nhất**.
 * Giúp hệ thống chịu tải 10.000 người dùng mà chỉ tốn 1 read/phiên thay vì 150 reads như kiến trúc cũ.
 * @param {{uid: string, email: string|null}} user
 * @returns {Promise<{settings: Object, role: string, displayName: string, progressSummary: Object|null, aiModel: Object|null}>}
 */
export async function loadUserProfile(user) {
  const uid = user?.uid;
  if (!uid) return { settings: getState('settings'), role: 'student', displayName: '', progressSummary: null, aiModel: null };

  // 1) Hiện ngay bản cache (mở app offline vẫn đúng cấu hình & vai trò)
  setState('settings', loadCachedSettings(uid) || { ...DEFAULT_SETTINGS });
  let cachedRole = null;
  let cachedName = '';
  let cachedViewRole = null;
  try {
    const rawRole = localStorage.getItem(`${ROLE_CACHE_PREFIX}${uid}`);
    if (rawRole) {
      const parsed = JSON.parse(rawRole);
      cachedRole = parsed.role || null;
      cachedName = parsed.displayName || '';
      cachedViewRole = parsed.viewRole === 'teacher' || parsed.viewRole === 'student' ? parsed.viewRole : null;
    }
  } catch { /* ignore */ }

  const initialRole = resolveUserRole(user.email, cachedRole);
  const initialViewRole = cachedViewRole || (initialRole === 'admin' || initialRole === 'teacher' ? 'teacher' : 'student');
  patchState('user', {
    role: initialRole,
    viewRole: initialViewRole,
    displayName: cachedName || String(user.displayName || '').trim() || (user.email ? user.email.split('@')[0] : 'Học sinh'),
  });

  if (!isOnline()) {
    return {
      settings: getState('settings'),
      role: initialRole,
      displayName: getState('user')?.displayName || '',
      progressSummary: null,
      aiModel: null,
    };
  }

  // 2) Lấy bản trên mây (1 Document Read duy nhất cho cả Settings + ProgressSummary + AI Model + Role)
  let remoteProgressSummary = null;
  let remoteAiModel = null;

  try {
    const snap = await withTimeout(getDoc(userDoc(uid)), READ_TIMEOUT_MS, 'Tải hồ sơ');
    const hasPendingLocal = getQueue(uid, 'settings').length > 0;
    const hasPendingProfilePatch = getQueue(uid, 'profile_patch').length > 0;

    if (snap.exists()) {
      const data = snap.data() || {};
      if (data.settings && !hasPendingLocal) {
        const remote = normalizeSettings(data.settings);
        setState('settings', remote);
        cacheSettings(uid, remote);
      }

      const role = resolveUserRole(user.email, data.role);
      const displayName = hasPendingProfilePatch && cachedName
        ? cachedName
        : String(data.displayName || cachedName || user.displayName || (user.email ? user.email.split('@')[0] : 'Học sinh')).trim();
      const remoteViewRole = data.viewRole === 'teacher' || data.viewRole === 'student'
        ? data.viewRole
        : (role === 'admin' || role === 'teacher' ? 'teacher' : 'student');
      const savedViewRole = hasPendingProfilePatch && cachedViewRole ? cachedViewRole : remoteViewRole;

      patchState('user', { role, displayName, viewRole: savedViewRole });
      try {
        localStorage.setItem(`${ROLE_CACHE_PREFIX}${uid}`, JSON.stringify({ role, displayName, viewRole: savedViewRole }));
      } catch { /* ignore */ }

      if (data.progressSummary && typeof data.progressSummary === 'object') {
        remoteProgressSummary = data.progressSummary;
      }
      if (data.aiModel && typeof data.aiModel === 'object') {
        remoteAiModel = data.aiModel;
      }
    } else {
      // Lần đầu đăng nhập: khởi tạo document hồ sơ
      const defaultRole = resolveUserRole(user.email, null);
      const defaultName = String(user.displayName || '').trim() || (user.email ? user.email.split('@')[0] : 'Học sinh');
      await withTimeout(
        setDoc(
          userDoc(uid),
          {
            email: user.email || null,
            role: defaultRole,
            displayName: defaultName,
            settings: normalizeSettings(getState('settings')),
            createdAt: serverTimestamp(),
          },
          { merge: true }
        ),
        WRITE_TIMEOUT_MS,
        'Khởi tạo hồ sơ'
      );
    }
  } catch (err) {
    console.warn('[profile] Không tải được hồ sơ, dùng cài đặt cục bộ:', err);
  }

  return {
    settings: getState('settings'),
    role: getState('user')?.role || 'student',
    displayName: getState('user')?.displayName || '',
    progressSummary: remoteProgressSummary,
    aiModel: remoteAiModel,
  };
}

/**
 * Chuyển đổi không gian hiển thị (Học sinh <-> Giáo viên).
 * Chỉ tài khoản có `role === 'teacher' | 'admin'` mới được chuyển sang Không gian Giáo viên.
 * Tuyệt đối KHÔNG tự nâng cấp `role` từ phía client.
 * @param {'student'|'teacher'} targetView
 * @param {string} [customDisplayName]
 */
async function writeProfilePatchRemote(patch, uid) {
  if (!uid || !patch) return;
  await setDoc(userDoc(uid), { ...patch, updatedAt: serverTimestamp() }, { merge: true });
}

registerFlusher('profile_patch', writeProfilePatchRemote);

export async function switchUserRoleMode(targetView, customDisplayName) {
  const user = getState('user');
  if (!user?.uid) return;
  const canUseTeacherSpace = user.role === 'teacher' || user.role === 'admin';
  if (targetView === 'teacher' && !canUseTeacherSpace) {
    throw new Error('Tài khoản của bạn chưa có quyền Giáo viên. Hãy gửi yêu cầu để Admin duyệt.');
  }

  const cleanViewRole = targetView === 'teacher' && canUseTeacherSpace ? 'teacher' : 'student';
  const displayName = customDisplayName !== undefined ? String(customDisplayName).trim() : (user.displayName || '');

  patchState('user', {
    viewRole: cleanViewRole,
    ...(displayName ? { displayName } : {}),
  });

  try {
    localStorage.setItem(
      `${ROLE_CACHE_PREFIX}${user.uid}`,
      JSON.stringify({ role: user.role, displayName: displayName || user.displayName, viewRole: cleanViewRole })
    );
  } catch { /* ignore */ }

  const patch = {
    viewRole: cleanViewRole,
    ...(displayName ? { displayName } : {}),
  };

  if (isOnline()) {
    try {
      await withTimeout(writeProfilePatchRemote(patch, user.uid), WRITE_TIMEOUT_MS, 'Lưu chế độ hiển thị');
      return;
    } catch (err) {
      console.warn('[profile] Không lưu được viewRole lên Firestore, xếp hàng đợi:', err);
    }
  }
  enqueue({ type: 'profile_patch', uid: user.uid, payload: patch, dedupeKey: `profile_view:${user.uid}` });
}

/**
 * Lưu tên hiển thị cá nhân (cập nhật state + localStorage + Firestore users/{uid}).
 * @param {string} rawName
 * @returns {Promise<string>}
 */
export async function saveDisplayName(rawName) {
  const user = getState('user');
  if (!user?.uid) throw new Error('Vui lòng đăng nhập để đặt tên.');
  const cleanName = String(rawName || '').trim().slice(0, 60);
  if (!cleanName) throw new Error('Vui lòng nhập tên hiển thị.');

  patchState('user', { displayName: cleanName });

  try {
    localStorage.setItem(
      `${ROLE_CACHE_PREFIX}${user.uid}`,
      JSON.stringify({
        role: user.role || 'student',
        displayName: cleanName,
        viewRole: user.viewRole || 'student',
      })
    );
  } catch { /* ignore */ }

  const patch = { displayName: cleanName };
  if (isOnline()) {
    try {
      await withTimeout(writeProfilePatchRemote(patch, user.uid), WRITE_TIMEOUT_MS, 'Lưu tên hiển thị');
      return cleanName;
    } catch (err) {
      console.warn('[profile] Không lưu được displayName lên Firestore, xếp hàng đợi:', err);
    }
  }
  enqueue({ type: 'profile_patch', uid: user.uid, payload: patch, dedupeKey: `profile_name:${user.uid}` });

  return cleanName;
}

/**
 * Lưu cài đặt: cập nhật state + cache ngay, sau đó đẩy lên Firestore.
 * Mất mạng/lỗi -> xếp hàng đợi, tự đồng bộ khi online.
 * @param {Partial<typeof DEFAULT_SETTINGS>} partial
 * @returns {Promise<{status: 'synced'|'queued'|'local', settings: Object}>}
 */
export async function saveSettings(partial) {
  const settings = updateSettings(partial);
  const uid = auth.currentUser?.uid;
  if (!uid) return { status: 'local', settings };

  const queueIt = () => {
    enqueue({ type: 'settings', uid, payload: settings, dedupeKey: `settings:${uid}` });
    return { status: 'queued', settings };
  };

  if (!isOnline()) return queueIt();

  try {
    await withTimeout(writeSettingsRemote(settings, uid), WRITE_TIMEOUT_MS, 'Lưu cài đặt');
    return { status: 'synced', settings };
  } catch (err) {
    console.warn('[profile] Lưu cài đặt lên mây thất bại, xếp hàng đợi:', err);
    return queueIt();
  }
}

/**
 * Cập nhật thời điểm đăng nhập gần nhất (chạy nền, bỏ qua lỗi).
 * @param {{uid: string, email: string|null}} user
 */
export function touchLastLogin(user) {
  if (!user?.uid || !isOnline()) return;
  setDoc(
    userDoc(user.uid),
    { email: user.email || null, lastLoginAt: serverTimestamp() },
    { merge: true }
  ).catch((err) => console.warn('[profile] touchLastLogin lỗi:', err));
}

/* ==========================================================================
   PHÂN QUYỀN 3 TẦNG: XIN CẤP QUYỀN GIÁO VIÊN (1 CHẠM) & ADMIN DUYỆT
   ========================================================================== */

const teacherReqDoc = (uid) => doc(db, COLLECTIONS.TEACHER_REQUESTS, uid);

/** Đọc trạng thái đơn xin quyền GV từ cache cục bộ (0 lượt đọc mạng). */
export function getCachedTeacherRequestStatus(uid) {
  if (!uid) return null;
  try {
    const raw = localStorage.getItem(`${TEACHER_REQ_CACHE_PREFIX}${uid}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveCachedTeacherRequest(uid, data) {
  if (!uid) return;
  try {
    if (data) {
      localStorage.setItem(`${TEACHER_REQ_CACHE_PREFIX}${uid}`, JSON.stringify(data));
    } else {
      localStorage.removeItem(`${TEACHER_REQ_CACHE_PREFIX}${uid}`);
    }
  } catch { /* ignore */ }
}

/**
 * Kiểm tra trạng thái đơn xin cấp quyền Giáo viên của chính người dùng hiện tại (1 `getDoc`).
 * @returns {Promise<{uid: string, status: string, rejectReason?: string|null}|null>}
 */
export async function fetchMyTeacherRequest() {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) return null;
  if (!isOnline()) return getCachedTeacherRequestStatus(user.uid);

  try {
    const snap = await withTimeout(getDoc(teacherReqDoc(user.uid)), READ_TIMEOUT_MS, 'Kiểm tra yêu cầu quyền GV');
    if (!snap.exists()) {
      saveCachedTeacherRequest(user.uid, null);
      return null;
    }
    const data = { id: snap.id, ...snap.data() };
    saveCachedTeacherRequest(user.uid, {
      status: data.status || 'pending',
      rejectReason: data.rejectReason || null,
      updatedAt: Date.now(),
    });
    return data;
  } catch (err) {
    console.warn('[profile] Không đọc được teacher_requests:', err);
    return getCachedTeacherRequestStatus(user.uid);
  }
}

/**
 * Gửi yêu cầu 1 chạm xin cấp quyền Giáo viên (không cần nhập thêm trường phụ).
 * @returns {Promise<Object>}
 */
export async function submitTeacherRequest() {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập trước khi gửi yêu cầu.');
  if (user.role === 'teacher' || user.role === 'admin') {
    throw new Error('Tài khoản của bạn đã có quyền Giáo viên.');
  }
  if (!isOnline()) {
    throw new Error('Cần kết nối Internet để gửi yêu cầu xin quyền Giáo viên.');
  }

  const existingReq = await fetchMyTeacherRequest();
  if (existingReq?.status === 'pending') {
    throw new Error('Đơn xin quyền Giáo viên của bạn đang chờ Admin phê duyệt.');
  }

  const reqPayload = {
    uid: user.uid,
    email: user.email || null,
    displayName: String(user.displayName || (user.email ? user.email.split('@')[0] : 'Người dùng')).slice(0, 100),
    status: 'pending',
    rejectReason: null,
    reviewedBy: null,
    createdAt: Date.now(),
    reviewedAt: null,
    updatedAt: serverTimestamp(),
  };

  await withTimeout(setDoc(teacherReqDoc(user.uid), reqPayload), WRITE_TIMEOUT_MS, 'Gửi yêu cầu quyền Giáo viên');
  saveCachedTeacherRequest(user.uid, { status: 'pending', rejectReason: null, updatedAt: Date.now() });
  return reqPayload;
}

/**
 * Hủy yêu cầu xin cấp quyền Giáo viên đang chờ duyệt.
 */
export async function cancelMyTeacherRequest() {
  const user = getState('user') || auth.currentUser;
  if (!user?.uid) throw new Error('Vui lòng đăng nhập.');
  if (!isOnline()) throw new Error('Cần kết nối Internet để hủy yêu cầu.');

  await withTimeout(deleteDoc(teacherReqDoc(user.uid)), WRITE_TIMEOUT_MS, 'Hủy yêu cầu quyền Giáo viên');
  saveCachedTeacherRequest(user.uid, null);
}

function isAdminUser(user) {
  if (!user?.uid) return false;
  const cleanEmail = String(user.email || '').trim().toLowerCase();
  return user.role === 'admin' || cleanEmail === ADMIN_EMAIL;
}

/**
 * Admin: Tải toàn bộ danh sách yêu cầu cấp quyền Giáo viên (ưu tiên `pending` lên đầu).
 * @returns {Promise<Array<Object>>}
 */
export async function fetchAllTeacherRequestsForAdmin() {
  const user = getState('user') || auth.currentUser;
  if (!isAdminUser(user)) return [];
  if (!isOnline()) {
    throw new Error('Đang ngoại tuyến. Cần kết nối Internet để tải danh sách yêu cầu Giáo viên.');
  }

  try {
    const snap = await withTimeout(
      getDocs(query(collection(db, COLLECTIONS.TEACHER_REQUESTS), limit(100))),
      READ_TIMEOUT_MS,
      'Tải danh sách xin quyền GV'
    );
    const rank = { pending: 0, approved: 1, rejected: 2, revoked: 3 };
    const list = [];
    snap.forEach((d) => list.push({ id: d.id, ...d.data() }));
    return list.sort((a, b) => {
      const rDiff = (rank[a.status] ?? 9) - (rank[b.status] ?? 9);
      if (rDiff !== 0) return rDiff;
      return (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
    });
  } catch (err) {
    console.warn('[profile] Lỗi tải danh sách teacher_requests:', err);
    if (err?.code === 'permission-denied') {
      if (auth.currentUser && auth.currentUser.emailVerified === false) {
        throw new Error(
          'Firestore từ chối quyền đọc vì email Admin chưa được xác minh (email_verified = false). Hãy đăng xuất và đăng nhập lại bằng nút Google (thkcnpt@gmail.com).'
        );
      }
      throw new Error(
        'Firestore từ chối quyền đọc danh sách yêu cầu (permission-denied). Hãy kiểm tra tài khoản Admin và firestore.rules đã deploy.'
      );
    }
    throw err;
  }
}

/**
 * Admin: Chấp nhận yêu cầu & cấp quyền `teacher` nguyên tử bằng `writeBatch`.
 * @param {string} targetUid
 */
export async function approveTeacherRequest(targetUid) {
  const admin = getState('user') || auth.currentUser;
  if (!isAdminUser(admin)) {
    throw new Error('Chỉ Quản trị viên (Admin) mới có quyền duyệt tài khoản Giáo viên.');
  }
  const cleanUid = String(targetUid || '').trim();
  if (!cleanUid) throw new Error('Thiếu UID tài khoản cần duyệt.');

  const batch = writeBatch(db);
  batch.set(
    userDoc(cleanUid),
    {
      role: 'teacher',
      viewRole: 'teacher',
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.update(teacherReqDoc(cleanUid), {
    status: 'approved',
    rejectReason: null,
    reviewedBy: admin.email || ADMIN_EMAIL,
    reviewedAt: Date.now(),
    updatedAt: serverTimestamp(),
  });
  await withTimeout(batch.commit(), WRITE_TIMEOUT_MS, 'Duyệt quyền Giáo viên');
}

/**
 * Admin: Từ chối yêu cầu cấp quyền Giáo viên.
 * @param {string} targetUid
 * @param {string} [reason='']
 */
export async function rejectTeacherRequest(targetUid, reason = '') {
  const admin = getState('user') || auth.currentUser;
  if (!isAdminUser(admin)) {
    throw new Error('Chỉ Quản trị viên (Admin) mới có quyền từ chối.');
  }
  const cleanUid = String(targetUid || '').trim();
  if (!cleanUid) throw new Error('Thiếu UID tài khoản.');

  await withTimeout(
    updateDoc(teacherReqDoc(cleanUid), {
      status: 'rejected',
      rejectReason: String(reason || '').trim().slice(0, 300) || null,
      reviewedBy: admin.email || ADMIN_EMAIL,
      reviewedAt: Date.now(),
      updatedAt: serverTimestamp(),
    }),
    WRITE_TIMEOUT_MS,
    'Từ chối yêu cầu quyền Giáo viên'
  );
}

/**
 * Admin: Thu hồi quyền Giáo viên (`teacher` -> `student`) nguyên tử bằng `writeBatch`.
 * @param {string} targetUid
 */
export async function revokeTeacherRole(targetUid) {
  const admin = getState('user') || auth.currentUser;
  if (!isAdminUser(admin)) {
    throw new Error('Chỉ Quản trị viên (Admin) mới có quyền thu hồi.');
  }
  const cleanUid = String(targetUid || '').trim();
  if (!cleanUid) throw new Error('Thiếu UID tài khoản.');

  const batch = writeBatch(db);
  batch.set(
    userDoc(cleanUid),
    {
      role: 'student',
      viewRole: 'student',
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
  batch.set(teacherReqDoc(cleanUid), {
    uid: cleanUid,
    status: 'revoked',
    reviewedBy: admin.email || ADMIN_EMAIL,
    reviewedAt: Date.now(),
    updatedAt: serverTimestamp(),
  }, { merge: true });
  await withTimeout(batch.commit(), WRITE_TIMEOUT_MS, 'Thu hồi quyền Giáo viên');
}
