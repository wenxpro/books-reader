// tts-native.js — iOS / Android 原生朗读插件（Capacitor NativeTts）的 JS 适配层
//
// 网页环境不加载原生插件时，这里返回 null，由 tts.js 的 Web Speech 控制器兜底。
// 原生端负责真正的后台播放队列（息屏后 WebView 的 JS 可能被挂起），这里只做：
//   - 接收原生 state / finish / error 事件，转换成 app.js 认识的 info 对象；
//   - 把「整条后续章节目录 + 分段文本」一次性交给原生 start；
//   - 暂停 / 继续 / 停止 / 上一段 / 下一段 / 语速 / 音色 转发。

export const NATIVE_TTS_PLUGIN = 'NativeTts';

export function nativeTtsAvailable(env) {
  const win = env || (typeof globalThis !== 'undefined' ? globalThis : null);
  if (!win) return false;
  const cap = win.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return false;
  if (typeof cap.isPluginAvailable === 'function' && !cap.isPluginAvailable(NATIVE_TTS_PLUGIN)) {
    // 有些 Capacitor 版本里自定义插件未出现在 PluginHeaders 时，仍以 Plugins 是否存在为准
    if (!(cap.Plugins && cap.Plugins[NATIVE_TTS_PLUGIN])) return false;
  }
  return !!(getPlugin(win));
}

function getPlugin(win) {
  const cap = win.Capacitor;
  if (!cap) return null;
  if (cap.Plugins && cap.Plugins[NATIVE_TTS_PLUGIN]) return cap.Plugins[NATIVE_TTS_PLUGIN];
  if (typeof cap.registerPlugin === 'function') {
    try {
      return cap.registerPlugin(NATIVE_TTS_PLUGIN);
    } catch (err) {
      return null;
    }
  }
  return null;
}

const IDLE_INFO = Object.freeze({
  state: 'idle', paragraph: -1, paragraphOrdinal: 0, paragraphTotal: 0,
  chapter: null, chapterIndex: -1,
});

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeInfo(data) {
  const src = data && typeof data === 'object' ? data : {};
  const state = src.state === 'playing' || src.state === 'paused' ? src.state : 'idle';
  const ch = src.chapter && typeof src.chapter === 'object' && src.chapter.n != null ? {
    bookId: String(src.chapter.bookId || ''),
    editionId: String(src.chapter.editionId || ''),
    n: Number(src.chapter.n),
    title: String(src.chapter.title || ''),
  } : null;
  return {
    state: state,
    paragraph: num(src.paragraph, -1),
    paragraphOrdinal: num(src.paragraphOrdinal, 0),
    paragraphTotal: num(src.paragraphTotal, 0),
    chapter: ch,
    chapterIndex: num(src.chapterIndex, -1),
  };
}

export function createNativeSpeechController(options = {}) {
  const win = options.win || (typeof globalThis !== 'undefined' ? globalThis : null);
  const plugin = options.plugin || (win ? getPlugin(win) : null);
  if (!plugin) return null;

  const onChange = typeof options.onChange === 'function' ? options.onChange : function () {};
  const onFinish = typeof options.onFinish === 'function' ? options.onFinish : function () {};
  const onError = typeof options.onError === 'function' ? options.onError : function () {};
  const onChapter = typeof options.onChapter === 'function' ? options.onChapter : function () {};
  const onVoices = typeof options.onVoices === 'function' ? options.onVoices : function () {};

  let info = Object.assign({}, IDLE_INFO);
  let rate = Number(options.rate) > 0 ? Number(options.rate) : 1;
  let voiceURI = typeof options.voiceURI === 'string' ? options.voiceURI : '';
  let voices = [];
  let lastChapterKey = '';
  const handles = [];

  function chapterKey(ch) {
    return ch ? ch.bookId + '|' + ch.editionId + '|' + ch.n : '';
  }

  function applyState(data) {
    const next = normalizeInfo(data);
    info = next;
    onChange(info);
    const key = chapterKey(info.chapter);
    if (info.chapter && key && key !== lastChapterKey) {
      lastChapterKey = key;
      onChapter(info.chapter);
    }
    if (info.state === 'idle') lastChapterKey = '';
    return info;
  }

  function on(event, fn) {
    try {
      const ret = plugin.addListener(event, fn);
      if (ret && typeof ret.then === 'function') {
        ret.then(function (h) { if (h) handles.push(h); }).catch(function () {});
      } else if (ret && typeof ret.remove === 'function') {
        handles.push(ret);
      }
    } catch (err) { /* ignore */ }
  }

  on('state', function (data) { applyState(data); });
  on('finish', function () {
    info = Object.assign({}, IDLE_INFO);
    lastChapterKey = '';
    onChange(info);
    onFinish();
  });
  on('error', function (data) {
    const msg = data && data.message ? String(data.message) : '';
    onError(msg);
  });

  function call(method, data) {
    try {
      if (typeof plugin[method] !== 'function') return Promise.resolve();
      const res = plugin[method](data || {});
      return res && typeof res.then === 'function' ? res : Promise.resolve(res);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function refreshVoices() {
    return call('getVoices').then(function (res) {
      const list = Array.isArray(res) ? res : (res && Array.isArray(res.voices) ? res.voices : []);
      voices = list;
      onVoices();
      return list;
    }).catch(function () { return voices; });
  }

  // 预取音色与状态（音色用于设置面板里的下拉选择）
  refreshVoices();
  call('getState').then(function (res) {
    if (res && res.state && res.state !== 'idle') applyState(res);
  }).catch(function () {});

  return {
    isNative: true,
    supported: true,
    getInfo: function () { return Object.assign({}, info); },
    getVoices: function () { return voices.slice(); },
    refreshVoices: refreshVoices,
    getRate: function () { return rate; },
    setRate: function (next) {
      const n = Number(next);
      if (!Number.isFinite(n) || n <= 0) return;
      rate = n;
      call('setRate', { rate: n }).catch(function () {});
    },
    setVoice: function (next) {
      voiceURI = typeof next === 'string' ? next : '';
      call('setVoice', { voiceURI: voiceURI }).catch(function () {});
    },
    startQueue: function (chapters, startOptions = {}) {
      if (!Array.isArray(chapters) || !chapters.length) return Promise.resolve(false);
      if (Number(startOptions.rate) > 0) rate = Number(startOptions.rate);
      if (typeof startOptions.voiceURI === 'string') voiceURI = startOptions.voiceURI;
      lastChapterKey = chapterKey(chapters[0] ? {
        bookId: chapters[0].bookId, editionId: chapters[0].editionId, n: chapters[0].n,
      } : null);
      const payload = JSON.stringify({ rate: rate, voiceURI: voiceURI, chapters: chapters });
      return call('start', { payload: payload }).then(function () { return true; }).catch(function (err) {
        lastChapterKey = '';
        onError('朗读启动失败');
        throw err;
      });
    },
    pause: function () {
      if (info.state === 'playing') call('pause').catch(function () {});
    },
    resume: function () {
      if (info.state === 'paused') call('resume').catch(function () {});
    },
    toggle: function () {
      if (info.state === 'playing') { call('pause').catch(function () {}); return true; }
      if (info.state === 'paused') { call('resume').catch(function () {}); return true; }
      return false;
    },
    stop: function () {
      if (info.state === 'idle') return;
      call('stop').catch(function () {});
    },
    nextParagraph: function () {
      if (info.state === 'idle') return false;
      call('nextParagraph').catch(function () {});
      return true;
    },
    prevParagraph: function () {
      if (info.state === 'idle') return false;
      call('prevParagraph').catch(function () {});
      return true;
    },
    recover: function () {
      call('getState').then(function (res) {
        if (res && res.state) applyState(res);
      }).catch(function () {});
    },
  };
}
