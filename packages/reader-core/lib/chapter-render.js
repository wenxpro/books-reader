// chapter-render.js — 章节正文 / 跨书关联的纯渲染函数（无 DOM 依赖，Vue 组件与测试共用）
import { normalizeHighlightColor } from './state.js';

export function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// ---------- 跨书关联（Relation）索引与渲染 ----------

export function relationChapterKey(bookId, editionId, n) {
  return bookId + ':' + editionId + ':' + n;
}

export function buildRelationIndex(relations) {
  const byId = new Map();
  const index = new Map();
  for (const rel of relations || []) {
    byId.set(rel.id, rel);
    for (const side of ['source', 'target']) {
      const ep = rel[side];
      if (!ep) continue;
      const key = relationChapterKey(ep.bookId, ep.editionId, ep.chapter);
      if (!index.has(key)) index.set(key, []);
      index.get(key).push({
        relId: rel.id,
        side: side,
        paragraph: ep.paragraph,
        start: ep.start,
        end: ep.end,
        exact: ep.exact,
      });
    }
  }
  return { byId, index };
}

export function chapterRelations(relationIndex, bookId, editionId, n) {
  if (!relationIndex) return [];
  return relationIndex.get(relationChapterKey(bookId, editionId, n)) || [];
}

export function endpointHasSpan(ep) {
  return Number.isInteger(ep.start) && Number.isInteger(ep.end) && ep.end > ep.start;
}

export function endpointsAt(endpoints, paragraph) {
  return (endpoints || []).filter(function (ep) { return ep.paragraph === paragraph; });
}

export function relChipHtml(eps) {
  if (!eps || !eps.length) return '';
  const ids = [];
  const sides = {};
  eps.forEach(function (ep) {
    if (ids.indexOf(ep.relId) < 0) ids.push(ep.relId);
    sides[ep.side] = true;
  });
  const label = Object.keys(sides).length > 1 ? '关联' : (sides.source ? '解读' : '原文');
  return '<button type="button" class="rel-chip" data-action="open-relations" data-rels="' +
    escHtml(ids.join(',')) + '">' + label + ' · ' + ids.length + '</button>';
}

export function highlightMap(annotations) {
  const map = {};
  (annotations || []).forEach(function (a) {
    if (!map[a.paragraph]) map[a.paragraph] = [];
    map[a.paragraph].push(a);
  });
  return map;
}

// 把段落文本按关联锚点、用户划线与公共笔记（别人的划线）的起止位置切成片段：
// - 命中关联锚点的片段包成可点击的 <mark class="xref">（优先响应关联气泡）；
// - 只命中用户划线的片段包成 <mark class="user-hl" data-hl="...">，点击打开/编辑笔记；
// - 其余命中公共划线的片段包成 <mark class="public-hl" data-pub="...">（虚线下划线 + 署名角标），点击查看/抄入；
// - 本地我的划线优先于公共层；其余转义为纯文本，换行变 <br>。
// publicHls 条目：{ key, start, end, color, count, by }（同一锚点并为一条）
export function decorateInnerHtml(text, eps, userHls, publicHls) {
  const spans = (eps || []).filter(endpointHasSpan);
  const hls = (userHls || []).filter(function (h) {
    return Number.isInteger(h.start) && Number.isInteger(h.end) && h.start >= 0 && h.end > h.start && h.end <= text.length;
  });
  const pubs = (publicHls || []).filter(function (h) {
    return Number.isInteger(h.start) && Number.isInteger(h.end) && h.start >= 0 && h.end > h.start && h.end <= text.length;
  });
  if (!spans.length && !hls.length && !pubs.length) return escHtml(text).replace(/\n/g, '<br>');
  const points = [0, text.length];
  spans.forEach(function (ep) {
    points.push(Math.max(0, Math.min(text.length, ep.start)));
    points.push(Math.max(0, Math.min(text.length, ep.end)));
  });
  hls.forEach(function (h) {
    points.push(h.start);
    points.push(h.end);
  });
  pubs.forEach(function (p) {
    points.push(p.start);
    points.push(p.end);
  });
  const cuts = Array.from(new Set(points)).sort(function (a, b) { return a - b; });
  let html = '';
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    if (a >= b) continue;
    const segHtml = escHtml(text.slice(a, b)).replace(/\n/g, '<br>');
    const ids = [];
    spans.forEach(function (ep) {
      if (ep.start <= a && ep.end >= b && ids.indexOf(ep.relId) < 0) ids.push(ep.relId);
    });
    const activeHls = hls.filter(function (h) { return h.start <= a && h.end >= b; });
    const activePubs = pubs.filter(function (p) { return p.start <= a && p.end >= b; });
    if (ids.length) {
      html += '<mark class="xref' + (activeHls.length ? ' has-user-hl' : '') + '" role="button" tabindex="0" data-action="open-relations" data-rels="' +
        escHtml(ids.join(',')) + '">' + segHtml + '</mark>';
    } else if (activeHls.length) {
      const hl = activeHls[0];
      html += '<mark class="user-hl' + (hl.note ? ' has-note' : '') + '" data-color="' + escHtml(normalizeHighlightColor(hl.color)) +
        '" role="button" tabindex="0" data-action="open-note" data-hl="' + escHtml(hl.id) + '">' + segHtml + '</mark>';
    } else if (activePubs.length) {
      const pub = activePubs[0];
      html += '<mark class="public-hl' + (pub.count > 1 ? ' is-multi' : '') + '" data-color="' + escHtml(normalizeHighlightColor(pub.color)) +
        '" role="button" tabindex="0" data-action="open-public-note" data-pub="' + escHtml(pub.key || '') + '"' +
        (b === pub.end && pub.by ? ' data-by="' + escHtml(pub.by) + '"' : '') + '>' + segHtml + '</mark>';
    } else {
      html += segHtml;
    }
  }
  return html;
}

// opts.inline：是否在文字里渲染行内划线；opts.chips：'all' | 'nonSpan' | 'none' 段落后的关联标签
export function paragraphsHtml(paragraphs, relEndpoints, opts, hlsByPara, pubsByPara) {
  const inline = !!(opts && opts.inline);
  const chipMode = (opts && opts.chips) || 'none';
  return paragraphs.map(function (p, i) {
    const eps = endpointsAt(relEndpoints, i);
    const hls = hlsByPara ? hlsByPara[i] : null;
    const pubs = pubsByPara ? pubsByPara[i] : null;
    const inner = inline ? decorateInnerHtml(p, eps, hls, pubs) : escHtml(p).replace(/\n/g, '<br>');
    let chips = '';
    if (chipMode === 'all') chips = relChipHtml(eps);
    else if (chipMode === 'nonSpan') chips = relChipHtml(eps.filter(function (ep) { return !endpointHasSpan(ep); }));
    return '<p data-p="' + i + '">' + inner + '</p>' + chips;
  }).join('');
}

// 正文渲染：原文 / 白话 / 逐段对照。对照时每对 [data-p] 是整体，朗读和滚动都以它为段落单位。
// publicAnnotations：公共笔记的渲染描述（见 lib/public-notes.js publicRenderMarks）。
export function chapterBodyHtml(mode, paragraphs, plainParagraphs, relEndpoints, annotations, publicAnnotations) {
  const orig = Array.isArray(paragraphs) ? paragraphs : [];
  const plain = Array.isArray(plainParagraphs) && plainParagraphs.length ? plainParagraphs : null;
  const hlsByPara = highlightMap(annotations);
  const pubsByPara = highlightMap(publicAnnotations);
  if (mode === 'plain' && plain) {
    // 白话正文与原文字句不同，无法按字符区间划线，改为在对应段落后给出关联/笔记标签
    return '<div class="chapter-body chapter-body--plain">' +
      paragraphsHtml(plain, relEndpoints, { inline: false, chips: 'all' }) + '</div>';
  }
  if (mode === 'parallel' && plain) {
    const n = Math.max(orig.length, plain.length);
    let html = '';
    for (let i = 0; i < n; i++) {
      const o = orig[i] || '';
      const t = plain[i] || '';
      const eps = endpointsAt(relEndpoints, i);
      const bareChips = relChipHtml(eps.filter(function (ep) { return !endpointHasSpan(ep); }));
      html += '<div class="para-pair" data-p="' + i + '">' +
        (o ? '<p class="para-orig">' + decorateInnerHtml(o, eps, hlsByPara[i], pubsByPara[i]) + '</p>' + bareChips : '') +
        (t ? '<p class="para-plain">' + escHtml(t).replace(/\n/g, '<br>') + '</p>' : '') +
      '</div>';
    }
    return '<div class="chapter-body chapter-body--parallel">' + html + '</div>';
  }
  return '<div class="chapter-body">' +
    paragraphsHtml(orig, relEndpoints, { inline: true, chips: 'nonSpan' }, hlsByPara, pubsByPara) + '</div>';
}
