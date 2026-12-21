<template>
  <div id="toast" class="toast" :class="{ 'is-show': toast.show, 'is-action': toast.hasAction }" role="status" aria-live="polite" @click="onClick">{{ toast.message }}</div>
</template>

<script setup>
import { toast, runToastAction } from '../core/ui.js';

function onClick() {
  runToastAction();
}
</script>
