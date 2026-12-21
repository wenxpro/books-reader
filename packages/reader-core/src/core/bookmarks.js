// 书签：面板打开、添加当前位置书签、段落摘录
import { app, persist, findBook, findEdition } from './app-state.js';
import { reader, readerUnit, readerTextMode, currentParagraphFromScroll } from './reader.js';
import { showToast, openSheet } from './ui.js';
import { addBookmark, removeBookmark } from '../../lib/state.js';
import { stripSpeechAnnotations } from '../../lib/tts.js';

export function bookmarkParagraphs() {
  if (!reader.ctx) return [];
  if (readerTextMode() !== 'original' && reader.ctx.plainParagraphs && reader.ctx.plainParagraphs.length) {
    return reader.ctx.plainParagraphs;
  }
  return reader.ctx.paragraphs || [];
}

export function paragraphExcerpt(paragraphs, idx) {
  const raw = Array.isArray(paragraphs) ? (paragraphs[idx] || '') : '';
  const clean = stripSpeechAnnotations(raw).replace(/\s+/g, ' ').trim();
  return clean.length > 64 ? clean.slice(0, 64) + '…' : clean;
}

export function openBookmarksSheet() {
  if (!reader.ctx) return;
  openSheet('bookmarks', {});
}

export function addCurrentBookmark() {
  if (!reader.ctx) return;
  const ctx = reader.ctx;
  const p = currentParagraphFromScroll();
  const book = findBook(ctx.bookId);
  const edition = book ? findEdition(book, ctx.editionId) : null;
  const chapter = edition ? edition.chapters.find(function (c) { return c.n === ctx.n; }) : null;
  const b = addBookmark(app.state, {
    bookId: ctx.bookId,
    editionId: ctx.editionId,
    chapter: ctx.n,
    paragraph: p,
    text: paragraphExcerpt(bookmarkParagraphs(), p),
  });
  if (!b) { showToast('添加书签失败'); return; }
  persist();
  showToast('已添加书签 · ' + (chapter ? chapter.label : '第 ' + ctx.n + ' ' + readerUnit()) + ' 第 ' + (p + 1) + ' 段');
}

export function removeBookmarkByKey(key) {
  if (!key) return;
  if (removeBookmark(app.state, key)) {
    persist();
    showToast('已删除书签');
  }
}
