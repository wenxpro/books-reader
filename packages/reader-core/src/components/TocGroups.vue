<template>
  <template v-for="g in edition.groups" :key="g.label">
    <section class="toc-group" :aria-label="g.label">
      <h3 class="toc-group-title">{{ g.label }}</h3>
      <ol class="toc-list">
        <li v-for="c in chaptersInGroup(g)" :key="c.n">
          <a class="toc-row" :class="{ 'is-read': isRead(app.state, book.id, edition.id, c.n), 'is-current': currentN === c.n }"
             :href="readHash(book.id, edition.id, c.n)" :aria-current="currentN === c.n ? 'true' : undefined">
            <span class="toc-label">{{ c.label }}</span>
            <span class="toc-name">{{ c.name }}</span>
            <span class="toc-mark" aria-hidden="true"><AppIcon v-if="isRead(app.state, book.id, edition.id, c.n)" name="check" /></span>
            <span v-if="isRead(app.state, book.id, edition.id, c.n)" class="sr-only">已读</span>
          </a>
        </li>
      </ol>
    </section>
  </template>
</template>

<script setup>
import { app } from '../core/app-state.js';
import { isRead } from '../../lib/state.js';
import { readHash } from '../../lib/router.js';
import AppIcon from './AppIcon.vue';

const props = defineProps({
  book: { type: Object, required: true },
  edition: { type: Object, required: true },
  currentN: { type: Number, default: null },
});

function chaptersInGroup(g) {
  return props.edition.chapters.filter(function (c) { return c.n >= g.from && c.n <= g.to; });
}
</script>
