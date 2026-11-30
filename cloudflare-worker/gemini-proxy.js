/**
 * cloudflare-worker/gemini-proxy.js
 * Proxy tối giản trên Cloudflare Workers cho quy mô Lớp học / Nhà trường:
 * 1. Chỉ sử dụng 1 Google Gemini Free API Key duy nhất (`env.GEMINI_API_KEY`).
 * 2. Cơ chế Simple Retry (đợi 3s -> 6s nếu chạm giới hạn 15 RPM / HTTP 429).
 * 3. Tách rõ phạm vi Cache:
 *    - Cloudflare KV (`env.AI_CACHE_KV`, nếu gắn binding) CHỈ dùng để cache chung cho
 *      tác vụ giải thích câu hỏi sai (`action === 'explain-question'`, key: `explain:${qKey}:${wrongOption}`)
 *      để cả lớp dùng chung, tiết kiệm tuyệt đối quota.
 *    - TUYỆT ĐỐI KHÔNG lưu kết quả phân tích tiến trình cá nhân (`action === 'analyze-progress'`)
 *      vào KV chung của server (kết quả này được lưu riêng theo `attemptId` ở hồ sơ từng học sinh).
 *
 * Dev by Thkc
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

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
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
        status: 405,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const apiKey = env.GEMINI_API_KEY;
    if (!apiKey) {
      return new Response(JSON.stringify({ error: 'Chưa cấu hình GEMINI_API_KEY trên Worker.' }), {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    try {
      const body = await request.json();
      const action = body.action || 'general'; // 'explain-question' | 'analyze-progress' | 'parse-exam'
      const cacheKey = typeof body.cacheKey === 'string' ? body.cacheKey.trim() : '';
      const model = body.model || 'gemini-3.8-flash';
      const payload = body.payload || body;

      // 1) Chỉ đọc/ghi Cloudflare KV cho `explain-question` có khóa `explain:qKey:wrongOption`
      const canUseSharedKv =
        action === 'explain-question' &&
        cacheKey.startsWith('explain:') &&
        env.AI_CACHE_KV &&
        typeof env.AI_CACHE_KV.get === 'function';

      if (canUseSharedKv) {
        try {
          const cachedText = await env.AI_CACHE_KV.get(cacheKey);
          if (cachedText) {
            return new Response(cachedText, {
              status: 200,
              headers: {
                ...CORS_HEADERS,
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
      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const upstream = await callGeminiWithSimpleRetry(geminiUrl, payload);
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
          ...CORS_HEADERS,
          'Content-Type': 'application/json',
          'X-AI-Cache': 'MISS',
        },
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message || 'Proxy error' }), {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }
  },
};
