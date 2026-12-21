<template>
  <a class="book-card" :href="bookHash(book.id)">
    <div class="book-cover" aria-hidden="true">
      <span class="book-cover-era">{{ book.era }}</span>
      <span class="book-cover-title">{{ book.title }}</span>
      <span class="book-cover-seal">书</span>
    </div>
    <div class="book-card-body">
      <h3 class="book-card-title">{{ book.title }}</h3>
      <p class="book-card-author">{{ book.author }} · {{ book.era }}</p>
      <p class="book-card-blurb">{{ book.blurb }}</p>
      <div class="book-chips">
        <span v-if="typeLabel" class="chip">{{ typeLabel }}</span>
        <span v-for="e in book.editions" :key="e.id" class="chip">{{ e.name }}</span>
      </div>
      <div class="book-progress">
        <div class="bar" aria-hidden="true"><i :style="{ width: pct + '%' }"></i></div>
        <span>{{ rc > 0 ? ('已读 ' + rc + ' / ' + ed.chapterCount + ' ' + unit) : '未开始' }}</span>
      </div>
    </div>
  </a>
</template>

<script setup>
import { computed } from 'vue';
import { app, lastEditionForBook, bookUnit } from '../core/app-state.js';
import { readCount } from '../../lib/state.js';
import { bookHash } from '../../lib/router.js';
import { BOOK_TYPE_LABELS } from '../core/config.js';

const props = defineProps({
  book: { type: Object, required: true },
});

const ed = computed(function () { return lastEditionForBook(props.book); });
const rc = computed(function () { return readCount(app.state, props.book.id, ed.value.id); });
const pct = computed(function () {
  return ed.value.chapterCount ? Math.round((rc.value / ed.value.chapterCount) * 100) : 0;
});
const unit = computed(function () { return bookUnit(props.book); });
const typeLabel = computed(function () { return BOOK_TYPE_LABELS[props.book.type] || ''; });
</script>
