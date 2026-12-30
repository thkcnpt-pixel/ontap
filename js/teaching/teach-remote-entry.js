/* ==========================================================================
   js/teaching/teach-remote-entry.js — Logic Tay Cầm Điều Khiển Từ Điện Thoại
   Dev by Thkc
   ========================================================================== */

import { createRemotePhoneClient, getDefaultRemoteRelayUrl } from './teaching-remote.js';

const params = new URLSearchParams(window.location.search);
const relayUrl = params.get('relay') || getDefaultRemoteRelayUrl() || `${window.location.origin}/api/teach-remote`;

const client = createRemotePhoneClient({ relayBaseUrl: relayUrl });

const badgeEl = document.getElementById('remote-conn-badge');
const msgEl = document.getElementById('remote-msg');
const pairForm = /** @type {HTMLFormElement|null} */ (document.getElementById('remote-pair-form'));
const pairSubmitBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById('btn-remote-pair'));
const sessionInput = /** @type {HTMLInputElement|null} */ (document.getElementById('remote-session-input'));
const codeInput = /** @type {HTMLInputElement|null} */ (document.getElementById('remote-code-input'));
const deviceInput = /** @type {HTMLInputElement|null} */ (document.getElementById('remote-device-input'));
if (pairSubmitBtn) pairSubmitBtn.disabled = false;
const controlsCard = document.getElementById('remote-controls-card');
const deckTitleEl = document.getElementById('remote-deck-title');
const slideTitleEl = document.getElementById('remote-slide-title');

let statusTimer = null;
let lastState = null;

function showMsg(text, isError = false) {
  if (!msgEl) return;
  if (!text) {
    msgEl.hidden = true;
    msgEl.textContent = '';
    return;
  }
  msgEl.hidden = false;
  msgEl.textContent = text;
  msgEl.classList.toggle('remote-msg--error', isError);
}

function setBadge(text, isError = false) {
  if (!badgeEl) return;
  badgeEl.textContent = text;
  badgeEl.classList.toggle('remote-badge--bad', isError);
}

function renderHostState(st) {
  if (!st) return;
  lastState = st;
  if (deckTitleEl) deckTitleEl.textContent = st.deckTitle || 'Bài giảng';
  if (slideTitleEl) {
    slideTitleEl.textContent = `Trang ${(st.slideIndex || 0) + 1} / ${st.totalSlides || 1} · ${st.slideTitle || ''}`;
  }
  document.getElementById('rbtn-hint')?.classList.toggle('is-active', Boolean(st.revealHint));
  document.getElementById('rbtn-answer')?.classList.toggle('is-active', Boolean(st.revealAnswer));
  document.getElementById('rbtn-laser')?.classList.toggle('is-active', Boolean(st.laserActive));
  document.getElementById('rbtn-lay-slide')?.classList.toggle('is-active', st.layoutMode === 'slide');
  document.getElementById('rbtn-lay-split')?.classList.toggle('is-active', st.layoutMode === 'split');
  document.getElementById('rbtn-lay-board')?.classList.toggle('is-active', st.layoutMode === 'board');
  const stepBtn = document.getElementById('rbtn-step');
  if (stepBtn) stepBtn.textContent = `Bước (${st.revealedSteps || 0}/${st.totalSteps || 0})`;
}

function handleRevoked(reason) {
  if (statusTimer) {
    clearInterval(statusTimer);
    statusTimer = null;
  }
  client.clearAuth();
  if (controlsCard) controlsCard.hidden = true;
  if (pairForm) pairForm.hidden = false;
  setBadge('Đã bị thu hồi', true);
  showMsg(reason || 'Quyền điều khiển thiết bị này đã bị thu hồi.', true);
}

async function pollStatus() {
  if (!client.isPaired()) return;
  try {
    const res = await client.fetchStatus();
    if (res?.state) renderHostState(res.state);
  } catch (err) {
    if (err?.status === 401 || err?.status === 403) {
      handleRevoked(err.message);
    }
  }
}

async function performPair() {
  const sid = sessionInput?.value?.trim() || '';
  const code = codeInput?.value?.trim().toUpperCase() || '';
  const label = deviceInput?.value?.trim() || 'Điện thoại GV';
  showMsg('');
  try {
    const res = await client.pair({ sessionId: sid, pairCode: code, deviceLabel: label });
    if (pairForm) pairForm.hidden = true;
    if (controlsCard) controlsCard.hidden = false;
    setBadge('Đã ghép nối an toàn', false);
    showMsg('Đã kết nối! Bạn có thể điều khiển trình chiếu từ thiết bị này.');
    if (res.state) renderHostState(res.state);
    if (statusTimer) clearInterval(statusTimer);
    statusTimer = setInterval(pollStatus, 700);
    // Xóa mã ghép 1 lần khỏi thanh địa chỉ trình duyệt
    try {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('c');
      history.replaceState(null, '', cleanUrl.toString());
    } catch { /* ignore */ }
  } catch (err) {
    setBadge('Ghép nối bị từ chối', true);
    showMsg(err?.message || 'Không ghép nối được.', true);
  }
}

pairForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  performPair();
});

document.querySelectorAll('[data-rcmd]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const el = /** @type {HTMLElement} */ (btn);
    const type = el.dataset.rcmd || '';
    const payload = {};
    if (el.dataset.mode) payload.mode = el.dataset.mode;
    if (el.dataset.delta) payload.delta = Number(el.dataset.delta);
    try {
      const res = await client.sendCommand(type, payload);
      if (res?.state) renderHostState(res.state);
      showMsg('');
    } catch (err) {
      if (err?.status === 401 || err?.status === 403) {
        handleRevoked(err.message);
      } else {
        showMsg(err?.message || 'Không gửi được lệnh.', true);
      }
    }
  });
});

document.getElementById('btn-remote-disconnect')?.addEventListener('click', () => {
  handleRevoked('Đã ngắt kết nối điều khiển trên thiết bị này.');
  setBadge('Đã ngắt kết nối', false);
});

// Điền sẵn từ QR URL (nếu có)
const initS = params.get('s') || '';
const initC = params.get('c') || '';
if (sessionInput && initS) sessionInput.value = initS;
if (codeInput && initC) codeInput.value = initC;
if (initS && initC && params.get('autopair') === '1') {
  performPair();
}

// Debug hook chỉ trên localhost cho test 2 profile độc lập
if (/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || '')) {
  window.__thkcRemoteDebug = {
    client,
    getLastState: () => lastState,
    performPair,
  };
}
