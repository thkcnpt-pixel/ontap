/* ==========================================================================
   js/teaching/teaching-store.js — Lưu & Mở bài giảng cục bộ theo từng Giáo viên
   - Lưu hoàn toàn cục bộ trên thiết bị bằng IndexedDB (`thkc_teaching_db_v1`),
     tự fallback về localStorage nếu trình duyệt không hỗ trợ IndexedDB.
   - Cô lập nghiêm ngặt theo `teacherUid`: mỗi GV chỉ thấy và sửa bài giảng
     của chính mình trên thiết bị.
   - Không gọi mạng, không dùng Firebase, không tốn chi phí, không lưu PII.
   Dev by Thkc
   ========================================================================== */

import { normalizeDeck, makeLocalId } from './teaching-model.js';

const DB_NAME = 'thkc_teaching_db_v1';
const DB_VERSION = 3;
const STORE_DECKS = 'decks';
const STORE_MEDIA = 'media';
const STORE_OFFLINE_META = 'offline_meta';
const STORE_SESSIONS = 'teaching_sessions';
const STORE_RECOVERY = 'recovery_state';
const FALLBACK_KEY_PREFIX = 'thkc_teaching_decks_v1_';
const OFFLINE_META_PREFIX = 'thkc_teaching_offline_meta_v1_';
const LAST_DECK_PREFIX = 'thkc_teaching_last_deck_v1_';
const RECOVERY_PREFIX = 'thkc_teaching_recovery_v1_';
const SESSIONS_FALLBACK_PREFIX = 'thkc_teaching_sessions_v1_';

let dbPromise = null;
const memoryMediaUrls = new Map();

function cleanUid(teacherUid) {
  const uid = String(teacherUid || '').trim();
  return uid || 'local_teacher';
}

function openTeachingDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_DECKS)) {
          const deckStore = db.createObjectStore(STORE_DECKS, { keyPath: 'id' });
          deckStore.createIndex('by_teacher', 'teacherUid', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_MEDIA)) {
          const mediaStore = db.createObjectStore(STORE_MEDIA, { keyPath: 'key' });
          mediaStore.createIndex('by_teacher', 'teacherUid', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_OFFLINE_META)) {
          const metaStore = db.createObjectStore(STORE_OFFLINE_META, { keyPath: 'metaKey' });
          metaStore.createIndex('by_teacher', 'teacherUid', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
          const sessStore = db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
          sessStore.createIndex('by_teacher', 'teacherUid', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_RECOVERY)) {
          db.createObjectStore(STORE_RECOVERY, { keyPath: 'teacherUid' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

function readFallbackDecks(uid) {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY_PREFIX + uid);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.map((d) => normalizeDeck(d, uid)).filter((d) => d && d.teacherUid === uid)
      : [];
  } catch {
    return [];
  }
}

function writeFallbackDecks(uid, decks) {
  try {
    localStorage.setItem(FALLBACK_KEY_PREFIX + uid, JSON.stringify(decks));
    return true;
  } catch {
    return false;
  }
}

/**
 * Liệt kê tất cả bài giảng cục bộ của 1 giáo viên (sắp xếp mới sửa nhất trước).
 * @param {string} teacherUid
 * @returns {Promise<Array<Object>>}
 */
export async function listTeacherDecks(teacherUid) {
  const uid = cleanUid(teacherUid);
  const db = await openTeachingDb();
  if (!db) {
    return readFallbackDecks(uid).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DECKS, 'readonly');
      const idx = tx.objectStore(STORE_DECKS).index('by_teacher');
      const req = idx.getAll(uid);
      req.onsuccess = () => {
        const list = (Array.isArray(req.result) ? req.result : [])
          .map((d) => normalizeDeck(d, uid))
          .filter((d) => d && d.teacherUid === uid)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        resolve(list);
      };
      req.onerror = () => resolve(readFallbackDecks(uid));
    } catch {
      resolve(readFallbackDecks(uid));
    }
  });
}

/**
 * Đọc chi tiết 1 bài giảng (chỉ trả về nếu đúng chủ sở hữu `teacherUid`).
 * @param {string} teacherUid
 * @param {string} deckId
 * @returns {Promise<Object|null>}
 */
export async function getTeacherDeck(teacherUid, deckId) {
  const uid = cleanUid(teacherUid);
  const id = String(deckId || '').trim();
  if (!id) return null;

  const db = await openTeachingDb();
  if (!db) {
    return readFallbackDecks(uid).find((d) => d.id === id) || null;
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_DECKS, 'readonly');
      const req = tx.objectStore(STORE_DECKS).get(id);
      req.onsuccess = () => {
        const deck = normalizeDeck(req.result, uid);
        resolve(deck && deck.teacherUid === uid ? deck : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Lưu (tạo mới hoặc cập nhật) 1 bài giảng cục bộ cho giáo viên hiện tại.
 * @param {string} teacherUid
 * @param {Object} deck
 * @returns {Promise<Object>}
 */
export async function saveTeacherDeck(teacherUid, deck) {
  const uid = cleanUid(teacherUid);
  const normalized = normalizeDeck({ ...deck, teacherUid: uid, updatedAt: Date.now() }, uid);
  if (!normalized) throw new Error('Dữ liệu bài giảng không hợp lệ.');

  const db = await openTeachingDb();
  if (!db) {
    const existing = readFallbackDecks(uid).filter((d) => d.id !== normalized.id);
    existing.unshift(normalized);
    writeFallbackDecks(uid, existing);
    setLastOpenedDeckId(uid, normalized.id);
    return normalized;
  }

  await new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_DECKS, 'readwrite');
      tx.objectStore(STORE_DECKS).put(normalized);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Không lưu được bài giảng vào IndexedDB.'));
    } catch (err) {
      reject(err);
    }
  });

  setLastOpenedDeckId(uid, normalized.id);
  return normalized;
}

/**
 * Xóa 1 bài giảng cục bộ của giáo viên (chỉ xóa nếu đúng `teacherUid`).
 * @param {string} teacherUid
 * @param {string} deckId
 * @returns {Promise<boolean>}
 */
export async function deleteTeacherDeck(teacherUid, deckId) {
  const uid = cleanUid(teacherUid);
  const id = String(deckId || '').trim();
  if (!id) return false;

  const existing = await getTeacherDeck(uid, id);
  if (!existing) return false;

  const db = await openTeachingDb();
  if (!db) {
    const next = readFallbackDecks(uid).filter((d) => d.id !== id);
    writeFallbackDecks(uid, next);
    return true;
  }

  await new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_DECKS, 'readwrite');
      tx.objectStore(STORE_DECKS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    } catch (err) {
      reject(err);
    }
  });
  return true;
}

/**
 * Lưu tệp media cục bộ (ảnh/video tải từ máy GV) vào IndexedDB để mở lại offline.
 * @param {string} teacherUid
 * @param {Blob|File} file
 * @param {'image'|'video'} kind
 * @returns {Promise<{ key: string, url: string, mime: string, size: number }>}
 */
export async function saveLocalMediaBlob(teacherUid, file, kind = 'image') {
  const uid = cleanUid(teacherUid);
  if (!file) throw new Error('Chưa chọn tệp media.');
  const maxBytes = kind === 'video' ? 40 * 1024 * 1024 : 6 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(kind === 'video'
      ? 'Video cục bộ vượt quá 40MB. Hãy chọn tệp gọn hơn hoặc dùng đường dẫn video.'
      : 'Ảnh cục bộ vượt quá 6MB. Hãy chọn ảnh gọn hơn.');
  }

  const key = makeLocalId(`media_${kind}`);
  const mime = String(file.type || (kind === 'video' ? 'video/mp4' : 'image/png'));
  const db = await openTeachingDb();

  if (db) {
    await new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(STORE_MEDIA, 'readwrite');
        tx.objectStore(STORE_MEDIA).put({
          key,
          teacherUid: uid,
          kind,
          mime,
          blob: file,
          createdAt: Date.now(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Không lưu được tệp media cục bộ.'));
      } catch (err) {
        reject(err);
      }
    });
  }

  const url = typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(file) : '';
  if (url) memoryMediaUrls.set(key, url);
  return { key, url, mime, size: file.size };
}

/**
 * Lấy ObjectURL từ mediaKey đã lưu cục bộ trong IndexedDB.
 * @param {string} teacherUid
 * @param {string} mediaKey
 * @returns {Promise<string>}
 */
export async function resolveLocalMediaUrl(teacherUid, mediaKey) {
  const key = String(mediaKey || '').trim();
  if (!key) return '';
  if (memoryMediaUrls.has(key)) return memoryMediaUrls.get(key);

  const uid = cleanUid(teacherUid);
  const db = await openTeachingDb();
  if (!db) return '';

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const req = tx.objectStore(STORE_MEDIA).get(key);
      req.onsuccess = () => {
        const rec = req.result;
        if (!rec || rec.teacherUid !== uid || !rec.blob) {
          resolve('');
          return;
        }
        const url = URL.createObjectURL(rec.blob);
        memoryMediaUrls.set(key, url);
        resolve(url);
      };
      req.onerror = () => resolve('');
    } catch {
      resolve('');
    }
  });
}

/**
 * Đọc Blob gốc để chuyển sang cửa sổ học sinh cùng nguồn (same-origin) nếu cần.
 * @param {string} teacherUid
 * @param {string} mediaKey
 * @returns {Promise<Blob|null>}
 */
export async function getLocalMediaBlob(teacherUid, mediaKey) {
  const key = String(mediaKey || '').trim();
  if (!key) return null;
  const uid = cleanUid(teacherUid);
  const db = await openTeachingDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const req = tx.objectStore(STORE_MEDIA).get(key);
      req.onsuccess = () => {
        const rec = req.result;
        resolve(rec && rec.teacherUid === uid && rec.blob ? rec.blob : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function getLastOpenedDeckId(teacherUid) {
  try {
    return localStorage.getItem(LAST_DECK_PREFIX + cleanUid(teacherUid)) || '';
  } catch {
    return '';
  }
}

export function setLastOpenedDeckId(teacherUid, deckId) {
  try {
    localStorage.setItem(LAST_DECK_PREFIX + cleanUid(teacherUid), String(deckId || ''));
  } catch { /* ignore */ }
}

/** Thu hồi toàn bộ ObjectURL tạm khi đóng phiên. */
export function revokeCachedMediaUrls() {
  for (const url of memoryMediaUrls.values()) {
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  }
  memoryMediaUrls.clear();
}

/**
 * Lưu trạng thái gói ngoại tuyến theo từng GV & bài giảng (`teacherUid::deckId`).
 * @param {string} teacherUid
 * @param {string} deckId
 * @param {Object} meta
 */
export async function saveDeckOfflineMeta(teacherUid, deckId, meta) {
  const uid = cleanUid(teacherUid);
  const id = String(deckId || '').trim();
  if (!id || !meta || typeof meta !== 'object') return null;
  const record = { ...meta, metaKey: `${uid}::${id}`, teacherUid: uid, deckId: id };

  try {
    localStorage.setItem(`${OFFLINE_META_PREFIX}${uid}_${id}`, JSON.stringify(record));
  } catch { /* ignore quota */ }

  const db = await openTeachingDb();
  if (!db || !db.objectStoreNames.contains(STORE_OFFLINE_META)) return record;

  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_OFFLINE_META, 'readwrite');
      tx.objectStore(STORE_OFFLINE_META).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  return record;
}

/**
 * Đọc trạng thái gói ngoại tuyến của 1 bài giảng (cô lập theo `teacherUid`).
 * @param {string} teacherUid
 * @param {string} deckId
 * @returns {Promise<Object|null>}
 */
export async function getDeckOfflineMeta(teacherUid, deckId) {
  const uid = cleanUid(teacherUid);
  const id = String(deckId || '').trim();
  if (!id) return null;

  const readFallback = () => {
    try {
      const raw = localStorage.getItem(`${OFFLINE_META_PREFIX}${uid}_${id}`);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && parsed.teacherUid === uid ? parsed : null;
    } catch {
      return null;
    }
  };

  const db = await openTeachingDb();
  if (!db || !db.objectStoreNames.contains(STORE_OFFLINE_META)) {
    return readFallback();
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_OFFLINE_META, 'readonly');
      const req = tx.objectStore(STORE_OFFLINE_META).get(`${uid}::${id}`);
      req.onsuccess = () => {
        const rec = req.result;
        if (rec && rec.teacherUid === uid) resolve(rec);
        else resolve(readFallback());
      };
      req.onerror = () => resolve(readFallback());
    } catch {
      resolve(readFallback());
    }
  });
}

/* --------------------------------------------------------------------------
   GĐ3: Tự lưu khôi phục phiên trình chiếu sau reload & Lịch sử theo lớp GV
   -------------------------------------------------------------------------- */

/**
 * Lưu trạng thái phiên trình chiếu đang mở để tự khôi phục đúng câu sau khi reload.
 * @param {string} teacherUid
 * @param {Object} snapshot
 */
export async function savePresenterRecoveryState(teacherUid, snapshot) {
  const uid = cleanUid(teacherUid);
  if (!snapshot || typeof snapshot !== 'object') return null;
  const record = {
    teacherUid: uid,
    deckId: String(snapshot.deckId || ''),
    deckTitle: String(snapshot.deckTitle || '').slice(0, 140),
    slideIndex: Math.max(0, Number(snapshot.slideIndex) || 0),
    totalSlides: Math.max(1, Number(snapshot.totalSlides) || 1),
    presenterOpen: Boolean(snapshot.presenterOpen),
    layoutMode: ['slide', 'split', 'board'].includes(snapshot.layoutMode) ? snapshot.layoutMode : 'slide',
    splitRatio: Math.max(0.25, Math.min(0.75, Number(snapshot.splitRatio) || 0.48)),
    rightPaneMode: snapshot.rightPaneMode === 'geogebra' ? 'geogebra' : 'board',
    boardBg: ['dark', 'green', 'white', 'grid'].includes(snapshot.boardBg) ? snapshot.boardBg : 'grid',
    revealHint: Boolean(snapshot.revealHint),
    revealedSteps: Math.max(0, Number(snapshot.revealedSteps) || 0),
    revealAnswer: Boolean(snapshot.revealAnswer),
    activeGgbIndex: Math.max(0, Number(snapshot.activeGgbIndex) || 0),
    classId: String(snapshot.classId || '').slice(0, 64),
    className: String(snapshot.className || '').slice(0, 80),
    updatedAt: Date.now(),
  };

  try {
    localStorage.setItem(RECOVERY_PREFIX + uid, JSON.stringify(record));
  } catch { /* ignore */ }

  const db = await openTeachingDb();
  if (!db || !db.objectStoreNames.contains(STORE_RECOVERY)) return record;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_RECOVERY, 'readwrite');
      tx.objectStore(STORE_RECOVERY).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  return record;
}

/**
 * Đọc nhanh trạng thái khôi phục phiên gần nhất của GV.
 * @param {string} teacherUid
 * @returns {Promise<Object|null>}
 */
export async function getPresenterRecoveryState(teacherUid) {
  const uid = cleanUid(teacherUid);
  const readLocal = () => {
    try {
      const raw = localStorage.getItem(RECOVERY_PREFIX + uid);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && parsed.teacherUid === uid ? parsed : null;
    } catch {
      return null;
    }
  };
  const db = await openTeachingDb();
  if (!db || !db.objectStoreNames.contains(STORE_RECOVERY)) return readLocal();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_RECOVERY, 'readonly');
      const req = tx.objectStore(STORE_RECOVERY).get(uid);
      req.onsuccess = () => {
        const rec = req.result;
        const localRec = readLocal();
        if (rec && localRec) resolve((localRec.updatedAt || 0) >= (rec.updatedAt || 0) ? localRec : rec);
        else resolve(rec || localRec || null);
      };
      req.onerror = () => resolve(readLocal());
    } catch {
      resolve(readLocal());
    }
  });
}

export async function clearPresenterRecoveryState(teacherUid) {
  const uid = cleanUid(teacherUid);
  try { localStorage.removeItem(RECOVERY_PREFIX + uid); } catch { /* ignore */ }
  const db = await openTeachingDb();
  if (!db || !db.objectStoreNames.contains(STORE_RECOVERY)) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_RECOVERY, 'readwrite');
      tx.objectStore(STORE_RECOVERY).delete(uid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Lưu / cập nhật 1 bản ghi lịch sử giảng dạy theo lớp của GV.
 * @param {string} teacherUid
 * @param {Object} entry
 */
export async function saveTeachingClassSession(teacherUid, entry) {
  const uid = cleanUid(teacherUid);
  if (!entry || typeof entry !== 'object') return null;
  const now = Date.now();
  const record = {
    id: String(entry.id || makeLocalId('tsess')),
    teacherUid: uid,
    classId: String(entry.classId || 'general').slice(0, 64),
    className: String(entry.className || 'Lớp chung').slice(0, 80),
    deckId: String(entry.deckId || ''),
    deckTitle: String(entry.deckTitle || 'Bài giảng').slice(0, 140),
    lastSlideIndex: Math.max(0, Number(entry.lastSlideIndex) || 0),
    totalSlides: Math.max(1, Number(entry.totalSlides) || 1),
    strokesCount: Math.max(0, Number(entry.strokesCount) || 0),
    startedAt: Number(entry.startedAt) || now,
    updatedAt: now,
  };

  const readFb = () => {
    try {
      const raw = localStorage.getItem(SESSIONS_FALLBACK_PREFIX + uid);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  };
  try {
    const list = readFb().filter((x) => x.id !== record.id);
    list.unshift(record);
    localStorage.setItem(SESSIONS_FALLBACK_PREFIX + uid, JSON.stringify(list.slice(0, 80)));
  } catch { /* ignore */ }

  const db = await openTeachingDb();
  if (!db || !db.objectStoreNames.contains(STORE_SESSIONS)) return record;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_SESSIONS, 'readwrite');
      tx.objectStore(STORE_SESSIONS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  return record;
}

/**
 * Liệt kê lịch sử giảng dạy theo GV (có thể lọc theo classId).
 * @param {string} teacherUid
 * @param {string} [classId='']
 * @returns {Promise<Array<Object>>}
 */
export async function listTeachingClassSessions(teacherUid, classId = '') {
  const uid = cleanUid(teacherUid);
  const filterClass = String(classId || '').trim();
  const filterList = (list) => list
    .filter((x) => x && x.teacherUid === uid && (!filterClass || x.classId === filterClass))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const readFb = () => {
    try {
      const raw = localStorage.getItem(SESSIONS_FALLBACK_PREFIX + uid);
      return filterList(raw ? JSON.parse(raw) : []);
    } catch {
      return [];
    }
  };

  const db = await openTeachingDb();
  if (!db || !db.objectStoreNames.contains(STORE_SESSIONS)) return readFb();

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_SESSIONS, 'readonly');
      const idx = tx.objectStore(STORE_SESSIONS).index('by_teacher');
      const req = idx.getAll(uid);
      req.onsuccess = () => {
        const res = filterList(Array.isArray(req.result) ? req.result : []);
        resolve(res.length ? res : readFb());
      };
      req.onerror = () => resolve(readFb());
    } catch {
      resolve(readFb());
    }
  });
}

export async function deleteTeachingClassSession(teacherUid, sessionId) {
  const uid = cleanUid(teacherUid);
  const id = String(sessionId || '').trim();
  if (!id) return;
  try {
    const raw = localStorage.getItem(SESSIONS_FALLBACK_PREFIX + uid);
    const list = (raw ? JSON.parse(raw) : []).filter((x) => x.id !== id);
    localStorage.setItem(SESSIONS_FALLBACK_PREFIX + uid, JSON.stringify(list));
  } catch { /* ignore */ }
  const db = await openTeachingDb();
  if (!db || !db.objectStoreNames.contains(STORE_SESSIONS)) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_SESSIONS, 'readwrite');
      tx.objectStore(STORE_SESSIONS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
