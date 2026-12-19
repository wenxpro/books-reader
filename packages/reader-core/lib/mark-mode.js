// 划线模式：纯状态逻辑（不依赖 DOM），供 app.js 与单测共用。
// 正文渲染与选区映射仍由 app.js 用原生 DOM 完成（后续迁移组件栈时也保留原生选区能力）。

export const MARK_PLAIN_TOAST = '白话模式不支持划线，请先切换到原文或对照';
export const MARK_HINT_IDLE = '请长按或拖动，选择要划线的文字';
export const MARK_HINT_INVALID = '请在同一段文字内选择';
export const MARK_QUOTE_MAX = 60;

// 原文 / 对照可以按字符区间划线；白话正文与原文字句不同，不支持。
export function markModeAllowed(textMode) {
  return textMode !== 'plain';
}

// 把选区快照映射为底部模式条要显示的状态：
//   selection: 合法选区 { paragraph, start, end, exact } 或 null
//   flags.selectionPresent: 当前是否有非空系统选区
//   flags.inBody: 选区是否落在正文（.chapter-body）内
// 返回 { kind: 'valid' | 'invalid' | 'idle', canMark, canNote, text }。
export function markBarState(selection, flags) {
  const f = flags || {};
  const exact = selection && typeof selection.exact === 'string' ? selection.exact.trim() : '';
  if (exact) {
    const quote = exact.replace(/\s+/g, ' ');
    const shown = quote.length > MARK_QUOTE_MAX ? quote.slice(0, MARK_QUOTE_MAX) + '…' : quote;
    return { kind: 'valid', canMark: true, canNote: true, text: '已选：“' + shown + '”' };
  }
  if (f.selectionPresent && f.inBody) {
    return { kind: 'invalid', canMark: false, canNote: false, text: MARK_HINT_INVALID };
  }
  return { kind: 'idle', canMark: false, canNote: false, text: MARK_HINT_IDLE };
}
