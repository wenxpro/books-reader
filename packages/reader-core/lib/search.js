// search.js — 全文搜索（纯函数，无 DOM 依赖）
// 索引格式（build-data.mjs 生成到 data/search-index.json）：
// { version: 1, generatedAt, books: [{ id, title, editions: [{ id, name, chapters: [{ n, label, name, paragraphs: [string] }] }] }] }
// 查询语义：空白分隔多个词，段落文本需包含全部词（AND，忽略大小写）；返回按书/版本/章节/段落顺序的片段结果。

export function parseSearchTerms(raw) {
  const seen = new Set();
  const out = [];
  const parts = String(raw == null ? '' : raw).trim().toLowerCase().split(/\s+/);
  for (const part of parts) {
    if (!part || seen.has(part)) continue;
    seen.add(part);
    out.push(part);
  }
  return out;
}

/** 截取包含首个命中词的一段摘要（折叠空白，首尾加省略号）。 */
export function buildSnippet(text, terms, opts) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '';
  const radius = (opts && Number.isFinite(opts.radius)) ? Number(opts.radius) : 36;
  const lower = raw.toLowerCase();
  let idx = -1;
  for (const term of terms || []) {
    const i = lower.indexOf(term);
    if (i >= 0 && (idx < 0 || i < idx)) idx = i;
  }
  if (idx < 0) idx = 0;
  let start = Math.max(0, idx - radius);
  let end = Math.min(raw.length, idx + Math.max(radius * 2, 60));
  if (start > 0) {
    const sp = raw.indexOf(' ', start);
    if (sp >= 0 && sp < idx) start = sp + 1;
  }
  if (end < raw.length) {
    const sp = raw.lastIndexOf(' ', end);
    if (sp > idx) end = sp;
  }
  const body = raw.slice(start, end).trim();
  return (start > 0 ? '…' : '') + body + (end < raw.length ? '…' : '');
}

/** 把文本按命中词切成 [{ text, hit }] 片段，用于安全高亮渲染。 */
export function highlightSegments(text, terms) {
  const raw = String(text || '');
  if (!raw || !Array.isArray(terms) || !terms.length) return [{ text: raw, hit: false }];
  const lower = raw.toLowerCase();
  const ranges = [];
  for (const term of terms) {
    if (!term) continue;
    let from = 0;
    while (from <= lower.length - term.length) {
      const i = lower.indexOf(term, from);
      if (i < 0) break;
      ranges.push([i, i + term.length]);
      from = i + Math.max(1, term.length);
    }
  }
  if (!ranges.length) return [{ text: raw, hit: false }];
  ranges.sort((a, b) => (a[0] - b[0]) || (b[1] - a[1]));
  const merged = [];
  for (const [s, e] of ranges) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  const out = [];
  let cur = 0;
  for (const [s, e] of merged) {
    if (s > cur) out.push({ text: raw.slice(cur, s), hit: false });
    out.push({ text: raw.slice(s, e), hit: true });
    cur = e;
  }
  if (cur < raw.length) out.push({ text: raw.slice(cur), hit: false });
  return out;
}

/**
 * 在搜索索引中查找 rawQuery。
 * @param {object} index data/search-index.json 的内容
 * @param {string} rawQuery 用户输入
 * @param {{ limit?: number, perChapter?: number }} [options]
 * @returns {Array<object>} 结果列表
 */
export function searchContent(index, rawQuery, options) {
  const terms = parseSearchTerms(rawQuery);
  if (!terms.length || !index || !Array.isArray(index.books)) return [];
  const limit = options && Number.isFinite(options.limit) ? options.limit : 80;
  const perChapter = options && Number.isFinite(options.perChapter) ? options.perChapter : 5;
  const results = [];
  for (const book of index.books) {
    if (!book || !Array.isArray(book.editions)) continue;
    for (const edition of book.editions) {
      if (!edition || !Array.isArray(edition.chapters)) continue;
      for (const chapter of edition.chapters) {
        if (!chapter || !Array.isArray(chapter.paragraphs)) continue;
        let chapterHits = 0;
        for (let p = 0; p < chapter.paragraphs.length; p++) {
          const text = String(chapter.paragraphs[p] || '');
          const hay = text.toLowerCase();
          let all = true;
          for (const term of terms) {
            if (!hay.includes(term)) { all = false; break; }
          }
          if (!all) continue;
          results.push({
            bookId: book.id,
            bookTitle: book.title || book.id,
            editionId: edition.id,
            editionName: edition.name || edition.id,
            chapter: chapter.n,
            chapterLabel: chapter.label || ('第 ' + chapter.n + ' 章'),
            chapterName: chapter.name || '',
            paragraph: p,
            snippet: buildSnippet(text, terms),
            text,
          });
          chapterHits += 1;
          if (results.length >= limit) return results;
          if (chapterHits >= perChapter) break;
        }
      }
    }
  }
  return results;
}
