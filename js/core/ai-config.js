/* ==========================================================================
   js/core/ai-config.js — Cấu hình & Giao tiếp AI Tập trung (Single Source of Truth)
   - Tách riêng khỏi `knowledge-graph.service.js` (56 KB) để `audit.service.js`,
     `ai-diagnostic.service.js`, `exam-ingest.service.js` dùng chung mà không
     kéo tải đồ thị tri thức lúc khởi động trang.
   - Hỗ trợ Cloudflare Worker Proxy (ưu tiên, có Edge + KV Cache) hoặc Direct Key.
   Dev by Thkc
   ========================================================================== */

export const DEFAULT_AI_PROXY_URL = 'https://thkc-gemini-proxy.thkc-ontap.workers.dev';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const PROXY_URL_STORAGE = 'thkc_ai_proxy_url';
const GEMINI_KEY_STORAGE = 'thkc_gemini_api_key';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
 * Gọi Gemini (qua Cloudflare Worker Proxy hoặc 1 Direct Key duy nhất) kèm Simple Retry khi gặp 429/503.
 * @param {'explain-question'|'analyze-progress'|'parse-exam'|'general'} action
 * @param {Object} geminiPayload
 * @param {string} [cacheKey='']
 * @returns {Promise<string|null>}
 */
export async function invokeGeminiSingleKeyWithRetry(action, geminiPayload, cacheKey = '') {
  const proxyUrl = getSavedAiProxyUrl();
  const apiKey = getSavedGeminiKey();
  if (!proxyUrl && !apiKey) return null;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;

  const endpoint = proxyUrl
    ? proxyUrl
    : `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const bodyStr = JSON.stringify(
    proxyUrl
      ? { action, cacheKey, model: DEFAULT_GEMINI_MODEL, payload: geminiPayload }
      : geminiPayload
  );

  const FETCH_TIMEOUT_MS = 10000;
  const delays = [1500];
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.ok) {
        const data = await res.json();
        return data?.candidates?.[0]?.content?.parts?.[0]?.text || null;
      }

      if ((res.status === 429 || res.status === 503) && attempt < delays.length) {
        await sleep(delays[attempt]);
        continue;
      }
      break;
    } catch {
      clearTimeout(timer);
      if (attempt < delays.length) {
        await sleep(delays[attempt]);
        continue;
      }
      break;
    }
  }
  return null;
}
