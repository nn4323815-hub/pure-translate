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

  /**
   * Preprocesses an image file or blob onto a canvas: applies orientation,
   * caps max dimension to keep mobile memory low, optionally rotates and
   * boosts contrast for low-light or shadowed photographs.
   */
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
      // Grayscale + gentle contrast stretching for crisp printed text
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

    // Collapse redundant spaces and blank lines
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

  async function recognizeCanvas(canvas, langMode, onProgress) {
    progressCallback = onProgress;
    try {
      onProgress?.({ status: '正在准备离线识别引擎…', progress: 5, rawStatus: 'loading' });
      const worker = await ensureWorker(langMode);
      const result = await worker.recognize(canvas);
      const cleaned = cleanOcrText(result?.data?.text || '', langMode);
      onProgress?.({ status: '识别完成', progress: 100, rawStatus: 'done' });
      return cleaned;
    } finally {
      progressCallback = null;
    }
  }

  window.PureOCR = {
    preprocessImage,
    recognizeCanvas,
    smartUnwrapLines,
  };
})();
