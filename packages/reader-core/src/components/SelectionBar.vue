<template>
  <div id="selection-bar" class="selection-bar" role="region" aria-label="划线操作" :hidden="!selectionUi.visible"
       :class="{ 'is-ready': selectionUi.kind === 'valid', 'is-invalid': selectionUi.kind === 'invalid' }"
       @pointerdown="holdSelection" @mousedown="holdSelection">
    <div class="selection-bar-info">
      <span class="selection-bar-status" id="selection-bar-status" aria-live="polite">{{ selectionUi.text }}</span>
    </div>
    <div class="selection-bar-actions">
      <div class="selection-swatches" role="group" aria-label="选择划线颜色">
        <button v-for="c in HIGHLIGHT_COLORS" :key="c" type="button" class="selection-swatch" data-action="selection-hl"
                :data-color="c" :aria-label="colorLabel(c) + '划线'" :title="colorLabel(c) + '划线'"
                :disabled="!selectionUi.canAct" @click="highlightPendingSelection(c)"></button>
      </div>
      <button type="button" class="selection-btn" data-action="selection-copy" :disabled="!selectionUi.canAct" @click="copyPendingSelection">复制</button>
      <button type="button" class="selection-btn" data-action="selection-note" :disabled="!selectionUi.canAct" @click="notePendingSelection">写笔记</button>
    </div>
  </div>
</template>

<script setup>
import { HIGHLIGHT_COLORS } from '../../lib/state.js';
import { selectionUi, holdSelection, copyPendingSelection, notePendingSelection, highlightPendingSelection } from '../core/selection.js';
import { colorLabel } from '../core/highlight-colors.js';
</script>
