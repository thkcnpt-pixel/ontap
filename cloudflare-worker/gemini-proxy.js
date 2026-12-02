/**
 * cloudflare-worker/gemini-proxy.js
 * Proxy tối giản trên Cloudflare Workers cho quy mô Lớp học / Nhà trường:
 * 1. Chỉ sử dụng 1 Google Gemini Free API Key duy nhất (`env.GEMINI_API_KEY`).
 * 2. Cơ chế Simple Retry (đợi 3.2s -> 6s nếu chạm giới hạn 15 RPM / HTTP 429).
 * 3. Bảo mật lớp ứng dụng:
 *    - Giới hạn Origin hợp lệ (production domain + localhost/127.0.0.1 khi phát triển).
 *    - Chỉ chấp nhận model nằm trong danh sách cho phép (`ALLOWED_MODELS`) và action hợp lệ.
 *    - Giới hạn kích thước payload (`MAX_BODY_BYTES`) và chuẩn hóa `cacheKey` chống đầu độc KV.
 * 4. Tách rõ phạm vi Cache:
 *    - Cloudflare KV (`env.AI_CACHE_KV`, nếu gắn binding) CHỈ dùng để cache chung cho
 *      tác vụ giải thích câu hỏi sai (`action === 'explain-question'`, key: `explain:${qKey}:${wrongOption}`)
 *      để cả lớp dùng chung, tiết kiệm tuyệt đối quota.
 *    - TUYỆT ĐỐI KHÔNG lưu kết quả phân tích tiến trình cá nhân (`action === 'analyze-progress'`)
 *      vào KV chung của server (kết quả này được lưu riêng theo `attemptId` ở hồ sơ từng học sinh).
 *
 * Dev by Thkc
 */

const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const ALLOWED_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
]);
const ALLOWED_ACTIONS = new Set([
  'explain-question',
  'analyze-progress',
  'parse-exam',
  'general',
]);
const ALLOWED_ORIGINS = new Set([
  'https://onluyendevbythkc.click',
  'https://www.onluyendevbythkc.click',
]);
const MAX_BODY_BYTES = 64 * 1024; // 64 KB
const CACHE_KEY_RE = /^explain:[A-Za-z0-9_.:-]{1,120}$/;

function isAllowedOrigin(origin, env) {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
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
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Expose-Headers': 'X-AI-Cache',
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

/**
 * Gọi Gemini API với cơ chế Simple Retry (tối đa 2 lần thử lại khi gặp HTTP 429 / 503).
 */
async function callGeminiWithSimpleRetry(geminiUrl, payload) {
  const retryDelays = [3200, 6000];
  let lastResponse = null;

  for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
    lastResponse = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const originOk = isAllowedOrigin(origin, env);
    const corsHeaders = buildCorsHeaders(origin, originOk);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: originOk ? 204 : 403, headers: corsHeaders });
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method Not Allowed' }, 405, corsHeaders);
    }

    if (!originOk) {
      return jsonResponse({ error: 'Origin không được phép truy cập proxy này.' }, 403, corsHeaders);
    }

    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) {
      return jsonResponse({ error: 'Chưa cấu hình GEMINI_API_KEY trên Worker.' }, 500, corsHeaders);
    }

    try {
      const contentLength = Number(request.headers.get('content-length') || 0);
      if (contentLength > MAX_BODY_BYTES) {
        return jsonResponse({ error: 'Payload vượt quá giới hạn cho phép (64 KB).' }, 413, corsHeaders);
      }

      const rawText = await request.text();
      if (rawText.length > MAX_BODY_BYTES) {
        return jsonResponse({ error: 'Payload vượt quá giới hạn cho phép (64 KB).' }, 413, corsHeaders);
      }

      const body = JSON.parse(rawText);
      const action = typeof body.action === 'string' && ALLOWED_ACTIONS.has(body.action)
        ? body.action
        : 'general';
      const cacheKey = typeof body.cacheKey === 'string' ? body.cacheKey.trim() : '';
      const requestedModel = typeof body.model === 'string' ? body.model.trim() : '';
      const model = ALLOWED_MODELS.has(requestedModel) ? requestedModel : DEFAULT_MODEL;
      const payload = body.payload && typeof body.payload === 'object' ? body.payload : null;

      if (!payload || !Array.isArray(payload.contents) || payload.contents.length === 0) {
        return jsonResponse({ error: 'Thiếu trường payload.contents hợp lệ.' }, 400, corsHeaders);
      }

      // 1) Chỉ đọc/ghi Cloudflare KV cho `explain-question` có khóa khớp định dạng `explain:...`
      const canUseSharedKv =
        action === 'explain-question' &&
        CACHE_KEY_RE.test(cacheKey) &&
        env.AI_CACHE_KV &&
        typeof env.AI_CACHE_KV.get === 'function';

      if (canUseSharedKv) {
        try {
          const cachedText = await env.AI_CACHE_KV.get(cacheKey);
          if (cachedText) {
            return new Response(cachedText, {
              status: 200,
              headers: {
                ...corsHeaders,
                'Content-Type': 'application/json',
                'X-AI-Cache': 'HIT-KV',
              },
            });
          }
        } catch {
          // Bỏ qua lỗi KV và gọi thẳng Gemini
        }
      }

      // 2) Gọi 1 Gemini Free Key duy nhất kèm Simple Retry khi chạm 15 RPM
      //    Nếu client cũ gửi model đã ngừng hỗ trợ (HTTP 404), tự động fallback sang DEFAULT_MODEL.
      const buildGeminiUrl = (m) =>
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      let upstream = await callGeminiWithSimpleRetry(buildGeminiUrl(model), payload);
      if (upstream.status === 404 && model !== DEFAULT_MODEL) {
        upstream = await callGeminiWithSimpleRetry(buildGeminiUrl(DEFAULT_MODEL), payload);
      }
      const responseText = await upstream.text();

      // 3) Lưu vào Cloudflare KV (TTL 30 ngày) CHỈ khi là `explain-question` thành công
      if (canUseSharedKv && upstream.ok) {
        try {
          await env.AI_CACHE_KV.put(cacheKey, responseText, { expirationTtl: 60 * 60 * 24 * 30 });
        } catch {
          // Không chặn phản hồi nếu ghi KV lỗi
        }
      }

      return new Response(responseText, {
        status: upstream.status,
        headers: {
          ...corsHeaders,
          'Content-Type': 'application/json',
          'X-AI-Cache': 'MISS',
        },
      });
    } catch (err) {
      return jsonResponse({ error: err.message || 'Proxy error' }, 500, corsHeaders);
    }
  },
};
