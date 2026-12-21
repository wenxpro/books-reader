// 全局事件：站内链接拦截（页面栈）、键盘、选区同步、滚动 / 缩放、左右滑动翻章、键盘 inset 与 PWA 安装提示
import { app, deferredInstall } from './app-state.js';
import { activeView, handleRouteLinkClick, replaceRoute } from './navigation.js';
import { findBook, findEdition } from './app-state.js';
import { reader, onScroll, onResize, flushReader } from './reader.js';
import {
  tts, rateMenuOpen, setRateMenu, acquireWakeLock, releaseWakeLock,
} from './tts.js';
import { sheet, closeSheet } from './ui.js';
import { relPop, closeRelationPopover, relationNext, relationPrev } from './relation-popover.js';
import { onSelectionChange, onTouchEndSelection } from './selection.js';
import { readHash } from '../../lib/router.js';

function isEditableTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = String(target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'ION-INPUT' || tag === 'ION-TEXTAREA' || tag === 'ION-SEARCHBAR';
}

// 全面屏手势：阅读页左右滑动切换上一回 / 下一回（避开屏幕边缘，留给系统返回手势）
function installReadSwipe() {
  let swipe = null;
  document.addEventListener('touchstart', function (e) {
    swipe = null;
    if (!e.touches || e.touches.length !== 1) return;
    if (activeView.value !== 'read' || !reader.ctx) return;
    if (relPop.open || sheet.open || document.documentElement.classList.contains('sheet-open')) return;
    const t = e.touches[0];
    if (t.clientX < 28 || t.clientX > window.innerWidth - 28) return;
    const target = e.target;
    if (target && target.closest && target.closest('a, button, input, select, textarea, ion-button, ion-input, ion-textarea, ion-searchbar, .rel-pop, .sheet, .tts-bar, .selection-bar, .reader-nav, .reader-top, ion-modal, .ion-overlay-wrapper')) return;
    const sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed) return;
    swipe = { x: t.clientX, y: t.clientY, time: Date.now() };
  }, { passive: true });
  document.addEventListener('touchend', function (e) {
    const start = swipe;
    swipe = null;
    if (!start || !reader.ctx) return;
    const t = e.changedTouches && e.changedTouches[0];
    if (!t || Date.now() - start.time > 700) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy) * 2.2) return;
    const sel = window.getSelection && window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const ctx = reader.ctx;
    const book = findBook(ctx.bookId);
    const edition = book ? findEdition(book, ctx.editionId) : null;
    if (!edition) return;
    const cur = edition.chapters.find(function (c) { return c.n === ctx.n; });
    if (!cur) return;
    const idx = edition.chapters.indexOf(cur) + (dx < 0 ? 1 : -1);
    const target = edition.chapters[idx];
    if (target) replaceRoute(readHash(book.id, edition.id, target.n));
  }, { passive: true });
  document.addEventListener('touchcancel', function () { swipe = null; }, { passive: true });
}

// 软键盘弹出时缩小固定定位抽屉的可视区域，让搜索框与结果停在键盘上方
// 来源一：visualViewport（iOS / 浏览器）；来源二：Android 原生 IME insets 桥（edge-to-edge 覆盖式键盘）
function syncKeyboardInset() {
  const vv = window.visualViewport;
  const viewportInset = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
  const inset = Math.max(viewportInset, nativeKeyboardInset);
  document.documentElement.style.setProperty('--keyboard-inset', inset + 'px');
}

let nativeKeyboardInset = 0;

export function installGlobalEvents() {
  window.__setKeyboardInset = function (px) {
    const n = Number(px);
    if (!Number.isFinite(n)) return;
    nativeKeyboardInset = Math.max(0, Math.round(n));
    syncKeyboardInset();
  };
  syncKeyboardInset();
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncKeyboardInset);
    window.visualViewport.addEventListener('scroll', syncKeyboardInset);
  }
  window.addEventListener('resize', syncKeyboardInset, { passive: true });
  window.addEventListener('orientationchange', syncKeyboardInset, { passive: true });

  // 站内链接（含 v-html 正文里的链接 / 卡片）统一走页面栈拦截；点击外部时关闭朗读语速菜单
  document.addEventListener('click', function (e) {
    const actionEl = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (rateMenuOpen.value) {
      const menuAction = actionEl && actionEl.getAttribute('data-action');
      if (menuAction !== 'set-tts-rate' && menuAction !== 'tts-rate-menu') setRateMenu(false);
    }
    const link = e.target && e.target.closest ? e.target.closest('a') : null;
    if (link) handleRouteLinkClick(e, link);
  });

  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.classList &&
        (e.target.classList.contains('xref') || e.target.classList.contains('user-hl'))) {
      e.preventDefault();
      e.target.click();
      return;
    }
    if (relPop.open) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRelationPopover();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        if (e.key === 'ArrowLeft') relationPrev();
        else relationNext();
        return;
      }
    }
    if (e.key === 'Escape' && rateMenuOpen.value) {
      e.preventDefault();
      setRateMenu(false);
      return;
    }
    if (e.key === 'Escape' && sheet.open) {
      e.preventDefault();
      closeSheet();
      return;
    }
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (!reader.ctx || sheet.open) return;
    if (isEditableTarget(e.target)) return;
    const ctx = reader.ctx;
    const book = findBook(ctx.bookId);
    const edition = book ? findEdition(book, ctx.editionId) : null;
    if (!edition) return;
    const dir = e.key === 'ArrowLeft' ? -1 : 1;
    const cur = edition.chapters.find(function (c) { return c.n === ctx.n; });
    if (!cur) return;
    const idx = edition.chapters.indexOf(cur) + dir;
    const target = edition.chapters[idx];
    if (target) replaceRoute(readHash(book.id, edition.id, target.n));
  });

  document.addEventListener('selectionchange', onSelectionChange);
  document.addEventListener('touchend', onTouchEndSelection, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize, { passive: true });

  installReadSwipe();

  window.addEventListener('pagehide', function () { flushReader(); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      flushReader();
      releaseWakeLock();
      return;
    }
    // 切回前台：有些手机浏览器会在后台静默掐断语音，这里尝试从当前段续上
    if (tts.supported && tts.getInfo().state === 'playing') {
      acquireWakeLock();
      setTimeout(function () { tts.recover(); }, 500);
    }
  });
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    if (tts.supported && tts.getInfo().state === 'playing') {
      acquireWakeLock();
      setTimeout(function () { tts.recover(); }, 500);
    }
  });

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredInstall.value = e;
  });
}

export function installApp() {
  if (deferredInstall.value && typeof deferredInstall.value.prompt === 'function') {
    deferredInstall.value.prompt();
    deferredInstall.value = null;
  }
}
