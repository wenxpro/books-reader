<template>
  <SheetShell v-if="book && edition" kind="bookmarks" title="书签" :sub="book.title + ' · ' + edition.name" close-label="关闭书签">
    <button type="button" class="ghost-btn bookmark-add-btn" data-action="add-bookmark" :disabled="hasCurrent" @click="addCurrentBookmark">
      {{ hasCurrent ? '当前段落已在书签中' : '添加当前位置书签' }}
    </button>
    <ol v-if="marks.length" class="bookmark-list">
      <li v-for="b in marks" :key="bookmarkKey(b)" class="bookmark-item">
        <a class="bookmark-link" :href="readHash(book.id, edition.id, b.chapter, b.paragraph)">
          <span class="bookmark-chap">{{ chapterLabel(b.chapter) }}</span>
          <span class="bookmark-text">{{ b.text || ('第 ' + (b.paragraph + 1) + ' 段') }}</span>
        </a>
        <button type="button" class="bookmark-del" data-action="remove-bookmark" :data-key="bookmarkKey(b)" aria-label="删除这个书签" @click="removeBookmarkByKey(bookmarkKey(b))">
          <AppIcon name="close" />
        </button>
      </li>
    </ol>
    <p v-else class="bookmark-empty">还没有书签。读到想记住的地方，点这里添加当前段落。</p>
  </SheetShell>
</template>

<script setup>
import { computed, ref } from 'vue';
import { app, findBook, findEdition, bookUnit } from '../../core/app-state.js';
import { reader, currentParagraphFromScroll } from '../../core/reader.js';
import { addCurrentBookmark, removeBookmarkByKey } from '../../core/bookmarks.js';
import { listBookmarks, bookmarkKey } from '../../../lib/state.js';
import { readHash } from '../../../lib/router.js';
import SheetShell from '../SheetShell.vue';
import AppIcon from '../AppIcon.vue';

const currentP = ref(0);
try { currentP.value = currentParagraphFromScroll(); } catch (err) { currentP.value = 0; }

const book = computed(function () { return reader.ctx ? findBook(reader.ctx.bookId) : null; });
const edition = computed(function () {
  return book.value && reader.ctx ? findEdition(book.value, reader.ctx.editionId) : null;
});
const marks = computed(function () {
  return book.value && edition.value ? listBookmarks(app.state, book.value.id, edition.value.id) : [];
});
const currentKey = computed(function () {
  if (!book.value || !edition.value || !reader.ctx) return '';
  return bookmarkKey({ bookId: book.value.id, editionId: edition.value.id, chapter: reader.ctx.n, paragraph: currentP.value });
});
const hasCurrent = computed(function () {
  return !!currentKey.value && marks.value.some(function (b) { return bookmarkKey(b) === currentKey.value; });
});

function chapterLabel(n) {
  if (!edition.value) return '';
  const ch = edition.value.chapters.find(function (c) { return c.n === n; });
  return ch ? ch.label + '　' + ch.name : '第 ' + n + ' ' + bookUnit(book.value);
}
</script>
