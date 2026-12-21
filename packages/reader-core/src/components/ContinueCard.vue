<template>
  <section v-if="info" class="continue-wrap" aria-label="继续阅读">
    <a class="continue-card" :href="readHash(info.book.id, info.edition.id, info.chapter.n)">
      <span class="continue-eyebrow">继续阅读</span>
      <span class="continue-book">{{ info.book.title }}<span class="continue-edition">{{ info.edition.name }}</span></span>
      <span class="continue-chapter">{{ info.chapter.label }}　{{ info.chapter.name }}</span>
      <span class="continue-foot">
        <span>已读 {{ info.readCount }} / {{ info.edition.chapterCount }} {{ info.unit }}</span>
        <span class="continue-arrow" aria-hidden="true">→</span>
      </span>
    </a>
  </section>
</template>

<script setup>
import { computed } from 'vue';
import { app, findBook, findEdition, bookUnit } from '../core/app-state.js';
import { getLastLocation, readCount } from '../../lib/state.js';
import { readHash } from '../../lib/router.js';

const info = computed(function () {
  const last = getLastLocation(app.state);
  if (!last) return null;
  const book = findBook(last.bookId);
  const edition = book ? findEdition(book, last.editionId) : null;
  if (!book || !edition) return null;
  const chapter = edition.chapters.find(function (c) { return c.n === last.chapter; });
  if (!chapter) return null;
  return {
    book: book,
    edition: edition,
    chapter: chapter,
    readCount: readCount(app.state, book.id, edition.id),
    unit: bookUnit(book),
  };
});
</script>
