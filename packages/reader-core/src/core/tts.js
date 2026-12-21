// 朗读：Web Speech / 原生后台 TTS 控制器、朗读条 UI 状态、音色与语速
import { reactive, ref, computed, watch } from 'vue';
import { app, persist, findBook, findEdition, bookUnit, chapterUrl, updateSettings } from './app-state.js';
import { showToast } from './ui.js';
import {
  reader, readerUnit, readerTextMode, ttsParagraphs, currentParagraphFromScroll,
  onReadReadyFrame, onBodyChanged,
} from './reader.js';
import { parseChapterMarkdown } from '../../lib/markdown.js';
import {
  createSpeechController, buildSpeechSegments, listLocalMandarinVoices,
} from '../../lib/tts.js';
import { nativeTtsAvailable, createNativeSpeechController } from '../../lib/tts-native.js';
import { markRead, isRead, TTS_RATES } from '../../lib/state.js';
import { readHash } from '../../lib/router.js';

export const ttsInfo = reactive({
  state: 'idle',
  paragraph: -1,
  paragraphOrdinal: 0,
  paragraphTotal: 0,
  chapter: null,
  chapterIndex: -1,
});

export const ttsVoices = ref([]);
export const rateMenuOpen = ref(false);
export const ttsActive = computed(function () { return ttsInfo.state !== 'idle'; });

let ttsScrollParagraph = null;
let ttsWakeLock = null;
let nativeTtsPreparing = false;
let pendingTts = null; // 自动连播下一回：{ bookId, editionId, n }，等待 loadRead 接手续播
let replaceRouteFn = null;

export function setTtsReplaceRoute(fn) {
  replaceRouteFn = fn;
}

export function consumePendingTts(route) {
  if (!pendingTts) return null;
  const p = pendingTts;
  pendingTts = null;
  if (route && route.name === 'read' && p.bookId === route.bookId && p.editionId === route.editionId && p.n === route.n) {
    return p;
  }
  return null;
}

export function formatRate(rate) {
  return (Math.round(Number(rate) * 100) / 100) + '×';
}

const ttsOptions = {
  onChange: syncTtsUi,
  onFinish: handleTtsFinish,
  onError: handleTtsError,
  onVoices: handleVoicesChanged,
  onChapter: handleNativeTtsChapter,
  rate: app.state.settings.ttsRate,
  voiceURI: app.state.settings.ttsVoice,
};

// 原生 App（Capacitor）里用后台原生 TTS；网页 / PWA 仍用系统 Web Speech
export const tts = (nativeTtsAvailable() ? createNativeSpeechController(ttsOptions) : null) || createSpeechController(ttsOptions);

ttsInfo.state = 'idle';

watch(function () { return app.state.settings.ttsRate; }, function (v) { tts.setRate(v); });
watch(function () { return app.state.settings.ttsVoice; }, function (v) { tts.setVoice(v); });

function syncFromController() {
  const info = tts.getInfo();
  if (info) Object.assign(ttsInfo, info);
  ttsVoices.value = tts.getVoices() || [];
}
syncFromController();

// ---------- 屏幕常亮（Wake Lock） ----------

function acquireTtsWakeLock() {
  if (tts.isNative || ttsWakeLock) return;
  if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
  if (!window.isSecureContext || document.visibilityState !== 'visible') return;
  try {
    navigator.wakeLock.request('screen').then(function (sentinel) {
      if (!tts.supported || tts.getInfo().state !== 'playing') {
        try { sentinel.release(); } catch (err) { /* ignore */ }
        return;
      }
      ttsWakeLock = sentinel;
      sentinel.addEventListener('release', function () {
        if (ttsWakeLock === sentinel) ttsWakeLock = null;
      });
    }).catch(function () {});
  } catch (err) { /* ignore */ }
}

function releaseTtsWakeLock() {
  if (!ttsWakeLock) return;
  const sentinel = ttsWakeLock;
  ttsWakeLock = null;
  try { sentinel.release(); } catch (err) { /* ignore */ }
}

export function acquireWakeLock() {
  acquireTtsWakeLock();
}

export function releaseWakeLock() {
  releaseTtsWakeLock();
}

// ---------- 音色列表 ----------

export function handleVoicesChanged() {
  ttsVoices.value = tts.getVoices() || [];
  const cur = app.state.settings.ttsVoice;
  if (cur) {
    const list = listLocalMandarinVoices(ttsVoices.value);
    if (list.length && !list.some(function (v) { return v.voiceURI === cur; })) {
      // 选中的音色已不可用（如在线音色、旧版离线音色包），回到自动选择
      updateSettings({ ttsVoice: '' });
      tts.setVoice('');
    }
  }
}

export function initVoices() {
  if (!tts.supported) return;
  const update = function () { handleVoicesChanged(); };
  try {
    if (typeof speechSynthesis !== 'undefined' && typeof speechSynthesis.addEventListener === 'function') {
      speechSynthesis.addEventListener('voiceschanged', update);
    } else if (typeof speechSynthesis !== 'undefined') {
      speechSynthesis.onvoiceschanged = update;
    }
  } catch (err) {
    console.warn('监听系统音色失败：', err);
  }
  handleVoicesChanged();
}

export function refreshVoicesForSettings() {
  if (tts.isNative && typeof tts.refreshVoices === 'function') {
    tts.refreshVoices().then(function () { handleVoicesChanged(); }).catch(function () {});
  } else {
    handleVoicesChanged();
  }
}

export function previewCurrentVoice() {
  const cur = app.state.settings.ttsVoice || '';
  if (tts.getInfo().state !== 'idle') { showToast('正在朗读中，先停止再试听'); return; }
  if (!tts.supported || !tts.isNative) {
    if (typeof speechSynthesis === 'undefined') { showToast('这个浏览器不支持朗读'); return; }
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance('床前明月光，疑是地上霜。举头望明月，低头思故乡。');
      u.lang = 'zh-CN';
      const list = speechSynthesis.getVoices();
      const v = cur ? list.find(function (x) { return x.voiceURI === cur; }) : null;
      if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch (err) {
      showToast('试听失败');
    }
    return;
  }
  const cap = window.Capacitor;
  const plugin = cap && cap.Plugins && cap.Plugins.NativeTts;
  if (plugin && typeof plugin.previewVoice === 'function') {
    try {
      const ret = plugin.previewVoice({ voiceURI: cur });
      if (ret && typeof ret.catch === 'function') ret.catch(function (err) { showToast((err && err.message) || '试听失败'); });
    } catch (err) {
      showToast('试听失败');
    }
  }
}

// ---------- 朗读控制 ----------

function maybeScrollToParagraph(el, p) {
  if (!el || ttsScrollParagraph === p) return;
  ttsScrollParagraph = p;
  const rect = el.getBoundingClientRect();
  const topSafe = 72;
  const bottomSafe = window.innerHeight - (document.body.classList.contains('has-tts') ? 160 : 90);
  if (rect.top < topSafe || rect.bottom > bottomSafe) {
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }
}

// 朗读状态变化：同步响应式 UI 状态，同时维护正文当前段高亮与滚动跟随
export function syncTtsUi(info) {
  if (!info) return;
  if (info.state !== 'playing') releaseTtsWakeLock();
  const active = info && info.state !== 'idle';
  Object.assign(ttsInfo, {
    state: info.state,
    paragraph: Number.isFinite(Number(info.paragraph)) ? Number(info.paragraph) : -1,
    paragraphOrdinal: Number(info.paragraphOrdinal) || 0,
    paragraphTotal: Number(info.paragraphTotal) || 0,
    chapter: info.chapter || null,
    chapterIndex: Number.isFinite(Number(info.chapterIndex)) ? Number(info.chapterIndex) : -1,
  });
  if (!active) rateMenuOpen.value = false;

  const current = active && reader.ctx ? document.querySelector('.chapter-body [data-p="' + info.paragraph + '"]') : null;
  document.querySelectorAll('.chapter-body .is-reading').forEach(function (el) {
    if (el !== current) el.classList.remove('is-reading');
  });
  if (!active) {
    ttsScrollParagraph = null;
    return;
  }
  if (current) {
    current.classList.add('is-reading');
    maybeScrollToParagraph(current, info.paragraph);
  }
}

export function setRateMenu(open) {
  rateMenuOpen.value = !!open;
}

export function selectTtsRate(value) {
  const next = Number(value);
  if (!TTS_RATES.includes(next)) return;
  updateSettings({ ttsRate: next });
  tts.setRate(next);
  setRateMenu(false);
}

function handleTtsError(message) {
  if (message) showToast(message);
}

function handleTtsFinish() {
  if (tts.isNative) {
    showToast('全书朗读完毕');
    return;
  }
  if (!reader.ctx) return;
  const bookId = reader.ctx.bookId;
  const editionId = reader.ctx.editionId;
  const n = reader.ctx.n;
  if (!isRead(app.state, bookId, editionId, n)) {
    markRead(app.state, bookId, editionId, n);
    persist();
    reader.ctx.marked = true;
  }
  const book = findBook(bookId);
  const edition = book ? findEdition(book, editionId) : null;
  const idx = edition ? edition.chapters.findIndex(function (c) { return c.n === n; }) : -1;
  const next = idx >= 0 ? edition.chapters[idx + 1] : null;
  if (next) {
    const unit = bookUnit(book);
    pendingTts = { bookId: bookId, editionId: editionId, n: next.n };
    showToast('本' + unit + '读完 · 自动连播下一' + unit);
    // 自动连播换章用 replace：避免返回手势需要一章一章往回退
    if (replaceRouteFn) replaceRouteFn(readHash(bookId, editionId, next.n));
  } else {
    showToast('全书朗读完毕');
  }
}

// 原生朗读播到下一章时，把页面切到正在读的那一章；不打断原生播放
function handleNativeTtsChapter(chapter) {
  if (!chapter || !tts.isNative) return;
  if (document.body.dataset.view !== 'read' || !reader.ctx) return;
  if (chapter.bookId === reader.ctx.bookId && chapter.editionId === reader.ctx.editionId && chapter.n === reader.ctx.n) return;
  const book = findBook(chapter.bookId);
  const edition = book ? findEdition(book, chapter.editionId) : null;
  if (!book || !edition || !edition.chapters.some(function (c) { return c.n === chapter.n; })) return;
  if (replaceRouteFn) replaceRouteFn(readHash(chapter.bookId, chapter.editionId, chapter.n));
}

async function fetchTtsParagraphs(chapter, mode) {
  const res = await fetch(chapterUrl(chapter));
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const orig = parseChapterMarkdown(await res.text()).paragraphs;
  if (mode !== 'original' && chapter.plainFile) {
    try {
      const plainRes = await fetch(new URL(chapter.plainFile, document.baseURI).href);
      if (plainRes.ok) {
        const plain = parseChapterMarkdown(await plainRes.text()).paragraphs;
        if (plain.length === orig.length) return plain;
      }
    } catch (err) { /* 没有白话就用原文 */ }
  }
  return orig;
}

// 原生朗读会跨章连播（息屏时 JS 被挂起，因此把后续章节的分段文本一次性交给原生队列）
async function buildNativeTtsQueue(ctx, startParagraph) {
  const book = findBook(ctx.bookId);
  const edition = book ? findEdition(book, ctx.editionId) : null;
  if (!book || !edition) return [];
  const firstIdx = edition.chapters.findIndex(function (c) { return c.n === ctx.n; });
  if (firstIdx < 0) return [];
  const chapters = edition.chapters.slice(firstIdx);
  const mode = readerTextMode();
  const out = new Array(chapters.length);
  let next = 0;
  async function worker() {
    while (next < chapters.length) {
      const i = next++;
      const ch = chapters[i];
      const paras = await fetchTtsParagraphs(ch, mode);
      let segs = buildSpeechSegments(paras);
      if (i === 0) segs = segs.filter(function (s) { return s.paragraph >= startParagraph; });
      out[i] = {
        bookId: book.id,
        editionId: edition.id,
        n: ch.n,
        title: ch.label + ' ' + ch.name,
        segments: segs.map(function (s) { return [s.paragraph, s.text]; }),
      };
    }
  }
  const workerCount = Math.min(6, chapters.length);
  const workers = [];
  for (let i = 0; i < workerCount; i++) workers.push(worker());
  await Promise.all(workers);
  return out.filter(function (c) { return c.segments && c.segments.length; });
}

async function startNativeTts(paragraph) {
  if (nativeTtsPreparing) return;
  const ctx = reader.ctx;
  if (!ctx) return;
  const p = paragraph == null ? currentParagraphFromScroll() : paragraph;
  ttsScrollParagraph = null;
  nativeTtsPreparing = true;
  let queue;
  try {
    queue = await buildNativeTtsQueue(ctx, p);
  } catch (err) {
    console.warn('构建朗读队列失败：', err);
    showToast('朗读加载失败，请重试');
    return;
  } finally {
    nativeTtsPreparing = false;
  }
  if (!queue.length) {
    showToast('这一' + readerUnit() + '没有可朗读的正文');
    return;
  }
  if (!reader.ctx || reader.ctx.bookId !== ctx.bookId || reader.ctx.editionId !== ctx.editionId || reader.ctx.n !== ctx.n) return;
  tts.startQueue(queue, { rate: app.state.settings.ttsRate, voiceURI: app.state.settings.ttsVoice }).catch(function () {});
}

export function startTts(paragraph) {
  if (!reader.ctx) return;
  if (!tts.supported) {
    showToast('这个浏览器不支持朗读，换 Safari 或 Chrome 试试');
    return;
  }
  if (tts.isNative) {
    startNativeTts(paragraph);
    return;
  }
  const segments = buildSpeechSegments(ttsParagraphs());
  if (!segments.length) {
    showToast('这一' + readerUnit() + '没有可朗读的正文');
    return;
  }
  const p = paragraph == null ? currentParagraphFromScroll() : paragraph;
  ttsScrollParagraph = null;
  const ok = tts.start(segments, {
    paragraph: p,
    rate: app.state.settings.ttsRate,
    voiceURI: app.state.settings.ttsVoice,
  });
  if (!ok) showToast('朗读启动失败');
  else acquireTtsWakeLock();
}

export function toggleTts() {
  if (!tts.supported) {
    showToast('这个浏览器不支持朗读，换 Safari 或 Chrome 试试');
    return;
  }
  if (tts.getInfo().state === 'idle') {
    startTts();
  } else {
    tts.toggle();
    if (tts.getInfo().state === 'playing') acquireTtsWakeLock();
  }
}

export function ttsPrevParagraph() {
  tts.prevParagraph();
}

export function ttsNextParagraph() {
  if (!tts.nextParagraph()) showToast('已是本' + readerUnit() + '最后一段');
}

export function stopTts() {
  tts.stop();
}

// 离开阅读页时清掉正文朗读高亮 / 滚动跟随状态
export function resetTtsView() {
  document.body.classList.remove('has-tts');
  document.querySelectorAll('.chapter-body .is-reading').forEach(function (el) { el.classList.remove('is-reading'); });
  ttsScrollParagraph = null;
  rateMenuOpen.value = false;
}

// 阅读页就绪后：原生跨章续播只对齐视图；Web Speech 自动连播下一回则从头续播
onReadReadyFrame(function (opts) {
  if (opts.nativeResume) {
    const nativeInfo = tts.getInfo();
    syncTtsUi(nativeInfo);
    if (nativeInfo.state !== 'idle' && Number.isInteger(nativeInfo.paragraph) && nativeInfo.paragraph >= 0) {
      const cur = document.querySelector('.chapter-body [data-p="' + nativeInfo.paragraph + '"]');
      if (cur) {
        cur.scrollIntoView({ block: 'center', behavior: 'auto' });
        ttsScrollParagraph = nativeInfo.paragraph;
      }
    }
  } else if (opts.resumeTts) {
    startTts(0);
  }
});

// 正文因文字版本 / 划线变化重绘后，把当前朗读段高亮补回来
onBodyChanged(function () {
  ttsScrollParagraph = null;
  if (tts.getInfo().state !== 'idle') syncTtsUi(tts.getInfo());
});
