(function () {
  let scriptPromise = null;
  let activeWorker = null;
  let activeLangKey = '';
  let progressCallback = null;

  function loadTesseractScript() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (scriptPromise) return scriptPromise;

    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = './ocr/tesseract.min.js';
      script.async = true;
      script.onload = () => {
        if (window.Tesseract) resolve(window.Tesseract);
        else reject(new Error('识别引擎初始化失败'));
      };
      script.onerror = () => {
        scriptPromise = null;
        reject(new Error('无法加载离线识别引擎'));
      };
      document.head.appendChild(script);
    });
    return scriptPromise;
  }

  function mapStatusText(status) {
    switch (status) {
      case 'loading tesseract core':
        return '正在加载离线识别核心（首次约几秒）…';
      case 'initializing tesseract':
        return '正在初始化识别引擎…';
      case 'loading language traineddata':
        return '正在加载语言识别模型…';
      case 'initializing api':
        return '正在准备文字识别…';
      case 'recognizing text':
        return '正在识别图片文字…';
      default:
        return '正在处理图片…';
    }
  }

  async function ensureWorker(langs) {
    const Tesseract = await loadTesseractScript();
    if (activeWorker && activeLangKey === langs) {
      return activeWorker;
    }

    if (activeWorker) {
      try {
        await activeWorker.terminate();
      } catch {
        // Ignore termination failure
      }
      activeWorker = null;
      activeLangKey = '';
    }

    const ocrBase = new URL('./ocr/', window.location.href).href.replace(/\/$/, '');
    const worker = await Tesseract.createWorker(langs, 1, {
      workerPath: `${ocrBase}/worker.min.js`,
      corePath: `${ocrBase}/core`,
      langPath: `${ocrBase}/lang`,
      workerBlobURL: false,
      gzip: true,
      logger: (msg) => {
        if (typeof progressCallback === 'function' && msg) {
          const pct = Math.max(0, Math.min(100, Math.round((msg.progress || 0) * 100)));
          progressCallback({
            status: mapStatusText(msg.status),
            progress: pct,
            rawStatus: msg.status || '',
          });
        }
      },
    });

    activeWorker = worker;
    activeLangKey = langs;
    return worker;
  }

  async function preprocessImage(source, { rotation = 0, enhance = false } = {}) {
    let bitmap;
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' });
    } else {
      bitmap = await new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(source);
        img.onload = () => {
          URL.revokeObjectURL(url);
          resolve(img);
        };
        img.onerror = (err) => {
          URL.revokeObjectURL(url);
          reject(err);
        };
        img.src = url;
      });
    }

    const srcW = bitmap.width || bitmap.naturalWidth;
    const srcH = bitmap.height || bitmap.naturalHeight;
    const maxDim = 2000;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const drawW = Math.max(1, Math.round(srcW * scale));
    const drawH = Math.max(1, Math.round(srcH * scale));

    const normRot = ((rotation % 360) + 360) % 360;
    const swap = normRot === 90 || normRot === 270;

    const canvas = document.createElement('canvas');
    canvas.width = swap ? drawH : drawW;
    canvas.height = swap ? drawW : drawH;
    const ctx = canvas.getContext('2d', { willReadFrequently: enhance });

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((normRot * Math.PI) / 180);
    ctx.drawImage(bitmap, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();

    if (typeof bitmap.close === 'function') {
      bitmap.close();
    }

    if (enhance) {
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        const contrasted = Math.max(0, Math.min(255, (gray - 128) * 1.48 + 132));
        data[i] = contrasted;
        data[i + 1] = contrasted;
        data[i + 2] = contrasted;
      }
      ctx.putImageData(imgData, 0, 0);
    }

    return canvas;
  }

  function cleanOcrText(raw, langMode) {
    if (!raw) return '';
    let text = String(raw).replace(/\r\n/g, '\n');

    // Remove stray spaces inserted between Chinese characters by Tesseract (no lookbehind for older Safari compatibility)
    if (langMode.includes('chi_sim')) {
      let prev;
      do {
        prev = text;
        text = text.replace(/([\u3400-\u9fff])\s+([\u3400-\u9fff])/g, '$1$2');
      } while (text !== prev);
      text = text.replace(/([\u3400-\u9fff，。！？；：、])\s+([，。！？；：、）】》」])/g, '$1$2');
      text = text.replace(/([，。！？；：、])\s+([\u3400-\u9fff])/g, '$1$2');
      text = text.replace(/([（【《「])\s+([\u3400-\u9fff])/g, '$1$2');
    }

    const lines = text
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));

    return lines.join('\n').trim();
  }

  function smartUnwrapLines(raw) {
    const paragraphs = String(raw || '').replace(/\r\n/g, '\n').split(/\n{2,}/);
    return paragraphs
      .map((para) => {
        const lines = para
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        let out = '';
        for (let i = 0; i < lines.length; i++) {
          const cur = lines[i];
          if (!out) {
            out = cur;
            continue;
          }
          const prevEndsSentence = /[.!?。！？:：]$/.test(out);
          const curStartsNewBlock = /^([—–\-•·*]|\d+[.)、])\s*/.test(cur);
          if (prevEndsSentence || curStartsNewBlock) {
            out += '\n' + cur;
            continue;
          }
          const prevEndsCjk = /[\u3400-\u9fff，；、]$/.test(out);
          const curStartsCjk = /^[\u3400-\u9fff]/.test(cur);
          if (out.endsWith('-') && /[a-zA-Z]-$/.test(out) && /^[a-zA-Z]/.test(cur)) {
            out = out.slice(0, -1) + cur;
          } else if (prevEndsCjk && curStartsCjk) {
            out += cur;
          } else {
            out += ' ' + cur;
          }
        }
        return out;
      })
      .filter(Boolean)
      .join('\n\n');
  }

  function extractStructuredLines(data, langMode) {
    const out = [];
    const blocks = data?.blocks || [];
    for (let bi = 0; bi < blocks.length; bi++) {
      const paras = blocks[bi]?.paragraphs || [];
      for (let pi = 0; pi < paras.length; pi++) {
        const lines = paras[pi]?.lines || [];
        for (let li = 0; li < lines.length; li++) {
          const line = lines[li];
          const cleaned = cleanOcrText(line?.text || '', langMode);
          if (!cleaned) continue;
          const conf = Number(line?.confidence || 0);
          // Filter out isolated low-confidence punctuation/speckle noise
          if (conf < 25 && cleaned.length <= 2 && !/[\u3400-\u9fff0-9]/.test(cleaned)) {
            continue;
          }
          const b = line?.bbox;
          if (b && b.x1 > b.x0 && b.y1 > b.y0) {
            out.push({
              text: cleaned,
              bbox: { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 },
              confidence: conf,
            });
          } else {
            out.push({ text: cleaned, bbox: null, confidence: conf });
          }
        }
      }
    }

    if (out.length === 0) {
      const fallbackText = cleanOcrText(data?.text || '', langMode);
      if (fallbackText) {
        fallbackText.split('\n').forEach((ln) => {
          const t = ln.trim();
          if (t) out.push({ text: t, bbox: null, confidence: 100 });
        });
      }
    }

    // Sort top-to-bottom, left-to-right for natural 1-to-1 reading order
    out.sort((a, b) => {
      if (!a.bbox || !b.bbox) return 0;
      const midA = (a.bbox.y0 + a.bbox.y1) / 2;
      const midB = (b.bbox.y0 + b.bbox.y1) / 2;
      const lineTol = Math.min(a.bbox.y1 - a.bbox.y0, b.bbox.y1 - b.bbox.y0) * 0.55;
      if (Math.abs(midA - midB) <= lineTol) return a.bbox.x0 - b.bbox.x0;
      return midA - midB;
    });

    return out;
  }

  async function recognizeLines(canvas, langMode, onProgress) {
    progressCallback = onProgress;
    try {
      onProgress?.({ status: '正在准备离线识别引擎…', progress: 5, rawStatus: 'loading' });
      const worker = await ensureWorker(langMode);
      const result = await worker.recognize(canvas, {}, { blocks: true, text: true });
      const lines = extractStructuredLines(result?.data, langMode);
      const fullText = lines.map((l) => l.text).join('\n');
      onProgress?.({ status: '识别完成', progress: 100, rawStatus: 'done' });
      return { text: fullText, lines };
    } finally {
      progressCallback = null;
    }
  }

  async function recognizeCanvas(canvas, langMode, onProgress) {
    const res = await recognizeLines(canvas, langMode, onProgress);
    return res.text;
  }

  function samplePerimeterColor(ctx, bbox, width, height) {
    const pts = [
      [Math.max(0, bbox.x0 - 3), Math.max(0, bbox.y0 - 3)],
      [Math.min(width - 1, bbox.x1 + 3), Math.max(0, bbox.y0 - 3)],
      [Math.max(0, bbox.x0 - 3), Math.min(height - 1, bbox.y1 + 3)],
      [Math.min(width - 1, bbox.x1 + 3), Math.min(height - 1, bbox.y1 + 3)],
      [Math.max(0, bbox.x0 - 3), Math.round((bbox.y0 + bbox.y1) / 2)],
      [Math.min(width - 1, bbox.x1 + 3), Math.round((bbox.y0 + bbox.y1) / 2)],
    ];
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < pts.length; i++) {
      const d = ctx.getImageData(pts[i][0], pts[i][1], 1, 1).data;
      r += d[0];
      g += d[1];
      b += d[2];
    }
    r = Math.round(r / pts.length);
    g = Math.round(g / pts.length);
    b = Math.round(b / pts.length);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    return {
      bg: `rgb(${r}, ${g}, ${b})`,
      fg: luma > 138 ? '#18191C' : '#F7F8FA',
    };
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Paints target-language translations directly over source-language bboxes
   * while leaving lines already in the target language completely untouched.
   */
  function renderTranslatedOverlay(baseCanvas, items) {
    const out = document.createElement('canvas');
    out.width = baseCanvas.width;
    out.height = baseCanvas.height;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(baseCanvas, 0, 0);

    const fontStack =
      '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || item.skipped || !item.bbox || !item.translated) continue;

      const b = item.bbox;
      const boxH = Math.max(14, b.y1 - b.y0);
      const boxW = Math.max(20, b.x1 - b.x0);
      const padX = Math.max(4, Math.round(boxH * 0.14));
      const padY = Math.max(3, Math.round(boxH * 0.12));

      const x = Math.max(0, b.x0 - padX);
      const y = Math.max(0, b.y0 - padY);
      const availW = Math.min(out.width - x - 2, out.width - x);
      const rectW = Math.min(out.width - x, boxW + padX * 2);
      const rectH = Math.min(out.height - y, boxH + padY * 2);

      const { bg, fg } = samplePerimeterColor(ctx, b, out.width, out.height);

      // Fit translated text size to match neighboring lines naturally without unnecessary shrinking
      let fontSize = Math.max(13, Math.min(Math.round(boxH * 0.96), 76));
      ctx.font = `500 ${fontSize}px ${fontStack}`;
      let measured = ctx.measureText(item.translated).width;
      const maxDrawW = Math.max(rectW, Math.min(availW, Math.max(boxW * 1.9 + 140, out.width - x - 8)));

      while (measured > maxDrawW - padX * 2 && fontSize > 12) {
        fontSize -= 1;
        ctx.font = `500 ${fontSize}px ${fontStack}`;
        measured = ctx.measureText(item.translated).width;
      }

      const drawBoxW = Math.max(rectW, Math.min(availW, measured + padX * 2));

      // Mask original source text cleanly
      ctx.fillStyle = bg;
      drawRoundedRect(ctx, x, y, drawBoxW, rectH, Math.max(4, Math.round(boxH * 0.16)));

      // Paint target-language text neatly centered vertically
      ctx.fillStyle = fg;
      ctx.textBaseline = 'middle';
      ctx.fillText(item.translated, x + padX, y + rectH / 2 + 1, drawBoxW - padX * 2);
    }

    return out;
  }

  window.PureOCR = {
    preprocessImage,
    recognizeLines,
    recognizeCanvas,
    renderTranslatedOverlay,
    smartUnwrapLines,
  };
})();
