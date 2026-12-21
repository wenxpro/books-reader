// 跨书关联气泡卡片：点击正文关联划线 / 标签后贴在锚点附近显示解读或对应原文
import { reactive } from 'vue';
import { findBook, findEdition, bookUnit, getRelation } from './app-state.js';
import { reader, onScrollDismiss } from './reader.js';
import { escHtml } from '../../lib/chapter-render.js';
import { REL_KIND_LABELS } from './config.js';

export const relPop = reactive({
  open: false,
  slides: [],
  activeIndex: 0,
  multi: false,
  hasFoot: false,
  ariaLabel: '关联段落',
  below: true,
  left: 0,
  top: 0,
  arrowX: 0,
});

let anchorEl = null;

export function getRelationAnchor() {
  return anchorEl;
}

function endpointMatchesContext(ep, ctx) {
  return !!ep && ep.bookId === ctx.bookId && ep.editionId === ctx.editionId && ep.chapter === ctx.n;
}

function highlightExactHtml(text, exact) {
  const t = String(text || '');
  const e = String(exact || '');
  if (!e) return escHtml(t).replace(/\n/g, '<br>');
  const idx = t.indexOf(e);
  if (idx < 0) return escHtml(t).replace(/\n/g, '<br>');
  return escHtml(t.slice(0, idx)).replace(/\n/g, '<br>') +
    '<mark class="rel-hit">' + escHtml(e).replace(/\n/g, '<br>') + '</mark>' +
    escHtml(t.slice(idx + e.length)).replace(/\n/g, '<br>');
}

export function closeRelationPopover() {
  if (!relPop.open) return;
  relPop.open = false;
  relPop.slides = [];
  relPop.activeIndex = 0;
  relPop.multi = false;
  relPop.hasFoot = false;
  anchorEl = null;
}

export function openRelationPopover(el) {
  if (!reader.ctx || !el) return;
  const ids = String(el.getAttribute('data-rels') || '').split(',').filter(Boolean);
  const rels = ids.map(getRelation).filter(Boolean);
  if (!rels.length) return;
  const current = reader.ctx;
  let anyFromHere = false;
  const slides = rels.map(function (rel) {
    const curIsSource = endpointMatchesContext(rel.source, current);
    if (curIsSource) anyFromHere = true;
    const other = curIsSource ? rel.target : rel.source;
    const otherBook = findBook(other.bookId);
    const otherEd = otherBook ? findEdition(otherBook, other.editionId) : null;
    const otherChap = otherEd ? otherEd.chapters.find(function (c) { return c.n === other.chapter; }) : null;
    const otherUnit = bookUnit(otherBook);
    const chapName = otherChap ? otherChap.label + '　' + otherChap.name : '第 ' + other.chapter + ' ' + otherUnit;
    const kind = REL_KIND_LABELS[rel.kind] || '解读';
    const bodyText = other.text || other.excerpt || '';
    return {
      kind: kind,
      fromBook: otherBook ? otherBook.title : other.bookId,
      chapName: chapName,
      title: rel.label || '关联段落',
      note: rel.note || '',
      bodyHtml: highlightExactHtml(bodyText, other.exact),
    };
  });
  anchorEl = el;
  relPop.slides = slides;
  relPop.activeIndex = 0;
  relPop.multi = rels.length > 1;
  relPop.hasFoot = relPop.multi;
  relPop.ariaLabel = anyFromHere ? '相关解读' : '对应原文';
  relPop.open = true;
}

export function relationGoTo(index) {
  const count = relPop.slides.length;
  if (count < 2) return;
  const next = Math.max(0, Math.min(count - 1, index));
  if (next === relPop.activeIndex) return;
  relPop.activeIndex = next;
}

export function relationNext() {
  if (relPop.activeIndex < relPop.slides.length - 1) relationGoTo(relPop.activeIndex + 1);
}

export function relationPrev() {
  if (relPop.activeIndex > 0) relationGoTo(relPop.activeIndex - 1);
}

onScrollDismiss(closeRelationPopover);
