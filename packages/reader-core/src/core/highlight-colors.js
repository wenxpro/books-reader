// 划线颜色分类名称与「上次用色」（localStorage，不进入备份）
import { ref } from 'vue';
import { DEFAULT_HIGHLIGHT_COLOR, normalizeHighlightColor } from '../../lib/state.js';
import {
  HIGHLIGHT_LAST_COLOR_KEY, readHighlightColorNames, writeHighlightColorNames, highlightColorLabel,
} from '../../lib/selection-bar.js';

function readLastHighlightColor() {
  try {
    return normalizeHighlightColor(localStorage.getItem(HIGHLIGHT_LAST_COLOR_KEY) || '');
  } catch (err) {
    return DEFAULT_HIGHLIGHT_COLOR;
  }
}

export const highlightColorNames = ref(readHighlightColorNames());
export const lastHighlightColor = ref(readLastHighlightColor());

export function rememberHighlightColor(color) {
  const value = normalizeHighlightColor(color);
  lastHighlightColor.value = value;
  try {
    localStorage.setItem(HIGHLIGHT_LAST_COLOR_KEY, value);
  } catch (err) {
    // 隐私模式等写入失败时只保留本次会话内的默认色
  }
  return value;
}

export function colorLabel(color) {
  return highlightColorLabel(color, highlightColorNames.value);
}

export function saveHighlightColorNames(picked) {
  highlightColorNames.value = writeHighlightColorNames(null, picked);
  return highlightColorNames.value;
}
