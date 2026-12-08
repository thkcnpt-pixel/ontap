/* ==========================================================================
   js/core/ai-config.js — Cấu hình & Giao tiếp AI Tập trung (Single Source of Truth)
   - Tách riêng khỏi `knowledge-graph.service.js` (56 KB) để `audit.service.js`,
     `ai-diagnostic.service.js`, `exam-ingest.service.js` dùng chung mà không
     kéo tải đồ thị tri thức lúc khởi động trang.
   - Hỗ trợ Cloudflare Worker Proxy (ưu tiên, có Edge + KV Cache) hoặc Direct Key.
   Dev by Thkc
   ========================================================================== */

import { auth } from './firebase.js';

export const DEFAULT_AI_PROXY_URL = 'https://thkc-gemini-proxy.thkc-ontap.workers.dev';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';

const PROXY_URL_STORAGE = 'thkc_ai_proxy_url';
const GEMINI_KEY_STORAGE = 'thkc_gemini_api_key';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let lastAiDiagnostic = {
  ok: true,
  status: 200,
  code: null,
  message: '',
  retryAfterSec: 0,
  at: 0,
};

/**
 * Lấy thông tin chẩn đoán lần gọi AI gần nhất (hỗ trợ UI báo rõ lỗi 429 / 413 / 401 / timeout).
 */
export function getLastAiCallDiagnostic() {
  return { ...lastAiDiagnostic };
}

export function getSavedAiProxyUrl() {
  try {
    return localStorage.getItem(PROXY_URL_STORAGE) || DEFAULT_AI_PROXY_URL;
  } catch {
    return DEFAULT_AI_PROXY_URL;
  }
}

export function saveAiProxyUrl(url) {
  try {
    const clean = String(url || '').trim();
    if (clean) localStorage.setItem(PROXY_URL_STORAGE, clean);
    else localStorage.removeItem(PROXY_URL_STORAGE);
  } catch { /* ignore */ }
}

export function getSavedGeminiKey() {
  try {
    return localStorage.getItem(GEMINI_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveGeminiKey(apiKey) {
  try {
    const clean = String(apiKey || '').trim();
    if (clean) localStorage.setItem(GEMINI_KEY_STORAGE, clean);
    else localStorage.removeItem(GEMINI_KEY_STORAGE);
  } catch { /* ignore */ }
}

/**
 * Kiểm tra sức khỏe cụm AI 2-Key trên Cloudflare Worker (`GET /health`, 0 tốn quota, 0 lộ bí mật).
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<{reachable: boolean, status?: number, latencyMs: number, colo?: string, data?: Object, error?: string}>}
 */
export async function fetchWorkerHealth({ timeoutMs = 6000 } = {}) {
  const baseUrl = String(getSavedAiProxyUrl() || DEFAULT_AI_PROXY_URL).trim().replace(/\/+$/, '');
  if (!baseUrl) {
    return { reachable: false, latencyMs: 0, error: 'Chưa cấu hình URL Cloudflare Worker.' };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { reachable: false, latencyMs: 0, error: 'Thiết bị đang ngoại tuyến (Offline).' };
  }

  const startedAt = Date.now();
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: 'GET',
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    const latencyMs = Date.now() - startedAt;
    const colo = res.headers?.get?.('X-AI-Colo') || '';
    if (!res.ok) {
      return {
        reachable: false,
        status: res.status,
        latencyMs,
        colo,
        error: `Worker trả về HTTP ${res.status}`,
      };
    }
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object') {
      return { reachable: false, status: res.status, latencyMs, colo, error: 'Phản hồi /health không phải JSON hợp lệ.' };
    }
    return { reachable: true, status: res.status, latencyMs, colo, data };
  } catch (err) {
    return {
      reachable: false,
      latencyMs: Date.now() - startedAt,
      error: err?.name === 'AbortError' ? 'Quá thời gian chờ (timeout).' : (err?.message || 'Lỗi mạng.'),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Gọi Gemini (qua Cloudflare Worker Proxy hoặc 1 Direct Key duy nhất) kèm Simple Retry khi gặp 429/503.
 * @param {'explain-question'|'analyze-progress'|'parse-exam'|'evaluate-rubric'|'general'} action
 * @param {Object} geminiPayload
 * @param {string} [cacheKey='']
 * @param {{preferredModel?: string}} [opts={}]
 * @returns {Promise<string|null>}
 */
export async function invokeGeminiSingleKeyWithRetry(action, geminiPayload, cacheKey = '', opts = {}) {
  let rawSavedProxy = '';
  try { rawSavedProxy = String(localStorage.getItem(PROXY_URL_STORAGE) || '').trim(); } catch { /* ignore */ }
  const proxyUrl = getSavedAiProxyUrl();
  const apiKey = getSavedGeminiKey();
  if (!proxyUrl && !apiKey) return null;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;

  // Nếu người dùng đã nhập Gemini API Key cá nhân (và không tự cấu hình proxy riêng), gọi trực tiếp Gemini API
  const preferDirect = Boolean(apiKey) && (!rawSavedProxy || rawSavedProxy === DEFAULT_AI_PROXY_URL);
  const useProxy = Boolean(proxyUrl) && !preferDirect;

  const initialModel = (opts && typeof opts.preferredModel === 'string' && opts.preferredModel.trim())
    ? opts.preferredModel.trim()
    : DEFAULT_GEMINI_MODEL;

  const callEndpoint = async (useProxyFlag, modelName = initialModel) => {
    let idToken = '';
    if (useProxyFlag) {
      try {
        idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      } catch {
        idToken = '';
      }
      if (!idToken) return null;
    }

    const endpoint = useProxyFlag
      ? proxyUrl
      : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;

    const headers = useProxyFlag
      ? { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` }
      : { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey };

    const bodyStr = JSON.stringify(
      useProxyFlag
        ? { action, cacheKey, model: modelName, payload: geminiPayload }
        : geminiPayload
    );

    const timeoutMs = action === 'parse-exam'
      ? 45000
      : (action === 'evaluate-rubric' ? 35000 : 20000);
    // Khi đi qua Worker, Worker đã tự retry nên Client không retry lặp tránh bão request
    const delays = useProxyFlag ? [] : [1500];

    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: bodyStr,
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.ok) {
          const data = await res.json();
          const parts = Array.isArray(data?.candidates?.[0]?.content?.parts) ? data.candidates[0].content.parts : [];
          const text = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
          lastAiDiagnostic = { ok: true, status: res.status, code: null, message: '', retryAfterSec: 0, at: Date.now() };
          return text || null;
        }

        const retryAfterSec = Math.max(0, Number(res.headers?.get?.('Retry-After')) || 0);
        let serverErrorMsg = '';
        try {
          const errBody = await res.json();
          serverErrorMsg = String(errBody?.error?.message || errBody?.error || '').trim();
        } catch { /* ignore non-JSON error body */ }

        const diagCode = res.status === 429
          ? 'RATE_LIMITED'
          : res.status === 413
            ? 'PAYLOAD_TOO_LARGE'
            : res.status === 401 || res.status === 403
              ? 'UNAUTHORIZED'
              : 'HTTP_ERROR';
        lastAiDiagnostic = {
          ok: false,
          status: res.status,
          code: diagCode,
          message: serverErrorMsg,
          retryAfterSec,
          at: Date.now(),
        };

        if (!useProxyFlag && (res.status === 404 || res.status === 503) && modelName === DEFAULT_GEMINI_MODEL) {
          return callEndpoint(false, FALLBACK_GEMINI_MODEL);
        }

        if ((res.status === 429 || res.status === 503) && attempt < delays.length) {
          const waitMs = retryAfterSec > 0 ? Math.min(15000, retryAfterSec * 1000) : delays[attempt];
          await sleep(waitMs);
          continue;
        }
        break;
      } catch (err) {
        clearTimeout(timer);
        lastAiDiagnostic = {
          ok: false,
          status: 0,
          code: err?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK_ERROR',
          message: err?.name === 'AbortError' ? 'Yêu cầu AI quá thời gian chờ.' : 'Lỗi kết nối mạng khi gọi AI.',
          retryAfterSec: 0,
          at: Date.now(),
        };
        if (attempt < delays.length) {
          await sleep(delays[attempt]);
          continue;
        }
        break;
      }
    }
    return null;
  };

  const primaryOut = await callEndpoint(useProxy);
  if (primaryOut !== null) return primaryOut;
  // Fallback 2 chiều: Proxy -> Direct Key (hoặc Direct Key -> Proxy nếu đã đăng nhập)
  if (useProxy && apiKey) return callEndpoint(false);
  if (!useProxy && proxyUrl && auth.currentUser) return callEndpoint(true);
  return null;
}
