/* ==========================================================================
   js/services/data.service.js — Ngân hàng câu hỏi: Môn → Chuyên đề → Mức độ
   - Dữ liệu tĩnh, chia nhỏ thành "pack" (1 chuyên đề × 1 mức độ):
       data/taxonomy.json                 Môn → Chuyên đề (tên, biểu tượng, mô tả) + danh sách mức độ
       data/catalog.json                  Số câu / số câu theo Phần / hash của từng pack (~5KB)
       data/bank/{môn}/{CHUYÊN ĐỀ}-{MỨC}.json   Câu hỏi (mỗi câu có ID riêng bất biến)
   - Danh sách chuyên đề, số câu, thống kê Phần 1/2/3 đều lấy từ catalog → không phải tải pack.
   - Chỉ tải pack khi bắt đầu làm bài; URL gắn `?v=hash` nên cache bất biến (xem service-worker.js).
   - ID câu hỏi: {MÔN}-{CHUYÊN ĐỀ}-{MỨC}-{STT}, ví dụ `TOAN-HHKG-VD-000142`.
   Dev by Thkc
   ========================================================================== */

import { setState, getState } from '../core/state.js';
import { hydrateQuestionStimuli, normalizeQuestionGroupFields } from '../quiz/stimulus-group.js';
import {
  auth,
  db,
  COLLECTIONS,
  doc,
  getDoc,
  setDoc,
  writeBatch,
  serverTimestamp,
} from '../core/firebase.js';

const DATA_DIR = 'data/';
const OVERLAY_DB_NAME = 'thkc_bank_overlay_db';
const OVERLAY_STORE_PACKS = 'overlay_packs';
const OVERLAY_MANIFEST_LOCAL_KEY = 'thkc_overlay_manifest_v1';

const TYPE_ALIASES = {
  mcq: 'mcq', multiple_choice: 'mcq', choice: 'mcq',
  truefalse: 'truefalse', true_false: 'truefalse', tf: 'truefalse',
  short: 'short', short_answer: 'short', fill: 'short', fill_blank: 'short',
};

const TYPE_TO_PART = {
  mcq: 1,
  truefalse: 2,
  short: 3,
};

/**
 * @typedef {Object} QuestionOption
 * @property {string}  text
 * @property {boolean} shuffle  false = khóa vị trí khi xáo
 * @property {number}  index    Vị trí gốc (dùng để chấm điểm sau khi xáo)
 */

/**
 * @typedef {Object} Question
 * @property {string} key          Trùng với `id` (định danh duy nhất toàn hệ thống)
 * @property {string} id           VD: `TOAN-HHKG-VD-000142` hoặc `TGV01-TOAN-HHKG-VD-000001`
 * @property {1|2|3}  part         Phần ôn: 1 (MCQ), 2 (Đúng/Sai), 3 (Trả lời ngắn)
 * @property {'mcq'|'truefalse'|'short'} type
 * @property {string} subjectId
 * @property {string} topicId      Mã chuyên đề (VD: `HHKG`)
 * @property {string} levelId      `NB` | `TH` | `VD` | `VDC`
 * @property {string|null} skill   Vi chủ đề trong đồ thị tri thức (nếu có)
 * @property {string} question
 * @property {string|null} image
 * @property {QuestionOption[]} options
 * @property {number|string[]} answer
 * @property {string} explanation
 * @property {boolean} shuffle
 */

/**
 * @typedef {Object} LevelInfo
 * @property {string} id
 * @property {string} name
 * @property {number} count
 * @property {number[]} byPart   [phần 1, phần 2, phần 3]
 */

/**
 * @typedef {Object} TopicInfo
 * @property {string} id
 * @property {string} name
 * @property {string} icon
 * @property {string} desc
 * @property {number} total
 * @property {LevelInfo[]} levels   Chỉ gồm các mức có câu hỏi
 */

/** Taxonomy + catalog tĩnh đã nạp */
let taxonomy = null;
let catalog = null;
export const getReferencePacks = () => catalog?.packs;

/**
 * Lớp phủ Delta-Sync (`system_meta/catalog_manifest`):
 * `{ packs: { "TOAN-HHKG-VD": { v: "ov_hash", addedP: [1,0,0], updatedAt } } }`
 */
let overlayManifest = { packs: {} };
let overlaySyncedThisSession = false;

/** Cache pack theo packId -> Question[] (đã gộp lớp phủ & chuẩn hóa) */
const packCache = new Map();

/** Bản đồ key cũ -> ID mới (tải lười, chỉ khi gặp key kiểu cũ trong lịch sử/đề đã giao) */
let legacyKeyMap = null;

/* --------------------------------------------------------------------------
   IndexedDB cho Lớp phủ Delta-Sync (0 lượt đọc lặp lại lên Firestore)
   -------------------------------------------------------------------------- */

let overlayIdbPromise = null;
let catalogInflightPromise = null;
const packInflightMap = new Map();

function openOverlayIdb() {
  if (overlayIdbPromise) return overlayIdbPromise;
  overlayIdbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(OVERLAY_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const idb = req.result;
        if (!idb.objectStoreNames.contains(OVERLAY_STORE_PACKS)) {
          idb.createObjectStore(OVERLAY_STORE_PACKS, { keyPath: 'packId' });
        }
      };
      req.onsuccess = () => {
        const idb = req.result;
        idb.onversionchange = () => {
          idb.close();
          overlayIdbPromise = null;
        };
        resolve(idb);
      };
      req.onerror = () => {
        overlayIdbPromise = null;
        resolve(null);
      };
    } catch {
      overlayIdbPromise = null;
      resolve(null);
    }
  });
  return overlayIdbPromise;
}

async function idbGetOverlayPack(packId) {
  const idb = await openOverlayIdb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(OVERLAY_STORE_PACKS, 'readonly');
      const req = tx.objectStore(OVERLAY_STORE_PACKS).get(packId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutOverlayPack(record) {
  const idb = await openOverlayIdb();
  if (!idb || !record?.packId) return;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(OVERLAY_STORE_PACKS, 'readwrite');
      tx.objectStore(OVERLAY_STORE_PACKS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGetAllOverlayPacks() {
  const idb = await openOverlayIdb();
  if (!idb) return [];
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(OVERLAY_STORE_PACKS, 'readonly');
      const req = tx.objectStore(OVERLAY_STORE_PACKS).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function readLocalOverlayManifest() {
  try {
    const raw = localStorage.getItem(OVERLAY_MANIFEST_LOCAL_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed.packs === 'object') return parsed;
  } catch { /* ignore */ }
  return { packs: {} };
}

function saveLocalOverlayManifest(manifestObj) {
  try {
    localStorage.setItem(OVERLAY_MANIFEST_LOCAL_KEY, JSON.stringify(manifestObj || { packs: {} }));
  } catch { /* ignore */ }
}

/**
 * Đồng bộ Delta-Sync Lớp 2: đọc ĐÚNG 1 document `system_meta/catalog_manifest` (~5KB) mỗi phiên đăng nhập.
 * Pack nào không đổi `v` -> dùng thẳng IndexedDB / Pack tĩnh (0 lượt đọc thêm).
 * @param {boolean} [force=false]
 */
export async function syncBankOverlayManifest(force = false) {
  overlayManifest = readLocalOverlayManifest();
  if (overlaySyncedThisSession && !force) return overlayManifest;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return overlayManifest;
  if (!auth.currentUser) return overlayManifest;

  overlaySyncedThisSession = true;
  try {
    const snap = await getDoc(doc(db, COLLECTIONS.SYSTEM_META, 'catalog_manifest'));
    if (snap.exists()) {
      const remote = snap.data() || {};
      const remotePacks = remote.packs && typeof remote.packs === 'object' ? remote.packs : {};
      // Xóa RAM cache của những pack vừa có phiên bản mới trên Firestore
      for (const [pid, meta] of Object.entries(remotePacks)) {
        if (overlayManifest.packs?.[pid]?.v !== meta?.v) {
          packCache.delete(pid);
        }
      }
      overlayManifest = { packs: remotePacks, updatedAt: remote.updatedAt || Date.now() };
      saveLocalOverlayManifest(overlayManifest);
    }
  } catch (err) {
    console.warn('[data] Không đọc được catalog_manifest trên Firestore (dùng cache cục bộ):', err);
  }
  return overlayManifest;
}

/* --------------------------------------------------------------------------
   Fetch
   -------------------------------------------------------------------------- */

/** @param {string} url */
async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Không tải được ${url} (HTTP ${res.status})`);
  try {
    return await res.json();
  } catch {
    throw new Error(`File ${url} không phải JSON hợp lệ`);
  }
}

/* --------------------------------------------------------------------------
   Danh mục: Môn → Chuyên đề → Mức độ (Gộp Tĩnh + Lớp phủ Delta)
   -------------------------------------------------------------------------- */

async function ensureCatalog() {
  if (!taxonomy || !catalog) {
    if (!catalogInflightPromise) {
      catalogInflightPromise = (async () => {
        const [tax, cat] = await Promise.all([
          fetchJson(`${DATA_DIR}taxonomy.json`),
          fetchJson(`${DATA_DIR}catalog.json`),
        ]);
        if (!tax || !Array.isArray(tax.subjects) || !Array.isArray(tax.levels)) {
          throw new Error('taxonomy.json sai định dạng');
        }
        if (!cat || typeof cat.packs !== 'object') throw new Error('catalog.json sai định dạng');
        taxonomy = tax;
        catalog = cat;
        overlayManifest = readLocalOverlayManifest();
      })().finally(() => {
        catalogInflightPromise = null;
      });
    }
    await catalogInflightPromise;
  }
  if (auth.currentUser && !overlaySyncedThisSession) {
    await syncBankOverlayManifest(false);
  }
}

/**
 * Thông tin số câu hiệu dụng của 1 pack (gộp catalog tĩnh + phần bổ sung từ overlay manifest).
 * @param {string} packId
 * @returns {{n: number, p: number[], v: string, hasOverlay: boolean}|null}
 */
function getEffectivePackInfo(packId) {
  const base = catalog?.packs?.[packId];
  const ov = overlayManifest?.packs?.[packId];
  if (!base && !ov) return null;
  const baseP = base?.p || [0, 0, 0];
  const addP = Array.isArray(ov?.addedP) ? ov.addedP : [0, 0, 0];
  const p = [
    Math.max(0, (baseP[0] || 0) + (addP[0] || 0)),
    Math.max(0, (baseP[1] || 0) + (addP[1] || 0)),
    Math.max(0, (baseP[2] || 0) + (addP[2] || 0)),
  ];
  return {
    n: p[0] + p[1] + p[2],
    p,
    v: base?.v || 'ov',
    hasOverlay: Boolean(ov),
  };
}

/** @param {string} subjectId @param {string} topicId @param {string} levelId */
export function packIdOf(subjectId, topicId, levelId) {
  const subj = taxonomy?.subjects?.find((s) => s.id === subjectId);
  return subj ? `${subj.code}-${topicId}-${levelId}` : '';
}

export function getTaxonomySync() {
  return taxonomy;
}

const FALLBACK_SUBJECT_TOPICS = Object.freeze({
  toan: [
    { id: 'HSDH', name: 'Hàm số & ứng dụng đạo hàm', icon: '📈', desc: '', grade: 12, domain: 'Đại số & Giải tích', prereqId: 'DAOHAM11', prereqName: 'Đạo hàm, tiếp tuyến & tính đơn điệu cơ bản (Lớp 11)', keywords: ['đồng biến', 'nghịch biến', 'cực trị', 'tiệm cận', 'đồ thị hàm số'] },
    { id: 'NHTP', name: 'Nguyên hàm – Tích phân', icon: '∫', desc: '', grade: 12, domain: 'Đại số & Giải tích', prereqId: 'DAOHAM11', prereqName: 'Bảng đạo hàm, nguyên hàm cơ bản & vi phân (Lớp 11–12)', keywords: ['nguyên hàm', 'tích phân', '\\int', 'diện tích hình phẳng', 'khối tròn xoay'] },
    { id: 'DEM', name: 'Tổ hợp – Quy tắc đếm', icon: '🔢', desc: '', grade: 10, domain: 'Thống kê & Xác suất', prereqId: 'ALG10', prereqName: 'Tập hợp & quy tắc đếm cơ bản (Lớp 10)', keywords: ['quy tắc đếm', 'hoán vị', 'chỉnh hợp', 'tổ hợp', 'chia kẹo'] },
    { id: 'XSCD', name: 'Xác suất cổ điển', icon: '🎲', desc: '', grade: 11, domain: 'Thống kê & Xác suất', prereqId: 'DEM', prereqName: 'Quy tắc đếm, hoán vị, chỉnh hợp & tổ hợp (Lớp 10)', keywords: ['xác suất', 'biến cố', 'xúc xắc', 'rút ngẫu nhiên'] },
    { id: 'XSDK', name: 'Xác suất có điều kiện & Bayes', icon: '🔀', desc: '', grade: 12, domain: 'Thống kê & Xác suất', prereqId: 'XSCD', prereqName: 'Xác suất cổ điển, quy tắc cộng – nhân xác suất (Lớp 10–11)', keywords: ['xác suất có điều kiện', 'bayes', 'bernoulli'] },
    { id: 'UDTH', name: 'Toán ứng dụng: QHTT, hệ BPT & đồ thị', icon: '🧩', desc: '', grade: 10, domain: 'Đại số & Toán thực tế', prereqId: 'ALG10', prereqName: 'Biểu diễn miền nghiệm bất phương trình bậc nhất hai ẩn (Lớp 10)', keywords: ['quy hoạch tuyến tính', 'miền nghiệm', 'hệ bất phương trình', 'đồ thị euler'] },
    { id: 'DSTC', name: 'Dãy số – Cấp số – Tài chính', icon: '💹', desc: '', grade: 11, domain: 'Đại số & Giải tích', prereqId: 'ALG10', prereqName: 'Biến đổi đại số & hàm số sơ cấp (Lớp 10)', keywords: ['dãy số', 'cấp số cộng', 'cấp số nhân', 'giới hạn', 'lãi suất'] },
    { id: 'HHTD', name: 'Hình học tọa độ (Oxy, Oxyz)', icon: '🧭', desc: '', grade: 12, domain: 'Hình học & Đo lường', prereqId: 'VECTO10', prereqName: 'Hệ thức lượng, vectơ & tọa độ Oxy (Lớp 10)', keywords: ['oxyz', 'mặt cầu', 'mặt phẳng', 'vectơ pháp tuyến', 'vectơ chỉ phương'] },
    { id: 'HHKG', name: 'Hình học không gian', icon: '🧊', desc: '', grade: 11, domain: 'Hình học & Đo lường', prereqId: 'VECTO10', prereqName: 'Hệ thức lượng trong tam giác & quan hệ vuông góc cơ bản (Lớp 10–11)', keywords: ['góc nhị diện', 'khoảng cách', 'hình chóp', 'lăng trụ', 'khối đa diện'] },
    { id: 'ALG10', name: 'Mệnh đề – Tập hợp – Hàm số bậc hai & BPT (Toán 10)', icon: '🧮', desc: '', grade: 10, domain: 'Đại số & Toán thực tế', prereqId: 'THCS_ALG', prereqName: 'Hằng đẳng thức, căn thức & phương trình bậc hai (THCS)', keywords: ['mệnh đề', 'tập hợp', 'tam thức bậc hai', 'parabol', 'bất phương trình bậc hai'] },
    { id: 'VECTO10', name: 'Hệ thức lượng – Vectơ & Tọa độ Oxy (Toán 10)', icon: '📐', desc: '', grade: 10, domain: 'Hình học & Đo lường', prereqId: 'THCS_GEO', prereqName: 'Hệ thức lượng tam giác vuông & Đường tròn (THCS)', keywords: ['tích vô hướng', 'định lí cosin', 'định lí sin', 'oxy', 'elip', 'hypebol'] },
    { id: 'LUONGGIAC11', name: 'Hàm số lượng giác & Phương trình lượng giác (Toán 11)', icon: '🌀', desc: '', grade: 11, domain: 'Đại số & Giải tích', prereqId: 'VECTO10', prereqName: 'Giá trị lượng giác góc từ 0° đến 180° (Lớp 10)', keywords: ['lượng giác', 'chu kì tuần hoàn', 'sin', 'cos', 'tan', 'cot'] },
    { id: 'MULOG11', name: 'Hàm số mũ – Hàm số lôgarit & Phương trình (Toán 11)', icon: '📊', desc: '', grade: 11, domain: 'Đại số & Giải tích', prereqId: 'ALG10', prereqName: 'Phép tính lũy thừa & bất phương trình cơ bản (Lớp 10)', keywords: ['lôgarit', 'logarit', '\\log', '\\ln', 'hàm số mũ', 'phương trình mũ'] },
    { id: 'DAOHAM11', name: 'Đạo hàm & Tiếp tuyến cơ bản (Toán 11)', icon: '✏️', desc: '', grade: 11, domain: 'Đại số & Giải tích', prereqId: 'DSTC', prereqName: 'Giới hạn hàm số & Hàm số liên tục (Lớp 11)', keywords: ['quy tắc tính đạo hàm', 'đạo hàm cấp hai', 'phương trình tiếp tuyến'] },
    { id: 'TK1012', name: 'Thống kê mẫu số liệu ghép nhóm (Toán 10–11–12)', icon: '📉', desc: '', grade: 12, domain: 'Thống kê & Xác suất', prereqId: 'TK_BASE', prereqName: 'Số trung bình, trung vị & tứ phân vị (Lớp 10–11)', keywords: ['mẫu số liệu ghép nhóm', 'khoảng biến thiên', 'khoảng tứ phân vị', 'phương sai', 'độ lệch chuẩn'] },
  ],
  vatly: [
    { id: 'COHOC10', name: 'Động học, Động lực học & Năng lượng', icon: '🚀', desc: '', grade: 10, domain: 'Cơ học & Năng lượng (Lớp 10)', prereqId: 'VL_THCS_CO', prereqName: 'Chuyển động cơ học, vận tốc & biểu diễn lực (THCS)', keywords: ['gia tốc', 'định luật newton', 'lực ma sát', 'động năng', 'thế năng', 'cơ năng', 'động lượng', 'va chạm', 'momen lực'] },
    { id: 'DAODONG', name: 'Dao động cơ học', icon: '〰️', desc: '', grade: 11, domain: 'Dao động & Sóng (Lớp 11)', prereqId: 'COHOC10', prereqName: 'Định luật II Newton, lực đàn hồi & hàm lượng giác (Lớp 10–11)', keywords: ['dao động', 'điều hòa', 'con lắc', 'biên độ', 'tần số góc', 'chu kì dao động', 'pha ban đầu', 'cộng hưởng', 'tắt dần', 'li độ'] },
    { id: 'SONG', name: 'Sóng cơ & Sóng điện từ', icon: '📡', desc: '', grade: 11, domain: 'Dao động & Sóng (Lớp 11)', prereqId: 'DAODONG', prereqName: 'Phương trình dao động điều hòa & độ lệch pha (Lớp 11)', keywords: ['bước sóng', 'sóng cơ', 'sóng dọc', 'sóng ngang', 'giao thoa', 'khe young', 'sóng dừng', 'bụng sóng', 'nút sóng', 'sóng điện từ'] },
    { id: 'DIEN', name: 'Điện trường – Tụ điện & Dòng điện', icon: '🔋', desc: '', grade: 11, domain: 'Điện trường & Dòng điện (Lớp 11)', prereqId: 'COHOC10', prereqName: 'Tổng hợp vectơ lực & công của lực thế (Lớp 10)', keywords: ['điện tích', 'coulomb', 'điện trường', 'điện thế', 'hiệu điện thế', 'tụ điện', 'điện dung', 'cường độ dòng điện', 'điện trở', 'định luật ohm', 'suất điện động'] },
    { id: 'NHIET', name: 'Vật lí nhiệt', icon: '🌡️', desc: '', grade: 12, domain: 'Nhiệt học & Khí lí tưởng (Lớp 12)', prereqId: 'COHOC10', prereqName: 'Bảo toàn năng lượng & động năng phân tử (Lớp 10)', keywords: ['nhiệt lượng', 'nội năng', 'nhiệt dung riêng', 'nóng chảy', 'hóa hơi', 'chuyển thể', 'celsius', 'kelvin'] },
    { id: 'KHI', name: 'Khí lí tưởng', icon: '🎈', desc: '', grade: 12, domain: 'Nhiệt học & Khí lí tưởng (Lớp 12)', prereqId: 'NHIET', prereqName: 'Thang nhiệt độ tuyệt đối Kelvin & mô hình động học phân tử (Lớp 12)', keywords: ['khí lí tưởng', 'đẳng nhiệt', 'đẳng áp', 'đẳng tích', 'áp suất', 'mol khí', 'xilanh', 'pittông'] },
    { id: 'TUTRUONG', name: 'Từ trường & cảm ứng điện từ', icon: '🧲', desc: '', grade: 12, domain: 'Từ trường & Hạt nhân (Lớp 12)', prereqId: 'DIEN', prereqName: 'Dòng điện không đổi, suất điện động & vectơ lực (Lớp 11)', keywords: ['từ trường', 'cảm ứng từ', 'từ thông', 'lực từ', 'cảm ứng điện từ', 'xoay chiều', 'cuộn dây', 'nam châm'] },
    { id: 'HATNHAN', name: 'Vật lí hạt nhân', icon: '☢️', desc: '', grade: 12, domain: 'Từ trường & Hạt nhân (Lớp 12)', prereqId: 'COHOC10', prereqName: 'Định luật bảo toàn năng lượng, động lượng & cấu tạo nguyên tử (Lớp 10)', keywords: ['hạt nhân', 'phóng xạ', 'phân hạch', 'nhiệt hạch', 'chu kì bán rã', 'proton', 'neutron', 'amu'] },
    { id: 'THINGHIEM', name: 'Thí nghiệm, Sai số & Đồ thị Vật lí', icon: '🔬', desc: '', grade: 12, domain: 'Thí nghiệm & Thực hành (10–11–12)', prereqId: 'COHOC10', prereqName: 'Quy tắc chữ số có nghĩa & sai số phép đo (Lớp 10)', keywords: ['sai số', 'thí nghiệm', 'dụng cụ đo', 'ampe kế', 'vôn kế', 'đồng hồ hiện số', 'cổng quang điện'] },
  ],
});

/**
 * Bảo đảm `taxonomy.json` và `catalog.json` đã được nạp (an toàn, không throw).
 * @returns {Promise<Object|null>}
 */
export async function ensureTaxonomyLoaded() {
  try {
    await ensureCatalog();
    return taxonomy;
  } catch (err) {
    console.warn('[data] Không nạp được taxonomy:', err);
    return taxonomy;
  }
}

/**
 * Lấy danh sách metadata đầy đủ các chuyên đề của một môn học đọc động từ `taxonomy.json`
 * (kèm khối lớp `grade`, miền `domain`, kiến thức tiên quyết `prereqName` và `keywords`).
 * @param {string} subjectId
 * @returns {Array<{id: string, name: string, icon: string, desc: string, grade: number, domain: string, prereqId: string, prereqName: string, keywords: string[]}>}
 */
export function getSubjectTopicsMeta(subjectId = 'toan') {
  const cleanSubj = String(subjectId || 'toan').trim().toLowerCase();
  const taxSubj = taxonomy?.subjects?.find((s) => s.id === cleanSubj);
  const rawTopics = Array.isArray(taxSubj?.topics) && taxSubj.topics.length
    ? taxSubj.topics
    : (FALLBACK_SUBJECT_TOPICS[cleanSubj] || []);
  const subjLabel = taxSubj?.name || cleanSubj.toUpperCase();

  return rawTopics.map((t) => ({
    id: String(t.id),
    name: String(t.name || t.id),
    icon: t.icon || '📂',
    desc: t.desc || '',
    grade: Number.isFinite(Number(t.grade)) ? Number(t.grade) : 12,
    domain: t.domain || `Chuyên đề trọng tâm ${subjLabel}`,
    prereqId: t.prereqId || `${cleanSubj.toUpperCase()}_BASE`,
    prereqName: t.prereqName || `Kiến thức nền tảng ${subjLabel}`,
    keywords: Array.isArray(t.keywords) ? t.keywords.map((k) => String(k).toLowerCase()) : [],
  }));
}

/**
 * Suy luận chuyên đề chuẩn (kèm `grade`, `domain`, `prereqName`) cho 1 câu hỏi bất kỳ
 * dựa trên `taxonomy.json`.
 * @param {Object|null} question
 * @param {string} [fallbackSubjectId='toan']
 * @returns {{subjectId: string, topicId: string, name: string, icon: string, grade: number, domain: string, prereqId: string, prereqName: string}}
 */
export function inferTopicFromQuestion(question, fallbackSubjectId = 'toan') {
  const subjectId = String(question?.subjectId || fallbackSubjectId || 'toan').trim().toLowerCase();
  const topics = getSubjectTopicsMeta(subjectId);
  if (!topics.length) {
    return {
      subjectId,
      topicId: String(question?.topicId || 'GENERAL'),
      name: String(question?.topicName || question?.topicId || subjectId.toUpperCase()),
      icon: '📘',
      grade: Number(question?.grade) || 12,
      domain: `Chuyên đề ${subjectId.toUpperCase()}`,
      prereqId: `${subjectId.toUpperCase()}_BASE`,
      prereqName: 'Kiến thức nền tảng THPT',
    };
  }

  const rawTopicId = String(question?.topicId || '').trim();
  if (rawTopicId && rawTopicId !== 'CUSTOM') {
    const exact = topics.find((t) => t.id === rawTopicId);
    if (exact) return { subjectId, topicId: exact.id, ...exact };
  }

  const text = `${question?.question || ''} ${question?.explanation || ''}`.toLowerCase();
  const explicitGrade = Number(question?.grade);

  let best = null;
  let bestScore = -1;

  for (const t of topics) {
    let score = 0;
    for (const kw of t.keywords) {
      if (kw && text.includes(kw)) {
        score += kw.length >= 6 ? 3 : 2;
      }
    }
    if (Number.isFinite(explicitGrade) && explicitGrade > 0 && t.grade === explicitGrade) {
      score += 1.5;
    }
    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }

  if (!best || bestScore <= 0) {
    if (Number.isFinite(explicitGrade) && explicitGrade > 0) {
      best = topics.find((t) => t.grade === explicitGrade) || topics[0];
    } else {
      best = topics[0];
    }
  }

  return { subjectId, topicId: best.id, ...best };
}

/**
 * Tải danh sách môn (gồm cả môn mới dựng khung chưa có câu hỏi) vào `state.subjects`.
 * @returns {Promise<Array<{id: string, name: string, icon: string, total: number}>>}
 */
export async function loadSubjects() {
  await ensureCatalog();
  const subjects = taxonomy.subjects
    .map((s) => ({
      id: s.id,
      name: s.name,
      icon: s.icon || '📘',
      total: countFromCatalog(s.id),
    }));
  setState('subjects', subjects);
  return subjects;
}

/** @param {string} id */
export function getSubjectById(id) {
  return getState('subjects').find((s) => s.id === id) || null;
}

/** Danh sách mức độ chuẩn: [{id, name}] */
export function getLevels() {
  return taxonomy ? taxonomy.levels.map((l) => ({ ...l })) : [];
}

/** @param {string} levelId */
export function getLevelName(levelId) {
  const lv = taxonomy?.levels.find((l) => l.id === levelId);
  return lv ? lv.name : levelId || '';
}

/**
 * Danh sách chuyên đề của một môn kèm số câu theo từng mức (lấy từ catalog + overlay, không tải pack).
 * @param {string} subjectId
 * @returns {Promise<TopicInfo[]>}
 */
export async function loadTopics(subjectId, { includeEmpty = false } = {}) {
  await ensureCatalog();
  const subj = taxonomy.subjects.find((s) => s.id === subjectId);
  if (!subj) return [];

  const list = subj.topics
    .map((t) => {
      const levels = taxonomy.levels
        .map((lv) => {
          const info = getEffectivePackInfo(`${subj.code}-${t.id}-${lv.id}`);
          return info && info.n > 0 ? { id: lv.id, name: lv.name, count: info.n, byPart: info.p } : null;
        })
        .filter(Boolean);
      return {
        id: t.id,
        name: t.name,
        icon: t.icon || '📂',
        desc: t.desc || '',
        grade: Number.isFinite(Number(t.grade)) ? Number(t.grade) : 12,
        domain: t.domain || '',
        total: levels.reduce((sum, l) => sum + l.count, 0),
        levels,
      };
    });

  return includeEmpty ? list : list.filter((t) => t.total > 0);
}

/**
 * Danh sách packId khớp phạm vi (môn + chuyên đề + mức; null = tất cả).
 * @param {string} subjectId
 * @param {{topicId?: string|null, levelId?: string|null}} [scope]
 * @returns {string[]}
 */
function packIdsForScope(subjectId, scope = {}) {
  const subj = taxonomy?.subjects.find((s) => s.id === subjectId);
  if (!subj) return [];
  const ids = [];
  subj.topics.forEach((t) => {
    if (scope.topicId && t.id !== scope.topicId) return;
    taxonomy.levels.forEach((lv) => {
      if (scope.levelId && lv.id !== scope.levelId) return;
      const pid = `${subj.code}-${t.id}-${lv.id}`;
      const info = getEffectivePackInfo(pid);
      if (info && info.n > 0) ids.push(pid);
    });
  });
  return ids;
}

function countFromCatalog(subjectId, scope = {}) {
  return packIdsForScope(subjectId, scope).reduce((sum, pid) => sum + (getEffectivePackInfo(pid)?.n || 0), 0);
}

/**
 * Tra cứu danh sách câu hỏi theo mảng ID (hỗ trợ cả ID kho chuẩn `TOAN-HHKG-VD-000142`,
 * ID giáo viên đóng góp đã thăng hạng `TGV...-TOAN-HHKG-VD-000001`, lẫn key kiểu cũ qua `legacy-key-map.json`).
 * @param {string[]} keys
 * @returns {Promise<Question[]>}
 */
export async function loadQuestionsByKeys(keys = []) {
  if (!Array.isArray(keys) || keys.length === 0) return [];
  await ensureCatalog();

  let ids = keys.map((k) => String(k || ''));
  if (ids.some((k) => k.includes(':'))) {
    if (!legacyKeyMap) {
      try {
        legacyKeyMap = await fetchJson(`${DATA_DIR}legacy-key-map.json`);
      } catch (err) {
        console.warn('[data] Không tải được legacy-key-map.json:', err);
        legacyKeyMap = {};
      }
    }
    ids = ids.map((k) => (k.includes(':') ? legacyKeyMap[k] || '' : k));
  }

  const packIds = new Set();
  ids.forEach((id) => {
    // Khớp cả `TOAN-HHKG-VD-000142`, `TIN-CHUONG1-NB-000001` và `TGV07-TOAN-HHKG-VD-000003`
    const m = /^(?:T[A-Z0-9]+-)?([A-Z0-9_]+-[A-Z0-9_]+-[A-Z0-9_]+)-\d+$/.exec(id);
    if (m && getEffectivePackInfo(m[1])) packIds.add(m[1]);
  });

  const byId = new Map();
  await Promise.all(
    [...packIds].map(async (pid) => {
      try {
        (await loadPack(pid)).forEach((q) => byId.set(q.id, q));
      } catch (err) {
        console.warn(`[data] Không tải được pack ${pid}:`, err);
      }
    })
  );

  const result = [];
  ids.forEach((id) => {
    const q = byId.get(id);
    if (q) result.push(structuredClone(q));
  });
  return result;
}

/* --------------------------------------------------------------------------
   Câu hỏi & Lọc theo Phần ôn (Part 1, 2, 3)
   -------------------------------------------------------------------------- */

/**
 * @typedef {Object} QuestionFilterOptions
 * @property {number[]} [parts]       Các phần ôn cần lọc: [1, 2, 3]
 * @property {string|null} [topicId]  Mã chuyên đề (VD: 'HHKG'); null = tất cả
 * @property {string|null} [levelId]  Mức độ ('NB'|'TH'|'VD'|'VDC'); null = tất cả
 */

/**
 * Tải câu hỏi theo môn (+ chuyên đề, mức độ, phần ôn). Trả về BẢN SAO để xáo trộn không làm hỏng cache.
 * @param {string} subjectId
 * @param {QuestionFilterOptions} [opts]
 * @returns {Promise<Question[]>}
 */
export async function loadQuestions(subjectId, opts = {}) {
  await ensureCatalog();
  const packs = await Promise.all(
    packIdsForScope(subjectId, opts).map((pid) => loadPack(pid))
  );
  return structuredClone(filterQuestionsByParts(packs.flat(), opts.parts));
}

/**
 * Lọc danh sách câu hỏi theo các phần ôn (1: MCQ, 2: Đúng/Sai, 3: Trả lời ngắn).
 * @param {Question[]} questions
 * @param {number[]} [parts]
 * @returns {Question[]}
 */
export function filterQuestionsByParts(questions, parts) {
  if (!Array.isArray(questions)) return [];
  if (!Array.isArray(parts)) return questions;

  const partSet = new Set(parts.map((p) => Number(p)));
  if (partSet.size === 0) return [];

  return questions.filter((q) => {
    const qPart = Number(q.part) || TYPE_TO_PART[q.type] || 1;
    return partSet.has(qPart);
  });
}

/**
 * Thống kê số câu theo từng phần (1, 2, 3) cho một phạm vi — đọc từ catalog nên tức thì, không tải pack.
 * @param {string} subjectId
 * @param {{topicId?: string|null, levelId?: string|null}} [scope]
 * @returns {Promise<{total: number, byPart: {1: number, 2: number, 3: number}}|null>}
 */
export async function getQuestionBreakdown(subjectId, scope = {}) {
  try {
    await ensureCatalog();
    const byPart = { 1: 0, 2: 0, 3: 0 };
    packIdsForScope(subjectId, scope).forEach((pid) => {
      const info = getEffectivePackInfo(pid);
      if (!info) return;
      byPart[1] += info.p[0];
      byPart[2] += info.p[1];
      byPart[3] += info.p[2];
    });
    return { total: byPart[1] + byPart[2] + byPart[3], byPart };
  } catch (err) {
    console.warn('[data] Thống kê câu hỏi lỗi:', err);
    return null;
  }
}

/**
 * Đếm số câu theo phạm vi (không tải pack). Không throw.
 * @param {string} subjectId
 * @param {{topicId?: string|null, levelId?: string|null}} [scope]
 * @returns {Promise<number|null>}
 */
export async function countQuestions(subjectId, scope = {}) {
  const breakdown = await getQuestionBreakdown(subjectId, scope);
  return breakdown ? breakdown.total : null;
}

/**
 * Đếm tồn kho câu hỏi khả dụng cho đúng 1 ô Ma trận (Môn + Chuyên đề/Tất cả + Mức độ + Phần 1/2/3).
 * Đọc trực tiếp từ `catalog.json` + `overlayManifest` trong RAM -> O(1), tốn 0 lượt tải pack.
 * @param {string} subjectId
 * @param {{topicId?: string|null, levelId?: string|null, part?: 1|2|3}} cell
 * @returns {Promise<number>}
 */
export async function getBlueprintInventory(subjectId, { topicId = null, levelId = null, part = 1 } = {}) {
  await ensureCatalog();
  const partIdx = (Number(part) || 1) - 1;
  if (partIdx < 0 || partIdx > 2) return 0;
  return packIdsForScope(subjectId, { topicId: topicId || null, levelId: levelId || null })
    .reduce((sum, pid) => sum + (getEffectivePackInfo(pid)?.p?.[partIdx] || 0), 0);
}

/* --------------------------------------------------------------------------
   Tải, Gộp Lớp phủ Delta & Chuẩn hóa Pack
   -------------------------------------------------------------------------- */

function parsePackIdParts(packId) {
  const [code = '', topic = '', level = 'TH'] = String(packId || '').split('-');
  const subj = taxonomy?.subjects?.find((s) => s.code === code);
  return {
    code,
    subjectId: subj ? subj.id : code.toLowerCase(),
    topicId: topic,
    levelId: level,
  };
}

/**
 * Nạp phần câu hỏi Lớp phủ (Hot-Overlay) của 1 pack từ IndexedDB hoặc Firestore (tối đa 1 lượt đọc khi có hash mới).
 * @param {string} packId
 * @returns {Promise<Array<Object>>}
 */
async function loadOverlayQuestionsForPack(packId) {
  const ovMeta = overlayManifest?.packs?.[packId];
  if (!ovMeta) return [];

  const cached = await idbGetOverlayPack(packId);
  if (cached && cached.v === ovMeta.v && Array.isArray(cached.questions)) {
    return cached.questions;
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return Array.isArray(cached?.questions) ? cached.questions : [];
  }

  try {
    const snap = await getDoc(doc(db, COLLECTIONS.PACKS_OVERLAY, packId));
    if (snap.exists()) {
      const data = snap.data() || {};
      const qs = Array.isArray(data.questions) ? data.questions : [];
      await idbPutOverlayPack({ packId, v: ovMeta.v, questions: qs, updatedAt: Date.now() });
      return qs;
    }
  } catch (err) {
    console.warn(`[data] Không tải được overlay pack ${packId}:`, err);
  }
  return Array.isArray(cached?.questions) ? cached.questions : [];
}

/**
 * Nạp 1 pack hoàn chỉnh = Pack tĩnh CDN + Lớp phủ Delta-Sync (ưu tiên bản mới hơn theo ID, ẩn câu `status === 'retired'`).
 * @param {string} packId   VD: `TOAN-HHKG-VD`
 * @returns {Promise<Question[]>}
 */
async function loadPack(packId) {
  if (packCache.has(packId)) return packCache.get(packId);
  if (packInflightMap.has(packId)) return packInflightMap.get(packId);

  const task = (async () => {
    const baseInfo = catalog.packs[packId];
    const ovMeta = overlayManifest?.packs?.[packId];
    if (!baseInfo && !ovMeta) throw new Error(`Pack ${packId} không có trong catalog hoặc lớp phủ`);

    const meta = parsePackIdParts(packId);
    let baseQuestionsRaw = [];
    let baseStimuliMap = null;
    if (baseInfo) {
      const raw = await fetchJson(`${DATA_DIR}bank/${packPath(packId)}?v=${baseInfo.v}`);
      if (raw && Array.isArray(raw.questions)) {
        baseQuestionsRaw = raw.questions;
        if (raw.stimuli && typeof raw.stimuli === 'object') baseStimuliMap = raw.stimuli;
      }
    }

    const overlayQuestionsRaw = ovMeta ? await loadOverlayQuestionsForPack(packId) : [];

    // Gộp theo ID: câu trong Overlay có thể thêm mới, ghi đè sửa nóng, hoặc đánh dấu `status: 'retired'`
    const retiredIds = new Set();
    const overlayById = new Map();
    overlayQuestionsRaw.forEach((oq) => {
      if (!oq || !oq.id) return;
      if (oq.status === 'retired') {
        retiredIds.add(String(oq.id));
        return;
      }
      if (oq.targetPackId && oq.targetPackId !== packId) {
        retiredIds.add(String(oq.id));
        return;
      }
      overlayById.set(String(oq.id), oq);
    });

    const mergedRaw = [];
    const seen = new Set();

    baseQuestionsRaw.forEach((bq) => {
      const qid = String(bq?.id || '');
      if (!qid || retiredIds.has(qid)) return;
      if (overlayById.has(qid)) {
        mergedRaw.push(overlayById.get(qid));
        overlayById.delete(qid);
      } else {
        mergedRaw.push(bq);
      }
    });

    overlayById.forEach((oq) => {
      mergedRaw.push(oq);
    });

    const list = [];
    const packVersion = ovMeta?.v || baseInfo?.v || null;
    mergedRaw.forEach((item, i) => {
      const q = normalizeQuestion(item, {
        subjectId: item.subjectId || meta.subjectId,
        topicId: item.topicId || meta.topicId,
        levelId: item.levelId || meta.levelId,
        packVersion,
        index: i,
        file: packId,
      });
      if (!q || seen.has(q.id)) return;
      seen.add(q.id);
      list.push(q);
    });

    const hydratedList = baseStimuliMap || list.some((q) => q.groupId || q.stimulus)
      ? hydrateQuestionStimuli(list, baseStimuliMap)
      : list;
    packCache.set(packId, hydratedList);
    return hydratedList;
  })().finally(() => {
    packInflightMap.delete(packId);
  });

  packInflightMap.set(packId, task);
  return task;
}

/**
 * Ghi / Cập nhật nóng 1 hoặc nhiều câu hỏi vào Lớp phủ Firestore (`question_packs_overlay/{packId}`)
 * và cập nhật chỉ mục `system_meta/catalog_manifest` để mọi học sinh nhận câu mới mà không cần redeploy.
 * @param {string} targetPackId  VD: `TOAN-HHKG-VD`
 * @param {Array<Object>} newOrUpdatedQuestions
 */
export async function upsertQuestionsToPackOverlay(targetPackId, newOrUpdatedQuestions = []) {
  await ensureCatalog();
  if (!targetPackId || !Array.isArray(newOrUpdatedQuestions) || !newOrUpdatedQuestions.length) return null;

  let existingOverlay = [];
  try {
    const snap = await getDoc(doc(db, COLLECTIONS.PACKS_OVERLAY, targetPackId));
    if (snap.exists() && Array.isArray(snap.data()?.questions)) {
      existingOverlay = snap.data().questions;
    }
  } catch {
    const localRec = await idbGetOverlayPack(targetPackId);
    if (localRec && Array.isArray(localRec.questions)) existingOverlay = localRec.questions;
  }

  const byId = new Map();
  existingOverlay.forEach((q) => {
    if (q?.id) byId.set(String(q.id), q);
  });

  newOrUpdatedQuestions.forEach((q) => {
    if (!q?.id) return;
    const prev = byId.get(String(q.id));
    byId.set(String(q.id), {
      ...prev,
      ...q,
      version: (Number(prev?.version) || 1) + (prev ? 1 : 0),
      updatedAt: Date.now(),
    });
  });

  const mergedOverlayList = [...byId.values()];
  const baseIds = new Set();
  if (catalog.packs[targetPackId]) {
    try {
      const rawBase = await fetchJson(`${DATA_DIR}bank/${packPath(targetPackId)}?v=${catalog.packs[targetPackId].v}`);
      (rawBase?.questions || []).forEach((bq) => {
        if (bq?.id) baseIds.add(String(bq.id));
      });
    } catch { /* ignore */ }
  }

  // Tính chênh lệch số lượng câu theo Phần [P1, P2, P3] so với pack tĩnh gốc
  const addedP = [0, 0, 0];
  mergedOverlayList.forEach((oq) => {
    const pIdx = Math.min(2, Math.max(0, (Number(oq.part) || 1) - 1));
    const isInBase = baseIds.has(String(oq.id));
    if (oq.status === 'retired' || (oq.targetPackId && oq.targetPackId !== targetPackId)) {
      if (isInBase) addedP[pIdx] -= 1;
    } else if (!isInBase) {
      addedP[pIdx] += 1;
    }
  });

  const newVersionHash = `ov_${Date.now().toString(36)}_${mergedOverlayList.length}`;
  const packRecord = {
    packId: targetPackId,
    v: newVersionHash,
    questions: mergedOverlayList,
    updatedAt: Date.now(),
  };

  await idbPutOverlayPack(packRecord);
  overlayManifest.packs = overlayManifest.packs || {};
  overlayManifest.packs[targetPackId] = {
    v: newVersionHash,
    addedP,
    overlayCount: mergedOverlayList.length,
    updatedAt: Date.now(),
  };
  saveLocalOverlayManifest(overlayManifest);
  packCache.delete(targetPackId);

  if (typeof navigator === 'undefined' || navigator.onLine) {
    const batch = writeBatch(db);
    batch.set(
      doc(db, COLLECTIONS.PACKS_OVERLAY, targetPackId),
      {
        ...packRecord,
        serverUpdatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    batch.set(
      doc(db, COLLECTIONS.SYSTEM_META, 'catalog_manifest'),
      {
        packs: { [targetPackId]: overlayManifest.packs[targetPackId] },
        updatedAt: Date.now(),
        serverUpdatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await batch.commit();
  }

  await loadSubjects();
  return packRecord;
}

/**
 * Xuất toàn bộ các Pack Lớp phủ hiện có thành 1 JSON tổng hợp (`export-overlay.json`)
 * để Admin định kỳ gộp ngược về Git repo tĩnh nếu muốn.
 */
export async function exportAllOverlaysSnapshot() {
  await ensureCatalog();
  await syncBankOverlayManifest(true);
  const packIds = Object.keys(overlayManifest?.packs || {});
  const packsData = {};

  for (const pid of packIds) {
    packsData[pid] = await loadOverlayQuestionsForPack(pid);
  }
  const localAll = await idbGetAllOverlayPacks();
  localAll.forEach((rec) => {
    if (rec?.packId && !packsData[rec.packId]) {
      packsData[rec.packId] = rec.questions || [];
    }
  });

  return {
    exportedAt: new Date().toISOString(),
    manifest: overlayManifest,
    packs: packsData,
  };
}

/** `TOAN-HHKG-VD` -> `toan/HHKG-VD.json` */
function packPath(packId) {
  const [code, topic, level] = packId.split('-');
  const subj = taxonomy.subjects.find((s) => s.code === code);
  return `${subj ? subj.id : code.toLowerCase()}/${topic}-${level}.json`;
}

/**
 * @param {any} raw
 * @param {{subjectId: string, topicId: string, levelId: string, index: number, file: string}} ctx
 * @returns {Question|null}
 */
function normalizeQuestion(raw, ctx) {
  const where = `${ctx.file}.json [#${ctx.index}]`;
  const warn = (msg) => { console.warn(`[data] ${where}: ${msg} — bỏ qua câu này.`); return null; };

  if (!raw || typeof raw !== 'object') return warn('không phải object');

  const type = TYPE_ALIASES[String(raw.type || '').toLowerCase().trim()];
  if (!type) return warn(`type "${raw.type}" không hợp lệ`);

  const question = typeof raw.question === 'string' ? raw.question.trim() : '';
  if (!question) return warn('thiếu nội dung "question"');

  const id = String(raw.id || '').trim();
  if (!id) return warn('thiếu "id"');
  const rawPart = Number(raw.part);
  const part = rawPart === 1 || rawPart === 2 || rawPart === 3 ? rawPart : TYPE_TO_PART[type];

  const keepEvidence = ['toan','vatly','tinhoc'].includes(ctx.subjectId);
  const rawVersion = raw.version !== undefined && raw.version !== null && String(raw.version).trim() !== ''
    ? raw.version
    : null;
  const groupMeta = normalizeQuestionGroupFields({
    groupId: raw.groupId,
    groupOrder: raw.groupOrder,
    groupSize: raw.groupSize,
    groupRefNum: raw.groupRefNum,
    groupRefStart: raw.groupRefStart,
    groupRefEnd: raw.groupRefEnd,
    stimulus: raw.stimulus ?? raw.sharedStimulus ?? raw.passage ?? raw.sharedContext,
  });
  const base = {
    key: id,
    id,
    part,
    type,
    subjectId: ctx.subjectId,
    topicId: ctx.topicId,
    levelId: ctx.levelId,
    ...(groupMeta.groupId ? { groupId: groupMeta.groupId } : {}),
    ...(groupMeta.groupOrder ? { groupOrder: groupMeta.groupOrder } : {}),
    ...(groupMeta.groupSize ? { groupSize: groupMeta.groupSize } : {}),
    ...(groupMeta.groupRefNum ? { groupRefNum: groupMeta.groupRefNum } : {}),
    ...(groupMeta.groupRefStart ? { groupRefStart: groupMeta.groupRefStart } : {}),
    ...(groupMeta.groupRefEnd ? { groupRefEnd: groupMeta.groupRefEnd } : {}),
    ...(groupMeta.stimulus ? { stimulus: groupMeta.stimulus } : {}),
    ...(rawVersion !== null ? { version: rawVersion } : {}),
    ...(ctx.packVersion ? { packVersion: String(ctx.packVersion) } : {}),
    ...(keepEvidence && typeof raw.qualityFlag === 'string' && {qualityFlag:raw.qualityFlag}),
    ...(keepEvidence && typeof raw.evalSource === 'string' && {evalSource:raw.evalSource}),
    ...(keepEvidence && typeof raw.allowSelectiveHarvest === 'boolean' && {allowSelectiveHarvest:raw.allowSelectiveHarvest}),
    ...(keepEvidence && raw.empiricalIrt && {empiricalIrt:raw.empiricalIrt}),
    ...(keepEvidence && raw.stmtLevels && typeof raw.stmtLevels === 'object' && {stmtLevels:raw.stmtLevels}),
    skill: typeof raw.skill === 'string' && raw.skill ? raw.skill : null,
    question,
    image: typeof raw.image === 'string' && raw.image.trim() ? raw.image.trim() : null,
    geogebra: (() => {
      if (typeof raw.geogebra === 'string' && raw.geogebra.trim()) {
        return { file: raw.geogebra.trim(), app: 'classic', title: '' };
      }
      if (raw.geogebra && typeof raw.geogebra === 'object' && typeof raw.geogebra.file === 'string' && raw.geogebra.file.trim()) {
        return {
          file: raw.geogebra.file.trim(),
          app: raw.geogebra.app === '3d' ? '3d' : 'classic',
          title: typeof raw.geogebra.title === 'string' ? raw.geogebra.title.trim() : '',
        };
      }
      return null;
    })(),
    explanation: typeof raw.explanation === 'string' ? raw.explanation.trim() : '',
    shuffle: raw.shuffle !== false,
  };

  /* ---- Phần 1: Trắc nghiệm nhiều lựa chọn ---- */
  if (type === 'mcq') {
    if (!Array.isArray(raw.options) || raw.options.length < 2) return warn('cần ít nhất 2 "options"');

    const options = raw.options.map((o, idx) =>
      typeof o === 'object' && o !== null
        ? {
            text: String(o.text ?? ''),
            shuffle: o.shuffle !== false,
            index: idx,
            ...(o.image ? { image: String(o.image) } : {}),
          }
        : { text: String(o ?? ''), shuffle: true, index: idx }
    );

    let answer = raw.answer;
    if (typeof answer === 'string' && /^[A-Za-z]$/.test(answer.trim())) {
      answer = answer.trim().toUpperCase().charCodeAt(0) - 65;
    }
    answer = Number(answer);
    if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) {
      return warn(`"answer" phải là index 0..${options.length - 1} hoặc chữ cái`);
    }
    return { ...base, options, answer };
  }

  /* ---- Phần 2: Trắc nghiệm Đúng / Sai (Gồm 4 ý a, b, c, d trong 1 câu) ---- */
  if (type === 'truefalse') {
    const parseBool = (val) => {
      const v = typeof val === 'string' ? val.trim().toLowerCase() : val;
      if (v === true || v === 'true' || v === 'đúng' || v === 'dung' || v === 1) return true;
      if (v === false || v === 'false' || v === 'sai' || v === 0) return false;
      return null;
    };

    if (Array.isArray(raw.statements) && raw.statements.length > 0) {
      const defaultIds = ['a', 'b', 'c', 'd'];
      const statements = [];
      for (let i = 0; i < raw.statements.length; i += 1) {
        const s = raw.statements[i];
        if (!s || typeof s !== 'object') continue;
        const sId = String(s.id || defaultIds[i] || `s${i + 1}`).trim().toLowerCase();
        const sText = String(s.text ?? s.question ?? '').trim();
        const sAns = parseBool(s.answer);
        if (sAns === null) return warn(`ý "${sId}" thiếu answer true/false hợp lệ`);
        statements.push({
          id: sId,
          text: sText,
          answer: sAns,
          ...(keepEvidence && s.empiricalIrt && {empiricalIrt:s.empiricalIrt}),
          ...(keepEvidence && typeof s.levelId === 'string' && {levelId:s.levelId}),
          ...(keepEvidence && typeof s.level === 'string' && {level:s.level}),
          explanation: typeof s.explanation === 'string' ? s.explanation.trim() : '',
        });
      }
      if (!statements.length) return warn('danh sách "statements" rỗng');
      return {
        ...base,
        options: [],
        statements,
        answer: statements.map((s) => s.answer),
      };
    }

    // Fallback cho câu Đúng/Sai đơn lẻ (nếu có) -> tự bọc thành 1 mệnh đề a)
    const isTrue = parseBool(raw.answer);
    if (isTrue === null) return warn('"answer" phải là true hoặc false');

    return {
      ...base,
      options: [],
      statements: [
        {
          id: 'a',
          text: base.question,
          answer: isTrue,
          explanation: base.explanation,
        },
      ],
      answer: [isTrue],
    };
  }

  /* ---- Phần 3: Trắc nghiệm Trả lời ngắn ---- */
  const answers = (Array.isArray(raw.answer) ? raw.answer : [raw.answer])
    .filter((a) => typeof a === 'string' || typeof a === 'number')
    .map((a) => String(a).trim())
    .filter(Boolean);
  if (!answers.length) return warn('"answer" của câu trả lời ngắn đang trống');

  return { ...base, options: [], answer: answers };
}
