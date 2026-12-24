(function () {
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    mode: 'text', // 'text' | 'image'
    from: 'en', // default EN -> ZH
    to: 'zh',
    swapRotated: false,
    ocrLang: 'eng+chi_sim',
    ocrLangManual: false,
    imageFile: null,
    imageRotation: 0,
    imageEnhance: false,
    ocrView: 'translated', // 'translated' | 'original'
    ocrBaseCanvas: null,
    ocrOrigDataUrl: '',
    ocrTransDataUrl: '',
    ocrLines: [],
    ocrBusy: false,
    ocrQueued: false,
    lastSubmittedQuery: '',
    suggestIndex: -1,
    suggestItems: [],
    deferredInstallPrompt: null,
  };

  let translateTimer = null;
  let suggestTimer = null;
  let activePlayBtn = null;
  let currentRequestId = 0;
  let currentOcrRequestId = 0;
  let ocrRunId = 0;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  const els = {
    statusPill: $('offline-status-pill'),
    statusText: $('offline-status-text'),
    dictProgressTrack: $('dict-progress-track'),
    dictProgressFill: $('dict-progress-fill'),
    themeBtn: $('theme-btn'),
    installBtn: $('install-btn'),
    modeSwitch: document.querySelector('.mode-switch'),
    tabText: $('tab-text'),
    tabImage: $('tab-image'),
    panelText: $('panel-text'),
    panelImage: $('panel-image'),
    langFromBtn: $('lang-from-btn'),
    langToBtn: $('lang-to-btn'),
    swapLangBtn: $('swap-lang-btn'),
    sourceInput: $('source-input'),
    clearInputBtn: $('clear-input-btn'),
    suggestList: $('suggest-list'),
    pasteBtn: $('paste-btn'),
    speakSrcBtn: $('speak-src-btn'),
    quickImgBtn: $('quick-img-btn'),
    charCount: $('char-count'),
    translateBtn: $('translate-btn'),
    textResultContainer: $('text-result-container'),
    textEmptyState: $('text-empty-state'),
    // OCR
    ocrLangPills: document.querySelectorAll('[data-ocr-lang]'),
    cameraInput: $('camera-input'),
    fileInput: $('file-input'),
    dropZone: $('drop-zone'),
    cameraBtn: $('camera-btn'),
    albumBtn: $('album-btn'),
    ocrWorkspace: $('ocr-workspace'),
    ocrPreviewImg: $('ocr-preview-img'),
    viewTranslatedBtn: $('view-translated-btn'),
    viewOriginalBtn: $('view-original-btn'),
    rotateImgBtn: $('rotate-img-btn'),
    enhanceImgBtn: $('enhance-img-btn'),
    reOcrBtn: $('re-ocr-btn'),
    replaceImgBtn: $('replace-img-btn'),
    ocrProgressWrap: $('ocr-progress-wrap'),
    ocrStatusText: $('ocr-status-text'),
    ocrPercentText: $('ocr-percent-text'),
    ocrProgressFill: $('ocr-progress-fill'),
    ocrTextCard: $('ocr-text-card'),
    ocrExtractedInput: $('ocr-extracted-input'),
    copyOcrBtn: $('copy-ocr-btn'),
    hideOcrBtn: $('hide-ocr-btn'),
    translateOcrBtn: $('translate-ocr-btn'),
    ocrResultContainer: $('ocr-result-container'),
    // Sheets & Toast
    wordSheetBackdrop: $('word-sheet-backdrop'),
    wordSheet: $('word-sheet'),
    wordSheetTitle: $('word-sheet-title'),
    wordSheetBody: $('word-sheet-body'),
    closeWordSheet: $('close-word-sheet'),
    installBackdrop: $('install-backdrop'),
    installSheet: $('install-sheet'),
    closeInstallSheet: $('close-install-sheet'),
    nativeInstallBtn: $('native-install-btn'),
    toast: $('toast'),
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function makeSvgIcon(type, size = 16) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    const paths = {
      speaker: [
        ['path', { d: 'M11 5 6 9H3v6h3l5 4V5z' }],
        ['path', { d: 'M15.5 8.5a5 5 0 0 1 0 7' }],
      ],
      copy: [
        ['rect', { x: '9', y: '9', width: '13', height: '13', rx: '2' }],
        ['path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }],
      ],
      check: [['path', { d: 'M20 6 9 17l-5-5' }]],
    };

    (paths[type] || []).forEach(([tag, attrs]) => {
      const p = document.createElementNS(SVG_NS, tag);
      Object.entries(attrs).forEach(([k, v]) => p.setAttribute(k, v));
      svg.appendChild(p);
    });
    return svg;
  }

  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, 1800);
  }

  async function copyText(text, btn) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(ta);
      }
    }
    showToast('已复制');
    if (btn && btn.querySelector('svg')) {
      const old = btn.innerHTML;
      btn.replaceChildren(makeSvgIcon('check', 16));
      setTimeout(() => {
        btn.innerHTML = old;
      }, 1200);
    }
  }

  function stopSpeech() {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (activePlayBtn) {
      activePlayBtn.classList.remove('is-playing');
      activePlayBtn = null;
    }
  }

  function playSpeech(text, opts = {}) {
    const clean = String(text || '').trim();
    if (!clean) return;
    if (!('speechSynthesis' in window)) {
      showToast('当前设备不支持离线朗读');
      return;
    }
    stopSpeech();

    const btn = opts.btn || null;
    if (btn) {
      btn.classList.add('is-playing');
      activePlayBtn = btn;
    }

    const lang = opts.lang || (/[\u3400-\u9fff]/.test(clean) ? 'zh' : 'en');
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = lang === 'zh' ? 'zh-CN' : opts.accent === 'uk' ? 'en-GB' : 'en-US';
    utter.rate = 0.94;
    utter.onend = () => stopSpeech();
    utter.onerror = () => stopSpeech();
    window.speechSynthesis.speak(utter);
  }

  function autoResize(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(280, Math.max(88, textarea.scrollHeight)) + 'px';
  }

  function updateLanguageUI() {
    els.langFromBtn.textContent = state.from === 'en' ? '英文' : '中文';
    els.langToBtn.textContent = state.to === 'zh' ? '中文' : '英文';
    els.sourceInput.placeholder =
      state.from === 'en' ? '输入英文单词、短语或句子…' : '输入中文词语、成语或句子…';
  }

  function setDirection(from, { retranslate = true } = {}) {
    if (state.from === from) return;
    state.from = from;
    state.to = from === 'en' ? 'zh' : 'en';
    state.swapRotated = !state.swapRotated;
    els.swapLangBtn.classList.toggle('is-rotated', state.swapRotated);
    updateLanguageUI();
    hideSuggestions();

    if (retranslate) {
      if (state.mode === 'text' && els.sourceInput.value.trim()) {
        runTextTranslate(els.sourceInput.value.trim());
      } else if (state.mode === 'image' && state.ocrLines.length > 0) {
        renderOcrTargetOnly(state.ocrLines);
      }
    }
  }

  function toggleDirection() {
    setDirection(state.from === 'en' ? 'zh' : 'en');
  }

  function switchMode(mode) {
    if (state.mode === mode) return;
    state.mode = mode;
    els.modeSwitch.setAttribute('data-active', mode);
    const isText = mode === 'text';
    els.tabText.classList.toggle('is-active', isText);
    els.tabText.setAttribute('aria-selected', String(isText));
    els.tabImage.classList.toggle('is-active', !isText);
    els.tabImage.setAttribute('aria-selected', String(!isText));
    els.panelText.classList.toggle('hidden', !isText);
    els.panelImage.classList.toggle('hidden', isText);
    if (isText) hideSuggestions();
  }

  function setOcrLang(lang, isManual = true) {
    state.ocrLang = lang;
    if (isManual) state.ocrLangManual = true;
    els.ocrLangPills.forEach((pill) => {
      const active = pill.getAttribute('data-ocr-lang') === lang;
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-checked', String(active));
    });
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('pt-theme', next);
    } catch {
      // Ignore storage errors
    }
  }

  function hideSuggestions() {
    els.suggestList.classList.add('hidden');
    els.suggestList.replaceChildren();
    state.suggestItems = [];
    state.suggestIndex = -1;
  }

  function renderSuggestions(query) {
    if (!query || query === state.lastSubmittedQuery || query.length > 30) {
      hideSuggestions();
      return;
    }
    const entries = window.OfflineDict.suggest(query, state.from);
    if (!entries || entries.length === 0) {
      hideSuggestions();
      return;
    }
    state.suggestItems = entries;
    state.suggestIndex = -1;
    els.suggestList.replaceChildren();
    entries.forEach((item, idx) => {
      const btn = el('button', 'suggest-item');
      btn.type = 'button';
      btn.setAttribute('role', 'option');
      btn.append(el('span', 'suggest-word', item.entry), el('span', 'suggest-explain', item.explain));
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        applySuggestion(item.entry);
      });
      btn.addEventListener('touchstart', () => {
        state.suggestIndex = idx;
      }, { passive: true });
      els.suggestList.appendChild(btn);
    });
    els.suggestList.classList.remove('hidden');
  }

  function applySuggestion(word) {
    els.sourceInput.value = word;
    updateInputDecor();
    hideSuggestions();
    runTextTranslate(word);
  }

  function updateInputDecor() {
    const val = els.sourceInput.value;
    const len = val.trim().length;
    els.clearInputBtn.classList.toggle('hidden', val.length === 0);
    els.speakSrcBtn.classList.toggle('hidden', len === 0);
    els.charCount.classList.toggle('hidden', len === 0);
    els.charCount.textContent = `${val.length}`;
    autoResize(els.sourceInput);
  }

  function renderSkeleton(container) {
    const card = el('div', 'surface skeleton-card');
    card.append(
      el('div', 'skel-line w-35'),
      el('div', 'skel-line w-55'),
      el('div', 'skel-line w-85')
    );
    container.replaceChildren(card);
  }

  function renderError(container, message, retryFn) {
    const box = el('div', 'error-banner');
    box.appendChild(el('span', '', message || '查询失败，请稍后重试'));
    if (retryFn) {
      const btn = el('button', 'text-btn', '重试');
      btn.type = 'button';
      btn.addEventListener('click', retryFn);
      box.appendChild(btn);
    }
    container.replaceChildren(box);
  }

  function lookupWordFromUI(word, fromLang = 'en', inSheet = false) {
    const clean = String(word || '').trim();
    if (!clean) return;
    if (inSheet) {
      openWordSheet(clean, fromLang);
      return;
    }
    switchMode('text');
    if (state.from !== fromLang) {
      setDirection(fromLang, { retranslate: false });
    }
    els.sourceInput.value = clean;
    updateInputDecor();
    runTextTranslate(clean);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function buildDictionaryCopyText(data) {
    const lines = [data.headword || data.query];
    if (data.phonetic) lines.push(`/${data.phonetic}/`);
    if (data.pinyin) lines.push(data.pinyin);
    (data.definitions || []).forEach((d) => {
      lines.push(`${d.pos ? d.pos + ' ' : ''}${d.meaning}`);
    });
    return lines.join('\n');
  }

  function buildResultNode(data, { inSheet = false } = {}) {
    const card = el('article', 'surface result-surface');

    if (data.languageMismatch && !inSheet) {
      const banner = el('div', 'mismatch-banner');
      const hint =
        data.detected === 'zh'
          ? '检测到中文，已按「中 → 英」查询'
          : '检测到英文，已按「英 → 中」查询';
      banner.appendChild(el('span', '', hint));
      const swBtn = el('button', 'mismatch-btn', data.detected === 'zh' ? '切换 中→英' : '切换 英→中');
      swBtn.type = 'button';
      swBtn.addEventListener('click', () => setDirection(data.detected));
      banner.appendChild(swBtn);
      card.appendChild(banner);
    }

    if (data.mode === 'dictionary' && Array.isArray(data.definitions) && data.definitions.length > 0) {
      buildDictionaryCard(card, data);
    } else {
      buildGlossaryCard(card, data, inSheet);
    }

    return card;
  }

  function buildDictionaryCard(card, data) {
    const head = el('div', 'dict-head');
    head.appendChild(el('h2', 'dict-headword', data.headword || data.query));

    const copyContent = buildDictionaryCopyText(data);
    const copyBtn = el('button', 'dict-copy-btn');
    copyBtn.type = 'button';
    copyBtn.title = '复制释义';
    copyBtn.setAttribute('aria-label', '复制释义');
    copyBtn.appendChild(makeSvgIcon('copy', 16));
    copyBtn.addEventListener('click', () => copyText(copyContent, copyBtn));
    head.appendChild(copyBtn);
    card.appendChild(head);

    if (data.matchedForm && data.matchedForm !== data.headword) {
      card.appendChild(el('div', 'lemma-note', `由「${data.matchedForm}」还原至原形`));
    }

    // Phonetic or Pinyin + offline speaker
    const metaRow = el('div', 'meta-row');
    if (data.effectiveFrom === 'zh') {
      if (data.pinyin) {
        const chip = el('button', 'phonetic-chip');
        chip.type = 'button';
        chip.append(
          el('span', 'phonetic-region', '拼音'),
          el('span', 'phonetic-ipa', data.pinyin),
          makeSvgIcon('speaker', 14)
        );
        chip.addEventListener('click', () => playSpeech(data.headword, { lang: 'zh', btn: chip }));
        metaRow.appendChild(chip);
      }
    } else {
      if (data.phonetic) {
        const chipUk = el('button', 'phonetic-chip');
        chipUk.type = 'button';
        chipUk.append(
          el('span', 'phonetic-region', '英'),
          el('span', 'phonetic-ipa', `/${data.phonetic}/`),
          makeSvgIcon('speaker', 14)
        );
        chipUk.addEventListener('click', () =>
          playSpeech(data.headword, { lang: 'en', accent: 'uk', btn: chipUk })
        );
        metaRow.appendChild(chipUk);

        const chipUs = el('button', 'phonetic-chip');
        chipUs.type = 'button';
        chipUs.append(
          el('span', 'phonetic-region', '美'),
          makeSvgIcon('speaker', 14)
        );
        chipUs.addEventListener('click', () =>
          playSpeech(data.headword, { lang: 'en', accent: 'us', btn: chipUs })
        );
        metaRow.appendChild(chipUs);
      } else {
        const chipSpeak = el('button', 'phonetic-chip');
        chipSpeak.type = 'button';
        chipSpeak.append(el('span', 'phonetic-region', '朗读'), makeSvgIcon('speaker', 14));
        chipSpeak.addEventListener('click', () =>
          playSpeech(data.headword, { lang: 'en', accent: 'us', btn: chipSpeak })
        );
        metaRow.appendChild(chipSpeak);
      }
    }
    if (metaRow.childNodes.length > 0) card.appendChild(metaRow);

    if (Array.isArray(data.examTags) && data.examTags.length > 0) {
      const tags = el('div', 'exam-tags');
      data.examTags.forEach((t) => tags.appendChild(el('span', 'exam-tag', t)));
      card.appendChild(tags);
    }

    // Core Definitions
    const defList = el('div', 'def-list');
    data.definitions.forEach((def) => {
      if (data.effectiveFrom === 'zh') {
        const row = el('div', 'ce-def-item');
        const cleanMean = String(def.meaning || '').replace(/\(CL:[^)]*\)/g, '').trim();
        row.appendChild(el('div', 'def-meaning', cleanMean));
        defList.appendChild(row);
      } else {
        const row = el('div', def.pos ? 'def-row' : 'def-row no-pos');
        if (def.pos) {
          const badge = el('span', 'pos-badge', def.pos);
          badge.setAttribute('data-pos', def.pos.toLowerCase());
          row.appendChild(badge);
        }
        row.appendChild(el('div', 'def-meaning', def.meaning));
        defList.appendChild(row);
      }
    });
    card.appendChild(defList);

    // Word forms strip
    if (Array.isArray(data.wordForms) && data.wordForms.length > 0) {
      const strip = el('div', 'forms-strip');
      data.wordForms.forEach((wf) => {
        const item = el('span', 'form-item');
        item.append(el('span', 'form-name', wf.name), el('span', 'form-val', wf.value));
        strip.appendChild(item);
      });
      card.appendChild(strip);
    }

    // Optional underline tabs for English-English definitions & domain meanings
    const sections = [];
    if (Array.isArray(data.enDefinitions) && data.enDefinitions.length > 0) {
      sections.push({
        id: 'endef',
        label: '英英释义',
        render: () => {
          const wrap = el('div', 'detail-panel');
          data.enDefinitions.forEach((line) => wrap.appendChild(el('div', 'en-def-item', line)));
          return wrap;
        },
      });
    }
    if (Array.isArray(data.domainMeanings) && data.domainMeanings.length > 0) {
      sections.push({
        id: 'domain',
        label: '专业释义',
        render: () => {
          const wrap = el('div', 'detail-panel');
          data.domainMeanings.forEach((dm) => {
            const row = el('div', 'phrase-row');
            row.append(el('span', 'form-name', dm.major), el('span', 'phrase-meaning', dm.meaning));
            wrap.appendChild(row);
          });
          return wrap;
        },
      });
    }

    if (sections.length > 0) {
      const detail = el('div', 'detail-section');
      const tabBar = el('div', 'detail-tabs');
      tabBar.setAttribute('role', 'tablist');
      const panelSlot = el('div', '');

      sections.forEach((sec, idx) => {
        const btn = el('button', idx === 0 ? 'detail-tab is-active' : 'detail-tab', sec.label);
        btn.type = 'button';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(idx === 0));
        btn.addEventListener('click', () => {
          tabBar.querySelectorAll('.detail-tab').forEach((t) => {
            t.classList.remove('is-active');
            t.setAttribute('aria-selected', 'false');
          });
          btn.classList.add('is-active');
          btn.setAttribute('aria-selected', 'true');
          panelSlot.replaceChildren(sec.render());
        });
        tabBar.appendChild(btn);
      });

      panelSlot.replaceChildren(sections[0].render());
      detail.append(tabBar, panelSlot);
      card.appendChild(detail);
    }
  }

  function buildGlossaryCard(card, data, inSheet) {
    const header = el('div', 'trans-header');
    const dirLabel =
      data.effectiveFrom === 'zh'
        ? '中 → 英 离线词义对照'
        : '英 → 中 离线词义对照';
    header.appendChild(el('span', 'card-eyebrow', dirLabel));
    card.appendChild(header);

    card.appendChild(el('p', 'trans-body', data.translation || ''));

    const footer = el('div', 'trans-footer');
    const actions = el('div', 'trans-actions');

    const copyBtn = el('button', 'tool-btn');
    copyBtn.type = 'button';
    copyBtn.append(makeSvgIcon('copy', 15), el('span', '', '复制'));
    copyBtn.addEventListener('click', () => copyText(data.translation, copyBtn));
    actions.appendChild(copyBtn);

    const speakBtn = el('button', 'tool-btn');
    speakBtn.type = 'button';
    speakBtn.append(makeSvgIcon('speaker', 15), el('span', '', '朗读原文'));
    speakBtn.addEventListener('click', () =>
      playSpeech(data.query, { lang: data.effectiveFrom, btn: speakBtn })
    );
    actions.appendChild(speakBtn);

    footer.appendChild(actions);
    card.appendChild(footer);

    // Structured clickable word/phrase glossary breakdown
    if (Array.isArray(data.glossary) && data.glossary.length > 0 && !inSheet) {
      const sec = el('div', 'glossary-section');
      sec.appendChild(el('p', 'glossary-heading', '词条拆解（点击查看完整释义）'));
      const list = el('div', 'glossary-list');
      data.glossary.forEach((item) => {
        const row = el('button', 'glossary-row');
        row.type = 'button';
        const term = el('div', 'glossary-term');
        term.appendChild(el('span', 'glossary-word', item.token));
        if (item.phonetic) {
          term.appendChild(
            el('span', 'glossary-phone', item.lang === 'zh' ? item.phonetic : `/${item.phonetic}/`)
          );
        }
        row.append(term, el('span', 'glossary-meaning', item.meaning));
        row.addEventListener('click', () => openWordSheet(item.headword, item.lang));
        list.appendChild(row);
      });
      sec.appendChild(list);
      card.appendChild(sec);
    }
  }

  async function runTextTranslate(raw) {
    const text = String(raw || '').trim();
    if (!text) {
      els.textResultContainer.replaceChildren(els.textEmptyState);
      return;
    }

    clearTimeout(suggestTimer);
    state.lastSubmittedQuery = text;
    hideSuggestions();

    const reqId = ++currentRequestId;
    renderSkeleton(els.textResultContainer);

    try {
      const data = await window.OfflineDict.translate(text, state.from);
      if (reqId !== currentRequestId) return;
      els.textResultContainer.replaceChildren(buildResultNode(data));
    } catch (err) {
      if (reqId !== currentRequestId) return;
      renderError(els.textResultContainer, err.message, () => runTextTranslate(text));
    }
  }

  function setOcrView(view) {
    state.ocrView = view === 'original' ? 'original' : 'translated';
    const isTrans = state.ocrView === 'translated';
    els.viewTranslatedBtn.classList.toggle('is-active', isTrans);
    els.viewTranslatedBtn.setAttribute('aria-selected', String(isTrans));
    els.viewOriginalBtn.classList.toggle('is-active', !isTrans);
    els.viewOriginalBtn.setAttribute('aria-selected', String(!isTrans));
    if (isTrans && state.ocrTransDataUrl) {
      els.ocrPreviewImg.src = state.ocrTransDataUrl;
    } else if (state.ocrOrigDataUrl) {
      els.ocrPreviewImg.src = state.ocrOrigDataUrl;
    }
  }

  async function renderOcrTargetOnly(lines, { fromEditedText = false } = {}) {
    const cleanLines = (lines || []).filter((l) => {
      const t = typeof l === 'string' ? l.trim() : String(l?.text || '').trim();
      return Boolean(t);
    });
    if (cleanLines.length === 0) {
      els.ocrResultContainer.replaceChildren();
      return;
    }

    const reqId = ++currentOcrRequestId;
    renderSkeleton(els.ocrResultContainer);

    try {
      const targetLang = state.to; // 'zh' or 'en'
      const items = await window.OfflineDict.translateLinesToTarget(cleanLines, targetLang);
      if (reqId !== currentOcrRequestId) return;

      // Paint in-place translated overlay on top of original photo when bboxes exist
      if (!fromEditedText && state.ocrBaseCanvas && items.some((it) => it.bbox && !it.skipped)) {
        const overlayCanvas = window.PureOCR.renderTranslatedOverlay(state.ocrBaseCanvas, items);
        state.ocrTransDataUrl = overlayCanvas.toDataURL('image/jpeg', 0.9);
      } else {
        state.ocrTransDataUrl = state.ocrOrigDataUrl;
      }
      setOcrView(fromEditedText ? 'original' : 'translated');

      // Render target-language-only card strictly 1-to-1 line by line
      const card = el('article', 'surface result-surface');
      const header = el('div', 'trans-header');
      header.appendChild(
        el('span', 'card-eyebrow', targetLang === 'zh' ? '中文译文' : '英文译文')
      );
      const editToggleBtn = el('button', 'text-btn', '编辑原文');
      editToggleBtn.type = 'button';
      editToggleBtn.addEventListener('click', () => {
        const show = els.ocrTextCard.classList.contains('hidden');
        els.ocrTextCard.classList.toggle('hidden', !show);
        if (show) {
          autoResize(els.ocrExtractedInput);
          els.ocrExtractedInput.focus();
        }
      });
      header.appendChild(editToggleBtn);
      card.appendChild(header);

      const listEl = el('div', 'ocr-target-lines');
      const copyLines = [];
      items.forEach((item) => {
        copyLines.push(item.translated);
        const row = el('div', 'ocr-target-line', item.translated);
        listEl.appendChild(row);
      });
      card.appendChild(listEl);

      const fullTargetText = copyLines.join('\n');
      const footer = el('div', 'trans-footer');
      const actions = el('div', 'trans-actions');

      const copyBtn = el('button', 'tool-btn');
      copyBtn.type = 'button';
      copyBtn.append(makeSvgIcon('copy', 15), el('span', '', '复制'));
      copyBtn.addEventListener('click', () => copyText(fullTargetText, copyBtn));
      actions.appendChild(copyBtn);

      const speakBtn = el('button', 'tool-btn');
      speakBtn.type = 'button';
      speakBtn.append(makeSvgIcon('speaker', 15), el('span', '', '朗读'));
      speakBtn.addEventListener('click', () =>
        playSpeech(fullTargetText, { lang: targetLang, btn: speakBtn })
      );
      actions.appendChild(speakBtn);

      footer.appendChild(actions);
      card.appendChild(footer);

      els.ocrResultContainer.replaceChildren(card);
    } catch (err) {
      if (reqId !== currentOcrRequestId) return;
      renderError(els.ocrResultContainer, err.message, () =>
        renderOcrTargetOnly(cleanLines, { fromEditedText })
      );
    }
  }

  async function openWordSheet(word, fromLang = 'en') {
    els.wordSheetTitle.textContent = '完整释义';
    els.wordSheetBackdrop.classList.remove('hidden');
    els.wordSheet.classList.remove('hidden');
    renderSkeleton(els.wordSheetBody);

    try {
      const data = await window.OfflineDict.translate(word, fromLang);
      els.wordSheetBody.replaceChildren(buildResultNode(data, { inSheet: true }));
    } catch (err) {
      renderError(els.wordSheetBody, err.message, () => openWordSheet(word, fromLang));
    }
  }

  function closeWordSheet() {
    els.wordSheetBackdrop.classList.add('hidden');
    els.wordSheet.classList.add('hidden');
    stopSpeech();
  }

  function openInstallSheet() {
    els.installBackdrop.classList.remove('hidden');
    els.installSheet.classList.remove('hidden');
    els.nativeInstallBtn.classList.toggle('hidden', !state.deferredInstallPrompt);
  }

  function closeInstallSheet() {
    els.installBackdrop.classList.add('hidden');
    els.installSheet.classList.add('hidden');
  }

  async function handleImageFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      showToast('请选择有效的图片文件');
      return;
    }
    state.imageFile = file;
    state.imageRotation = 0;
    state.imageEnhance = false;
    state.ocrView = 'translated';
    state.ocrLines = [];
    state.ocrBaseCanvas = null;
    state.ocrOrigDataUrl = '';
    state.ocrTransDataUrl = '';
    els.enhanceImgBtn.setAttribute('aria-pressed', 'false');
    switchMode('image');
    els.dropZone.classList.add('hidden');
    els.ocrWorkspace.classList.remove('hidden');
    els.ocrResultContainer.replaceChildren();
    els.ocrTextCard.classList.add('hidden');
    await processCurrentImage();
  }

  function setOcrProgress(status, progress, visible = true) {
    els.ocrProgressWrap.classList.toggle('hidden', !visible);
    els.ocrStatusText.textContent = status;
    els.ocrPercentText.textContent = `${progress}%`;
    els.ocrProgressFill.style.width = `${progress}%`;
  }

  async function processCurrentImage() {
    if (!state.imageFile) return;
    if (state.ocrBusy) {
      state.ocrQueued = true;
      return;
    }
    const myRunId = ++ocrRunId;
    state.ocrBusy = true;
    state.ocrQueued = false;
    els.reOcrBtn.disabled = true;
    els.rotateImgBtn.disabled = true;
    els.enhanceImgBtn.disabled = true;

    try {
      setOcrProgress('正在优化图片尺寸与方向…', 8, true);
      const canvas = await window.PureOCR.preprocessImage(state.imageFile, {
        rotation: state.imageRotation,
        enhance: state.imageEnhance,
      });

      if (myRunId !== ocrRunId) return;
      state.ocrBaseCanvas = canvas;
      state.ocrOrigDataUrl = canvas.toDataURL('image/jpeg', 0.88);
      state.ocrTransDataUrl = '';
      els.ocrPreviewImg.src = state.ocrOrigDataUrl;

      const { text, lines } = await window.PureOCR.recognizeLines(
        canvas,
        state.ocrLang,
        ({ status, progress }) => {
          if (state.ocrQueued) return;
          setOcrProgress(status, Math.max(8, progress), true);
        }
      );

      if (state.ocrQueued) return;
      setOcrProgress('', 100, false);

      if (!lines || lines.length === 0) {
        state.ocrLines = [];
        els.ocrExtractedInput.value = '';
        els.ocrTextCard.classList.add('hidden');
        renderError(
          els.ocrResultContainer,
          '未能识别到清晰文字，可尝试点击「旋转」「增强」或切换识别模式后重试。'
        );
        return;
      }

      state.ocrLines = lines;
      els.ocrExtractedInput.value = text;
      // Keep source edit card hidden by default so only target language is shown
      els.ocrTextCard.classList.add('hidden');
      await renderOcrTargetOnly(lines);
    } catch (err) {
      if (state.ocrQueued) return;
      console.error('OCR failed:', err);
      setOcrProgress('', 0, false);
      renderError(els.ocrResultContainer, err.message || '图片识别失败，请重试', processCurrentImage);
    } finally {
      state.ocrBusy = false;
      els.reOcrBtn.disabled = false;
      els.rotateImgBtn.disabled = false;
      els.enhanceImgBtn.disabled = false;
      if (state.ocrQueued) {
        state.ocrQueued = false;
        processCurrentImage();
      }
    }
  }

  // Event Binding
  els.themeBtn.addEventListener('click', toggleTheme);
  els.installBtn.addEventListener('click', openInstallSheet);
  els.closeInstallSheet.addEventListener('click', closeInstallSheet);
  els.installBackdrop.addEventListener('click', closeInstallSheet);
  els.closeWordSheet.addEventListener('click', closeWordSheet);
  els.wordSheetBackdrop.addEventListener('click', closeWordSheet);

  els.nativeInstallBtn.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    const { outcome } = await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    els.nativeInstallBtn.classList.add('hidden');
    if (outcome === 'accepted') {
      closeInstallSheet();
      showToast('已开始安装到桌面');
    }
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeWordSheet();
      closeInstallSheet();
      hideSuggestions();
    }
  });

  els.tabText.addEventListener('click', () => switchMode('text'));
  els.tabImage.addEventListener('click', () => switchMode('image'));
  els.swapLangBtn.addEventListener('click', toggleDirection);
  els.langFromBtn.addEventListener('click', toggleDirection);
  els.langToBtn.addEventListener('click', toggleDirection);

  els.sourceInput.addEventListener('input', () => {
    state.lastSubmittedQuery = '';
    updateInputDecor();
    const text = els.sourceInput.value.trim();

    clearTimeout(translateTimer);
    clearTimeout(suggestTimer);

    if (!text) {
      hideSuggestions();
      currentRequestId++;
      els.textResultContainer.replaceChildren(els.textEmptyState);
      return;
    }

    suggestTimer = setTimeout(() => renderSuggestions(text), 90);
    translateTimer = setTimeout(() => runTextTranslate(text), 300);
  });

  els.sourceInput.addEventListener('keydown', (e) => {
    const hasSug = !els.suggestList.classList.contains('hidden') && state.suggestItems.length > 0;
    if (hasSug && e.key === 'ArrowDown') {
      e.preventDefault();
      state.suggestIndex = (state.suggestIndex + 1) % state.suggestItems.length;
      updateSuggestSelection();
      return;
    }
    if (hasSug && e.key === 'ArrowUp') {
      e.preventDefault();
      state.suggestIndex = (state.suggestIndex - 1 + state.suggestItems.length) % state.suggestItems.length;
      updateSuggestSelection();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (hasSug && state.suggestIndex >= 0) {
        applySuggestion(state.suggestItems[state.suggestIndex].entry);
      } else {
        hideSuggestions();
        clearTimeout(translateTimer);
        runTextTranslate(els.sourceInput.value.trim());
      }
    }
  });

  function updateSuggestSelection() {
    els.suggestList.querySelectorAll('.suggest-item').forEach((node, idx) => {
      node.classList.toggle('is-selected', idx === state.suggestIndex);
    });
  }

  els.sourceInput.addEventListener('blur', () => {
    setTimeout(hideSuggestions, 150);
  });

  els.clearInputBtn.addEventListener('click', () => {
    els.sourceInput.value = '';
    updateInputDecor();
    hideSuggestions();
    currentRequestId++;
    els.textResultContainer.replaceChildren(els.textEmptyState);
    els.sourceInput.focus();
  });

  els.translateBtn.addEventListener('click', () => {
    hideSuggestions();
    clearTimeout(translateTimer);
    const val = els.sourceInput.value.trim();
    if (!val) {
      els.sourceInput.focus();
      return;
    }
    runTextTranslate(val);
  });

  els.pasteBtn.addEventListener('click', async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip || !clip.trim()) {
        showToast('剪贴板为空');
        return;
      }
      els.sourceInput.value = clip.trim();
      updateInputDecor();
      runTextTranslate(clip.trim());
    } catch {
      showToast('请长按输入框手动粘贴');
      els.sourceInput.focus();
    }
  });

  els.speakSrcBtn.addEventListener('click', () => {
    playSpeech(els.sourceInput.value.trim(), { lang: state.from, btn: els.speakSrcBtn });
  });

  els.quickImgBtn.addEventListener('click', () => switchMode('image'));

  document.querySelectorAll('.sample-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const sample = chip.getAttribute('data-sample') || '';
      const dir = chip.getAttribute('data-dir') || 'en';
      if (state.from !== dir) setDirection(dir, { retranslate: false });
      els.sourceInput.value = sample;
      updateInputDecor();
      runTextTranslate(sample);
    });
  });

  // OCR Events
  els.ocrLangPills.forEach((pill) => {
    pill.addEventListener('click', () => {
      setOcrLang(pill.getAttribute('data-ocr-lang') || 'eng', true);
      if (state.imageFile && !state.ocrBusy) processCurrentImage();
    });
  });

  els.cameraBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    els.cameraInput.click();
  });
  els.albumBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    els.fileInput.click();
  });
  els.dropZone.addEventListener('click', () => els.fileInput.click());
  els.dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });

  els.cameraInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleImageFile(file);
  });
  els.fileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleImageFile(file);
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    els.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropZone.classList.add('is-dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    els.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropZone.classList.remove('is-dragover');
    });
  });
  els.dropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) handleImageFile(file);
  });

  document.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          handleImageFile(file);
          showToast('已读取剪贴板图片');
          return;
        }
      }
    }
  });

  els.rotateImgBtn.addEventListener('click', () => {
    state.imageRotation = (state.imageRotation + 90) % 360;
    processCurrentImage();
  });

  els.enhanceImgBtn.addEventListener('click', () => {
    state.imageEnhance = !state.imageEnhance;
    els.enhanceImgBtn.setAttribute('aria-pressed', String(state.imageEnhance));
    processCurrentImage();
  });

  els.viewTranslatedBtn.addEventListener('click', () => setOcrView('translated'));
  els.viewOriginalBtn.addEventListener('click', () => setOcrView('original'));
  els.reOcrBtn.addEventListener('click', () => processCurrentImage());
  els.replaceImgBtn.addEventListener('click', () => els.fileInput.click());
  els.ocrExtractedInput.addEventListener('input', () => autoResize(els.ocrExtractedInput));

  els.hideOcrBtn.addEventListener('click', () => {
    els.ocrTextCard.classList.add('hidden');
  });

  els.copyOcrBtn.addEventListener('click', () => {
    copyText(els.ocrExtractedInput.value.trim(), els.copyOcrBtn);
  });

  els.translateOcrBtn.addEventListener('click', () => {
    const editedLines = els.ocrExtractedInput.value
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((text) => ({ text, bbox: null }));
    state.ocrLines = editedLines;
    els.ocrTextCard.classList.add('hidden');
    renderOcrTargetOnly(editedLines, { fromEditedText: true });
  });

  // Live offline dictionary status pill & slim progress bar
  window.OfflineDict.onStatusChange(({ state: st, message, progress }) => {
    const isErr = st === 'error' || st === 'partial-err';
    const isBusy = st === 'loading' || st === 'partial';
    els.statusPill.classList.toggle('is-ready', st === 'ready');
    els.statusPill.classList.toggle('is-partial', st === 'partial');
    els.statusPill.classList.toggle('is-error', isErr);
    els.statusText.textContent = message || (st === 'ready' ? '离线就绪' : '准备词库');

    if (isBusy) {
      els.dictProgressTrack.classList.remove('hidden');
      els.dictProgressFill.style.width = `${Math.max(4, Math.min(100, progress || 0))}%`;
    } else {
      els.dictProgressFill.style.width = st === 'ready' ? '100%' : '0%';
      setTimeout(() => {
        if (!els.statusPill.classList.contains('is-partial') && els.statusText.textContent !== message) return;
        els.dictProgressTrack.classList.add('hidden');
      }, 260);
    }
  });

  els.statusPill.addEventListener('click', () => {
    if (els.statusPill.classList.contains('is-error')) {
      window.OfflineDict.ensureLoaded().catch(() => {});
    }
  });

  // Init
  updateLanguageUI();
  window.OfflineDict.ensureLoaded().catch(() => {});

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
})();
