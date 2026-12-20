/* ==========================================================================
   js/services/auth.service.js — Đăng nhập Google & Email/Mật khẩu (Admin cấp)
   Hỗ trợ song song:
   1. Đăng nhập nhanh bằng tài khoản Google (`prompt: 'select_account'`).
   2. Đăng nhập bằng Email/Mật khẩu do Admin cấp trong Firebase Console.
   Dev by Thkc
   ========================================================================== */

import {
  auth,
  authReady,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged,
} from '../core/firebase.js';

/** Bảng dịch mã lỗi Firebase Auth sang tiếng Việt. */
const AUTH_ERRORS = {
  'auth/invalid-email': 'Email không hợp lệ.',
  'auth/missing-password': 'Vui lòng nhập mật khẩu.',
  'auth/user-not-found': 'Email hoặc mật khẩu không đúng.',
  'auth/wrong-password': 'Email hoặc mật khẩu không đúng.',
  'auth/invalid-credential': 'Email hoặc mật khẩu không đúng.',
  'auth/invalid-login-credentials': 'Email hoặc mật khẩu không đúng.',
  'auth/popup-closed-by-user': 'Bạn đã đóng cửa sổ đăng nhập Google trước khi hoàn tất.',
  'auth/cancelled-popup-request': 'Yêu cầu đăng nhập trước đó đã bị hủy. Vui lòng thử lại.',
  'auth/popup-blocked': 'Trình duyệt đang chặn cửa sổ bật lên. Đang chuyển sang đăng nhập toàn trang...',
  'auth/unauthorized-domain': 'Tên miền hiện tại chưa được cấp phép đăng nhập Google trong Firebase Console.',
  'auth/operation-not-allowed': 'Phương thức đăng nhập này chưa được bật trong Firebase Console.',
  'auth/user-disabled': 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.',
  'auth/account-exists-with-different-credential': 'Email này đã liên kết với phương thức đăng nhập khác.',
  'auth/too-many-requests': 'Bạn thử sai quá nhiều lần. Vui lòng đợi vài phút rồi thử lại.',
  'auth/network-request-failed': 'Không có kết nối mạng. Lần đăng nhập đầu tiên cần Internet.',
  'auth/email-already-in-use': 'Email này đã được đăng ký tài khoản.',
  'auth/weak-password': 'Mật khẩu quá yếu (cần ít nhất 6 ký tự).',
  'auth/internal-error': 'Lỗi hệ thống. Vui lòng thử lại.',
};

/**
 * Chuyển lỗi Firebase thành thông báo thân thiện.
 * @param {any} err
 * @returns {string}
 */
export function getAuthErrorMessage(err) {
  return AUTH_ERRORS[err?.code] || 'Đăng nhập thất bại. Vui lòng thử lại.';
}

/**
 * Đăng nhập bằng Email/Mật khẩu do Admin cấp.
 * @param {string} email
 * @param {string} password
 * @returns {Promise<import('https://www.gstatic.com/firebasejs/9.23.0/firebase-auth.js').User>}
 */
export async function login(email, password) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPass = String(password || '');

  if (!cleanEmail || !cleanPass) {
    const err = new Error('Vui lòng nhập đầy đủ email và mật khẩu.');
    err.code = 'app/missing-fields';
    throw err;
  }

  await authReady;

  try {
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, cleanPass);
    return cred.user;
  } catch (err) {
    const friendly = new Error(getAuthErrorMessage(err));
    friendly.code = err?.code;
    throw friendly;
  }
}

/** Tự đăng ký tài khoản mới bằng Email & Mật khẩu. */
export async function registerWithEmail(email, password) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPass = String(password || '');
  if (!cleanEmail || !cleanPass) {
    const err = new Error('Vui lòng nhập đầy đủ email và mật khẩu.');
    err.code = 'app/missing-fields';
    throw err;
  }
  await authReady;
  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, cleanPass);
    return cred.user;
  } catch (err) {
    const friendly = new Error(getAuthErrorMessage(err));
    friendly.code = err?.code;
    throw friendly;
  }
}

/** Gửi email đặt lại mật khẩu. */
export async function resetPassword(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) {
    const err = new Error('Vui lòng nhập email để nhận liên kết đặt lại mật khẩu.');
    err.code = 'auth/invalid-email';
    throw err;
  }
  await authReady;
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (err) {
    const friendly = new Error(getAuthErrorMessage(err));
    friendly.code = err?.code;
    throw friendly;
  }
}

/**
 * Tạo GoogleAuthProvider luôn mở hộp thoại chọn / nhập tài khoản.
 * @returns {GoogleAuthProvider}
 */
function createGoogleProvider() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

/**
 * Đăng nhập bằng tài khoản Google (ưu tiên Popup, tự fallback sang Redirect nếu trình duyệt chặn popup).
 * @returns {Promise<import('https://www.gstatic.com/firebasejs/9.23.0/firebase-auth.js').User | null>}
 */
export async function loginWithGoogle() {
  await authReady;
  const provider = createGoogleProvider();

  try {
    const cred = await signInWithPopup(auth, provider);
    return cred.user;
  } catch (err) {
    if (
      err?.code === 'auth/popup-blocked' ||
      err?.code === 'auth/operation-not-supported-in-this-environment'
    ) {
      try { sessionStorage.setItem('thkc_redirect_login', '1'); } catch { /* ignore */ }
      await signInWithRedirect(auth, provider);
      return null;
    }
    const friendly = new Error(getAuthErrorMessage(err));
    friendly.code = err?.code;
    throw friendly;
  }
}

/**
 * Hoàn tất kết quả đăng nhập nếu trình duyệt vừa quay lại từ luồng Redirect (mobile / popup bị chặn).
 * @returns {Promise<import('https://www.gstatic.com/firebasejs/9.23.0/firebase-auth.js').User | null>}
 */
export async function completeRedirectLogin() {
  await authReady;
  try {
    const cred = await getRedirectResult(auth);
    return cred?.user || null;
  } catch (err) {
    console.warn('[auth] Lỗi nhận kết quả redirect Google:', err);
    return null;
  }
}

/** Đăng xuất. */
export async function logout() {
  await signOut(auth);
  try {
    await navigator.credentials?.preventSilentAccess?.();
  } catch { /* ignore */ }
}

/**
 * Lắng nghe trạng thái đăng nhập (bao gồm khôi phục phiên khi mở lại app).
 * @param {(user: any|null) => void} callback
 * @returns {() => void} Hàm hủy lắng nghe
 */
export function watchAuth(callback) {
  return onAuthStateChanged(auth, callback);
}

/** @returns {any|null} User hiện tại (đồng bộ) */
export function getCurrentUser() {
  return auth.currentUser;
}
