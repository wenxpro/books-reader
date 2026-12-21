// 手机阅读器 · 主程序（无依赖，原生 ES Modules）
import { parseRoute, shelfHash, bookHash, readHash, parentHashForRoute, routeLinkMode } from './lib/router.js';
import {
  loadState, saveState, getProgress, readCount, isRead, markRead, markUnread,
  recordPosition, getPosition, getLastLocation, progressKey,
  bookmarkKey, listBookmarks, addBookmark, removeBookmark, buildBackup, applyBackup,
  listAnnotations, findAnnotation, addAnnotation, setAnnotationNote, setAnnotationColor,
  removeAnnotationGroup, annotationsInGroup, HIGHLIGHT_COLORS, DEFAULT_HIGHLIGHT_COLOR, normalizeHighlightColor,
  DEFAULT_SETTINGS, FONT_SIZE_MIN, FONT_SIZE_MAX, LINE_HEIGHTS, TTS_RATES, TEXT_MODES,
} from './lib/state.js';
import { parseChapterMarkdown } from './lib/markdown.js';
import { searchContent, highlightSegments, parseSearchTerms } from './lib/search.js';
import { createSpeechController, buildSpeechSegments, listLocalMandarinVoices, stripSpeechAnnotations } from './lib/tts.js';
import { nativeTtsAvailable, createNativeSpeechController } from './lib/tts-native.js';
import { installHostBridge } from './lib/host-bridge.js';
import {
  highlightAllowed, selectionBarState, HIGHLIGHT_PLAIN_TOAST,
  HIGHLIGHT_COLOR_LABELS, HIGHLIGHT_LAST_COLOR_KEY, HIGHLIGHT_COLOR_NAME_MAX,
  readHighlightColorNames, writeHighlightColorNames, highlightColorLabel,
} from './lib/selection-bar.js';
import { createSelectionMenuController } from './lib/selection-menu.js';
import {
  groupAnnotationsForList, annotationColorCounts, filterAnnotationGroups, formatAnnotationParagraphs,
} from './lib/annotation-list.js';

const appEl = document.getElementById('app');
const sheetRoot = document.getElementById('sheet-root');
const popoverEl = document.getElementById('popover-root');
const toastEl = document.getElementById('toast');

const app = {
  manifest: null,
  state: loadState(),
  error: null,
  relations: [],
  relationById: new Map(),
  relationIndex: new Map(),
  searchIndex: null,
  searchLoading: false,
  searchError: '',
};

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
const tts = (nativeTtsAvailable() ? createNativeSpeechController(ttsOptions) : null) || createSpeechController(ttsOptions);
// iPad App：系统选区菜单里增加「划线 / 写笔记」；其它环境 / 安装失败时用底部选区工具条兜底
const selectionMenu = createSelectionMenuController();

const CHAPTER_CACHE = 'books-zh-chapters-v2';
const READER_BUILD = '2026.12.22f';
const REL_KIND_LABELS = {
  theme: '主题', character: '人物', plot: '情节', commentary: '解读',
  allusion: '典故', textual: '版本', reading: '读法',
};

let readerCtx = null;      // 当前阅读中的 { bookId, editionId, n, marked, paragraphs }
let sheetKind = null;
let lastFocus = null;
let scrollTimer = 0;
let toastTimer = 0;
let relationPopoverOpen = false;
let relationPopoverCtl = null;
let renderSeq = 0;
let deferredInstall = null;
let pendingTts = null;     // 自动连播下一回：{ bookId, editionId, n }，等待 renderRead 接手续播
let ttsScrollParagraph = null;
let ttsWakeLock = null;
let nativeTtsPreparing = false;
let rateMenuOpen = false;
let lastViewportWidth = window.innerWidth;
let searchDebounce = 0;
let searchQuery = '';
let pendingSelection = null;
let noteEditorState = null;
// 原文 / 对照选区 → 划线 / 写笔记：原生 App 走系统菜单（保留拷贝 / 查询），
// 其它环境（Web / PWA / Android，或原生入口不可用）显示底部选区操作条。
let nativeMenuReady = selectionMenu.isNative;
let lastValidSelection = null;
let lastValidSelectionAt = 0;
let pendingSelectionClearTimer = 0;
let selectionBarEl = null;
let selectionBarGuardUntil = 0; // 点选区工具条按钮的宽限期：系统收起选区时不清掉待保存选区
let lastHighlightColor = readLastHighlightColor(); // 原生菜单「划线」与写笔记使用的默认色（记住上次用色）
let highlightColorNames = readHighlightColorNames(); // 5 色分类名称（用户可改，存 books-zh:highlight-color-names）
let annotationFilter = 'all'; // 笔记与划线列表的颜色筛选（'all' 或 5 色 id）
let annotationScope = 'book'; // 笔记与划线列表范围：'book' 当前书 / 'all' 全部书籍（书架入口）
let lastRenderedHash = ''; // 上一个渲染的 hash（用于外部 hashchange 时补全历史状态）
// 屏幕顶部正在读的位置：段落下标 + 在该段内的相对位置；换文字版本、横竖屏切换时用它重新定位
let viewAnchor = { p: 0, fraction: 0 };
const VIEW_TOP_SAFE = 72;

// ---------- 小工具 ----------

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

const ICONS = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.5 5 8 12l6.5 7"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>',
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11m0 0 4-4m-4 4-4-4M5 20h14"/></svg>',
  bookmark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 4.5h11a1 1 0 0 1 1 1v14l-6.5-4.2-6.5 4.2v-14a1 1 0 0 1 1-1z"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="6.4"/><path d="m16 16 4.6 4.6"/></svg>',
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 19.5h4L19 9a2.12 2.12 0 0 0-3-3L5.5 16.5l-1 3z"/><path d="m14.5 7.5 3 3"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 19.5h4L19 9a2.12 2.12 0 0 0-3-3L5.5 16.5l-1 3z"/><path d="m14.5 7.5 3 3"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="10.5" height="10.5" rx="2.2"/><path d="M5.5 15V6.5a2 2 0 0 1 2-2H16"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 7h14"/><path d="M10 11v6M14 11v6"/><path d="m7 7 1 11.4a1.2 1.2 0 0 0 1.2 1.1h5.6a1.2 1.2 0 0 0 1.2-1.1L17 7"/><path d="M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7"/></svg>',
  headphones: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 14v-2a7.5 7.5 0 0 1 15 0v2"/><rect x="3.2" y="13.2" width="4.2" height="7" rx="1.6"/><rect x="16.6" y="13.2" width="4.2" height="7" rx="1.6"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.2v13.6a.6.6 0 0 0 .9.5l11-6.8a.6.6 0 0 0 0-1l-11-6.8a.6.6 0 0 0-.9.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.9" y="5" width="3.6" height="14" rx="1.2"/></svg>',
  prev: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5.5" width="2.2" height="13" rx="1"/><path d="M19 6.1v11.8a.6.6 0 0 1-.9.5l-8.7-5.9a.6.6 0 0 1 0-1l8.7-5.9a.6.6 0 0 1 .9.5z"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="16.8" y="5.5" width="2.2" height="13" rx="1"/><path d="M5 6.1v11.8a.6.6 0 0 0 .9.5l8.7-5.9a.6.6 0 0 0 0-1L5.9 5.6a.6.6 0 0 0-.9.5z"/></svg>',
};

function icon(name) {
  return '<span class="ico">' + ICONS[name] + '</span>';
}

let toastAction = null;

function showToast(msg, action, duration) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastAction = typeof action === 'function' ? action : null;
  toastEl.classList.toggle('is-action', !!toastAction);
  toastEl.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () {
    toastEl.classList.remove('is-show', 'is-action');
    toastAction = null;
  }, duration || 2200);
}

function findBook(id) {
  if (!app.manifest) return null;
  return app.manifest.books.find(function (b) { return b.id === id; }) || null;
}

function findEdition(book, id) {
  if (!book) return null;
  return book.editions.find(function (e) { return e.id === id; }) || null;
}

const BOOK_TYPE_LABELS = { commentary: '解读', reference: '资料' };

function bookUnit(book) {
  return (book && typeof book.unit === 'string' && book.unit.trim()) ? book.unit.trim() : '章';
}

function readerUnit() {
  const book = readerCtx ? findBook(readerCtx.bookId) : null;
  return bookUnit(book);
}

function recommendedEdition(book) {
  return book.editions.find(function (e) { return e.recommended; }) || book.editions[0];
}

function chapterUrl(chapter) {
  return new URL(chapter.file, document.baseURI).href;
}

function lastEditionForBook(book) {
  const last = getLastLocation(app.state);
  if (last && last.bookId === book.id) {
    const e = findEdition(book, last.editionId);
    if (e) return e;
  }
  return recommendedEdition(book);
}

// ---------- 设置 ----------

function applySettings() {
  const s = app.state.settings;
  const html = document.documentElement;
  html.dataset.theme = s.theme;
  html.dataset.iosTheme = s.theme === 'night' ? 'dark' : (s.theme === 'white' ? 'white' : 'light');
  html.dataset.font = s.fontFamily;
  html.style.setProperty('--reader-size', s.fontSize + 'px');
  html.style.setProperty('--reader-leading', String(s.lineHeight));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', s.theme === 'night' ? '#000000' : (s.theme === 'white' ? '#ffffff' : '#f2f2f7'));
  }
}

function updateSettings(patch) {
  app.state.settings = Object.assign({}, app.state.settings, patch);
  saveState(app.state);
  applySettings();
  tts.setRate(app.state.settings.ttsRate);
  tts.setVoice(app.state.settings.ttsVoice);
  refreshSettingsSheet();
  syncTtsUi(tts.getInfo());
}

function changeFontSize(delta) {
  const next = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, app.state.settings.fontSize + delta));
  if (next === app.state.settings.fontSize) return;
  updateSettings({ fontSize: next });
}

function refreshSettingsSheet() {
  if (sheetKind !== 'settings') return;
  const s = app.state.settings;
  const out = document.getElementById('font-value');
  if (out) out.textContent = String(s.fontSize);
  const map = [
    ['set-theme', s.theme],
    ['set-leading', String(s.lineHeight)],
    ['set-font', s.fontFamily],
    ['set-text-mode', effectiveTextMode(readerCtx ? readerCtx.plainParagraphs : null)],
    ['set-tts-rate', String(s.ttsRate)],
  ];
  map.forEach(function (pair) {
    sheetRoot.querySelectorAll('[data-action="' + pair[0] + '"]').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-value') === pair[1] ? 'true' : 'false');
    });
  });
  const voiceSel = document.getElementById('tts-voice');
  if (voiceSel) {
    voiceSel.value = s.ttsVoice;
    if (voiceSel.selectedIndex < 0) voiceSel.selectedIndex = 0;
  }
}

// 只保留能离线使用的本地普通话音色（大陆 zh-CN 优先；在线音色、台湾/香港口音等其它音色不进列表）
function localChineseVoices() {
  return listLocalMandarinVoices(tts.getVoices());
}

function voiceOptionsHtml() {
  const voices = localChineseVoices();
  const cur = app.state.settings.ttsVoice;
  let html = '<option value="">自动选择</option>';
  for (const v of voices) {
    const label = v.name || v.voiceURI || '未命名音色';
    html += '<option value="' + esc(v.voiceURI) + '"' + (v.voiceURI === cur ? ' selected' : '') + '>' + esc(label) + '</option>';
  }
  return html;
}

function refreshVoiceSelect() {
  if (sheetKind !== 'settings') return;
  const sel = document.getElementById('tts-voice');
  if (!sel) return;
  sel.innerHTML = voiceOptionsHtml();
  sel.value = app.state.settings.ttsVoice;
  if (sel.selectedIndex < 0) {
    if (app.state.settings.ttsVoice) {
      // 选中的音色已不可用（如在线音色、旧版离线音色包），回到自动选择
      app.state.settings.ttsVoice = '';
      saveState(app.state);
      tts.setVoice('');
      sel.value = '';
    }
    if (sel.selectedIndex < 0) sel.selectedIndex = 0;
  }
}

function previewCurrentVoice() {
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

function initVoices() {
  if (!tts.supported) return;
  const update = function () { refreshVoiceSelect(); };
  try {
    if (typeof speechSynthesis.addEventListener === 'function') {
      speechSynthesis.addEventListener('voiceschanged', update);
    } else {
      speechSynthesis.onvoiceschanged = update;
    }
  } catch (err) {
    console.warn('监听系统音色失败：', err);
  }
}

// ---------- 书架 ----------

function continueCardHtml() {
  const last = getLastLocation(app.state);
  if (!last) return '';
  const book = findBook(last.bookId);
  const edition = book ? findEdition(book, last.editionId) : null;
  if (!book || !edition) return '';
  const chapter = edition.chapters.find(function (c) { return c.n === last.chapter; });
  if (!chapter) return '';
  const rc = readCount(app.state, book.id, edition.id);
  const unit = bookUnit(book);

  return '<section class="continue-wrap" aria-label="继续阅读">' +
    '<a class="continue-card" href="' + readHash(book.id, edition.id, chapter.n) + '">' +
      '<span class="continue-eyebrow">继续阅读</span>' +
      '<span class="continue-book">' + esc(book.title) + '<span class="continue-edition">' + esc(edition.name) + '</span></span>' +
      '<span class="continue-chapter">' + esc(chapter.label) + '　' + esc(chapter.name) + '</span>' +
      '<span class="continue-foot"><span>已读 ' + rc + ' / ' + edition.chapterCount + ' ' + esc(unit) + '</span><span class="continue-arrow" aria-hidden="true">→</span></span>' +
    '</a>' +
  '</section>';
}

function bookCardHtml(book) {
  const ed = lastEditionForBook(book);
  const rc = readCount(app.state, book.id, ed.id);
  const pct = ed.chapterCount ? Math.round((rc / ed.chapterCount) * 100) : 0;
  const unit = bookUnit(book);
  const typeLabel = BOOK_TYPE_LABELS[book.type];
  const typeChip = typeLabel ? '<span class="chip">' + esc(typeLabel) + '</span>' : '';
  const chips = typeChip + book.editions.map(function (e) {
    return '<span class="chip">' + esc(e.name) + '</span>';
  }).join('');

  return '<a class="book-card" href="' + bookHash(book.id) + '">' +
    '<div class="book-cover" aria-hidden="true">' +
      '<span class="book-cover-era">' + esc(book.era) + '</span>' +
      '<span class="book-cover-title">' + esc(book.title) + '</span>' +
      '<span class="book-cover-seal">书</span>' +
    '</div>' +
    '<div class="book-card-body">' +
      '<h3 class="book-card-title">' + esc(book.title) + '</h3>' +
      '<p class="book-card-author">' + esc(book.author) + ' · ' + esc(book.era) + '</p>' +
      '<p class="book-card-blurb">' + esc(book.blurb) + '</p>' +
      '<div class="book-chips">' + chips + '</div>' +
      '<div class="book-progress">' +
        '<div class="bar" aria-hidden="true"><i style="width:' + pct + '%"></i></div>' +
        '<span>' + (rc > 0 ? '已读 ' + rc + ' / ' + ed.chapterCount + ' ' + esc(unit) : '未开始') + '</span>' +
      '</div>' +
    '</div>' +
  '</a>';
}

function shelfView() {
  const books = app.manifest.books;
  const cards = books.map(bookCardHtml).join('');
  const install = deferredInstall
    ? '<button type="button" class="install-btn" data-action="install">安装到主屏幕</button>'
    : '';
  return '<div class="view view--shelf">' +
    '<header class="shelf-head shell">' +
      '<div class="brand"><span class="brand-seal" aria-hidden="true">书</span><span>books-zh</span></div>' +
      '<div class="shelf-head-actions">' +
        '<span class="shelf-head-note">随身书房</span>' +
        '<button type="button" class="icon-btn shelf-search-btn" data-action="search" aria-label="搜索全书" title="搜索全书">' + icon('search') + '</button>' +
        '<button type="button" class="icon-btn shelf-notes-btn" data-action="open-all-annotations" aria-label="笔记与划线" title="笔记与划线" aria-haspopup="dialog">' + icon('note') + '</button>' +
        '<button type="button" class="icon-btn shelf-backup-btn" data-action="backup" aria-label="备份与恢复" title="备份与恢复">' + icon('download') + '</button>' +
      '</div>' +
    '</header>' +
    '<main id="main" class="shell" tabindex="-1">' +
      '<section class="hero">' +
        '<p class="hero-kicker">books-zh · 书房</p>' +
        '<h1>把书装进口袋。</h1>' +
        '<p class="hero-sub">来自仓库的公版书，按章回排版，手机直接读。</p>' +
      '</section>' +
      continueCardHtml() +
      '<section class="shelf-list" aria-labelledby="shelf-heading">' +
        '<div class="section-head"><h2 id="shelf-heading">书架</h2><span class="section-count">' + books.length + ' 本</span></div>' +
        '<div class="book-grid">' + cards + '</div>' +
      '</section>' +
      install +
      '<footer class="site-foot"><p>公版原文 · 来自 books-zh 仓库 · 阅读器 ' + READER_BUILD + '</p><p><a href="../README.md">仓库说明</a> · <a href="https://gitee.com/wenxpro/books-zh" target="_blank" rel="noopener noreferrer">Gitee 仓库 ↗</a></p></footer>' +
    '</main>' +
  '</div>';
}

// ---------- 书页 / 目录 ----------

function tocGroupsHtml(book, edition, currentN) {
  return edition.groups.map(function (g) {
    const items = edition.chapters.filter(function (c) { return c.n >= g.from && c.n <= g.to; }).map(function (c) {
      const read = isRead(app.state, book.id, edition.id, c.n);
      const current = currentN === c.n;
      return '<li><a class="toc-row' + (read ? ' is-read' : '') + (current ? ' is-current' : '') + '" href="' + readHash(book.id, edition.id, c.n) + '"' + (current ? ' aria-current="true"' : '') + '>' +
        '<span class="toc-label">' + esc(c.label) + '</span>' +
        '<span class="toc-name">' + esc(c.name) + '</span>' +
        '<span class="toc-mark" aria-hidden="true">' + (read ? icon('check') : '') + '</span>' +
        (read ? '<span class="sr-only">已读</span>' : '') +
      '</a></li>';
    }).join('');
    return '<section class="toc-group" aria-label="' + esc(g.label) + '">' +
      '<h3 class="toc-group-title">' + esc(g.label) + '</h3>' +
      '<ol class="toc-list">' + items + '</ol>' +
    '</section>';
  }).join('');
}

function continueTarget(book, edition) {
  const last = getLastLocation(app.state);
  if (last && last.bookId === book.id && last.editionId === edition.id) {
    const c = edition.chapters.find(function (x) { return x.n === last.chapter; });
    if (c) return { chapter: c, label: '继续阅读 · ' + c.label, resumed: true };
  }
  const p = getProgress(app.state, book.id, edition.id);
  const next = edition.chapters.find(function (c) { return !p.read.includes(c.n); });
  if (p.read.length && next) return { chapter: next, label: '继续阅读 · ' + next.label, resumed: false };
  if (p.read.length && !next) return { chapter: edition.chapters[0], label: '从头再读 · ' + edition.chapters[0].label, resumed: false };
  return { chapter: edition.chapters[0], label: '开始阅读 · ' + edition.chapters[0].label, resumed: false };
}

function bookView(book, edition, explicitEdition) {
  const p = getProgress(app.state, book.id, edition.id);
  const rc = p.read.length;
  const target = continueTarget(book, edition);
  const last = getLastLocation(app.state);
  const currentN = last && last.bookId === book.id && last.editionId === edition.id ? last.chapter : null;
  const pct = edition.chapterCount ? Math.round((rc / edition.chapterCount) * 100) : 0;

  const tabs = book.editions.map(function (e) {
    const active = e.id === edition.id;
    return '<a class="edition-tab' + (active ? ' is-active' : '') + '" role="tab" aria-selected="' + (active ? 'true' : 'false') + '" href="' + bookHash(book.id, e.id) + '">' +
      esc(e.name) + (e.recommended ? '<span class="badge">推荐</span>' : '') +
    '</a>';
  }).join('');

  const unit = bookUnit(book);
  const capNative = window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform();
  const canOffline = typeof caches !== 'undefined' && window.isSecureContext && !capNative;
  const cached = !!(app.state.offline && app.state.offline[progressKey(book.id, edition.id)]);
  let offlineHtml = '';
  if (capNative) {
    offlineHtml = '';
  } else if (canOffline) {
    offlineHtml = '<div class="offline-box">' +
      '<div class="offline-copy"><strong>离线阅读</strong><p>' + (cached ? '整本已缓存，断网也能读。' : '把整本 ' + edition.chapterCount + ' ' + esc(unit) + '存到手机里，没网也能读。') + '</p></div>' +
      '<button type="button" class="ghost-btn' + (cached ? ' is-done' : '') + '" data-action="cache-book" data-book="' + esc(book.id) + '" data-edition="' + esc(edition.id) + '"' + (cached ? ' disabled' : '') + '>' +
        (cached ? '已缓存整本 ✓' : '缓存整本') + '</button>' +
    '</div>';
  } else {
    offlineHtml = '<p class="offline-hint">离线缓存 & 安装到主屏幕需要 HTTPS（或 localhost）访问。当前是普通 HTTP 访问，仍可在线阅读。</p>';
  }

  const eyebrowParts = [];
  if (book.era) eyebrowParts.push(book.era);
  if (BOOK_TYPE_LABELS[book.type]) eyebrowParts.push(BOOK_TYPE_LABELS[book.type]);
  eyebrowParts.push(edition.chapterCount + ' ' + unit);

  const bookLinks = Array.isArray(book.links) ? book.links.filter(function (l) { return l && l.label && l.href; }) : [];
  const linksHtml = bookLinks.length
    ? '<p class="book-links">' + bookLinks.map(function (l) {
        return '<a href="' + esc(l.href) + '">' + esc(l.label) + '</a>';
      }).join(' · ') + '</p>'
    : '';

  return '<div class="view view--book">' +
    '<header class="topbar">' +
      '<a class="icon-btn" href="' + shelfHash() + '" aria-label="返回书架">' + icon('back') + '</a>' +
      '<span class="topbar-title">' + esc(book.title) + '</span>' +
      '<span class="icon-btn icon-btn--ghost" aria-hidden="true"></span>' +
    '</header>' +
    '<main id="main" class="book-page shell" tabindex="-1">' +
      '<section class="book-hero">' +
        '<p class="eyebrow">' + esc(eyebrowParts.join(' · ')) + '</p>' +
        '<h1 class="book-hero-title">' + esc(book.title) + '</h1>' +
        (book.author ? '<p class="book-hero-author">' + esc(book.author) + '</p>' : '') +
        (book.blurb ? '<p class="book-hero-blurb">' + esc(book.blurb) + '</p>' : '') +
      '</section>' +
      '<div class="edition-switch" role="tablist" aria-label="选择版本">' + tabs + '</div>' +
      '<p class="edition-note">' + esc(edition.note) + '</p>' +
      '<a class="primary-cta" href="' + readHash(book.id, edition.id, target.chapter.n) + '">' +
        '<span>' + esc(target.label) + '</span>' + icon('chevron') +
      '</a>' +
      '<div class="book-stats">' +
        '<div><span class="stat-num">' + rc + ' / ' + edition.chapterCount + '</span><span class="stat-label">已读</span></div>' +
        '<div><span class="stat-num">' + (edition.totalChars / 10000).toFixed(1) + ' 万</span><span class="stat-label">字数</span></div>' +
        '<div><span class="stat-num">' + pct + '%</span><span class="stat-label">进度</span></div>' +
      '</div>' +
      '<div class="progress-line" aria-hidden="true"><i style="width:' + pct + '%"></i></div>' +
      offlineHtml +
      '<section class="toc" aria-labelledby="toc-heading">' +
        '<div class="section-head"><h2 id="toc-heading">目录</h2><span class="section-count">' + esc(edition.fullName) + '</span></div>' +
        '<div class="toc-groups">' + tocGroupsHtml(book, edition, currentN) + '</div>' +
      '</section>' +
      linksHtml +
    '</main>' +
  '</div>';
}

// ---------- 阅读器 ----------

function effectiveTextMode(plainParagraphs) {
  const mode = app.state.settings.textMode;
  if (!plainParagraphs || !plainParagraphs.length) return 'original';
  return TEXT_MODES.includes(mode) ? mode : 'original';
}

function modeBtn(value, label, active) {
  return '<button type="button" class="text-mode-btn" data-action="set-text-mode" data-value="' + value +
    '" aria-pressed="' + (active === value ? 'true' : 'false') + '">' + label + '</button>';
}

// ---------- 跨书关联（Relation）索引与渲染 ----------

function relationChapterKey(bookId, editionId, n) {
  return bookId + ':' + editionId + ':' + n;
}

function buildRelationIndex() {
  app.relationById = new Map();
  app.relationIndex = new Map();
  for (const rel of app.relations) {
    app.relationById.set(rel.id, rel);
    for (const side of ['source', 'target']) {
      const ep = rel[side];
      if (!ep) continue;
      const key = relationChapterKey(ep.bookId, ep.editionId, ep.chapter);
      if (!app.relationIndex.has(key)) app.relationIndex.set(key, []);
      app.relationIndex.get(key).push({
        relId: rel.id,
        side: side,
        paragraph: ep.paragraph,
        start: ep.start,
        end: ep.end,
        exact: ep.exact,
      });
    }
  }
}

function chapterRelations(bookId, editionId, n) {
  return app.relationIndex.get(relationChapterKey(bookId, editionId, n)) || [];
}

function endpointHasSpan(ep) {
  return Number.isInteger(ep.start) && Number.isInteger(ep.end) && ep.end > ep.start;
}

function endpointsAt(endpoints, paragraph) {
  return (endpoints || []).filter(function (ep) { return ep.paragraph === paragraph; });
}

function relChipHtml(eps) {
  if (!eps || !eps.length) return '';
  const ids = [];
  const sides = {};
  eps.forEach(function (ep) {
    if (ids.indexOf(ep.relId) < 0) ids.push(ep.relId);
    sides[ep.side] = true;
  });
  const label = Object.keys(sides).length > 1 ? '关联' : (sides.source ? '解读' : '原文');
  return '<button type="button" class="rel-chip" data-action="open-relations" data-rels="' +
    esc(ids.join(',')) + '">' + label + ' · ' + ids.length + '</button>';
}

function annotationsForChapter(bookId, editionId, n) {
  return listAnnotations(app.state, bookId, editionId).filter(function (a) { return a.chapter === n; });
}

function highlightMap(annotations) {
  const map = {};
  (annotations || []).forEach(function (a) {
    if (!map[a.paragraph]) map[a.paragraph] = [];
    map[a.paragraph].push(a);
  });
  return map;
}

// 把段落文本按关联锚点与用户划线的起止位置切成片段：
// - 命中关联锚点的片段包成可点击的 <mark class="xref">（优先响应关联气泡）；
// - 只命中用户划线的片段包成 <mark class="user-hl" data-hl="...">，点击打开/编辑笔记；
// - 其余转义为纯文本，换行变 <br>。
function decorateInnerHtml(text, eps, userHls) {
  const spans = (eps || []).filter(endpointHasSpan);
  const hls = (userHls || []).filter(function (h) {
    return Number.isInteger(h.start) && Number.isInteger(h.end) && h.start >= 0 && h.end > h.start && h.end <= text.length;
  });
  if (!spans.length && !hls.length) return esc(text).replace(/\n/g, '<br>');
  const points = [0, text.length];
  spans.forEach(function (ep) {
    points.push(Math.max(0, Math.min(text.length, ep.start)));
    points.push(Math.max(0, Math.min(text.length, ep.end)));
  });
  hls.forEach(function (h) {
    points.push(h.start);
    points.push(h.end);
  });
  const cuts = Array.from(new Set(points)).sort(function (a, b) { return a - b; });
  let html = '';
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    if (a >= b) continue;
    const segHtml = esc(text.slice(a, b)).replace(/\n/g, '<br>');
    const ids = [];
    spans.forEach(function (ep) {
      if (ep.start <= a && ep.end >= b && ids.indexOf(ep.relId) < 0) ids.push(ep.relId);
    });
    const activeHls = hls.filter(function (h) { return h.start <= a && h.end >= b; });
    if (ids.length) {
      html += '<mark class="xref' + (activeHls.length ? ' has-user-hl' : '') + '" role="button" tabindex="0" data-action="open-relations" data-rels="' +
        esc(ids.join(',')) + '">' + segHtml + '</mark>';
    } else if (activeHls.length) {
      const hl = activeHls[0];
      html += '<mark class="user-hl' + (hl.note ? ' has-note' : '') + '" data-color="' + esc(normalizeHighlightColor(hl.color)) +
        '" role="button" tabindex="0" data-action="open-note" data-hl="' + esc(hl.id) + '">' + segHtml + '</mark>';
    } else {
      html += segHtml;
    }
  }
  return html;
}

// opts.inline：是否在文字里渲染行内划线；opts.chips：'all' | 'nonSpan' | 'none' 段落后的关联标签
function paragraphsHtml(paragraphs, relEndpoints, opts, hlsByPara) {
  const inline = !!(opts && opts.inline);
  const chipMode = (opts && opts.chips) || 'none';
  return paragraphs.map(function (p, i) {
    const eps = endpointsAt(relEndpoints, i);
    const hls = hlsByPara ? hlsByPara[i] : null;
    const inner = inline ? decorateInnerHtml(p, eps, hls) : esc(p).replace(/\n/g, '<br>');
    let chips = '';
    if (chipMode === 'all') chips = relChipHtml(eps);
    else if (chipMode === 'nonSpan') chips = relChipHtml(eps.filter(function (ep) { return !endpointHasSpan(ep); }));
    return '<p data-p="' + i + '">' + inner + '</p>' + chips;
  }).join('');
}

// 正文渲染：原文 / 白话 / 逐段对照。对照时每对 [data-p] 是整体，朗读和滚动都以它为段落单位。
function chapterBodyHtml(mode, paragraphs, plainParagraphs, relEndpoints, annotations) {
  const orig = Array.isArray(paragraphs) ? paragraphs : [];
  const plain = Array.isArray(plainParagraphs) && plainParagraphs.length ? plainParagraphs : null;
  const hlsByPara = highlightMap(annotations);
  if (mode === 'plain' && plain) {
    // 白话正文与原文字句不同，无法按字符区间划线，改为在对应段落后给出关联/笔记标签
    return '<div class="chapter-body chapter-body--plain">' +
      paragraphsHtml(plain, relEndpoints, { inline: false, chips: 'all' }) + '</div>';
  }
  if (mode === 'parallel' && plain) {
    const n = Math.max(orig.length, plain.length);
    let html = '';
    for (let i = 0; i < n; i++) {
      const o = orig[i] || '';
      const t = plain[i] || '';
      const eps = endpointsAt(relEndpoints, i);
      const bareChips = relChipHtml(eps.filter(function (ep) { return !endpointHasSpan(ep); }));
      html += '<div class="para-pair" data-p="' + i + '">' +
        (o ? '<p class="para-orig">' + decorateInnerHtml(o, eps, hlsByPara[i]) + '</p>' + bareChips : '') +
        (t ? '<p class="para-plain">' + esc(t).replace(/\n/g, '<br>') + '</p>' : '') +
      '</div>';
    }
    return '<div class="chapter-body chapter-body--parallel">' + html + '</div>';
  }
  return '<div class="chapter-body">' +
    paragraphsHtml(orig, relEndpoints, { inline: true, chips: 'nonSpan' }, hlsByPara) + '</div>';
}

function currentRatio() {
  const doc = document.documentElement;
  const max = doc.scrollHeight - window.innerHeight;
  if (max <= 0) return 1;
  return Math.min(1, Math.max(0, window.scrollY / max));
}

function updateProgressBar() {
  const fill = document.getElementById('read-bar-fill');
  if (fill) fill.style.width = (currentRatio() * 100).toFixed(1) + '%';
}

function readerView(book, edition, chapter, paragraphs, plainParagraphs, relEndpoints) {
  const i = edition.chapters.findIndex(function (c) { return c.n === chapter.n; });
  const prev = i > 0 ? edition.chapters[i - 1] : null;
  const next = i < edition.chapters.length - 1 ? edition.chapters[i + 1] : null;
  const read = isRead(app.state, book.id, edition.id, chapter.n);
  const unit = bookUnit(book);
  const mode = effectiveTextMode(plainParagraphs);
  const hasPlain = !!(plainParagraphs && plainParagraphs.length);
  const modeSwitch = hasPlain
    ? '<div class="text-mode" role="group" aria-label="正文版本">' +
        modeBtn('original', '原文', mode) +
        modeBtn('plain', '白话', mode) +
        modeBtn('parallel', '对照', mode) +
      '</div>'
    : (book.type === 'primary' && app.state.settings.textMode && app.state.settings.textMode !== 'original'
      ? '<p class="mode-empty">本' + esc(unit) + '白话译文尚未整理，暂显示原文。</p>'
      : '');

  const prevLink = prev
    ? '<a class="rnav" href="' + readHash(book.id, edition.id, prev.n) + '" rel="prev"><span class="rnav-arrow" aria-hidden="true">←</span><span>上一' + esc(unit) + '</span></a>'
    : '<span class="rnav is-disabled" aria-disabled="true"><span class="rnav-arrow" aria-hidden="true">←</span><span>上一' + esc(unit) + '</span></span>';
  const nextLink = next
    ? '<a class="rnav" href="' + readHash(book.id, edition.id, next.n) + '" rel="next"><span>下一' + esc(unit) + '</span><span class="rnav-arrow" aria-hidden="true">→</span></a>'
    : '<span class="rnav is-disabled" aria-disabled="true"><span>下一' + esc(unit) + '</span><span class="rnav-arrow" aria-hidden="true">→</span></span>';

  const endPrev = prev
    ? '<a class="ghost-btn" href="' + readHash(book.id, edition.id, prev.n) + '">← 上一' + esc(unit) + '</a>'
    : '';
  const endNext = next
    ? '<a class="ghost-btn" href="' + readHash(book.id, edition.id, next.n) + '">下一' + esc(unit) + ' →</a>'
    : '';

  return '<div class="view view--read">' +
    '<div class="read-progress" aria-hidden="true"><i id="read-bar-fill"></i></div>' +
    '<header class="reader-top">' +
      '<a class="icon-btn" href="' + bookHash(book.id, edition.id) + '" aria-label="返回目录">' + icon('back') + '</a>' +
      '<div class="reader-top-title"><span>' + esc(book.title) + '</span><small>' + esc(edition.name) + ' · ' + chapter.n + ' / ' + edition.chapterCount + '</small></div>' +
      '<button type="button" class="icon-btn tts-top-btn" id="tts-top-btn" data-action="tts-toggle" aria-label="开始朗读" aria-pressed="false" title="朗读本' + esc(unit) + '">' + icon('headphones') + '</button>' +
      '<button type="button" class="icon-btn bookmark-btn" data-action="bookmarks" aria-label="书签" title="书签" aria-haspopup="dialog">' + icon('bookmark') + '</button>' +
      '<button type="button" class="icon-btn text-btn" data-action="settings" aria-label="阅读设置" aria-haspopup="dialog">Aa</button>' +
    '</header>' +
    '<main id="main" class="reader-main shell" tabindex="-1">' +
      '<article class="chapter" data-n="' + chapter.n + '">' +
        '<div class="chapter-head">' +
          '<h1 class="chapter-title"><span class="chapter-label">' + esc(chapter.label) + '</span><span class="chapter-name">' + esc(chapter.name) + '</span></h1>' +
          '<p class="chapter-meta">' + esc(book.title) + ' · ' + esc(edition.name) + ' · 第 ' + chapter.n + ' / ' + edition.chapterCount + ' ' + esc(unit) + '</p>' +
        '</div>' +
        modeSwitch +
        chapterBodyHtml(mode, paragraphs, plainParagraphs, relEndpoints, annotationsForChapter(book.id, edition.id, chapter.n)) +
        '<footer class="chapter-end">' +
          '<span class="chapter-end-mark" aria-hidden="true">· 本' + esc(unit) + '完 ·</span>' +
          '<div class="chapter-end-nav">' + endPrev + endNext + '</div>' +
          '<button type="button" class="read-toggle" data-action="toggle-read" aria-pressed="' + (read ? 'true' : 'false') + '">' +
            (read ? '已读 · 点按取消' : '标记本' + esc(unit) + '已读') + '</button>' +
        '</footer>' +
      '</article>' +
    '</main>' +
    '<nav class="reader-nav" aria-label="章节导航">' +
      prevLink +
      '<button type="button" class="rnav rnav--toc" data-action="toc" aria-haspopup="dialog">' + icon('list') + '<span>目录</span></button>' +
      nextLink +
    '</nav>' +
    '<div class="tts-bar" id="tts-bar" role="region" aria-label="朗读控制" hidden>' +
      '<span class="tts-eq" aria-hidden="true"><i></i><i></i><i></i></span>' +
      '<span class="tts-status" id="tts-status">朗读</span>' +
      '<div class="tts-controls">' +
        '<button type="button" class="tts-btn" data-action="tts-prev" aria-label="上一段">' + icon('prev') + '</button>' +
        '<button type="button" class="tts-btn tts-btn--main" id="tts-play-btn" data-action="tts-toggle" aria-label="暂停朗读">' + icon('pause') + '</button>' +
        '<button type="button" class="tts-btn" data-action="tts-next" aria-label="下一段">' + icon('next') + '</button>' +
        '<button type="button" class="tts-btn tts-btn--rate" id="tts-rate-btn" data-action="tts-rate-menu" aria-label="朗读语速" aria-haspopup="menu" aria-expanded="false" title="朗读语速"><span id="tts-rate-label">' + formatRate(app.state.settings.ttsRate) + '</span><span class="tts-caret" aria-hidden="true">▴</span></button>' +
        '<button type="button" class="tts-btn" data-action="tts-stop" aria-label="停止朗读">' + icon('close') + '</button>' +
      '</div>' +
      '<div class="tts-rate-menu" id="tts-rate-menu" role="menu" aria-label="朗读语速" hidden>' +
        TTS_RATES.map(function (r) {
          return '<button type="button" class="tts-rate-opt" role="menuitemradio" data-action="set-tts-rate" data-value="' + r + '" aria-checked="' + (Number(app.state.settings.ttsRate) === r ? 'true' : 'false') + '">' + formatRate(r) + '</button>';
        }).join('') +
      '</div>' +
    '</div>' +
  '</div>';
}

function readerLoadingView(book, edition, chapter) {
  return '<div class="view view--read">' +
    '<header class="reader-top">' +
      '<a class="icon-btn" href="' + bookHash(book.id, edition.id) + '" aria-label="返回目录">' + icon('back') + '</a>' +
      '<div class="reader-top-title"><span>' + esc(book.title) + '</span><small>' + esc(edition.name) + ' · ' + chapter.n + ' / ' + edition.chapterCount + '</small></div>' +
      '<button type="button" class="icon-btn text-btn" data-action="settings" aria-label="阅读设置">Aa</button>' +
    '</header>' +
    '<main id="main" class="reader-main shell" tabindex="-1"><div class="reading-state"><p>正在翻开 ' + esc(chapter.label) + '…</p></div></main>' +
  '</div>';
}

function readerErrorView(book, edition, chapter, err) {
  const unit = bookUnit(book);
  return '<div class="view view--read">' +
    '<header class="reader-top">' +
      '<a class="icon-btn" href="' + bookHash(book.id, edition.id) + '" aria-label="返回目录">' + icon('back') + '</a>' +
      '<div class="reader-top-title"><span>' + esc(book.title) + '</span><small>' + esc(chapter.label) + '</small></div>' +
      '<span class="icon-btn icon-btn--ghost" aria-hidden="true"></span>' +
    '</header>' +
    '<main id="main" class="reader-main shell" tabindex="-1">' +
      '<div class="error-page">' +
        '<div class="error-seal" aria-hidden="true">!</div>' +
        '<h1>这一' + esc(unit) + '没打开</h1>' +
        '<p>没有读到正文，可能是网络或服务暂时断了。</p>' +
        '<p class="error-detail">' + esc(err && err.message ? err.message : String(err)) + '</p>' +
        '<p class="error-actions"><button type="button" class="primary-cta" data-action="retry">再试一次</button> <a class="ghost-btn" href="' + bookHash(book.id, edition.id) + '">返回目录</a></p>' +
      '</div>' +
    '</main>' +
  '</div>';
}

async function renderRead(route, seq, resumeTts, nativeResume) {
  const book = findBook(route.bookId);
  const edition = book ? findEdition(book, route.editionId) : null;
  const chapter = edition ? edition.chapters.find(function (c) { return c.n === route.n; }) : null;
  if (!book || !edition || !chapter) { renderNotFound(); return; }

  appEl.innerHTML = readerLoadingView(book, edition, chapter);
  document.title = chapter.label + ' · ' + book.title;

  let md;
  let plainMd = null;
  try {
    const res = await fetch(chapterUrl(chapter));
    if (!res.ok) throw new Error('HTTP ' + res.status);
    md = await res.text();
    if (chapter.plainFile) {
      try {
        const plainRes = await fetch(new URL(chapter.plainFile, document.baseURI).href);
        if (plainRes.ok) plainMd = await plainRes.text();
      } catch (err) {
        console.warn('白话译文加载失败：', err);
      }
    }
  } catch (err) {
    if (seq !== renderSeq) return;
    appEl.innerHTML = readerErrorView(book, edition, chapter, err);
    return;
  }
  if (seq !== renderSeq) return;

  const parsed = parseChapterMarkdown(md);
  let plainParagraphs = null;
  if (plainMd) {
    const plainParsed = parseChapterMarkdown(plainMd);
    if (plainParsed.paragraphs.length === parsed.paragraphs.length) {
      plainParagraphs = plainParsed.paragraphs;
    } else {
      console.warn('白话译文段落数与原文不一致，已忽略：' + chapter.n);
    }
  }
  const relEndpoints = chapterRelations(book.id, edition.id, chapter.n);
  appEl.innerHTML = readerView(book, edition, chapter, parsed.paragraphs, plainParagraphs, relEndpoints);

  const saved = getPosition(app.state, book.id, edition.id, chapter.n);
  readerCtx = {
    bookId: book.id,
    editionId: edition.id,
    n: chapter.n,
    marked: isRead(app.state, book.id, edition.id, chapter.n),
    paragraphs: parsed.paragraphs,
    plainParagraphs: plainParagraphs,
    relEndpoints: relEndpoints,
  };
  syncSelectionMenuActions();
  ttsScrollParagraph = null;
  viewAnchor = { p: 0, fraction: 0 };
  syncTtsUi(tts.getInfo());

  recordPosition(app.state, book.id, edition.id, chapter.n, saved);
  saveState(app.state);

  const jumpParagraph = Number.isInteger(route.paragraph) ? route.paragraph : null;
  requestAnimationFrame(function () {
    if (!readerCtx || readerCtx.n !== chapter.n) return;
    let jumped = false;
    if (jumpParagraph !== null) {
      const el = document.querySelector('.chapter-body [data-p="' + jumpParagraph + '"]');
      if (el) {
        const top = el.getBoundingClientRect().top + window.scrollY - VIEW_TOP_SAFE;
        window.scrollTo(0, Math.max(0, Math.round(top)));
        el.classList.add('is-jump-target');
        setTimeout(function () { el.classList.remove('is-jump-target'); }, 2400);
        jumped = true;
      }
    }
    if (!jumped && saved > 0.002) {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo(0, Math.round(Math.min(1, saved) * Math.max(0, max)));
    }
    updateProgressBar();
    viewAnchor = scrollAnchor();
    if (seq !== renderSeq) return;
    if (nativeResume) {
      // 原生正在后台/跨章播放：只把视图和当前段落对齐，不重启朗读
      const nativeInfo = tts.getInfo();
      syncTtsUi(nativeInfo);
      if (nativeInfo.state !== 'idle' && Number.isInteger(nativeInfo.paragraph) && nativeInfo.paragraph >= 0) {
        const cur = document.querySelector('.chapter-body [data-p="' + nativeInfo.paragraph + '"]');
        if (cur) {
          cur.scrollIntoView({ block: 'center', behavior: 'auto' });
          ttsScrollParagraph = nativeInfo.paragraph;
        }
      }
    } else if (resumeTts) {
      startTts(0);
    }
  });
}

// 记录屏幕顶部正在读的位置（段落 + 段内相对比例），排版变化后据此还原。
function scrollAnchor() {
  const ps = document.querySelectorAll('.chapter-body [data-p]');
  for (let i = 0; i < ps.length; i++) {
    const r = ps[i].getBoundingClientRect();
    if (r.bottom > VIEW_TOP_SAFE) {
      const fraction = r.height > 0
        ? Math.min(1, Math.max(0, (VIEW_TOP_SAFE - r.top) / r.height))
        : 0;
      return { p: Number(ps[i].dataset.p), fraction: fraction };
    }
  }
  return { p: 0, fraction: 0 };
}

function restoreAnchor(anchor) {
  if (!anchor) return;
  const el = document.querySelector('.chapter-body [data-p="' + anchor.p + '"]');
  if (!el) return;
  const r = el.getBoundingClientRect();
  const top = r.top + window.scrollY - VIEW_TOP_SAFE + anchor.fraction * r.height;
  window.scrollTo(0, Math.max(0, Math.round(top)));
}

// 切换原文 / 白话 / 对照后只替换正文 DOM，并按当前阅读位置在新排版里重新对齐。
function rerenderChapterBody(anchor) {
  if (!readerCtx) return;
  const modeNow = effectiveTextMode(readerCtx.plainParagraphs);
  const bodyEl = document.querySelector('.chapter-body');
  if (!bodyEl) return;
  bodyEl.outerHTML = chapterBodyHtml(modeNow, readerCtx.paragraphs || [], readerCtx.plainParagraphs || null, readerCtx.relEndpoints || [], annotationsForChapter(readerCtx.bookId, readerCtx.editionId, readerCtx.n));
  document.querySelectorAll('.text-mode-btn').forEach(function (b) {
    b.setAttribute('aria-pressed', b.getAttribute('data-value') === modeNow ? 'true' : 'false');
  });
  restoreAnchor(anchor);
  viewAnchor = scrollAnchor();
  ttsScrollParagraph = null;
  updateProgressBar();
  onScroll();
  // 正文 DOM 已替换，原选区失效
  hideSelectionBar();
  clearPendingSelection();
  syncSelectionMenuActions();
}

function setTextMode(mode) {
  if (!TEXT_MODES.includes(mode)) return;
  const before = readerTextMode();
  if (before === mode) return;
  const anchor = readerCtx ? scrollAnchor() : null;
  if (readerCtx && tts.getInfo().state !== 'idle') tts.stop();
  updateSettings({ textMode: mode });
  rerenderChapterBody(anchor);
  syncSelectionMenuActions();
}

// ---------- 朗读 ----------

function formatRate(rate) {
  return (Math.round(Number(rate) * 100) / 100) + '×';
}

// 当前滚动位置对应的正文段落（顶部第一段还有一部分在视野里的）
// 从当前屏幕位置确定「正在读的段落」：优先取顶部附近开始的那一段；
// 如果顶部是一段很长、开头已经滚出屏幕的段落，就取跨过顶部的这一段。
function currentParagraphFromScroll() {
  const ps = document.querySelectorAll('.chapter-body [data-p]');
  if (!ps.length) return 0;
  const maxTop = Math.min(window.innerHeight * 0.35, 280);
  let fallback = -1;
  for (let i = 0; i < ps.length; i++) {
    const r = ps[i].getBoundingClientRect();
    if (fallback < 0 && r.bottom > VIEW_TOP_SAFE) fallback = Number(ps[i].dataset.p);
    if (r.top >= VIEW_TOP_SAFE - 12 && r.top <= maxTop) return Number(ps[i].dataset.p);
  }
  return fallback >= 0 ? fallback : 0;
}

function readerTextMode() {
  if (!readerCtx) return 'original';
  return effectiveTextMode(readerCtx.plainParagraphs);
}

// 朗读跟随当前显示的文字版本：白话或对照时读白话，原文时读原文。
function ttsParagraphs() {
  if (!readerCtx) return [];
  if (readerTextMode() !== 'original' && readerCtx.plainParagraphs && readerCtx.plainParagraphs.length) {
    return readerCtx.plainParagraphs;
  }
  return readerCtx.paragraphs || [];
}

// 朗读时请求屏幕常亮（Screen Wake Lock）：只在安全上下文（HTTPS / localhost）可用，
// iPadOS 16.4+ 支持；iOS 上系统锁屏后会停止 Web Speech 合成，这是系统限制。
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

function handleVoicesChanged() {
  const cur = app.state.settings.ttsVoice;
  if (cur) {
    const list = localChineseVoices();
    if (list.length && !list.some(function (v) { return v.voiceURI === cur; })) {
      app.state.settings.ttsVoice = '';
      saveState(app.state);
      tts.setVoice('');
    }
  }
  if (sheetKind === 'settings') refreshVoiceSelect();
}

// 原生朗读播到下一章时，把页面切到正在读的那一章；不打断原生播放
function handleNativeTtsChapter(chapter) {
  if (!chapter || !tts.isNative) return;
  if (document.body.dataset.view !== 'read' || !readerCtx) return;
  if (chapter.bookId === readerCtx.bookId && chapter.editionId === readerCtx.editionId && chapter.n === readerCtx.n) return;
  const book = findBook(chapter.bookId);
  const edition = book ? findEdition(book, chapter.editionId) : null;
  if (!book || !edition || !edition.chapters.some(function (c) { return c.n === chapter.n; })) return;
  // 原生跨章连播跟着换页面：replace 不往历史里堆条目，返回手势仍回到进入朗读前的页面
  replaceRoute(readHash(chapter.bookId, chapter.editionId, chapter.n));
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
  const ctx = readerCtx;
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
  if (!readerCtx || readerCtx.bookId !== ctx.bookId || readerCtx.editionId !== ctx.editionId || readerCtx.n !== ctx.n) return;
  tts.startQueue(queue, { rate: app.state.settings.ttsRate, voiceURI: app.state.settings.ttsVoice }).catch(function () {});
}

function startTts(paragraph) {
  if (!readerCtx) return;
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

function syncTtsUi(info) {
  if (!info || info.state !== 'playing') releaseTtsWakeLock();
  const active = !!(info && info.state !== 'idle');
  const topBtn = document.getElementById('tts-top-btn');
  if (topBtn) {
    topBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    topBtn.classList.toggle('is-on', active);
    topBtn.setAttribute('aria-label', !active ? '开始朗读' : (info.state === 'playing' ? '暂停朗读' : '继续朗读'));
  }
  const bar = document.getElementById('tts-bar');
  if (!bar) {
    document.body.classList.remove('has-tts');
    rateMenuOpen = false;
    return;
  }
  bar.hidden = !active;
  document.body.classList.toggle('has-tts', active);
  bar.classList.toggle('is-playing', active && info.state === 'playing');
  bar.classList.toggle('is-paused', active && info.state === 'paused');
  if (!active && rateMenuOpen) setRateMenu(false);

  const current = active ? document.querySelector('.chapter-body [data-p="' + info.paragraph + '"]') : null;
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
  const status = document.getElementById('tts-status');
  if (status) {
    const prefix = info.state === 'paused' ? '已暂停' : '朗读';
    status.textContent = prefix + ' ' + (info.paragraphOrdinal + 1) + ' / ' + info.paragraphTotal + ' 段';
  }
  const playBtn = document.getElementById('tts-play-btn');
  if (playBtn) {
    playBtn.innerHTML = icon(info.state === 'playing' ? 'pause' : 'play');
    playBtn.setAttribute('aria-label', info.state === 'playing' ? '暂停朗读' : '继续朗读');
  }
  const rateLabel = document.getElementById('tts-rate-label');
  if (rateLabel) rateLabel.textContent = formatRate(app.state.settings.ttsRate);
  syncRateMenu();
}

function setRateMenu(open) {
  const menu = document.getElementById('tts-rate-menu');
  const btn = document.getElementById('tts-rate-btn');
  const next = !!(open && menu);
  rateMenuOpen = next;
  if (menu) menu.hidden = !next;
  if (btn) btn.setAttribute('aria-expanded', next ? 'true' : 'false');
  if (next) {
    const cur = menu.querySelector('[aria-checked="true"]') || menu.querySelector('button');
    if (cur && typeof cur.focus === 'function') cur.focus();
  }
}

function syncRateMenu() {
  const rate = Number(app.state.settings.ttsRate) || 1;
  document.querySelectorAll('#tts-rate-menu [data-action="set-tts-rate"]').forEach(function (b) {
    b.setAttribute('aria-checked', Number(b.getAttribute('data-value')) === rate ? 'true' : 'false');
  });
}

function handleTtsFinish() {
  if (tts.isNative) {
    showToast('全书朗读完毕');
    return;
  }
  if (!readerCtx) return;
  const bookId = readerCtx.bookId;
  const editionId = readerCtx.editionId;
  const n = readerCtx.n;
  if (!isRead(app.state, bookId, editionId, n)) {
    markRead(app.state, bookId, editionId, n);
    saveState(app.state);
    readerCtx.marked = true;
    syncReadToggle();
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
    replaceRoute(readHash(bookId, editionId, next.n));
  } else {
    showToast('全书朗读完毕');
  }
}

function handleTtsError(message) {
  if (message) showToast(message);
}

function selectTtsRate(value) {
  const next = Number(value);
  if (!TTS_RATES.includes(next)) return;
  updateSettings({ ttsRate: next });
  setRateMenu(false);
}

// ---------- 目录 / 设置 抽屉 ----------

function showSheet(kind, html) {
  if (rateMenuOpen) setRateMenu(false);
  if (relationPopoverOpen) closeRelationPopover();
  hideSelectionBar();
  clearPendingSelection();
  if (sheetRoot.hidden) lastFocus = document.activeElement;
  sheetKind = kind;
  sheetRoot.innerHTML = html;
  sheetRoot.hidden = false;
  document.documentElement.classList.add('sheet-open');
  requestAnimationFrame(function () { sheetRoot.classList.add('is-open'); });
  const close = sheetRoot.querySelector('[data-action="close-sheet"]');
  if (close) close.focus();
}

function closeSheet() {
  if (sheetRoot.hidden) return;
  if (sheetKind === 'note') noteEditorState = null;
  if (sheetKind === 'search' && searchDebounce) { clearTimeout(searchDebounce); searchDebounce = 0; }
  sheetKind = null;
  sheetRoot.classList.remove('is-open');
  sheetRoot.hidden = true;
  sheetRoot.innerHTML = '';
  document.documentElement.classList.remove('sheet-open');
  if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  lastFocus = null;
  hideSelectionBar();
}

function endpointMatchesContext(ep, ctx) {
  return !!ep && ep.bookId === ctx.bookId && ep.editionId === ctx.editionId && ep.chapter === ctx.n;
}

function highlightExactHtml(text, exact) {
  const t = String(text || '');
  const e = String(exact || '');
  if (!e) return esc(t).replace(/\n/g, '<br>');
  const idx = t.indexOf(e);
  if (idx < 0) return esc(t).replace(/\n/g, '<br>');
  return esc(t.slice(0, idx)).replace(/\n/g, '<br>') +
    '<mark class="rel-hit">' + esc(e).replace(/\n/g, '<br>') + '</mark>' +
    esc(t.slice(idx + e.length)).replace(/\n/g, '<br>');
}

function closeRelationPopover() {
  relationPopoverOpen = false;
  relationPopoverCtl = null;
  if (popoverEl) {
    popoverEl.hidden = true;
    popoverEl.innerHTML = '';
  }
}

// 把气泡卡片贴在点击的划线/标签附近：优先放下方，下方不够放上方，左右不超出屏幕。
function positionRelationPopover(anchorEl) {
  const pop = document.getElementById('rel-pop');
  if (!pop || !anchorEl) return;
  const rect = anchorEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 10;
  const gap = 9;
  // 用布局尺寸而不是 getBoundingClientRect：弹出动画的 scale 会让测量值偏小，导致底部越界
  const popW = pop.offsetWidth || Math.min(352, vw - margin * 2);
  const popH = pop.offsetHeight;
  let left = rect.left + rect.width / 2 - popW / 2;
  left = Math.max(margin, Math.min(vw - margin - popW, left));

  const spaceBelow = vh - rect.bottom - gap - margin;
  const spaceAbove = rect.top - gap - margin;
  let below = spaceBelow >= popH || spaceBelow >= spaceAbove;
  let top = below ? rect.bottom + gap : rect.top - gap - popH;
  if (below && top + popH > vh - margin) {
    if (spaceAbove > spaceBelow) {
      below = false;
      top = rect.top - gap - popH;
    } else {
      top = Math.max(margin, vh - margin - popH);
    }
  } else if (!below && top < margin) {
    if (spaceBelow >= popH) {
      below = true;
      top = rect.bottom + gap;
    } else {
      top = margin;
    }
  }
  pop.classList.toggle('is-below', below);
  pop.classList.toggle('is-above', !below);
  pop.style.left = Math.round(left) + 'px';
  pop.style.top = Math.round(top) + 'px';

  let anchorCenter = rect.left + rect.width / 2;
  const rects = anchorEl.getClientRects ? anchorEl.getClientRects() : null;
  if (rects && rects.length) {
    const cr = below ? rects[rects.length - 1] : rects[0];
    anchorCenter = cr.left + cr.width / 2;
  }
  const arrowX = Math.max(18, Math.min(popW - 18, anchorCenter - left));
  pop.style.setProperty('--arrow-x', Math.round(arrowX) + 'px');
}

function openRelationPopover(anchorEl) {
  if (!readerCtx || !anchorEl || !popoverEl) return;
  const ids = String(anchorEl.getAttribute('data-rels') || '').split(',').filter(Boolean);
  const rels = ids.map(function (id) { return app.relationById.get(id); }).filter(Boolean);
  if (!rels.length) return;
  const current = readerCtx;
  let anyFromHere = false;
  const slides = rels.map(function (rel, idx) {
    const curIsSource = endpointMatchesContext(rel.source, current);
    if (curIsSource) anyFromHere = true;
    const other = curIsSource ? rel.target : rel.source;
    const otherBook = findBook(other.bookId);
    const otherEd = otherBook ? findEdition(otherBook, other.editionId) : null;
    const otherChap = otherEd ? otherEd.chapters.find(function (c) { return c.n === other.chapter; }) : null;
    const otherUnit = bookUnit(otherBook);
    const chapName = otherChap ? otherChap.label + '　' + otherChap.name : '第 ' + other.chapter + ' ' + otherUnit;
    const kind = REL_KIND_LABELS[rel.kind] || '解读';
    const bodyText = other.text || other.excerpt || '';
    return '<article class="rel-slide' + (idx === 0 ? ' is-active' : '') + '" data-slide="' + idx + '">' +
      '<div class="rel-slide-meta"><span class="rel-kind">' + esc(kind) + '</span>' +
        '<span class="rel-slide-from">' + esc(otherBook ? otherBook.title : other.bookId) + ' · ' + esc(chapName) + '</span></div>' +
      '<h3 class="rel-slide-title">' + esc(rel.label || '关联段落') + '</h3>' +
      (rel.note ? '<p class="rel-slide-note">' + esc(rel.note) + '</p>' : '') +
      '<div class="rel-slide-text">' + highlightExactHtml(bodyText, other.exact) + '</div>' +
    '</article>';
  }).join('');
  const multi = rels.length > 1;
  const foot = multi
    ? '<div class="rel-pop-foot">' +
        '<div class="rel-pop-dots" role="tablist" aria-label="关联条目">' +
          rels.map(function (_, i) {
            return '<button type="button" class="rel-dot' + (i === 0 ? ' is-active' : '') + '" data-action="rel-pop-dot" data-index="' + i +
              '" role="tab" aria-selected="' + (i === 0 ? 'true' : 'false') + '" aria-label="第 ' + (i + 1) + ' 条"></button>';
          }).join('') +
        '</div>' +
        '<span class="rel-pop-count" id="rel-pop-count">1 / ' + rels.length + '</span>' +
      '</div>'
    : '';
  popoverEl.innerHTML =
    '<div class="rel-pop-backdrop" data-action="close-rel-pop"></div>' +
    '<div class="rel-pop' + (multi ? ' has-foot' : '') + '" id="rel-pop" role="dialog" aria-modal="false" aria-label="' + (anyFromHere ? '相关解读' : '对应原文') + '">' +
      '<div class="rel-pop-arrow" aria-hidden="true"></div>' +
      '<button type="button" class="rel-pop-close" data-action="close-rel-pop" aria-label="关闭">' + icon('close') + '</button>' +
      '<div class="rel-pop-view" id="rel-pop-view">' + slides + '</div>' +
      foot +
    '</div>';
  popoverEl.hidden = false;
  relationPopoverOpen = true;

  const slideEls = Array.from(popoverEl.querySelectorAll('.rel-slide'));
  let slideIdx = 0;
  const syncSlideUi = function () {
    const count = document.getElementById('rel-pop-count');
    if (count) count.textContent = (slideIdx + 1) + ' / ' + slideEls.length;
    popoverEl.querySelectorAll('#rel-pop .rel-dot').forEach(function (d, di) {
      const on = di === slideIdx;
      d.classList.toggle('is-active', on);
      d.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  };
  const showSlide = function (nextIdx, dir) {
    if (slideEls.length < 2) return;
    nextIdx = Math.max(0, Math.min(slideEls.length - 1, nextIdx));
    if (nextIdx === slideIdx) return;
    const going = dir || (nextIdx > slideIdx ? 1 : -1);
    const prev = slideEls[slideIdx];
    const next = slideEls[nextIdx];
    prev.classList.remove('is-active', 'enter-from-left', 'enter-from-right');
    prev.setAttribute('aria-hidden', 'true');
    next.classList.remove('enter-from-left', 'enter-from-right');
    next.classList.add('is-active');
    void next.offsetWidth;
    next.classList.add(going > 0 ? 'enter-from-right' : 'enter-from-left');
    next.removeAttribute('aria-hidden');
    next.scrollTop = 0;
    next.addEventListener('animationend', function clear() {
      next.classList.remove('enter-from-left', 'enter-from-right');
      next.removeEventListener('animationend', clear);
    });
    slideIdx = nextIdx;
    syncSlideUi();
    // 卡片高度变了，重新贴靠锚点，避免较高的一张在小屏上顶出视口
    positionRelationPopover(anchorEl);
  };
  relationPopoverCtl = {
    current: function () { return slideIdx; },
    goTo: showSlide,
    next: function () { showSlide(slideIdx + 1, 1); },
    prev: function () { showSlide(slideIdx - 1, -1); },
  };
  positionRelationPopover(anchorEl);

  // 自己处理横向轻扫：避免和卡片内部纵向滚动抢手势，触摸/触控笔下都能稳定左右切卡
  const view = document.getElementById('rel-pop-view');
  if (view && slideEls.length > 1) {
    let sx = 0;
    let sy = 0;
    let tracking = false;
    let pid = null;
    view.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse') return;
      sx = e.clientX;
      sy = e.clientY;
      tracking = true;
      pid = e.pointerId;
    });
    view.addEventListener('pointerup', function (e) {
      if (!tracking || e.pointerId !== pid) return;
      tracking = false;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      pid = null;
      if (Math.abs(dx) > 32 && Math.abs(dx) > Math.abs(dy) * 1.1) {
        if (dx < 0) relationPopoverCtl.next();
        else relationPopoverCtl.prev();
      }
    });
    view.addEventListener('pointercancel', function () {
      tracking = false;
      pid = null;
    });
  }
}

function openTocSheet() {
  if (!readerCtx) return;
  const book = findBook(readerCtx.bookId);
  const edition = book ? findEdition(book, readerCtx.editionId) : null;
  if (!book || !edition) return;
  showSheet('toc',
    '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
    '<section class="sheet sheet--toc" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grab" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<h2 id="sheet-title">目录</h2>' +
        '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭目录">' + icon('close') + '</button>' +
      '</div>' +
      '<p class="sheet-sub">' + esc(book.title) + ' · ' + esc(edition.name) + '</p>' +
      '<div class="sheet-body">' + tocGroupsHtml(book, edition, readerCtx.n) + '</div>' +
    '</section>');
  requestAnimationFrame(function () {
    const cur = sheetRoot.querySelector('.is-current');
    if (cur) cur.scrollIntoView({ block: 'center' });
  });
}

function settingsSheetHtml() {
  const s = app.state.settings;
  const hasPlain = !!(readerCtx && readerCtx.plainParagraphs && readerCtx.plainParagraphs.length);
  const modeNow = effectiveTextMode(readerCtx ? readerCtx.plainParagraphs : null);
  const annotationCount = currentBookAnnotationGroups().length;
  function seg(action, value, label, active) {
    return '<button type="button" class="seg-btn" data-action="' + action + '" data-value="' + value + '" aria-pressed="' + (active ? 'true' : 'false') + '">' + label + '</button>';
  }
  return '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
    '<section class="sheet sheet--settings" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grab" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<h2 id="sheet-title">阅读设置</h2>' +
        '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭设置">' + icon('close') + '</button>' +
      '</div>' +
      '<div class="sheet-body">' +
        '<div class="settings-group">' +
        '<div class="setting-row">' +
          '<span class="setting-label">字号</span>' +
          '<div class="stepper">' +
            '<button type="button" class="step-btn" data-action="font-dec" aria-label="减小字号">−</button>' +
            '<output class="step-value" id="font-value" aria-live="polite">' + s.fontSize + '</output>' +
            '<button type="button" class="step-btn" data-action="font-inc" aria-label="增大字号">＋</button>' +
          '</div>' +
        '</div>' +
        '<div class="setting-row">' +
          '<span class="setting-label">主题</span>' +
          '<div class="segmented" role="group" aria-label="主题">' +
            seg('set-theme', 'paper', '浅色', s.theme === 'paper') +
            seg('set-theme', 'white', '纯白', s.theme === 'white') +
            seg('set-theme', 'night', '深色', s.theme === 'night') +
          '</div>' +
        '</div>' +
        '<div class="setting-row">' +
          '<span class="setting-label">行距</span>' +
          '<div class="segmented" role="group" aria-label="行距">' +
            seg('set-leading', '1.7', '紧', s.lineHeight === 1.7) +
            seg('set-leading', '1.9', '适中', s.lineHeight === 1.9) +
            seg('set-leading', '2.1', '松', s.lineHeight === 2.1) +
          '</div>' +
        '</div>' +
        '<div class="setting-row">' +
          '<span class="setting-label">字体</span>' +
          '<div class="segmented" role="group" aria-label="字体">' +
            seg('set-font', 'serif', '宋体', s.fontFamily === 'serif') +
            seg('set-font', 'sans', '黑体', s.fontFamily === 'sans') +
          '</div>' +
        '</div>' +
        (hasPlain
          ? '<div class="setting-row">' +
              '<span class="setting-label">正文版本</span>' +
              '<div class="segmented" role="group" aria-label="正文版本">' +
                seg('set-text-mode', 'original', '原文', modeNow === 'original') +
                seg('set-text-mode', 'plain', '白话', modeNow === 'plain') +
                seg('set-text-mode', 'parallel', '对照', modeNow === 'parallel') +
              '</div>' +
            '</div>'
          : '') +
        '<div class="setting-row">' +
          '<span class="setting-label">朗读音色</span>' +
          '<div class="voice-pick">' +
            '<select class="setting-select" id="tts-voice" data-action="tts-voice" aria-label="朗读音色">' + voiceOptionsHtml() + '</select>' +
            '<button type="button" class="ghost-btn voice-preview-btn" id="tts-preview-btn" data-action="tts-preview">试听</button>' +
          '</div>' +
        '</div>' +
        '<div class="setting-row">' +
          '<span class="setting-label">语速</span>' +
          '<div class="segmented segmented--rates" role="group" aria-label="朗读语速">' +
            TTS_RATES.map(function (r) {
              return seg('set-tts-rate', String(r), formatRate(r), Number(s.ttsRate) === r);
            }).join('') +
          '</div>' +
        '</div>' +
        '</div>' +
        '<div class="settings-group settings-group--gap">' +
          '<button type="button" class="setting-row setting-row--action" data-action="open-annotations" aria-haspopup="dialog">' +
            '<span class="setting-label">笔记与划线</span>' +
            '<span class="setting-row-value">' + (annotationCount > 0 ? '共 ' + annotationCount + ' 条' : '暂无') + '</span>' +
          '</button>' +
          '<button type="button" class="setting-row setting-row--action" data-action="edit-color-names" aria-haspopup="dialog">' +
            '<span class="setting-label">划线分类名称</span>' +
            '<span class="setting-row-value">按颜色命名</span>' +
          '</button>' +
          '<button type="button" class="setting-row setting-row--action" data-action="backup" aria-haspopup="dialog">' +
            '<span class="setting-label">备份与恢复</span>' +
            '<span class="setting-row-value">导出 / 导入</span>' +
          '</button>' +
        '</div>' +
        '<div class="setting-foot">' +
          '<button type="button" class="text-link" data-action="reset-settings">恢复默认设置</button>' +
          '<span class="setting-tip">设置会自动保存在这台手机上</span>' +
        '</div>' +
      '</div>' +
    '</section>';
}

function openSettingsSheet() {
  showSheet('settings', settingsSheetHtml());
  refreshVoiceSelect();
  if (tts.isNative && typeof tts.refreshVoices === 'function') tts.refreshVoices();
}

// ---------- 笔记与划线列表（按颜色筛选 / 跳转正文；当前书或全部书籍） ----------

function annotationEditionOrder() {
  const order = {};
  let idx = 0;
  (app.manifest && app.manifest.books ? app.manifest.books : []).forEach(function (b) {
    (b.editions || []).forEach(function (e) {
      order[b.id + '\u0000' + e.id] = idx++;
    });
  });
  return order;
}

function currentBookAnnotationGroups() {
  return currentAnnotationGroups('book');
}

function currentAnnotationGroups(scope) {
  const all = scope === 'all';
  const bookId = readerCtx ? readerCtx.bookId : (app.state.last && app.state.last.bookId);
  if (!all && !bookId) return [];
  const list = all ? listAnnotations(app.state) : listAnnotations(app.state, bookId);
  return groupAnnotationsForList(list, { order: annotationEditionOrder() });
}

function openAnnotationsSheet(scope) {
  if (scope === 'all') {
    annotationScope = 'all';
  } else {
    if (!readerCtx) return;
    annotationScope = 'book';
  }
  annotationFilter = 'all';
  showSheet('annotations', annotationsSheetHtml());
}

function annotationsSheetHtml() {
  const all = annotationScope === 'all';
  const currentBook = readerCtx ? findBook(readerCtx.bookId) : null;
  const groups = currentAnnotationGroups(all ? 'all' : 'book');
  const counts = annotationColorCounts(groups);
  if (annotationFilter !== 'all' && !HIGHLIGHT_COLORS.includes(annotationFilter)) annotationFilter = 'all';
  const filtered = filterAnnotationGroups(groups, annotationFilter);
  const chips = [];
  chips.push('<button type="button" class="ann-filter' + (annotationFilter === 'all' ? ' is-active' : '') +
    '" data-action="annotation-filter" data-color="all" aria-pressed="' + (annotationFilter === 'all' ? 'true' : 'false') + '">' +
    '<span class="ann-filter-label">全部</span><span class="ann-filter-count">' + counts.all + '</span></button>');
  HIGHLIGHT_COLORS.forEach(function (id) {
    const active = annotationFilter === id;
    const empty = !counts[id];
    chips.push('<button type="button" class="ann-filter ann-filter--color' + (active ? ' is-active' : '') + (empty ? ' is-empty' : '') +
      '" data-action="annotation-filter" data-color="' + id + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
      '<span class="ann-filter-dot" data-color="' + id + '"></span>' +
      '<span class="ann-filter-label">' + esc(colorLabel(id)) + '</span>' +
      '<span class="ann-filter-count">' + counts[id] + '</span></button>');
  });
  const rows = filtered.map(function (g) {
    const b = findBook(g.bookId) || currentBook;
    const e = b ? findEdition(b, g.editionId) : null;
    const c = e ? e.chapters.find(function (x) { return x.n === g.chapter; }) : null;
    const metaParts = [];
    if (all) metaParts.push(b ? b.title : g.bookId);
    metaParts.push(
      e ? e.name : g.editionId,
      c ? c.label + '　' + c.name : ('第 ' + g.chapter + ' ' + (b ? bookUnit(b) : '章')),
      formatAnnotationParagraphs(g.paragraph, g.paragraphEnd)
    );
    return '<li class="ann-item">' +
      '<a class="ann-card" href="' + readHash(g.bookId, g.editionId, g.chapter, g.paragraph) + '" data-ann-id="' + esc(g.id) + '" data-color="' + esc(g.color) + '">' +
        '<span class="ann-dot" data-color="' + esc(g.color) + '" aria-hidden="true"></span>' +
        '<span class="ann-main">' +
          '<span class="ann-meta">' + esc(metaParts.filter(Boolean).join(' · ')) + '</span>' +
          '<span class="ann-quote" data-color="' + esc(g.color) + '">' + esc(g.exact) + '</span>' +
          (g.note ? '<span class="ann-note">' + esc(g.note) + '</span>' : '') +
        '</span>' +
        '<span class="ann-chevron" aria-hidden="true">' + icon('chevron') + '</span>' +
      '</a>' +
    '</li>';
  }).join('');
  let body = '';
  if (!groups.length) {
    body = '<p class="ann-empty">还没有划线或笔记。在正文选中文字后，点「划线」或「写笔记」。</p>';
  } else if (!filtered.length) {
    body = '<p class="ann-empty">这个颜色还没有划线，换一个颜色看看。</p>';
  } else {
    body = '<ol class="ann-list">' + rows + '</ol>';
  }
  const scopeName = all ? '全部书籍' : (currentBook ? currentBook.title : '');
  return '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
    '<section class="sheet sheet--annotations" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grab" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<h2 id="sheet-title">笔记与划线</h2>' +
        '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭笔记与划线">' + icon('close') + '</button>' +
      '</div>' +
      '<p class="sheet-sub">' + esc(scopeName) + ' · 共 ' + groups.length + ' 条</p>' +
      '<div class="sheet-body">' +
        (groups.length ? '<div class="ann-filters" role="group" aria-label="按颜色筛选">' + chips.join('') + '</div>' : '') +
        body +
      '</div>' +
    '</section>';
}

// ---------- 划线分类名称（给 5 种颜色起名字） ----------

function colorNamesSheetHtml() {
  const rows = HIGHLIGHT_COLORS.map(function (id) {
    const fallback = HIGHLIGHT_COLOR_LABELS[id];
    const value = highlightColorNames[id] || fallback;
    return '<label class="color-name-row">' +
      '<span class="color-name-dot" data-color="' + id + '" aria-hidden="true"></span>' +
      '<span class="color-name-default">' + esc(fallback) + '</span>' +
      '<input class="color-name-input" type="text" data-color="' + id + '" maxlength="' + HIGHLIGHT_COLOR_NAME_MAX +
        '" value="' + esc(value) + '" placeholder="' + esc(fallback) + '" aria-label="' + esc(fallback) + '分类名称" autocomplete="off">' +
    '</label>';
  }).join('');
  return '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
    '<section class="sheet sheet--color-names" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grab" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<h2 id="sheet-title">划线分类名称</h2>' +
        '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭分类名称">' + icon('close') + '</button>' +
      '</div>' +
      '<p class="sheet-sub">给 5 种划线颜色起名字（如 金句 / 疑问 / 素材）；留空使用默认色名</p>' +
      '<div class="sheet-body">' +
        '<div class="color-name-list">' + rows + '</div>' +
        '<div class="color-name-actions">' +
          '<button type="button" class="ghost-btn" data-action="reset-color-names">恢复默认</button>' +
          '<button type="button" class="primary-cta color-name-save" data-action="save-color-names">保存</button>' +
        '</div>' +
        '<p class="note-hint">分类名称只保存在本机，不随备份导出 / 导入。</p>' +
      '</div>' +
    '</section>';
}

function openColorNamesSheet() {
  showSheet('color-names', colorNamesSheetHtml());
}

function saveColorNamesFromSheet(resetDefaults) {
  const sheet = sheetRoot.querySelector('.sheet--color-names');
  const picked = {};
  HIGHLIGHT_COLORS.forEach(function (id) {
    const input = sheet ? sheet.querySelector('input[data-color="' + id + '"]') : null;
    picked[id] = resetDefaults ? HIGHLIGHT_COLOR_LABELS[id] : (input ? input.value : '');
  });
  highlightColorNames = writeHighlightColorNames(null, picked);
  annotationFilter = 'all';
  closeSheet();
  showToast(resetDefaults ? '已恢复默认分类名称' : '分类名称已保存');
}

// ---------- 全文搜索 ----------

const SEARCH_INDEX_URL = 'data/search-index.json';

function searchSheetHtml() {
  return '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
    '<section class="sheet sheet--search" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grab" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<h2 id="sheet-title">搜索</h2>' +
        '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭搜索">' + icon('close') + '</button>' +
      '</div>' +
      '<div class="search-box">' +
        '<span class="search-box-icon" aria-hidden="true">' + icon('search') + '</span>' +
        '<input id="search-input" class="search-input" type="search" placeholder="搜索全书正文（空格分隔多个词）" autocomplete="off" enterkeyhint="search" aria-label="搜索全书">' +
      '</div>' +
      '<div class="sheet-body search-body">' +
        '<div id="search-status" class="search-status" role="status" aria-live="polite"></div>' +
        '<ol id="search-results" class="search-results"></ol>' +
      '</div>' +
    '</section>';
}

function openSearchSheet() {
  searchQuery = '';
  showSheet('search', searchSheetHtml());
  const input = document.getElementById('search-input');
  if (input) {
    input.value = searchQuery;
    input.addEventListener('input', function () { onSearchInput(input.value); });
    // 在点击事件里同步聚焦，iOS WKWebView 下键盘才会稳定弹出
    input.focus();
  }
  ensureSearchIndex();
  updateSearchView();
  requestAnimationFrame(function () {
    if (sheetKind !== 'search') return;
    const current = document.getElementById('search-input');
    if (current && document.activeElement !== current) current.focus();
  });
}

function ensureSearchIndex() {
  if (app.searchIndex || app.searchLoading) return;
  app.searchLoading = true;
  app.searchError = '';
  fetch(SEARCH_INDEX_URL, { cache: 'no-cache' }).then(function (res) {
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }).then(function (data) {
    if (!data || !Array.isArray(data.books)) throw new Error('索引格式不对');
    app.searchIndex = data;
  }).catch(function (err) {
    app.searchError = (err && err.message) ? err.message : String(err);
  }).then(function () {
    app.searchLoading = false;
    if (sheetKind === 'search') updateSearchView();
  });
}

function highlightTextHtml(text, terms) {
  return highlightSegments(text, terms).map(function (seg) {
    return seg.hit ? '<mark class="search-hit">' + esc(seg.text) + '</mark>' : esc(seg.text);
  }).join('');
}

function onSearchInput(value) {
  searchQuery = String(value || '');
  if (searchDebounce) clearTimeout(searchDebounce);
  searchDebounce = setTimeout(function () {
    searchDebounce = 0;
    if (sheetKind === 'search') updateSearchView();
  }, 120);
}

function updateSearchView() {
  const statusEl = document.getElementById('search-status');
  const resultsEl = document.getElementById('search-results');
  if (!statusEl || !resultsEl) return;
  const q = searchQuery.trim();
  const terms = parseSearchTerms(searchQuery);
  if (!terms.length) {
    statusEl.textContent = app.searchError ? '搜索索引不可用' : (app.searchIndex ? '输入关键词开始搜索' : '正在加载搜索索引…');
    resultsEl.innerHTML = '';
    return;
  }
  if (app.searchError) {
    statusEl.innerHTML = '搜索索引不可用：' + esc(app.searchError) + '<br>请先在内容目录运行 build-data 生成 <code>data/search-index.json</code>。';
    resultsEl.innerHTML = '';
    return;
  }
  if (!app.searchIndex) {
    statusEl.textContent = '正在加载搜索索引…';
    resultsEl.innerHTML = '';
    return;
  }
  const results = searchContent(app.searchIndex, q, { limit: 80, perChapter: 5 });
  if (!results.length) {
    statusEl.textContent = '没有找到包含「' + q + '」的段落';
    resultsEl.innerHTML = '';
    return;
  }
  statusEl.textContent = '找到 ' + results.length + ' 条结果' + (results.length >= 80 ? '（仅显示前 80 条，请缩小关键词）' : '');
  resultsEl.innerHTML = results.map(function (r) {
    const meta = esc(r.bookTitle) + ' · ' + esc(r.editionName) + ' · ' + esc(r.chapterLabel) + (r.chapterName ? '　' + esc(r.chapterName) : '') + ' · 第 ' + (r.paragraph + 1) + ' 段';
    return '<li class="search-item"><a class="search-link" href="' + readHash(r.bookId, r.editionId, r.chapter, r.paragraph) + '">' +
      '<span class="search-meta">' + meta + '</span>' +
      '<span class="search-snippet">' + highlightTextHtml(r.snippet, terms) + '</span>' +
    '</a></li>';
  }).join('');
}

// ---------- 笔记 / 划线 ----------

function clearNativeSelection() {
  try {
    const sel = window.getSelection && window.getSelection();
    if (sel && sel.removeAllRanges) sel.removeAllRanges();
  } catch (err) { /* ignore */ }
}

// ---------- 选区操作条（Web / PWA / 原生菜单不可用时兜底） ----------

function readLastHighlightColor() {
  try {
    return normalizeHighlightColor(localStorage.getItem(HIGHLIGHT_LAST_COLOR_KEY) || '');
  } catch (err) {
    return DEFAULT_HIGHLIGHT_COLOR;
  }
}

function rememberHighlightColor(color) {
  const value = normalizeHighlightColor(color);
  lastHighlightColor = value;
  try {
    localStorage.setItem(HIGHLIGHT_LAST_COLOR_KEY, value);
  } catch (err) {
    // 隐私模式等写入失败时只保留本次会话内的默认色
  }
  return value;
}

function colorLabel(color) {
  return highlightColorLabel(color, highlightColorNames);
}

function syncSelectionBarColorLabels() {
  if (!selectionBarEl) return;
  selectionBarEl.querySelectorAll('.selection-swatch').forEach(function (btn) {
    const id = btn.getAttribute('data-color');
    const label = colorLabel(id) + '划线';
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  });
}

function ensureSelectionBar() {
  if (selectionBarEl) return selectionBarEl;
  selectionBarEl = document.createElement('div');
  selectionBarEl.className = 'selection-bar';
  selectionBarEl.id = 'selection-bar';
  selectionBarEl.setAttribute('role', 'region');
  selectionBarEl.setAttribute('aria-label', '划线操作');
  selectionBarEl.hidden = true;
  const swatches = HIGHLIGHT_COLORS.map(function (id) {
    const label = colorLabel(id);
    return '<button type="button" class="selection-swatch" data-action="selection-hl" data-color="' + id +
      '" aria-label="' + esc(label) + '划线" title="' + esc(label) + '划线" disabled></button>';
  }).join('');
  selectionBarEl.innerHTML =
    '<div class="selection-bar-info">' +
      '<span class="selection-bar-status" id="selection-bar-status" aria-live="polite"></span>' +
    '</div>' +
    '<div class="selection-bar-actions">' +
      '<div class="selection-swatches" role="group" aria-label="选择划线颜色">' + swatches + '</div>' +
      '<button type="button" class="selection-btn" data-action="selection-copy" disabled>复制</button>' +
      '<button type="button" class="selection-btn" data-action="selection-note" disabled>写笔记</button>' +
    '</div>';
  // 点工具条按钮时不让系统把选区收起，并给 selectionchange 一个宽限期：
  // 否则系统会在 click 之前清掉选区，待保存的 pendingSelection 就丢了。
  const holdSelection = function (e) {
    if (e.target && e.target.closest && e.target.closest('[data-action]')) {
      e.preventDefault();
      selectionBarGuardUntil = Date.now() + 450;
    }
  };
  selectionBarEl.addEventListener('pointerdown', holdSelection);
  selectionBarEl.addEventListener('mousedown', holdSelection);
  document.body.appendChild(selectionBarEl);
  return selectionBarEl;
}

// 当前系统选区概况：是否有非空选区、选区是否落在正文内（用于区分「未选中」与「选了但不合法」）
function selectionFlags() {
  const sel = window.getSelection ? window.getSelection() : null;
  const selectionPresent = !!(sel && !sel.isCollapsed && sel.rangeCount);
  let inBody = false;
  if (selectionPresent) {
    const body = document.querySelector('.chapter-body');
    const range = sel.getRangeAt(0);
    inBody = !!(body && range && body.contains(range.commonAncestorContainer));
  }
  return { selectionPresent: selectionPresent, inBody: inBody };
}

function renderSelectionBar(flags, hasSelection) {
  if (!readerCtx || nativeMenuReady || !highlightAllowed(readerTextMode()) || !hasSelection) {
    hideSelectionBar();
    return;
  }
  const bar = ensureSelectionBar();
  syncSelectionBarColorLabels();
  const state = selectionBarState(pendingSelection, flags || { selectionPresent: false, inBody: false });
  bar.hidden = false;
  document.body.classList.add('selection-bar-open');
  bar.classList.toggle('is-ready', state.kind === 'valid');
  bar.classList.toggle('is-invalid', state.kind === 'invalid');
  const status = document.getElementById('selection-bar-status');
  if (status) status.textContent = state.text;
  bar.querySelectorAll('button[data-action="selection-copy"], button[data-action="selection-note"], button[data-action="selection-hl"]').forEach(function (btn) {
    btn.disabled = !state.canAct;
  });
}

function hideSelectionBar() {
  if (selectionBarEl) selectionBarEl.hidden = true;
  document.body.classList.remove('selection-bar-open');
}

function clearPendingSelection() {
  if (pendingSelectionClearTimer) {
    clearTimeout(pendingSelectionClearTimer);
    pendingSelectionClearTimer = 0;
  }
  pendingSelection = null;
  lastValidSelection = null;
  lastValidSelectionAt = 0;
}

// 原生菜单动作 / 工具条动作完成后清掉选区与暂存选区
function clearSelectionState() {
  clearPendingSelection();
  selectionBarGuardUntil = 0;
  hideSelectionBar();
  clearNativeSelection();
}

function updateSelectionFromSystem() {
  if (Date.now() < selectionBarGuardUntil) {
    scheduleSelectionSync(selectionBarGuardUntil - Date.now() + 80);
    return;
  }
  const inPanel = !sheetRoot.hidden || !popoverEl.hidden || relationPopoverOpen;
  const flags = selectionFlags();
  if (flags.selectionPresent) {
    const sel = selectionContext();
    if (sel) {
      pendingSelection = sel;
      lastValidSelection = sel;
      lastValidSelectionAt = Date.now();
      if (pendingSelectionClearTimer) {
        clearTimeout(pendingSelectionClearTimer);
        pendingSelectionClearTimer = 0;
      }
    } else {
      pendingSelection = null;
    }
    if (inPanel || !flags.inBody) { hideSelectionBar(); return; }
    if (nativeMenuReady || !highlightAllowed(readerTextMode())) { hideSelectionBar(); return; }
    renderSelectionBar(flags, true);
    return;
  }
  // 选区已收起：可能是点了原生菜单 / 工具条按钮，也可能是普通点击取消选区。
  // 保留最近一次合法选区一小段时间，等原生菜单回调读完 pendingSelection 再清掉。
  if (lastValidSelection && Date.now() - lastValidSelectionAt <= 800) {
    pendingSelection = lastValidSelection;
    if (!pendingSelectionClearTimer) {
      pendingSelectionClearTimer = setTimeout(function () {
        pendingSelectionClearTimer = 0;
        if (!selectionFlags().selectionPresent) clearPendingSelection();
      }, 850);
    }
  } else {
    pendingSelection = null;
    lastValidSelection = null;
  }
  hideSelectionBar();
}

let selectionSyncTimer = 0;
function scheduleSelectionSync(delay) {
  if (selectionSyncTimer) clearTimeout(selectionSyncTimer);
  selectionSyncTimer = setTimeout(function () {
    selectionSyncTimer = 0;
    updateSelectionFromSystem();
  }, delay);
}

// 普通阅读里的任意正文选区都同步：原生 App 用于系统菜单动作，Web / Android 显示底部工具条
function onSelectionChange() {
  scheduleSelectionSync(70);
}

// 把正文 DOM 的边界点 (node, offset) 映射为原始段落字符串（\n 渲染为 <br>）的下标。
function rawOffsetForPoint(root, targetNode, targetOffset) {
  let pos = 0;
  let result = null;
  function advance(node) {
    if (!node) return 0;
    if (node.nodeType === 3) return node.data.length;
    if (node.nodeType === 1) {
      if (node.tagName === 'BR') return 1;
      let n = 0;
      for (let i = 0; i < node.childNodes.length; i++) n += advance(node.childNodes[i]);
      return n;
    }
    return 0;
  }
  function contains(node, target) {
    return node === target || !!(node.contains && node.contains(target));
  }
  function walk(node) {
    if (result !== null) return;
    if (node === targetNode) {
      if (node.nodeType === 3) {
        result = pos + Math.max(0, Math.min(targetOffset, node.data.length));
        return;
      }
      if (node.nodeType === 1) {
        if (node.tagName === 'BR') { result = pos; return; }
        if (targetOffset <= 0) { result = pos; return; }
        const kids = node.childNodes;
        const count = Math.min(targetOffset, kids.length);
        for (let i = 0; i < count; i++) {
          const ch = kids[i];
          if (ch.nodeType === 1 && ch.tagName === 'BR') pos += 1;
          else pos += advance(ch);
        }
        result = pos;
        return;
      }
    }
    if (node.nodeType === 3) { pos += node.data.length; return; }
    if (node.nodeType === 1) {
      if (node.tagName === 'BR') { pos += 1; return; }
      if (!contains(node, targetNode)) { pos += advance(node); return; }
      for (let i = 0; i < node.childNodes.length && result === null; i++) walk(node.childNodes[i]);
    }
  }
  walk(root);
  return result;
}

function annotationRootFor(node) {
  const el = node && node.nodeType === 1 ? node : (node ? node.parentElement : null);
  if (!el) return null;
  const orig = el.closest('.para-orig');
  if (orig) {
    const pair = orig.closest('.para-pair[data-p]');
    if (pair) return { root: orig, paragraph: Number(pair.dataset.p) };
  }
  const p = el.closest('p[data-p]');
  if (p) return { root: p, paragraph: Number(p.dataset.p) };
  return null;
}

function selectionSegments(sel) {
  if (!sel) return [];
  const valid = function (s) {
    return !!(s && Number.isInteger(s.paragraph) && s.paragraph >= 0 && Number.isInteger(s.start) && Number.isInteger(s.end)
      && s.start >= 0 && s.end > s.start && typeof s.exact === 'string');
  };
  if (Array.isArray(sel.segments) && sel.segments.length) {
    return sel.segments.filter(valid).map(function (s) {
      return { paragraph: s.paragraph, start: s.start, end: s.end, exact: s.exact };
    });
  }
  return valid(sel) ? [{ paragraph: sel.paragraph, start: sel.start, end: sel.end, exact: sel.exact }] : [];
}

// 选区快照：同段内为 1 段；跨段拖动时按段落拆成多段（同段多选仍保持原结构）。
// 返回 { paragraph, start, end, exact, segments: [{ paragraph, start, end, exact }] } 或 null。
function selectionContext() {
  if (!readerCtx || readerTextMode() === 'plain') return null;
  const sel = window.getSelection ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const body = document.querySelector('.chapter-body');
  if (!body) return null;
  const range = sel.getRangeAt(0);
  if (!body.contains(range.commonAncestorContainer)) return null;
  const startInfo = annotationRootFor(range.startContainer);
  const endInfo = annotationRootFor(range.endContainer);
  if (!startInfo || !endInfo) return null;
  if (!body.contains(startInfo.root) || !body.contains(endInfo.root)) return null;
  if (startInfo.paragraph > endInfo.paragraph) return null;
  const rawStart = rawOffsetForPoint(startInfo.root, range.startContainer, range.startOffset);
  const rawEnd = rawOffsetForPoint(endInfo.root, range.endContainer, range.endOffset);
  if (!Number.isInteger(rawStart) || !Number.isInteger(rawEnd) || rawStart < 0 || rawEnd < 0) return null;
  const paragraphs = readerCtx.paragraphs || [];
  const segments = [];
  for (let p = startInfo.paragraph; p <= endInfo.paragraph; p++) {
    const raw = paragraphs[p];
    if (typeof raw !== 'string') return null;
    const from = p === startInfo.paragraph ? rawStart : 0;
    const to = p === endInfo.paragraph ? rawEnd : raw.length;
    let s = Math.max(0, Math.min(raw.length, from));
    let e = Math.max(0, Math.min(raw.length, to));
    // 去掉段首 / 段尾空白（含换行），避免高亮里带出额外的 <br>
    while (s < e && /\s/.test(raw[s])) s++;
    while (e > s && /\s/.test(raw[e - 1])) e--;
    if (e <= s) continue;
    const exact = raw.slice(s, e);
    if (!exact.trim()) continue;
    segments.push({ paragraph: p, start: s, end: e, exact: exact });
  }
  if (!segments.length) return null;
  const first = segments[0];
  const last = segments[segments.length - 1];
  return {
    paragraph: first.paragraph,
    start: first.start,
    end: last.end,
    exact: segments.map(function (s) { return s.exact; }).join('\n'),
    segments: segments,
  };
}

function findAnnotationForSegment(seg) {
  if (!readerCtx || !seg) return null;
  return listAnnotations(app.state, readerCtx.bookId, readerCtx.editionId).find(function (a) {
    return a.chapter === readerCtx.n && a.paragraph === seg.paragraph && a.start === seg.start && a.end === seg.end;
  }) || null;
}

// 当前选区若与已有划线完全一致（单段单条，或跨段整组）则返回代表记录。
function findAnnotationAtSelection(sel) {
  if (!readerCtx) return null;
  const segs = selectionSegments(sel);
  if (!segs.length) return null;
  const matches = segs.map(findAnnotationForSegment);
  if (matches.some(function (a) { return !a; })) return null;
  if (segs.length === 1) return matches[0];
  const gid = matches[0].groupId || '';
  if (!gid) return null;
  return matches.every(function (a) { return a.groupId === gid; }) ? matches[0] : null;
}

function groupAnnotationsFor(a) {
  if (!a) return [];
  const list = annotationsInGroup(app.state, a);
  return list && list.length ? list : [a];
}

function newAnnotationGroupId() {
  return 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// 新划线保存后的「撤销」：单段删这一条，跨段删整组；不关任何面板。
function undoNewAnnotation(id) {
  const a = findAnnotation(app.state, id);
  if (!a) return;
  const sameChapter = !!(readerCtx && readerCtx.bookId === a.bookId && readerCtx.editionId === a.editionId && readerCtx.n === a.chapter);
  const anchor = sameChapter ? scrollAnchor() : null;
  if (!removeAnnotationGroup(app.state, id)) return;
  saveState(app.state);
  if (sameChapter) rerenderChapterBody(anchor);
  showToast('已撤销划线');
}

// 保存划线（单段或跨段）：单段一条记录；跨段按段落拆成多条，用 groupId 关联。
// 同一组共用同一 color；旧记录 / 缺省为 amber。
function addHighlightFromSelection(sel, note, color) {
  if (!readerCtx || !sel) return null;
  const segs = selectionSegments(sel);
  if (!segs.length) return null;
  const anchor = scrollAnchor();
  const noteValue = note || '';
  const colorValue = rememberHighlightColor(color || lastHighlightColor);
  let saved = null;
  if (segs.length === 1) {
    const seg = segs[0];
    const existing = findAnnotationForSegment(seg);
    if (existing) {
      // 已有划线只更新笔记，保留原颜色
      saved = setAnnotationNote(app.state, existing.id, noteValue || existing.note || '');
    } else {
      saved = addAnnotation(app.state, {
        bookId: readerCtx.bookId,
        editionId: readerCtx.editionId,
        chapter: readerCtx.n,
        paragraph: seg.paragraph,
        start: seg.start,
        end: seg.end,
        exact: seg.exact,
        note: noteValue,
        color: colorValue,
      });
    }
  } else {
    const duplicate = findAnnotationAtSelection(sel);
    if (duplicate) {
      groupAnnotationsFor(duplicate).forEach(function (a) {
        const updated = setAnnotationNote(app.state, a.id, noteValue || a.note || '');
        if (updated) saved = updated;
      });
    } else {
      const groupId = newAnnotationGroupId();
      // 新笔记留空时，若选区里已有带笔记的旧记录，沿用那条笔记，保证整组一致
      let groupNote = noteValue;
      if (!groupNote) {
        for (let i = 0; i < segs.length; i++) {
          const hit = findAnnotationForSegment(segs[i]);
          if (hit && hit.note) { groupNote = hit.note; break; }
        }
      }
      segs.forEach(function (seg) {
        let a = findAnnotationForSegment(seg);
        if (a) {
          a.groupId = groupId;
          a.color = colorValue;
          if (groupNote) a.note = groupNote;
          a.updatedAt = Date.now();
        } else {
          a = addAnnotation(app.state, {
            bookId: readerCtx.bookId,
            editionId: readerCtx.editionId,
            chapter: readerCtx.n,
            paragraph: seg.paragraph,
            start: seg.start,
            end: seg.end,
            exact: seg.exact,
            note: groupNote,
            color: colorValue,
            groupId: groupId,
          });
        }
        if (a && !saved) saved = a;
      });
    }
  }
  if (!saved) return null;
  saveState(app.state);
  rerenderChapterBody(anchor);
  return saved;
}

// 保存选区为划线（原生系统菜单「划线」与底部工具条色点共用）：
// 原生菜单用上次用过的颜色（默认 amber）；底部工具条点哪个色点就用哪个颜色。
// 重复区间提示可查看，新划线 toast 可撤销。
function triggerHighlightSelection(sel, color) {
  if (!readerCtx || !sel) return;
  const existing = findAnnotationAtSelection(sel);
  if (existing) {
    clearSelectionState();
    showToast('这段文字已经划线 · 点此查看', function () {
      openHighlightActionsSheet(existing.id);
    }, 5000);
    return;
  }
  const a = addHighlightFromSelection(sel, '', color || lastHighlightColor);
  clearSelectionState();
  if (a) showToast('已划线 · 点此撤销', function () { undoNewAnnotation(a.id); }, 5000);
}

// 换色：整组同步，记住为下次默认色；操作面板保持打开并更新选中态 / 引用色条
function recolorAnnotation(annotationId, color) {
  const existing = findAnnotation(app.state, annotationId);
  if (!existing) return;
  const value = normalizeHighlightColor(color);
  if (normalizeHighlightColor(existing.color) === value) return;
  const group = groupAnnotationsFor(existing);
  const sameChapter = !!(readerCtx && readerCtx.bookId === existing.bookId && readerCtx.editionId === existing.editionId && readerCtx.n === existing.chapter);
  const anchor = sameChapter ? scrollAnchor() : null;
  group.forEach(function (a) { setAnnotationColor(app.state, a.id, value); });
  saveState(app.state);
  rememberHighlightColor(value);
  if (sameChapter) rerenderChapterBody(anchor);
  const sheet = sheetRoot.querySelector('.sheet--hl-actions');
  if (sheet) {
    const quote = sheet.querySelector('.note-quote');
    if (quote) quote.setAttribute('data-color', value);
    sheet.querySelectorAll('[data-action="hl-color"]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-color') === value ? 'true' : 'false');
    });
  }
}

function triggerNoteForSelection(sel) {
  if (!readerCtx || !sel) return;
  openNoteSheet(sel, null);
}

// 原生系统选区菜单「划线 / 写笔记」回调入口（SelectionMenuPlugin.swift 调用）
window.__selectionMenuAction = function (action) {
  if (!readerCtx || (action !== 'highlight' && action !== 'note')) return;
  if (!highlightAllowed(readerTextMode())) {
    showToast(HIGHLIGHT_PLAIN_TOAST);
    return;
  }
  const sel = pendingSelection || selectionContext();
  if (!sel) {
    showToast('请在原文段落内选择文字');
    return;
  }
  if (action === 'note') triggerNoteForSelection(sel);
  else triggerHighlightSelection(sel, lastHighlightColor);
};

// 原生菜单增强是否安装成功：成功走系统菜单（保留拷贝 / 查询），失败/不支持则用底部工具条兜底
function initNativeSelectionMenu() {
  if (!selectionMenu.isNative) {
    nativeMenuReady = false;
    return;
  }
  selectionMenu.hasNativeMenu().then(function (ok) {
    nativeMenuReady = !!ok;
    if (!nativeMenuReady && selectionFlags().selectionPresent) updateSelectionFromSystem();
  });
}

let nativeActionsEnabled = null;
function syncSelectionMenuActions() {
  if (!selectionMenu.isNative) return;
  const enabled = !!readerCtx && highlightAllowed(readerTextMode());
  if (enabled === nativeActionsEnabled) return;
  nativeActionsEnabled = enabled;
  selectionMenu.setActionsEnabled(enabled);
}

// 点已有高亮：弹出「写笔记 / 复制 / 删除」操作面板
function openHighlightActionsSheet(annotationId) {
  const existing = findAnnotation(app.state, annotationId);
  if (!existing) { showToast('没有找到这条划线'); return; }
  const group = groupAnnotationsFor(existing);
  const quote = group.map(function (a) { return a.exact; }).join('\n');
  const note = existing.note || (group.find(function (a) { return a.note; }) || {}).note || '';
  const color = normalizeHighlightColor(existing.color);
  const b = findBook(existing.bookId);
  const e = b ? findEdition(b, existing.editionId) : null;
  const c = e ? e.chapters.find(function (x) { return x.n === existing.chapter; }) : null;
  const locationLabel = (b ? b.title : existing.bookId) + ' · ' +
    (c ? c.label + '　' + c.name : ('第 ' + existing.chapter + ' ' + (b ? bookUnit(b) : '章')));
  const colorDots = HIGHLIGHT_COLORS.map(function (id) {
    const label = colorLabel(id);
    return '<button type="button" class="hl-color-dot" data-action="hl-color" data-id="' + esc(existing.id) +
      '" data-color="' + id + '" aria-label="' + esc(label) + '" title="' + esc(label) + '" aria-pressed="' +
      (id === color ? 'true' : 'false') + '"></button>';
  }).join('');
  hideSelectionBar();
  showSheet('hl-actions',
    '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
    '<section class="sheet sheet--hl-actions" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grab" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<h2 id="sheet-title">划线</h2>' +
        '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭划线操作">' + icon('close') + '</button>' +
      '</div>' +
      '<p class="sheet-sub">' + esc(locationLabel) + '</p>' +
      '<div class="sheet-body">' +
        '<blockquote class="note-quote" data-color="' + esc(color) + '">' + esc(quote) + '</blockquote>' +
        (note ? '<div class="hl-note-card"><span class="hl-note-label">笔记</span><p class="hl-note-preview">' + esc(note) + '</p></div>' : '') +
        '<div class="hl-color-row">' +
          '<span class="hl-color-label">划线颜色</span>' +
          '<div class="hl-color-picker" role="group" aria-label="划线颜色">' + colorDots + '</div>' +
        '</div>' +
        '<div class="hl-action-list">' +
          '<div class="hl-action-group">' +
            '<button type="button" class="hl-action-row" data-action="hl-edit-note" data-id="' + esc(existing.id) + '">' +
              '<span class="hl-action-ico">' + icon('edit') + '</span>' +
              '<span class="hl-action-text">' + (note ? '编辑笔记' : '写笔记') + '</span>' +
            '</button>' +
            '<button type="button" class="hl-action-row" data-action="hl-copy" data-id="' + esc(existing.id) + '">' +
              '<span class="hl-action-ico">' + icon('copy') + '</span>' +
              '<span class="hl-action-text">复制</span>' +
            '</button>' +
          '</div>' +
          '<div class="hl-action-group">' +
            '<button type="button" class="hl-action-row hl-action-row--danger" data-action="hl-delete" data-id="' + esc(existing.id) + '">' +
              '<span class="hl-action-ico">' + icon('trash') + '</span>' +
              '<span class="hl-action-text">删除划线</span>' +
            '</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</section>');
}

function noteSheetHtml(quote, note, locationLabel, isExisting, color) {
  const colorValue = normalizeHighlightColor(color);
  const colorDots = HIGHLIGHT_COLORS.map(function (id) {
    const label = colorLabel(id);
    return '<button type="button" class="hl-color-dot" data-action="note-color" data-color="' + id +
      '" aria-label="' + esc(label) + '" title="' + esc(label) + '" aria-pressed="' + (id === colorValue ? 'true' : 'false') + '"></button>';
  }).join('');
  return '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
    '<section class="sheet sheet--note" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grab" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<h2 id="sheet-title">' + (isExisting ? '编辑笔记' : '写笔记') + '</h2>' +
        '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭笔记">' + icon('close') + '</button>' +
      '</div>' +
      '<p class="sheet-sub">' + esc(locationLabel) + '</p>' +
      '<div class="sheet-body">' +
        '<blockquote class="note-quote" data-color="' + esc(colorValue) + '">' + esc(quote) + '</blockquote>' +
        '<div class="hl-color-row">' +
          '<span class="hl-color-label">划线颜色</span>' +
          '<div class="hl-color-picker" role="group" aria-label="划线颜色">' + colorDots + '</div>' +
        '</div>' +
        '<label class="note-label" for="note-text">笔记</label>' +
        '<textarea id="note-text" class="note-input" rows="4" maxlength="4000" placeholder="写点笔记（可留空，只保留划线）…" aria-label="笔记内容">' + esc(note) + '</textarea>' +
        '<div class="note-actions">' +
          (isExisting ? '<button type="button" class="note-delete-btn" data-action="delete-note">删除这条划线</button>' : '') +
          '<button type="button" class="primary-cta note-save-btn" data-action="save-note">保存</button>' +
        '</div>' +
        '<p class="note-hint">笔记和划线只保存在本机，可通过「备份与恢复」导出 / 导入。</p>' +
      '</div>' +
    '</section>';
}

function openNoteSheet(selection, annotationId) {
  let quote = '';
  let note = '';
  let locationLabel = '';
  let existing = null;
  let quoteColor = lastHighlightColor;
  if (annotationId) {
    existing = findAnnotation(app.state, annotationId);
    if (!existing) { showToast('没有找到这条划线'); return; }
    const group = groupAnnotationsFor(existing);
    quote = group.map(function (a) { return a.exact; }).join('\n');
    note = existing.note || (group.find(function (a) { return a.note; }) || {}).note || '';
    quoteColor = normalizeHighlightColor(existing.color);
    const b = findBook(existing.bookId);
    const e = b ? findEdition(b, existing.editionId) : null;
    const c = e ? e.chapters.find(function (x) { return x.n === existing.chapter; }) : null;
    locationLabel = (b ? b.title : existing.bookId) + ' · ' + (c ? c.label + '　' + c.name : ('第 ' + existing.chapter + ' ' + (b ? bookUnit(b) : '章')));
  } else if (selection) {
    if (!readerCtx) return;
    const b = findBook(readerCtx.bookId);
    const e = b ? findEdition(b, readerCtx.editionId) : null;
    const c = e ? e.chapters.find(function (x) { return x.n === readerCtx.n; }) : null;
    quote = selection.exact;
    locationLabel = (b ? b.title : '') + ' · ' + (c ? c.label + '　' + c.name : '');
  } else {
    return;
  }
  noteEditorState = { selection: selection || null, annotationId: annotationId || null, color: normalizeHighlightColor(quoteColor) };
  clearSelectionState();
  showSheet('note', noteSheetHtml(quote, note, locationLabel, !!existing, quoteColor));
  const ta = document.getElementById('note-text');
  if (ta) ta.focus();
  requestAnimationFrame(function () {
    const current = document.getElementById('note-text');
    if (current && document.activeElement !== current) current.focus();
  });
}

function saveNoteFromSheet() {
  if (!noteEditorState) return;
  const ta = document.getElementById('note-text');
  const note = ta ? ta.value : '';
  const editor = noteEditorState;
  let saved = null;
  let createdNew = false;
  if (editor.annotationId) {
    const existing = findAnnotation(app.state, editor.annotationId);
    if (!existing) { showToast('没有找到这条划线'); closeSheet(); return; }
    // 跨段划线：笔记同步到整组记录
    groupAnnotationsFor(existing).forEach(function (a) {
      const updated = setAnnotationNote(app.state, a.id, note);
      if (a.id === existing.id && updated) saved = updated;
    });
    if (!saved) saved = existing;
    saveState(app.state);
    const anchor = scrollAnchor();
    if (readerCtx && readerCtx.bookId === existing.bookId && readerCtx.editionId === existing.editionId && readerCtx.n === existing.chapter) {
      rerenderChapterBody(anchor);
    }
  } else if (editor.selection) {
    createdNew = !findAnnotationAtSelection(editor.selection);
    saved = addHighlightFromSelection(editor.selection, note, normalizeHighlightColor(editor.color || lastHighlightColor));
  }
  if (!saved) { showToast('保存失败，请重新选择文字'); return; }
  noteEditorState = null;
  closeSheet();
  if (createdNew) {
    showToast(saved.note ? '笔记已保存 · 点此撤销' : '已划线 · 点此撤销', function () { undoNewAnnotation(saved.id); }, 5000);
  } else {
    showToast(saved.note ? '笔记已保存' : (editor.annotationId ? '已清除笔记（保留划线）' : '已划线'));
  }
}

// 删除划线后可在 toast 里撤销：恢复整组记录（id / 笔记 / 颜色 / groupId 原样保留）
function restoreDeletedAnnotations(records) {
  if (!Array.isArray(records) || !records.length) return;
  const first = records[0];
  const sameChapter = !!(readerCtx && readerCtx.bookId === first.bookId && readerCtx.editionId === first.editionId && readerCtx.n === first.chapter);
  const anchor = sameChapter ? scrollAnchor() : null;
  let restored = 0;
  records.forEach(function (rec) {
    if (!rec || findAnnotation(app.state, rec.id)) return;
    const a = addAnnotation(app.state, {
      id: rec.id,
      bookId: rec.bookId,
      editionId: rec.editionId,
      chapter: rec.chapter,
      paragraph: rec.paragraph,
      start: rec.start,
      end: rec.end,
      exact: rec.exact,
      note: rec.note,
      color: rec.color,
      groupId: rec.groupId,
      createdAt: rec.createdAt,
    });
    if (a) restored++;
  });
  if (!restored) return;
  saveState(app.state);
  if (sameChapter) rerenderChapterBody(anchor);
  showToast(restored > 1 ? '已恢复整组划线' : '已恢复划线');
}

function removeAnnotationAndRefresh(id) {
  const a = findAnnotation(app.state, id);
  if (!a) { closeSheet(); return; }
  const group = groupAnnotationsFor(a).map(function (x) { return Object.assign({}, x); });
  const sameChapter = !!(readerCtx && readerCtx.bookId === a.bookId && readerCtx.editionId === a.editionId && readerCtx.n === a.chapter);
  const anchor = sameChapter ? scrollAnchor() : null;
  if (removeAnnotationGroup(app.state, id)) {
    saveState(app.state);
    if (sameChapter) rerenderChapterBody(anchor);
    showToast(group.length > 1 ? '已删除整组划线 · 点此撤销' : '已删除划线 · 点此撤销', function () {
      restoreDeletedAnnotations(group);
    }, 5000);
  }
  noteEditorState = null;
  closeSheet();
}

// ---------- 书签 / 备份与恢复 ----------

function bookmarkParagraphs() {
  if (!readerCtx) return [];
  if (readerTextMode() !== 'original' && readerCtx.plainParagraphs && readerCtx.plainParagraphs.length) {
    return readerCtx.plainParagraphs;
  }
  return readerCtx.paragraphs || [];
}

function paragraphExcerpt(paragraphs, idx) {
  const raw = Array.isArray(paragraphs) ? (paragraphs[idx] || '') : '';
  const clean = stripSpeechAnnotations(raw).replace(/\s+/g, ' ').trim();
  return clean.length > 64 ? clean.slice(0, 64) + '…' : clean;
}

function openBookmarksSheet() {
  if (!readerCtx) return;
  const book = findBook(readerCtx.bookId);
  const edition = book ? findEdition(book, readerCtx.editionId) : null;
  if (!book || !edition) return;
  const marks = listBookmarks(app.state, book.id, edition.id);
  const p = currentParagraphFromScroll();
  const currentKey = bookmarkKey({
    bookId: book.id, editionId: edition.id, chapter: readerCtx.n, paragraph: p,
  });
  const hasCurrent = marks.some(function (b) { return bookmarkKey(b) === currentKey; });
  const rows = marks.map(function (b) {
    const ch = edition.chapters.find(function (c) { return c.n === b.chapter; });
    const chapLabel = ch ? ch.label + '　' + ch.name : '第 ' + b.chapter + ' ' + bookUnit(book);
    return '<li class="bookmark-item">' +
      '<a class="bookmark-link" href="' + readHash(book.id, edition.id, b.chapter, b.paragraph) + '">' +
        '<span class="bookmark-chap">' + esc(chapLabel) + '</span>' +
        '<span class="bookmark-text">' + esc(b.text || ('第 ' + (b.paragraph + 1) + ' 段')) + '</span>' +
      '</a>' +
      '<button type="button" class="bookmark-del" data-action="remove-bookmark" data-key="' + esc(bookmarkKey(b)) + '" aria-label="删除这个书签">' + icon('close') + '</button>' +
    '</li>';
  }).join('');
  showSheet('bookmarks',
    '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
    '<section class="sheet sheet--bookmarks" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grab" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<h2 id="sheet-title">书签</h2>' +
        '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭书签">' + icon('close') + '</button>' +
      '</div>' +
      '<p class="sheet-sub">' + esc(book.title) + ' · ' + esc(edition.name) + '</p>' +
      '<div class="sheet-body">' +
        '<button type="button" class="ghost-btn bookmark-add-btn" data-action="add-bookmark"' + (hasCurrent ? ' disabled' : '') + '>' +
          (hasCurrent ? '当前段落已在书签中' : '添加当前位置书签') +
        '</button>' +
        (marks.length
          ? '<ol class="bookmark-list">' + rows + '</ol>'
          : '<p class="bookmark-empty">还没有书签。读到想记住的地方，点这里添加当前段落。</p>') +
      '</div>' +
    '</section>');
}

function addCurrentBookmark() {
  if (!readerCtx) return;
  const p = currentParagraphFromScroll();
  const book = findBook(readerCtx.bookId);
  const edition = book ? findEdition(book, readerCtx.editionId) : null;
  const chapter = edition ? edition.chapters.find(function (c) { return c.n === readerCtx.n; }) : null;
  const b = addBookmark(app.state, {
    bookId: readerCtx.bookId,
    editionId: readerCtx.editionId,
    chapter: readerCtx.n,
    paragraph: p,
    text: paragraphExcerpt(bookmarkParagraphs(), p),
  });
  if (!b) { showToast('添加书签失败'); return; }
  saveState(app.state);
  showToast('已添加书签 · ' + (chapter ? chapter.label : '第 ' + readerCtx.n + ' ' + readerUnit()) + ' 第 ' + (p + 1) + ' 段');
  openBookmarksSheet();
}

function backupStats() {
  const progress = app.state.progress && typeof app.state.progress === 'object' ? app.state.progress : {};
  let read = 0;
  for (const entry of Object.values(progress)) {
    if (entry && Array.isArray(entry.read)) read += entry.read.length;
  }
  const marks = Array.isArray(app.state.bookmarks) ? app.state.bookmarks.length : 0;
  const annotations = Array.isArray(app.state.annotations) ? app.state.annotations.length : 0;
  return { read: read, marks: marks, annotations: annotations };
}

function backupSheetHtml() {
  const stats = backupStats();
  return '<div class="sheet-backdrop" data-action="close-sheet"></div>' +
    '<section class="sheet sheet--backup" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="sheet-grab" aria-hidden="true"></div>' +
      '<div class="sheet-head">' +
        '<h2 id="sheet-title">备份与恢复</h2>' +
        '<button type="button" class="icon-btn" data-action="close-sheet" aria-label="关闭备份与恢复">' + icon('close') + '</button>' +
      '</div>' +
      '<div class="sheet-body">' +
        '<p class="backup-lead">阅读进度、已读标记、书签与笔记/划线只保存在这台设备上。导出备份后，可在另一台设备（浏览器或原生 App）导入合并。</p>' +
        '<div class="settings-group">' +
          '<div class="setting-row"><span class="setting-label">已读章节</span><span class="backup-stat">' + stats.read + '</span></div>' +
          '<div class="setting-row"><span class="setting-label">书签</span><span class="backup-stat">' + stats.marks + '</span></div>' +
          '<div class="setting-row"><span class="setting-label">笔记 / 划线</span><span class="backup-stat">' + stats.annotations + '</span></div>' +
        '</div>' +
        '<div class="settings-group settings-group--gap">' +
          '<button type="button" class="setting-row setting-row--action" data-action="export-backup">' +
            '<span class="setting-label">导出备份文件</span><span class="setting-row-value">.json</span>' +
          '</button>' +
          '<button type="button" class="setting-row setting-row--action" data-action="copy-backup">' +
            '<span class="setting-label">复制备份文本</span><span class="setting-row-value">粘贴到别处导入</span>' +
          '</button>' +
          '<button type="button" class="setting-row setting-row--action" data-action="pick-backup-file">' +
            '<span class="setting-label">导入备份文件</span><span class="setting-row-value">合并到当前进度</span>' +
          '</button>' +
        '</div>' +
        '<input type="file" id="backup-file-input" accept=".json,application/json,text/plain" hidden>' +
        '<details class="backup-paste">' +
          '<summary>粘贴备份文本导入</summary>' +
          '<textarea id="backup-paste-text" class="backup-textarea" rows="4" placeholder="在这里粘贴备份的 JSON 文本"></textarea>' +
          '<button type="button" class="ghost-btn backup-import-btn" data-action="import-backup-text">导入这段备份</button>' +
        '</details>' +
        '<p class="backup-note">导入只合并已读、阅读位置、书签与笔记/划线，不会覆盖本机外观设置，也不会删除已有记录；旧版（v1）备份仍可导入。</p>' +
      '</div>' +
    '</section>';
}

function openBackupSheet() {
  showSheet('backup', backupSheetHtml());
}

function backupJsonText() {
  flushReader();
  return JSON.stringify(buildBackup(app.state), null, 2);
}

function backupFileName() {
  const d = new Date();
  const pad = function (n) { return String(n).padStart(2, '0'); };
  return 'books-zh-backup-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + '.json';
}

function exportBackup() {
  const text = backupJsonText();
  try {
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = backupFileName();
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('已导出备份文件');
  } catch (err) {
    showToast('导出失败，可改用「复制备份文本」');
  }
}

function copyTextFallback(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (err) {
    return false;
  }
}

// 统一剪贴板写入：优先异步 Clipboard API，失败或无 API 时退回 execCommand('copy')。
function copyTextToClipboard(text, done, failed) {
  const onDone = typeof done === 'function' ? done : function () {};
  const onFailed = typeof failed === 'function' ? failed : function () {};
  const fallback = function () {
    if (copyTextFallback(text)) onDone();
    else onFailed();
  };
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(text).then(onDone).catch(fallback);
  } else {
    fallback();
  }
}

function copyBackup() {
  copyTextToClipboard(
    backupJsonText(),
    function () { showToast('已复制备份文本'); },
    function () { showToast('复制失败，请改用导出备份文件'); }
  );
}

function importBackupText(text) {
  if (!text || !String(text).trim()) {
    showToast('请先选择或粘贴备份内容');
    return;
  }
  try {
    const stats = applyBackup(app.state, String(text));
    saveState(app.state);
    closeSheet();
    onRoute();
    showToast('已合并 · 新增 ' + stats.addedRead + ' 条已读、' + stats.addedBookmarks + ' 个书签、' + stats.addedAnnotations + ' 条笔记/划线');
  } catch (err) {
    showToast((err && err.message) || '备份文件格式不对');
  }
}

function importBackupFile(file) {
  if (!file) return;
  if (typeof file.text === 'function') {
    file.text().then(importBackupText).catch(function () { showToast('读取备份文件失败'); });
    return;
  }
  try {
    const reader = new FileReader();
    reader.onload = function () { importBackupText(String(reader.result || '')); };
    reader.onerror = function () { showToast('读取备份文件失败'); };
    reader.readAsText(file);
  } catch (err) {
    showToast('读取备份文件失败');
  }
}

// ---------- 滚动与进度 ----------

function flushReader() {
  if (!readerCtx) return;
  const ratio = currentRatio();
  recordPosition(app.state, readerCtx.bookId, readerCtx.editionId, readerCtx.n, ratio);
  saveState(app.state);
  if (!readerCtx.marked && ratio >= 0.96) {
    readerCtx.marked = true;
    markRead(app.state, readerCtx.bookId, readerCtx.editionId, readerCtx.n);
    saveState(app.state);
  }
}

function onScroll() {
  if (relationPopoverOpen) closeRelationPopover();
  if (!readerCtx) return;
  updateProgressBar();
  if (scrollTimer) clearTimeout(scrollTimer);
  scrollTimer = setTimeout(function () {
    scrollTimer = 0;
    if (!readerCtx) return;
    viewAnchor = scrollAnchor();
    const ratio = currentRatio();
    recordPosition(app.state, readerCtx.bookId, readerCtx.editionId, readerCtx.n, ratio);
    saveState(app.state);
    if (!readerCtx.marked && ratio >= 0.96) {
      readerCtx.marked = true;
      markRead(app.state, readerCtx.bookId, readerCtx.editionId, readerCtx.n);
      saveState(app.state);
      syncReadToggle();
      showToast('本' + readerUnit() + '已读完 · 已记入进度');
    }
  }, 160);
}

// 横竖屏切换或窗口宽度变化会让正文重新折行，滚动像素位置会偏；
// 用宽度变化前记下的段落在新布局里重新对齐，保持读到的地方不丢。
function onResize() {
  if (relationPopoverOpen) closeRelationPopover();
  if (!readerCtx) {
    lastViewportWidth = window.innerWidth;
    return;
  }
  const widthChanged = Math.abs(window.innerWidth - lastViewportWidth) > 24;
  lastViewportWidth = window.innerWidth;
  if (widthChanged) {
    restoreAnchor(viewAnchor);
    viewAnchor = scrollAnchor();
    updateProgressBar();
  }
  onScroll();
}

function syncReadToggle() {
  if (!readerCtx) return;
  const btn = document.querySelector('[data-action="toggle-read"]');
  if (!btn) return;
  const read = isRead(app.state, readerCtx.bookId, readerCtx.editionId, readerCtx.n);
  btn.textContent = read ? '已读 · 点按取消' : '标记本' + readerUnit() + '已读';
  btn.setAttribute('aria-pressed', read ? 'true' : 'false');
}

// ---------- 离线缓存 ----------

async function cacheBookEdition(btn) {
  if (typeof caches === 'undefined' || !window.isSecureContext) {
    showToast('离线缓存需要 HTTPS 或 localhost 访问');
    return;
  }
  const book = findBook(btn.getAttribute('data-book'));
  const edition = book ? findEdition(book, btn.getAttribute('data-edition')) : null;
  if (!book || !edition) return;

  btn.disabled = true;
  btn.textContent = '正在缓存…';
  try {
    const cache = await caches.open(CHAPTER_CACHE);
    let done = 0;
    for (const ch of edition.chapters) {
      const urls = [chapterUrl(ch)];
      if (ch.plainFile) urls.push(new URL(ch.plainFile, document.baseURI).href);
      for (const url of urls) {
        const hit = await cache.match(url);
        if (!hit) await cache.add(url);
      }
      done += 1;
      if (done % 5 === 0 || done === edition.chapters.length) {
        btn.textContent = '缓存中 ' + done + ' / ' + edition.chapters.length;
      }
    }
    app.state.offline = app.state.offline || {};
    app.state.offline[progressKey(book.id, edition.id)] = Date.now();
    saveState(app.state);
    btn.textContent = '已缓存整本 ✓';
    btn.classList.add('is-done');
    showToast('已缓存 ' + edition.chapters.length + ' ' + bookUnit(book) + '，可离线阅读');
  } catch (err) {
    console.warn('离线缓存失败', err);
    btn.disabled = false;
    btn.textContent = '缓存失败，点此重试';
    showToast('离线缓存失败，请检查网络后重试');
  }
}

// ---------- 路由与事件 ----------

// ---------- 页面栈（History API）：语义层级上钻 + 同层替换 + 下钻压栈 ----------
//
// 语义层级：shelf（#/） ← book（#/book/<id>/<edition>） ← read（#/read/<id>/<edition>/<n>）
//   * 下钻（书架→书页 / 书架→正文 / 书页→正文）：pushState 压入一条；
//   * 同层（翻章 / 选段 / 目录跳转 / 切换版本 / 页内列表跳转）：replaceState 替换当前条目，
//     返回时直接回到进入阅读前的页面，不用一章一章往回退；
//   * 回到父级（正文「返回目录」、书页「返回书架」）：若上一条浏览器记录就是父级则 history.back()
//     弹出；否则（如从书架「继续阅读」直达正文、深链进入）把当前条目替换成父级，
//     保证从父级再返回时回到书架而不是又回到文章。
// 每条被 App 创建的历史记录带 history.state.bz = { hash, depth, prev, parent }。

function currentAppHash() {
  return location.hash || '#/';
}

function normalizeRouteHash(href) {
  const raw = String(href || '');
  if (!raw) return '#/';
  return raw.charAt(0) === '#' ? raw : '#' + raw;
}

function ensureHistoryState() {
  const hash = currentAppHash();
  const state = history.state;
  const existing = state && state.bz && typeof state.bz === 'object' ? state.bz : null;
  if (existing && existing.hash === hash) return existing;
  const prevHash = lastRenderedHash && lastRenderedHash !== hash ? lastRenderedHash : null;
  const prevDepth = existing && Number.isInteger(existing.depth) ? existing.depth : -1;
  const next = {
    hash: hash,
    depth: prevHash ? Math.max(1, prevDepth + 1) : 0,
    prev: prevHash,
    parent: parentHashForRoute(parseRoute(hash)),
  };
  try {
    // 首次以无 hash 的地址打开书架时不强行补 #/（保持地址原样），仅记录状态
    history.replaceState({ bz: next }, '', location.hash ? hash : '');
  } catch (err) { /* 某些嵌入宿主限制 history 时忽略 */ }
  return next;
}

function pushRoute(href) {
  const target = normalizeRouteHash(href);
  const curHash = currentAppHash();
  if (target === curHash) return false;
  const cur = ensureHistoryState();
  try {
    history.pushState({
      bz: {
        hash: target,
        depth: (cur.depth || 0) + 1,
        prev: curHash,
        parent: parentHashForRoute(parseRoute(target)),
      },
    }, '', target);
  } catch (err) {
    location.hash = target;
    return true;
  }
  onRoute();
  return true;
}

function replaceRoute(href) {
  const target = normalizeRouteHash(href);
  const curHash = currentAppHash();
  if (target === curHash) return false;
  const cur = ensureHistoryState();
  try {
    history.replaceState({
      bz: {
        hash: target,
        depth: cur.depth || 0,
        prev: cur.prev || null,
        parent: parentHashForRoute(parseRoute(target)),
      },
    }, '', target);
  } catch (err) {
    location.replace(target);
    return true;
  }
  onRoute();
  return true;
}

// 回到语义父级：上一条浏览器记录正是父级时弹出，否则把当前条目替换为父级
function goUpRoute(parentHref) {
  const target = normalizeRouteHash(parentHref);
  const cur = ensureHistoryState();
  if ((cur.depth || 0) > 0 && cur.prev === target) {
    history.back();
    return;
  }
  try {
    history.replaceState({
      bz: {
        hash: target,
        depth: cur.depth || 0,
        prev: cur.prev || null,
        parent: parentHashForRoute(parseRoute(target)),
      },
    }, '', target);
  } catch (err) {
    location.replace(target);
    return;
  }
  onRoute();
}

// 拦截站内 hash 链接（普通左键 / 键盘回车触发 click）：按页面栈策略决定 push / replace / up
function handleRouteLinkClick(e, link) {
  if (!link || e.defaultPrevented) return false;
  if (e.button !== undefined && e.button !== 0) return false;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const href = link.getAttribute('href') || '';
  if (href.indexOf('#/') !== 0) return false;
  e.preventDefault();
  const curHash = currentAppHash();
  if (href === curHash) {
    if (link.closest && link.closest('#sheet-root')) closeSheet();
    return true;
  }
  const from = parseRoute(location.hash);
  const to = parseRoute(href);
  const mode = routeLinkMode(from, to);
  if (mode === 'up') goUpRoute(href);
  else if (mode === 'replace') replaceRoute(href);
  else pushRoute(href);
  return true;
}

function renderNotFound() {
  document.title = '找不到页面 · books-zh';
  document.body.dataset.view = 'notfound';
  appEl.innerHTML = '<main id="main" class="error-page shell" tabindex="-1">' +
    '<div class="error-seal" aria-hidden="true">?</div>' +
    '<h1>这一页不在书里</h1>' +
    '<p>链接可能写错了，或者这一章节已经被移走。</p>' +
    '<p class="error-actions"><a class="primary-cta" href="' + shelfHash() + '">回到书架</a></p>' +
  '</main>';
}

function onRoute() {
  const route = parseRoute(location.hash);
  const seq = ++renderSeq;
  ensureHistoryState();
  lastRenderedHash = currentAppHash();

  flushReader();
  readerCtx = null;
  syncSelectionMenuActions();
  rateMenuOpen = false;
  if (relationPopoverOpen) closeRelationPopover();
  closeSheet();
  clearSelectionState();
  window.scrollTo(0, 0);
  document.body.dataset.view = route.name;

  // 只有「读完自动连播下一回」这一种情况不打断朗读，交给 renderRead 接手续播
  let resumeTts = null;
  if (pendingTts) {
    if (route.name === 'read' && route.bookId === pendingTts.bookId &&
        route.editionId === pendingTts.editionId && route.n === pendingTts.n) {
      resumeTts = pendingTts;
    }
    pendingTts = null;
  }
  // 原生 App 里朗读在后台跨章播放：切到原生正在读的那一章时不停止朗读
  let nativeResume = false;
  if (!resumeTts && tts.isNative && tts.getInfo().state !== 'idle') {
    const nc = tts.getInfo().chapter;
    if (route.name === 'read' && nc && route.bookId === nc.bookId &&
        route.editionId === nc.editionId && route.n === nc.n) {
      nativeResume = true;
    }
  }
  if (!resumeTts && !nativeResume) {
    tts.stop();
    document.body.classList.remove('has-tts');
    ttsScrollParagraph = null;
  }

  if (route.name === 'shelf') {
    document.title = 'books-zh 书房';
    appEl.innerHTML = shelfView();
    return;
  }
  if (route.name === 'book') {
    const book = findBook(route.bookId);
    if (!book) { renderNotFound(); return; }
    let edition = route.editionId ? findEdition(book, route.editionId) : null;
    if (route.editionId && !edition) { renderNotFound(); return; }
    if (!edition) edition = lastEditionForBook(book);
    // 书页 URL 统一带上解析后的版本：与阅读页「返回目录」的目标一致，back() 才能命中上一条记录
    if (!route.editionId) {
      const canonical = bookHash(book.id, edition.id);
      if (canonical !== currentAppHash()) {
        const cur = ensureHistoryState();
        try {
          history.replaceState({ bz: Object.assign({}, cur, { hash: canonical }) }, '', canonical);
          lastRenderedHash = canonical;
        } catch (err) { /* ignore */ }
      }
    }
    document.title = book.title + ' · books-zh';
    appEl.innerHTML = bookView(book, edition, route.editionId);
    return;
  }
  if (route.name === 'read') {
    renderRead(route, seq, resumeTts, nativeResume);
    return;
  }
  renderNotFound();
}

function onKeydown(e) {
  if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.classList && (e.target.classList.contains('xref') || e.target.classList.contains('user-hl'))) {
    e.preventDefault();
    e.target.click();
    return;
  }
  if (relationPopoverOpen) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeRelationPopover();
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      if (relationPopoverCtl) {
        if (e.key === 'ArrowLeft') relationPopoverCtl.prev();
        else relationPopoverCtl.next();
      }
      return;
    }
  }
  if (e.key === 'Escape' && rateMenuOpen) {
    e.preventDefault();
    setRateMenu(false);
    return;
  }
  if (e.key === 'Escape' && !sheetRoot.hidden) {
    e.preventDefault();
    closeSheet();
    return;
  }
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (!readerCtx || !sheetRoot.hidden) return;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const book = findBook(readerCtx.bookId);
  const edition = book ? findEdition(book, readerCtx.editionId) : null;
  if (!edition) return;
  const dir = e.key === 'ArrowLeft' ? -1 : 1;
  const cur = edition.chapters.find(function (c) { return c.n === readerCtx.n; });
  if (!cur) return;
  const idx = edition.chapters.indexOf(cur) + dir;
  const target = edition.chapters[idx];
  if (target) replaceRoute(readHash(book.id, edition.id, target.n));
}

function onClick(e) {
  const actionEl = e.target.closest ? e.target.closest('[data-action]') : null;
  if (rateMenuOpen) {
    const menuAction = actionEl && actionEl.getAttribute('data-action');
    if (menuAction !== 'set-tts-rate' && menuAction !== 'tts-rate-menu') setRateMenu(false);
  }
  if (actionEl) {
    const action = actionEl.getAttribute('data-action');
    if (action === 'close-sheet') { e.preventDefault(); closeSheet(); return; }
    if (action === 'search') { e.preventDefault(); openSearchSheet(); return; }
    if (action === 'selection-copy') {
      e.preventDefault();
      // 复制不清选区：方便复制后继续查词 / 划线
      if (!pendingSelection) return;
      copyTextToClipboard(
        pendingSelection.exact,
        function () { showToast('已复制所选文字'); },
        function () { showToast('复制失败，请重试'); }
      );
      return;
    }
    if (action === 'selection-note') {
      e.preventDefault();
      if (!pendingSelection) return;
      triggerNoteForSelection(pendingSelection);
      return;
    }
    if (action === 'selection-hl') {
      e.preventDefault();
      if (!pendingSelection) return;
      triggerHighlightSelection(pendingSelection, actionEl.getAttribute('data-color') || lastHighlightColor);
      return;
    }
    if (action === 'open-note') {
      e.preventDefault();
      const id = actionEl.getAttribute('data-hl') || '';
      if (id) openHighlightActionsSheet(id);
      return;
    }
    if (action === 'note-color') {
      e.preventDefault();
      const color = normalizeHighlightColor(actionEl.getAttribute('data-color') || '');
      const sheet = sheetRoot.querySelector('.sheet--note');
      if (!sheet) return;
      const quote = sheet.querySelector('.note-quote');
      if (quote) quote.setAttribute('data-color', color);
      sheet.querySelectorAll('[data-action="note-color"]').forEach(function (btn) {
        btn.setAttribute('aria-pressed', btn.getAttribute('data-color') === color ? 'true' : 'false');
      });
      if (noteEditorState) {
        noteEditorState.color = color;
        // 编辑已有划线：换色立即生效（整组同步，与操作面板一致）；新建笔记则等保存时生效
        if (noteEditorState.annotationId) recolorAnnotation(noteEditorState.annotationId, color);
      }
      return;
    }
    if (action === 'hl-color') {
      e.preventDefault();
      const id = actionEl.getAttribute('data-id') || '';
      if (id) recolorAnnotation(id, actionEl.getAttribute('data-color') || '');
      return;
    }
    if (action === 'hl-edit-note') {
      e.preventDefault();
      const id = actionEl.getAttribute('data-id') || '';
      if (id) openNoteSheet(null, id);
      return;
    }
    if (action === 'hl-copy') {
      e.preventDefault();
      const a = findAnnotation(app.state, actionEl.getAttribute('data-id') || '');
      if (!a) return;
      const text = groupAnnotationsFor(a).map(function (x) { return x.exact; }).join('\n');
      copyTextToClipboard(
        text,
        function () { closeSheet(); showToast('已复制划线文字'); },
        function () { showToast('复制失败，请重试'); }
      );
      return;
    }
    if (action === 'hl-delete') {
      e.preventDefault();
      const id = actionEl.getAttribute('data-id') || '';
      if (id) removeAnnotationAndRefresh(id);
      return;
    }
    if (action === 'save-note') { e.preventDefault(); saveNoteFromSheet(); return; }
    if (action === 'delete-note') {
      e.preventDefault();
      if (noteEditorState && noteEditorState.annotationId) removeAnnotationAndRefresh(noteEditorState.annotationId);
      return;
    }
    if (action === 'settings') { e.preventDefault(); openSettingsSheet(); return; }
    if (action === 'open-annotations') { e.preventDefault(); openAnnotationsSheet('book'); return; }
    if (action === 'open-all-annotations') { e.preventDefault(); openAnnotationsSheet('all'); return; }
    if (action === 'annotation-filter') {
      e.preventDefault();
      annotationFilter = actionEl.getAttribute('data-color') || 'all';
      showSheet('annotations', annotationsSheetHtml());
      return;
    }
    if (action === 'edit-color-names') { e.preventDefault(); openColorNamesSheet(); return; }
    if (action === 'save-color-names') { e.preventDefault(); saveColorNamesFromSheet(false); return; }
    if (action === 'reset-color-names') { e.preventDefault(); saveColorNamesFromSheet(true); return; }
    if (action === 'toc') { e.preventDefault(); openTocSheet(); return; }
    if (action === 'bookmarks') { e.preventDefault(); openBookmarksSheet(); return; }
    if (action === 'add-bookmark') { e.preventDefault(); addCurrentBookmark(); return; }
    if (action === 'remove-bookmark') {
      e.preventDefault();
      const key = actionEl.getAttribute('data-key') || '';
      if (removeBookmark(app.state, key)) {
        saveState(app.state);
        showToast('已删除书签');
      }
      openBookmarksSheet();
      return;
    }
    if (action === 'backup') { e.preventDefault(); openBackupSheet(); return; }
    if (action === 'export-backup') { e.preventDefault(); exportBackup(); return; }
    if (action === 'copy-backup') { e.preventDefault(); copyBackup(); return; }
    if (action === 'pick-backup-file') {
      e.preventDefault();
      const input = document.getElementById('backup-file-input');
      if (input) input.click();
      return;
    }
    if (action === 'import-backup-text') {
      e.preventDefault();
      const ta = document.getElementById('backup-paste-text');
      importBackupText(ta ? ta.value : '');
      return;
    }
    if (action === 'open-relations') {
      e.preventDefault();
      openRelationPopover(actionEl);
      return;
    }
    if (action === 'close-rel-pop') {
      e.preventDefault();
      closeRelationPopover();
      return;
    }
    if (action === 'rel-pop-dot') {
      e.preventDefault();
      const idx = Number(actionEl.getAttribute('data-index')) || 0;
      if (relationPopoverCtl) relationPopoverCtl.goTo(idx);
      return;
    }
    if (action === 'tts-toggle') {
      e.preventDefault();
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
      return;
    }
    if (action === 'tts-prev') { e.preventDefault(); tts.prevParagraph(); return; }
    if (action === 'tts-next') {
      e.preventDefault();
      if (!tts.nextParagraph()) showToast('已是本' + readerUnit() + '最后一段');
      return;
    }
    if (action === 'tts-stop') { e.preventDefault(); tts.stop(); return; }
    if (action === 'tts-preview') { e.preventDefault(); previewCurrentVoice(); return; }
    if (action === 'tts-rate-menu') { e.preventDefault(); setRateMenu(!rateMenuOpen); return; }
    if (action === 'set-tts-rate') {
      e.preventDefault();
      selectTtsRate(actionEl.getAttribute('data-value'));
      return;
    }
    if (action === 'font-dec') { changeFontSize(-1); return; }
    if (action === 'font-inc') { changeFontSize(1); return; }
    if (action === 'set-theme') { updateSettings({ theme: actionEl.getAttribute('data-value') }); return; }
    if (action === 'set-leading') { updateSettings({ lineHeight: Number(actionEl.getAttribute('data-value')) }); return; }
    if (action === 'set-font') { updateSettings({ fontFamily: actionEl.getAttribute('data-value') }); return; }
    if (action === 'reset-settings') {
      const before = readerTextMode();
      const anchor = readerCtx ? scrollAnchor() : null;
      updateSettings(Object.assign({}, DEFAULT_SETTINGS));
      if (readerCtx && readerTextMode() !== before) {
        if (tts.getInfo().state !== 'idle') tts.stop();
        rerenderChapterBody(anchor);
      }
      return;
    }
    if (action === 'set-text-mode') { e.preventDefault(); setTextMode(actionEl.getAttribute('data-value')); return; }
    if (action === 'toggle-read') {
      if (!readerCtx) return;
      const unit = readerUnit();
      if (isRead(app.state, readerCtx.bookId, readerCtx.editionId, readerCtx.n)) {
        markUnread(app.state, readerCtx.bookId, readerCtx.editionId, readerCtx.n);
        showToast('已取消本' + unit + '的已读标记');
      } else {
        markRead(app.state, readerCtx.bookId, readerCtx.editionId, readerCtx.n);
        showToast('已标记本' + unit + '为已读');
      }
      readerCtx.marked = true;
      saveState(app.state);
      syncReadToggle();
      return;
    }
    if (action === 'cache-book') { e.preventDefault(); cacheBookEdition(actionEl); return; }
    if (action === 'retry') { location.reload(); return; }
    if (action === 'skip') {
      e.preventDefault();
      const main = document.getElementById('main');
      if (main) main.focus();
      return;
    }
    if (action === 'install') {
      if (deferredInstall) {
        deferredInstall.prompt();
        deferredInstall = null;
        actionEl.remove();
      }
      return;
    }
  }
  const link = e.target.closest ? e.target.closest('a') : null;
  if (!link) return;
  if (handleRouteLinkClick(e, link)) return;
  if (link.closest('#sheet-root')) closeSheet();
}

function onSettingChange(e) {
  const el = e.target;
  if (!el || !el.getAttribute) return;
  if (el.id === 'backup-file-input') {
    const file = el.files && el.files[0];
    el.value = '';
    if (file) importBackupFile(file);
    return;
  }
  if (el.getAttribute('data-action') === 'tts-voice') {
    updateSettings({ ttsVoice: el.value });
  }
}

// ---------- 启动 ----------

function registerServiceWorker() {
  const cap = window.Capacitor;
  if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return; // 原生 App 的书稿已打包在本地
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!hadController || reloading) return;
    // 新版本 Service Worker 接管：不在朗读时自动刷新一次拿新资源，朗读中则给出可点的提示，避免打断
    if (tts.supported && tts.getInfo().state !== 'idle') {
      showToast('新版本已就绪 · 点此刷新', function () {
        flushReader();
        location.reload();
      }, 12000);
      return;
    }
    reloading = true;
    flushReader();
    location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(function (reg) {
    // PWA 长时间开着时，回到前台或重新聚焦就主动检查一次更新
    const check = function () { reg.update().catch(function () {}); };
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') check();
    });
    window.addEventListener('focus', check);
  }).catch(function (err) {
    console.warn('Service worker 注册失败：', err);
  });
}

async function boot() {
  const hostBridge = installHostBridge();
  applySettings();
  initNativeSelectionMenu();
  appEl.innerHTML = '<div class="boot"><span class="boot-seal" aria-hidden="true">书</span><p>正在打开书房…</p></div>';

  try {
    const res = await fetch('data/library.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || !Array.isArray(data.books)) throw new Error('书籍清单格式不对');
    app.manifest = data;
  } catch (err) {
    appEl.innerHTML = '<main id="main" class="error-page shell" tabindex="-1">' +
      '<div class="error-seal" aria-hidden="true">!</div>' +
      '<h1>书没打开</h1>' +
      '<p>没有读到书籍清单。请检查网络，或确认本地服务是否在运行。</p>' +
      '<p class="error-detail">' + esc(err && err.message ? err.message : String(err)) + '</p>' +
      '<p class="error-actions"><button type="button" class="primary-cta" data-action="retry">再试一次</button></p>' +
    '</main>';
    hostBridge.ready({ error: true });
    return;
  }

  try {
    const relRes = await fetch('data/relations.json', { cache: 'no-cache' });
    if (relRes.ok) {
      const relData = await relRes.json();
      app.relations = Array.isArray(relData && relData.relations) ? relData.relations : [];
    }
  } catch (err) {
    console.warn('跨书关联数据加载失败：', err);
  }
  buildRelationIndex();

  // 章节缓存版本升级后，清掉旧的「已缓存整本」标记，避免误显示为已缓存
  if (app.state.offline && Object.keys(app.state.offline).length && typeof caches !== 'undefined') {
    try {
      if (!(await caches.has(CHAPTER_CACHE))) {
        app.state.offline = {};
        saveState(app.state);
      }
    } catch (err) {}
  }

  initVoices();
  registerServiceWorker();
  onRoute();
  hostBridge.ready();
}

// 全面屏手势：阅读页左右滑动切换上一回 / 下一回（避开屏幕边缘，留给系统返回手势）
let readerSwipe = null;
document.addEventListener('touchstart', function (e) {
  readerSwipe = null;
  if (!e.touches || e.touches.length !== 1) return;
  if (document.body.dataset.view !== 'read' || !readerCtx) return;
  if (relationPopoverOpen || document.documentElement.classList.contains('sheet-open')) return;
  const t = e.touches[0];
  if (t.clientX < 28 || t.clientX > window.innerWidth - 28) return;
  const target = e.target;
  if (target && target.closest && target.closest('a, button, input, select, textarea, .rel-pop, .sheet, .tts-bar, .selection-bar, .reader-nav, .reader-top')) return;
  const sel = window.getSelection && window.getSelection();
  if (sel && !sel.isCollapsed) return;
  readerSwipe = { x: t.clientX, y: t.clientY, time: Date.now() };
}, { passive: true });
document.addEventListener('touchend', function (e) {
  const start = readerSwipe;
  readerSwipe = null;
  if (!start || !readerCtx) return;
  const t = e.changedTouches && e.changedTouches[0];
  if (!t || Date.now() - start.time > 700) return;
  const dx = t.clientX - start.x;
  const dy = t.clientY - start.y;
  if (Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy) * 2.2) return;
  const sel = window.getSelection && window.getSelection();
  if (sel && !sel.isCollapsed) return;
  const book = findBook(readerCtx.bookId);
  const edition = book ? findEdition(book, readerCtx.editionId) : null;
  if (!edition) return;
  const cur = edition.chapters.find(function (c) { return c.n === readerCtx.n; });
  if (!cur) return;
  const idx = edition.chapters.indexOf(cur) + (dx < 0 ? 1 : -1);
  const target = edition.chapters[idx];
  if (target) replaceRoute(readHash(book.id, edition.id, target.n));
}, { passive: true });
document.addEventListener('touchcancel', function () { readerSwipe = null; }, { passive: true });

document.addEventListener('click', onClick);
document.addEventListener('change', onSettingChange);
if (toastEl) {
  toastEl.addEventListener('click', function () {
    if (!toastAction) return;
    const fn = toastAction;
    toastAction = null;
    toastEl.classList.remove('is-show', 'is-action');
    fn();
  });
}
document.addEventListener('keydown', onKeydown);
document.addEventListener('selectionchange', onSelectionChange);
// 拖动系统选区手柄时个别 WebView 的 selectionchange 会滞后，抬手后再补一次同步
document.addEventListener('touchend', function () {
  if (Date.now() >= selectionBarGuardUntil) onSelectionChange();
}, { passive: true });
window.addEventListener('hashchange', onRoute);
window.addEventListener('scroll', onScroll, { passive: true });
window.addEventListener('resize', onResize, { passive: true });

// 软键盘弹出时缩小固定定位抽屉的可视区域，让搜索框与结果停在键盘上方
// 来源一：visualViewport（iOS / 浏览器）；来源二：Android 原生 IME insets 桥（edge-to-edge 覆盖式键盘）
let nativeKeyboardInset = 0;
window.__setKeyboardInset = function (px) {
  const n = Number(px);
  if (!Number.isFinite(n)) return;
  nativeKeyboardInset = Math.max(0, Math.round(n));
  syncKeyboardInset();
};
function syncKeyboardInset() {
  const vv = window.visualViewport;
  const viewportInset = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
  const inset = Math.max(viewportInset, nativeKeyboardInset);
  document.documentElement.style.setProperty('--keyboard-inset', inset + 'px');
}
syncKeyboardInset();
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', syncKeyboardInset);
  window.visualViewport.addEventListener('scroll', syncKeyboardInset);
}
window.addEventListener('resize', syncKeyboardInset, { passive: true });
window.addEventListener('orientationchange', syncKeyboardInset, { passive: true });
window.addEventListener('pagehide', function () { flushReader(); });
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'hidden') {
    flushReader();
    releaseTtsWakeLock();
    return;
  }
  // 切回前台：有些手机浏览器会在后台静默掐断语音，这里尝试从当前段续上
  if (tts.supported && tts.getInfo().state === 'playing') {
    acquireTtsWakeLock();
    setTimeout(function () { tts.recover(); }, 500);
  }
});
window.addEventListener('pageshow', function (e) {
  if (!e.persisted) return;
  if (tts.supported && tts.getInfo().state === 'playing') {
    acquireTtsWakeLock();
    setTimeout(function () { tts.recover(); }, 500);
  }
});
window.addEventListener('beforeinstallprompt', function (e) {
  e.preventDefault();
  deferredInstall = e;
  if (document.body.dataset.view === 'shelf') appEl.innerHTML = shelfView();
});

boot();
