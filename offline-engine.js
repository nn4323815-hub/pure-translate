(function () {
  const DATA_CACHE = 'pure-translate-offline-data-v2';
  const EN_URL = './data/en-dict.json';
  const ZH_URL = './data/zh-dict.json';
  const EN_RAW_EST = 9700000;
  const ZH_RAW_EST = 8610000;

  let enDict = null;
  let zhDict = null;
  let lemmaMap = null;
  let enKeys = null;
  let enWordKeys = null;
  let zhKeys = null;
  let enLoadPromise = null;
  let zhLoadPromise = null;
  const statusListeners = new Set();
  let currentStatus = { state: 'idle', message: '准备词库', progress: 0 };

  const TAG_LABELS = {
    zk: '中考',
    gk: '高考',
    cet4: 'CET4',
    cet6: 'CET6',
    ky: '考研',
    toefl: 'TOEFL',
    ielts: 'IELTS',
    gre: 'GRE',
    ox: '牛津核心',
    c5: '高频 5★',
    c4: '高频 4★',
    c3: '常用 3★',
    c2: '常用 2★',
    c1: '基础 1★',
  };

  const CORE_GLOSS = {
    is: '是',
    are: '是',
    am: '是',
    was: '是(过去)',
    were: '是(过去)',
    be: '是',
    been: '是',
    being: '正处于',
    good: '好的',
    great: '很好的',
    little: '少的',
    less: '更少的',
    more: '更多的',
    better: '更好的',
    best: '最好的',
    as: '作为/如同',
    to: '到/为了',
    of: '的',
    in: '在…里',
    on: '在…上',
    at: '在',
    for: '为了',
    with: '和/用',
    by: '由/通过',
    from: '从',
    and: '和',
    or: '或',
    but: '但',
    not: '不',
    no: '没有/不',
    this: '这个',
    that: '那个',
    it: '它',
    its: '它的',
    have: '有',
    has: '有',
    had: '有(过去)',
    can: '能',
    could: '可以',
    will: '将',
    would: '会',
    should: '应该',
    may: '可能',
    must: '必须',
    do: '做',
    does: '做',
    did: '做(过去)',
  };

  const EXCHANGE_LABELS = {
    p: '过去式',
    d: '过去分词',
    i: '现在分词',
    '3': '三单',
    s: '复数',
    r: '比较级',
    t: '最高级',
    '0': '原形',
  };

  const POS_REGEX =
    /^(n|v|vt|vi|a|adj|adv|prep|conj|pron|int|interj|num|art|aux|abbr|pl|phr|modal|det)\.\s*(.*)$/i;

  function emitStatus(state, message, progress = 0) {
    currentStatus = { state, message, progress };
    statusListeners.forEach((fn) => {
      try {
        fn(currentStatus);
      } catch {
        // Ignore listener errors
      }
    });
  }

  function onStatusChange(fn) {
    statusListeners.add(fn);
    fn(currentStatus);
    return () => statusListeners.delete(fn);
  }

  async function readCachedJsonText(url) {
    if (!('caches' in window)) return null;
    try {
      const cache = await caches.open(DATA_CACHE);
      const hit = await cache.match(url);
      if (hit && hit.ok) {
        return await hit.text();
      }
    } catch {
      // Ignore cache read error and fall back to network
    }
    return null;
  }

  async function writeCachedJsonText(url, text) {
    if (!('caches' in window)) return;
    try {
      const cache = await caches.open(DATA_CACHE);
      await cache.put(
        url,
        new Response(text, {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        })
      );
    } catch {
      // Quota or private browsing mode: still usable in memory
    }
  }

  /**
   * Downloads plain JSON over native HTTP gzip/brotli (zero DecompressionStream,
   * zero iOS Safari blob-stream deadlocks), streams progress, aborts if stalled >15s.
   */
  async function fetchJsonWithProgress(url, estBytes, onProgress) {
    const cachedText = await readCachedJsonText(url);
    if (cachedText) {
      onProgress?.(100);
      return JSON.parse(cachedText);
    }

    const absUrl = new URL(url, window.location.href).href;
    let lastError = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      let stallTimer = setTimeout(() => controller.abort(), 15000);
      const resetStall = () => {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(() => controller.abort(), 15000);
      };

      try {
        const res = await fetch(absUrl, {
          signal: controller.signal,
          cache: 'no-cache',
        });
        resetStall();
        if (!res.ok) throw new Error(`词库加载失败 (HTTP ${res.status})`);

        let text = '';
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const chunks = [];
          let received = 0;
          let lastEmit = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            resetStall();
            chunks.push(value);
            received += value.byteLength;
            const now = Date.now();
            if (now - lastEmit > 80) {
              lastEmit = now;
              const pct = Math.min(98, Math.round((received / estBytes) * 100));
              onProgress?.(pct);
            }
          }

          const merged = new Uint8Array(received);
          let offset = 0;
          for (let i = 0; i < chunks.length; i++) {
            merged.set(chunks[i], offset);
            offset += chunks[i].byteLength;
          }
          text = new TextDecoder('utf-8').decode(merged);
        } else {
          onProgress?.(40);
          text = await res.text();
          resetStall();
        }

        clearTimeout(stallTimer);
        onProgress?.(99);
        const parsed = JSON.parse(text);
        // Save asynchronously to Cache API without blocking UI readiness
        writeCachedJsonText(url, text);
        onProgress?.(100);
        return parsed;
      } catch (err) {
        clearTimeout(stallTimer);
        lastError = err;
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }

    if (lastError?.name === 'AbortError') {
      throw new Error('网络超时，点击重试');
    }
    throw lastError || new Error('词库加载失败');
  }

  function buildEnIndexes() {
    lemmaMap = new Map();
    enKeys = Object.keys(enDict);
    enWordKeys = [];

    for (let i = 0; i < enKeys.length; i++) {
      const key = enKeys[i];
      if (!key.includes(' ')) enWordKeys.push(key);
      const entry = enDict[key];
      const exchange = entry && entry[4];
      if (!exchange) continue;
      const parts = exchange.split('/');
      for (let j = 0; j < parts.length; j++) {
        const p = parts[j];
        const colon = p.indexOf(':');
        if (colon <= 0) continue;
        const kind = p.slice(0, colon);
        const val = p.slice(colon + 1).trim().toLowerCase();
        if (!val || val === key) continue;
        if (kind === '0') {
          if (enDict[val] && !lemmaMap.has(key)) lemmaMap.set(key, val);
        } else if (['p', 'd', 'i', '3', 's', 'r', 't'].includes(kind)) {
          if (!enDict[val] && !lemmaMap.has(val)) lemmaMap.set(val, key);
        }
      }
    }
  }

  function ensureEnLoaded() {
    if (enDict) return Promise.resolve(true);
    if (enLoadPromise) return enLoadPromise;

    emitStatus('loading', '加载英文词库 0%', 4);
    enLoadPromise = fetchJsonWithProgress(EN_URL, EN_RAW_EST, (pct) => {
      const overall = Math.round(pct * 0.52);
      if (!enDict) {
        emitStatus('loading', `加载英文词库 ${pct}%`, Math.max(4, overall));
      }
    })
      .then((data) => {
        enDict = data;
        buildEnIndexes();
        if (zhDict) {
          emitStatus('ready', '离线就绪', 100);
        } else {
          emitStatus('partial', '英文就绪 · 加载中文…', 55);
        }
        return true;
      })
      .catch((err) => {
        enLoadPromise = null;
        emitStatus('error', err.message || '加载失败，点此重试', 0);
        throw err;
      });

    return enLoadPromise;
  }

  function ensureZhLoaded() {
    if (zhDict) return Promise.resolve(true);
    if (zhLoadPromise) return zhLoadPromise;

    zhLoadPromise = fetchJsonWithProgress(ZH_URL, ZH_RAW_EST, (pct) => {
      if (enDict && !zhDict) {
        const overall = 54 + Math.round(pct * 0.46);
        emitStatus('partial', `英文就绪 · 加载中文 ${pct}%`, overall);
      }
    })
      .then((data) => {
        zhDict = data;
        zhKeys = Object.keys(zhDict);
        if (enDict) {
          emitStatus('ready', '离线就绪', 100);
        }
        return true;
      })
      .catch((err) => {
        zhLoadPromise = null;
        if (!enDict) {
          emitStatus('error', err.message || '加载失败，点此重试', 0);
        } else {
          emitStatus('partial-err', '中文词库未载完 · 点重试', 55);
        }
        throw err;
      });

    return zhLoadPromise;
  }

  async function ensureLoaded() {
    // Load EN first so default EN->ZH works ASAP, then ZH right after without competing for bandwidth
    await ensureEnLoaded();
    ensureZhLoaded().catch(() => {});
    return true;
  }

  function detectLanguage(text) {
    const zhCount = (text.match(/[\u3400-\u9fff]/g) || []).length;
    const enCount = (text.match(/[a-zA-Z]/g) || []).length;
    if (zhCount === 0 && enCount > 0) return 'en';
    if (enCount === 0 && zhCount > 0) return 'zh';
    if (zhCount > 0 && enCount > 0) return zhCount * 2 >= enCount ? 'zh' : 'en';
    return 'unknown';
  }

  function parseEnDefinitions(trStr) {
    const lines = String(trStr || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const defs = [];
    const domain = [];
    for (const line of lines) {
      if (line.startsWith('[') && line.includes(']')) {
        const m = line.match(/^\[([^\]]+)\]\s*(.*)$/);
        if (m && m[2]) {
          domain.push({ major: m[1].trim(), meaning: m[2].trim() });
          continue;
        }
      }
      const m = line.match(POS_REGEX);
      if (m) {
        let pos = m[1].toLowerCase();
        if (pos === 'a') pos = 'adj';
        defs.push({ pos: pos + '.', meaning: m[2].trim() });
      } else {
        defs.push({ pos: '', meaning: line });
      }
    }
    return { defs, domain };
  }

  function parseEnEnglishDefs(dfStr) {
    if (!dfStr) return [];
    return String(dfStr)
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 6);
  }

  function parseExchange(exchangeStr) {
    if (!exchangeStr) return [];
    const forms = [];
    const seen = new Set();
    for (const part of exchangeStr.split('/')) {
      const idx = part.indexOf(':');
      if (idx <= 0) continue;
      const code = part.slice(0, idx);
      const value = part.slice(idx + 1).trim();
      const name = EXCHANGE_LABELS[code];
      if (!name || !value || code === '0') continue;
      const sig = `${name}:${value}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      forms.push({ name, value });
    }
    return forms;
  }

  function parseTags(tagStr) {
    if (!tagStr) return [];
    const raw = tagStr.split(/\s+/).filter(Boolean);
    const out = [];
    for (const t of raw) {
      const label = TAG_LABELS[t];
      if (label && !out.includes(label)) out.push(label);
    }
    return out.slice(0, 7);
  }

  function shortEnMeaning(trStr) {
    const { defs, domain } = parseEnDefinitions(trStr);
    const first = defs[0]?.meaning || domain[0]?.meaning || '';
    if (!first) return '';
    const seg = first.split(/[；;，,]/)[0].trim();
    return seg.replace(/\([^)]*\)/g, '').replace(/（[^）]*）/g, '').trim() || first.slice(0, 18);
  }

  function shortZhMeaning(dfStr) {
    const firstLine = String(dfStr || '').split('\n')[0] || '';
    const clean = firstLine.replace(/^[a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü\s/]+:\s*/i, '');
    const first = clean.split(';')[0].trim();
    return first.replace(/\([^)]*\)/g, '').trim() || clean.slice(0, 24);
  }

  function resolveEnKey(raw) {
    const low = String(raw || '').trim().toLowerCase();
    if (!low) return null;
    if (enDict[low]) return { key: low, lemmaOf: '' };
    if (lemmaMap.has(low)) {
      const base = lemmaMap.get(low);
      if (enDict[base]) return { key: base, lemmaOf: low };
    }
    const rules = [
      [/ies$/, 'y'],
      [/ied$/, 'y'],
      [/ing$/, ''],
      [/ing$/, 'e'],
      [/ed$/, ''],
      [/ed$/, 'e'],
      [/es$/, ''],
      [/s$/, ''],
      [/ly$/, ''],
    ];
    if (low.length > 3) {
      for (const [re, rep] of rules) {
        if (re.test(low)) {
          const cand = low.replace(re, rep);
          if (cand.length >= 2 && enDict[cand]) return { key: cand, lemmaOf: low };
          if (
            (re.source === 'ing$' || re.source === 'ed$') &&
            cand.length >= 3 &&
            cand[cand.length - 1] === cand[cand.length - 2]
          ) {
            const single = cand.slice(0, -1);
            if (enDict[single]) return { key: single, lemmaOf: low };
          }
        }
      }
    }
    return null;
  }

  function formatEnEntry(resolved, originalQuery) {
    const entry = enDict[resolved.key];
    if (!entry) return null;
    const [phonetic = '', tr = '', df = '', tg = '', ex = ''] = entry;
    const { defs, domain } = parseEnDefinitions(tr);
    return {
      query: originalQuery,
      headword: resolved.key,
      matchedForm: resolved.lemmaOf || '',
      phonetic,
      definitions: defs,
      domainMeanings: domain,
      enDefinitions: parseEnEnglishDefs(df),
      examTags: parseTags(tg),
      wordForms: parseExchange(ex),
      shortTranslation: shortEnMeaning(tr),
    };
  }

  function formatZhEntry(word, originalQuery) {
    const entry = zhDict[word];
    if (!entry) return null;
    const [pinyin = '', enRaw = ''] = entry;
    const lines = String(enRaw).split('\n').filter(Boolean);
    const definitions = [];
    for (const line of lines) {
      const parts = line.split(';').map((s) => s.trim()).filter(Boolean);
      for (const p of parts) definitions.push({ pos: '', meaning: p });
    }
    return {
      query: originalQuery,
      headword: word,
      matchedForm: '',
      pinyin,
      definitions: definitions.slice(0, 12),
      shortTranslation: shortZhMeaning(enRaw),
    };
  }

  function suggest(prefix, lang = 'en') {
    const q = String(prefix || '').trim();
    if (!q) return [];
    const out = [];

    if (lang === 'en') {
      if (!enDict || !enWordKeys) return [];
      const low = q.toLowerCase();
      if (low.length > 30 || /[\u3400-\u9fff\s]/.test(low)) return [];
      if (enDict[low]) {
        out.push({ entry: low, explain: shortEnMeaning(enDict[low][1]), tagged: Boolean(enDict[low][3]) });
      }
      const candidates = [];
      for (let i = 0; i < enWordKeys.length; i++) {
        const k = enWordKeys[i];
        if (k === low || !k.startsWith(low)) continue;
        const e = enDict[k];
        if (!e) continue;
        candidates.push({ entry: k, explain: shortEnMeaning(e[1]), tagged: Boolean(e[3]), len: k.length });
        if (candidates.length >= 40) break;
      }
      candidates.sort((a, b) => (b.tagged ? 1 : 0) - (a.tagged ? 1 : 0) || a.len - b.len);
      for (const c of candidates) {
        if (out.length >= 6) break;
        out.push({ entry: c.entry, explain: c.explain });
      }
      return out;
    }

    if (lang === 'zh') {
      if (!zhDict || !zhKeys) return [];
      if (q.length > 6 || /[a-zA-Z]/.test(q)) return [];
      if (zhDict[q]) out.push({ entry: q, explain: shortZhMeaning(zhDict[q][1]) });
      for (let i = 0; i < zhKeys.length && out.length < 6; i++) {
        const k = zhKeys[i];
        if (k !== q && k.startsWith(q)) out.push({ entry: k, explain: shortZhMeaning(zhDict[k][1]) });
      }
      return out;
    }

    return [];
  }

  function translateEnSentence(text) {
    const tokens = text.match(/[A-Za-z][A-Za-z'-]*|\d+(?:[.,]\d+)?|[^\w\s]+|\s+/g) || [];
    const wordPositions = [];
    tokens.forEach((tok, idx) => {
      if (/^[A-Za-z][A-Za-z'-]*$/.test(tok)) wordPositions.push(idx);
    });

    const glossary = [];
    const seenKeys = new Set();
    const roughParts = [];
    let pIdx = 0;
    const STOP_GLOSS = new Set(['a', 'an', 'the']);

    while (pIdx < wordPositions.length) {
      let matched = false;
      const maxSpan = Math.min(4, wordPositions.length - pIdx);
      for (let span = maxSpan; span >= 2; span--) {
        const startTokIdx = wordPositions[pIdx];
        const endTokIdx = wordPositions[pIdx + span - 1];
        const between = tokens.slice(startTokIdx, endTokIdx + 1).join('');
        if (/[,.;:!?\n]/.test(between)) continue;
        const phraseKey = between.replace(/\s+/g, ' ').toLowerCase();
        if (enDict[phraseKey]) {
          const entry = enDict[phraseKey];
          const short = shortEnMeaning(entry[1]);
          if (short) roughParts.push(short);
          if (!seenKeys.has(phraseKey)) {
            seenKeys.add(phraseKey);
            glossary.push({
              token: between.replace(/\s+/g, ' '),
              headword: phraseKey,
              phonetic: entry[0] || '',
              meaning: short,
              lang: 'en',
              isPhrase: true,
            });
          }
          const nextWordStart = pIdx + span < wordPositions.length ? wordPositions[pIdx + span] : tokens.length;
          const trail = tokens.slice(endTokIdx + 1, nextWordStart).join('').trim();
          if (trail && /[,.;:!?\n]/.test(trail)) roughParts.push(trail.replace(/\n+/g, '\n'));
          pIdx += span;
          matched = true;
          break;
        }
      }

      if (!matched) {
        const tokIdx = wordPositions[pIdx];
        const tok = tokens[tokIdx];
        const low = tok.toLowerCase();
        const res = resolveEnKey(low);
        if (res) {
          const entry = enDict[res.key];
          const short = CORE_GLOSS[low] || shortEnMeaning(entry[1]);
          if (!STOP_GLOSS.has(low) && short) roughParts.push(short);
          if (!STOP_GLOSS.has(low) && !seenKeys.has(res.key)) {
            seenKeys.add(res.key);
            glossary.push({
              token: tok,
              headword: res.key,
              phonetic: entry[0] || '',
              meaning: short,
              lang: 'en',
              isPhrase: false,
            });
          }
        } else {
          roughParts.push(tok);
        }
        const nextWordStart = pIdx + 1 < wordPositions.length ? wordPositions[pIdx + 1] : tokens.length;
        const trail = tokens.slice(tokIdx + 1, nextWordStart).join('');
        if (trail.includes('\n')) roughParts.push('\n');
        else if (/[.;!?]/.test(trail)) roughParts.push(trail.trim());
        else if (/[,]/.test(trail)) roughParts.push('，');
        pIdx++;
      }
    }

    let rough = roughParts
      .join(' ')
      .replace(/ *\n */g, '\n')
      .replace(/ *([，。；：！？.,;:!?])/g, '$1');
    let prevRough;
    do {
      prevRough = rough;
      rough = rough.replace(/([\u3400-\u9fff])\s+([\u3400-\u9fff])/g, '$1$2');
    } while (rough !== prevRough);
    rough = rough.trim();

    return { roughTranslation: rough || text, glossary };
  }

  function translateZhSentence(text) {
    const glossary = [];
    const seen = new Set();
    const roughParts = [];
    let i = 0;

    while (i < text.length) {
      const ch = text[i];
      if (ch === '\n') {
        roughParts.push('\n');
        i++;
        continue;
      }
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (!/[\u3400-\u9fff]/.test(ch)) {
        let j = i + 1;
        while (j < text.length && !/[\u3400-\u9fff\n\s]/.test(text[j])) j++;
        const run = text.slice(i, j);
        const punctMap = { '，': ',', '。': '.', '！': '!', '？': '?', '；': ';', '：': ':', '、': ',' };
        roughParts.push(punctMap[run] || run);
        i = j;
        continue;
      }

      let matchedWord = '';
      const maxLen = Math.min(8, text.length - i);
      for (let len = maxLen; len >= 1; len--) {
        const sub = text.slice(i, i + len);
        if (zhDict[sub]) {
          matchedWord = sub;
          break;
        }
      }

      if (matchedWord) {
        const entry = zhDict[matchedWord];
        const short = shortZhMeaning(entry[1]);
        roughParts.push(short);
        if (!seen.has(matchedWord)) {
          seen.add(matchedWord);
          glossary.push({
            token: matchedWord,
            headword: matchedWord,
            phonetic: entry[0] || '',
            meaning: short,
            lang: 'zh',
            isPhrase: matchedWord.length > 1,
          });
        }
        i += matchedWord.length;
      } else {
        roughParts.push(ch);
        i++;
      }
    }

    const rough = roughParts
      .join(' ')
      .replace(/ *\n */g, '\n')
      .replace(/ *([,.!?;:])/g, '$1')
      .trim();

    return { roughTranslation: rough || text, glossary };
  }

  async function translate(rawText, requestedFrom = 'en') {
    const text = String(rawText || '').replace(/\r\n/g, '\n').trim();
    if (!text) throw new Error('请输入需要翻译的内容');

    const detected = detectLanguage(text);
    const languageMismatch =
      (detected === 'zh' && requestedFrom === 'en') ||
      (detected === 'en' && requestedFrom === 'zh');
    const effectiveFrom = detected === 'zh' || detected === 'en' ? detected : requestedFrom;
    const effectiveTo = effectiveFrom === 'en' ? 'zh' : 'en';

    const cleanSingle = text.replace(/^[“"'(\[]+|[”"')\].,!?;:。，！？；：]+$/g, '').trim();

    if (effectiveFrom === 'en') {
      await ensureEnLoaded();
      if (!text.includes('\n') && text.split(/\s+/).length <= 4) {
        const resolved = resolveEnKey(cleanSingle);
        if (resolved) {
          return {
            query: text,
            effectiveFrom,
            effectiveTo,
            detected,
            languageMismatch,
            mode: 'dictionary',
            ...formatEnEntry(resolved, text),
          };
        }
      }
      const res = translateEnSentence(text);
      return {
        query: text,
        effectiveFrom,
        effectiveTo,
        detected,
        languageMismatch,
        mode: 'glossary',
        translation: res.roughTranslation,
        glossary: res.glossary,
      };
    }

    await ensureZhLoaded();
    if (!text.includes('\n') && cleanSingle.length <= 10 && zhDict[cleanSingle]) {
      return {
        query: text,
        effectiveFrom,
        effectiveTo,
        detected,
        languageMismatch,
        mode: 'dictionary',
        ...formatZhEntry(cleanSingle, text),
      };
    }

    const res = translateZhSentence(text);
    return {
      query: text,
      effectiveFrom,
      effectiveTo,
      detected,
      languageMismatch,
      mode: 'glossary',
      translation: res.roughTranslation,
      glossary: res.glossary,
    };
  }

  function translateEnRunCompact(text) {
    const clean = text.trim();
    const edgeStripped = clean.replace(/^[“"'(\[]+|[”"')\].,!?;:]+$/g, '').trim();
    if (edgeStripped && !edgeStripped.includes(' ')) {
      const resolved = resolveEnKey(edgeStripped);
      if (resolved) {
        const low = edgeStripped.toLowerCase();
        const short = CORE_GLOSS[low] || shortEnMeaning(enDict[resolved.key][1]);
        if (short) {
          const lead = clean.slice(0, clean.indexOf(edgeStripped));
          const tail = clean.slice(clean.indexOf(edgeStripped) + edgeStripped.length);
          return `${lead}${short}${tail}`;
        }
      }
    }
    if (edgeStripped && enDict[edgeStripped.toLowerCase()]) {
      const short = shortEnMeaning(enDict[edgeStripped.toLowerCase()][1]);
      if (short) {
        const lead = clean.slice(0, clean.indexOf(edgeStripped));
        const tail = clean.slice(clean.indexOf(edgeStripped) + edgeStripped.length);
        return `${lead}${short}${tail}`;
      }
    }
    return translateEnSentence(clean).roughTranslation;
  }

  function translateZhRunCompact(text) {
    const clean = text.trim();
    if (zhDict[clean]) return shortZhMeaning(zhDict[clean][1]);
    return translateZhSentence(clean).roughTranslation;
  }

  /**
   * Translates OCR lines 1-to-1 strictly into targetLang ('zh' or 'en').
   * Lines/segments already in targetLang (or numbers/prices/symbols) are kept untouched.
   */
  async function translateLinesToTarget(lines, targetLang = 'zh') {
    const target = targetLang === 'en' ? 'en' : 'zh';
    if (target === 'zh') await ensureEnLoaded();
    else await ensureZhLoaded();

    const items = [];
    for (let i = 0; i < (lines || []).length; i++) {
      const rawObj = typeof lines[i] === 'string' ? { text: lines[i], bbox: null } : lines[i];
      const text = String(rawObj?.text || '').trim();
      if (!text) continue;

      const hasZh = /[\u3400-\u9fff]/.test(text);
      const hasEn = /[a-zA-Z]/.test(text);

      // Already purely in target language (or pure digits/currency/punctuation) -> keep verbatim
      if (target === 'zh' && !hasEn) {
        items.push({ ...rawObj, source: text, translated: text, skipped: true });
        continue;
      }
      if (target === 'en' && !hasZh) {
        items.push({ ...rawObj, source: text, translated: text, skipped: true });
        continue;
      }

      if (target === 'zh') {
        if (!hasZh) {
          // Pure English line
          const tr = translateEnRunCompact(text);
          items.push({ ...rawObj, source: text, translated: tr || text, skipped: false });
        } else {
          // Mixed line: keep Chinese/numbers/symbols verbatim, translate only English runs
          const parts = text.split(/([A-Za-z][A-Za-z0-9'\-]*(?:\s+[A-Za-z][A-Za-z0-9'\-]*)*)/);
          const rebuilt = parts
            .map((part) => {
              if (!part) return '';
              if (/^[A-Za-z]/.test(part)) return translateEnRunCompact(part);
              return part;
            })
            .join('');
          items.push({ ...rawObj, source: text, translated: rebuilt, skipped: false });
        }
      } else {
        // target === 'en'
        if (!hasEn) {
          // Pure Chinese line
          const tr = translateZhRunCompact(text);
          items.push({ ...rawObj, source: text, translated: tr || text, skipped: false });
        } else {
          // Mixed line: keep English/numbers/symbols verbatim, translate only Chinese runs
          const parts = text.split(/([\u3400-\u9fff]+)/);
          const rebuilt = parts
            .map((part) => {
              if (!part) return '';
              if (/[\u3400-\u9fff]/.test(part)) return translateZhRunCompact(part);
              return part;
            })
            .join(' ')
            .replace(/\s+/g, ' ')
            .replace(/ *([,.:;!?])/g, '$1')
            .trim();
          items.push({ ...rawObj, source: text, translated: rebuilt, skipped: false });
        }
      }
    }

    return items;
  }

  window.OfflineDict = {
    ensureLoaded,
    ensureEnLoaded,
    ensureZhLoaded,
    onStatusChange,
    suggest,
    translate,
    translateLinesToTarget,
    detectLanguage,
  };
})();
