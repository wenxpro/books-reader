// 系统选区同步、原生菜单回调入口与 Web 底部选区工具条
import { reactive, watch } from 'vue';
import { reader, readerTextMode, onReaderContext, onBodyChanged } from './reader.js';
import { sheet, showToast } from './ui.js';
import { openNoteSheet, triggerHighlightSelection } from './annotations.js';
import { lastHighlightColor } from './highlight-colors.js';
import { relPop } from './relation-popover.js';
import { copyTextToClipboard } from './clipboard.js';
import { highlightAllowed, selectionBarState, HIGHLIGHT_PLAIN_TOAST } from '../../lib/selection-bar.js';
import { createSelectionMenuController } from '../../lib/selection-menu.js';

export const selectionMenu = createSelectionMenuController();

export const selectionUi = reactive({
  visible: false,
  kind: 'idle',
  text: '',
  canAct: false,
});

let nativeMenuReady = selectionMenu.isNative;
let pendingSelection = null;
let lastValidSelection = null;
let lastValidSelectionAt = 0;
let pendingSelectionClearTimer = 0;
let selectionBarGuardUntil = 0; // 点选区工具条按钮的宽限期：系统收起选区时不清掉待保存选区
let selectionSyncTimer = 0;
let nativeActionsEnabled = null;

// ---------- 选区快照（DOM 边界点 → 段落字符串下标） ----------

function clearNativeSelection() {
  try {
    const sel = window.getSelection && window.getSelection();
    if (sel && sel.removeAllRanges) sel.removeAllRanges();
  } catch (err) { /* ignore */ }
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

// 选区快照：同段内为 1 段；跨段拖动时按段落拆成多段（同段多选仍保持原结构）。
// 返回 { paragraph, start, end, exact, segments: [{ paragraph, start, end, exact }] } 或 null。
export function selectionContext() {
  if (!reader.ctx || readerTextMode() === 'plain') return null;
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
  const paragraphs = reader.ctx.paragraphs || [];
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

// ---------- 底部选区工具条（Web / PWA / Android / 原生回退） ----------

export function hideSelectionBar() {
  selectionUi.visible = false;
  document.body.classList.remove('selection-bar-open');
}

export function clearPendingSelection() {
  if (pendingSelectionClearTimer) {
    clearTimeout(pendingSelectionClearTimer);
    pendingSelectionClearTimer = 0;
  }
  pendingSelection = null;
  lastValidSelection = null;
  lastValidSelectionAt = 0;
}

// 原生菜单动作 / 工具条动作完成后清掉选区与暂存选区
export function clearSelectionState() {
  clearPendingSelection();
  selectionBarGuardUntil = 0;
  hideSelectionBar();
  clearNativeSelection();
}

function renderSelectionBar(flags, hasSelection) {
  if (!reader.ctx || nativeMenuReady || !highlightAllowed(readerTextMode()) || !hasSelection) {
    hideSelectionBar();
    return;
  }
  const state = selectionBarState(pendingSelection, flags || { selectionPresent: false, inBody: false });
  selectionUi.visible = true;
  selectionUi.kind = state.kind;
  selectionUi.text = state.text;
  selectionUi.canAct = state.canAct;
  document.body.classList.add('selection-bar-open');
}

export function updateSelectionFromSystem() {
  if (Date.now() < selectionBarGuardUntil) {
    scheduleSelectionSync(selectionBarGuardUntil - Date.now() + 80);
    return;
  }
  const inPanel = sheet.open || relPop.open;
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

function scheduleSelectionSync(delay) {
  if (selectionSyncTimer) clearTimeout(selectionSyncTimer);
  selectionSyncTimer = setTimeout(function () {
    selectionSyncTimer = 0;
    updateSelectionFromSystem();
  }, delay);
}

// 普通阅读里的任意正文选区都同步：原生 App 用于系统菜单动作，Web / Android 显示底部工具条
export function onSelectionChange() {
  scheduleSelectionSync(70);
}

// 点工具条按钮时不让系统把选区收起，并给 selectionchange 一个宽限期
export function holdSelection(e) {
  if (e && e.target && e.target.closest && e.target.closest('[data-action]')) {
    e.preventDefault();
    selectionBarGuardUntil = Date.now() + 450;
  }
}

// 拖动系统选区手柄时个别 WebView 的 selectionchange 会滞后，抬手后再补一次同步
export function onTouchEndSelection() {
  if (Date.now() >= selectionBarGuardUntil) onSelectionChange();
}

export function getPendingSelection() {
  return pendingSelection;
}

export function copyPendingSelection() {
  if (!pendingSelection) return;
  // 复制不清选区：方便复制后继续查词 / 划线
  copyTextToClipboard(
    pendingSelection.exact,
    function () { showToast('已复制所选文字'); },
    function () { showToast('复制失败，请重试'); }
  );
}

export function notePendingSelection() {
  if (!pendingSelection) return;
  openNoteSheet(pendingSelection, null);
}

export function highlightPendingSelection(color) {
  if (!pendingSelection) return;
  triggerHighlightSelection(pendingSelection, color || lastHighlightColor.value, clearSelectionState);
}

// ---------- 原生系统选区菜单回调入口（SelectionMenuPlugin.swift 调用） ----------

window.__selectionMenuAction = function (action) {
  if (!reader.ctx || (action !== 'highlight' && action !== 'note')) return;
  if (!highlightAllowed(readerTextMode())) {
    showToast(HIGHLIGHT_PLAIN_TOAST);
    return;
  }
  const sel = pendingSelection || selectionContext();
  if (!sel) {
    showToast('请在原文段落内选择文字');
    return;
  }
  if (action === 'note') openNoteSheet(sel, null);
  else triggerHighlightSelection(sel, lastHighlightColor.value, clearSelectionState);
};

// 原生菜单增强是否安装成功：成功走系统菜单（保留拷贝 / 查询），失败/不支持则用底部工具条兜底
export function initNativeSelectionMenu() {
  if (!selectionMenu.isNative) {
    nativeMenuReady = false;
    return;
  }
  selectionMenu.hasNativeMenu().then(function (ok) {
    nativeMenuReady = !!ok;
    if (!nativeMenuReady && selectionFlags().selectionPresent) updateSelectionFromSystem();
  });
}

export function syncSelectionMenuActions() {
  if (!selectionMenu.isNative) return;
  const enabled = !!reader.ctx && highlightAllowed(readerTextMode());
  if (enabled === nativeActionsEnabled) return;
  nativeActionsEnabled = enabled;
  selectionMenu.setActionsEnabled(enabled);
}

// 正文里的选区在面板打开 / 切换面板 / 正文重绘后失效
watch(function () { return sheet.sessionId; }, function () { clearSelectionState(); });
watch(function () { return relPop.open; }, function (open) { if (open) hideSelectionBar(); });
onReaderContext(function () { syncSelectionMenuActions(); });
onBodyChanged(function () {
  hideSelectionBar();
  clearPendingSelection();
  syncSelectionMenuActions();
});
