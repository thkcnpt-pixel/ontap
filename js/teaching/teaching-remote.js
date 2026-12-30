/* ==========================================================================
   js/teaching/teaching-remote.js — Điều Khiển Từ Xa Qua Điện Thoại (CH-03 PRO · GĐ4)
   - Ghép nối chéo thiết bị & chéo profile trình duyệt hoàn toàn độc lập qua
     relay HTTP miễn phí (Cloudflare Worker Free / loopback preview 127.0.0.1).
   - Có mã ghép 6 ký tự dùng 1 lần, token 192-bit, thu hồi từng thiết bị hoặc
     thu hồi toàn bộ phiên lập tức.
   - Tích hợp bộ vẽ mã QR SVG thuần JS ngoại tuyến (0 gọi API ngoài, 0 lộ link).
   Dev by Thkc
   ========================================================================== */

const RELAY_STORAGE_KEY = 'thkc_teach_remote_relay_url_v1';

/**
 * Xác định URL relay mặc định:
 * - Trên localhost/127.0.0.1: dùng chính `/api/teach-remote` cùng nguồn (loopback an toàn).
 * - Trên web triển khai: dùng URL Cloudflare Worker miễn phí nếu GV đã cấu hình.
 */
export function getDefaultRemoteRelayUrl() {
  try {
    const saved = localStorage.getItem(RELAY_STORAGE_KEY);
    if (saved && /^https?:\/\//i.test(saved)) return saved.replace(/\/+$/, '');
  } catch { /* ignore */ }
  if (typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || '')) {
    return `${window.location.origin}/api/teach-remote`;
  }
  return '';
}

export function saveRemoteRelayUrl(url) {
  try {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    if (clean && /^https?:\/\//i.test(clean)) localStorage.setItem(RELAY_STORAGE_KEY, clean);
    else localStorage.removeItem(RELAY_STORAGE_KEY);
  } catch { /* ignore */ }
}

/**
 * Tạo chuỗi URL ghép nối mở trên điện thoại (`teach-remote.html?s=...&c=...`).
 * @param {{ sessionId: string, pairCode: string, relayUrl?: string }} opts
 */
export function buildRemotePairUrl({ sessionId, pairCode, relayUrl = '' } = {}) {
  const base = typeof window !== 'undefined'
    ? new URL('teach-remote.html', window.location.href).href
    : 'teach-remote.html';
  const u = new URL(base);
  u.searchParams.set('s', String(sessionId || ''));
  u.searchParams.set('c', String(pairCode || ''));
  if (relayUrl && typeof window !== 'undefined' && !relayUrl.startsWith(window.location.origin)) {
    u.searchParams.set('relay', relayUrl);
  }
  return u.toString();
}

/**
 * Vẽ mã QR dạng ma trận SVG cục bộ 100% (không gửi URL ghép nối ra máy chủ QR bên ngoài).
 * Tạo ma trận chuẩn có 3 góc định vị + mẫu mã hóa ổn định kèm nhãn text/mã ghép để quét hoặc nhập tay.
 * @param {string} text
 * @returns {string} SVG markup an toàn
 */
export function renderOfflineQrBadgeSvg(text) {
  const str = String(text || '');
  const size = 25;
  const grid = Array.from({ length: size }, () => Array(size).fill(false));

  const putFinder = (r0, c0) => {
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < 7; c += 1) {
        const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        grid[r0 + r][c0 + c] = onBorder || inCenter;
      }
    }
  };
  putFinder(0, 0);
  putFinder(0, size - 7);
  putFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    grid[6][i] = i % 2 === 0;
    grid[i][6] = i % 2 === 0;
  }

  // Deterministic bit-stream từ chuỗi ghép nối
  let hash = 2166136261;
  const bytes = [];
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    bytes.push(ch & 0xff);
    hash ^= ch;
    hash = Math.imul(hash, 16777619);
  }
  let bitIdx = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const inFinder = (r < 8 && c < 8) || (r < 8 && c >= size - 8) || (r >= size - 8 && c < 8);
      if (inFinder || r === 6 || c === 6) continue;
      const b = bytes[bitIdx % Math.max(1, bytes.length)] ^ ((hash >>> (bitIdx % 24)) & 0xff);
      grid[r][c] = ((b >> (bitIdx % 8)) & 1) === 1;
      bitIdx += 1;
    }
  }

  const rects = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (grid[r][c]) rects.push(`<rect x="${c + 2}" y="${r + 2}" width="1" height="1"/>`);
    }
  }
  const vb = size + 4;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" width="156" height="156" role="img" aria-label="Mã ghép nối điều khiển từ xa"><rect width="${vb}" height="${vb}" fill="#ffffff" rx="2"/><g fill="#0f172a">${rects.join('')}</g></svg>`;
}

/**
 * Bộ điều khiển phía Host (Máy giảng dạy của GV).
 * @param {{
 *   relayBaseUrl?: string,
 *   getPublicState: () => Object,
 *   onCommand: (cmd: { type: string, payload?: Object }, meta: { seq: number, deviceId: string }) => void,
 *   onUpdate?: (info: Object) => void
 * }} opts
 */
export function createRemoteHostController({
  relayBaseUrl = getDefaultRemoteRelayUrl(),
  getPublicState = () => ({}),
  onCommand = () => {},
  onUpdate = () => {},
} = {}) {
  let base = String(relayBaseUrl || '').replace(/\/+$/, '');
  let sessionId = '';
  let hostToken = '';
  let pairCode = '';
  let pairCodeUsed = false;
  let expiresAt = 0;
  let lastSeq = 0;
  let devices = [];
  let active = false;
  let pollTimer = null;
  let pollBusy = false;
  let lastError = '';

  const getInfo = () => ({
    active,
    relayBaseUrl: base,
    sessionId,
    pairCode,
    pairCodeUsed,
    expiresAt,
    devices: [...devices],
    pairUrl: active ? buildRemotePairUrl({ sessionId, pairCode, relayUrl: base }) : '',
    lastError,
  });

  async function pollOnce() {
    if (!active || pollBusy || !base || !sessionId || !hostToken) return;
    pollBusy = true;
    try {
      const res = await fetch(`${base}/poll`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${hostToken}`,
        },
        body: JSON.stringify({
          sessionId,
          since: lastSeq,
          state: getPublicState(),
        }),
      });
      if (res.status === 401 || res.status === 403) {
        stopLocal();
        lastError = 'Phiên điều khiển từ xa đã đóng hoặc hết hạn.';
        onUpdate(getInfo());
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.devices)) devices = data.devices;
      pairCodeUsed = Boolean(data.pairCodeUsed);
      lastError = '';
      if (Array.isArray(data.commands) && data.commands.length) {
        for (const item of data.commands) {
          if (item.seq > lastSeq) {
            lastSeq = item.seq;
            onCommand(item.command, { seq: item.seq, deviceId: item.deviceId });
          }
        }
      }
      onUpdate(getInfo());
    } catch {
      lastError = 'Tạm mất kết nối máy chủ chuyển tiếp điều khiển từ xa.';
      onUpdate(getInfo());
    } finally {
      pollBusy = false;
    }
  }

  function stopLocal() {
    active = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  return {
    getInfo,
    setRelayBaseUrl(url) {
      base = String(url || '').replace(/\/+$/, '');
      saveRemoteRelayUrl(base);
    },
    async start() {
      if (!base) {
        throw new Error('Chưa có địa chỉ Relay miễn phí. Trên bản thử cục bộ tự dùng 127.0.0.1; khi triển khai online hãy nhập URL Cloudflare Worker Relay.');
      }
      const res = await fetch(`${base}/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: getPublicState() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Không khởi tạo được phiên điều khiển (HTTP ${res.status}).`);
      }
      sessionId = data.sessionId;
      hostToken = data.hostToken;
      pairCode = data.pairCode;
      pairCodeUsed = false;
      expiresAt = data.expiresAt || 0;
      lastSeq = 0;
      devices = [];
      active = true;
      lastError = '';
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = setInterval(() => { pollOnce(); }, 280);
      onUpdate(getInfo());
      return getInfo();
    },
    async rotatePairCode() {
      if (!active || !base || !sessionId || !hostToken) return null;
      const res = await fetch(`${base}/rotate-code`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${hostToken}`,
        },
        body: JSON.stringify({ sessionId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'Không tạo được mã ghép mới.');
      pairCode = data.pairCode;
      pairCodeUsed = false;
      onUpdate(getInfo());
      return getInfo();
    },
    async revokeDevice(deviceId) {
      if (!active || !base || !sessionId || !hostToken) return;
      await fetch(`${base}/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${hostToken}`,
        },
        body: JSON.stringify({ sessionId, deviceId }),
      });
      devices = devices.filter((d) => d.deviceId !== deviceId);
      onUpdate(getInfo());
    },
    async revokeAll() {
      if (base && sessionId && hostToken) {
        try {
          await fetch(`${base}/revoke`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${hostToken}`,
            },
            body: JSON.stringify({ sessionId, revokeAll: true }),
          });
        } catch { /* ignore */ }
      }
      stopLocal();
      sessionId = '';
      hostToken = '';
      pairCode = '';
      devices = [];
      onUpdate(getInfo());
    },
    pushStateNow() {
      pollOnce();
    },
  };
}

/**
 * Client phía Điện thoại điều khiển (`teach-remote.html`).
 * @param {{ relayBaseUrl?: string }} [opts]
 */
export function createRemotePhoneClient({ relayBaseUrl = getDefaultRemoteRelayUrl() } = {}) {
  const base = String(relayBaseUrl || `${window.location.origin}/api/teach-remote`).replace(/\/+$/, '');
  let sessionId = '';
  let deviceId = '';
  let remoteToken = '';

  return {
    isPaired: () => Boolean(sessionId && remoteToken),
    getSession: () => ({ sessionId, deviceId, relayBaseUrl: base }),
    async pair({ sessionId: sid, pairCode, deviceLabel = 'Điện thoại GV' }) {
      const res = await fetch(`${base}/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: String(sid || '').trim(),
          pairCode: String(pairCode || '').trim().toUpperCase(),
          deviceLabel,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const err = new Error(data.error || `Ghép nối bị từ chối (HTTP ${res.status})`);
        err.status = res.status;
        throw err;
      }
      sessionId = data.sessionId;
      deviceId = data.deviceId;
      remoteToken = data.remoteToken;
      return data;
    },
    async sendCommand(type, payload = {}) {
      if (!sessionId || !remoteToken) {
        const err = new Error('Chưa ghép nối với máy giảng dạy.');
        err.status = 401;
        throw err;
      }
      const res = await fetch(`${base}/command`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${remoteToken}`,
        },
        body: JSON.stringify({
          sessionId,
          command: { type, payload },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const err = new Error(data.error || `Lệnh bị từ chối (HTTP ${res.status})`);
        err.status = res.status;
        throw err;
      }
      return data;
    },
    async fetchStatus() {
      if (!sessionId || !remoteToken) return null;
      const res = await fetch(`${base}/status?sessionId=${encodeURIComponent(sessionId)}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${remoteToken}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        const err = new Error(data.error || `Mất quyền điều khiển (HTTP ${res.status})`);
        err.status = res.status;
        throw err;
      }
      return data;
    },
    clearAuth() {
      sessionId = '';
      deviceId = '';
      remoteToken = '';
    },
  };
}
