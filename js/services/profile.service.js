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
 * Suy luận vai trò tài khoản:
 * - Admin (`thkcnpt@gmail.com`) luôn có quyền `admin` (kiêm giáo viên).
 * - Tài khoản có `role: 'teacher'` hoặc email chứa `gv` / `teacher` / `giaovien` mặc định là `teacher`.
 * - Còn lại là `student` (nhưng vẫn có thể bật chế độ Giáo viên trong Cài đặt/Topbar nếu muốn thử nghiệm KHKT).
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
  if (/^(gv|teacher|giaovien|thay|co)[._0-9@-]/i.test(cleanEmail)) {
    return 'teacher';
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
  try {
    const rawRole = localStorage.getItem(`${ROLE_CACHE_PREFIX}${uid}`);
    if (rawRole) {
      const parsed = JSON.parse(rawRole);
      cachedRole = parsed.role || null;
      cachedName = parsed.displayName || '';
    }
  } catch { /* ignore */ }

  const initialRole = resolveUserRole(user.email, cachedRole);
  patchState('user', {
    role: initialRole,
    viewRole: initialRole === 'admin' || initialRole === 'teacher' ? 'teacher' : 'student',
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

    if (snap.exists()) {
      const data = snap.data() || {};
      if (data.settings && !hasPendingLocal) {
        const remote = normalizeSettings(data.settings);
        setState('settings', remote);
        cacheSettings(uid, remote);
      }

      const role = resolveUserRole(user.email, data.role);
      const displayName = String(data.displayName || cachedName || user.displayName || (user.email ? user.email.split('@')[0] : 'Học sinh')).trim();
      const savedViewRole = data.viewRole === 'teacher' || data.viewRole === 'student'
        ? data.viewRole
        : (role === 'admin' || role === 'teacher' ? 'teacher' : 'student');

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
 * Chuyển đổi vai trò/chế độ hiển thị (Học sinh <-> Giáo viên) và đồng bộ lên hồ sơ.
 * @param {'student'|'teacher'} targetRole
 * @param {string} [customDisplayName]
 */
export async function switchUserRoleMode(targetRole, customDisplayName) {
  const user = getState('user');
  if (!user?.uid) return;
  const cleanViewRole = targetRole === 'teacher' ? 'teacher' : 'student';
  const nextRole = user.role === 'admin' ? 'admin' : cleanViewRole;
  const displayName = customDisplayName !== undefined ? String(customDisplayName).trim() : (user.displayName || '');

  patchState('user', {
    role: nextRole,
    viewRole: cleanViewRole,
    ...(displayName ? { displayName } : {}),
  });

  try {
    localStorage.setItem(
      `${ROLE_CACHE_PREFIX}${user.uid}`,
      JSON.stringify({ role: nextRole, displayName: displayName || user.displayName, viewRole: cleanViewRole })
    );
  } catch { /* ignore */ }

  if (isOnline()) {
    try {
      await withTimeout(
        setDoc(
          userDoc(user.uid),
          {
            role: nextRole,
            viewRole: cleanViewRole,
            ...(displayName ? { displayName } : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        WRITE_TIMEOUT_MS,
        'Lưu chế độ vai trò'
      );
    } catch (err) {
      console.warn('[profile] Không lưu được chế độ vai trò lên Firestore:', err);
    }
  }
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

  if (isOnline()) {
    try {
      await setDoc(
        userDoc(user.uid),
        {
          displayName: cleanName,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (err) {
      console.warn('[profile] Không lưu được displayName lên Firestore:', err);
    }
  }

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
