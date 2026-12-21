<template>
  <ion-app>
    <button type="button" class="skip-link" data-action="skip" @click="skipToMain">跳到正文</button>

    <div v-if="app.boot === 'loading'" class="boot">
      <span class="boot-seal" aria-hidden="true">书</span>
      <p>正在打开书房…</p>
    </div>

    <main v-else-if="app.boot === 'error'" id="main" class="error-page shell" tabindex="-1">
      <div class="error-seal" aria-hidden="true">!</div>
      <h1>书没打开</h1>
      <p>没有读到书籍清单。请检查网络，或确认本地服务是否在运行。</p>
      <p class="error-detail">{{ app.bootError }}</p>
      <p class="error-actions"><button type="button" class="primary-cta" data-action="retry" @click="reload">再试一次</button></p>
    </main>

    <template v-else>
      <ShelfView v-if="activeView === 'shelf'" />
      <BookView v-else-if="activeView === 'book'" :key="bookKey" />
      <ReadView v-else-if="activeView === 'read'" />
      <NotFoundView v-else />
    </template>

    <RelationPopover />
    <SelectionBar />
    <ToastHost />
    <SheetHost />
  </ion-app>
</template>

<script setup>
import { computed } from 'vue';
import { app } from './core/app-state.js';
import { activeView, route } from './core/navigation.js';
import ShelfView from './views/ShelfView.vue';
import BookView from './views/BookView.vue';
import ReadView from './views/ReadView.vue';
import NotFoundView from './views/NotFoundView.vue';
import SheetHost from './components/SheetHost.vue';
import RelationPopover from './components/RelationPopover.vue';
import SelectionBar from './components/SelectionBar.vue';
import ToastHost from './components/ToastHost.vue';

const bookKey = computed(function () {
  const r = route.value || {};
  return r.bookId ? (r.bookId + ':' + (r.editionId || '')) : 'book';
});

function skipToMain() {
  const main = document.getElementById('main');
  if (main) main.focus();
}

function reload() {
  location.reload();
}
</script>
