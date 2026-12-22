<template>
  <SheetShell kind="note" :title="isExisting ? '编辑笔记' : '写笔记'" :sub="locationLabel" close-label="关闭笔记">
    <blockquote class="note-quote" :data-color="noteEditor.color">{{ quote }}</blockquote>
    <div class="hl-color-row">
      <span class="hl-color-label">划线颜色</span>
      <div class="hl-color-picker" role="group" aria-label="划线颜色">
        <button v-for="id in HIGHLIGHT_COLORS" :key="id" type="button" class="hl-color-dot" data-action="note-color"
                :data-color="id" :aria-label="colorLabel(id)" :title="colorLabel(id)"
                :aria-pressed="id === noteEditor.color ? 'true' : 'false'" @click="pickNoteColor(id)"></button>
      </div>
    </div>
    <label class="note-label" for="note-text">笔记</label>
    <IonTextarea ref="textareaRef" id="note-text" class="note-input" v-model="noteText" :rows="4" :maxlength="4000"
                 placeholder="写点笔记（可留空，只保留划线）…" aria-label="笔记内容"></IonTextarea>
    <div class="note-actions">
      <button v-if="isExisting" type="button" class="note-delete-btn" data-action="delete-note" @click="deleteAnnotation">删除这条划线</button>
      <button type="button" class="primary-cta note-save-btn" data-action="save-note" @click="save">保存</button>
    </div>
    <p class="note-hint">笔记和划线只保存在本机，可通过「备份与恢复」导出 / 导入。</p>
  </SheetShell>
</template>

<script setup>
import { ref, onMounted, nextTick, watch } from 'vue';
import { IonTextarea } from '../../ionic.js';
import { noteEditor, pickNoteColor, saveNoteFromSheet, removeAnnotationAndRefresh } from '../../core/annotations.js';
import { colorLabel } from '../../core/highlight-colors.js';
import { sheet } from '../../core/ui.js';
import { HIGHLIGHT_COLORS } from '../../../lib/state.js';
import SheetShell from '../SheetShell.vue';

const props = defineProps({
  quote: { type: String, default: '' },
  note: { type: String, default: '' },
  locationLabel: { type: String, default: '' },
  isExisting: { type: Boolean, default: false },
});

const textareaRef = ref(null);
const noteText = ref(props.note || '');

function focusTextarea() {
  const cmp = textareaRef.value;
  const el = cmp && (cmp.$el || cmp);
  if (!el) return;
  try {
    if (typeof el.setFocus === 'function') {
      el.setFocus();
      return;
    }
  } catch (err) { /* ignore */ }
  try {
    const inner = (el.shadowRoot && el.shadowRoot.querySelector('textarea')) || (el.querySelector && el.querySelector('textarea'));
    if (inner) inner.focus();
  } catch (err) { /* ignore */ }
}

onMounted(function () {
  nextTick(function () {
    focusTextarea();
    requestAnimationFrame(function () {
      if (sheet.kind === 'note') focusTextarea();
    });
  });
});

watch(function () { return sheet.presentCount; }, function () {
  if (sheet.kind !== 'note') return;
  nextTick(function () { focusTextarea(); });
});

function save() {
  saveNoteFromSheet(noteText.value);
}

function deleteAnnotation() {
  if (noteEditor.annotationId) removeAnnotationAndRefresh(noteEditor.annotationId);
}
</script>
