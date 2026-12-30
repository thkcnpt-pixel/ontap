/* ==========================================================================
   js/teaching/teaching-stage.js — Bộ dựng Sân khấu Slide 1280×720 dùng chung
   - Dùng chung cho cả màn hình Trình chiếu của Giáo viên VÀ cửa sổ Học sinh
     (`teach-screen.html`) để đảm bảo đồng bộ bố cục & nét vẽ 1:1 khi resize.
   - Render an toàn XSS 100% (`textContent` / `renderSafeRichText` + KaTeX).
   - Hỗ trợ: Slide câu hỏi (MCQ/Đúng-Sai/Trả lời ngắn), Slide lý thuyết (văn bản,
     công thức, ảnh, video, GeoGebra), mở dần gợi ý/bước giải/đáp án, bảng nháp,
     rèm che/mở, đồng hồ đếm ngược và thẻ gọi ngẫu nhiên.
   Dev by Thkc
   ========================================================================== */

import { renderSafeRichText, renderMathNow } from '../core/dom.js';
import { STAGE_WIDTH, STAGE_HEIGHT, sanitizeImageUrl, buildGeoGebraEmbedUrl, makeLocalId } from './teaching-model.js';

const PART_LABELS = {
  1: 'Phần I · Trắc nghiệm',
  2: 'Phần II · Đúng / Sai',
  3: 'Phần III · Trả lời ngắn',
};

/**
 * Định dạng giây -> MM:SS.
 * @param {number} sec
 * @returns {string}
 */
export function formatTimerClock(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/**
 * Áp dụng tỷ lệ co giãn đồng nhất cho khung 1280×720 theo kích thước khung nhìn hiện tại.
 * @param {HTMLElement} viewportEl
 * @param {HTMLElement} frameEl
 * @param {{ zoom?: number, panX?: number, panY?: number }} [view]
 * @returns {number} baseScale hiện tại
 */
export function fitStageFrame(viewportEl, frameEl, view = {}) {
  if (!viewportEl || !frameEl) return 1;
  const vw = viewportEl.clientWidth || STAGE_WIDTH;
  const vh = viewportEl.clientHeight || STAGE_HEIGHT;
  const pad = vw < 700 ? 8 : 20;
  const availW = Math.max(240, vw - pad * 2);
  const availH = Math.max(160, vh - pad * 2);
  const baseScale = Math.min(availW / STAGE_WIDTH, availH / STAGE_HEIGHT);
  const zoom = Number(view.zoom) > 0 ? Number(view.zoom) : 1;
  const panX = Number(view.panX) || 0;
  const panY = Number(view.panY) || 0;
  const totalScale = baseScale * zoom;
  frameEl.style.transform = `translate(${panX}px, ${panY}px) scale(${totalScale})`;
  frameEl.dataset.scale = String(totalScale);
  return baseScale;
}

/**
 * Dựng nội dung công khai của 1 slide vào phần tử đích (an toàn XSS + KaTeX).
 * Nhận đầu vào là `publicSlide` (đã qua `buildStudentPayload` — không có dữ liệu ẩn).
 * @param {HTMLElement} contentEl
 * @param {Object|null} publicSlide
 * @param {{ deckTitle?: string, slideIndex?: number, totalSlides?: number, fontScale?: number, onOpenGeoGebra?: (url: string) => void }} [opts]
 */
export function renderPublicSlideContent(contentEl, publicSlide, opts = {}) {
  if (!contentEl) return;
  const fontScale = Number(opts.fontScale) || 1;
  contentEl.style.setProperty('--teach-font-scale', String(fontScale));

  if (!publicSlide) {
    const empty = document.createElement('div');
    empty.className = 'teach-stage-empty';
    const h = document.createElement('h2');
    h.textContent = opts.deckTitle || 'Không gian trình chiếu';
    const p = document.createElement('p');
    p.textContent = 'Chưa có trang nào trong bài giảng. Hãy chọn đề hoặc thêm trang lý thuyết.';
    empty.append(h, p);
    contentEl.replaceChildren(empty);
    return;
  }

  const wrap = document.createElement('div');
  wrap.className = `teach-slide-body teach-slide-body--${publicSlide.kind}`;

  // Header slide (nhãn số trang + loại trang)
  const head = document.createElement('header');
  head.className = 'teach-slide-head';
  const badge = document.createElement('span');
  badge.className = 'teach-slide-badge';
  badge.textContent = publicSlide.kind === 'theory'
    ? 'Lý thuyết'
    : (PART_LABELS[publicSlide.part] || 'Câu hỏi');

  const titleEl = document.createElement('h2');
  titleEl.className = 'teach-slide-title';
  titleEl.textContent = publicSlide.title || `Trang ${(opts.slideIndex || 0) + 1}`;

  const counter = document.createElement('span');
  counter.className = 'teach-slide-counter';
  counter.textContent = `${(opts.slideIndex || 0) + 1} / ${Math.max(1, opts.totalSlides || 1)}`;

  head.append(badge, titleEl, counter);
  wrap.appendChild(head);

  if (publicSlide.kind === 'theory') {
    buildTheoryContent(wrap, publicSlide, opts);
  } else {
    buildQuestionContent(wrap, publicSlide, opts);
  }

  // Khối Gợi ý (chỉ tồn tại khi GV đã bật mở gợi ý)
  if (publicSlide.hint) {
    const hintBox = document.createElement('section');
    hintBox.className = 'teach-reveal-box teach-reveal-box--hint';
    const hintLabel = document.createElement('div');
    hintLabel.className = 'teach-reveal-box__label';
    hintLabel.textContent = 'Gợi ý';
    const hintBody = document.createElement('div');
    hintBody.className = 'teach-reveal-box__text math-content';
    renderSafeRichText(hintBody, publicSlide.hint);
    hintBox.append(hintLabel, hintBody);
    wrap.appendChild(hintBox);
  }

  // Khối Các bước giải đã mở dần
  if (Array.isArray(publicSlide.steps) && publicSlide.steps.length > 0) {
    const stepsBox = document.createElement('section');
    stepsBox.className = 'teach-reveal-box teach-reveal-box--steps';
    const stepsLabel = document.createElement('div');
    stepsLabel.className = 'teach-reveal-box__label';
    stepsLabel.textContent = `Hướng dẫn giải (${publicSlide.steps.length}/${publicSlide.totalSteps || publicSlide.steps.length} bước)`;
    const ol = document.createElement('ol');
    ol.className = 'teach-steps-list';
    publicSlide.steps.forEach((stepText) => {
      const li = document.createElement('li');
      li.className = 'teach-steps-list__item math-content';
      renderSafeRichText(li, stepText);
      ol.appendChild(li);
    });
    stepsBox.append(stepsLabel, ol);
    wrap.appendChild(stepsBox);
  }

  contentEl.replaceChildren(wrap);
  renderMathNow(wrap, { force: true });
}

function buildQuestionContent(wrap, slide, opts) {
  const hasStimulus = Boolean(
    slide.stimulus &&
    (slide.stimulus.content || slide.stimulus.instruction || slide.stimulus.title || slide.stimulus.image)
  );
  let targetWrap = wrap;

  if (hasStimulus) {
    const split = document.createElement('div');
    split.className = 'teach-stimulus-split';

    const stimCol = document.createElement('aside');
    stimCol.className = 'teach-stimulus-pane';
    const stimTag = document.createElement('div');
    stimTag.className = 'teach-stimulus-pane__label';
    const rangeTxt = slide.groupRefStart && slide.groupRefEnd
      ? `Dữ kiện chung · Tham chiếu ${slide.groupRefStart}–${slide.groupRefEnd}`
      : 'Dữ kiện chung';
    stimTag.textContent = slide.groupRefNum
      ? `${rangeTxt} (Câu này: #${slide.groupRefNum})`
      : rangeTxt;
    stimCol.appendChild(stimTag);

    if (slide.stimulus.instruction) {
      const instr = document.createElement('p');
      instr.className = 'teach-stimulus-pane__instr math-content';
      renderSafeRichText(instr, slide.stimulus.instruction);
      stimCol.appendChild(instr);
    }
    if (slide.stimulus.title) {
      const t = document.createElement('h3');
      t.className = 'teach-stimulus-pane__title math-content';
      renderSafeRichText(t, slide.stimulus.title);
      stimCol.appendChild(t);
    }
    if (slide.stimulus.content) {
      const c = document.createElement('div');
      c.className = 'teach-stimulus-pane__content math-content';
      renderSafeRichText(c, slide.stimulus.content);
      stimCol.appendChild(c);
    }
    if (sanitizeImageUrl(slide.stimulus.image)) {
      const fig = document.createElement('figure');
      fig.className = 'teach-media-figure';
      const img = document.createElement('img');
      img.src = slide.stimulus.image;
      img.alt = slide.stimulus.title || 'Hình dữ kiện chung';
      img.className = 'teach-media-img';
      fig.appendChild(img);
      stimCol.appendChild(fig);
    }

    const qCol = document.createElement('div');
    qCol.className = 'teach-stimulus-question-col';
    split.append(stimCol, qCol);
    wrap.appendChild(split);
    targetWrap = qCol;
  }

  const stemEl = document.createElement('div');
  stemEl.className = 'teach-q-stem math-content';
  renderSafeRichText(stemEl, slide.stem || '');
  targetWrap.appendChild(stemEl);

  if (sanitizeImageUrl(slide.image)) {
    const fig = document.createElement('figure');
    fig.className = 'teach-media-figure';
    const img = document.createElement('img');
    img.src = slide.image;
    img.alt = `Hình minh họa ${slide.title || ''}`;
    img.className = 'teach-media-img';
    fig.appendChild(img);
    targetWrap.appendChild(fig);
  }

  if (slide.questionType === 'mcq') {
    const grid = document.createElement('div');
    const options = Array.isArray(slide.options) ? slide.options : [];
    const compact = !hasStimulus && options.length === 4 && options.every((o) => !o.image && String(o.text || '').length <= 75);
    grid.className = `teach-mcq-grid${compact ? ' teach-mcq-grid--2col' : ''}`;
    options.forEach((opt) => {
      const card = document.createElement('div');
      card.className = `teach-mcq-opt${opt.isCorrect ? ' is-revealed-correct' : ''}`;
      const lbl = document.createElement('span');
      lbl.className = 'teach-mcq-opt__label';
      lbl.textContent = opt.label;
      const txt = document.createElement('div');
      txt.className = 'teach-mcq-opt__text math-content';
      renderSafeRichText(txt, opt.text || '');
      if (sanitizeImageUrl(opt.image)) {
        const oimg = document.createElement('img');
        oimg.src = opt.image;
        oimg.alt = `Hình phương án ${opt.label}`;
        oimg.className = 'teach-opt-img';
        txt.appendChild(oimg);
      }
      card.append(lbl, txt);
      if (opt.isCorrect) {
        const tag = document.createElement('span');
        tag.className = 'teach-answer-pill';
        tag.textContent = 'Đáp án đúng';
        card.appendChild(tag);
      }
      grid.appendChild(card);
    });
    targetWrap.appendChild(grid);
  } else if (slide.questionType === 'truefalse') {
    const list = document.createElement('div');
    list.className = 'teach-tf-list';
    (slide.statements || []).forEach((st) => {
      const row = document.createElement('div');
      const hasTruth = typeof st.revealedTruth === 'boolean';
      row.className = `teach-tf-item${hasTruth ? (st.revealedTruth ? ' is-truth-true' : ' is-truth-false') : ''}`;
      const lbl = document.createElement('span');
      lbl.className = 'teach-tf-item__label';
      lbl.textContent = `${st.id})`;
      const txt = document.createElement('div');
      txt.className = 'teach-tf-item__text math-content';
      renderSafeRichText(txt, st.text || '');
      row.append(lbl, txt);
      if (hasTruth) {
        const pill = document.createElement('span');
        pill.className = `teach-answer-pill ${st.revealedTruth ? 'teach-answer-pill--ok' : 'teach-answer-pill--bad'}`;
        pill.textContent = st.revealedTruth ? 'Đúng' : 'Sai';
        row.appendChild(pill);
      }
      list.appendChild(row);
    });
    targetWrap.appendChild(list);
  } else {
    const shortBox = document.createElement('div');
    shortBox.className = `teach-short-box${slide.revealAnswer ? ' is-revealed' : ''}`;
    const lbl = document.createElement('span');
    lbl.className = 'teach-short-box__label';
    lbl.textContent = slide.revealAnswer ? 'Đáp án trả lời ngắn:' : 'Trả lời ngắn:';
    const val = document.createElement('strong');
    val.className = 'teach-short-box__value math-content';
    if (slide.revealAnswer && Array.isArray(slide.revealedShortAnswer) && slide.revealedShortAnswer.length) {
      val.textContent = slide.revealedShortAnswer.join('  hoặc  ');
    } else {
      val.textContent = '• • • • •';
    }
    shortBox.append(lbl, val);
    targetWrap.appendChild(shortBox);
  }

  if (slide.geogebra?.viewerUrl || slide.geogebra?.base64) {
    targetWrap.appendChild(buildGeoGebraBox(slide.geogebra, opts.onOpenGeoGebra, {
      inlineEmbed: Boolean(slide.geogebra?.base64),
      syncGeoGebra: Boolean(opts.syncGeoGebra),
      studentReadOnly: Boolean(opts.studentReadOnly),
      onInlineGeoGebraDelta: opts.onInlineGeoGebraDelta,
    }));
  }
}

function buildTheoryContent(wrap, slide, opts) {
  const hasVisualMedia = Boolean(slide.image || slide.video || slide.geogebra?.viewerUrl);
  const layout = document.createElement('div');
  layout.className = `teach-theory-layout${hasVisualMedia ? ' teach-theory-layout--split' : ''}`;

  const textCol = document.createElement('div');
  textCol.className = 'teach-theory-text-col';

  if (slide.body) {
    const paragraphs = String(slide.body).split(/\r?\n+/).filter(Boolean);
    paragraphs.forEach((para) => {
      const p = document.createElement('p');
      p.className = 'teach-theory-para math-content';
      renderSafeRichText(p, para);
      textCol.appendChild(p);
    });
  }

  if (slide.formula) {
    const fBox = document.createElement('div');
    fBox.className = 'teach-formula-card math-content';
    const fText = String(slide.formula).trim();
    const wrapped = /(\$\$|\\\[|\$|\\\()/.test(fText) ? fText : `$$${fText}$$`;
    fBox.textContent = wrapped;
    textCol.appendChild(fBox);
  }

  if (textCol.childNodes.length) layout.appendChild(textCol);

  if (hasVisualMedia) {
    const mediaCol = document.createElement('div');
    mediaCol.className = 'teach-theory-media-col';

    if (sanitizeImageUrl(slide.image)) {
      const fig = document.createElement('figure');
      fig.className = 'teach-media-figure';
      const img = document.createElement('img');
      img.src = slide.image;
      img.alt = slide.imageCaption || slide.title || 'Hình minh họa lý thuyết';
      img.className = 'teach-media-img';
      fig.appendChild(img);
      if (slide.imageCaption) {
        const cap = document.createElement('figcaption');
        cap.className = 'teach-media-caption';
        cap.textContent = slide.imageCaption;
        fig.appendChild(cap);
      }
      mediaCol.appendChild(fig);
    }

    if (slide.video?.kind === 'video' && slide.video.src) {
      const video = document.createElement('video');
      video.className = 'teach-video-player';
      video.src = slide.video.src;
      video.controls = true;
      video.playsInline = true;
      mediaCol.appendChild(video);
    } else if (slide.video?.kind === 'embed' && slide.video.src) {
      const iframe = document.createElement('iframe');
      iframe.className = 'teach-video-embed';
      iframe.src = slide.video.src;
      iframe.title = slide.title || 'Video bài giảng';
      iframe.allowFullscreen = true;
      iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      mediaCol.appendChild(iframe);
    }

    if (slide.geogebra?.viewerUrl || slide.geogebra?.base64) {
      mediaCol.appendChild(buildGeoGebraBox(slide.geogebra, opts.onOpenGeoGebra, {
        inlineEmbed: true,
        syncGeoGebra: Boolean(opts.syncGeoGebra),
        studentReadOnly: Boolean(opts.studentReadOnly),
        onInlineGeoGebraDelta: opts.onInlineGeoGebraDelta,
      }));
    }

    layout.appendChild(mediaCol);
  }

  wrap.appendChild(layout);
}

/**
 * Cầu nối truyền dữ liệu `ggbBase64` cùng nguồn vào iframe `geogebra.html?mode=base64`
 * (tránh vượt giới hạn độ dài URL và giữ nguyên CSP chặt).
 * @param {HTMLIFrameElement} iframe
 * @param {string} base64
 * @param {string} instanceId
 * @returns {() => void}
 */
export function attachGeoGebraBase64Bridge(iframe, base64, instanceId) {
  if (!iframe || !base64) return () => {};
  const sendNow = () => {
    try {
      iframe.contentWindow?.postMessage(
        { type: 'ggb-load-base64', instanceId, base64 },
        window.location.origin
      );
    } catch { /* ignore */ }
  };

  const onMsg = (ev) => {
    if (!iframe.isConnected) {
      window.removeEventListener('message', onMsg);
      return;
    }
    if (ev.origin !== window.location.origin || ev.source !== iframe.contentWindow) return;
    if (ev.data?.type === 'ggb-host-ready' && (!instanceId || ev.data.instanceId === instanceId)) {
      sendNow();
    }
  };
  window.addEventListener('message', onMsg);
  iframe.addEventListener('load', sendNow);
  return () => {
    window.removeEventListener('message', onMsg);
    iframe.removeEventListener('load', sendNow);
  };
}

function buildGeoGebraBox(ggb, onOpenGeoGebra, { inlineEmbed = false, syncGeoGebra = false, studentReadOnly = false, onInlineGeoGebraDelta = null } = {}) {
  const box = document.createElement('div');
  box.className = 'teach-ggb-box';

  const bar = document.createElement('div');
  bar.className = 'teach-ggb-bar';
  const lbl = document.createElement('span');
  lbl.className = 'teach-ggb-bar__title';
  const modeTag = ggb.app === '3d' ? 'GeoGebra 3D' : 'GeoGebra 2D';
  lbl.textContent = `${modeTag}: ${ggb.title || 'Mô hình tương tác'}`;

  bar.append(lbl);
  if (!studentReadOnly) {
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn btn--ghost btn--sm teach-ggb-open-btn';
    openBtn.textContent = ggb.base64 ? 'Mở lớn / Sửa hình' : 'Mở lớn GeoGebra';
    openBtn.addEventListener('click', () => {
      if (typeof onOpenGeoGebra === 'function') {
        onOpenGeoGebra(ggb);
      } else if (ggb.viewerUrl) {
        window.open(ggb.viewerUrl, '_blank', 'noopener');
      }
    });
    bar.append(openBtn);
  }
  box.appendChild(bar);

  if (inlineEmbed) {
    const iframe = document.createElement('iframe');
    iframe.className = 'teach-ggb-iframe';
    iframe.title = ggb.title || 'Mô hình GeoGebra';
    iframe.allowFullscreen = true;
    const instId = makeLocalId('ggbinline');
    iframe.dataset.ggbInstanceId = instId;
    if (ggb.base64) {
      iframe.src = buildGeoGebraEmbedUrl({
        mode: 'base64',
        app: ggb.app,
        title: ggb.title,
        studio: false,
        embed: true,
        sync: syncGeoGebra && !studentReadOnly,
        readonly: studentReadOnly,
        instanceId: instId,
      });
      attachGeoGebraBase64Bridge(iframe, ggb.base64, instId);
    } else if (ggb.kind === 'file' && ggb.file) {
      iframe.src = buildGeoGebraEmbedUrl({
        mode: 'file',
        app: ggb.app,
        file: ggb.file,
        title: ggb.title,
        studio: false,
        embed: true,
        sync: syncGeoGebra && !studentReadOnly,
        readonly: studentReadOnly,
        instanceId: instId,
      });
    } else {
      iframe.src = ggb.viewerUrl;
    }
    if (syncGeoGebra && !studentReadOnly && typeof onInlineGeoGebraDelta === 'function') {
      const onDeltaMsg = (ev) => {
        if (!iframe.isConnected) {
          window.removeEventListener('message', onDeltaMsg);
          return;
        }
        if (ev.origin !== window.location.origin || ev.source !== iframe.contentWindow) return;
        if (ev.data?.type === 'ggb-live-delta' && ev.data.instanceId === instId) {
          onInlineGeoGebraDelta(ev.data);
        }
      };
      window.addEventListener('message', onDeltaMsg);
    }
    box.appendChild(iframe);
  }
  return box;
}

/**
 * Cập nhật giao diện Rèm che / Mở màn, Đồng hồ, Thẻ gọi ngẫu nhiên & Nền bảng nháp trên sân khấu.
 * @param {HTMLElement} frameEl
 * @param {Object} payload
 */
export function syncStageOverlays(frameEl, payload = {}) {
  if (!frameEl) return;

  // 1) Bảng nháp
  const scratchEl = frameEl.querySelector('.teach-scratchpad-layer');
  if (scratchEl) {
    const active = Boolean(payload.scratchpad?.active);
    scratchEl.hidden = !active;
    scratchEl.dataset.bg = payload.scratchpad?.bg || 'grid';
  }

  // 2) Rèm che / mở màn
  const curtainEl = frameEl.querySelector('.teach-curtain');
  if (curtainEl) {
    const mode = payload.curtain?.mode || 'off';
    const ratio = Math.max(0.05, Math.min(1, Number(payload.curtain?.ratio) || 0.5));
    curtainEl.hidden = mode === 'off';
    curtainEl.dataset.mode = mode;
    if (mode === 'top') {
      curtainEl.style.top = '0';
      curtainEl.style.bottom = 'auto';
      curtainEl.style.height = `${Math.round(ratio * 100)}%`;
    } else if (mode === 'bottom') {
      curtainEl.style.top = 'auto';
      curtainEl.style.bottom = '0';
      curtainEl.style.height = `${Math.round(ratio * 100)}%`;
    } else if (mode === 'full') {
      curtainEl.style.top = '0';
      curtainEl.style.bottom = '0';
      curtainEl.style.height = '100%';
    }
  }

  // 3) Đồng hồ đếm ngược
  const timerEl = frameEl.querySelector('.teach-timer-badge');
  if (timerEl) {
    const t = payload.timer;
    timerEl.hidden = !t?.visible;
    if (t?.visible) {
      const clock = timerEl.querySelector('.teach-timer-badge__clock');
      if (clock) clock.textContent = formatTimerClock(t.remainingSec);
      timerEl.classList.toggle('is-urgent', t.remainingSec > 0 && t.remainingSec <= 10);
      timerEl.classList.toggle('is-finished', Boolean(t.finished));
    }
  }

  // 4) Gọi học sinh ngẫu nhiên
  const pickerEl = frameEl.querySelector('.teach-picker-overlay');
  if (pickerEl) {
    const p = payload.picker;
    pickerEl.hidden = !p?.visible;
    if (p?.visible) {
      const nameEl = pickerEl.querySelector('.teach-picker-card__name');
      const subEl = pickerEl.querySelector('.teach-picker-card__sub');
      if (nameEl) nameEl.textContent = p.selectedLabel || '...';
      if (subEl) subEl.textContent = p.spinning ? 'Đang quay chọn ngẫu nhiên...' : (p.poolName || 'Học sinh được chọn');
      pickerEl.classList.toggle('is-spinning', Boolean(p.spinning));
    }
  }
}
