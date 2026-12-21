// annotation-list.js — 「笔记与划线」列表的纯逻辑：跨段整组合并、按颜色筛选与计数（不依赖 DOM）
import { HIGHLIGHT_COLORS, normalizeHighlightColor } from './state.js';

function compareGroups(a, b, order) {
  if (order) {
    const ao = order[a.bookId + '\u0000' + a.editionId];
    const bo = order[b.bookId + '\u0000' + b.editionId];
    if (ao !== undefined || bo !== undefined) {
      const rank = (ao === undefined ? 99999 : ao) - (bo === undefined ? 99999 : bo);
      if (rank !== 0) return rank;
    }
  }
  return (a.chapter - b.chapter)
    || (a.paragraph - b.paragraph)
    || (a.start - b.start)
    || (a.createdAt - b.createdAt)
    || String(a.id).localeCompare(String(b.id));
}

// 把 annotations 合并成列表条目：跨段划线（同 groupId）合并为一条，quote 用换行连接；
// 单段 / 旧记录（无 groupId）各为一条。返回按章 / 段 / 起点排序的数组。
// options.order 可选：{ '<bookId>\0<editionId>': rank } 用于全书列表按书架顺序 / 版本顺序排。
export function groupAnnotationsForList(annotations, options) {
  const order = options && options.order ? options.order : null;
  const list = Array.isArray(annotations) ? annotations.filter(Boolean) : [];
  const buckets = new Map();
  list.forEach(function (a) {
    const key = a.groupId
      ? [a.bookId, a.editionId, a.chapter, a.groupId].join('\u0000')
      : 'id:' + a.id;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(a);
  });
  const groups = [];
  buckets.forEach(function (members) {
    members.sort(function (a, b) {
      return (a.paragraph - b.paragraph) || (a.start - b.start) || (a.createdAt - b.createdAt);
    });
    const first = members[0];
    const last = members[members.length - 1];
    let note = '';
    for (let i = 0; i < members.length; i++) {
      if (members[i].note) { note = members[i].note; break; }
    }
    let createdAt = Infinity;
    members.forEach(function (m) {
      const ts = Number(m.createdAt);
      if (Number.isFinite(ts) && ts < createdAt) createdAt = ts;
    });
    groups.push({
      id: first.id,
      ids: members.map(function (m) { return m.id; }),
      annotations: members.slice(),
      bookId: first.bookId,
      editionId: first.editionId,
      chapter: first.chapter,
      paragraph: first.paragraph,
      paragraphEnd: last.paragraph,
      start: first.start,
      exact: members.map(function (m) { return m.exact; }).join('\n'),
      note: note,
      color: normalizeHighlightColor(first.color),
      createdAt: Number.isFinite(createdAt) ? createdAt : 0,
    });
  });
  groups.sort(function (a, b) { return compareGroups(a, b, order); });
  return groups;
}

// 颜色计数：{ all, amber, rose, sage, sky, lilac }
export function annotationColorCounts(groups) {
  const counts = { all: 0 };
  HIGHLIGHT_COLORS.forEach(function (id) { counts[id] = 0; });
  (Array.isArray(groups) ? groups : []).forEach(function (g) {
    counts.all += 1;
    const color = normalizeHighlightColor(g && g.color);
    counts[color] = (counts[color] || 0) + 1;
  });
  return counts;
}

// color 为 'all' / 空 / 未知时返回全部
export function filterAnnotationGroups(groups, color) {
  const list = Array.isArray(groups) ? groups : [];
  if (!color || color === 'all' || !HIGHLIGHT_COLORS.includes(color)) return list.slice();
  return list.filter(function (g) { return normalizeHighlightColor(g && g.color) === color; });
}

// 「第 3 段」/「第 3–5 段」
export function formatAnnotationParagraphs(startParagraph, endParagraph) {
  const a = Number(startParagraph);
  const b = Number(endParagraph);
  if (!Number.isInteger(a) || a < 0) return '';
  if (Number.isInteger(b) && b > a) return '第 ' + (a + 1) + '–' + (b + 1) + ' 段';
  return '第 ' + (a + 1) + ' 段';
}
