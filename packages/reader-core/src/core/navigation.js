// 路由与页面栈（History API）：语义层级上钻 + 同层替换 + 下钻压栈
//
// 语义层级：shelf（#/） ← book（#/book/<id>/<edition>） ← read（#/read/<id>/<edition>/<n>）
//   * 下钻（书架→书页 / 书架→正文 / 书页→正文）：pushState 压入一条；
//   * 同层（翻章 / 选段 / 目录跳转 / 切换版本 / 页内列表跳转）：replaceState 替换当前条目，
//     返回时直接回到进入阅读前的页面，不用一章一章往回退；
//   * 回到父级（正文「返回目录」、书页「返回书架」）：若上一条浏览器记录就是父级则 history.back()
//     弹出；否则（如从书架「继续阅读」直达正文、深链进入）把当前条目替换成父级，
//     保证从父级再返回时回到书架而不是又回到文章。
// 每条被 App 创建的历史记录带 history.state.bz = { hash, depth, prev, parent }。
import { ref } from 'vue';
import { parseRoute, shelfHash, bookHash, parentHashForRoute, routeLinkMode } from '../../lib/router.js';
import { app, findBook, findEdition, lastEditionForBook } from './app-state.js';
import { reader, loadRead, invalidateRead, flushReader } from './reader.js';
import { tts, consumePendingTts, resetTtsView, setRateMenu, setTtsReplaceRoute } from './tts.js';
import { sheet, closeSheet } from './ui.js';
import { closeRelationPopover } from './relation-popover.js';
import { clearSelectionState, syncSelectionMenuActions } from './selection.js';

export const route = ref(parseRoute(location.hash));
export const activeView = ref('shelf'); // shelf | book | read | notfound

let lastRenderedHash = '';
let renderSeq = 0;

export function currentAppHash() {
  return location.hash || '#/';
}

export function normalizeRouteHash(href) {
  const raw = String(href || '');
  if (!raw) return '#/';
  return raw.charAt(0) === '#' ? raw : '#' + raw;
}

export function ensureHistoryState() {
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

export function pushRoute(href) {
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

export function replaceRoute(href) {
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
export function goUpRoute(parentHref) {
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
export function handleRouteLinkClick(e, link) {
  if (!link || e.defaultPrevented) return false;
  if (e.button !== undefined && e.button !== 0) return false;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const href = link.getAttribute('href') || '';
  if (href.indexOf('#/') !== 0) return false;
  e.preventDefault();
  const curHash = currentAppHash();
  if (href === curHash) {
    if (sheet.open || (link.closest && link.closest('ion-modal'))) closeSheet();
    return true;
  }
  // 错误页（URL 可能仍是非法 book/read 路由）离开时不压栈
  if (activeView.value === 'notfound') {
    goUpRoute(href);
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

export function renderNotFound() {
  document.title = '找不到页面 · books-zh';
  activeView.value = 'notfound';
  document.body.dataset.view = 'notfound';
}

export function onRoute() {
  const r = parseRoute(location.hash);
  renderSeq += 1;
  ensureHistoryState();
  lastRenderedHash = currentAppHash();

  flushReader();
  invalidateRead();
  reader.ctx = null;
  syncSelectionMenuActions();
  setRateMenu(false);
  closeRelationPopover();
  closeSheet();
  clearSelectionState();
  window.scrollTo(0, 0);

  // 只有「读完自动连播下一回」这一种情况不打断朗读，交给 loadRead 接手续播
  const resumeTts = consumePendingTts(r);
  // 原生 App 里朗读在后台跨章播放：切到原生正在读的那一章时不停止朗读
  let nativeResume = false;
  if (!resumeTts && tts.isNative && tts.getInfo().state !== 'idle') {
    const nc = tts.getInfo().chapter;
    if (r.name === 'read' && nc && r.bookId === nc.bookId &&
        r.editionId === nc.editionId && r.n === nc.n) {
      nativeResume = true;
    }
  }
  if (!resumeTts && !nativeResume) {
    tts.stop();
    resetTtsView();
  }

  route.value = r;

  if (r.name === 'shelf') {
    activeView.value = 'shelf';
    document.title = 'books-zh 书房';
    document.body.dataset.view = 'shelf';
    return;
  }
  if (r.name === 'book') {
    const book = findBook(r.bookId);
    if (!book) { renderNotFound(); return; }
    let edition = r.editionId ? findEdition(book, r.editionId) : null;
    if (r.editionId && !edition) { renderNotFound(); return; }
    if (!edition) edition = lastEditionForBook(book);
    // 书页 URL 统一带上解析后的版本：与阅读页「返回目录」的目标一致，back() 才能命中上一条记录
    if (!r.editionId) {
      const canonical = bookHash(book.id, edition.id);
      if (canonical !== currentAppHash()) {
        const cur = ensureHistoryState();
        try {
          history.replaceState({ bz: Object.assign({}, cur, { hash: canonical }) }, '', canonical);
          lastRenderedHash = canonical;
        } catch (err) { /* ignore */ }
      }
      route.value = parseRoute(currentAppHash());
    }
    activeView.value = 'book';
    document.title = book.title + ' · books-zh';
    document.body.dataset.view = 'book';
    return;
  }
  if (r.name === 'read') {
    const book = findBook(r.bookId);
    const edition = book ? findEdition(book, r.editionId) : null;
    const chapter = edition ? edition.chapters.find(function (c) { return c.n === r.n; }) : null;
    if (!book || !edition || !chapter) { renderNotFound(); return; }
    activeView.value = 'read';
    document.body.dataset.view = 'read';
    loadRead(r, resumeTts, nativeResume);
    return;
  }
  renderNotFound();
}

// 朗读跨章自动跟页 / 原生跨章事件通过它替换当前历史记录
setTtsReplaceRoute(replaceRoute);

// 供测试 / 调试读取
export function getLastRenderedHash() {
  return lastRenderedHash;
}

export { shelfHash, bookHash };
