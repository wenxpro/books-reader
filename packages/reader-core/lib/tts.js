// tts.js — 朗读：文本切分（纯函数）+ Web Speech API 播放控制器
//
// 设计：
// - 把每回正文按段落切成短句（默认 ≤ 55 字），逐句送入 speechSynthesis，
//   规避 Chrome 桌面版长句约 15 秒被截断的问题；
// - 暂停用 cancel() 实现，继续时重读当前句（比原生 pause/resume 在各家浏览器上可靠）；
// - 段落是进度与高亮的单位，切分后仍保留原段落索引（paragraph）；
// - 控制器不直接碰 DOM，状态变化通过 onChange / onFinish / onError 回调交给 app.js；
//   也支持注入假的 synth / Utterance，在 Node 里做单元测试。

export const MAX_CHUNK_CHARS = 55;

const HARD_CHARS = new Set(['。', '！', '？', '!', '?', '…']);
const SOFT_CHARS = new Set(['，', ',', '、', '：', ':', '；', ';']);
const CLOSE_CHARS = new Set(['”', '’', '」', '』', '）', '】', '》', '〉', '"', "'"]);
const NO_COMMA_BEFORE = new Set([
  '。', '！', '？', '!', '?', '…', '；', ';', '，', ',', '、', '：', ':',
  '”', '’', '」', '』', '）', '】', '》', '〉', '"', "'",
]);

const ERROR_MESSAGES = {
  'not-allowed': '浏览器没有允许朗读，请再点一次播放',
  'voice-unavailable': '没有可用的中文朗读音色',
  'language-unavailable': '没有可用的中文朗读音色',
  'audio-busy': '音频设备正忙，请稍后再试',
  'audio-hardware': '没有找到可用的音频设备',
  'network': '这个朗读音色需要联网，请检查网络',
};

// 去掉夹在【…】里的脂批/评语（如红楼梦底本的【甲戌侧批：…】【庚辰眉批：…】）。
// 只去掉带标点的批注，保留金瓶梅里【驻云飞】这类不带标点的短曲牌名。
const SPEECH_ANNOTATION_RE = /【[^】]*[，。！？；：、,.!?;:…—\s][^】]*】/g;

export function stripSpeechAnnotations(text) {
  return String(text == null ? '' : text).replace(SPEECH_ANNOTATION_RE, '');
}

// 把一段正文整理成适合朗读的纯文本：去缺字符 □ 与脂批夹注，行间补停顿，合并空白。
export function normalizeSpeechText(text) {
  const raw = stripSpeechAnnotations(text)
    .replace(/[\uFEFF\u200B]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/□/g, '');
  const lines = raw
    .split('\n')
    .map((line) => line.replace(/[ \t\u3000\u00a0]+/g, ' ').trim())
    .filter(Boolean);
  if (!lines.length) return '';
  let out = lines[0];
  for (let i = 1; i < lines.length; i++) {
    const prev = out[out.length - 1];
    out += (NO_COMMA_BEFORE.has(prev) ? '' : '，') + lines[i];
  }
  return out.replace(/，{2,}/g, '，').trim();
}

function splitLongSentence(s, max) {
  const parts = [];
  let buf = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    buf += ch;
    if (SOFT_CHARS.has(ch)) {
      while (i + 1 < s.length && CLOSE_CHARS.has(s[i + 1])) {
        i += 1;
        buf += s[i];
      }
      parts.push(buf);
      buf = '';
    }
  }
  if (buf) parts.push(buf);

  const out = [];
  let cur = '';
  const flush = () => {
    const t = cur.trim();
    if (t) out.push(t);
    cur = '';
  };
  for (const part of parts) {
    if (part.length > max) {
      flush();
      let rest = part;
      while (rest.length > max) {
        const head = rest.slice(0, max).trim();
        if (head) out.push(head);
        rest = rest.slice(max);
      }
      cur = rest;
      continue;
    }
    if (cur.length + part.length > max) flush();
    cur += part;
  }
  flush();
  return out;
}

// 按句末标点切句；过长的句子再按逗号/顿号等软停顿切，仍超长则硬切。
export function splitSpeechText(text, maxChars = MAX_CHUNK_CHARS) {
  const src = String(text == null ? '' : text).trim();
  if (!src) return [];
  const max = Math.max(8, Math.floor(Number(maxChars) || MAX_CHUNK_CHARS));

  const sentences = [];
  let buf = '';
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    buf += ch;
    if (HARD_CHARS.has(ch)) {
      while (i + 1 < src.length && (HARD_CHARS.has(src[i + 1]) || CLOSE_CHARS.has(src[i + 1]))) {
        i += 1;
        buf += src[i];
      }
      const t = buf.trim();
      if (t) sentences.push(t);
      buf = '';
    }
  }
  const tail = buf.trim();
  if (tail) sentences.push(tail);

  const out = [];
  for (const sentence of sentences) {
    if (sentence.length <= max) {
      out.push(sentence);
    } else {
      for (const chunk of splitLongSentence(sentence, max)) out.push(chunk);
    }
  }
  return out.filter(Boolean);
}

// 整回段落 -> 可朗读片段列表：[{ paragraph, text }]。只有 □ 的空段会被跳过。
export function buildSpeechSegments(paragraphs, maxChars = MAX_CHUNK_CHARS) {
  const segments = [];
  const list = Array.isArray(paragraphs) ? paragraphs : [];
  for (let p = 0; p < list.length; p++) {
    const text = normalizeSpeechText(list[p]);
    if (!text) continue;
    for (const chunk of splitSpeechText(text, maxChars)) {
      segments.push({ paragraph: p, text: chunk });
    }
  }
  return segments;
}

// ---------- 音色选择 ----------

function isZhVoice(v) {
  return /^zh([-_]|$)/i.test(String((v && v.lang) || ''));
}

function isZhCN(v) {
  return /^zh[-_](cn|hans|sg)/i.test(String((v && v.lang) || ''));
}

function voiceScore(v) {
  return (isZhCN(v) ? 4 : 0) + (v && v.localService ? 2 : 0) + (v && v.default ? 1 : 0);
}

export function listChineseVoices(voices) {
  return (Array.isArray(voices) ? voices.filter(Boolean) : [])
    .filter(isZhVoice)
    .slice()
    .sort((a, b) => {
      const d = voiceScore(b) - voiceScore(a);
      if (d) return d;
      return String(a.name || a.voiceURI || '').localeCompare(String(b.name || b.voiceURI || ''), 'zh-CN');
    });
}

// 只认「普通话 / 简体中文（大陆）」音色：zh-CN / zh-Hans / cmn-cn。
export function isMandarinVoice(v) {
  const lang = String((v && v.lang) || '');
  if (/^zh[-_](cn|hans|sg)/i.test(lang)) return true;
  if (/^cmn[-_]?cn([-_]|$)/i.test(lang)) return true;
  const hint = String((v && v.voiceURI) || '') + ' ' + String((v && v.name) || '');
  return /(^|[^a-z])cmn[-_]?cn([^a-z]|$)|zh[-_]?cn/i.test(hint);
}

// 设置里的音色下拉：只列本地（离线可用）的普通话音色，去掉在线音色与台湾/香港等其它口音。
function voiceKey(v) {
  return (String((v && v.name) || '') + ' ' + String((v && v.voiceURI) || ''))
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]/g, '');
}

// Apple 系统里最稳的普通话音色：婷婷（Tingting）与语舒（Yu-shu）。
// 只要设备上存在这两类音色，就只保留它们（其它普通话音色如 Li-mu 等一并去掉）；
// Android 等没有这些音色的设备则保留全部本地普通话音色。
function isPreferredMandarinVoice(v) {
  const k = voiceKey(v);
  return k.indexOf('tingting') >= 0 || k.indexOf('yushu') >= 0 || k.indexOf('婷婷') >= 0 || k.indexOf('语舒') >= 0;
}

export function listLocalMandarinVoices(voices) {
  const list = (Array.isArray(voices) ? voices.filter(Boolean) : [])
    .filter(function (v) { return v.localService !== false && isMandarinVoice(v); })
    .sort(function (a, b) {
      const d = voiceScore(b) - voiceScore(a);
      if (d) return d;
      return String(a.name || a.voiceURI || '').localeCompare(String(b.name || b.voiceURI || ''), 'zh-CN');
    });
  const preferred = list.filter(isPreferredMandarinVoice);
  return preferred.length ? preferred : list;
}

// 指定了音色且系统里存在就用它；否则自动挑中文音色（普通话 > 本地 > 默认）。
// 系统没有任何中文音色时返回 null，由浏览器按 lang='zh-CN' 自行决定。
export function pickVoice(voices, preferredURI) {
  const list = Array.isArray(voices) ? voices.filter(Boolean) : [];
  if (preferredURI) {
    const exact = list.find((v) => v.voiceURI === preferredURI);
    if (exact) return exact;
  }
  const zh = listChineseVoices(list);
  return zh.length ? zh[0] : null;
}

// ---------- 播放控制器 ----------

const IDLE_INFO = Object.freeze({
  state: 'idle', index: -1, total: 0, paragraph: -1, paragraphOrdinal: 0, paragraphTotal: 0,
});

function unsupportedController() {
  return {
    supported: false,
    getInfo: () => ({ ...IDLE_INFO }),
    getVoices: () => [],
    getRate: () => 1,
    setRate() {},
    setVoice() {},
    start() { return false; },
    pause() {},
    resume() {},
    toggle() { return false; },
    stop() {},
    nextParagraph() { return false; },
    prevParagraph() { return false; },
    recover() {},
  };
}

export function isSpeechSupported(env) {
  const g = env || (typeof globalThis !== 'undefined' ? globalThis : null);
  return !!(g && g.speechSynthesis && typeof g.SpeechSynthesisUtterance === 'function');
}

export function createSpeechController(options = {}) {
  const env = options.env || (typeof globalThis !== 'undefined' ? globalThis : {});
  const synth = options.synth !== undefined ? options.synth : env.speechSynthesis;
  const Utterance = options.Utterance !== undefined ? options.Utterance : env.SpeechSynthesisUtterance;
  const supported = !!(synth && typeof synth.speak === 'function' && typeof Utterance === 'function');
  if (!supported) return unsupportedController();

  const onChange = typeof options.onChange === 'function' ? options.onChange : function () {};
  const onFinish = typeof options.onFinish === 'function' ? options.onFinish : function () {};
  const onError = typeof options.onError === 'function' ? options.onError : function () {};

  let state = 'idle';          // idle | playing | paused
  let segments = [];
  let paraMap = new Map();
  let index = -1;
  let rate = Number(options.rate) > 0 ? Number(options.rate) : 1;
  let voiceURI = typeof options.voiceURI === 'string' ? options.voiceURI : '';
  let forceAutoVoice = false;
  let gen = 0;
  let timer = 0;
  let utterance = null;

  function safeGetVoices() {
    try {
      const v = synth.getVoices();
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  function clearTimer() {
    if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
  }

  function cancelSynth() {
    try { synth.cancel(); } catch { /* ignore */ }
  }

  function info() {
    if (state === 'idle' || index < 0 || !segments[index]) {
      return { ...IDLE_INFO, state, total: segments.length, paragraphTotal: paraMap.size };
    }
    const seg = segments[index];
    return {
      state,
      index,
      total: segments.length,
      paragraph: seg.paragraph,
      paragraphOrdinal: paraMap.get(seg.paragraph) || 0,
      paragraphTotal: paraMap.size,
    };
  }

  function emit() {
    onChange(info());
  }

  // 让旧语音的回调全部失效，并停掉正在进行的播放。
  function resetSpeech() {
    gen += 1;
    clearTimer();
    cancelSynth();
  }

  function resolveVoice() {
    if (forceAutoVoice) return null;
    const voices = safeGetVoices();
    if (voiceURI) {
      const exact = voices.find((v) => v && v.voiceURI === voiceURI);
      if (exact) return exact;
    }
    return pickVoice(voices, '');
  }

  function fail(message) {
    resetSpeech();
    state = 'idle';
    segments = [];
    paraMap = new Map();
    index = -1;
    utterance = null;
    emit();
    onError(message);
  }

  function finish() {
    gen += 1;
    clearTimer();
    state = 'idle';
    segments = [];
    paraMap = new Map();
    index = -1;
    utterance = null;
    emit();
    onFinish();
  }

  function advance() {
    if (state !== 'playing') return;
    if (index >= segments.length - 1) {
      finish();
      return;
    }
    index += 1;
    emit();
    speakCurrent();
  }

  function speakCurrent() {
    clearTimer();
    if (state !== 'playing' || index < 0 || index >= segments.length) return;
    const seg = segments[index];
    const myGen = ++gen;
    let u;
    try {
      u = new Utterance(seg.text);
    } catch {
      fail('朗读启动失败');
      return;
    }
    const voice = resolveVoice();
    if (voice) {
      try { u.voice = voice; } catch { /* ignore */ }
    }
    u.lang = (voice && voice.lang) || 'zh-CN';
    u.rate = rate;
    u.pitch = 1;
    u.volume = 1;
    utterance = u;

    u.onend = function () {
      if (myGen !== gen) return;
      utterance = null;
      advance();
    };
    u.onerror = function (ev) {
      if (myGen !== gen) return;
      utterance = null;
      const code = ev && ev.error;
      if (code === 'interrupted' || code === 'canceled') return;
      if ((code === 'voice-unavailable' || code === 'language-unavailable') && !forceAutoVoice) {
        // 选中的音色不可用：退回系统默认，再试一次当前句
        forceAutoVoice = true;
        if (state === 'playing') speakCurrent();
        return;
      }
      fail(ERROR_MESSAGES[code] || '朗读中断了，请再点一次播放');
    };
    try {
      synth.speak(u);
    } catch {
      utterance = null;
      fail('朗读启动失败');
    }
  }

  function start(nextSegments, startOptions = {}) {
    const list = Array.isArray(nextSegments) ? nextSegments.filter((s) => s && s.text) : [];
    if (!list.length) return false;
    if (Number(startOptions.rate) > 0) rate = Number(startOptions.rate);
    if (typeof startOptions.voiceURI === 'string') {
      voiceURI = startOptions.voiceURI;
    }
    forceAutoVoice = false;

    const wasActive = state !== 'idle';
    if (wasActive) resetSpeech();

    segments = list;
    paraMap = new Map();
    for (const seg of segments) {
      if (!paraMap.has(seg.paragraph)) paraMap.set(seg.paragraph, paraMap.size);
    }
    const wantParagraph = Number.isFinite(Number(startOptions.paragraph)) ? Number(startOptions.paragraph) : 0;
    let idx = segments.findIndex((s) => s.paragraph >= wantParagraph);
    if (idx < 0) idx = 0;
    index = idx;
    state = 'playing';
    emit();

    if (wasActive) {
      // cancel() 后略等一拍再播，避免部分浏览器 cancel + speak 竞态
      timer = setTimeout(function () {
        timer = 0;
        if (state === 'playing') speakCurrent();
      }, 40);
    } else {
      speakCurrent();
    }
    return true;
  }

  function pause() {
    if (state !== 'playing') return;
    resetSpeech();
    state = 'paused';
    utterance = null;
    emit();
  }

  function resume() {
    if (state !== 'paused') return;
    state = 'playing';
    emit();
    speakCurrent();
  }

  function toggle() {
    if (state === 'playing') {
      pause();
      return true;
    }
    if (state === 'paused') {
      resume();
      return true;
    }
    return false;
  }

  function stop() {
    if (state === 'idle') return;
    resetSpeech();
    state = 'idle';
    segments = [];
    paraMap = new Map();
    index = -1;
    utterance = null;
    emit();
  }

  function jumpTo(target) {
    if (state === 'idle' || target < 0 || target >= segments.length) return false;
    index = target;
    if (state === 'playing') {
      resetSpeech();
      emit();
      timer = setTimeout(function () {
        timer = 0;
        if (state === 'playing') speakCurrent();
      }, 40);
    } else {
      emit();
    }
    return true;
  }

  function nextParagraph() {
    if (state === 'idle' || index < 0 || !segments[index]) return false;
    const curP = segments[index].paragraph;
    for (let i = index + 1; i < segments.length; i++) {
      if (segments[i].paragraph > curP) return jumpTo(i);
    }
    return false;
  }

  function prevParagraph() {
    if (state === 'idle' || index < 0 || !segments[index]) return false;
    const curP = segments[index].paragraph;
    let firstOfCur = index;
    while (firstOfCur > 0 && segments[firstOfCur - 1].paragraph === curP) firstOfCur -= 1;
    if (firstOfCur === 0) return jumpTo(0);
    const prevP = segments[firstOfCur - 1].paragraph;
    let target = firstOfCur - 1;
    while (target > 0 && segments[target - 1].paragraph === prevP) target -= 1;
    return jumpTo(target);
  }

  // 页面从后台回到前台时调用：有些移动浏览器会静默掐断语音，必要时从当前段重读。
  function recover() {
    if (state !== 'playing' || timer) return;
    let speaking = false;
    let pending = false;
    try {
      speaking = !!synth.speaking;
      pending = !!synth.pending;
    } catch { /* ignore */ }
    if (speaking || pending) return;
    speakCurrent();
  }

  return {
    supported: true,
    getInfo: info,
    getVoices: safeGetVoices,
    getRate: () => rate,
    setRate(next) {
      const n = Number(next);
      if (Number.isFinite(n) && n > 0) rate = n;
    },
    setVoice(next) {
      voiceURI = typeof next === 'string' ? next : '';
      forceAutoVoice = false;
    },
    start,
    pause,
    resume,
    toggle,
    stop,
    nextParagraph,
    prevParagraph,
    recover,
  };
}
