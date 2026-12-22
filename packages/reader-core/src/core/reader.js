// 阅读会话：章节加载、正文渲染（Vue 计算属性）、滚动位置 / 进度与页面生命周期的共享状态
import { reactive, ref, computed, nextTick, watch } from 'vue';
import {
  app, persist, findBook, findEdition, bookUnit, chapterUrl, effectiveTextMode, getChapterRelations,
} from './app-state.js';
import { showToast } from './ui.js';
import { publicChapterMarks, preparePublicNotesForBook } from './public-notes.js';
import { parseChapterMarkdown } from '../../lib/markdown.js';
import {
  getPosition, recordPosition, isRead, markRead, markUnread, listAnnotations,
} from '../../lib/state.js';
import { chapterBodyHtml as renderChapterBodyHtml } from '../../lib/chapter-render.js';

const VIEW_TOP_SAFE = 72;

export const readState = reactive({
  status: 'idle', // idle | loading | ready | error
  bookId: '',
  editionId: '',
  n: 0,
  book: null,
  edition: null,
  chapter: null,
  paragraphs: [],
  plainParagraphs: null,
  relEndpoints: [],
  error: null,
});

// 当前阅读上下文（命令式逻辑共享：选区 / 划线 / 朗读）
export const reader = { ctx: null };

// 屏幕顶部正在读的位置：段落下标 + 段内相对比例（换文字版本 / 横竖屏 / 字体变化后据此还原）
export const viewAnchor = { p: 0, fraction: 0 };

export const progressPct = ref('0%');

// ---------- 事件钩子（避免 reader 与 selection / tts 循环依赖） ----------
const contextHooks = [];
const readyFrameHooks = [];
const bodyChangedHooks = [];
const scrollDismissHooks = [];

export function onReaderContext(fn) { if (typeof fn === 'function') contextHooks.push(fn); }
export function onReadReadyFrame(fn) { if (typeof fn === 'function') readyFrameHooks.push(fn); }
export function onBodyChanged(fn) { if (typeof fn === 'function') bodyChangedHooks.push(fn); }
export function onScrollDismiss(fn) { if (typeof fn === 'function') scrollDismissHooks.push(fn); }

function runHooks(list, arg) {
  for (const fn of list) {
    try { fn(arg); } catch (err) { console.warn(err); }
  }
}

// ---------- 当前章节衍生数据 ----------

export const effectiveMode = computed(function () {
  return effectiveTextMode(app.state.settings.textMode, readState.plainParagraphs);
});

export const chapterAnnotations = computed(function () {
  if (readState.status !== 'ready' || !readState.bookId || !readState.editionId) return [];
  return listAnnotations(app.state, readState.bookId, readState.editionId)
    .filter(function (a) { return a.chapter === readState.n; });
});

export const chapterPublicAnnotations = computed(function () {
  if (readState.status !== 'ready') return [];
  return publicChapterMarks(readState.bookId, readState.editionId, readState.n);
});

export const chapterBodyHtml = computed(function () {
  if (readState.status !== 'ready') return '';
  return renderChapterBodyHtml(
    effectiveMode.value,
    readState.paragraphs || [],
    readState.plainParagraphs || null,
    readState.relEndpoints || [],
    chapterAnnotations.value,
    chapterPublicAnnotations.value
  );
});

// 打开/关闭或切换公共笔记范围（关闭 / 仅精选 / 全部投稿）时按新范围准备当前书包
watch(function () { return app.state.settings.publicNotes; }, function () {
  if (readState.status === 'ready' && readState.bookId) preparePublicNotesForBook(readState.bookId);
});

export function readerUnit() {
  const book = reader.ctx ? findBook(reader.ctx.bookId) : null;
  return bookUnit(book);
}

export function readerTextMode() {
  if (!reader.ctx) return 'original';
  return effectiveTextMode(app.state.settings.textMode, reader.ctx.plainParagraphs);
}

// 朗读跟随当前显示的文字版本：白话或对照时读白话，原文时读原文。
export function ttsParagraphs() {
  if (!reader.ctx) return [];
  if (readerTextMode() !== 'original' && reader.ctx.plainParagraphs && reader.ctx.plainParagraphs.length) {
    return reader.ctx.plainParagraphs;
  }
  return reader.ctx.paragraphs || [];
}

// ---------- 章节加载 ----------

let loadToken = 0;

// 离开阅读页时作废还在路上的章节请求
export function invalidateRead() {
  loadToken += 1;
}

export async function loadRead(route, resumeTts, nativeResume) {
  const book = findBook(route.bookId);
  const edition = book ? findEdition(book, route.editionId) : null;
  const chapter = edition ? edition.chapters.find(function (c) { return c.n === route.n; }) : null;
  if (!book || !edition || !chapter) return false;

  const token = ++loadToken;
  reader.ctx = null;
  readState.status = 'loading';
  readState.error = null;
  readState.bookId = book.id;
  readState.editionId = edition.id;
  readState.n = chapter.n;
  readState.book = book;
  readState.edition = edition;
  readState.chapter = chapter;
  readState.paragraphs = [];
  readState.plainParagraphs = null;
  readState.relEndpoints = [];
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
    if (token !== loadToken) return false;
    readState.status = 'error';
    readState.error = err;
    return true;
  }
  if (token !== loadToken) return false;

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
  const relEndpoints = getChapterRelations(book.id, edition.id, chapter.n);

  readState.paragraphs = parsed.paragraphs;
  readState.plainParagraphs = plainParagraphs;
  readState.relEndpoints = relEndpoints;
  readState.status = 'ready';
  preparePublicNotesForBook(book.id);

  const saved = getPosition(app.state, book.id, edition.id, chapter.n);
  reader.ctx = {
    bookId: book.id,
    editionId: edition.id,
    n: chapter.n,
    marked: isRead(app.state, book.id, edition.id, chapter.n),
    paragraphs: parsed.paragraphs,
    plainParagraphs: plainParagraphs,
    relEndpoints: relEndpoints,
  };
  runHooks(contextHooks);

  viewAnchor.p = 0;
  viewAnchor.fraction = 0;

  recordPosition(app.state, book.id, edition.id, chapter.n, saved);
  persist();

  const jumpParagraph = Number.isInteger(route.paragraph) ? route.paragraph : null;
  await nextTick();
  if (token !== loadToken) return false;
  requestAnimationFrame(function () {
    if (token !== loadToken || !reader.ctx || reader.ctx.n !== chapter.n) return;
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
    const anchorNow = scrollAnchor();
    viewAnchor.p = anchorNow.p;
    viewAnchor.fraction = anchorNow.fraction;
    runHooks(readyFrameHooks, { resumeTts: resumeTts || null, nativeResume: !!nativeResume });
  });
  return true;
}

// ---------- 滚动位置 / 进度 ----------

export function currentRatio() {
  const doc = document.documentElement;
  const max = doc.scrollHeight - window.innerHeight;
  if (max <= 0) return 1;
  return Math.min(1, Math.max(0, window.scrollY / max));
}

export function updateProgressBar() {
  progressPct.value = (currentRatio() * 100).toFixed(1) + '%';
}

// 记录屏幕顶部正在读的位置（段落 + 段内相对比例），排版变化后据此还原。
export function scrollAnchor() {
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

export function restoreAnchor(anchor) {
  if (!anchor) return;
  const el = document.querySelector('.chapter-body [data-p="' + anchor.p + '"]');
  if (!el) return;
  const r = el.getBoundingClientRect();
  const top = r.top + window.scrollY - VIEW_TOP_SAFE + anchor.fraction * r.height;
  window.scrollTo(0, Math.max(0, Math.round(top)));
}

// 当前滚动位置对应的正文段落（顶部第一段还有一部分在视野里的）
export function currentParagraphFromScroll() {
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

// 正文因文字版本 / 划线变化重绘后：还原阅读位置、刷新进度、通知选区 / 朗读模块
export async function afterChapterBodyChange(anchor) {
  await nextTick();
  if (anchor) restoreAnchor(anchor);
  const anchorNow = scrollAnchor();
  viewAnchor.p = anchorNow.p;
  viewAnchor.fraction = anchorNow.fraction;
  updateProgressBar();
  onScroll();
  runHooks(bodyChangedHooks);
}

// 标记 / 取消当前章节已读
export function toggleRead() {
  if (!reader.ctx) return;
  const ctx = reader.ctx;
  const unit = readerUnit();
  if (isRead(app.state, ctx.bookId, ctx.editionId, ctx.n)) {
    markUnread(app.state, ctx.bookId, ctx.editionId, ctx.n);
    showToast('已取消本' + unit + '的已读标记');
  } else {
    markRead(app.state, ctx.bookId, ctx.editionId, ctx.n);
    showToast('已标记本' + unit + '为已读');
  }
  ctx.marked = isRead(app.state, ctx.bookId, ctx.editionId, ctx.n);
  persist();
}

// ---------- 滚动 / 尺寸监听 ----------

let scrollTimer = 0;

export function flushReader() {
  if (!reader.ctx) return;
  const ratio = currentRatio();
  recordPosition(app.state, reader.ctx.bookId, reader.ctx.editionId, reader.ctx.n, ratio);
  persist();
  if (!reader.ctx.marked && ratio >= 0.96) {
    reader.ctx.marked = true;
    markRead(app.state, reader.ctx.bookId, reader.ctx.editionId, reader.ctx.n);
    persist();
  }
}

export function onScroll() {
  runHooks(scrollDismissHooks);
  if (!reader.ctx) return;
  updateProgressBar();
  if (scrollTimer) clearTimeout(scrollTimer);
  scrollTimer = setTimeout(function () {
    scrollTimer = 0;
    if (!reader.ctx) return;
    const anchorNow = scrollAnchor();
    viewAnchor.p = anchorNow.p;
    viewAnchor.fraction = anchorNow.fraction;
    const ratio = currentRatio();
    recordPosition(app.state, reader.ctx.bookId, reader.ctx.editionId, reader.ctx.n, ratio);
    persist();
    if (!reader.ctx.marked && ratio >= 0.96) {
      reader.ctx.marked = true;
      markRead(app.state, reader.ctx.bookId, reader.ctx.editionId, reader.ctx.n);
      persist();
      showToast('本' + readerUnit() + '已读完 · 已记入进度');
    }
  }, 160);
}

let lastViewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;

// 横竖屏切换或窗口宽度变化会让正文重新折行，滚动像素位置会偏；
// 用宽度变化前记下的段落在新布局里重新对齐，保持读到的地方不丢。
export function onResize() {
  runHooks(scrollDismissHooks);
  if (!reader.ctx) {
    lastViewportWidth = window.innerWidth;
    return;
  }
  const widthChanged = Math.abs(window.innerWidth - lastViewportWidth) > 24;
  lastViewportWidth = window.innerWidth;
  if (widthChanged) {
    restoreAnchor(viewAnchor);
    const anchorNow = scrollAnchor();
    viewAnchor.p = anchorNow.p;
    viewAnchor.fraction = anchorNow.fraction;
    updateProgressBar();
  }
  onScroll();
}
