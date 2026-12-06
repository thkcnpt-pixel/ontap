/* ==========================================================================
   js/services/audit.service.js — Audit Log đăng nhập
   Ghi vào collection `login_logs`: timestamp, userAgent, ip (+ uid, email để truy vết).
   CHỈ gọi sau khi người dùng chủ động đăng nhập thành công qua form
   (không gọi khi Firebase tự khôi phục phiên lúc mở lại app).
   Dev by Thkc
   ========================================================================== */

import { db, COLLECTIONS, collection, addDoc, serverTimestamp } from '../core/firebase.js';
import { withTimeout } from './offline.service.js';

/**
 * Bảo vệ quyền riêng tư học sinh vị thành niên: không thu thập địa chỉ IP cá nhân.
 * @returns {Promise<string>}
 */
export async function fetchPublicIp() {
  return 'redacted';
}

/**
 * Ghi 1 bản ghi đăng nhập. Chạy nền, không chặn luồng đăng nhập.
 * @param {{uid: string, email: string|null}} user
 * @returns {Promise<boolean>} true nếu ghi thành công
 */
export async function logLogin(user) {
  if (!user?.uid) return false;

  try {
    const expireAt = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);
    await withTimeout(
      addDoc(collection(db, COLLECTIONS.LOGIN_LOGS), {
        timestamp: serverTimestamp(),                  // giờ máy chủ (tin cậy)
        clientTime: new Date().toISOString(),          // giờ thiết bị (tham khảo)
        userAgent: navigator.userAgent || 'unknown',
        ip: 'redacted',
        uid: user.uid,
        email: user.email || null,
        expireAt,
      }),
      8000,
      'Ghi audit log'
    );
    return true;
  } catch (err) {
    console.warn('[audit] Ghi login_logs thất bại:', err);
    return false;
  }
}
