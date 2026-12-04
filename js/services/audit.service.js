/* ==========================================================================
   js/services/audit.service.js — Audit Log đăng nhập
   Ghi vào collection `login_logs`: timestamp, userAgent, ip (+ uid, email để truy vết).
   CHỈ gọi sau khi người dùng chủ động đăng nhập thành công qua form
   (không gọi khi Firebase tự khôi phục phiên lúc mở lại app).
   Dev by Thkc
   ========================================================================== */

import { db, COLLECTIONS, collection, addDoc, serverTimestamp } from '../core/firebase.js';
import { withTimeout } from './offline.service.js';
import { getSavedAiProxyUrl } from '../core/ai-config.js';

const IP_FALLBACK_API = 'https://api.ipify.org?format=json';

async function fetchIpFromUrl(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.ip === 'string' && data.ip ? data.ip : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Lấy IP public hiện tại: ưu tiên route `/ip` trên Cloudflare Worker (< 40ms, không bị AdBlock chặn),
 * tự động fallback sang `ipify.org` nếu cần. Không bao giờ throw — lỗi trả về 'unknown'.
 * @param {number} [timeoutMs=2500]
 * @returns {Promise<string>}
 */
export async function fetchPublicIp(timeoutMs = 1500) {
  const proxyBase = String(getSavedAiProxyUrl() || '').replace(/\/+$/, '');
  if (proxyBase) {
    const cfIp = await fetchIpFromUrl(`${proxyBase}/ip`, timeoutMs);
    if (cfIp && cfIp !== 'unknown') return cfIp;
  }
  const fallbackIp = await fetchIpFromUrl(IP_FALLBACK_API, timeoutMs);
  return fallbackIp || 'unknown';
}

/**
 * Ghi 1 bản ghi đăng nhập. Chạy nền, không chặn luồng đăng nhập.
 * @param {{uid: string, email: string|null}} user
 * @returns {Promise<boolean>} true nếu ghi thành công
 */
export async function logLogin(user) {
  if (!user?.uid) return false;

  try {
    const ip = await fetchPublicIp();
    const expireAt = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);
    await withTimeout(
      addDoc(collection(db, COLLECTIONS.LOGIN_LOGS), {
        timestamp: serverTimestamp(),                  // giờ máy chủ (tin cậy)
        clientTime: new Date().toISOString(),          // giờ thiết bị (tham khảo)
        userAgent: navigator.userAgent || 'unknown',
        ip,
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
