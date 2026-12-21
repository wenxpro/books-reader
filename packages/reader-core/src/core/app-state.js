// 全局应用状态（书架 / 书页 / 阅读器 / 局部存储），用 Vue reactive 驱动界面更新。
import { reactive, shallowRef } from 'vue';
import {
  loadState, saveState, getLastLocation, getProgress,
  FONT_SIZE_MIN, FONT_SIZE_MAX, DEFAULT_SETTINGS,
} from '../../lib/state.js';
import {
  buildRelationIndex, chapterRelations,
} from '../../lib/chapter-render.js';

export const app = reactive({
  manifest: null,
  state: reactive(loadState()),
  boot: 'loading', // loading | error | ready
  bootError: '',
  relations: [],
  searchIndex: null,
  searchLoading: false,
  searchError: '',
});

// 可安装（PWA）提示事件
export const deferredInstall = shallowRef(null);

// 跨书关联索引（非响应式 Map，加载完成后只读）
let relationById = new Map();
let relationIndex = new Map();

export function setRelations(list) {
  app.relations = Array.isArray(list) ? list : [];
  const built = buildRelationIndex(app.relations);
  relationById = built.byId;
  relationIndex = built.index;
}

export function getRelation(id) {
  return relationById.get(id) || null;
}

export function getChapterRelations(bookId, editionId, n) {
  return chapterRelations(relationIndex, bookId, editionId, n);
}

export function persist() {
  return saveState(app.state);
}

export function findBook(id) {
  if (!app.manifest || !Array.isArray(app.manifest.books)) return null;
  return app.manifest.books.find(function (b) { return b.id === id; }) || null;
}

export function findEdition(book, id) {
  if (!book) return null;
  return book.editions.find(function (e) { return e.id === id; }) || null;
}

export function bookUnit(book) {
  return (book && typeof book.unit === 'string' && book.unit.trim()) ? book.unit.trim() : '章';
}

export function recommendedEdition(book) {
  return book.editions.find(function (e) { return e.recommended; }) || book.editions[0];
}

export function chapterUrl(chapter) {
  return new URL(chapter.file, document.baseURI).href;
}

export function lastEditionForBook(book) {
  const last = getLastLocation(app.state);
  if (last && last.bookId === book.id) {
    const e = findEdition(book, last.editionId);
    if (e) return e;
  }
  return recommendedEdition(book);
}

export function continueTarget(book, edition) {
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

// ---------- 设置 ----------

export function applySettings() {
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

export function updateSettings(patch) {
  app.state.settings = Object.assign({}, app.state.settings, patch);
  persist();
  applySettings();
}

export function changeFontSize(delta) {
  const next = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, app.state.settings.fontSize + delta));
  if (next === app.state.settings.fontSize) return;
  updateSettings({ fontSize: next });
}

export function resetSettingsToDefault() {
  updateSettings(Object.assign({}, DEFAULT_SETTINGS));
}

export function effectiveTextMode(textMode, plainParagraphs) {
  if (!plainParagraphs || !plainParagraphs.length) return 'original';
  return ['original', 'plain', 'parallel'].includes(textMode) ? textMode : 'original';
}
