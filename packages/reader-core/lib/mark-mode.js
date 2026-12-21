// 划线模式：纯状态逻辑（不依赖 DOM），供 app.js 与单测共用。
// 正文渲染与选区映射仍由 app.js 用原生 DOM 完成（后续迁移组件栈时也保留原生选区能力）。

export const MARK_PLAIN_TOAST = '白话模式不支持划线，请先切换到原文或对照';
export const MARK_HINT_IDLE = '点句子直接划线 · 拖动可跨段';
export const MARK_HINT_INVALID = '请在原文段落内选择文字';
export const MARK_QUOTE_MAX = 60;

// 原文 / 对照可以按字符区间划线；白话正文与原文字句不同，不支持。
export function markModeAllowed(textMode) {
  return textMode !== 'plain';
}

// 把选区快照映射为底部模式条要显示的状态：
//   selection: 合法选区 { paragraph, start, end, exact, segments? } 或 null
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

// ---------- 点句子直接划线：把段落原文切成句 ----------

const SENTENCE_END = /[。！？!?；;…]/
const SENTENCE_CLOSERS = /[”’」』】）)》〕〉"']/
const WHITESPACE = /\s/
// 行内夹批 / 括注里的标点不拆句（例如红楼脂评本正文里的【甲戌侧批：…。】）
const BRACKET_PAIRS = { '【': '】', '（': '）' }

// 返回段落原文里的句子区间 [{ start, end }]（半开区间，去掉首尾空白，换行也作为句子边界）。
export function sentenceRanges(text) {
  const s = typeof text === 'string' ? text : String(text || '');
  const out = [];
  const push = function (from, to) {
    while (from < to && WHITESPACE.test(s[from])) from++;
    while (to > from && WHITESPACE.test(s[to - 1])) to--;
    if (to > from) out.push({ start: from, end: to });
  };
  const len = s.length;
  let start = 0;
  let i = 0;
  while (i < len) {
    const ch = s[i];
    if (ch === '\n' || ch === '\r') {
      push(start, i);
      if (ch === '\r' && s[i + 1] === '\n') i++;
      i++;
      start = i;
      continue;
    }
    const close = BRACKET_PAIRS[ch];
    if (close) {
      const endIdx = s.indexOf(close, i + 1);
      if (endIdx > i) { i = endIdx + 1; continue; }
    }
    if (SENTENCE_END.test(ch)) {
      let end = i + 1;
      // 连在一起的终止符（“！？”、“……”）算同一句的结尾
      while (end < len && SENTENCE_END.test(s[end])) end++;
      // 紧跟终止符的后引号 / 后括号归入本句
      while (end < len && SENTENCE_CLOSERS.test(s[end])) end++;
      push(start, end);
      start = end;
      i = end;
      continue;
    }
    i++;
  }
  push(start, len);
  return out;
}

// 点击位置对应的字符下标 → 句子区间；点在句末 / 空白间隙时取最近的句子（优先前一句）。
export function sentenceRangeAt(text, offset) {
  const s = typeof text === 'string' ? text : String(text || '');
  const ranges = sentenceRanges(s);
  if (!ranges.length) return null;
  const raw = Number(offset);
  const pos = Math.max(0, Math.min(s.length, Number.isFinite(raw) ? Math.floor(raw) : 0));
  for (const r of ranges) {
    if (pos >= r.start && pos < r.end) return r;
  }
  for (const r of ranges) {
    if (pos === r.end) return r;
  }
  let best = null;
  let bestDist = Infinity;
  for (const r of ranges) {
    const dist = pos < r.start ? r.start - pos : (pos > r.end ? pos - r.end : 0);
    if (dist < bestDist) {
      best = r;
      bestDist = dist;
    }
  }
  return best;
}
