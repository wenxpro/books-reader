// search.js — 全文搜索（纯函数，无 DOM 依赖）
// 索引格式（build-data.mjs 生成到 data/search-index.json）：
// { version: 1, generatedAt, books: [{ id, title, editions: [{ id, name, chapters: [{ n, label, name, paragraphs: [string] }] }] }] }
// 查询语义：空白分隔多个词，段落文本需包含全部词（AND，忽略大小写，匹配逻辑不变）；
// 结果按相关性排序（BM25 式：词频饱和 × 稀有度 × 篇幅归一，文档频率在查询时全量扫描统计），
// 同分保持书/版本/章节/段落原序；排序后依次套用每章上限与总数上限。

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

function countOccurrences(haystack, term) {
  let count = 0;
  let from = 0;
  for (;;) {
    const i = haystack.indexOf(term, from);
    if (i < 0) return count;
    count += 1;
    from = i + Math.max(1, term.length);
  }
}

/**
 * 在搜索索引中查找 rawQuery。匹配仍为多词 AND 子串；返回按相关性降序
 * （每条结果带 score 字段），同分保持原扫描顺序。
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
  const K1 = 1.2;
  const B = 0.75;
  const df = new Map(terms.map((t) => [t, 0]));
  let totalParagraphs = 0;
  let totalLength = 0;
  let order = 0;
  const candidates = [];
  for (const book of index.books) {
    if (!book || !Array.isArray(book.editions)) continue;
    for (const edition of book.editions) {
      if (!edition || !Array.isArray(edition.chapters)) continue;
      for (const chapter of edition.chapters) {
        if (!chapter || !Array.isArray(chapter.paragraphs)) continue;
        for (let p = 0; p < chapter.paragraphs.length; p++) {
          const text = String(chapter.paragraphs[p] || '');
          totalParagraphs += 1;
          totalLength += text.length;
          const hay = text.toLowerCase();
          const counts = terms.map((t) => countOccurrences(hay, t));
          if (counts.some((c) => c === 0)) continue;
          terms.forEach((t) => df.set(t, df.get(t) + 1));
          candidates.push({
            bookId: book.id,
            bookTitle: book.title || book.id,
            editionId: edition.id,
            editionName: edition.name || edition.id,
            chapter: chapter.n,
            chapterLabel: chapter.label || ('第 ' + chapter.n + ' 章'),
            chapterName: chapter.name || '',
            paragraph: p,
            text,
            counts,
            length: text.length,
            order: order++,
          });
        }
      }
    }
  }
  if (!candidates.length) return [];
  const avgdl = totalParagraphs ? totalLength / totalParagraphs : 1;
  const idf = new Map(terms.map((t) => {
    const d = df.get(t);
    return [t, Math.log(1 + (totalParagraphs - d + 0.5) / (d + 0.5))];
  }));
  for (const c of candidates) {
    let score = 0;
    terms.forEach((t, i) => {
      const tf = c.counts[i];
      score += idf.get(t) * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * (avgdl > 0 ? c.length / avgdl : 1)));
    });
    c.score = score;
  }
  candidates.sort((a, b) => (b.score - a.score) || (a.order - b.order));
  const results = [];
  const perChapterCounts = new Map();
  for (const c of candidates) {
    const key = c.bookId + '|' + c.editionId + '|' + c.chapter;
    const taken = perChapterCounts.get(key) || 0;
    if (taken >= perChapter) continue;
    perChapterCounts.set(key, taken + 1);
    results.push({
      bookId: c.bookId,
      bookTitle: c.bookTitle,
      editionId: c.editionId,
      editionName: c.editionName,
      chapter: c.chapter,
      chapterLabel: c.chapterLabel,
      chapterName: c.chapterName,
      paragraph: c.paragraph,
      snippet: buildSnippet(c.text, terms),
      text: c.text,
      score: c.score,
    });
    if (results.length >= limit) break;
  }
  return results;
}
