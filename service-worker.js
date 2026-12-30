/* ==========================================================================
   service-worker.js — PWA Service Worker (Chiến lược Cache-First cho tài nguyên)
   - Precache toàn bộ App Shell (HTML, CSS, JS, JSON câu hỏi, hình ảnh, icon,
     KaTeX CSS/JS và Firebase Modular SDK) ngay khi cài đặt.
   - Chiến lược Cache-First cho toàn bộ tài nguyên tĩnh, hình ảnh, file JSON,
     font chữ KaTeX (.woff2/.woff/.ttf) từ jsDelivr và SDK từ gstatic để mở
     app và làm bài hoàn toàn bình thường khi thiết bị Offline 100%.
   - Không can thiệp (Network-Only) đối với các API động: Firebase Auth/Firestore
     (`googleapis.com`, `firebaseio.com`) và API lấy IP (`api.ipify.org`).
   Dev by Thkc
   ========================================================================== */

const CACHE_VERSION = 'thkc-quiz-v5.15.0';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;
const BANK_CACHE = 'thkc-bank-v1';
const TEACH_OFFLINE_CACHE = 'thkc-teach-offline-v1';
const GGB_RUNTIME_CACHE = 'thkc-ggb-runtime-v1';

/**
 * Tài nguyên App Shell cốt lõi bắt buộc precache thành công nguyên tử (Promise.all).
 * Các module riêng của Giáo viên (`teacher-lms-view.js`, `teacher-print-studio.js`, `teacher.css`, `teacher_studio.html`)
 * được cache tự động qua Runtime Cache-First khi mở lần đầu để nhẹ băng thông cho Học sinh.
 */
const CORE_SHELL_ASSETS = [
  './index.html',
  './geogebra.html',
  './manifest.json',

  // CSS cốt lõi
  './css/variables.css',
  './css/base.css',
  './css/layout.css',
  './css/components.css',
  './css/quiz.css',
  './css/print.css',
  './css/preferences.css',
  './js/ui/preferences.js',
  './js/ui/study-audio.js',

  // JS Core
  './js/app.js',
  './css/lt9.css',
  './js/roadmap/ui.js',
  './js/roadmap/pilot.js',
  './js/roadmap/exam-ui.js',
  './js/roadmap/calendar.js',
  './js/services/classroom.service.js',
  './js/services/exam-ingest.service.js',
  './js/roadmap/core.js',
  './js/roadmap/lessons.js',
  './js/roadmap/sync.js',
  './js/core/firebase.js',
  './js/core/router.js',
  './js/core/state.js',
  './js/core/ai-config.js',
  './js/core/storage.js',
  './js/core/dom.js',

  // JS Services cốt lõi (nặng của GV/AI nâng cao chuyển sang OPTIONAL hoặc Runtime Cache)
  './js/services/auth.service.js',
  './js/services/audit.service.js',
  './js/services/profile.service.js',
  './js/services/history.service.js',
  './js/services/offline.service.js',
  './js/services/data.service.js',
  './js/services/ai-diagnostic.service.js',
  './js/services/spaced-review.service.js',
  './js/services/learning-evidence.js',
  './js/services/a00-archive.js',
  './js/ui/a00-panel.js',

  // JS Quiz
  './js/quiz/stimulus-group.js',
  './js/quiz/shuffle.js',
  './js/quiz/grader.js',
  './js/quiz/renderer.js',
  './js/quiz/cbt-exam-mode.js',
  './js/quiz/repair-room.js',
  './js/quiz/controller.js',

  // JS UI cốt lõi
  './js/ui/smart-header.js',
  './js/ui/swipe.js',
  './js/ui/accordion.js',
  './js/ui/settings-modal.js',
  './js/ui/geogebra-modal.js',
  './js/ui/ai-lms-dashboard.js',
  './js/ui/streak.js',
  './js/ui/student-ai-view.js',
  './js/ui/theme.js',
  './js/ui/guide-modal.js',

  // Data JSON danh mục nhẹ
  './data/taxonomy.json',
  './data/catalog.json',

  // CDN cốt lõi: KaTeX & Firebase v9 Modular SDK
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js',
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-app.js',
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/9.23.0/firebase-firestore.js',
];

/** Tải tối đa hai tệp bổ trợ cùng lúc. Lỗi từng tệp không làm hỏng cài đặt. */
const OPTIONAL_PRECACHE_ASSETS = [
  './js/services/knowledge-graph.service.js',
  './js/services/difficulty-rubric.service.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/KaTeX_Main-Regular.woff2',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/KaTeX_Math-Italic.woff2',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/KaTeX_Size1-Regular.woff2',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/KaTeX_Size2-Regular.woff2',
  'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/fonts/KaTeX_AMS-Regular.woff2',
];

/** Các tên miền CDN tĩnh được phép áp dụng Cache-First (KaTeX fonts, Firebase SDK, Google Fonts, Studio Tailwind). */
const CACHEABLE_CDN_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'www.gstatic.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'www.geogebra.org',
  'cdn.geogebra.org',
]);

/** Các tên miền API động tuyệt đối KHÔNG lưu cache trong Service Worker. */
const BYPASS_HOSTS = [
  'api.ipify.org',
  'googleapis.com',
  'generativelanguage.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firestore.googleapis.com',
  'firebaseinstallations.googleapis.com',
];

/* --------------------------------------------------------------------------
   Lifecycle: Install (Precache)
   -------------------------------------------------------------------------- */
const TEACHER_ASSETS = [
  './teach-screen.html',
  './teach-remote.html',
  './css/teaching.css',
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
  './js/services/exam-print.service.js',
  './js/ui/teacher-gradebook.js',
  './js/ui/teacher-assignments.js',
  './js/ui/teacher-analytics-azota.js',
];

async function warmAssets(cache, assets, runtime) {
  const queue = [...assets];
  async function worker() {
    while (queue.length) {
      const url = queue.shift();
      try {
        if (await cache.match(url) || await runtime?.match(url, { ignoreSearch: true })) continue;
        const res = await fetch(new Request(url, { cache: 'no-cache' }));
        if (res.ok || res.type === 'opaque') await cache.put(url, res);
      } catch (err) {
        console.warn('[sw] Không precache được tệp phụ:', url, err);
      }
    }
  }
  await Promise.all([worker(), worker()]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      // Tài nguyên lõi phải tải đủ 100% — nếu mạng đứt giữa chừng thì hủy install, giữ nguyên bản cache cũ
      await Promise.all(
        CORE_SHELL_ASSETS.map(async (url) => {
          const req = new Request(url, { cache: 'no-cache' });
          const res = await fetch(req);
          if (!res.ok && res.type !== 'opaque') {
            throw new Error(`[sw] Không precache được tệp lõi (${res.status}): ${url}`);
          }
          if (url === './index.html') await cache.put('./', res.clone());
          await cache.put(url, res);
        })
      );
      await warmAssets(cache, OPTIONAL_PRECACHE_ASSETS);
      if (!self.registration.active) {
        await self.skipWaiting();
      }
    })()
  );
});

let warming;
self.addEventListener('message', (event) => {
  if (event.data?.type === 'LT9_ACCOUNT') {
    event.waitUntil((async () => {
      if (!await caches.has('lt9-device')) return;
      const cache = await caches.open('lt9-device');
      const key = new URL('lt9-owner', self.registration.scope);
      const owner = await cache.match(key);
      if (owner && await owner.text() !== event.data.uid) await cache.delete(key);
      const visible = await self.registration.getNotifications();
      for (const n of visible) {
        if (n.data?.type === 'lt9' && n.data.uid !== event.data.uid) n.close();
      }
    })());
  }
  if (event.data?.type === 'SCREEN_READY') {
    warming ??= Promise.all([caches.open(STATIC_CACHE), caches.open(RUNTIME_CACHE)])
      .then(([cache, runtime]) => warmAssets(cache, TEACHER_ASSETS, runtime))
      .finally(() => { warming = null; });
    event.waitUntil(warming);
  }
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

/* --------------------------------------------------------------------------
   Lifecycle: Activate (Xóa cache phiên bản cũ)
   -------------------------------------------------------------------------- */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) =>
            key !== STATIC_CACHE
            && key !== RUNTIME_CACHE
            && key !== BANK_CACHE
            && key !== TEACH_OFFLINE_CACHE
            && key !== GGB_RUNTIME_CACHE
            && key !== 'lt9-device'
          )
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

/* --------------------------------------------------------------------------
   Fetch: Chiến lược Cache-First & Stale-While-Revalidate cho Data JSON
   -------------------------------------------------------------------------- */
self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Chỉ xử lý request GET
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Bỏ qua các API động (Firestore, Auth, Gemini AI, ipify)
  if (BYPASS_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;
  const isGeoGebraCdn =
    url.hostname === 'www.geogebra.org'
    || url.hostname === 'cdn.geogebra.org'
    || (url.hostname.endsWith('.geogebra.org') && /^\/(?:apps|css|web3d)\//i.test(url.pathname));
  const isCacheableCdn = CACHEABLE_CDN_HOSTS.has(url.hostname) || isGeoGebraCdn;

  if (!isSameOrigin && !isCacheableCdn) return;

  // Không cache API điều khiển từ xa cục bộ/worker
  if (isSameOrigin && url.pathname.startsWith('/api/')) return;

  // Tài nguyên runtime GeoGebra (deployggb.js, web3d/*.cache.js, deferredjs, CSS) -> Cache bền riêng
  if (isGeoGebraCdn) {
    event.respondWith(geoGebraCacheFirst(request));
    return;
  }

  // Điều hướng trang (HTML navigation): Cache-First, fallback về ./index.html
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigationRequest(request));
    return;
  }

  // Pack câu hỏi (data/bank/**): URL có `?v=hash` nên bất biến -> Cache-First
  if (isSameOrigin && url.pathname.includes('/data/bank/') && url.pathname.endsWith('.json')) {
    event.respondWith(bankPackCacheFirst(request));
    return;
  }

  // Danh mục & catalog (data/*.json): Network-First, rớt mạng thì dùng bản đã lưu
  if (isSameOrigin && url.pathname.includes('/data/') && url.pathname.endsWith('.json')) {
    event.respondWith(networkFirstData(request));
    return;
  }

  // Toàn bộ tài nguyên tĩnh (CSS, JS, Ảnh, Font KaTeX): Cache-First
  event.respondWith(cacheFirst(request));
});

/**
 * Pack câu hỏi: khớp chính xác URL (kèm `?v=hash`). Chưa có -> tải mạng rồi lưu vào `BANK_CACHE`.
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function bankPackCacheFirst(request) {
  const cache = await caches.open(BANK_CACHE);
  const cached = await cache.match(request, { ignoreSearch: false });
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) cache.put(request, response.clone());
  return response;
}

/**
 * Danh mục / catalog: ưu tiên bản mới nhất từ mạng; offline thì dùng bản đã lưu.
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function networkFirstData(request) {
  const cache = await caches.open(STATIC_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (err) {
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw err;
  }
}

/**
 * Runtime GeoGebra tương tác: lưu bền vào `GGB_RUNTIME_CACHE` để không bị xóa khi nâng phiên bản app.
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function geoGebraCacheFirst(request) {
  const ggbCache = await caches.open(GGB_RUNTIME_CACHE);
  const cached = (await ggbCache.match(request, { ignoreSearch: false }))
    || (await caches.match(request, { ignoreSearch: false }));
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response && (response.ok || response.type === 'opaque')) {
      ggbCache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    const fallback = (await ggbCache.match(request, { ignoreSearch: true }))
      || (await caches.match(request, { ignoreSearch: true }));
    if (fallback) return fallback;
    throw err;
  }
}

/**
 * Chiến lược Cache-First chuẩn:
 * 1) Tìm trong bộ nhớ Cache (bỏ qua query string nếu là file nội bộ).
 * 2) Nếu có -> trả về ngay lập tức (kể cả khi Offline).
 * 3) Nếu chưa có -> tải từ mạng, lưu vào RUNTIME_CACHE (hoặc TEACH_OFFLINE_CACHE với .ggb) rồi trả về.
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function cacheFirst(request) {
  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  const cached = await caches.match(request, { ignoreSearch: isSameOrigin });
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response && (response.ok || response.type === 'opaque')) {
      const targetName = (isSameOrigin && url.pathname.endsWith('.ggb')) ? TEACH_OFFLINE_CACHE : RUNTIME_CACHE;
      const cache = await caches.open(targetName);
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    const fallback = await caches.match(request, { ignoreSearch: true });
    if (fallback) return fallback;
    throw err;
  }
}

/**
 * Xử lý điều hướng SPA khi mở app từ màn hình chính lúc Offline.
 * @param {Request} request
 * @returns {Promise<Response>}
 */
async function handleNavigationRequest(request) {
  const url = new URL(request.url);
  const isSubPage =
    url.pathname.endsWith('/geogebra.html') ||
    url.pathname.endsWith('/teach-screen.html') ||
    url.pathname.endsWith('/teach-remote.html') ||
    url.pathname.endsWith('/teacher_studio.html');

  const subPageFallbackUrl = url.pathname.endsWith('/geogebra.html')
    ? './geogebra.html'
    : (url.pathname.endsWith('/teach-screen.html')
      ? './teach-screen.html'
      : (url.pathname.endsWith('/teach-remote.html') ? './teach-remote.html' : url.pathname));

  const cachedPage =
    (await caches.match(request, { ignoreSearch: isSubPage })) ||
    (isSubPage
      ? ((await caches.match(subPageFallbackUrl, { ignoreSearch: true })) || (await caches.match(url.pathname, { ignoreSearch: true })))
      : ((await caches.match('./index.html')) || (await caches.match('./'))));

  if (cachedPage) return cachedPage;

  try {
    const networkResponse = await fetch(request);
    if (networkResponse.ok) {
      if (isSubPage) {
        const cache = await caches.open(RUNTIME_CACHE);
        cache.put(url.pathname, networkResponse.clone());
      } else if (url.pathname === '/' || url.pathname.endsWith('/index.html')) {
        const cache = await caches.open(STATIC_CACHE);
        cache.put('./index.html', networkResponse.clone());
      }
    }
    return networkResponse;
  } catch {
    return new Response(
      '<!doctype html><html lang="vi"><meta charset="utf-8"><title>Offline</title><body style="background:#09090b;color:#e4e6eb;font-family:sans-serif;display:grid;place-items:center;min-height:100vh;margin:0"><div><h1>Bạn đang Offline</h1><p>Vui lòng mở ứng dụng khi có mạng lần đầu để tải bộ đệm.</p></div></body></html>',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

self.addEventListener('push', event => {
  const data = event.data?.json()?.data;
  if (data?.type !== 'lt9') return;
  event.waitUntil((async () => {
    const cache = await caches.open('lt9-device');
    if (await (await cache.match(new URL('lt9-owner', self.registration.scope)))?.text() !== data.uid) return;
    const tabs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const active = tabs.find(tab => tab.visibilityState === 'visible');
    if (active) return active.postMessage(data);
    await self.registration.showNotification(data.title, { body: data.body, tag: data.tag, data });
  })());
});

self.addEventListener('notificationclick', event => {
  const data = event.notification.data;
  if (data?.type !== 'lt9') return;
  event.notification.close();
  const url = new URL('./', self.registration.scope);
  event.waitUntil((async () => {
    const cache = await caches.open('lt9-device');
    const owner = await cache.match(new URL('lt9-owner', self.registration.scope));
    if (!owner || await owner.text() !== data.uid) return;
    const windows = await self.clients.matchAll({ type: 'window' });
    const tab = windows.find(w => w.url.startsWith(self.registration.scope));
    if (tab) {
      await tab.focus();
      tab.postMessage(data);
      return;
    }
    url.hash = new URLSearchParams({ lt9:data.sessionId, uid:data.uid }).toString();
    return self.clients.openWindow(url.href);
  })());
});
