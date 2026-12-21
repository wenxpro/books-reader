// 选区划线：纯状态逻辑（不依赖 DOM），供 app.js 与单测共用。
// 正文渲染与选区映射仍由 app.js 用原生 DOM 完成（原生系统选区 + 菜单 / 底部工具条）。
import { DEFAULT_HIGHLIGHT_COLOR, HIGHLIGHT_COLORS } from './state.js';

export const HIGHLIGHT_PLAIN_TOAST = '白话模式不支持划线，请先切换到原文或对照';
// 5 种纯视觉划线色（不赋予语义分类）；旧记录 / 缺省为 amber
export const HIGHLIGHT_COLOR_LABELS = Object.freeze({
  amber: '琥珀黄',
  rose: '珊瑚粉',
  sage: '鼠尾草绿',
  sky: '雾蓝',
  lilac: '藕紫',
});
export const HIGHLIGHT_LAST_COLOR_KEY = 'books-zh:highlight-color';
export function highlightColorLabel(color) {
  return HIGHLIGHT_COLORS.includes(color) ? HIGHLIGHT_COLOR_LABELS[color] : HIGHLIGHT_COLOR_LABELS[DEFAULT_HIGHLIGHT_COLOR];
}
export const SELECTION_HINT_INVALID = '请在原文段落内选择文字';
export const SELECTION_QUOTE_MAX = 60;

// 原文 / 对照可以按字符区间划线；白话正文与原文字句不同，不支持。
export function highlightAllowed(textMode) {
  return textMode !== 'plain';
}

// 把选区快照映射为底部操作条要显示的状态：
//   selection: 合法选区 { paragraph, start, end, exact, segments? } 或 null
//   flags.selectionPresent: 当前是否有非空系统选区
//   flags.inBody: 选区是否落在正文（.chapter-body）内
// 返回 { kind: 'valid' | 'invalid' | 'idle', canAct, text }。
export function selectionBarState(selection, flags) {
  const f = flags || {};
  const exact = selection && typeof selection.exact === 'string' ? selection.exact.trim() : '';
  if (exact) {
    const quote = exact.replace(/\s+/g, ' ');
    const shown = quote.length > SELECTION_QUOTE_MAX ? quote.slice(0, SELECTION_QUOTE_MAX) + '…' : quote;
    return { kind: 'valid', canAct: true, text: '已选：“' + shown + '”' };
  }
  if (f.selectionPresent && f.inBody) {
    return { kind: 'invalid', canAct: false, text: SELECTION_HINT_INVALID };
  }
  return { kind: 'idle', canAct: false, text: '' };
}
