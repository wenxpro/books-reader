<template>
  <SheetShell kind="toc" title="目录" :sub="sub" close-label="关闭目录">
    <div ref="rootRef">
      <TocGroups v-if="book && edition" :book="book" :edition="edition" :current-n="currentN" />
    </div>
  </SheetShell>
</template>

<script setup>
import { computed, ref, onMounted, nextTick, watch } from 'vue';
import { readState } from '../../core/reader.js';
import { sheet } from '../../core/ui.js';
import SheetShell from '../SheetShell.vue';
import TocGroups from '../TocGroups.vue';

const rootRef = ref(null);
const book = computed(function () { return readState.book; });
const edition = computed(function () { return readState.edition; });
const currentN = computed(function () { return readState.n; });
const sub = computed(function () {
  return book.value && edition.value ? (book.value.title + ' · ' + edition.value.name) : '';
});

function scrollToCurrent() {
  const cur = rootRef.value ? rootRef.value.querySelector('.is-current') : null;
  if (cur && typeof cur.scrollIntoView === 'function') cur.scrollIntoView({ block: 'center' });
}

onMounted(function () {
  nextTick(function () {
    requestAnimationFrame(scrollToCurrent);
  });
});
watch(function () { return sheet.presentCount; }, function () {
  nextTick(function () { requestAnimationFrame(scrollToCurrent); });
});
</script>
