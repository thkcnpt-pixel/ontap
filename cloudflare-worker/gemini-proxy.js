/**
 * cloudflare-worker/gemini-proxy.js
 * Proxy tối ưu trên Cloudflare Workers cho quy mô Lớp học / Nhà trường (Dual-Key Hardened):
 * 1. Hỗ trợ Cụm 2+ Google Gemini API Keys (`env.GEMINI_API_KEY`, `env.GEMINI_API_KEY_2`, hoặc `env.GEMINI_API_KEYS`):
 *    - Chia tải xoay vòng (Round-Robin) nâng gấp đôi hạn mức RPM thực tế.
 *    - Tự động chuyển dự phòng tức thì (Zero-Downtime Failover) sang khóa còn lại ngay trong
 *      cùng request nếu 1 khóa gặp HTTP 401/403 (cooldown 10 phút) hoặc 429/503 (cooldown 15 giây).
 * 2. Tự động fallback sang `FALLBACK_MODEL` / `SECONDARY_FALLBACK_MODEL` nếu gặp HTTP 404/503.
 * 3. Bảo vệ Quota & Bảo mật lớp ứng dụng:
 *    - Giới hạn Origin hợp lệ (production domain + localhost/127.0.0.1 khi phát triển).
 *    - Rate Limit theo `CF-Connecting-IP` CHỈ áp dụng cho lượt `MISS` gọi lên Gemini
 *      (tối đa `MAX_MISS_PER_MIN_PER_IP = 8` lượt/phút/IP; không giới hạn `HIT-EDGE` / `HIT-KV`).
 *    - Trần `maxOutputTokens` thông minh theo `action` giúp giảm 30–40% độ trễ sinh chữ.
 * 4. Cache 2 tầng siêu tốc cho `explain-question` (`explain:${qKey}:${wrongOption}`):
 *    - Tầng 1: Cloudflare Edge Cache (`caches.default`, TTL 24h) -> trả lời < 50ms, 0 KV read!
 *    - Tầng 2: Cloudflare KV (`env.AI_CACHE_KV`, TTL 30 ngày) -> dùng chung toàn trường.
 *    - TUYỆT ĐỐI KHÔNG cache `analyze-progress` vào Edge hay KV chung.
 * 5. Route `GET /ip`: Trả IP công khai tức thì từ `CF-Connecting-IP` (< 40ms, thay thế `ipify.org`).
 *
 * Dev by Thkc
 */

const WORKER_VERSION = 'dual-key-v1';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-3.6-flash';
const SECONDARY_FALLBACK_MODEL = 'gemini-3.1-flash-lite';
const FIREBASE_PROJECT_ID = 'thkc-project';
const FIREBASE_JWK_URL = 'https://www.googleapis.com/robot/v1/metadata/jwk/securetoken@system.gserviceaccount.com';
const ALLOWED_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.5-flash',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
]);
const ALLOWED_ACTIONS = new Set([
  'explain-question',
  'analyze-progress',
  'parse-exam',
  'evaluate-rubric',
  'general',
]);
const ALLOWED_ORIGINS = new Set([
  'https://onluyendevbythkc.click',
  'https://www.onluyendevbythkc.click',
  'https://ontap-web.thkc-ontap.workers.dev',
]);
const MAX_RAW_BODY_BYTES = 512 * 1024; // 512 KB trần bảo vệ bộ nhớ Worker
const ACTION_MAX_BODY_BYTES = Object.freeze({
  'explain-question': 96 * 1024,
  'analyze-progress': 96 * 1024,
  'parse-exam': 512 * 1024,
  'evaluate-rubric': 512 * 1024,
  general: 64 * 1024,
});
const CACHE_KEY_RE = /^(?:explain|rubric):[A-Za-z0-9_.:-]{1,120}$/;

// Trần maxOutputTokens theo tác vụ để rút ngắn thời gian sinh chữ & tiết kiệm token
const ACTION_MAX_TOKENS = Object.freeze({
  'explain-question': 1024,
  'analyze-progress': 1536,
  'parse-exam': 8192,
  'evaluate-rubric': 2048,
  general: 1024,
});

// Rate limit theo UID & IP cho lượt MISS (nâng IP = 90 cho Wi-Fi trường học 30-90 HS)
const RATE_WINDOW_MS = 60_000;
const MAX_MISS_PER_MIN_PER_IP = 90;
const MAX_MISS_PER_MIN_PER_UID = 8;
const MAX_PARSE_EXAM_PER_MIN_PER_UID = 3;
const missBuckets = new Map();

// Quản lý cụm API Key (Round-Robin + Cooldown trong bộ nhớ Isolate)
const KEY_COOLDOWN_AUTH_MS = 10 * 60_000;
const KEY_COOLDOWN_RATE_MS = 15_000;
let keyRoundRobinCursor = 0;
const keyCooldownUntil = new Map();

function resolveApiKeyPool(env) {
  const pool = [];
  const pushClean = (val) => {
    const clean = typeof val === 'string' ? val.trim() : '';
    if (clean && !pool.includes(clean)) pool.push(clean);
  };
  pushClean(env?.GEMINI_API_KEY);
  pushClean(env?.GEMINI_API_KEY_2);
  if (typeof env?.GEMINI_API_KEYS === 'string') {
    env.GEMINI_API_KEYS.split(',').forEach(pushClean);
  }
  return pool;
}

function pickOrderedKeySlots(poolLength) {
  if (poolLength <= 0) return [];
  const start = keyRoundRobinCursor % poolLength;
  keyRoundRobinCursor = (keyRoundRobinCursor + 1) % poolLength;
  const now = Date.now();
  const rotated = [];
  for (let i = 0; i < poolLength; i += 1) {
    const idx = (start + i) % poolLength;
    const until = keyCooldownUntil.get(idx) || 0;
    rotated.push({ idx, ready: until <= now, until });
  }
  const readySlots = rotated.filter((s) => s.ready).map((s) => s.idx);
  const coolingSlots = rotated
    .filter((s) => !s.ready)
    .sort((a, b) => a.until - b.until)
    .map((s) => s.idx);
  return [...readySlots, ...coolingSlots];
}

function markKeySlotFailure(slotIdx, status) {
  const now = Date.now();
  if (status === 401 || status === 403) {
    keyCooldownUntil.set(slotIdx, now + KEY_COOLDOWN_AUTH_MS);
  } else if (status === 429 || status === 503 || status === 500) {
    keyCooldownUntil.set(slotIdx, now + KEY_COOLDOWN_RATE_MS);
  }
}

function checkRateLimit(bucketKey, maxPerMin) {
  const key = bucketKey || 'unknown';
  const now = Date.now();
  let bucket = missBuckets.get(key);
  if (!bucket || now - bucket.windowStart >= RATE_WINDOW_MS) {
    bucket = { windowStart: now, count: 0 };
  }
  if (bucket.count >= maxPerMin) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.windowStart + RATE_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  bucket.count += 1;
  missBuckets.set(key, bucket);
  if (missBuckets.size > 800) {
    for (const [k, v] of missBuckets.entries()) {
      if (now - v.windowStart >= RATE_WINDOW_MS) missBuckets.delete(k);
    }
  }
  return { allowed: true, retryAfterSec: 0 };
}

function base64UrlToUint8Array(str) {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

let lastJwkForceRefreshAt = 0;

async function getFirebaseJwks(forceRefresh = false) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheReq = new Request(FIREBASE_JWK_URL, { method: 'GET' });
  if (cache && !forceRefresh) {
    try {
      const hit = await cache.match(cacheReq);
      if (hit) return await hit.json();
    } catch { /* ignore */ }
  }
  const res = await fetch(FIREBASE_JWK_URL, forceRefresh ? { cf: { cacheTtl: 0 } } : undefined);
  if (!res.ok) throw new Error('Không tải được Firebase JWK');
  const data = await res.json();
  if (cache) {
    const cachedRes = new Response(JSON.stringify(data), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=21600' },
    });
    await cache.put(cacheReq, cachedRes).catch(() => {});
  }
  return data;
}

/**
 * Xác thực Firebase ID Token (RS256) bằng Web Crypto API, trả về `uid` nếu hợp lệ.
 */
async function verifyFirebaseIdToken(authHeader, projectId = FIREBASE_PROJECT_ID) {
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[1])));
    if (header.alg !== 'RS256' || !header.kid) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (!payload.sub || typeof payload.sub !== 'string') return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    let jwks = await getFirebaseJwks(false);
    let jwk = Array.isArray(jwks?.keys) ? jwks.keys.find((k) => k.kid === header.kid) : null;
    if (!jwk && Date.now() - lastJwkForceRefreshAt >= 60_000) {
      lastJwkForceRefreshAt = Date.now();
      jwks = await getFirebaseJwks(true);
      jwk = Array.isArray(jwks?.keys) ? jwks.keys.find((k) => k.kid === header.kid) : null;
    }
    if (!jwk) return null;

    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = base64UrlToUint8Array(parts[2]);
    const signedBytes = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, sigBytes, signedBytes);
    return valid ? payload.sub : null;
  } catch {
    return null;
  }
}

function isAllowedOrigin(origin, env) {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  if (env?.ALLOW_LOCALHOST === 'true' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  const extra = typeof env?.ALLOWED_ORIGINS === 'string' ? env.ALLOWED_ORIGINS : '';
  if (extra) {
    const list = extra.split(',').map((s) => s.trim()).filter(Boolean);
    if (list.includes(origin)) return true;
  }
  return false;
}

function buildCorsHeaders(origin, allowed) {
  return {
    'Access-Control-Allow-Origin': allowed ? origin : 'https://onluyendevbythkc.click',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Expose-Headers': 'X-AI-Cache, X-AI-Key-Slot, X-AI-Upstream-Reason, X-AI-Colo, Retry-After',
    'Vary': 'Origin',
  };
}

function jsonResponse(data, status, corsHeaders, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function buildEdgeCacheRequest(cacheKey) {
  return new Request(`https://ai-edge-cache.thkc-ontap.internal/${encodeURIComponent(cacheKey)}`, {
    method: 'GET',
  });
}

function applyTokenCap(payload, action, model = DEFAULT_MODEL) {
  const cap = ACTION_MAX_TOKENS[action] || 1024;
  const existingCfg = payload.generationConfig && typeof payload.generationConfig === 'object'
    ? { ...payload.generationConfig }
    : {};
  const reqMax = Number(existingCfg.maxOutputTokens) || 0;
  const finalMax = reqMax > 0 ? Math.min(reqMax, cap) : cap;

  // Gemini 3.5+/3.6+/4 bỏ tham số sampling cũ & không hỗ trợ thinkingBudget: 0 (gây HTTP 400)
  if (/^gemini-(?:3\.[5-9]|4)/i.test(model)) {
    delete existingCfg.temperature;
    delete existingCfg.topP;
    delete existingCfg.topK;
  }
  if (existingCfg.thinkingConfig && existingCfg.thinkingConfig.thinkingBudget === 0 && /^gemini-[34]/i.test(model)) {
    delete existingCfg.thinkingConfig;
  }

  return {
    ...payload,
    generationConfig: {
      ...existingCfg,
      maxOutputTokens: finalMax,
    },
  };
}

async function computePromptDigest(payload) {
  try {
    const raw = JSON.stringify(payload?.contents || []);
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    return Array.from(new Uint8Array(buf)).slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '0';
  }
}

/**
 * Gọi Gemini API với 1 khóa cụ thể (cho phép tắt sleep retry khi còn khóa dự phòng để failover tức thì).
 */
async function callGeminiSingleAttempt(geminiUrl, payload, apiKey, allowRetryOnRateLimit = false) {
  const retryDelays = allowRetryOnRateLimit ? [2000] : [];
  let lastResponse = null;

  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    lastResponse = await fetch(geminiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
    });

    if (lastResponse.status !== 429 && lastResponse.status !== 503) {
      return lastResponse;
    }

    if (attempt < retryDelays.length) {
      await sleep(retryDelays[attempt]);
    }
  }

  return lastResponse;
}

/**
 * Gọi cụm Gemini API Keys với Round-Robin + Failover tức thì giữa các khóa và fallback model.
 */
async function callGeminiAcrossKeyPool(model, cappedPayload, apiKeyPool) {
  const buildGeminiUrl = (m) =>
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`;
  const modelsToTry = [model];
  if (model !== FALLBACK_MODEL) modelsToTry.push(FALLBACK_MODEL);
  if (model !== SECONDARY_FALLBACK_MODEL && !modelsToTry.includes(SECONDARY_FALLBACK_MODEL)) {
    modelsToTry.push(SECONDARY_FALLBACK_MODEL);
  }

  const orderedSlots = pickOrderedKeySlots(apiKeyPool.length);
  let lastResponse = null;
  let usedSlot = orderedSlots[0] ?? 0;

  for (let sPos = 0; sPos < orderedSlots.length; sPos += 1) {
    const slotIdx = orderedSlots[sPos];
    const apiKey = apiKeyPool[slotIdx];
    const isLastKey = sPos === orderedSlots.length - 1;
    usedSlot = slotIdx;

    let keyFailedWithAuthOrQuota = false;
    for (let mPos = 0; mPos < modelsToTry.length; mPos += 1) {
      const mName = modelsToTry[mPos];
      const res = await callGeminiSingleAttempt(buildGeminiUrl(mName), cappedPayload, apiKey, isLastKey);
      lastResponse = res;

      if (res.ok) {
        keyCooldownUntil.delete(slotIdx);
        return { response: res, keySlot: slotIdx + 1 };
      }

      if (res.status === 401 || res.status === 403 || res.status === 429) {
        markKeySlotFailure(slotIdx, res.status);
        keyFailedWithAuthOrQuota = true;
        break;
      }

      if (res.status === 404 || res.status === 503) {
        if (res.status === 503) markKeySlotFailure(slotIdx, res.status);
        continue;
      }

      // Google Gemini trả HTTP 400 khi API key không hợp lệ / Referrer bị chặn / project FAILED_PRECONDITION -> thử khe key dự phòng
      if (res.status === 400) {
        let isKeyError = false;
        let isPreconditionError = false;
        try {
          const errJson = await res.clone().json();
          const errStatus = String(errJson?.error?.status || '');
          const errMsg = String(errJson?.error?.message || '');
          const reasons = Array.isArray(errJson?.error?.details)
            ? errJson.error.details.map((d) => String(d?.reason || '')).join(' ')
            : '';
          if (/API_KEY_INVALID|API_KEY_HTTP_REFERRER_BLOCKED|API key not valid/i.test(`${reasons} ${errMsg}`)) {
            isKeyError = true;
          } else if (errStatus === 'FAILED_PRECONDITION') {
            isPreconditionError = true;
          }
        } catch { /* ignore */ }
        if (isKeyError) {
          markKeySlotFailure(slotIdx, 401);
          keyFailedWithAuthOrQuota = true;
          break;
        }
        if (isPreconditionError && !isLastKey) {
          markKeySlotFailure(slotIdx, 503);
          keyFailedWithAuthOrQuota = true;
          break;
        }
      }

      // Lỗi 400 / 413... từ payload hoặc geolocation -> trả về ngay, không thử lại vô ích
      return { response: res, keySlot: slotIdx + 1 };
    }

    if (!keyFailedWithAuthOrQuota && lastResponse && lastResponse.status !== 503) {
      break;
    }
  }

  return { response: lastResponse, keySlot: usedSlot + 1 };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const originOk = isAllowedOrigin(origin, env);
    const corsHeaders = buildCorsHeaders(origin, originOk);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: originOk ? 204 : 403, headers: corsHeaders });
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      const pool = resolveApiKeyPool(env);
      const now = Date.now();
      let coolingSlots = 0;
      for (let i = 0; i < pool.length; i += 1) {
        if ((keyCooldownUntil.get(i) || 0) > now) coolingSlots += 1;
      }
      const configuredSlots = pool.length;
      const healthySlots = Math.max(0, configuredSlots - coolingSlots);
      const cfColo = request?.cf?.colo ? String(request.cf.colo) : '';
      return jsonResponse(
        {
          ok: healthySlots > 0,
          version: WORKER_VERSION,
          defaultModel: DEFAULT_MODEL,
          fallbackModels: [FALLBACK_MODEL, SECONDARY_FALLBACK_MODEL],
          keyPool: {
            configuredSlots,
            healthySlots,
            coolingSlots,
          },
          kvBound: Boolean(env?.AI_CACHE_KV),
          timestamp: now,
        },
        200,
        corsHeaders,
        {
          'Cache-Control': 'no-store',
          ...(cfColo ? { 'X-AI-Colo': cfColo } : {}),
        }
      );
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method Not Allowed' }, 405, corsHeaders);
    }

    if (!originOk) {
      return jsonResponse({ error: 'Origin không được phép truy cập proxy này.' }, 403, corsHeaders);
    }

    const uid = await verifyFirebaseIdToken(request.headers.get('Authorization'), env?.FIREBASE_PROJECT_ID || FIREBASE_PROJECT_ID);
    if (!uid) {
      return jsonResponse({ error: 'Vui lòng đăng nhập hợp lệ để sử dụng AI.' }, 401, corsHeaders);
    }

    const apiKeyPool = resolveApiKeyPool(env);
    if (apiKeyPool.length === 0) {
      return jsonResponse({ error: 'Chưa cấu hình GEMINI_API_KEY trên Worker.' }, 500, corsHeaders);
    }

    try {
      const contentLength = Number(request.headers.get('content-length') || 0);
      if (contentLength > MAX_RAW_BODY_BYTES) {
        return jsonResponse({ error: 'Payload vượt quá giới hạn tối đa cho phép (512 KB).' }, 413, corsHeaders);
      }

      const rawText = await request.text();
      const rawByteLength = new TextEncoder().encode(rawText).byteLength;
      if (rawByteLength > MAX_RAW_BODY_BYTES) {
        return jsonResponse({ error: 'Payload vượt quá giới hạn tối đa cho phép (512 KB).' }, 413, corsHeaders);
      }

      const body = JSON.parse(rawText);
      const action = typeof body.action === 'string' && ALLOWED_ACTIONS.has(body.action)
        ? body.action
        : 'general';
      const actionLimitBytes = ACTION_MAX_BODY_BYTES[action] || 64 * 1024;
      if (rawByteLength > actionLimitBytes) {
        const limitKb = Math.round(actionLimitBytes / 1024);
        return jsonResponse({ error: `Payload vượt quá giới hạn cho tác vụ ${action} (${limitKb} KB).` }, 413, corsHeaders);
      }
      const cacheKey = typeof body.cacheKey === 'string' ? body.cacheKey.trim() : '';
      const requestedModel = typeof body.model === 'string' ? body.model.trim() : '';
      const model = ALLOWED_MODELS.has(requestedModel) ? requestedModel : DEFAULT_MODEL;
      const rawPayload = body.payload && typeof body.payload === 'object' ? body.payload : null;

      if (!rawPayload || !Array.isArray(rawPayload.contents) || rawPayload.contents.length === 0) {
        return jsonResponse({ error: 'Thiếu trường payload.contents hợp lệ.' }, 400, corsHeaders);
      }

      // 1) Cache 2 tầng (Edge Cache -> Cloudflare KV) cho `explain-question` & `evaluate-rubric` hợp lệ (kèm digest chống đầu độc cache)
      const canUseSharedKv =
        (action === 'explain-question' || action === 'evaluate-rubric') &&
        CACHE_KEY_RE.test(cacheKey) &&
        env.AI_CACHE_KV &&
        typeof env.AI_CACHE_KV.get === 'function';

      const promptDigest = canUseSharedKv ? await computePromptDigest(rawPayload) : '';
      const effectiveKvKey = canUseSharedKv ? `${cacheKey}:${promptDigest}` : '';

      const edgeCache = typeof caches !== 'undefined' ? caches.default : null;
      const edgeReq = canUseSharedKv && edgeCache ? buildEdgeCacheRequest(effectiveKvKey) : null;

      if (edgeReq) {
        try {
          const edgeHit = await edgeCache.match(edgeReq);
          if (edgeHit) {
            const cachedBody = await edgeHit.text();
            return new Response(cachedBody, {
              status: 200,
              headers: {
                ...corsHeaders,
                'Content-Type': 'application/json',
                'Cache-Control': 'public, max-age=86400',
                'X-AI-Cache': 'HIT-EDGE',
              },
            });
          }
        } catch { /* ignore edge cache read error */ }
      }

      if (canUseSharedKv) {
        try {
          const cachedText = await env.AI_CACHE_KV.get(effectiveKvKey);
          if (cachedText) {
            // Đẩy ngược lên Edge Cache (TTL 24h) để các lượt sau trả < 50ms & 0 KV read
            if (edgeReq && edgeCache) {
              const edgeRes = new Response(cachedText, {
                status: 200,
                headers: {
                  'Content-Type': 'application/json',
                  'Cache-Control': 'public, max-age=86400',
                },
              });
              ctx?.waitUntil?.(edgeCache.put(edgeReq, edgeRes));
            }
            return new Response(cachedText, {
              status: 200,
              headers: {
                ...corsHeaders,
                'Content-Type': 'application/json',
                'Cache-Control': 'public, max-age=86400',
                'X-AI-Cache': 'HIT-KV',
              },
            });
          }
        } catch {
          // Bỏ qua lỗi KV và gọi thẳng Gemini
        }
      }

      // 2) Rate Limit theo UID & IP chỉ áp dụng cho lượt MISS
      const uidRl = action === 'parse-exam'
        ? checkRateLimit(`parse:${uid}`, MAX_PARSE_EXAM_PER_MIN_PER_UID)
        : checkRateLimit(`uid:${uid}`, MAX_MISS_PER_MIN_PER_UID);
      if (!uidRl.allowed) {
        return jsonResponse(
          { error: `Bạn đang gửi yêu cầu AI quá nhanh. Vui lòng đợi ${uidRl.retryAfterSec} giây rồi thử lại.` },
          429,
          corsHeaders,
          { 'Retry-After': String(uidRl.retryAfterSec), 'X-AI-Cache': 'RATELIMIT' }
        );
      }
      const clientIp = request.headers.get('CF-Connecting-IP') || '';
      const rl = checkRateLimit(`ip:${clientIp}`, MAX_MISS_PER_MIN_PER_IP);
      if (!rl.allowed) {
        return jsonResponse(
          { error: `Mạng trường/lớp đang gửi nhiều yêu cầu AI cùng lúc. Vui lòng đợi ${rl.retryAfterSec} giây.` },
          429,
          corsHeaders,
          { 'Retry-After': String(rl.retryAfterSec), 'X-AI-Cache': 'RATELIMIT' }
        );
      }

      // 3) Gọi cụm Gemini API Keys (Round-Robin + Failover tự động) qua header `x-goog-api-key`
      const cappedPayload = applyTokenCap(rawPayload, action, model);
      const { response: upstream, keySlot } = await callGeminiAcrossKeyPool(model, cappedPayload, apiKeyPool);
      const responseText = await upstream.text();
      const cfColo = String(request.cf?.colo || '');

      if (!upstream.ok) {
        let upstreamReason = '';
        let upstreamMessage = '';
        try {
          const errObj = JSON.parse(responseText)?.error;
          const detailReason = Array.isArray(errObj?.details)
            ? errObj.details.map((d) => d?.reason).filter(Boolean).join(',')
            : '';
          const statusCode = typeof errObj?.status === 'string' ? errObj.status : '';
          const rawMsg = typeof errObj?.message === 'string' ? errObj.message : '';
          const safeMsg = rawMsg.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]').replace(/\s+/g, ' ').trim();
          upstreamMessage = safeMsg.slice(0, 180);
          const msgTag = /location is not supported/i.test(safeMsg)
            ? 'LOCATION_UNSUPPORTED'
            : /free tier is not available/i.test(safeMsg)
              ? 'FREE_TIER_UNAVAILABLE'
              : /billing/i.test(safeMsg)
                ? 'BILLING_REQUIRED'
                : /verif/i.test(safeMsg)
                  ? 'VERIFICATION_REQUIRED'
                  : '';
          upstreamReason = [statusCode, detailReason, msgTag].filter(Boolean).join(':').slice(0, 80);
        } catch { /* ignore */ }
        return jsonResponse(
          {
            error: `Dịch vụ AI tạm thời gián đoạn (HTTP ${upstream.status}). Vui lòng thử lại sau.`,
            ...(upstreamReason ? { upstreamReason } : {}),
            ...(upstreamMessage ? { upstreamMessage } : {}),
            ...(cfColo ? { cfColo } : {}),
          },
          upstream.status,
          corsHeaders,
          {
            'X-AI-Cache': 'MISS',
            'X-AI-Key-Slot': String(keySlot),
            ...(cfColo ? { 'X-AI-Colo': cfColo } : {}),
            ...(upstreamReason ? { 'X-AI-Upstream-Reason': upstreamReason } : {}),
          }
        );
      }

      // 4) Lưu vào Cloudflare KV (30 ngày) & Edge Cache (24h) CHỈ khi finishReason === 'STOP' & có text hợp lệ (lọc bỏ thought)
      let isCacheableOutput = false;
      if (canUseSharedKv) {
        try {
          const parsedOut = JSON.parse(responseText);
          const cand = parsedOut?.candidates?.[0];
          const parts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
          const outText = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
          isCacheableOutput = cand?.finishReason === 'STOP' && outText.trim().length >= 20;
        } catch {
          isCacheableOutput = false;
        }
      }

      if (canUseSharedKv && isCacheableOutput) {
        const kvWrite = env.AI_CACHE_KV
          .put(effectiveKvKey, responseText, { expirationTtl: 60 * 60 * 24 * 30 })
          .catch(() => {});
        ctx?.waitUntil?.(kvWrite);

        if (edgeReq && edgeCache) {
          const edgeRes = new Response(responseText, {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'public, max-age=86400',
            },
          });
          ctx?.waitUntil?.(edgeCache.put(edgeReq, edgeRes).catch(() => {}));
        }
      }

      return new Response(responseText, {
        status: upstream.status,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
          'X-AI-Cache': 'MISS',
          'X-AI-Key-Slot': String(keySlot),
          ...(cfColo ? { 'X-AI-Colo': cfColo } : {}),
        },
      });
    } catch {
      return jsonResponse({ error: 'Lỗi xử lý yêu cầu AI nội bộ.' }, 500, corsHeaders);
    }
  },
};

export { verifyFirebaseIdToken, isAllowedOrigin, buildCorsHeaders };
