<template>
  <section class="sheet" :class="'sheet--' + kind" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
    <div class="sheet-head">
      <h2 id="sheet-title">{{ title }}</h2>
      <button type="button" class="icon-btn" data-action="close-sheet" :aria-label="closeLabel || ('关闭' + title)" @click="closeSheet"><AppIcon name="close" /></button>
    </div>
    <p v-if="sub" class="sheet-sub">{{ sub }}</p>
    <slot name="before-body" />
    <div class="sheet-body" :class="bodyClass"><slot /></div>
  </section>
</template>

<script setup>
import { closeSheet } from '../core/ui.js';
import AppIcon from './AppIcon.vue';

defineProps({
  kind: { type: String, required: true },
  title: { type: String, required: true },
  sub: { type: String, default: '' },
  closeLabel: { type: String, default: '' },
  bodyClass: { type: String, default: '' },
});
</script>
