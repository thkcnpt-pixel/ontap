/* ==========================================================================
   cloudflare-worker/teach-remote-relay.js — Relay Điều Khiển Từ Xa Điện Thoại (CH-03 PRO · GĐ4)
   - Chạy trên Cloudflare Workers gói Free (KV hoặc bộ nhớ Worker) VÀ chạy trực tiếp
     trên preview cục bộ loopback 127.0.0.1 (0 chi phí, không dịch vụ trả phí).
   - Bảo mật ghép nối chéo thiết bị:
     * Token ngẫu nhiên 192-bit (crypto.getRandomValues) cho Host và từng Remote.
     * Mã ghép 6 ký tự dùng 1 lần (single-use), giới hạn 5 lần sai → khóa chống dò.
     * So sánh constant-time cho mọi mã ghép & Bearer token.
     * Hỗ trợ thu hồi từng thiết bị hoặc thu hồi toàn bộ phiên lập tức (401/403).
     * Whitelist nghiêm ngặt: chỉ truyền lệnh điều khiển & trạng thái công khai
       (slideIndex, totalSlides, slideTitle, trạng thái mở gợi ý/bước/đáp án),
       TUYỆT ĐỐI từ chối ghi chú GV, đáp án ẩn, email hay dữ liệu cá nhân.
   Dev by Thkc
   ========================================================================== */

const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 giờ
const MAX_PAIR_FAILS = 5;
const MAX_COMMANDS_QUEUE = 120;

const ALLOWED_COMMAND_TYPES = new Set([
  'slide_next',
  'slide_prev',
  'slide_goto',
  'toggle_hint',
  'step_next',
  'toggle_answer',
  'reveal_reset',
  'layout_mode',
  'right_pane_mode',
  'board_bg',
  'toggle_laser',
  'curtain_mode',
  'zoom_delta',
  'zoom_reset',
  'ggb_toggle_max',
  'ggb_select_fig',
  'ggb_select_step',
  'ggb_close',
  'timer_toggle',
  'timer_reset',
  'picker_spin',
]);

function randomHex(byteLen = 24) {
  const arr = new Uint8Array(byteLen);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomPairCode() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // bỏ 0/O/1/I dễ nhầm
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => alphabet[b % alphabet.length]).join('');
}

function constantTimeEqual(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i += 1) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function extractBearer(request) {
  const auth = String(request.headers.get('Authorization') || '').trim();
  const m = auth.match(/^Bearer\s+([A-Za-z0-9._-]{16,256})$/i);
  return m ? m[1] : '';
}

function sanitizePublicHostState(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    deckTitle: String(raw.deckTitle || 'Bài giảng').slice(0, 120),
    slideIndex: Math.max(0, Math.min(500, Number(raw.slideIndex) || 0)),
    totalSlides: Math.max(1, Math.min(500, Number(raw.totalSlides) || 1)),
    slideTitle: String(raw.slideTitle || '').slice(0, 120),
    revealHint: Boolean(raw.revealHint),
    revealedSteps: Math.max(0, Math.min(100, Number(raw.revealedSteps) || 0)),
    totalSteps: Math.max(0, Math.min(100, Number(raw.totalSteps) || 0)),
    revealAnswer: Boolean(raw.revealAnswer),
    layoutMode: ['slide', 'split', 'board'].includes(raw.layoutMode) ? raw.layoutMode : 'slide',
    rightPaneMode: raw.rightPaneMode === 'geogebra' ? 'geogebra' : 'board',
    boardBg: ['dark', 'green', 'white', 'grid'].includes(raw.boardBg) ? raw.boardBg : 'grid',
    laserActive: Boolean(raw.laserActive),
    curtainMode: ['off', 'top', 'bottom', 'full'].includes(raw.curtainMode) ? raw.curtainMode : 'off',
    zoom: Math.max(0.5, Math.min(3, Number(raw.zoom) || 1)),
    ggbFiguresCount: Math.max(0, Math.min(20, Number(raw.ggbFiguresCount) || 0)),
    activeGgbIndex: Math.max(0, Math.min(20, Number(raw.activeGgbIndex) || 0)),
    ggbMaximized: Boolean(raw.ggbMaximized),
    timerRunning: Boolean(raw.timerRunning),
    timerRemainingSec: Math.max(0, Math.min(7200, Number(raw.timerRemainingSec) || 0)),
    updatedAt: Date.now(),
  };
}

function sanitizeCommand(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = String(raw.type || '').trim();
  if (!ALLOWED_COMMAND_TYPES.has(type)) return null;
  const payload = {};
  if (raw.payload && typeof raw.payload === 'object') {
    if (Number.isFinite(Number(raw.payload.index))) payload.index = Math.max(0, Math.min(500, Math.round(Number(raw.payload.index))));
    if (Number.isFinite(Number(raw.payload.delta))) payload.delta = Math.max(-1, Math.min(1, Number(raw.payload.delta)));
    if (typeof raw.payload.mode === 'string') payload.mode = raw.payload.mode.slice(0, 24);
    if (typeof raw.payload.bg === 'string') payload.bg = raw.payload.bg.slice(0, 24);
  }
  return { type, payload };
}

/**
 * Bộ lưu trữ bộ nhớ trong cho preview cục bộ / kiểm thử đơn vị (0 phụ thuộc).
 */
export function createMemoryRelayStore() {
  const map = new Map();
  return {
    async get(id) {
      const rec = map.get(id);
      if (!rec) return null;
      if (rec.expiresAt <= Date.now()) {
        map.delete(id);
        return null;
      }
      return JSON.parse(JSON.stringify(rec));
    },
    async put(id, rec) {
      map.set(id, JSON.parse(JSON.stringify(rec)));
    },
    async del(id) {
      map.delete(id);
    },
  };
}

/**
 * Bộ lưu trữ KV cho Cloudflare Workers gói Free.
 * @param {any} kvBinding
 */
export function createKvRelayStore(kvBinding) {
  return {
    async get(id) {
      const raw = await kvBinding.get(`teach_remote:${id}`);
      if (!raw) return null;
      const rec = JSON.parse(raw);
      if (rec.expiresAt <= Date.now()) return null;
      return rec;
    },
    async put(id, rec) {
      const ttlSec = Math.max(60, Math.ceil((rec.expiresAt - Date.now()) / 1000));
      await kvBinding.put(`teach_remote:${id}`, JSON.stringify(rec), { expirationTtl: ttlSec });
    },
    async del(id) {
      await kvBinding.delete(`teach_remote:${id}`);
    },
  };
}

function buildCors(origin) {
  const h = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
  if (origin && (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) || /^https:\/\/(www\.)?onluyendevbythkc\.click$/i.test(origin) || /\.workers\.dev$/i.test(origin))) {
    h['Access-Control-Allow-Origin'] = origin;
    h.Vary = 'Origin';
  }
  return h;
}

/**
 * Xử lý 1 HTTP request chuẩn cho API `/api/teach-remote/*`.
 * @param {Request} request
 * @param {{ get: Function, put: Function, del: Function }} store
 * @returns {Promise<Response>}
 */
export async function handleTeachRemoteRequest(request, store) {
  const origin = request.headers.get('Origin') || '';
  const headers = buildCors(origin);
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }

  const url = new URL(request.url);
  const action = url.pathname.replace(/^.*\/api\/teach-remote\/?/, '').replace(/\/+$/, '');

  let body = null;
  if (request.method === 'POST') {
    try {
      const text = await request.text();
      if (text.length > 32768) return json({ ok: false, error: 'Gói tin quá lớn' }, 413);
      body = text ? JSON.parse(text) : {};
    } catch {
      return json({ ok: false, error: 'JSON không hợp lệ' }, 400);
    }
  }

  // 1) POST /session — Host tạo phiên ghép nối an toàn mới
  if (action === 'session' && request.method === 'POST') {
    const now = Date.now();
    const sessionId = `tr_${randomHex(8)}`;
    const hostToken = randomHex(24);
    const pairCode = randomPairCode();
    const rec = {
      sessionId,
      hostToken,
      pairCode,
      pairCodeUsed: false,
      failedPairAttempts: 0,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
      revoked: false,
      devices: [], // { deviceId, label, token, pairedAt, lastSeenAt, revoked }
      commands: [], // { seq, deviceId, command, ts }
      nextSeq: 1,
      hostState: sanitizePublicHostState(body?.state) || sanitizePublicHostState({}),
    };
    await store.put(sessionId, rec);
    return json({
      ok: true,
      sessionId,
      hostToken,
      pairCode,
      expiresAt: rec.expiresAt,
    });
  }

  // 2) POST /pair — Điện thoại ghép nối bằng sessionId + pairCode dùng 1 lần
  if (action === 'pair' && request.method === 'POST') {
    const sessionId = String(body?.sessionId || '').trim();
    const pairCode = String(body?.pairCode || '').trim().toUpperCase();
    const deviceLabel = String(body?.deviceLabel || 'Điện thoại GV').trim().slice(0, 48);
    if (!sessionId || !pairCode) return json({ ok: false, error: 'Thiếu mã phiên hoặc mã ghép nối' }, 400);

    const rec = await store.get(sessionId);
    if (!rec || rec.revoked) return json({ ok: false, error: 'Phiên điều khiển không tồn tại hoặc đã bị thu hồi' }, 403);
    if (rec.failedPairAttempts >= MAX_PAIR_FAILS) {
      return json({ ok: false, error: 'Mã ghép đã bị khóa do nhập sai quá nhiều lần. Hãy tạo mã mới trên máy giảng dạy.' }, 403);
    }
    if (rec.pairCodeUsed || !constantTimeEqual(rec.pairCode, pairCode)) {
      rec.failedPairAttempts += 1;
      await store.put(sessionId, rec);
      return json({ ok: false, error: rec.pairCodeUsed ? 'Mã ghép đã được sử dụng. Hãy tạo mã mới.' : 'Sai mã ghép nối.' }, 403);
    }

    const deviceId = `dev_${randomHex(6)}`;
    const remoteToken = randomHex(24);
    rec.pairCodeUsed = true;
    rec.failedPairAttempts = 0;
    rec.devices.push({
      deviceId,
      label: deviceLabel,
      token: remoteToken,
      pairedAt: Date.now(),
      lastSeenAt: Date.now(),
      revoked: false,
    });
    await store.put(sessionId, rec);
    return json({
      ok: true,
      sessionId,
      deviceId,
      remoteToken,
      expiresAt: rec.expiresAt,
      state: rec.hostState,
    });
  }

  // 3) POST /command — Điện thoại gửi lệnh điều khiển (yêu cầu Bearer remoteToken hợp lệ & chưa thu hồi)
  if (action === 'command' && request.method === 'POST') {
    const token = extractBearer(request);
    const sessionId = String(body?.sessionId || '').trim();
    if (!token) return json({ ok: false, error: 'Thiếu mã xác thực thiết bị' }, 401);
    if (!sessionId) return json({ ok: false, error: 'Thiếu mã phiên' }, 400);

    const rec = await store.get(sessionId);
    if (!rec || rec.revoked) return json({ ok: false, error: 'Phiên điều khiển đã bị thu hồi hoặc hết hạn' }, 403);

    const dev = rec.devices.find((d) => !d.revoked && constantTimeEqual(d.token, token));
    if (!dev) return json({ ok: false, error: 'Thiết bị không có quyền hoặc đã bị thu hồi' }, 403);

    const cmd = sanitizeCommand(body?.command);
    if (!cmd) return json({ ok: false, error: 'Lệnh điều khiển không hợp lệ' }, 400);

    const entry = {
      seq: rec.nextSeq,
      deviceId: dev.deviceId,
      command: cmd,
      ts: Date.now(),
    };
    rec.nextSeq += 1;
    dev.lastSeenAt = entry.ts;
    rec.commands.push(entry);
    if (rec.commands.length > MAX_COMMANDS_QUEUE) {
      rec.commands = rec.commands.slice(-MAX_COMMANDS_QUEUE);
    }
    await store.put(sessionId, rec);
    return json({ ok: true, seq: entry.seq, state: rec.hostState });
  }

  // 4) GET /status — Điện thoại lấy trạng thái trình chiếu công khai & kiểm tra thu hồi
  if (action === 'status' && request.method === 'GET') {
    const token = extractBearer(request);
    const sessionId = String(url.searchParams.get('sessionId') || '').trim();
    if (!token) return json({ ok: false, error: 'Thiếu mã xác thực' }, 401);
    const rec = await store.get(sessionId);
    if (!rec || rec.revoked) return json({ ok: false, revoked: true, error: 'Phiên đã bị thu hồi' }, 403);
    const dev = rec.devices.find((d) => !d.revoked && constantTimeEqual(d.token, token));
    if (!dev) return json({ ok: false, revoked: true, error: 'Quyền điều khiển thiết bị đã bị thu hồi' }, 403);
    return json({ ok: true, state: rec.hostState, deviceId: dev.deviceId });
  }

  // 5) POST /poll — Host vừa cập nhật trạng thái công khai vừa nhận lệnh mới từ điện thoại
  if (action === 'poll' && request.method === 'POST') {
    const token = extractBearer(request);
    const sessionId = String(body?.sessionId || '').trim();
    if (!token) return json({ ok: false, error: 'Thiếu host token' }, 401);
    const rec = await store.get(sessionId);
    if (!rec || rec.revoked) return json({ ok: false, error: 'Phiên không tồn tại hoặc đã đóng' }, 403);
    if (!constantTimeEqual(rec.hostToken, token)) return json({ ok: false, error: 'Sai quyền chủ phiên' }, 403);

    const since = Math.max(0, Number(body?.since) || 0);
    if (body?.state) {
      rec.hostState = sanitizePublicHostState(body.state);
      await store.put(sessionId, rec);
    }
    const commands = rec.commands.filter((c) => c.seq > since);
    const devices = rec.devices
      .filter((d) => !d.revoked)
      .map((d) => ({ deviceId: d.deviceId, label: d.label, pairedAt: d.pairedAt, lastSeenAt: d.lastSeenAt }));
    return json({
      ok: true,
      commands,
      devices,
      pairCodeUsed: rec.pairCodeUsed,
      expiresAt: rec.expiresAt,
    });
  }

  // 6) POST /rotate-code — Host tạo mã ghép 1 lần mới để ghép thêm thiết bị
  if (action === 'rotate-code' && request.method === 'POST') {
    const token = extractBearer(request);
    const sessionId = String(body?.sessionId || '').trim();
    if (!token) return json({ ok: false, error: 'Thiếu host token' }, 401);
    const rec = await store.get(sessionId);
    if (!rec || rec.revoked || !constantTimeEqual(rec.hostToken, token)) {
      return json({ ok: false, error: 'Không có quyền tạo mã mới' }, 403);
    }
    rec.pairCode = randomPairCode();
    rec.pairCodeUsed = false;
    rec.failedPairAttempts = 0;
    await store.put(sessionId, rec);
    return json({ ok: true, pairCode: rec.pairCode });
  }

  // 7) POST /revoke — Host thu hồi 1 thiết bị hoặc toàn bộ phiên điều khiển
  if (action === 'revoke' && request.method === 'POST') {
    const token = extractBearer(request);
    const sessionId = String(body?.sessionId || '').trim();
    if (!token) return json({ ok: false, error: 'Thiếu host token' }, 401);
    const rec = await store.get(sessionId);
    if (!rec || !constantTimeEqual(rec.hostToken, token)) {
      return json({ ok: false, error: 'Không có quyền thu hồi' }, 403);
    }
    const targetDeviceId = String(body?.deviceId || '').trim();
    if (body?.revokeAll || !targetDeviceId) {
      rec.revoked = true;
      rec.devices.forEach((d) => { d.revoked = true; });
      await store.put(sessionId, rec);
      return json({ ok: true, revokedAll: true });
    }
    const dev = rec.devices.find((d) => d.deviceId === targetDeviceId);
    if (dev) dev.revoked = true;
    await store.put(sessionId, rec);
    return json({ ok: true, revokedDeviceId: targetDeviceId });
  }

  return json({ ok: false, error: 'Endpoint không tồn tại' }, 404);
}

const workerFallbackStore = createMemoryRelayStore();

export default {
  async fetch(request, env) {
    const store = env?.TEACH_REMOTE_KV ? createKvRelayStore(env.TEACH_REMOTE_KV) : workerFallbackStore;
    return handleTeachRemoteRequest(request, store);
  },
};
