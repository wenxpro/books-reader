// public-notes.js — 公共笔记（books-notes 仓库发布包）的纯逻辑：归一化、锚点分组、
// 抄入我的笔记时的出处行、广场/筛选过滤。无 DOM 依赖，形状与 reviewer 本地 annotation 同构。
import { normalizeHighlightColor, HIGHLIGHT_COLORS } from './state.js';

export const PUBLIC_NOTES_ATTRIBUTION_SUFFIX = '（公共笔记）';

export function normalizeContributor(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 64) : '';
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : '';
  if (!id || !name) return null;
  const url = typeof raw.url === 'string' && /^https?:\/\//i.test(raw.url) ? raw.url.slice(0, 300) : '';
  return url ? { id, name, url } : { id, name };
}

export function publicAnchorKey(a) {
  return [a.bookId, a.editionId, a.chapter, a.paragraph, a.start, a.end].join('|');
}

export function normalizePublicAnnotation(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const contributor = normalizeContributor(raw.contributor);
  if (!contributor) return null;
  const { bookId, editionId, chapter, paragraph, start, end, exact } = raw;
  if (typeof bookId !== 'string' || !bookId || typeof editionId !== 'string' || !editionId) return null;
  if (!Number.isInteger(chapter) || chapter < 1 || !Number.isInteger(paragraph) || paragraph < 0) return null;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) return null;
  if (typeof exact !== 'string' || !exact) return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : '';
  if (!id) return null;
  const out = {
    id,
    bookId,
    editionId,
    chapter,
    paragraph,
    start,
    end,
    exact,
    note: typeof raw.note === 'string' ? raw.note : '',
    color: normalizeHighlightColor(raw.color),
    spoiler: raw.spoiler === true,
    contributor,
  };
  if (typeof raw.excerpt === 'string' && raw.excerpt) out.excerpt = raw.excerpt;
  if (typeof raw.groupId === 'string' && raw.groupId) out.groupId = raw.groupId;
  if (typeof raw.createdAt === 'number') out.createdAt = raw.createdAt;
  if (typeof raw.updatedAt === 'number') out.updatedAt = raw.updatedAt;
  return out;
}

export function normalizePublicBookmark(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const contributor = normalizeContributor(raw.contributor);
  if (!contributor) return null;
  const { bookId, editionId, chapter, paragraph, text, id } = raw;
  if (typeof id !== 'string' || !id) return null;
  if (typeof bookId !== 'string' || !bookId || typeof editionId !== 'string' || !editionId) return null;
  if (!Number.isInteger(chapter) || chapter < 1 || !Number.isInteger(paragraph) || paragraph < 0) return null;
  return {
    id,
    bookId,
    editionId,
    chapter,
    paragraph,
    text: typeof text === 'string' ? text : '',
    contributor,
  };
}

/** 归一化一个发布包（{annotations?, bookmarks?} 或清单条目）；丢弃非法条目并去重 id。 */
export function normalizePublicPack(raw) {
  const out = { annotations: [], bookmarks: [] };
  if (!raw || typeof raw !== 'object') return out;
  const seen = new Set();
  for (const item of Array.isArray(raw.annotations) ? raw.annotations : []) {
    const a = normalizePublicAnnotation(item);
    if (!a || seen.has(a.id)) continue;
    seen.add(a.id);
    out.annotations.push(a);
  }
  for (const item of Array.isArray(raw.bookmarks) ? raw.bookmarks : []) {
    const b = normalizePublicBookmark(item);
    if (!b || seen.has(b.id)) continue;
    seen.add(b.id);
    out.bookmarks.push(b);
  }
  return out;
}

/** 按锚点（段落 + 起止）合并同一位置的公共划线；保持输入顺序。 */
export function groupPublicAnnotationsByAnchor(annotations) {
  const groups = new Map();
  for (const a of annotations || []) {
    const key = publicAnchorKey(a);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  return groups;
}

/** 章节内公共划线的渲染描述（同一锚点多条合并为一条，供 chapter-render 叠加层使用）。 */
export function publicRenderMarks(pack, bookId, editionId, chapter) {
  const list = ((pack && pack.annotations) || []).filter(function (a) {
    return a.bookId === bookId && a.editionId === editionId && a.chapter === chapter;
  });
  const out = [];
  for (const [key, entries] of groupPublicAnnotationsByAnchor(list)) {
    const first = entries[0];
    const names = Array.from(new Set(entries.map(function (e) { return e.contributor.name; }).filter(Boolean)));
    const by = names.length ? names[0] + (entries.length > 1 ? ' +' + (entries.length - 1) : '') : '';
    out.push({
      paragraph: first.paragraph,
      key,
      start: first.start,
      end: first.end,
      color: first.color,
      count: entries.length,
      by,
    });
  }
  return out;
}

/** 取某个锚点下的全部公共划线条目（保持输入顺序）。 */
export function publicAnnotationsAtAnchor(pack, anchorKey) {
  return ((pack && pack.annotations) || []).filter(function (a) { return publicAnchorKey(a) === anchorKey; });
}

/** 抄入我的笔记时的笔记正文：原文 + 固定出处行（不可剥离）。 */
export function attributionLine(contributor) {
  const name = contributor && contributor.name ? contributor.name : '佚名';
  return '— ' + name + PUBLIC_NOTES_ATTRIBUTION_SUFFIX;
}

export function copyInNote(note, contributor) {
  const body = typeof note === 'string' ? note.trim() : '';
  const line = attributionLine(contributor);
  return body ? body + '\n' + line : line;
}

/** 广场/筛选：把公共笔记与书签摊平成列表项，并支持按书 / 贡献者 / 颜色 / 关键词过滤。 */
export function flattenPublicPack(pack, bookId) {
  const out = [];
  for (const a of (pack && pack.annotations) || []) {
    out.push({ kind: 'annotation', ...a, bookId: a.bookId || bookId });
  }
  for (const b of (pack && pack.bookmarks) || []) {
    out.push({ kind: 'bookmark', ...b, bookId: b.bookId || bookId, color: '' });
  }
  return out;
}

export function filterPublicEntries(entries, opts) {
  const o = opts || {};
  const query = typeof o.query === 'string' ? o.query.trim().toLowerCase() : '';
  const terms = query ? query.split(/\s+/).filter(Boolean) : [];
  return (entries || []).filter(function (e) {
    if (o.bookId && e.bookId !== o.bookId) return false;
    const cid = e.contributor ? e.contributor.id : '';
    if (o.contributorId && cid !== o.contributorId) return false;
    if (o.color && o.color !== 'all' && (e.kind !== 'annotation' || e.color !== o.color)) return false;
    if (o.kind && e.kind !== o.kind) return false;
    if (terms.length) {
      const hay = [e.note, e.excerpt, e.exact, e.text, e.contributor && e.contributor.name].filter(Boolean).join(' ').toLowerCase();
      if (!terms.every(function (t) { return hay.includes(t); })) return false;
    }
    return true;
  });
}

/** 汇总一组条目的贡献者（id/name/条数），按条目数降序、id 升序。 */
export function publicContributors(entries) {
  const map = new Map();
  for (const e of entries || []) {
    const c = e.contributor;
    if (!c) continue;
    const slot = map.get(c.id) || { id: c.id, name: c.name, url: c.url || '', count: 0 };
    slot.count += 1;
    map.set(c.id, slot);
  }
  return Array.from(map.values()).sort(function (a, b) {
    return (b.count - a.count) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}

export { HIGHLIGHT_COLORS };
