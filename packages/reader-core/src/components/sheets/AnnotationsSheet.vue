<template>
  <SheetShell kind="annotations" title="笔记与划线" :sub="sub" close-label="关闭笔记与划线">
    <div v-if="groups.length" class="ann-filters" role="group" aria-label="按颜色筛选">
      <button type="button" class="ann-filter" :class="{ 'is-active': filter === 'all' }" data-action="annotation-filter" data-color="all"
              :aria-pressed="filter === 'all' ? 'true' : 'false'" @click="filter = 'all'">
        <span class="ann-filter-label">全部</span><span class="ann-filter-count">{{ counts.all }}</span>
      </button>
      <button v-for="id in HIGHLIGHT_COLORS" :key="id" type="button" class="ann-filter ann-filter--color"
              :class="{ 'is-active': filter === id, 'is-empty': !counts[id] }" data-action="annotation-filter" :data-color="id"
              :aria-pressed="filter === id ? 'true' : 'false'" @click="filter = id">
        <span class="ann-filter-dot" :data-color="id"></span>
        <span class="ann-filter-label">{{ colorLabel(id) }}</span>
        <span class="ann-filter-count">{{ counts[id] }}</span>
      </button>
    </div>

    <p v-if="!groups.length" class="ann-empty">还没有划线或笔记。在正文选中文字后，点「划线」或「写笔记」。</p>
    <p v-else-if="!filtered.length" class="ann-empty">这个颜色还没有划线，换一个颜色看看。</p>
    <ol v-else class="ann-list">
      <li v-for="g in filtered" :key="g.id" class="ann-item">
        <a class="ann-card" :href="readHash(g.bookId, g.editionId, g.chapter, g.paragraph)" :data-ann-id="g.id" :data-color="g.color">
          <span class="ann-dot" :data-color="g.color" aria-hidden="true"></span>
          <span class="ann-main">
            <span class="ann-meta">{{ cardMeta(g) }}</span>
            <span class="ann-quote" :data-color="g.color">{{ g.exact }}</span>
            <span v-if="g.note" class="ann-note">{{ g.note }}</span>
          </span>
          <span class="ann-chevron" aria-hidden="true"><AppIcon name="chevron" /></span>
        </a>
      </li>
    </ol>
  </SheetShell>
</template>

<script setup>
import { computed, ref } from 'vue';
import { app, findBook, findEdition, bookUnit } from '../../core/app-state.js';
import { listAnnotations, annotationEditionOrder } from '../../core/annotations.js';
import { colorLabel } from '../../core/highlight-colors.js';
import { HIGHLIGHT_COLORS } from '../../../lib/state.js';
import { groupAnnotationsForList, annotationColorCounts, filterAnnotationGroups, formatAnnotationParagraphs } from '../../../lib/annotation-list.js';
import { readHash } from '../../../lib/router.js';
import SheetShell from '../SheetShell.vue';
import AppIcon from '../AppIcon.vue';

const props = defineProps({
  scope: { type: String, default: 'book' },
  bookId: { type: String, default: '' },
});

const filter = ref('all');
const all = computed(function () { return props.scope === 'all'; });
const currentBook = computed(function () {
  return props.scope === 'book' ? findBook(props.bookId) : null;
});
const groups = computed(function () {
  const list = props.scope === 'all' ? listAnnotations(app.state) : listAnnotations(app.state, props.bookId);
  return groupAnnotationsForList(list, { order: annotationEditionOrder() });
});
const counts = computed(function () { return annotationColorCounts(groups.value); });
const filtered = computed(function () { return filterAnnotationGroups(groups.value, filter.value); });
const scopeName = computed(function () {
  if (all.value) return '全部书籍';
  return currentBook.value ? currentBook.value.title : '';
});
const sub = computed(function () {
  return scopeName.value + ' · 共 ' + groups.value.length + ' 条';
});

function cardMeta(g) {
  const b = findBook(g.bookId) || currentBook.value;
  const e = b ? findEdition(b, g.editionId) : null;
  const c = e ? e.chapters.find(function (x) { return x.n === g.chapter; }) : null;
  const metaParts = [];
  if (all.value) metaParts.push(b ? b.title : g.bookId);
  metaParts.push(
    e ? e.name : g.editionId,
    c ? c.label + '　' + c.name : ('第 ' + g.chapter + ' ' + (b ? bookUnit(b) : '章')),
    formatAnnotationParagraphs(g.paragraph, g.paragraphEnd)
  );
  return metaParts.filter(Boolean).join(' · ');
}
</script>
