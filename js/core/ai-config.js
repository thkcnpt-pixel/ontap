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
          return text || null;
        }

        if (!useProxyFlag && (res.status === 404 || res.status === 503) && modelName === DEFAULT_GEMINI_MODEL) {
          return callEndpoint(false, FALLBACK_GEMINI_MODEL);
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
  };

  const primaryOut = await callEndpoint(useProxy);
  if (primaryOut !== null) return primaryOut;
  // Fallback 2 chiều: Proxy -> Direct Key (hoặc Direct Key -> Proxy nếu đã đăng nhập)
  if (useProxy && apiKey) return callEndpoint(false);
  if (!useProxy && proxyUrl && auth.currentUser) return callEndpoint(true);
  return null;
}
