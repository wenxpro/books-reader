<template>
  <main id="main" class="error-page shell" tabindex="-1">
    <div class="error-seal" aria-hidden="true">?</div>
    <h1>这一页不在书里</h1>
    <p>链接可能写错了，或者这一章节已经被移走。</p>
    <p class="error-actions"><a class="primary-cta" :href="shelfHash()">回到书架</a></p>
  </main>
</template>

<script setup>
import { shelfHash } from '../../lib/router.js';
</script>
