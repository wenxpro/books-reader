<template>
  <SheetShell kind="public-note" title="公共笔记" :sub="sub" close-label="关闭公共笔记">
    <ol v-if="entries.length" class="ann-list pub-notes-list">
      <li v-for="e in entries" :key="e.id" class="pub-note-card" :data-pub-id="e.id" :data-color="e.color">
        <div class="pub-note-head">
          <span class="ann-dot" :data-color="e.color" aria-hidden="true"></span>
          <span class="pub-by">
            <a v-if="e.contributor.url" class="pub-name" :href="e.contributor.url" target="_blank" rel="noopener noreferrer">{{ e.contributor.name }}</a>
            <span v-else class="pub-name">{{ e.contributor.name }}</span>
            <span class="pub-badge">公共笔记</span>
          </span>
          <span class="pub-color-name">{{ colorLabel(e.color) }}</span>
        </div>
        <blockquote class="pub-quote">{{ e.excerpt || e.exact }}</blockquote>
        <template v-if="e.note">
          <template v-if="e.spoiler && !shown[e.id]">
            <p class="pub-note pub-note--spoiler">含剧透，点击后显示笔记正文</p>
            <button type="button" class="ghost-btn pub-reveal-btn" data-action="reveal-spoiler" @click="shown[e.id] = true">显示剧透笔记</button>
          </template>
          <p v-else class="pub-note">{{ e.note }}</p>
        </template>
        <p v-else class="pub-note pub-note--empty">仅划线，没有笔记文字</p>
        <div class="pub-actions">
          <button type="button" class="primary-cta pub-copy-btn" data-action="copy-public-annotation" @click="copyAnnotation(e)">抄入我的笔记</button>
        </div>
      </li>
    </ol>
    <p v-else class="ann-empty">这条公共笔记尚未加载或已被撤回。</p>
  </SheetShell>
</template>

<script setup>
import { computed, reactive } from 'vue';
import { closeSheet } from '../../core/ui.js';
import { publicAnchorEntries, copyPublicAnnotationToMine } from '../../core/public-notes.js';
import { colorLabel } from '../../core/highlight-colors.js';
import { findBook, findEdition, bookUnit } from '../../core/app-state.js';
import SheetShell from '../SheetShell.vue';

const props = defineProps({
  anchorKey: { type: String, default: '' },
});

const shown = reactive({});
const entries = computed(function () { return publicAnchorEntries(props.anchorKey); });
const sub = computed(function () {
  const first = entries.value[0];
  if (!first) return '';
  const b = findBook(first.bookId);
  const e = b ? findEdition(b, first.editionId) : null;
  const c = e ? e.chapters.find(function (x) { return x.n === first.chapter; }) : null;
  const location = (b ? b.title : first.bookId) + ' · ' +
    (c ? c.label + '　' + c.name : ('第 ' + first.chapter + ' ' + (b ? bookUnit(b) : '章')));
  return location + ' · 共 ' + entries.value.length + ' 条公共笔记';
});

function copyAnnotation(entry) {
  const saved = copyPublicAnnotationToMine(entry);
  if (saved) closeSheet();
}
</script>
