<template>
  <span class="ico" v-html="ICONS[name]"></span>
</template>

<script setup>
import { ICONS } from '../lib/icons.js';

defineProps({
  name: { type: String, required: true },
});
</script>
