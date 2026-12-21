<template>
  <SheetShell kind="hl-actions" title="划线" :sub="locationLabel" close-label="关闭划线操作">
    <blockquote class="note-quote" :data-color="color">{{ quote }}</blockquote>
    <div v-if="note" class="hl-note-card">
      <span class="hl-note-label">笔记</span>
      <p class="hl-note-preview">{{ note }}</p>
    </div>
    <div class="hl-color-row">
      <span class="hl-color-label">划线颜色</span>
      <div class="hl-color-picker" role="group" aria-label="划线颜色">
        <button v-for="id in HIGHLIGHT_COLORS" :key="id" type="button" class="hl-color-dot" data-action="hl-color"
                :data-id="annotationId" :data-color="id" :aria-label="colorLabel(id)" :title="colorLabel(id)"
                :aria-pressed="id === color ? 'true' : 'false'" @click="recolorAnnotation(annotationId, id)"></button>
      </div>
    </div>
    <div class="hl-action-list">
      <div class="hl-action-group">
        <button type="button" class="hl-action-row" data-action="hl-edit-note" :data-id="annotationId" @click="openNoteSheet(null, annotationId)">
          <span class="hl-action-ico"><AppIcon name="edit" /></span>
          <span class="hl-action-text">{{ note ? '编辑笔记' : '写笔记' }}</span>
        </button>
        <button type="button" class="hl-action-row" data-action="hl-copy" :data-id="annotationId" @click="copyQuote">
          <span class="hl-action-ico"><AppIcon name="copy" /></span>
          <span class="hl-action-text">复制</span>
        </button>
      </div>
      <div class="hl-action-group">
        <button type="button" class="hl-action-row hl-action-row--danger" data-action="hl-delete" :data-id="annotationId" @click="removeAnnotationAndRefresh(annotationId)">
          <span class="hl-action-ico"><AppIcon name="trash" /></span>
          <span class="hl-action-text">删除划线</span>
        </button>
      </div>
    </div>
  </SheetShell>
</template>

<script setup>
import { computed } from 'vue';
import { app } from '../../core/app-state.js';
import {
  findAnnotation, groupAnnotationsFor, recolorAnnotation, openNoteSheet,
  removeAnnotationAndRefresh, annotationLocation,
} from '../../core/annotations.js';
import { colorLabel } from '../../core/highlight-colors.js';
import { closeSheet, showToast } from '../../core/ui.js';
import { copyTextToClipboard } from '../../core/clipboard.js';
import { HIGHLIGHT_COLORS, normalizeHighlightColor } from '../../../lib/state.js';
import SheetShell from '../SheetShell.vue';
import AppIcon from '../AppIcon.vue';

const props = defineProps({
  annotationId: { type: String, default: '' },
});

const existing = computed(function () { return findAnnotation(app.state, props.annotationId); });
const group = computed(function () { return existing.value ? groupAnnotationsFor(existing.value) : []; });
const quote = computed(function () { return group.value.map(function (a) { return a.exact; }).join('\n'); });
const note = computed(function () {
  const ex = existing.value;
  if (!ex) return '';
  return ex.note || (group.value.find(function (a) { return a.note; }) || {}).note || '';
});
const color = computed(function () {
  return existing.value ? normalizeHighlightColor(existing.value.color) : 'amber';
});
const locationLabel = computed(function () {
  return existing.value ? annotationLocation(existing.value) : '';
});

function copyQuote() {
  if (!existing.value) return;
  const text = group.value.map(function (x) { return x.exact; }).join('\n');
  copyTextToClipboard(
    text,
    function () { closeSheet(); showToast('已复制划线文字'); },
    function () { showToast('复制失败，请重试'); }
  );
}
</script>
