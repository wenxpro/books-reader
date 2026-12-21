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
// 用户自定义分类名（按颜色命名，如 金句 / 疑问 / 素材）；设备本地偏好，不进入备份
export const HIGHLIGHT_COLOR_NAMES_KEY = 'books-zh:highlight-color-names';
export const HIGHLIGHT_COLOR_NAME_MAX = 8;

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch (err) {
    return null;
  }
}

// 清洗单个分类名：折叠空白、去掉首尾空格、限制长度；空值回退默认色名
export function sanitizeHighlightColorName(value, fallback) {
  const base = HIGHLIGHT_COLOR_LABELS[DEFAULT_HIGHLIGHT_COLOR];
  const fb = typeof fallback === 'string' && fallback.trim() ? fallback.trim().slice(0, HIGHLIGHT_COLOR_NAME_MAX) : base;
  const clean = String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, HIGHLIGHT_COLOR_NAME_MAX);
  return clean || fb;
}

export function defaultHighlightColorNames() {
  return Object.assign({}, HIGHLIGHT_COLOR_LABELS);
}

// 读取分类名称：任何缺失 / 非法 / 空白都回退默认色名
export function readHighlightColorNames(storage) {
  const names = defaultHighlightColorNames();
  const store = resolveStorage(storage);
  if (!store || typeof store.getItem !== 'function') return names;
  try {
    const raw = store.getItem(HIGHLIGHT_COLOR_NAMES_KEY);
    if (!raw) return names;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return names;
    HIGHLIGHT_COLORS.forEach(function (id) {
      names[id] = sanitizeHighlightColorName(data[id], HIGHLIGHT_COLOR_LABELS[id]);
    });
  } catch (err) {
    // 损坏的偏好直接按默认名称处理
  }
  return names;
}

export function writeHighlightColorNames(storage, names) {
  const clean = {};
  HIGHLIGHT_COLORS.forEach(function (id) {
    const raw = names && typeof names === 'object' ? names[id] : '';
    clean[id] = sanitizeHighlightColorName(raw, HIGHLIGHT_COLOR_LABELS[id]);
  });
  const store = resolveStorage(storage);
  try {
    if (store && typeof store.setItem === 'function') store.setItem(HIGHLIGHT_COLOR_NAMES_KEY, JSON.stringify(clean));
  } catch (err) {
    // 隐私模式等写入失败时仅保留本次会话内名称
  }
  return clean;
}

export function highlightColorLabel(color, names) {
  const id = HIGHLIGHT_COLORS.includes(color) ? color : DEFAULT_HIGHLIGHT_COLOR;
  const custom = names && typeof names === 'object' && typeof names[id] === 'string' ? names[id].trim() : '';
  return sanitizeHighlightColorName(custom, HIGHLIGHT_COLOR_LABELS[id]);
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
