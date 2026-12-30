/* ==========================================================================
   js/teaching/teaching-offline.js — Gói Dạy Học Ngoại Tuyến cho GV (CH-03)
   - Kiểm tra tài nguyên bài giảng (câu hỏi, lời giải, ghi chú, nét vẽ, ảnh,
     video, công thức KaTeX, tệp .ggb nội bộ và runtime GeoGebra tương tác).
   - Báo tiến độ, kiểm tra quota bộ nhớ thiết bị, cảnh báo cụ thể các link
     ngoài không hỗ trợ ngoại tuyến (YouTube/Vimeo, geogebra.org/m/...).
   - Chỉ báo "Sẵn sàng dạy ngoại tuyến" khi ĐỦ 100% tài nguyên cần thiết và
     đã xác minh thực sự có trong Cache Storage + IndexedDB.
   - Không thay hình tĩnh: làm nóng và kiểm định runtime GeoGebra tương tác thật.
   Dev by Thkc
   ========================================================================== */

import { parseSafeGeoGebraConfig, parseSafeVideoSource, sanitizeImageUrl } from './teaching-model.js';
import { saveTeacherDeck, saveDeckOfflineMeta, getDeckOfflineMeta, getLocalMediaBlob } from './teaching-store.js';

export const TEACH_OFFLINE_CACHE = 'thkc-teach-offline-v1';
export const GGB_RUNTIME_CACHE = 'thkc-ggb-runtime-v1';
const GGB_TOOLKIT_META_KEY = 'thkc_ggb_toolkit_meta_v1';

const SHELL_OFFLINE_URLS = [
  './index.html',
  './teach-screen.html',
  './teach-remote.html',
  './geogebra.html',
  './css/variables.css',
  './css/base.css',
  './css/layout.css',
  './css/components.css',
  './css/teacher.css',
  './css/teaching.css',
  './js/core/dom.js',
  './js/core/state.js',
  './js/ui/geogebra-modal.js',
  './js/teaching/teaching-model.js',
  './js/teaching/teaching-store.js',
  './js/teaching/teaching-sync.js',
  './js/teaching/teaching-board.js',
  './js/teaching/teaching-stage.js',
  './js/teaching/teaching-offline.js',
  './js/teaching/teaching-ggb-library.js',
  './js/teaching/teaching-pdf.js',
  './js/teaching/teaching-remote.js',
  './js/teaching/teaching-ui.js',
  './js/teaching/teach-screen-entry.js',
  './js/teaching/teach-remote-entry.js',
];

const KATEX_OFFLINE_URLS = [
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/KaTeX_Main-Regular.woff2',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/KaTeX_Math-Italic.woff2',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/KaTeX_Size1-Regular.woff2',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/KaTeX_Size2-Regular.woff2',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/KaTeX_AMS-Regular.woff2',
];

const INTERNAL_GGB_RE = /^assets\/geogebra\/[a-zA-Z0-9_/-]+\.ggb$/;
const MIN_FREE_QUOTA_BYTES = 45 * 1024 * 1024; // Cảnh báo nếu trống < 45MB

function isSameOriginUrl(rawUrl) {
  const clean = String(rawUrl || '').trim();
  if (!clean) return false;
  if (/^data:|^blob:/i.test(clean)) return true;
  if (typeof window === 'undefined' || !window.location?.origin) {
    return !/^https?:\/\//i.test(clean);
  }
  try {
    const resolved = new URL(clean, window.location.href);
    return resolved.origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Kiểm kê toàn bộ tài nguyên cần cho 1 bài giảng và tách rõ phần hỗ trợ ngoại tuyến
 * với các liên kết ngoài không thể dùng ngoại tuyến.
 * @param {Object} deck
 * @returns {{
 *   ggbFiles: Array<{ file: string, app: 'classic'|'3d', slideIndex: number, slideTitle: string }>,
 *   ggbApps: Array<'classic'|'3d'>,
 *   imageUrls: Array<{ url: string, slideIndex: number, slideTitle: string }>,
 *   videoUrls: Array<{ url: string, slideIndex: number, slideTitle: string }>,
 *   localBlobKeys: Array<{ key: string, kind: 'image'|'video', slideIndex: number, slideTitle: string }>,
 *   unsupportedExternal: Array<{ slideIndex: number, slideTitle: string, kind: string, url: string, reason: string }>
 * }}
 */
export function analyzeDeckOfflineRequirements(deck) {
  const slides = Array.isArray(deck?.slides) ? deck.slides : [];
  const ggbMap = new Map();
  const ggbAppsSet = new Set();
  const imgSet = new Map();
  const vidSet = new Map();
  const localBlobKeys = [];
  const unsupportedExternal = [];

  slides.forEach((slide, idx) => {
    const slideTitle = String(slide?.title || `Trang ${idx + 1}`);

    // 1) Ảnh chính trên slide
    if (slide?.imageBlobKey) {
      localBlobKeys.push({ key: slide.imageBlobKey, kind: 'image', slideIndex: idx, slideTitle });
    } else if (slide?.image) {
      const safe = sanitizeImageUrl(slide.image);
      if (safe && !/^data:|^blob:/i.test(safe)) {
        if (!imgSet.has(safe)) imgSet.set(safe, { url: safe, slideIndex: idx, slideTitle });
      }
    }

    // 2) Ảnh trong phương án câu hỏi
    if (Array.isArray(slide?.options)) {
      slide.options.forEach((opt) => {
        const safe = sanitizeImageUrl(opt?.image || '');
        if (safe && !/^data:|^blob:/i.test(safe)) {
          if (!imgSet.has(safe)) imgSet.set(safe, { url: safe, slideIndex: idx, slideTitle });
        }
      });
    }

    // 3) Video trên trang lý thuyết
    if (slide?.videoBlobKey) {
      localBlobKeys.push({ key: slide.videoBlobKey, kind: 'video', slideIndex: idx, slideTitle });
    } else if (slide?.videoUrl) {
      const vInfo = parseSafeVideoSource(slide.videoUrl);
      if (vInfo.kind === 'embed') {
        unsupportedExternal.push({
          slideIndex: idx,
          slideTitle,
          kind: 'video_external',
          url: slide.videoUrl,
          reason: `Video nhúng ngoài (${vInfo.label}) không hỗ trợ phát ngoại tuyến; hãy tải tệp video cục bộ nếu cần chiếu không mạng.`,
        });
      } else if (vInfo.kind === 'video' && !/^blob:/i.test(vInfo.src)) {
        if (isSameOriginUrl(vInfo.src)) {
          if (!vidSet.has(vInfo.src)) vidSet.set(vInfo.src, { url: vInfo.src, slideIndex: idx, slideTitle });
        } else {
          unsupportedExternal.push({
            slideIndex: idx,
            slideTitle,
            kind: 'video_external',
            url: slide.videoUrl,
            reason: 'Liên kết video máy chủ ngoài không đảm bảo tải/phát ngoại tuyến; hãy dùng tệp video cục bộ.',
          });
        }
      }
    }

    // 4) GeoGebra (hỗ trợ nhiều hình/câu `ggbFigures` + hình dựng base64 + kho mô hình thật + tệp .ggb nội bộ)
    const rawFigList = Array.isArray(slide?.ggbFigures) && slide.ggbFigures.length
      ? slide.ggbFigures
      : (slide?.geogebra ? [slide.geogebra] : []);

    for (const rawFig of rawFigList) {
      if (!rawFig) continue;
      if ((rawFig.kind === 'preset' || rawFig.kind === 'blank') && !rawFig.file && !rawFig.base64) {
        ggbAppsSet.add(rawFig.app === '3d' ? '3d' : 'classic');
        continue;
      }
      const ggb = parseSafeGeoGebraConfig(rawFig);
      if (!ggb) continue;
      if (ggb.kind === 'inline' && ggb.base64) {
        ggbAppsSet.add(ggb.app);
      } else if (INTERNAL_GGB_RE.test(ggb.file)) {
        const key = `${ggb.file}::${ggb.app}`;
        if (!ggbMap.has(key)) {
          ggbMap.set(key, { file: ggb.file, app: ggb.app, slideIndex: idx, slideTitle });
        }
        ggbAppsSet.add(ggb.app);
      } else if (/^https?:\/\/.*geogebra\.org\//i.test(ggb.file) || /^https?:\/\/.*geogebra\.org\//i.test(ggb.viewerUrl)) {
        unsupportedExternal.push({
          slideIndex: idx,
          slideTitle,
          kind: 'geogebra_external',
          url: ggb.file,
          reason: 'Link GeoGebra trực tuyến (geogebra.org/m/...) chạy iframe ngoài nguồn nên không dùng được ngoại tuyến; hãy dựng hình trực tiếp hoặc dùng tệp .ggb nội bộ (assets/geogebra/...).',
        });
      } else {
        unsupportedExternal.push({
          slideIndex: idx,
          slideTitle,
          kind: 'geogebra_invalid',
          url: ggb.file,
          reason: 'Đường dẫn GeoGebra không phải tệp .ggb nội bộ hợp lệ (assets/geogebra/*.ggb).',
        });
      }
    }
  });

  let inlineGgbCount = 0;
  slides.forEach((s) => {
    const list = Array.isArray(s?.ggbFigures) && s.ggbFigures.length ? s.ggbFigures : (s?.geogebra ? [s.geogebra] : []);
    list.forEach((f) => {
      if (f && (f.base64 || f.kind === 'preset' || f.kind === 'blank')) inlineGgbCount += 1;
    });
  });

  return {
    ggbFiles: [...ggbMap.values()],
    inlineGgbCount,
    ggbApps: [...ggbAppsSet],
    imageUrls: [...imgSet.values()],
    videoUrls: [...vidSet.values()],
    localBlobKeys,
    unsupportedExternal,
  };
}

/**
 * Đọc dung lượng & hạn mức lưu trữ thiết bị (StorageManager API).
 * @returns {Promise<{ supported: boolean, usageBytes: number, quotaBytes: number, freeBytes: number, percent: number, lowSpace: boolean, persisted: boolean }>}
 */
export async function readStorageQuota() {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return { supported: false, usageBytes: 0, quotaBytes: 0, freeBytes: 0, percent: 0, lowSpace: false, persisted: false };
  }
  try {
    const est = await navigator.storage.estimate();
    const usageBytes = Number(est?.usage) || 0;
    const quotaBytes = Number(est?.quota) || 0;
    const freeBytes = Math.max(0, quotaBytes - usageBytes);
    const percent = quotaBytes > 0 ? Math.min(100, Math.round((usageBytes / quotaBytes) * 1000) / 10) : 0;
    const persisted = typeof navigator.storage.persisted === 'function'
      ? Boolean(await navigator.storage.persisted().catch(() => false))
      : false;
    return {
      supported: true,
      usageBytes,
      quotaBytes,
      freeBytes,
      percent,
      lowSpace: quotaBytes > 0 && freeBytes < MIN_FREE_QUOTA_BYTES,
      persisted,
    };
  } catch {
    return { supported: false, usageBytes: 0, quotaBytes: 0, freeBytes: 0, percent: 0, lowSpace: false, persisted: false };
  }
}

export function formatBytesCompact(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Đảm bảo Service Worker của ứng dụng đã cài đặt và ở trạng thái `activated`
 * để mọi iframe mới (kể cả `geogebra.html?warmup=1`) được SW kiểm soát và lưu cache.
 * @returns {Promise<{ supported: boolean, active: boolean, controlled: boolean }>}
 */
export async function ensureServiceWorkerReady() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return { supported: false, active: false, controlled: false };
  }
  try {
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      reg = await navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' });
    }
    const readyReg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error('Hết thời gian chờ Service Worker')), 8000)),
    ]);
    if (readyReg?.waiting) {
      readyReg.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    return {
      supported: true,
      active: Boolean(readyReg?.active),
      controlled: Boolean(navigator.serviceWorker.controller),
    };
  } catch {
    return {
      supported: true,
      active: false,
      controlled: Boolean(navigator.serviceWorker?.controller),
    };
  }
}

async function fetchAndCacheUrl(cache, url, { allowOpaque = false } = {}) {
  const req = new Request(url, {
    mode: allowOpaque ? 'no-cors' : 'cors',
    cache: 'no-cache',
  });
  const res = await fetch(req);
  if (!res) throw new Error('Không nhận được phản hồi');
  if (res.ok || (allowOpaque && res.type === 'opaque')) {
    await cache.put(url, res.clone());
    return { ok: true, opaque: res.type === 'opaque' };
  }
  throw new Error(`HTTP ${res.status}`);
}

async function isUrlInAnyCache(url, { ignoreSearch = false } = {}) {
  if (typeof caches === 'undefined') return false;
  try {
    const m = await caches.match(url, { ignoreSearch });
    return Boolean(m);
  } catch {
    return false;
  }
}

/**
 * Kiểm tra xem runtime GeoGebra tương tác có đủ thành phần cốt lõi trong `thkc-ggb-runtime-v1`
 * (hoặc bất kỳ cache nào của SW) để chạy ngoại tuyến thật hay không.
 * @returns {Promise<{ ok: boolean, hasDeploy: boolean, hasCoreJs: boolean, hasCss: boolean, deferredCount: number, totalCached: number, versionBase: string, hashId: string }>}
 */
export async function inspectGeoGebraRuntimeCache() {
  if (typeof caches === 'undefined') {
    return { ok: false, hasDeploy: false, hasCoreJs: false, hasCss: false, deferredCount: 0, totalCached: 0, versionBase: '', hashId: '' };
  }
  const urls = new Set();
  try {
    const keys = await caches.keys();
    for (const k of keys) {
      if (k !== GGB_RUNTIME_CACHE && !k.endsWith('-runtime')) continue;
      const cache = await caches.open(k);
      const reqs = await cache.keys();
      for (const req of reqs) {
        if (/geogebra\.org/i.test(req.url)) urls.add(req.url);
      }
    }
  } catch { /* ignore */ }

  const list = [...urls];
  const hasDeploy = list.some((u) => /deployggb\.js/i.test(u));
  const coreEntry = list.find((u) => /\/web3d\/[A-F0-9]{16,}\.cache\.js/i.test(u)) || '';
  const hasCoreJs = Boolean(coreEntry);
  const hasCss = list.some((u) => /\/css\/bundles\/.*bundle\.css/i.test(u));
  const deferredList = list.filter((u) => /\/web3d\/deferredjs\/[A-F0-9]{16,}\/\d+\.cache\.js/i.test(u));

  let versionBase = '';
  let ggbVersion = '';
  let hashId = '';
  const m = coreEntry.match(/^(https:\/\/[^/]+\/apps\/([^/]+))\/web3d\/([A-F0-9]{16,})\.cache\.js/i)
    || (deferredList[0] || '').match(/^(https:\/\/[^/]+\/apps\/([^/]+))\/web3d\/deferredjs\/([A-F0-9]{16,})\/\d+\.cache\.js/i);
  if (m) {
    versionBase = m[1];
    ggbVersion = m[2];
    hashId = m[3];
  }

  return {
    ok: hasDeploy && hasCoreJs && hasCss,
    hasDeploy,
    hasCoreJs,
    hasCss,
    deferredCount: deferredList.length,
    totalCached: list.length,
    versionBase,
    ggbVersion,
    hashId,
  };
}

function readToolkitMeta() {
  try {
    const raw = localStorage.getItem(GGB_TOOLKIT_META_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeToolkitMeta(meta) {
  try {
    localStorage.setItem(GGB_TOOLKIT_META_KEY, JSON.stringify(meta));
  } catch { /* ignore */ }
}

/**
 * Kiểm tra trạng thái bộ công cụ GeoGebra dùng chung (dựng mới 2D & 3D ngoại tuyến, không cần .ggb).
 * Đối chiếu thực tế Cache Storage + Service Worker + phiên bản runtime đã lưu trên máy.
 */
export async function inspectGeoGebraToolkitCache() {
  const runtime = await inspectGeoGebraRuntimeCache();
  const hasGgbHtml = await isUrlInAnyCache('./geogebra.html', { ignoreSearch: true })
    || await isUrlInAnyCache('geogebra.html', { ignoreSearch: true });
  const hasVarsCss = await isUrlInAnyCache('./css/variables.css', { ignoreSearch: true });
  const hasShell = hasGgbHtml && hasVarsCss;
  const swActive = Boolean(
    typeof navigator !== 'undefined'
    && navigator.serviceWorker
    && (await navigator.serviceWorker.getRegistration())?.active
  );
  const meta = readToolkitMeta();
  const metaMatchesRuntime = Boolean(
    meta
    && runtime.hashId
    && meta.hashId === runtime.hashId
    && (!meta.ggbVersion || meta.ggbVersion === runtime.ggbVersion)
  );
  const appsWarmed = metaMatchesRuntime && Array.isArray(meta.appsWarmed) ? meta.appsWarmed : [];
  const ready2d = Boolean(runtime.ok && hasShell && swActive && (appsWarmed.includes('classic') || runtime.deferredCount >= 6));
  const ready3d = Boolean(runtime.ok && hasShell && swActive && appsWarmed.includes('3d'));

  const missingReasons = [];
  if (!swActive) missingReasons.push('Service Worker chưa kích hoạt');
  if (!hasShell) missingReasons.push('Thiếu trang geogebra.html / CSS trong bộ đệm');
  if (!runtime.hasDeploy) missingReasons.push('Thiếu deployggb.js');
  if (!runtime.hasCoreJs) missingReasons.push('Thiếu gói lõi web3d (.cache.js)');
  if (!runtime.hasCss) missingReasons.push('Thiếu CSS giao diện GeoGebra');
  if (runtime.ok && !ready2d) missingReasons.push('Chưa nạp xong bộ công cụ 2D/Đồ thị');
  if (runtime.ok && !ready3d) missingReasons.push('Chưa nạp xong bộ công cụ 3D');

  return {
    ready: ready2d && ready3d,
    ready2d,
    ready3d,
    swActive,
    hasShell,
    ggbVersion: runtime.ggbVersion || meta?.ggbVersion || '',
    hashId: runtime.hashId || '',
    totalCached: runtime.totalCached,
    deferredCount: runtime.deferredCount,
    warmedAt: metaMatchesRuntime ? (meta?.warmedAt || 0) : 0,
    missingReasons,
  };
}

/**
 * Làm nóng runtime GeoGebra tương tác thật qua iframe ẩn `geogebra.html?warmup=1`
 * (hỗ trợ cả chế độ có file `.ggb` lẫn chế độ rỗng `mode=blank` để dựng mới 2D/3D ngoại tuyến).
 * @param {{ file?: string, mode?: 'file'|'blank', app: 'classic'|'3d', timeoutMs?: number }} opts
 */
async function warmGeoGebraRuntimeViaIframe({ file = '', mode = 'file', app = 'classic', timeoutMs = 28000 }) {
  if (typeof document === 'undefined') {
    throw new Error('Môi trường không hỗ trợ DOM để làm nóng GeoGebra.');
  }

  const viewerUrl = mode === 'blank' || !file
    ? `geogebra.html?mode=blank&app=${encodeURIComponent(app)}&title=${encodeURIComponent('Nạp công cụ GeoGebra')}&warmup=1&embed=1`
    : `geogebra.html?file=${encodeURIComponent(file)}&app=${encodeURIComponent(app)}&title=${encodeURIComponent('Nạp ngoại tuyến GeoGebra')}&warmup=1`;

  await new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.src = viewerUrl;
    iframe.title = 'Nạp bộ đệm GeoGebra ngoại tuyến';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:680px;height:480px;opacity:0;pointer-events:none;border:0;';

    let settled = false;
    const cleanup = () => {
      window.removeEventListener('message', onMsg);
      clearTimeout(timer);
      iframe.remove();
    };

    const onMsg = (ev) => {
      if (ev.origin !== window.location.origin) return;
      if (ev.source !== iframe.contentWindow) return;
      if (ev.data?.type === 'ggb-warmup-ready') {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(ev.data);
      } else if (ev.data?.type === 'ggb-warmup-error') {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(ev.data?.message || 'Lỗi nạp runtime GeoGebra'));
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Hết thời gian nạp runtime GeoGebra (${app}).`));
    }, timeoutMs);

    window.addEventListener('message', onMsg);
    document.body.appendChild(iframe);
  });

  // Bổ sung lõi web3d (<HASH>.cache.js, web3d.nocache.js) và các deferredjs chunk (1..16)
  // để tương tác kéo điểm/slider/công cụ offline không thiếu bất kỳ mảnh mã nào
  const inv = await inspectGeoGebraRuntimeCache();
  if (inv.versionBase && inv.hashId && typeof caches !== 'undefined') {
    const ggbCache = await caches.open(GGB_RUNTIME_CACHE);
    const coreCandidates = [
      'https://www.geogebra.org/apps/deployggb.js',
      `${inv.versionBase}/web3d/web3d.nocache.js`,
      `${inv.versionBase}/web3d/${inv.hashId}.cache.js`,
      `${inv.versionBase}/web3d/js/properties_keys_vi.js`,
      `${inv.versionBase}/web3d/js/properties_strings_vi.js`,
    ];
    const deferredCandidates = [];
    for (let i = 1; i <= 24; i += 1) {
      deferredCandidates.push(`${inv.versionBase}/web3d/deferredjs/${inv.hashId}/${i}.cache.js`);
    }

    const cacheUrlSafe = async (u, allowOpaque = false) => {
      if (await ggbCache.match(u)) return;
      try {
        const res = await fetch(u, { mode: 'cors' });
        if (res && res.ok) {
          await ggbCache.put(u, res.clone());
          return;
        }
      } catch { /* fallback no-cors nếu cần */ }
      if (allowOpaque) {
        try {
          const res = await fetch(u, { mode: 'no-cors' });
          if (res && (res.ok || res.type === 'opaque')) {
            await ggbCache.put(u, res.clone());
          }
        } catch { /* ignore */ }
      }
    };

    await Promise.all([
      ...coreCandidates.map((u) => cacheUrlSafe(u, true)),
      ...deferredCandidates.map((u) => cacheUrlSafe(u, false)),
    ]);
  }
}

/**
 * Kiểm định thực tế trạng thái sẵn sàng ngoại tuyến của 1 bài giảng từ Cache Storage & IndexedDB.
 * Không tin mù vào cờ cũ — luôn đối chiếu trực tiếp bộ đệm thực.
 * @param {string} teacherUid
 * @param {Object} deck
 */
export async function verifyDeckOfflineReadiness(teacherUid, deck) {
  const req = analyzeDeckOfflineRequirements(deck);
  const quota = await readStorageQuota();
  const missingAssets = [];

  // 1) Kiểm tra vỏ trình chiếu & script giảng dạy
  let shellOkCount = 0;
  for (const url of SHELL_OFFLINE_URLS) {
    if (await isUrlInAnyCache(url, { ignoreSearch: true })) {
      shellOkCount += 1;
    } else {
      missingAssets.push({
        slideIndex: -1,
        slideTitle: 'Khung trình chiếu',
        kind: 'shell',
        url,
        reason: 'Chưa lưu tệp giao diện/trình chiếu ngoại tuyến.',
      });
    }
  }

  // 2) Kiểm tra KaTeX cốt lõi
  let katexMissing = 0;
  for (const url of KATEX_OFFLINE_URLS.slice(0, 3)) {
    if (!(await isUrlInAnyCache(url, { ignoreSearch: false }))) {
      katexMissing += 1;
    }
  }
  if (katexMissing > 0) {
    missingAssets.push({
      slideIndex: -1,
      slideTitle: 'Công thức toán KaTeX',
      kind: 'katex',
      url: 'katex@0.16.11',
      reason: `Thiếu ${katexMissing}/3 tệp lõi KaTeX trong bộ đệm.`,
    });
  }

  // 3) Kiểm tra ảnh/video cục bộ trong IndexedDB
  for (const blobItem of req.localBlobKeys) {
    const blob = await getLocalMediaBlob(teacherUid, blobItem.key);
    if (!blob) {
      missingAssets.push({
        slideIndex: blobItem.slideIndex,
        slideTitle: blobItem.slideTitle,
        kind: blobItem.kind,
        url: blobItem.key,
        reason: `Tệp ${blobItem.kind === 'video' ? 'video' : 'ảnh'} cục bộ không còn trong bộ nhớ thiết bị.`,
      });
    }
  }

  // 4) Kiểm tra ảnh URL trong cache
  for (const img of req.imageUrls) {
    if (!(await isUrlInAnyCache(img.url, { ignoreSearch: isSameOriginUrl(img.url) }))) {
      missingAssets.push({
        slideIndex: img.slideIndex,
        slideTitle: img.slideTitle,
        kind: 'image',
        url: img.url,
        reason: 'Chưa lưu ảnh vào bộ đệm ngoại tuyến.',
      });
    }
  }

  // 5) Kiểm tra video cùng nguồn trong cache
  for (const vid of req.videoUrls) {
    if (!(await isUrlInAnyCache(vid.url, { ignoreSearch: true }))) {
      missingAssets.push({
        slideIndex: vid.slideIndex,
        slideTitle: vid.slideTitle,
        kind: 'video',
        url: vid.url,
        reason: 'Chưa lưu video vào bộ đệm ngoại tuyến.',
      });
    }
  }

  // 6) Kiểm tra tệp .ggb, hình dựng cục bộ base64 & runtime GeoGebra tương tác thật
  let ggbRuntime = { ok: true, hasDeploy: false, hasCoreJs: false, hasCss: false, deferredCount: 0, totalCached: 0 };
  if (req.ggbFiles.length > 0 || req.inlineGgbCount > 0) {
    for (const g of req.ggbFiles) {
      if (!(await isUrlInAnyCache(`./${g.file}`, { ignoreSearch: true })) && !(await isUrlInAnyCache(g.file, { ignoreSearch: true }))) {
        missingAssets.push({
          slideIndex: g.slideIndex,
          slideTitle: g.slideTitle,
          kind: 'ggb_file',
          url: g.file,
          reason: 'Chưa tải tệp mô hình .ggb vào bộ đệm.',
        });
      }
    }
    ggbRuntime = await inspectGeoGebraRuntimeCache();
    const toolkit = await inspectGeoGebraToolkitCache();
    const needs3d = req.ggbApps.includes('3d');
    if (!ggbRuntime.ok || (needs3d && !toolkit.ready3d)) {
      missingAssets.push({
        slideIndex: req.ggbFiles[0]?.slideIndex ?? 0,
        slideTitle: needs3d ? 'Runtime GeoGebra tương tác (2D/3D)' : 'Runtime GeoGebra tương tác',
        kind: 'ggb_runtime',
        url: 'https://www.geogebra.org/apps/deployggb.js',
        reason: needs3d && ggbRuntime.ok
          ? 'Chưa lưu đủ bộ mã GeoGebra 3D trong bộ đệm thiết bị.'
          : 'Chưa lưu đủ bộ mã runtime GeoGebra tương tác trong bộ đệm.',
      });
    }
  }

  const prevMeta = await getDeckOfflineMeta(teacherUid, deck.id);
  const swActive = Boolean(typeof navigator !== 'undefined' && navigator.serviceWorker && (await navigator.serviceWorker.getRegistration())?.active);

  let status = 'not_downloaded';
  if (missingAssets.length === 0 && swActive) {
    status = req.unsupportedExternal.length > 0 ? 'partial' : 'ready';
  } else if (prevMeta?.downloadedAt || missingAssets.length < SHELL_OFFLINE_URLS.length) {
    status = 'incomplete';
  }

  const report = {
    deckId: deck.id,
    teacherUid,
    status,
    downloadedAt: prevMeta?.downloadedAt || 0,
    checkedAt: Date.now(),
    swActive,
    shellCount: shellOkCount,
    shellTotal: SHELL_OFFLINE_URLS.length,
    ggbFileCount: req.ggbFiles.length,
    ggbApps: req.ggbApps,
    ggbRuntime,
    imageCount: req.imageUrls.length + req.localBlobKeys.filter((b) => b.kind === 'image').length,
    videoCount: req.videoUrls.length + req.localBlobKeys.filter((b) => b.kind === 'video').length,
    missingAssets,
    unsupportedExternal: req.unsupportedExternal,
    quota,
  };

  if (prevMeta?.downloadedAt || status === 'ready' || status === 'partial') {
    await saveDeckOfflineMeta(teacherUid, deck.id, report);
  }
  return report;
}

/**
 * Tải & kiểm định trọn gói ngoại tuyến cho 1 bài giảng theo GV.
 * @param {{
 *   teacherUid: string,
 *   deck: Object,
 *   onProgress?: (p: { done: number, total: number, percent: number, label: string }) => void
 * }} opts
 */
export async function downloadDeckForOffline({ teacherUid, deck, onProgress = () => {} }) {
  if (!deck || !Array.isArray(deck.slides)) {
    throw new Error('Bài giảng không hợp lệ.');
  }

  const req = analyzeDeckOfflineRequirements(deck);
  const totalSteps =
    3 + // lưu deck + kiểm tra quota + kích hoạt SW
    SHELL_OFFLINE_URLS.length +
    KATEX_OFFLINE_URLS.length +
    req.imageUrls.length +
    req.videoUrls.length +
    req.ggbFiles.length +
    req.ggbApps.length + // làm nóng runtime cho từng mode (classic/3d)
    1; // bước kiểm định cuối

  let done = 0;
  const emit = (label) => {
    const percent = Math.min(100, Math.round((done / Math.max(1, totalSteps)) * 100));
    onProgress({ done, total: totalSteps, percent, label });
  };

  // Bước 1: Kiểm tra quota & xin lưu bền (persist)
  emit('Đang kiểm tra dung lượng bộ nhớ thiết bị...');
  const preQuota = await readStorageQuota();
  if (preQuota.supported && preQuota.quotaBytes > 0 && preQuota.freeBytes < 10 * 1024 * 1024) {
    throw new Error(`Bộ nhớ thiết bị còn quá ít (${formatBytesCompact(preQuota.freeBytes)}). Hãy giải phóng dung lượng trước khi tải bài ngoại tuyến.`);
  }
  try { await navigator.storage?.persist?.(); } catch { /* ignore */ }
  done += 1;

  // Bước 2: Lưu bền toàn bộ nội dung bài giảng, lời giải, ghi chú & nét vẽ vào IndexedDB theo GV
  emit('Đang lưu bền nội dung bài giảng, lời giải, ghi chú & nét vẽ...');
  await saveTeacherDeck(teacherUid, deck);
  done += 1;

  // Bước 3: Đảm bảo Service Worker hoạt động
  emit('Đang kích hoạt Service Worker ngoại tuyến...');
  const sw = await ensureServiceWorkerReady();
  done += 1;

  if (typeof caches === 'undefined') {
    throw new Error('Trình duyệt không hỗ trợ Cache Storage để lưu gói dạy học ngoại tuyến.');
  }
  const offlineCache = await caches.open(TEACH_OFFLINE_CACHE);
  const failedItems = [];

  // Bước 4: Cache toàn bộ app shell trình chiếu & viết bảng
  for (const url of SHELL_OFFLINE_URLS) {
    emit(`Đang lưu khung trình chiếu (${url.split('/').pop()})...`);
    try {
      await fetchAndCacheUrl(offlineCache, url, { allowOpaque: false });
    } catch (err) {
      failedItems.push({ slideIndex: -1, slideTitle: 'Khung trình chiếu', kind: 'shell', url, reason: err?.message || 'Lỗi tải tệp' });
    }
    done += 1;
  }

  // Bước 5: Cache KaTeX (công thức toán)
  for (const url of KATEX_OFFLINE_URLS) {
    emit('Đang lưu thư viện công thức KaTeX...');
    try {
      if (!(await isUrlInAnyCache(url, { ignoreSearch: false }))) {
        await fetchAndCacheUrl(offlineCache, url, { allowOpaque: true });
      }
    } catch (err) {
      failedItems.push({ slideIndex: -1, slideTitle: 'Công thức KaTeX', kind: 'katex', url, reason: err?.message || 'Lỗi tải KaTeX' });
    }
    done += 1;
  }

  // Bước 6: Cache ảnh của các trang
  for (const img of req.imageUrls) {
    emit(`Đang lưu ảnh Trang ${img.slideIndex + 1}...`);
    try {
      const allowOpaque = !isSameOriginUrl(img.url);
      await fetchAndCacheUrl(offlineCache, img.url, { allowOpaque });
    } catch (err) {
      failedItems.push({ slideIndex: img.slideIndex, slideTitle: img.slideTitle, kind: 'image', url: img.url, reason: `Không tải được ảnh (${err?.message || 'lỗi mạng/CORS'}).` });
    }
    done += 1;
  }

  // Bước 7: Cache video cùng nguồn
  for (const vid of req.videoUrls) {
    emit(`Đang lưu video Trang ${vid.slideIndex + 1}...`);
    try {
      await fetchAndCacheUrl(offlineCache, vid.url, { allowOpaque: false });
    } catch (err) {
      failedItems.push({ slideIndex: vid.slideIndex, slideTitle: vid.slideTitle, kind: 'video', url: vid.url, reason: `Không tải được video (${err?.message || 'lỗi mạng'}).` });
    }
    done += 1;
  }

  // Bước 8: Tải & lưu từng tệp .ggb nội bộ
  for (const g of req.ggbFiles) {
    emit(`Đang tải mô hình GeoGebra Trang ${g.slideIndex + 1} (${g.file.split('/').pop()})...`);
    try {
      await fetchAndCacheUrl(offlineCache, `./${g.file}`, { allowOpaque: false });
    } catch (err) {
      failedItems.push({ slideIndex: g.slideIndex, slideTitle: g.slideTitle, kind: 'ggb_file', url: g.file, reason: `Không tải được tệp .ggb (${err?.message || 'lỗi tải'}).` });
    }
    done += 1;
  }

  // Bước 9: Làm nóng runtime GeoGebra tương tác thật cho từng chế độ (classic / 3d)
  if (req.ggbApps.length > 0) {
    if (!sw.active) {
      failedItems.push({
        slideIndex: req.ggbFiles[0]?.slideIndex ?? 0,
        slideTitle: 'Runtime GeoGebra',
        kind: 'ggb_runtime',
        url: 'service-worker.js',
        reason: 'Service Worker chưa kích hoạt nên không thể lưu bộ runtime GeoGebra tương tác ngoại tuyến.',
      });
      done += req.ggbApps.length;
    } else {
      for (const appMode of req.ggbApps) {
        const sample = req.ggbFiles.find((g) => g.app === appMode) || null;
        const sampleFailed = sample ? failedItems.some((f) => f.kind === 'ggb_file' && f.url === sample.file) : false;
        emit(`Đang nạp & lưu runtime GeoGebra tương tác (${appMode === '3d' ? '3D' : '2D/Classic'})...`);
        if (!sampleFailed) {
          try {
            await warmGeoGebraRuntimeViaIframe({
              file: sample?.file || '',
              mode: sample ? 'file' : 'blank',
              app: appMode,
            });
            const rtNow = await inspectGeoGebraRuntimeCache();
            if (rtNow.ok && rtNow.hashId) {
              const prev = readToolkitMeta();
              const prevApps = prev?.hashId === rtNow.hashId && Array.isArray(prev.appsWarmed) ? prev.appsWarmed : [];
              const nextApps = [...new Set([...prevApps, appMode])];
              writeToolkitMeta({
                ggbVersion: rtNow.ggbVersion,
                hashId: rtNow.hashId,
                appsWarmed: nextApps,
                warmedAt: Date.now(),
              });
            }
          } catch (err) {
            failedItems.push({
              slideIndex: sample?.slideIndex ?? 0,
              slideTitle: `Runtime GeoGebra (${appMode})`,
              kind: 'ggb_runtime',
              url: 'https://www.geogebra.org/apps/deployggb.js',
              reason: err?.message || 'Không nạp đủ runtime GeoGebra tương tác.',
            });
          }
        }
        done += 1;
      }
    }
  }

  // Bước 10: Kiểm định ngược trực tiếp từ Cache Storage & IndexedDB (chỉ báo sẵn sàng nếu đủ thật!)
  emit('Đang kiểm định lại toàn bộ tài nguyên ngoại tuyến...');
  const verified = await verifyDeckOfflineReadiness(teacherUid, deck);

  // Hợp nhất các lỗi tải trực tiếp (vd ảnh lỗi hoặc quota) chưa có trong verified.missingAssets
  const seenMissing = new Set(verified.missingAssets.map((m) => `${m.kind}::${m.url}`));
  for (const f of failedItems) {
    const k = `${f.kind}::${f.url}`;
    if (!seenMissing.has(k)) {
      verified.missingAssets.push(f);
      seenMissing.add(k);
    }
  }

  let finalStatus = 'incomplete';
  if (verified.missingAssets.length === 0 && verified.swActive) {
    finalStatus = verified.unsupportedExternal.length > 0 ? 'partial' : 'ready';
  }

  const finalReport = {
    ...verified,
    status: finalStatus,
    downloadedAt: Date.now(),
    checkedAt: Date.now(),
  };

  await saveDeckOfflineMeta(teacherUid, deck.id, finalReport);
  done = totalSteps;
  emit(
    finalStatus === 'ready'
      ? 'Hoàn tất: Bài giảng đã sẵn sàng dạy ngoại tuyến!'
      : (finalStatus === 'partial'
        ? 'Đã lưu phần cục bộ, nhưng bài có liên kết ngoài cần mạng.'
        : `Chưa đủ tài nguyên ngoại tuyến (${finalReport.missingAssets.length} mục thiếu).`)
  );

  return finalReport;
}

/**
 * Xóa bản ghi trạng thái gói ngoại tuyến của 1 bài giảng (giữ nguyên nội dung bài giảng và runtime chung).
 * @param {string} teacherUid
 * @param {Object} deck
 */
export async function clearDeckOfflinePackage(teacherUid, deck) {
  if (!deck?.id) return;
  const req = analyzeDeckOfflineRequirements(deck);
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(TEACH_OFFLINE_CACHE);
      for (const g of req.ggbFiles) {
        await cache.delete(`./${g.file}`, { ignoreSearch: true });
      }
      for (const img of req.imageUrls) {
        await cache.delete(img.url, { ignoreSearch: isSameOriginUrl(img.url) });
      }
      for (const vid of req.videoUrls) {
        await cache.delete(vid.url, { ignoreSearch: true });
      }
    } catch { /* ignore */ }
  }
  await saveDeckOfflineMeta(teacherUid, deck.id, {
    deckId: deck.id,
    teacherUid,
    status: 'not_downloaded',
    downloadedAt: 0,
    checkedAt: Date.now(),
    missingAssets: [],
    unsupportedExternal: req.unsupportedExternal,
    quota: await readStorageQuota(),
  });
}

/**
 * Tải một lần bộ công cụ GeoGebra chính thức dùng chung (cả 2D/Đồ thị/Slider và 3D)
 * từ máy chủ chính thức geogebra.org vào Cache Storage bền theo phiên bản trên máy GV
 * (không phân phối lại mã nhị phân GeoGebra trong repo).
 * @param {{ onProgress?: (p: { percent: number, label: string }) => void }} [opts]
 */
export async function downloadSharedGeoGebraToolkit({ onProgress = () => {} } = {}) {
  const emit = (percent, label) => onProgress({ percent, label });

  emit(8, 'Đang kiểm tra dung lượng bộ nhớ thiết bị...');
  const quota = await readStorageQuota();
  if (quota.supported && quota.quotaBytes > 0 && quota.freeBytes < 15 * 1024 * 1024) {
    throw new Error(`Bộ nhớ còn quá ít (${formatBytesCompact(quota.freeBytes)}) để tải bộ công cụ GeoGebra.`);
  }
  try { await navigator.storage?.persist?.(); } catch { /* ignore */ }

  emit(16, 'Đang kích hoạt Service Worker ngoại tuyến...');
  const sw = await ensureServiceWorkerReady();
  if (!sw.active) {
    throw new Error('Service Worker chưa kích hoạt nên không thể lưu bộ công cụ GeoGebra ngoại tuyến.');
  }

  if (typeof caches === 'undefined') {
    throw new Error('Trình duyệt không hỗ trợ Cache Storage.');
  }

  emit(26, 'Đang lưu vỏ trình dựng hình và giao diện giảng dạy...');
  const offlineCache = await caches.open(TEACH_OFFLINE_CACHE);
  for (const url of SHELL_OFFLINE_URLS) {
    try {
      await fetchAndCacheUrl(offlineCache, url, { allowOpaque: false });
    } catch { /* bỏ qua nếu đã có */ }
  }
  for (const url of KATEX_OFFLINE_URLS.slice(0, 3)) {
    try {
      if (!(await isUrlInAnyCache(url, { ignoreSearch: false }))) {
        await fetchAndCacheUrl(offlineCache, url, { allowOpaque: true });
      }
    } catch { /* ignore */ }
  }

  emit(48, 'Đang tải & làm nóng công cụ GeoGebra 2D / Đồ thị / Slider chính thức...');
  await warmGeoGebraRuntimeViaIframe({ mode: 'blank', app: 'classic', timeoutMs: 30000 });

  emit(74, 'Đang tải & làm nóng công cụ GeoGebra 3D chính thức...');
  await warmGeoGebraRuntimeViaIframe({ mode: 'blank', app: '3d', timeoutMs: 30000 });

  emit(92, 'Đang kiểm định lại bộ đệm 2D + 3D trên thiết bị...');
  const rt = await inspectGeoGebraRuntimeCache();
  if (rt.ok && rt.hashId) {
    writeToolkitMeta({
      ggbVersion: rt.ggbVersion,
      hashId: rt.hashId,
      appsWarmed: ['classic', '3d'],
      warmedAt: Date.now(),
    });
  }

  const finalCheck = await inspectGeoGebraToolkitCache();
  emit(
    100,
    finalCheck.ready
      ? `Sẵn sàng dựng mới 2D & 3D ngoại tuyến (v${finalCheck.ggbVersion || 'chính thức'}, ${finalCheck.totalCached} tệp).`
      : `Chưa đủ bộ công cụ (${finalCheck.missingReasons.join(', ')}).`
  );
  return finalCheck;
}
